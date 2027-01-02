// Integration (VM-Q8): the receiver filters applied by a real rsync between two scratch folders.
// Prerequisite: rsync, git. Run: node --test ops/lib/copy-filters.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { receiverFilterArgs } from "./copy-filters.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-filters-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));
const git = (cwd, ...args) => spawnSync("git", args, { cwd, encoding: "utf8", env: { PATH: process.env.PATH, HOME: scratch, GIT_CONFIG_NOSYSTEM: "1" } });

/** A director folder as a VM root could leave it: a real repo, its config set to run a command, and plants. */
const hostileFolder = (name) => {
  const folder = join(scratch, name, "src");
  mkdirSync(folder, { recursive: true });
  git(folder, "init", "-q");
  writeFileSync(join(folder, "progress.md"), "# progress\n");
  git(folder, "add", "progress.md");
  git(folder, "-c", "user.name=d", "-c", "user.email=d@x.invalid", "commit", "-qm", "first");
  git(folder, "config", "diff.external", "touch planted-diff-ran;");
  git(folder, "config", "core.fsmonitor", "touch planted-fsmonitor-ran");
  writeFileSync(join(folder, ".git", "hooks", "post-checkout"), "#!/bin/sh\n", { mode: 0o755 });
  writeFileSync(join(folder, ".git", "info", "attributes"), "* filter=x\n");
  writeFileSync(join(folder, ".gitattributes"), "* diff=planted\n");
  mkdirSync(join(folder, ".git", "rebase-merge"));
  writeFileSync(join(folder, ".git", "rebase-merge", "git-rebase-todo"), "exec touch planted-rebase-ran\n");
  writeFileSync(join(folder, ".git", "config.worktree"), "[core]\n\tpager = x\n");
  writeFileSync(join(folder, ".git", "commondir"), "/elsewhere\n");
  writeFileSync(join(folder, ".git", "objects", "info", "alternates"), "/elsewhere/objects\n");
  mkdirSync(join(folder, ".git", "modules", "sub"), { recursive: true });
  writeFileSync(join(folder, ".git", "modules", "sub", "config"), "[core]\n\tpager = x\n");
  // A bare repo planted under another name, and a nested work tree's .git.
  const bare = join(folder, "notes");
  mkdirSync(join(bare, "objects"), { recursive: true });
  mkdirSync(join(bare, "refs"), { recursive: true });
  writeFileSync(join(bare, "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(bare, "config"), "[core]\n\tbare = true\n\tpager = x\n");
  mkdirSync(join(folder, "deep", ".git"), { recursive: true });
  writeFileSync(join(folder, "deep", ".git", "config"), "[core]\n\tpager = x\n");
  return folder;
};

const copy = (source, dest, directorRepo) =>
  spawnSync("rsync", ["--recursive", "--times", "--no-links", ...receiverFilterArgs({ directorRepo }), `${source}/`, `${dest}/`], { encoding: "utf8" });

test("VM-Q8: the director's copy keeps a readable history without any command-bearing file", () => {
  const source = hostileFolder("director");
  const dest = join(scratch, "director", "copy");
  const result = copy(source, dest, true);
  assert.equal(result.status, 0, result.stderr);
  for (const kept of [".git/HEAD", ".git/refs", ".git/objects", "progress.md"]) assert.ok(existsSync(join(dest, kept)), kept);
  for (const left of [".git/config", ".git/config.worktree", ".git/hooks", ".git/info", ".git/modules", ".git/commondir", ".git/objects/info/alternates", ".git/rebase-merge", ".gitattributes", "notes/HEAD", "deep/.git"])
    assert.ok(!existsSync(join(dest, left)), left);
  // The timeline reads with git's defaults, and nothing the VM planted runs.
  const log = git(dest, "log", "--oneline");
  assert.equal(log.status, 0, log.stderr);
  assert.match(log.stdout, /first/);
  git(dest, "status");
  writeFileSync(join(dest, "progress.md"), "# changed on the host\n");
  git(dest, "diff");
  assert.ok(!existsSync(join(dest, "planted-diff-ran")) && !existsSync(join(dest, "planted-fsmonitor-ran")));
});

test("VM-Q8: a log folder's copy holds no repo at all, its logs kept", () => {
  const source = hostileFolder("logs");
  const dest = join(scratch, "logs", "copy");
  assert.equal(copy(source, dest, false).status, 0);
  assert.ok(existsSync(join(dest, "progress.md")));
  for (const left of [".git", "notes/HEAD", "deep/.git"]) assert.ok(!existsSync(join(dest, left)), left);
});

test("VM-Q8: a top-level .git that is a file (pointing elsewhere) is left out of the director's copy", () => {
  const source = join(scratch, "gitfile", "src");
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, ".git"), "gitdir: /elsewhere\n");
  writeFileSync(join(source, "goals.md"), "# goals\n");
  const dest = join(scratch, "gitfile", "copy");
  assert.equal(copy(source, dest, true).status, 0);
  assert.ok(existsSync(join(dest, "goals.md")));
  assert.ok(!existsSync(join(dest, ".git")));
});

test("ROL-R4: the delivered records of the director's folder reach its copy, as its task files do", () => {
  const source = hostileFolder("delivered");
  for (const folder of ["tasks", "delivered"]) {
    mkdirSync(join(source, folder));
    writeFileSync(join(source, folder, "login.json"), `{"id":"login","in":"${folder}"}\n`);
  }
  const dest = join(scratch, "delivered", "copy");
  const result = copy(source, dest, true);
  assert.equal(result.status, 0, result.stderr);
  for (const folder of ["tasks", "delivered"]) assert.equal(readFileSync(join(dest, folder, "login.json"), "utf8"), `{"id":"login","in":"${folder}"}\n`);
});

// A hostile sender: a stand-in for ssh runs the remote rsync with its own rule first ("+ *": send everything), so
// only the receiving side's own check (rsync 3.2.5 and later) can refuse what the rules leave out.
const hostileSsh = () => {
  const path = join(scratch, "hostile-ssh");
  writeFileSync(path, '#!/bin/sh\nshift\ncommand=$1; shift; server=$1; shift\nexec "$command" "$server" "--filter=+ *" "$@"\n', { mode: 0o755 });
  return path;
};

test("VM-Q8: a sender that ignores the rules is refused by the host's rsync: nothing it lists against them lands", () => {
  for (const directorRepo of [true, false]) {
    const source = hostileFolder(`hostile-${directorRepo}`);
    const dest = join(scratch, `hostile-${directorRepo}`, "copy");
    const result = spawnSync("rsync", ["--recursive", "--times", "--no-links", "-e", hostileSsh(), ...receiverFilterArgs({ directorRepo }), `vm:${source}/`, `${dest}/`], { encoding: "utf8" });
    assert.notEqual(result.status, 0, "the transfer is refused");
    assert.match(result.stderr, /rejecting excluded file-list name/);
    for (const left of [".git/config", ".git/hooks", "notes/HEAD", "deep/.git"]) assert.ok(!existsSync(join(dest, left)), left);
  }
});
