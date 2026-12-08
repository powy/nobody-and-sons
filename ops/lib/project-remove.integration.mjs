// Integration test of nbs project remove's check on the host side (spec docs/specs/PRN-pruning.md, PRN-R11, PRN-S8):
// whether a scratch mailbox (a bare repo made here) holds a VM branch's tip. Prerequisite: git. Changes nothing
// outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { branchContained } from "./project-remove.mjs";

let scratch;
let mailbox;
const tips = {};
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-remove-"));
  const work = join(scratch, "work");
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "init.defaultBranch=main", ...args], { cwd: work, encoding: "utf8" }).trim();
  execFileSync("mkdir", ["-p", work]);
  git("init", "--quiet");
  git("commit", "--quiet", "--allow-empty", "-m", "init");
  git("switch", "--quiet", "-c", "feat/x");
  git("commit", "--quiet", "--allow-empty", "-m", "one");
  tips.pushed = git("rev-parse", "HEAD");
  mailbox = join(scratch, "mailbox.git");
  execFileSync("git", ["clone", "--quiet", "--bare", work, mailbox]);
  // After the copy: a commit only the VM has, and a branch only the VM has.
  git("commit", "--quiet", "--allow-empty", "-m", "two");
  tips.ahead = git("rev-parse", "HEAD");
  git("switch", "--quiet", "-c", "feat/only-in-vm");
  tips.onlyInVm = git("rev-parse", "HEAD");
});
after(() => {
  chmodSync(mailbox, 0o755);
  rmSync(scratch, { recursive: true, force: true });
});

test("PRN-R11: a VM tip the mailbox's branch of the same name contains is contained", () => {
  assert.deepEqual(branchContained(mailbox, "feat/x", tips.pushed), { contained: true });
});

test("PRN-R11: a tip the mailbox lacks (a commit not pushed), or a branch it doesn't have, is not contained", () => {
  assert.deepEqual(branchContained(mailbox, "feat/x", tips.ahead), { contained: false });
  assert.deepEqual(branchContained(mailbox, "feat/only-in-vm", tips.onlyInVm), { contained: false });
  // Same commit, another branch name: R11 compares branch by branch.
  assert.deepEqual(branchContained(mailbox, "feat/elsewhere", tips.pushed), { contained: false });
});

test("PRN-R11: a mailbox that can't be read is a check not made (null, with why), never a yes or a no", () => {
  const missing = branchContained(join(scratch, "nowhere.git"), "feat/x", tips.pushed);
  assert.equal(missing.contained, null);
  assert.ok(missing.error);
  chmodSync(mailbox, 0o000);
  try {
    if (process.getuid() !== 0) {
      const unreadable = branchContained(mailbox, "feat/x", tips.pushed);
      assert.equal(unreadable.contained, null);
      assert.ok(unreadable.error);
    }
  } finally {
    chmodSync(mailbox, 0o755);
  }
});
