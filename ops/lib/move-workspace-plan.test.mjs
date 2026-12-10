import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { describeAction } from "./plan.mjs";
import { planMoveProject, projectMoves, stagingLock, stagingLockStops, treeDifferences } from "./move-workspace-plan.mjs";

// WS-R10, WS-S5a: one project's mailbox and archive moved from the old layout into its workspace.
const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }] };
const ws = "/home/me/work/projects/shop-ws";
// LAY-R2, R8: the mailbox and the logs go to exchange/<project>/ from the old root given by --from (LAY-S5a).
const ex = "/home/me/work/exchange/shop";
const dir = (owner, group, mode) => ({ exists: true, kind: "dir", owner, group, mode });

// LAY-R3, R8: the target walked from the new root; the source from the old root (factory's folders on the way), or from
// the new root for a copy's final rename (review of the LAY-S5a tests, m4).
const walked = { walkFrom: "/home/me/work" };
const fromOld = { ...walked, sourceWalkFrom: "/srv/nbs" };
const fromNew = { ...walked, sourceWalkFrom: "/home/me/work" };
// LAY-D8, D9: the record names the old root and each finished move's target, written by the user's migrate-layout.
const recorded = (from, moved = []) => `${JSON.stringify({ from, moved })}\n`;

// LAY-D10 (review of LAY-S5a): a copy is made in root's staging folder <root>/.nbs-move/, on exchange/'s filesystem
// unless a case says otherwise.
const staging = "/home/me/work/.nbs-move";
const sameStaging = (move) => ({ stagingDev: move.targetDev, ...move });

/** A host in the old layout, the user's workspaces root ready, nothing moved yet; both moves on one filesystem. */
const facts = (moves = {}) => ({
  // LAY-R8: the old root, given by --from; the move's record (LAY-D8), its text: none yet.
  from: "/srv/nbs",
  record: null,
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
    // LAY-R3: factory's exchange/ and exchange/shop/, there already (a second project, or an earlier run).
    "/home/me/work/exchange": dir("factory", "factory", 0o2750),
    [ex]: dir("factory", "factory", 0o2750),
  },
  moves: {
    mailbox: sameStaging({ source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, target: { exists: false }, targetDev: 1, targetFree: 10 ** 9, leftover: false, matches: null, ...moves.mailbox }),
    logs: sameStaging({ source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, target: { exists: false }, targetDev: 1, targetFree: 10 ** 9, leftover: false, matches: null, ...moves.logs }),
  },
});

const moveActions = (plan) => plan.actions.filter((action) => ["renamePath", "copyTree", "checkCopy", "fsckCopy"].includes(action.type));

test("WS-R10: the two moves of a project: the bare repo to its mailbox, the archive to exchange/<project>/logs/", () => {
  assert.deepEqual(projectMoves(config, "shop", "/srv/nbs"), [
    { what: "mailbox", from: "/srv/nbs/shop.git", to: `${ex}/mailbox.git`, git: true },
    { what: "logs", from: "/srv/nbs/archive/shop", to: `${ex}/logs`, git: false },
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
    { type: "renamePath", from: "/srv/nbs/shop.git", to: `${ex}/mailbox.git`, ...fromOld },
    { type: "renamePath", from: "/srv/nbs/archive/shop", to: `${ex}/logs`, ...fromOld },
  ]);
});

test("WS-R10, LAY-D10: across filesystems: a copy into root's staging folder (never in factory's exchange/), its check, then the rename into exchange/; the old copy is left and named", () => {
  const plan = planMoveProject(config, "shop", facts({ mailbox: { targetDev: 2 } }));
  // Re-review of LAY-S5a (1): root's check without git; factory's git fsck its own step after it.
  assert.deepEqual(moveActions(plan).slice(0, 4), [
    { type: "copyTree", from: "/srv/nbs/shop.git", to: `${staging}/shop-mailbox`, sourceWalkFrom: "/srv/nbs" },
    { type: "checkCopy", from: "/srv/nbs/shop.git", to: `${staging}/shop-mailbox`, git: false, sourceWalkFrom: "/srv/nbs" },
    { type: "fsckCopy", path: `${staging}/shop-mailbox` },
    { type: "renamePath", from: `${staging}/shop-mailbox`, to: `${ex}/mailbox.git`, ...fromNew },
  ]);
  assert.match(plan.notes.join("\n"), /\/srv\/nbs\/shop\.git is left .*remove it yourself/);
});

