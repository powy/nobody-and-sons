// Integration test of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): real
// renames, copies and checks on scratch folders, one filesystem (the scratch folder) and across filesystems (/dev/shm, a
// tmpfs). Runs as the current user: owners stay theirs, git fsck runs as them (as factory on a host, through runuser).
// Prerequisite: git and cp; /dev/shm writable (the cross-filesystem tests are skipped without it). Changes nothing
// outside its scratch folders.
// Run: node --test ops/lib/move-workspace.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMoveAction, observeMove, observeMoves } from "./move-workspace-io.mjs";
import { symlinkSync } from "node:fs";
import { planMoves } from "./move-workspace-plan.mjs";

let scratch;
let shm;
const shmUsable = (() => {
  try {
    accessSync("/dev/shm", constants.W_OK);
    return statSync("/dev/shm").dev !== statSync(tmpdir()).dev;
  } catch {
    return false;
  }
})();

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-move-ws-"));
  if (shmUsable) shm = mkdtempSync("/dev/shm/nbs-move-ws-");
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
  if (shm) rmSync(shm, { recursive: true, force: true });
});

/** An old-layout root with one project: a bare repo holding a pushed branch, an archive with a raw log. */
const oldHost = (root) => {
  const seed = join(root, "..", `seed-${Math.random().toString(36).slice(2)}`);
  execFileSync("git", ["init", "--quiet", "-b", "main", seed]);
  execFileSync("git", ["-C", seed, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "--quiet", "--allow-empty", "-m", "start"]);
  execFileSync("git", ["-C", seed, "branch", "feat/pushed"]);
  mkdirSync(join(root, "archive", "shop", "vm-logs"), { recursive: true });
  execFileSync("git", ["clone", "--quiet", "--bare", seed, join(root, "shop.git")]);
  writeFileSync(join(root, "archive", "shop", "vm-logs", "2026-12-08_main.md"), "a raw log line\n", { mode: 0o640 });
  rmSync(seed, { recursive: true, force: true });
};

// LAY-S5a: the old root (--from) and the new one apart; across filesystems the new root is a tmpfs folder.
const configOf = (root) => ({ hostName: "box", root, layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }] });
/** A move's two roots under base, the old one with its project, the new one with exchange/shop/ made ahead. */
const rootsOf = (base, crossFs = false) => {
  const old = join(base, "old");
  mkdirSync(old, { recursive: true });
  const root = crossFs ? mkdtempSync(join(shm, "new-")) : join(base, "new");
  const work = join(root, "exchange", "shop");
  mkdirSync(work, { recursive: true });
  // LAY-D10 (review of LAY-S5a): root's staging folder (here the user's: the test runs as them), as move-workspace makes it.
  mkdirSync(join(root, ".nbs-move"), { mode: 0o700 });
  oldHost(old);
  return { old, root, work };
};
const branches = (gitDir) => execFileSync("git", ["--git-dir", gitDir, "for-each-ref", "--format=%(refname)", "refs/heads/"], { encoding: "utf8" });
const fsck = (gitDir) => execFileSync("git", ["--git-dir", gitDir, "fsck", "--no-progress"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const observe = (config, from, check = fsck) => observeMoves(config, "shop", { fsck: check, from });
const run = async (config, from) => {
  const plan = planMoves(config, "shop", observe(config, from), from);
  if (plan.stops.length) return plan;
  for (const action of plan.actions) await applyMoveAction(action, { fsck });
  return plan;
};

test("WS-R10: on one filesystem the mailbox and the archive are renamed into the workspace; a second run moves nothing", async () => {
  const { old, root, work } = rootsOf(join(scratch, "same"));
  const config = configOf(root);
  const plan = await run(config, old);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["renamePath", "renamePath"]);
  assert.match(branches(join(work, "mailbox.git")), /refs\/heads\/feat\/pushed/);
  assert.equal(readFileSync(join(work, "logs", "vm-logs", "2026-12-08_main.md"), "utf8"), "a raw log line\n");
  assert.equal(existsSync(join(old, "shop.git")), false);
  const again = await run(config, old);
  assert.deepEqual(again.actions, []);
  assert.deepEqual(again.stops, []);
});

test("WS-R10, LAY-D10: across filesystems each folder is copied into the staging folder, checked, renamed into exchange/; the old copies stay; a second run counts them done", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { old, root, work } = rootsOf(join(scratch, "cross"), true);
  const config = configOf(root);
  const plan = await run(config, old);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["copyTree", "checkCopy", "renamePath", "copyTree", "checkCopy", "renamePath"]);
  const mailbox = join(work, "mailbox.git");
  assert.match(branches(mailbox), /refs\/heads\/feat\/pushed/);
  fsck(mailbox);
  const log = join(work, "logs", "vm-logs", "2026-12-08_main.md");
  assert.equal(readFileSync(log, "utf8"), "a raw log line\n");
  assert.equal(statSync(log).mode & 0o777, 0o640, "modes kept");
  assert.equal(existsSync(join(old, "shop.git")), true, "the old copy is left for the user");
  assert.equal(readFileSync(join(old, "archive", "shop", "vm-logs", "2026-12-08_main.md"), "utf8"), "a raw log line\n", "raw logs are never deleted");
  assert.match(plan.notes.join("\n"), new RegExp(`${join(old, "archive", "shop")} is left`));
  assert.deepEqual(readdirSync(join(root, ".nbs-move")), [], "nothing left staged");
  const again = await run(config, old);
  assert.deepEqual(again.actions, []);
  assert.match(again.notes.join("\n"), /already matches/);
});

