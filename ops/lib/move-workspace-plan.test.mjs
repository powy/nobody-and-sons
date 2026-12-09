import { test } from "node:test";
import assert from "node:assert/strict";
import { describeAction } from "./plan.mjs";
import { planMoveProject, projectMoves, treeDifferences } from "./move-workspace-plan.mjs";

// WS-R10, WS-S5a: one project's mailbox and archive moved from the old layout into its workspace.
const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }] };
const ws = "/home/me/work/projects/shop-ws";
// LAY-R2: the mailbox and the logs go to exchange/<project>/; the old layout is under the same root (LAY-S1; LAY-S5 adds --from).
const ex = "/home/me/work/exchange/shop";
const dir = (owner, group, mode) => ({ exists: true, kind: "dir", owner, group, mode });

/** A host in the old layout, the user's workspaces root ready, nothing moved yet; both moves on one filesystem. */
const facts = (moves = {}) => ({
  passwd: [{ name: "me", uid: 1000, gid: 1000, home: "/home/me", shell: "/bin/bash" }],
  instanceRecord: null,
  vmState: "shut off",
  hourlyActive: false,
  paths: {
    "/": dir("root", "root", 0o755),
    "/home": dir("root", "root", 0o755),
    "/home/me": dir("me", "me", 0o751),
    "/home/me/work": dir("me", "me", 0o755),
    // LAY-R4: made by install-host (LAY-S2).
    "/home/me/work/projects": dir("me", "me", 0o755),
    "/home/me/work/nbs-instance": dir("me", "me", 0o755),
  },
  moves: {
    mailbox: { source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, target: { exists: false }, targetDev: 1, targetFree: 10 ** 9, leftover: false, matches: null, ...moves.mailbox },
    logs: { source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, target: { exists: false }, targetDev: 1, targetFree: 10 ** 9, leftover: false, matches: null, ...moves.logs },
  },
});

const moveActions = (plan) => plan.actions.filter((action) => ["renamePath", "copyTree", "checkCopy"].includes(action.type));

test("WS-R10: the two moves of a project: the bare repo to its mailbox, the archive to exchange/<project>/logs/", () => {
  assert.deepEqual(projectMoves(config, "shop"), [
    { what: "mailbox", from: "/home/me/work/shop.git", to: `${ex}/mailbox.git`, git: true },
    { what: "logs", from: "/home/me/work/archive/shop", to: `${ex}/logs`, git: false },
  ]);
});

test("WS-R10: on one filesystem each move is a rename, after the workspace and worktrees/ are made (the user's, 755)", () => {
  const plan = planMoveProject(config, "shop", facts());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.slice(0, 2).map((action) => [action.type, action.path, action.owner, action.mode]), [
    ["createDir", ws, "me", 0o755],
    ["createDir", `${ws}/worktrees`, "me", 0o755],
  ]);
  assert.deepEqual(moveActions(plan), [
    { type: "renamePath", from: "/home/me/work/shop.git", to: `${ex}/mailbox.git` },
    { type: "renamePath", from: "/home/me/work/archive/shop", to: `${ex}/logs` },
  ]);
});

test("WS-R10: across filesystems: a copy into <target>.nbs-new, its check, then the rename; the old copy is left and named", () => {
  const plan = planMoveProject(config, "shop", facts({ mailbox: { targetDev: 2 } }));
  assert.deepEqual(moveActions(plan).slice(0, 3), [
    { type: "copyTree", from: "/home/me/work/shop.git", to: `${ex}/mailbox.git.nbs-new` },
    { type: "checkCopy", from: "/home/me/work/shop.git", to: `${ex}/mailbox.git.nbs-new`, git: true },
    { type: "renamePath", from: `${ex}/mailbox.git.nbs-new`, to: `${ex}/mailbox.git` },
  ]);
  assert.match(plan.notes.join("\n"), /\/home\/me\/work\/shop\.git is left .*remove it yourself/);
});

