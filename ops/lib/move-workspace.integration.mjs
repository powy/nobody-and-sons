// Integration test of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): real
// renames, copies and checks on scratch folders, one filesystem (the scratch folder) and across filesystems (/dev/shm, a
// tmpfs). Runs as the current user: owners stay theirs, git fsck runs as them (as factory on a host, through runuser).
// Prerequisite: git and cp; /dev/shm writable (the cross-filesystem tests are skipped without it). Changes nothing
// outside its scratch folders.
// Run: node --test ops/lib/move-workspace.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, appendFileSync, constants, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { applyMoveAction, observeMoves } from "./move-workspace-io.mjs";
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

const configOf = (root, workspacesRoot) => ({ hostName: "box", root, workspacesRoot, libvirtPool: "nbs", projects: [{ name: "shop" }] });
const branches = (gitDir) => execFileSync("git", ["--git-dir", gitDir, "for-each-ref", "--format=%(refname)", "refs/heads/"], { encoding: "utf8" });
const fsck = (gitDir) => execFileSync("git", ["--git-dir", gitDir, "fsck", "--no-progress"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const run = async (config) => {
  const plan = planMoves(config, "shop", observeMoves(config, "shop", { fsck }));
  if (plan.stops.length) return plan;
  for (const action of plan.actions) await applyMoveAction(action, { fsck });
  return plan;
};

test("WS-R10: on one filesystem the mailbox and the archive are renamed into the workspace; a second run moves nothing", async () => {
  const root = join(scratch, "same", "srv");
  const work = join(scratch, "same", "work");
  mkdirSync(join(work, "shop-ws"), { recursive: true });
  oldHost(root);
  const config = configOf(root, work);
  const plan = await run(config);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["renamePath", "renamePath"]);
  assert.match(branches(join(work, "shop-ws", "development-buffer.git")), /refs\/heads\/feat\/pushed/);
  assert.equal(readFileSync(join(work, "shop-ws", "development-logs", "vm-logs", "2026-12-08_main.md"), "utf8"), "a raw log line\n");
  assert.equal(existsSync(join(root, "shop.git")), false);
  const again = await run(config);
  assert.deepEqual(again.actions, []);
  assert.deepEqual(again.stops, []);
});

test("WS-R10: across filesystems each folder is copied into .nbs-new, checked, renamed; the old copies stay; a second run counts them done", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const root = join(shm, "srv");
  const work = join(scratch, "cross", "work");
  mkdirSync(join(work, "shop-ws"), { recursive: true });
  oldHost(root);
  const config = configOf(root, work);
  const plan = await run(config);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["copyTree", "checkCopy", "renamePath", "copyTree", "checkCopy", "renamePath"]);
  const mailbox = join(work, "shop-ws", "development-buffer.git");
  assert.match(branches(mailbox), /refs\/heads\/feat\/pushed/);
  fsck(mailbox);
  const log = join(work, "shop-ws", "development-logs", "vm-logs", "2026-12-08_main.md");
  assert.equal(readFileSync(log, "utf8"), "a raw log line\n");
  assert.equal(statSync(log).mode & 0o777, 0o640, "modes kept");
  assert.equal(existsSync(join(root, "shop.git")), true, "the old copy is left for the user");
  assert.equal(readFileSync(join(root, "archive", "shop", "vm-logs", "2026-12-08_main.md"), "utf8"), "a raw log line\n", "raw logs are never deleted");
  assert.match(plan.notes.join("\n"), new RegExp(`${join(root, "archive", "shop")} is left`));
  assert.equal(existsSync(`${mailbox}.nbs-new`), false);
  const again = await run(config);
  assert.deepEqual(again.actions, []);
  assert.match(again.notes.join("\n"), /already matches/);
});

test("WS-R10: a copy that differs from its source fails its check: nothing is renamed, the .nbs-new stays and the next run stops on it", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const root = join(shm, "srv-bad");
  const work = join(scratch, "bad", "work");
  mkdirSync(join(work, "shop-ws"), { recursive: true });
  oldHost(root);
  const config = configOf(root, work);
  const plan = planMoves(config, "shop", observeMoves(config, "shop", { fsck }));
  const logs = plan.actions.filter((action) => action.to.includes("development-logs"));
  await applyMoveAction(logs[0], { fsck });
  // The source changes after the copy (a write the check must catch).
  appendFileSync(join(root, "archive", "shop", "vm-logs", "2026-12-08_main.md"), "late line\n");
  await assert.rejects(applyMoveAction(logs[1], { fsck }), /vm-logs\/2026-12-08_main\.md: size/);
  assert.equal(existsSync(join(work, "shop-ws", "development-logs")), false);
  const next = planMoves(config, "shop", observeMoves(config, "shop", { fsck }));
  assert.match(next.stops.join("\n"), /development-logs\.nbs-new is left from an interrupted copy/);
});

test("WS-R10: a target already there with other content stops before any change", async () => {
  const root = join(scratch, "other", "srv");
  const work = join(scratch, "other", "work");
  mkdirSync(join(work, "shop-ws", "development-logs"), { recursive: true });
  writeFileSync(join(work, "shop-ws", "development-logs", "not-from-the-archive"), "x\n");
  oldHost(root);
  const plan = planMoves(configOf(root, work), "shop", observeMoves(configOf(root, work), "shop", { fsck }));
  assert.match(plan.stops.join("\n"), /development-logs exists with other content/);
});

test("WS-R10 (arbiter): a target that passes the tree check but fails git fsck is not 'already matching'", { skip: !shmUsable && "no tmpfs at /dev/shm" }, async () => {
  const root = join(shm, "srv-fsck");
  const work = join(scratch, "fsck", "work");
  mkdirSync(join(work, "shop-ws"), { recursive: true });
  oldHost(root);
  const config = configOf(root, work);
  await run(config);
  const failing = () => {
    throw new Error("fsck: broken object");
  };
  const next = planMoves(config, "shop", observeMoves(config, "shop", { fsck: failing }));
  assert.match(next.stops.join("\n"), /development-buffer\.git exists with other content/);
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
  assert.deepEqual(observeMoves({ hostName: "box", root: join(scratch, "nowhere"), projects: [{ name: "shop" }] }, "shop", { fsck }), {});
});
