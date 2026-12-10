// Integration test of the move of the user's checkouts into projects/<project>-ws/<project>/ (spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-Q5, LAY-S5c): real git checkouts with real worktrees, renamed or copied, then
// their links rewritten and `git worktree repair`; on a scratch old place and a scratch factory root.
// Prerequisite: git on the PATH (runs as the current user, with no global or system git config). Changes nothing outside
// its scratch folders.
// Run: node --test ops/lib/checkout-move.integration.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { movedFromRecord } from "./layout.mjs";
import { planCheckoutMoves } from "./checkout-move.ts";
import { applyCheckoutAction, observeCheckouts } from "./checkout-move-io.ts";

type Action = Record<string, unknown>;

// Prerequisite of the cross-filesystem cases: /dev/shm writable, another filesystem than the temp folder (else skipped).
const shmUsable = (() => {
  try {
    accessSync("/dev/shm", constants.W_OK);
    return statSync("/dev/shm").dev !== statSync(tmpdir()).dev;
  } catch {
    return false;
  }
})();
const scratch = mkdtempSync(join(tmpdir(), "nbs-checkout-move-"));
const shm = shmUsable ? mkdtempSync("/dev/shm/nbs-checkout-move-") : null;
after(() => {
  for (const folder of [scratch, shm]) {
    if (!folder) continue;
    spawnSync("chmod", ["-R", "u+w", folder]);
    rmSync(folder, { recursive: true, force: true });
  }
});

// git without the user's own config (GIT_CONFIG_GLOBAL, NOSYSTEM), a fixed author.
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
const git = (cwd: string, ...args: string[]): string => {
  const result = spawnSync("git", args, { cwd, env: gitEnv, encoding: "utf8" });
  assert.equal(result.status, 0, `git ${args.join(" ")} in ${cwd}: ${result.stderr}`);
  return result.stdout;
};

/**
 * A checkout with one commit, a worktree beside it and one inside it, an uncommitted change in each; and what git
 * doesn't track (review of the LAY-S5c tests, B3): an untracked file, an ignored one, a stash, an executable hook, a
 * local config key.
 */
