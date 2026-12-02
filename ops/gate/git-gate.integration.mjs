// Integration test of the git gate with the real git-shell (VM-R4, VM-Q7), in a scratch folder.
// Prerequisites: git and git-shell on the PATH. No SSH server: the test plays sshd's part, which runs
// a key's forced command as `<login shell> -c "<forced command>"` with SSH_ORIGINAL_COMMAND set.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hookFileContent } from "../hooks/hook-file.mjs";

let scratch, home, root, work;
const gitShell = execFileSync("sh", ["-c", "command -v git-shell"], { encoding: "utf8" }).trim();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-gate-"));
  home = join(scratch, "home");
  root = join(scratch, "srv");
  work = join(scratch, "work");
  // VM-Q7: the gate as a git-shell custom command, and no interactive login.
  mkdirSync(join(home, "git-shell-commands"), { recursive: true });
  const source = readFileSync(new URL("./git-gate.mjs", import.meta.url), "utf8");
  writeFileSync(join(home, "git-shell-commands", "git-gate"), hookFileContent(source, process.execPath), { mode: 0o755 });
  writeFileSync(join(home, "git-shell-commands", "no-interactive-login"), "#!/bin/sh\necho 'factory: interactive login is not allowed'\nexit 128\n", { mode: 0o755 });
  mkdirSync(root);
  for (const project of ["shop", "blog"]) execFileSync("git", ["init", "-q", "--bare", "--initial-branch=main", join(root, `${project}.git`)]);
  execFileSync("git", ["init", "-q", "--initial-branch=main", work]);
  writeFileSync(join(work, "file.txt"), "x\n");
  execFileSync("git", ["-C", work, "add", "file.txt"]);
  execFileSync("git", ["-C", work, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "-m", "x"]);
});

after(() => rmSync(scratch, { recursive: true, force: true }));

/** What sshd does for a key with command="git-gate shop <root>", when the VM asked for `request`. */
const asSshd = (request, options = {}) =>
  spawnSync(gitShell, ["-c", `git-gate shop ${root}`], {
    cwd: home,
    env: { HOME: home, PATH: process.env.PATH, ...(request === undefined ? {} : { SSH_ORIGINAL_COMMAND: request }) },
    encoding: "utf8",
    ...options,
  });

/** A git client whose `ssh` is that sshd: Git runs `<ssh> <host> "<git command>"` (simple variant). */
const pushThroughGate = (repoPath) => {
  const fakeSsh = join(scratch, "fake-ssh");
  writeFileSync(fakeSsh, `#!/bin/sh\nSSH_ORIGINAL_COMMAND="$2" HOME="${home}" exec "${gitShell}" -c "git-gate shop ${root}"\n`, { mode: 0o755 });
  return spawnSync("git", ["-C", work, "push", `factory@fake:${repoPath}`, "HEAD:refs/heads/feat/x"], {
    encoding: "utf8",
    env: { ...process.env, GIT_SSH_COMMAND: fakeSsh, GIT_SSH_VARIANT: "simple" },
  });
};

test("VM-Q7: git-shell runs the gate as a custom command", () => {
  const result = asSshd("ls");
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /factory: refused: only git push and fetch/);
});

test("VM-Q7: with no-interactive-login, a login without a command is refused", () => {
  const result = spawnSync(gitShell, [], { cwd: home, env: { HOME: home, PATH: process.env.PATH }, encoding: "utf8" });
  assert.notEqual(result.status, 0);
  assert.match(result.stdout + result.stderr, /interactive login is not allowed/);
});

test("VM-R4: a real push to the key's own project goes through", () => {
  const result = pushThroughGate(join(root, "shop.git"));
  assert.equal(result.status, 0, result.stderr);
  assert.equal(spawnSync("git", ["--git-dir", join(root, "shop.git"), "rev-parse", "--verify", "-q", "refs/heads/feat/x"]).status, 0);
});

test("VM-R4: a real push to another project's repo is refused", () => {
  const result = pushThroughGate(join(root, "blog.git"));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /may only use/);
  assert.equal(spawnSync("git", ["--git-dir", join(root, "blog.git"), "rev-parse", "--verify", "-q", "refs/heads/feat/x"]).status, 1);
});