test("WS-R10: idempotent: moved (source gone, target there) plans no move; a project without an old copy is a note", () => {
  const moved = planMoveProject(config, "shop", facts({ mailbox: { source: { exists: false }, target: { exists: true, kind: "dir" } }, logs: { source: { exists: false }, target: { exists: true, kind: "dir" } } }));
  assert.deepEqual(moved.stops, []);
  assert.deepEqual(moveActions(moved), []);
  const none = planMoveProject(config, "shop", facts({ logs: { source: { exists: false } } }));
  assert.match(none.notes.join("\n"), /\/srv\/nbs\/archive\/shop doesn't exist: nothing to move/);
});

test("WS-R10, LAY-D10: resumable: a leftover staged copy stops with what to remove (root's: with sudo); a target matching the left-behind source counts as done", () => {
  const leftover = planMoveProject(config, "shop", facts({ mailbox: { leftover: true, targetDev: 2 } }));
  assert.match(leftover.stops.join("\n"), /\/home\/me\/work\/\.nbs-move\/shop-mailbox is left from an interrupted copy: remove it \(sudo rm -rf \/home\/me\/work\/\.nbs-move\/shop-mailbox\)/);
  assert.deepEqual(leftover.actions, []);
  const done = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind: "dir" }, matches: true, targetDev: 2 } }));
  assert.deepEqual(done.stops, []);
  assert.deepEqual(moveActions(done).filter((action) => action.to?.startsWith(`${ex}/mailbox.git`)), []);
  assert.match(done.notes.join("\n"), /mailbox\.git already matches \/srv\/nbs\/shop\.git/);
});

test("WS-R10: stops before any change: a target with other content, a source that is a link, a running VM, the hourly pass running, no setting", () => {
  const cases = [
    [facts({ logs: { target: { exists: true, kind: "dir" }, matches: false } }), /logs exists with other content/],
    [facts({ mailbox: { source: { exists: true, kind: "symlink", dev: 1 } } }), /\/srv\/nbs\/shop\.git is not a folder/],
    [{ ...facts(), vmState: "running" }, /VM nbs-shop is running: shut it down/],
    [{ ...facts(), vmState: "paused" }, /VM nbs-shop is paused/],
    [{ ...facts(), hourlyActive: true }, /hourly pass is running/],
  ];
  for (const [observed, reason] of cases) {
    const plan = planMoveProject(config, "shop", observed);
    assert.match(plan.stops.join("\n"), reason);
    assert.deepEqual(plan.actions, []);
  }
  assert.match(planMoveProject({ ...config, layout: undefined }, "shop", facts()).stops.join("\n"), /layout is not split in the host file: set layout: "split" there, then run migrate-layout --from <old root>/);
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
  assert.match(unread.stops.join("\n"), /\/srv\/nbs\/archive\/shop cannot be checked without root: run with sudo/);
  const unchecked = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind: "dir" }, matches: "unknown" } }));
  assert.match(unchecked.stops.join("\n"), /mailbox\.git can't be compared with \/srv\/nbs\/shop\.git without root: run with sudo/);
});

// LAY-S5a: the old root comes from --from; under the split layout, config.root is the new root.
test("LAY-R8: without --from, or with an old root that is not a plain absolute path or overlaps the new root, nothing is planned", () => {
  const cases = [
    [undefined, /--from <old root> is needed/],
    ["srv/nbs", /--from srv\/nbs: an absolute path/],
    ["/", /--from \/: an absolute path/],
    ["/srv/../srv/nbs", /--from \/srv\/\.\.\/srv\/nbs: an absolute path/],
    ["/home/me/work", /--from \/home\/me\/work overlaps the new root \/home\/me\/work/],
    ["/home/me/work/old", /--from \/home\/me\/work\/old overlaps the new root/],
    ["/home/me", /--from \/home\/me overlaps the new root/],
  ];
  for (const [from, reason] of cases) {
    const plan = planMoveProject(config, "shop", { ...facts(), from });
    assert.match(plan.stops.join("\n"), reason, String(from));
    assert.deepEqual(plan.actions, [], String(from));
  }
  // A sibling whose name starts with the root's is apart.
  assert.deepEqual(planMoveProject(config, "shop", { ...facts(), from: "/home/me/work-old" }).stops, []);
});

