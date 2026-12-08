// Integration: the pre-push guard as Git runs it, in a scratch repo. Prerequisite: git and node.
// Run: node --test ops/hooks/pre-push.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK = fileURLToPath(new URL("./pre-push.mjs", import.meta.url));
const SHA = "a".repeat(40);
const ZERO = "0".repeat(40);

const hook = (url, input) => spawnSync(process.execPath, [HOOK, "origin", url], { input, encoding: "utf8" });

test("pre-push: run as a hook, main toward GitHub exits 1 with the reason on stderr", () => {
  const run = hook("git@github.com:o/r.git", `refs/heads/main ${SHA} refs/heads/main ${ZERO}\n`);
  assert.equal(run.status, 1);
  assert.match(run.stderr, /refs\/heads\/main/);
});

test("pre-push: run as a hook, a branch toward GitHub and main elsewhere exit 0", () => {
  assert.equal(hook("git@github.com:o/r.git", `refs/heads/feat/a ${SHA} refs/heads/feat/a ${ZERO}\n`).status, 0);
  assert.equal(hook("/srv/x.git", `refs/heads/main ${SHA} refs/heads/main ${ZERO}\n`).status, 0);
});

test("pre-push: the hook file is executable (Git skips a hook that isn't, and the guard would be off)", () => {
  assert.notEqual(statSync(HOOK).mode & 0o111, 0);
});

test("pre-push: linked into a real checkout, Git runs it and a push of main to a local bare repo goes through", () => {
  const dir = mkdtempSync(join(tmpdir(), "nbs-pre-push-"));
  try {
    const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_TRACE: "1" };
    for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];
    const gitIn = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8", env });
    gitIn(dir, "init", "-q", "--bare", "-b", "main", join(dir, "bare.git"));
    gitIn(dir, "init", "-q", "-b", "main", join(dir, "work"));
    symlinkSync(HOOK, join(dir, "work", ".git", "hooks", "pre-push"));
    gitIn(join(dir, "work"), "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", "first");
    const push = gitIn(join(dir, "work"), "push", "-q", join(dir, "bare.git"), "main");
    assert.equal(push.status, 0, push.stderr);
    assert.match(push.stderr, /run_command: .*pre-push/, "Git ran the hook");
    assert.doesNotMatch(push.stderr, /ignored because it's not set as executable/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
