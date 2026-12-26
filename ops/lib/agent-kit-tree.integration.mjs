// Integration (AGC-R8): the kit provision-vm stages is the committed tree, never local changes or ignored files.
// Prerequisite: git and tar. Run: node --test ops/lib/agent-kit-tree.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAgentKitTree } from "./agent-kit-tree.mjs";
import { agentKitHash } from "./provision-vm-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-kit-tree-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const git = (repo, ...args) => {
  const result = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const repoWithKit = (name) => {
  const repo = join(scratch, name);
  mkdirSync(join(repo, "kit", "agent-setup", "core"), { recursive: true });
  writeFileSync(join(repo, "kit", "agent-setup", "install.mjs"), "committed\n");
  writeFileSync(join(repo, "kit", "agent-setup", "core", "AGENTS.md"), "rules\n");
  writeFileSync(join(repo, ".gitignore"), ".env\n");
  git(repo, "init", "--quiet");
  git(repo, "add", "-A");
  git(repo, "-c", "user.name=t", "-c", "user.email=t@nbs.invalid", "commit", "--quiet", "-m", "kit");
  return repo;
};

test("AGC-R8: a clean checkout: the committed files, their hash, no note", () => {
  const facts = readAgentKitTree(repoWithKit("clean"));
  assert.equal(facts.agentKitError, null);
  assert.equal(facts.agentKitDirty, false);
  assert.equal(readFileSync(join(facts.agentKitDir, "install.mjs"), "utf8"), "committed\n");
  assert.equal(facts.agentKitHash, agentKitHash([
    { path: "core/AGENTS.md", content: Buffer.from("rules\n") },
    { path: "install.mjs", content: Buffer.from("committed\n") },
  ]));
});

test("AGC-R8: an uncommitted change and an ignored file in the host's folder are never staged; the change is a note", () => {
  const repo = repoWithKit("dirty");
  const clean = readAgentKitTree(repo).agentKitHash;
  writeFileSync(join(repo, "kit", "agent-setup", "install.mjs"), "edited, untested\n");
  writeFileSync(join(repo, "kit", "agent-setup", ".env"), "SECRET=1\n");
  writeFileSync(join(repo, "kit", "agent-setup", "new.mjs"), "untracked\n");
  const facts = readAgentKitTree(repo);
  assert.equal(facts.agentKitDirty, true);
  assert.equal(readFileSync(join(facts.agentKitDir, "install.mjs"), "utf8"), "committed\n");
  assert.equal(existsSync(join(facts.agentKitDir, ".env")), false, "the ignored file");
  assert.equal(existsSync(join(facts.agentKitDir, "new.mjs")), false, "the untracked file");
  assert.equal(facts.agentKitHash, clean, "the hash of the committed tree");
});

test("AGC-R8: no checkout (or no kit in it): an error the plan stops on, nothing staged", () => {
  const empty = join(scratch, "not-a-repo");
  mkdirSync(empty);
  const facts = readAgentKitTree(empty);
  assert.match(facts.agentKitError, /^kit\/agent-setup: git archive failed/);
  assert.equal(facts.agentKitDir, undefined);
});

test("CUT-R7: this repo's committed kit holds the general review's script, so provision-vm brings it to a VM", () => {
  const facts = readAgentKitTree(join(import.meta.dirname, "..", ".."));
  assert.equal(facts.agentKitError, null);
  assert.ok(existsSync(join(facts.agentKitDir, "core", "bin", "general-review.sh")));
});