const checkoutWithWorktrees = (base: string): { checkout: string; beside: string; inside: string } => {
  const checkout = join(base, "src", "shop");
  const beside = join(base, "src", "worktrees", "fix-cart");
  const inside = join(checkout, ".worktrees", "try");
  mkdirSync(checkout, { recursive: true });
  git(checkout, "init", "-q", "-b", "main");
  writeFileSync(join(checkout, "README.md"), "shop\n");
  writeFileSync(join(checkout, ".gitignore"), ".worktrees/\nbuild/\n");
  git(checkout, "add", ".");
  git(checkout, "commit", "-q", "-m", "first");
  git(checkout, "worktree", "add", "-q", "-b", "fix/cart", beside);
  git(checkout, "worktree", "add", "-q", "-b", "try", inside);
  writeFileSync(join(checkout, "README.md"), "shop, stashed\n");
  git(checkout, "stash", "push", "-q", "-m", "kept");
  writeFileSync(join(checkout, "README.md"), "shop, edited\n");
  writeFileSync(join(checkout, "notes.txt"), "untracked\n");
  mkdirSync(join(checkout, "build"));
  writeFileSync(join(checkout, "build", "out.log"), "ignored\n");
  writeFileSync(join(checkout, ".git", "hooks", "pre-commit"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  git(checkout, "config", "nbs.test", "kept");
  writeFileSync(join(beside, "cart.txt"), "not committed\n");
  writeFileSync(join(inside, "try.txt"), "not committed either\n");
  return { checkout, beside, inside };
};

const newRoot = (base: string): { config: { hostName: string; root: string; layout: string; projects: Array<{ name: string }> }; target: string } => {
  const root = join(base, "new");
  mkdirSync(join(root, "projects"), { recursive: true });
  mkdirSync(join(root, "nbs-instance", "state"), { recursive: true });
  // As migrate-layout leaves it: its "record the old root" step runs before move-checkouts.
  writeFileSync(join(root, "nbs-instance", "state", "moved-from.json"), `${JSON.stringify({ from: "/srv/nbs", moved: [] })}\n`);
  return { config: { hostName: "box", root, layout: "split", projects: [{ name: "shop" }] }, target: join(root, "projects", "shop-ws", "shop") };
};

const plan = (config: Parameters<typeof observeCheckouts>[0], checkout: string) => planCheckoutMoves(config, observeCheckouts(config, "/srv/nbs", { shop: checkout }));
const apply = async (actions: Action[]) => {
  for (const action of actions) await applyCheckoutAction(action);
};

/** The old checkout's worktree links, read as bytes: the copy must leave them as they were (B1). */
const oldLinks = (checkout: string, inside: string): string[] =>
  [join(inside, ".git"), join(checkout, ".git", "worktrees", "try", "gitdir"), join(checkout, ".git", "worktrees", "fix-cart", "gitdir")].map((path) => readFileSync(path, "utf8"));

/** What every move must keep: the worktrees working with their changes; what git doesn't track (B3). */
const assertMoved = (target: string, beside: string): void => {
  assert.equal(readFileSync(join(target, "README.md"), "utf8"), "shop, edited\n", "the checkout's uncommitted change kept");
  assert.equal(readFileSync(join(target, "notes.txt"), "utf8"), "untracked\n");
  assert.equal(readFileSync(join(target, "build", "out.log"), "utf8"), "ignored\n");
  assert.match(git(target, "stash", "list"), /kept/);
  assert.equal(statSync(join(target, ".git", "hooks", "pre-commit")).mode & 0o777, 0o755);
  assert.equal(git(target, "config", "nbs.test").trim(), "kept");
  assert.match(git(beside, "status", "--porcelain"), /cart\.txt/);
  assert.match(readFileSync(join(beside, ".git"), "utf8"), new RegExp(`${target}/\\.git/worktrees/`));
  const nestedNew = join(target, ".worktrees", "try");
  assert.match(git(nestedNew, "status", "--porcelain"), /try\.txt/);
  assert.equal(readFileSync(join(nestedNew, ".git"), "utf8").trim(), `gitdir: ${target}/.git/worktrees/try`);
  assert.equal(readFileSync(join(target, ".git", "worktrees", "try", "gitdir"), "utf8").trim(), `${nestedNew}/.git`);
  const listed = git(target, "worktree", "list", "--porcelain");
  assert.match(listed, new RegExp(`worktree ${beside}\n`));
  assert.match(listed, new RegExp(`worktree ${nestedNew}\n`));
  assert.doesNotMatch(listed, /prunable/);
};

test("LAY-R8, LAY-S5c: on one filesystem, the checkout renamed, its worktrees (beside it and inside it) relinked and repaired: each still works, with its changes; what git doesn't track kept; the move recorded; a second run plans nothing", async () => {
  const base = join(scratch, "same");
  const { checkout, beside } = checkoutWithWorktrees(base);
  const { config, target } = newRoot(base);
  const first = plan(config, checkout);
  assert.deepEqual(first.stops, []);
  await apply(first.actions);
  assert.equal(existsSync(checkout), false, "renamed, not copied");
  assert.equal(statSync(join(config.root, "projects", "shop-ws")).mode & 0o777, 0o755);
  assert.equal(statSync(join(config.root, "projects", "shop-ws", "worktrees")).isDirectory(), true);
  assertMoved(target, beside);
  assert.deepEqual(JSON.parse(readFileSync(movedFromRecord(config) as string, "utf8")).moved, [target]);
  const again = plan(config, checkout);
  assert.deepEqual(again.stops, []);
  assert.deepEqual(again.actions, []);
});

test("LAY-R8, LAY-S5c: on one filesystem, interrupted right after the rename, a rerun records, relinks and repairs", async () => {
  const base = join(scratch, "resume");
  const { checkout, beside } = checkoutWithWorktrees(base);
  const { config, target } = newRoot(base);
  const first = plan(config, checkout);
  await apply(first.actions.slice(0, first.actions.findIndex((action) => action.type === "renamePath") + 1));
  const resumed = plan(config, checkout);
  assert.deepEqual(resumed.stops, []);
  assert.deepEqual(resumed.actions.map((action) => action.type), ["writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  await apply(resumed.actions);
  assertMoved(target, beside);
});

test("LAY-R8, LAY-S5c (review B1): across filesystems, a copy, its check and a rename; the worktrees (beside and inside) relinked and repaired to the copy; the old checkout's links byte-identical to before; a second run plans nothing", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { checkout, beside, inside } = checkoutWithWorktrees(join(scratch, "other"));
  const { config, target } = newRoot(join(shm as string, "a"));
  const links = oldLinks(checkout, inside);
  const first = plan(config, checkout);
  assert.deepEqual(first.stops, []);
  assert.deepEqual(first.actions.map((action) => action.type), ["makeUserDir", "makeUserDir", "copyTree", "checkCopy", "renamePath", "writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  await apply(first.actions);
  assert.equal(readFileSync(join(checkout, "README.md"), "utf8"), "shop, edited\n", "the old checkout left");
  assert.equal(existsSync(`${target}.nbs-new`), false);
  assertMoved(target, beside);
  assert.deepEqual(oldLinks(checkout, inside), links, "the repair never reached the old copy");
  const again = plan(config, checkout);
  assert.deepEqual(again.actions, [], "recorded: a second run plans nothing");
});

test("LAY-R8, LAY-S5c (review B2): across filesystems, interrupted right after the rename (before the record), a rerun records, relinks and repairs; the old copy untouched", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { checkout, beside, inside } = checkoutWithWorktrees(join(scratch, "other-resume"));
  const { config, target } = newRoot(join(shm as string, "b"));
  const links = oldLinks(checkout, inside);
  const first = plan(config, checkout);
  await apply(first.actions.slice(0, first.actions.findIndex((action) => action.type === "renamePath") + 1));
  const resumed = plan(config, checkout);
  assert.deepEqual(resumed.stops, []);
  assert.deepEqual(resumed.actions.map((action) => action.type), ["writeUserFile", "relinkWorktrees", "repairWorktrees"]);
  await apply(resumed.actions);
  assertMoved(target, beside);
  assert.deepEqual(oldLinks(checkout, inside), links);
});

test("LAY-R8, LAY-S5c (review B3): the copy's check rejects a copy missing what git doesn't track (an untracked file)", async () => {
  const base = join(scratch, "check");
  const { checkout } = checkoutWithWorktrees(base);
  const copy = join(base, "copy");
  assert.equal(spawnSync("cp", ["-a", "--", checkout, copy]).status, 0);
  rmSync(join(copy, "notes.txt"));
  await assert.rejects(applyCheckoutAction({ type: "checkCopy", from: checkout, to: copy, git: true }), /notes\.txt: missing in the copy/);
});

// Review of LAY-S5c (minor): root can write anything: the unwritable case is the user's only.
test("LAY-R8 (a worktree it would break), LAY-S5c: a missing worktree, or one whose .git file can't be rewritten, stops before any change", { skip: process.getuid?.() === 0 && "as root, every file is writable" }, async () => {
  const base = join(scratch, "broken");
  const { checkout, beside } = checkoutWithWorktrees(base);
  const { config } = newRoot(base);
  chmodSync(join(beside, ".git"), 0o444);
  chmodSync(beside, 0o555);
  const locked = plan(config, checkout);
  assert.match(locked.stops.join("\n"), /\.git can't be rewritten by you: .*uncommitted changes/);
  chmodSync(beside, 0o755);
  chmodSync(join(beside, ".git"), 0o644);
  rmSync(beside, { recursive: true });
  const missing = plan(config, checkout);
  assert.match(missing.stops.join("\n"), /of shop is missing: the move can't repair it/);
  assert.deepEqual(missing.actions, []);
  assert.equal(existsSync(checkout), true, "nothing moved");
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, B1): a checkout given through a linked parent folder stops before any change, naming its real path (git records real paths)", async () => {
  const base = join(scratch, "linked");
  mkdirSync(join(base, "real"), { recursive: true });
  checkoutWithWorktrees(join(base, "real"));
  symlinkSync(join(base, "real"), join(base, "link"));
  const { config } = newRoot(base);
  const stopped = plan(config, join(base, "link", "src", "shop"));
  assert.match(stopped.stops.join("\n"), new RegExp(`is reached through a link: give the real path: ${join(base, "real", "src", "shop")}`));
  assert.deepEqual(stopped.actions, []);
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, S1): git's own variables inherited from the caller (GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE…, as in a git hook) never reach the move's git: the move is right, the other repository untouched", async () => {
  const base = join(scratch, "env");
  const { checkout, beside } = checkoutWithWorktrees(base);
  const { config, target } = newRoot(base);
  const other = join(base, "other");
  mkdirSync(other);
  git(other, "init", "-q", "-b", "main");
  const otherConfig = readFileSync(join(other, ".git", "config"), "utf8");
  const saved = { GIT_DIR: process.env.GIT_DIR, GIT_WORK_TREE: process.env.GIT_WORK_TREE, GIT_INDEX_FILE: process.env.GIT_INDEX_FILE, GIT_CONFIG_PARAMETERS: process.env.GIT_CONFIG_PARAMETERS };
  Object.assign(process.env, { GIT_DIR: join(other, ".git"), GIT_WORK_TREE: other, GIT_INDEX_FILE: join(other, ".git", "index"), GIT_CONFIG_PARAMETERS: "'core.worktree=/nowhere'" });
  try {
    const first = plan(config, checkout);
    assert.deepEqual(first.stops, []);
    await apply(first.actions);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  assertMoved(target, beside);
  assert.equal(readFileSync(join(other, ".git", "config"), "utf8"), otherConfig);
  assert.equal(existsSync(join(other, ".git", "worktrees")), false);
});

test("LAY-R8, LAY-S5c (review of LAY-S5c, S2): reading the worktrees' state never rewrites an index (git status without its optional lock): the old copy stays as it was", async () => {
  const base = join(scratch, "locks");
  const { checkout, inside } = checkoutWithWorktrees(base);
  const { config } = newRoot(base);
  // A tracked file's time changed, its content not: a plain git status refreshes the index and writes it.
  const later = new Date(Date.now() + 60_000);
  utimesSync(join(inside, "README.md"), later, later);
  utimesSync(join(checkout, ".gitignore"), later, later);
  const indexes = [join(checkout, ".git", "index"), join(checkout, ".git", "worktrees", "try", "index")];
  const before = indexes.map((path) => readFileSync(path));
  observeCheckouts(config, "/srv/nbs", { shop: checkout });
  assert.deepEqual(indexes.map((path) => readFileSync(path)), before);
});