test("LAY-R3, R8: exchange/ missing, the move makes it as install-host would (root, the user's root its parent: factory's, 2750), then exchange/shop/ by factory, before any move", () => {
  const { [ex]: _gone, "/home/me/work/exchange": _also, ...paths } = facts().paths;
  const plan = planMoveProject(config, "shop", { ...facts(), paths });
  assert.deepEqual(plan.stops, []);
  const made = plan.actions.filter((action) => ["/home/me/work/exchange", ex].includes(action.path));
  assert.deepEqual(made.map((action) => [action.type, action.path, action.owner, action.group, action.mode]), [
    ["createDir", "/home/me/work/exchange", "factory", "factory", 0o2750],
    ["makeDirAsFactory", ex, undefined, undefined, 0o2750],
  ]);
  const firstMove = plan.actions.findIndex((action) => action.type === "renamePath");
  assert.ok(plan.actions.indexOf(made.at(-1)) < firstMove, "the folders before the moves");
  // exchange/ there, exchange/shop/ missing: only factory's mkdir.
  const { [ex]: _only, ...withExchange } = facts().paths;
  const second = planMoveProject(config, "shop", { ...facts(), paths: withExchange });
  assert.deepEqual(second.actions.filter((action) => ["/home/me/work/exchange", ex].includes(action.path)).map((action) => action.type), ["makeDirAsFactory"]);
});

test("LAY-R3, R8: an exchange/ or exchange/shop/ that is a link, not factory's or writable by others stops before any change (never taken over)", () => {
  const cases = [
    ["/home/me/work/exchange", { exists: true, kind: "symlink" }, /exchange is a link/],
    ["/home/me/work/exchange", dir("me", "me", 0o2750), /exchange belongs to me, not to factory/],
    ["/home/me/work/exchange", dir("factory", "factory", 0o2777), /exchange is writable by others/],
    [ex, { exists: true, kind: "symlink" }, /exchange\/shop is a link/],
    [ex, dir("factory", "me", 0o2750), /exchange\/shop has group me, not factory/],
    [ex, { exists: true, kind: "file", owner: "factory", group: "factory", mode: 0o640 }, /exchange\/shop is not a folder/],
  ];
  for (const [path, observed, reason] of cases) {
    const plan = planMoveProject(config, "shop", { ...facts(), paths: { ...facts().paths, [path]: observed } });
    assert.match(plan.stops.join("\n"), reason, path);
    assert.deepEqual(plan.actions, [], path);
  }
});

test("LAY-R3, R8: every step below factory's exchange/shop/ walks there from the new root, and every source from its root (the old root's folders are factory's too): no link followed on the way", () => {
  for (const extra of [{}, { mailbox: { targetDev: 2 }, logs: { targetDev: 2 } }]) {
    const plan = planMoveProject(config, "shop", facts(extra));
    // Every step root takes below it; factory's own (makeDirAsFactory: its own process, never walked, LAY-S3) aside.
    const below = plan.actions.filter((action) => (action.to ?? action.path)?.startsWith(`${ex}/`) && !action.type.endsWith("AsFactory"));
    assert.ok(below.length >= 2);
    for (const action of below) assert.equal(action.walkFrom, "/home/me/work", `${action.type} ${action.to ?? action.path}`);
    // fsckCopy has no source: factory's own process, by the real path (re-review of LAY-S5a, 1).
    for (const action of moveActions(plan).filter((action) => action.type !== "fsckCopy")) assert.equal(action.sourceWalkFrom, action.from.startsWith("/srv/nbs/") ? "/srv/nbs" : "/home/me/work", `${action.type} ${action.from}`);
    assert.equal(plan.actions.find((action) => action.path === ws)?.walkFrom, undefined, "the user's workspace: no walk");
  }
});