test("WS-R10: idempotent: moved (source gone, target there) plans no move; a project without an old copy is a note", () => {
  const moved = planMoveProject(config, "shop", facts({ mailbox: { source: { exists: false }, target: { exists: true, kind: "dir" } }, logs: { source: { exists: false }, target: { exists: true, kind: "dir" } } }));
  assert.deepEqual(moved.stops, []);
  assert.deepEqual(moveActions(moved), []);
  const none = planMoveProject(config, "shop", facts({ logs: { source: { exists: false } } }));
  assert.match(none.notes.join("\n"), /\/home\/me\/work\/archive\/shop doesn't exist: nothing to move/);
});

test("WS-R10: resumable: a leftover .nbs-new stops with what to remove; a target matching the left-behind source counts as done", () => {
  const leftover = planMoveProject(config, "shop", facts({ mailbox: { leftover: true, targetDev: 2 } }));
  assert.match(leftover.stops.join("\n"), /mailbox\.git\.nbs-new is left from an interrupted copy: remove it/);
  assert.deepEqual(leftover.actions, []);
  const done = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind: "dir" }, matches: true, targetDev: 2 } }));
  assert.deepEqual(done.stops, []);
  assert.deepEqual(moveActions(done).filter((action) => action.to?.startsWith(`${ex}/mailbox.git`)), []);
  assert.match(done.notes.join("\n"), /mailbox\.git already matches \/home\/me\/work\/shop\.git/);
});

test("WS-R10: stops before any change: a target with other content, a source that is a link, a running VM, the hourly pass running, no setting", () => {
  const cases = [
    [facts({ logs: { target: { exists: true, kind: "dir" }, matches: false } }), /logs exists with other content/],
    [facts({ mailbox: { source: { exists: true, kind: "symlink", dev: 1 } } }), /\/home\/me\/work\/shop\.git is not a folder/],
    [{ ...facts(), vmState: "running" }, /VM nbs-shop is running: shut it down/],
    [{ ...facts(), vmState: "paused" }, /VM nbs-shop is paused/],
    [{ ...facts(), hourlyActive: true }, /hourly pass is running/],
  ];
  for (const [observed, reason] of cases) {
    const plan = planMoveProject(config, "shop", observed);
    assert.match(plan.stops.join("\n"), reason);
    assert.deepEqual(plan.actions, []);
  }
  assert.match(planMoveProject({ ...config, layout: undefined }, "shop", facts()).stops.join("\n"), /layout is not split in the host file: the move to it comes with LAY-S5/);
});

test("WS-R6: the workspace's chain is checked before root acts in it", () => {
  const plan = planMoveProject(config, "shop", { ...facts(), paths: { ...facts().paths, "/home/me/work": dir("me", "me", 0o777) } });
  assert.match(plan.stops.join("\n"), /\/home\/me\/work is writable by others/);
  assert.deepEqual(plan.actions, []);
});

test("WS-R10: a copy's check compares every entry's kind, size, owner and mode, never following links", () => {
  const entry = (rel, extra = {}) => ({ rel, kind: "file", size: 3, uid: 990, gid: 990, mode: 0o640, ...extra });
  const source = [entry("."), entry("refs/heads/feat", { size: 41 }), entry("hooks/pre-receive", { uid: 0, gid: 0, mode: 0o755 })];
  assert.deepEqual(treeDifferences(source, source), []);
  assert.deepEqual(treeDifferences(source, source.slice(0, 2)), ["hooks/pre-receive: missing in the copy"]);
  assert.deepEqual(treeDifferences(source, [...source, entry("extra")]), ["extra: only in the copy"]);
  assert.deepEqual(treeDifferences(source, [source[0], entry("refs/heads/feat", { size: 40 }), source[2]]), ["refs/heads/feat: size 41 → 40"]);
  assert.deepEqual(treeDifferences(source, [source[0], source[1], entry("hooks/pre-receive", { uid: 990, gid: 0, mode: 0o755 })]), ["hooks/pre-receive: owner 0:0 → 990:0"]);
  assert.deepEqual(treeDifferences(source, [source[0], source[1], entry("hooks/pre-receive", { uid: 0, gid: 0, mode: 0o775 })]), ["hooks/pre-receive: mode 755 → 775"]);
  assert.deepEqual(treeDifferences([entry("x", { kind: "symlink" })], [entry("x")]), ["x: symlink → file"]);
});

