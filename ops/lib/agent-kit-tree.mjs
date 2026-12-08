// AGC-R8: the factory's agent kit as provision-vm stages it in each VM: the tree of kit/agent-setup as committed
// (git archive HEAD:kit/agent-setup, as the base image takes it), unpacked in a temporary folder removed at exit, never
// the folder's local changes nor its ignored files. The I/O edge of provision-vm-plan's agentKitHash.
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentKitHash } from "./provision-vm-plan.mjs";

/** The tree's regular files (what rsync copies), with paths relative to root. */
const treeFiles = (root) =>
  readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      return { path: path.slice(root.length + 1), content: readFileSync(path) };
    });

const firstLine = (output) => String(output ?? "").trim().split("\n")[0];

/**
 * The facts provision-vm's plan needs about the kit (planProvisionVm: agentKitDir, agentKitHash, agentKitDirty,
 * agentKitError). An error is a fact too: the plan stops on it.
 * @param {string} repoDir the factory's checkout
 */
export const readAgentKitTree = (repoDir) => {
  const git = (args, options = {}) => spawnSync("git", args, { cwd: repoDir, maxBuffer: 64 * 1024 * 1024, ...options });
  const archive = git(["archive", "--format=tar", "HEAD:kit/agent-setup"]);
  if (archive.status !== 0) return { agentKitError: `kit/agent-setup: git archive failed: ${archive.error?.message ?? firstLine(archive.stderr)}` };
  const dir = mkdtempSync(join(tmpdir(), "nbs-agent-kit-"));
  // Removed at exit; an interrupted run (Ctrl-C) leaves it in the temp folder: the committed kit, no secret, private.
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const unpacked = spawnSync("tar", ["-x", "-C", dir], { input: archive.stdout });
  if (unpacked.status !== 0) return { agentKitError: `kit/agent-setup: tar failed: ${unpacked.error?.message ?? firstLine(unpacked.stderr)}` };
  try {
    const status = git(["status", "--porcelain", "--", "kit/agent-setup"], { encoding: "utf8" });
    return { agentKitDir: dir, agentKitHash: agentKitHash(treeFiles(dir)), agentKitDirty: status.stdout.trim() !== "", agentKitError: null };
  } catch (error) {
    return { agentKitError: `kit/agent-setup: ${error.message}` };
  }
};