// LAY-D9 (the director's decision, by: agent): a later run (a resume, LAY-S5b's) never needs a raw log or a left copy
// deleted to go on; "already moved" only for a target the record lists as moved (a finished step), never guessed.
test("LAY-D9: a target the record lists as moved from this --from, its old copy left, is already moved (a note, no action), whatever changed in the target since", () => {
  const changed = { target: { exists: true, kind: "dir" }, matches: false, targetDev: 2 };
  const plan = planMoveProject(config, "shop", { ...facts({ mailbox: changed, logs: changed }), record: recorded("/srv/nbs", [`${ex}/mailbox.git`, `${ex}/logs`]) });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moveActions(plan), []);
  assert.match(plan.notes.join("\n"), /mailbox\.git: already moved: the old copy left at \/srv\/nbs\/shop\.git/);
  assert.match(plan.notes.join("\n"), /logs: already moved: the old copy left at \/srv\/nbs\/archive\/shop/);
});

test("LAY-D9: a target with other content that the record doesn't list as moved stops, saying what to do (a writer's files, e.g. the hourly pass's logs/ after an interruption: move them aside)", () => {
  const changed = { target: { exists: true, kind: "dir" }, matches: false };
  for (const record of [recorded("/srv/nbs"), recorded("/srv/nbs", [`${ex}/mailbox.git`])]) {
    const plan = planMoveProject(config, "shop", { ...facts({ logs: changed }), record });
    assert.match(plan.stops.join("\n"), /\/home\/me\/work\/exchange\/shop\/logs exists with other content and is not recorded as moved: move its files aside \(not \/srv\/nbs\/archive\/shop: the raw logs\), then run again/, record);
    assert.deepEqual(plan.actions, [], record);
  }
});