test("WS-R10: the plan says what each new step does", () => {
  assert.equal(describeAction({ type: "renamePath", from: "/a", to: "/b" }), "move /a to /b (a rename: same filesystem)");
  assert.equal(describeAction({ type: "copyTree", from: "/a", to: "/b.nbs-new" }), "copy /a into /b.nbs-new, keeping owners and modes (cp -a)");
  assert.equal(describeAction({ type: "checkCopy", from: "/a", to: "/b.nbs-new", git: true }), "check /b.nbs-new against /a (kinds, sizes, owners, modes; git fsck as factory)");
  assert.equal(describeAction({ type: "checkCopy", from: "/a", to: "/b.nbs-new", git: false }), "check /b.nbs-new against /a (kinds, sizes, owners, modes)");
});

test("WS-R10 (arbiter): a copy across filesystems needs free space for the files plus 10 %: short, it stops before any change; a rename needs none", () => {
  const short = planMoveProject(config, "shop", facts({ logs: { targetDev: 2, source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, targetFree: 1099 } }));
  assert.match(short.stops.join("\n"), /logs: 1099 bytes free.*1100 needed/);
  assert.deepEqual(short.actions, []);
  assert.deepEqual(planMoveProject(config, "shop", facts({ logs: { targetDev: 2, targetFree: 1100 } })).stops, []);
  assert.deepEqual(planMoveProject(config, "shop", facts({ logs: { targetFree: 0 } })).stops, [], "a rename uses no space");
});

test("WS-R10 (arbiter): a target that is a link or not a folder stops, even if it matches (never the old root through a link)", () => {
  for (const kind of ["symlink", "file"]) {
    const plan = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind }, matches: true } }));
    assert.match(plan.stops.join("\n"), /mailbox\.git is not a folder/, kind);
  }
});

test("WS-R10 (arbiter): special mode bits count: a mailbox's setgid lost in a copy is a difference", () => {
  const top = (mode) => [{ rel: ".", kind: "dir", size: 4096, uid: 990, gid: 990, mode }];
  assert.deepEqual(treeDifferences(top(0o42750), top(0o40750)), [".: mode 2750 → 750"]);
});

test("WS-R10 (review): the copies to one filesystem are counted together: each fitting alone, both together too big, stops", () => {
  const each = { targetDev: 2, source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, targetFree: 1500 };
  const plan = planMoveProject(config, "shop", facts({ mailbox: each, logs: each }));
  assert.match(plan.stops.join("\n"), /1500 bytes free.*2200 needed/);
  assert.deepEqual(plan.actions, []);
});

test("WS-R10 (review): the VM's state must be known and shut off; the hourly pass's state must be known and not running", () => {
  for (const state of ["idle", "crashed", "unknown"]) assert.match(planMoveProject(config, "shop", { ...facts(), vmState: state }).stops.join("\n"), /VM nbs-shop/, state);
  assert.deepEqual(planMoveProject(config, "shop", { ...facts(), vmState: null }).stops, [], "no VM at all");
  assert.match(planMoveProject(config, "shop", { ...facts(), hourlyActive: null }).stops.join("\n"), /hourly pass.*can't be read/);
});

test("WS-R10 (review): a source or target that can't be read without root, or a match that can't be checked, stops: run with sudo", () => {
  const unread = planMoveProject(config, "shop", facts({ logs: { source: { unreadable: true } } }));
  assert.match(unread.stops.join("\n"), /\/home\/me\/work\/archive\/shop cannot be checked without root: run with sudo/);
  const unchecked = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind: "dir" }, matches: "unknown" } }));
  assert.match(unchecked.stops.join("\n"), /mailbox\.git can't be compared with \/home\/me\/work\/shop\.git without root: run with sudo/);
});
