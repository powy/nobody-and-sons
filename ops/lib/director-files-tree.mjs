// VM-R18, CMD-R16: the director's files as the factory's checkout holds them at HEAD (never its local changes), the
// I/O edge of director-files.mjs. provision-vm also stages them in a temporary folder, removed at exit, laid out as in
// the repo, for rsync.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { VM_LAYER } from "./base-image-content.mjs";
import { directorFilesHash } from "./director-files.mjs";

const firstLine = (output) => String(output ?? "").trim().split("\n")[0];

/**
 * The director's files at HEAD: { files (VM_LAYER entries with their content), commit, dirty, hash }, or { error }.
 * @param {string} repoDir the factory's checkout
 */
export const readDirectorFiles = (repoDir) => {
  const git = (args, options = {}) => spawnSync("git", args, { cwd: repoDir, maxBuffer: 64 * 1024 * 1024, ...options });
  const head = git(["rev-parse", "--verify", "HEAD"], { encoding: "utf8" });
  if (head.status !== 0) return { error: `skills/director: no commit to read (git rev-parse HEAD): ${head.error?.message ?? firstLine(head.stderr)}` };
  const commit = head.stdout.trim();
  const files = [];
  for (const file of VM_LAYER) {
    const shown = git(["show", `${commit}:${file.source}`]);
    if (shown.status !== 0) return { error: `${file.source}: not in the last commit (${shown.error?.message ?? firstLine(shown.stderr)})` };
    files.push({ ...file, content: shown.stdout });
  }
  const status = git(["status", "--porcelain", "--", ...VM_LAYER.map((file) => file.source)], { encoding: "utf8" });
  // A status git can't give counts as changed (the cautious side: the note is said).
  return { files, commit, dirty: status.status !== 0 || status.stdout.trim() !== "", hash: directorFilesHash(files) };
};

/**
 * provision-vm's facts about the director's files (planProvisionVm: directorFilesDir, directorFilesHash,
 * directorFilesCommit, directorFilesDirty, directorFilesError). An error is a fact too: the plan stops on it.
 * @param {string} repoDir the factory's checkout
 */
export const stageDirectorFiles = (repoDir) => {
  const read = readDirectorFiles(repoDir);
  if (read.error) return { directorFilesError: read.error };
  const dir = mkdtempSync(join(tmpdir(), "nbs-director-files-"));
  // Removed at exit; an interrupted run (Ctrl-C) leaves it in the temp folder: committed files, no secret, private.
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  try {
    for (const file of read.files) {
      mkdirSync(dirname(join(dir, file.source)), { recursive: true });
      writeFileSync(join(dir, file.source), file.content);
    }
  } catch (error) {
    return { directorFilesError: `skills/director: can't stage the files: ${error.message}` };
  }
  return { directorFilesDir: dir, directorFilesHash: read.hash, directorFilesCommit: read.commit, directorFilesDirty: read.dirty, directorFilesError: null };
};