test("LAY-D9: a record naming another old root stops; no record keeps the stop on a target with other content; an unreadable record stops", () => {
  const changed = { target: { exists: true, kind: "dir" }, matches: false };
  const cases = [
    [recorded("/srv/other", [`${ex}/mailbox.git`]), /moved-from\.json records a move from \/srv\/other, not \/srv\/nbs/],
    [null, /mailbox\.git exists with other content/],
    ["not json", /moved-from\.json can't be read/],
    [JSON.stringify({ from: "/srv/nbs", moved: "x" }), /moved-from\.json can't be read/],
  ];
  for (const [record, reason] of cases) {
    const plan = planMoveProject(config, "shop", { ...facts({ mailbox: changed }), record });
    assert.match(plan.stops.join("\n"), reason, String(record));
    assert.deepEqual(plan.actions, [], String(record));
  }
  // Another record with nothing moved yet stops too: one host moves from one old root.
  assert.match(planMoveProject(config, "shop", { ...facts(), record: recorded("/srv/other") }).stops.join("\n"), /records a move from \/srv\/other/);
});

// Review of the LAY-S5a tests, m6: after the move a project has what add-project makes, the drops included.
test("LAY-R2, R8: the move makes exchange/shop/'s drops as add-project does: from-vm/ by factory (its own process: no walk), to-vm/ by root (the user's, group factory, 2750), walked", () => {
  const plan = planMoveProject(config, "shop", facts());
  const drop = (path) => plan.actions.find((action) => action.path === path);
  assert.deepEqual(drop(`${ex}/from-vm`), { type: "makeDirAsFactory", path: `${ex}/from-vm`, mode: 0o2750 });
  assert.deepEqual([drop(`${ex}/to-vm`)?.type, drop(`${ex}/to-vm`)?.owner, drop(`${ex}/to-vm`)?.group, drop(`${ex}/to-vm`)?.mode, drop(`${ex}/to-vm`)?.walkFrom], ["createDir", "me", "factory", 0o2750, "/home/me/work"]);
  const there = { ...facts().paths, [`${ex}/from-vm`]: dir("factory", "factory", 0o2750), [`${ex}/to-vm`]: dir("me", "factory", 0o2750) };
  assert.equal(planMoveProject(config, "shop", { ...facts(), paths: there }).actions.some((action) => action.path?.endsWith("-vm")), false, "made already: nothing");
});

// Arbiter, round 3 (gap 2): one rule everywhere: a record without `moved` has no move recorded.
test("LAY-D9: a record without moved names this --from with no move recorded: a target with other content stops; nothing moved yet goes on", () => {
  const bare = `${JSON.stringify({ from: "/srv/nbs" })}\n`;
  const changed = { target: { exists: true, kind: "dir" }, matches: false };
  assert.match(planMoveProject(config, "shop", { ...facts({ logs: changed }), record: bare }).stops.join("\n"), /logs exists with other content and is not recorded as moved/);
  const fresh = planMoveProject(config, "shop", { ...facts(), record: bare });
  assert.deepEqual(fresh.stops, []);
  assert.equal(moveActions(fresh).length, 2);
});

// Test-host run of LAY-S5a: on a new root that install-host hasn't touched yet (it runs after the moves), projects/ is
// missing: the move makes it as install-host would (the root's owner's, 755), before the workspace, instead of stopping.
test("LAY-R4, R8: projects/ missing (install-host comes after the moves), the move makes it first, the root's owner's, 755; the chain is still checked", () => {
  const { "/home/me/work/projects": _gone, ...paths } = facts().paths;
  const plan = planMoveProject(config, "shop", { ...facts(), paths });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual([plan.actions[0].type, plan.actions[0].path, plan.actions[0].owner, plan.actions[0].group, plan.actions[0].mode], ["createDir", "/home/me/work/projects", "me", "me", 0o755]);
  assert.equal(plan.actions[1].path, ws);
  const writable = planMoveProject(config, "shop", { ...facts(), paths: { ...paths, "/home/me/work": dir("me", "me", 0o777) } });
  assert.match(writable.stops.join("\n"), /\/home\/me\/work is writable by others/);
  assert.deepEqual(writable.actions, []);
});

// ---- Review of LAY-S5a ----
// R-B1, LAY-D10 (by: agent, the director): root never writes by name in factory's exchange/: a copy is made and checked
// in <root>/.nbs-move/<project>-<what>, root's, on exchange/'s filesystem, then renamed in through the walk.
// Test-host run of the review, LAY-D10 refined (coordinator): git fsck runs as factory on the staged mailbox, but
// factory must never go through the folder while root's cp -a writes (the subfolders it already gave factory would be
// factory's to change mid-copy). The folder is made root's, 700; before each copy it is closed again (root's, 700),
// and only once cp has exited is it opened to factory (group factory, 710), through the walk from the root, for the
// check and git fsck; then the rename. 700 or root:factory 710 (a run's own leftover state) is accepted.
const close = { type: "fixOwnerMode", path: staging, kind: "dir", owner: "root", group: "root", mode: 0o700, walkFrom: "/home/me/work" };
const open = { type: "fixOwnerMode", path: staging, kind: "dir", owner: "root", group: "factory", mode: 0o710, walkFrom: "/home/me/work" };
const like = (action, expected) => Object.keys(expected).filter((key) => key !== "from").every((key) => action[key] === expected[key]);
test("LAY-D10 refined: a copy across filesystems first makes root's staging folder .nbs-move/ (root's, 700) when missing; a rename on one filesystem needs none", () => {
  const plan = planMoveProject(config, "shop", facts({ mailbox: { targetDev: 2 } }));
  const made = plan.actions.find((action) => action.type === "createDir" && action.path === staging);
  assert.deepEqual([made?.owner, made?.group, made?.mode], ["root", "root", 0o700]);
  assert.ok(plan.actions.indexOf(made) < plan.actions.findIndex((action) => action.type === "copyTree"));
  assert.equal(planMoveProject(config, "shop", facts()).actions.some((action) => action.path === staging), false);
  for (const left of [dir("root", "root", 0o700), dir("root", "factory", 0o710)]) {
    const there = planMoveProject(config, "shop", { ...facts({ mailbox: { targetDev: 2 } }), paths: { ...facts().paths, [staging]: left } });
    assert.deepEqual(there.stops, [], JSON.stringify(left));
    assert.equal(there.actions.some((action) => action.type === "createDir" && action.path === staging), false, "there already: not made");
  }
});

// Re-review of LAY-S5a (1): root's own check (treeDifferences, a walk of the staged copy) runs with the folder still
// closed; it is opened to factory only for factory's git fsck of the mailbox, then the rename. The archive's copy
// (no git) is never opened to factory.
test("LAY-D10 refined: each copy and root's check run with the staging folder closed (root's, 700); it is opened to factory (group factory, 710) only for git fsck, through the walk", () => {
  const left = dir("root", "factory", 0o710); // an earlier run's state: closed again before any copy
  const plan = planMoveProject(config, "shop", { ...facts({ mailbox: { targetDev: 2 }, logs: { targetDev: 2 } }), paths: { ...facts().paths, [staging]: left } });
  assert.deepEqual(plan.stops, []);
  const kinds = plan.actions
    .filter((action) => ["copyTree", "checkCopy", "fsckCopy", "renamePath"].includes(action.type) || action.path === staging)
    .map((action) => (like(action, close) ? "close" : like(action, open) ? "open" : `${action.type} ${(action.to ?? action.path).split("/").at(-1)}`));
  assert.deepEqual(kinds, ["close", "copyTree shop-mailbox", "checkCopy shop-mailbox", "open", "fsckCopy shop-mailbox", "renamePath mailbox.git", "close", "copyTree shop-logs", "checkCopy shop-logs", "renamePath logs"]);
  assert.ok(plan.actions.filter((action) => action.type === "checkCopy").every((action) => !action.git), "root's check never runs git: factory's fsck is its own step");
  assert.deepEqual(plan.actions.find((action) => action.type === "fsckCopy"), { type: "fsckCopy", path: `${staging}/shop-mailbox` });
  assert.match(describeAction({ type: "fsckCopy", path: `${staging}/shop-mailbox` }), /git fsck .*\.nbs-move\/shop-mailbox as factory/);
});

// Re-review of LAY-S5a (3): a staged copy the user can't see (root's 700 folder, a dry run as the user) is never
// reported as a leftover: it can't be checked without root, which a dry run notes.
test("LAY-D10 (re-review 3): a staged copy that can't be seen without root is a note, never a leftover", () => {
  const plan = planMoveProject(config, "shop", facts({ mailbox: { leftover: "unreadable", targetDev: 2 } }));
  assert.deepEqual(plan.stops, []);
  assert.doesNotMatch(plan.notes.join("\n"), /left from an interrupted copy/);
  assert.match(plan.notes.join("\n"), /\/home\/me\/work\/\.nbs-move\/shop-mailbox cannot be checked without root: the real run \(sudo\) stops if an interrupted copy is left there/);
});

// Re-review of LAY-S5a (2): two moves at once would share .nbs-move/ (one's opening exposes the other's copy in progress;
// two on one project merge their cp -a): a real run holds root's lock <root>/.nbs-move.lock (the pool lock's scheme:
// written whole, linked to its name, never through a link, stale once its process is gone) from before it observes until
// it ends; a held lock stops.
test("LAY-D10 (re-review 2): a real move holds <root>/.nbs-move.lock for the whole run; a held or stuck lock stops", () => {
  assert.equal(stagingLock(config), "/home/me/work/.nbs-move.lock");
  assert.deepEqual(stagingLockStops({ ok: true }, stagingLock(config)), []);
  assert.match(stagingLockStops({ ok: false, holder: { pid: 42, what: "move-workspace shop", started: "2026-12-09T20:00:00.000Z" } }, stagingLock(config)).join("\n"), /\/home\/me\/work\/\.nbs-move\.lock is held by move-workspace shop \(PID 42, since 2026-12-09T20:00:00\.000Z\): another move is running; wait for it to end, then run again/);
  assert.match(stagingLockStops({ ok: false, stuck: "/home/me/work/.nbs-move.lock.break" }, stagingLock(config)).join("\n"), /\.nbs-move\.lock\.break was left by a run that died/);
  const source = readFileSync(fileURLToPath(new URL("../move-workspace.mjs", import.meta.url)), "utf8");
  const main = source.slice(source.indexOf("const main = async"));
  const taken = main.indexOf("takeLock(stagingLock(");
  assert.ok(taken > 0 && taken < main.indexOf("observe(loaded.config"), "the lock is taken before the move is observed");
  assert.ok(taken < main.indexOf('run("systemctl", ["stop"'), "and before the timer is held");
  assert.match(main, /finally \{[^}]*releaseLock\(stagingLock\(/s, "and released in a finally");
});

test("LAY-D10 refined: a staging folder that is a link, not a folder, not root's, or neither 700 nor group factory 710 stops before any change; one on another filesystem than exchange/ stops", () => {
  const cases = [
    [{ exists: true, kind: "symlink" }, /\.nbs-move is a link/],
    [{ exists: true, kind: "file", owner: "root", group: "root", mode: 0o600 }, /\.nbs-move is not a folder/],
    [dir("factory", "factory", 0o700), /\.nbs-move belongs to factory, not to root/],
    [dir("root", "factory", 0o770), /\.nbs-move must be root's, 700 \(or group factory, 710\).*sudo chown root:root \/home\/me\/work\/\.nbs-move && sudo chmod 700 \/home\/me\/work\/\.nbs-move/],
    [dir("root", "root", 0o710), /\.nbs-move must be root's, 700 \(or group factory, 710\)/],
    [dir("root", "factory", 0o750), /\.nbs-move must be root's, 700 \(or group factory, 710\)/],
    [dir("root", "root", 0o755), /\.nbs-move must be root's, 700 \(or group factory, 710\)/],
  ];
  for (const [observed, reason] of cases) {
    const plan = planMoveProject(config, "shop", { ...facts({ mailbox: { targetDev: 2 } }), paths: { ...facts().paths, [staging]: observed } });
    assert.match(plan.stops.join("\n"), reason);
    assert.deepEqual(plan.actions, []);
  }
  const apart = planMoveProject(config, "shop", facts({ mailbox: { targetDev: 2, stagingDev: 3 } }));
  assert.match(apart.stops.join("\n"), /\/home\/me\/work\/\.nbs-move is on another filesystem than \/home\/me\/work\/exchange\/shop/);
  assert.deepEqual(apart.actions, []);
});

// m2: who must act is said: exchange/ is factory's, so moving files aside there takes root.
test("LAY-D9 (review m2): a target in exchange/ with other content says the files are moved aside as root", () => {
  const plan = planMoveProject(config, "shop", facts({ logs: { target: { exists: true, kind: "dir" }, matches: false } }));
  assert.match(plan.stops.join("\n"), /logs exists with other content and is not recorded as moved: .* then run again \(factory's folder: with sudo\)/);
});

// m6: an interrupted copy across filesystems, before its record: the target matches the left source: a note, no stop.
test("LAY-D9 (review m6): a project's copy across filesystems interrupted before its record: the target matching its left source is a note, never copied again", () => {
  const plan = planMoveProject(config, "shop", facts({ mailbox: { target: { exists: true, kind: "dir" }, matches: true, targetDev: 2 } }));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moveActions(plan).filter((action) => action.to === `${ex}/mailbox.git`), []);
  assert.match(plan.notes.join("\n"), /mailbox\.git already matches \/srv\/nbs\/shop\.git/);
});

// risk-5: --from is checked before anything is observed as root.
test("LAY-D7 (review risk-5): move-workspace checks --from before it observes anything (a script: its source is checked)", () => {
  const source = readFileSync(fileURLToPath(new URL("../move-workspace.mjs", import.meta.url)), "utf8");
  const checked = source.indexOf("fromStops(loaded.config, commandLine.from)");
  assert.ok(checked > 0, "fromStops in main");
  assert.ok(checked < source.indexOf("observe(loaded.config"), "before observe");
});