test("WS-R10, LAY-D10: a copy that differs from its source fails its check: nothing is renamed, the staged copy stays and the next run stops on it", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { old, root, work } = rootsOf(join(scratch, "bad"), true);
  const config = configOf(root);
  const plan = planMoves(config, "shop", observe(config, old), old);
  const logs = plan.actions.filter((action) => action.to.endsWith("/logs") || action.to.endsWith("/.nbs-move/shop-logs"));
  await applyMoveAction(logs[0], { fsck });
  // The source changes after the copy (a write the check must catch).
  appendFileSync(join(old, "archive", "shop", "vm-logs", "2026-12-08_main.md"), "late line\n");
  await assert.rejects(applyMoveAction(logs[1], { fsck }), /vm-logs\/2026-12-08_main\.md: size/);
  assert.equal(existsSync(join(work, "logs")), false);
  const next = planMoves(config, "shop", observe(config, old), old);
  assert.match(next.stops.join("\n"), /\.nbs-move\/shop-logs is left from an interrupted copy/);
});

test("WS-R10: a target already there with other content stops before any change", async () => {
  const { old, root, work } = rootsOf(join(scratch, "other"));
  mkdirSync(join(work, "logs"), { recursive: true });
  writeFileSync(join(work, "logs", "not-from-the-archive"), "x\n");
  const plan = planMoves(configOf(root), "shop", observe(configOf(root), old), old);
  assert.match(plan.stops.join("\n"), /logs exists with other content/);
});

test("WS-R10 (arbiter): a target that passes the tree check but fails git fsck is not 'already matching'", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { old, root } = rootsOf(join(scratch, "fsck"), true);
  const config = configOf(root);
  await run(config, old);
  const failing = () => {
    throw new Error("fsck: broken object");
  };
  const next = planMoves(config, "shop", observe(config, old, failing), old);
  assert.match(next.stops.join("\n"), /mailbox\.git exists with other content/);
});

test("WS-R10 (review): at apply time a source swapped for a link is refused, by the rename and by the copy's check", async () => {
  const base = join(scratch, "swap");
  mkdirSync(join(base, "real"), { recursive: true });
  symlinkSync(join(base, "real"), join(base, "link"));
  await assert.rejects(applyMoveAction({ type: "renamePath", from: join(base, "link"), to: join(base, "moved") }, { fsck }), /link\b.*not a folder/);
  assert.equal(existsSync(join(base, "moved")), false);
  symlinkSync(join(base, "real"), join(base, "copy.nbs-new"));
  await assert.rejects(applyMoveAction({ type: "checkCopy", from: join(base, "link"), to: join(base, "copy.nbs-new"), git: false }, { fsck }), /not a folder/);
});

test("WS-R10 (review): without the setting nothing is observed (the old paths would be walked for nothing)", () => {
  assert.deepEqual(observeMoves({ hostName: "box", root: join(scratch, "nowhere"), projects: [{ name: "shop" }] }, "shop", { fsck, from: join(scratch, "nowhere-old") }), {});
});

test("LAY-R3, R8 (LAY-S5a): the moves into exchange/shop/ walk from the root: exchange/shop/ swapped for a link after the plan, the rename and the copy are refused, nothing written through it", async () => {
  const { old, root, work } = rootsOf(join(scratch, "walk"));
  const config = configOf(root);
  const plan = planMoves(config, "shop", observe(config, old), old);
  assert.deepEqual(plan.stops, []);
  // factory swaps its exchange/shop/ for a link to a folder of its choosing.
  const elsewhere = join(scratch, "walk", "elsewhere");
  mkdirSync(elsewhere, { recursive: true });
  rmSync(work, { recursive: true });
  symlinkSync(elsewhere, work);
  for (const action of plan.actions) await assert.rejects(applyMoveAction(action, { fsck }), /link|ELOOP|ENOTDIR/, action.type);
  assert.deepEqual(readdirSync(elsewhere), [], "nothing written through the link");
  assert.equal(existsSync(join(old, "shop.git")), true, "nothing moved");
  // A copy is never made in the walked folder (LAY-D10, review of LAY-S5a): one asked for is a plan error, never run.
  const copy = { type: "copyTree", from: join(old, "shop.git"), to: join(work, "mailbox.git.nbs-new"), walkFrom: root };
  await assert.rejects(applyMoveAction(copy, { fsck }), /plan error/);
  assert.deepEqual(readdirSync(elsewhere), []);
});

