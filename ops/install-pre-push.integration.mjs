// Integration: ops/install-pre-push.mjs in a scratch checkout. Prerequisite: git, sh and node.
// Run: node --test ops/install-pre-push.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./install-pre-push.mjs", import.meta.url));
const HOOK = fileURLToPath(new URL("./hooks/pre-push.mjs", import.meta.url));
const SHA = "a".repeat(40);
const ZERO = "0".repeat(40);
const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[name];

const checkout = ({ withGuard = true } = {}) => {
  const dir = mkdtempSync(join(tmpdir(), "nbs-install-pre-push-"));
  const work = join(dir, "work");
  const git = (...args) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: work, encoding: "utf8", env });
  spawnSync("git", ["init", "-q", "-b", "main", work], { env });
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "bare.git")], { env });
  if (withGuard) {
    mkdirSync(join(work, "ops", "hooks"), { recursive: true });
    copyFileSync(HOOK, join(work, "ops", "hooks", "pre-push.mjs"));
    git("add", "ops");
  }
  git("commit", "-q", "--allow-empty", "-m", "first");
  const install = (...args) => spawnSync(process.execPath, [SCRIPT, "--checkout", work, ...args], { encoding: "utf8", env });
  return { dir, work, git, install, hooks: join(work, ".git", "hooks") };
};

test("pre-push install: installs the guard from main; Git runs it on a push, and it refuses main toward GitHub", () => {
  const c = checkout();
  try {
    const run = c.install();
    assert.equal(run.status, 0, run.stderr);
    assert.equal(readFileSync(join(c.hooks, "pre-push.mjs"), "utf8"), readFileSync(HOOK, "utf8"));
    assert.notEqual(statSync(join(c.hooks, "pre-push")).mode & 0o111, 0);
    const push = spawnSync("git", ["push", "-q", join(c.dir, "bare.git"), "main"], { cwd: c.work, encoding: "utf8", env: { ...env, GIT_TRACE: "1" } });
    assert.equal(push.status, 0, push.stderr);
    assert.match(push.stderr, /run_command: .*pre-push/);
    const refused = spawnSync(join(c.hooks, "pre-push"), ["origin", "git@github.com:o/r.git"], { cwd: c.work, input: `refs/heads/main ${SHA} refs/heads/main ${ZERO}\n`, encoding: "utf8", env });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /merged PR/);
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("pre-push install: the copy comes from main, not from the checked-out branch", () => {
  const c = checkout();
  try {
    c.git("checkout", "-q", "-b", "feat/x");
    writeFileSync(join(c.work, "ops", "hooks", "pre-push.mjs"), "process.exit(0);\n");
    c.git("commit", "-q", "-am", "an agent's change");
    assert.equal(c.install().status, 0);
    assert.equal(readFileSync(join(c.hooks, "pre-push.mjs"), "utf8"), readFileSync(HOOK, "utf8"));
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("pre-push install review: a tag named main is never read in place of the branch", () => {
  const c = checkout();
  try {
    c.git("checkout", "-q", "-b", "feat/x");
    writeFileSync(join(c.work, "ops", "hooks", "pre-push.mjs"), "process.exit(0);\n");
    c.git("commit", "-q", "-am", "an agent's change");
    c.git("tag", "main");
    assert.equal(c.install().status, 0);
    assert.equal(readFileSync(join(c.hooks, "pre-push.mjs"), "utf8"), readFileSync(HOOK, "utf8"));
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("pre-push install: a second run changes nothing; --dry-run writes nothing", () => {
  const c = checkout();
  try {
    assert.equal(c.install("--dry-run").status, 0);
    assert.equal(existsSync(join(c.hooks, "pre-push.mjs")), false);
    c.install();
    const again = c.install();
    assert.equal(again.status, 0);
    assert.match(again.stdout, /nothing to do/);
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("pre-push install: a pre-push hook that isn't the factory's is left as is; no guard on main is refused", () => {
  const c = checkout();
  try {
    writeFileSync(join(c.hooks, "pre-push"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const run = c.install();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /move it aside/);
    assert.equal(readFileSync(join(c.hooks, "pre-push"), "utf8"), "#!/bin/sh\nexit 0\n");
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
  const bare = checkout({ withGuard: false });
  try {
    const run = bare.install();
    assert.equal(run.status, 1);
    assert.match(run.stderr, /main has no ops\/hooks\/pre-push\.mjs/);
  } finally {
    rmSync(bare.dir, { recursive: true, force: true });
  }
});