test("LAY-R8 (LAY-S5a): the plan is read from --from's old root, never the new root (which has no old layout)", () => {
  const { old, root } = rootsOf(join(scratch, "from"));
  const observed = observe(configOf(root), old);
  assert.equal(observed.mailbox.source.exists, true, "the old bare repo, under --from");
  assert.equal(observed.logs.source.exists, true, "the old archive, under --from");
});

test("LAY-R3, R8 (review of the LAY-S5a tests, m4): the sources walk from --from too: a folder of the old root swapped for a link after the plan, the rename and the copy are refused, the link's target untouched", async () => {
  const { old, root, work } = rootsOf(join(scratch, "source-walk"));
  const config = configOf(root);
  const plan = planMoves(config, "shop", observe(config, old), old);
  assert.deepEqual(plan.stops, []);
  // factory swaps the old archive/ for a link to a folder holding a shop/ of someone else's.
  const elsewhere = join(scratch, "source-walk", "elsewhere");
  mkdirSync(join(elsewhere, "shop"), { recursive: true });
  writeFileSync(join(elsewhere, "shop", "not-factory-s"), "x\n");
  rmSync(join(old, "archive"), { recursive: true });
  symlinkSync(elsewhere, join(old, "archive"));
  const logs = plan.actions.find((action) => action.type === "renamePath" && action.to === join(work, "logs"));
  await assert.rejects(applyMoveAction(logs, { fsck }), /link|ELOOP|ENOTDIR/);
  // The copy into root's staging folder (LAY-D10, review of LAY-S5a): its source walked too.
  const copy = { type: "copyTree", from: join(old, "archive", "shop"), to: join(root, ".nbs-move", "shop-logs"), sourceWalkFrom: old };
  await assert.rejects(applyMoveAction(copy, { fsck }), /link|ELOOP|ENOTDIR/);
  assert.equal(readFileSync(join(elsewhere, "shop", "not-factory-s"), "utf8"), "x\n");
  assert.equal(existsSync(join(work, "logs")), false);
  assert.equal(existsSync(join(root, ".nbs-move", "shop-logs")), false);
});

test("LAY-D10 (review of LAY-S5a): a copy writes nothing in exchange/shop/ before its final rename, and refuses a target that already exists (never merged into)", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const { old, root, work } = rootsOf(join(scratch, "staged"), true);
  const config = configOf(root);
  const plan = planMoves(config, "shop", observe(config, old), old);
  const [copy, check] = plan.actions;
  assert.deepEqual([copy.type, check.type], ["copyTree", "checkCopy"]);
  await applyMoveAction(copy, { fsck });
  await applyMoveAction(check, { fsck });
  assert.deepEqual(readdirSync(work), [], "nothing in exchange/shop/ before the rename");
  // A copy into a target there already (made by someone else since the plan) is refused, whatever it holds.
  await assert.rejects(applyMoveAction(copy, { fsck }), /exists already|appeared since the plan/);
});

// Re-review of LAY-S5a (3): a staged copy behind a folder the user can't pass (root's 700 .nbs-move/) is unreadable,
// never a leftover.
test("LAY-D10 (re-review 3): a staging path that can't be checked is observed as unreadable, not as a leftover", () => {
  const base = mkdtempSync(join(scratch, "hidden-"));
  const closed = join(base, ".nbs-move");
  mkdirSync(join(closed, "shop-mailbox"), { recursive: true });
  mkdirSync(join(base, "old.git"));
  execFileSync("chmod", ["000", closed]);
  try {
    const facts = observeMove({ from: join(base, "old.git"), to: join(base, "mailbox.git"), git: true }, { fsck: null, staging: join(closed, "shop-mailbox") });
    assert.equal(facts.leftover, "unreadable");
    const none = observeMove({ from: join(base, "old.git"), to: join(base, "mailbox.git"), git: true }, { fsck: null, staging: join(base, "nothing-here") });
    assert.equal(none.leftover, false);
  } finally {
    execFileSync("chmod", ["700", closed]);
  }
});
