// Unit tests of the move of the user's run logs and state into nbs-instance/state/ (spec docs/specs/LAY-layout.md,
// LAY-R6, LAY-R8, LAY-S5a), and of the old root's record (LAY-D8).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMovedFrom, planRecordMoved, planUserStateMoves, provenTargets, recordMoved, userStateMoves } from "./user-state-move.ts";

const config = { hostName: "box", root: "/home/me/work", layout: "split", libvirtPool: "scald", projects: [{ name: "shop" }] };
const state = "/home/me/work/nbs-instance/state";
const record = `${state}/moved-from.json`;
// LAY-D8, D9: the record: the old root and each finished move's target.
const recorded = (from: string, moved: string[] = []) => `${JSON.stringify({ from, moved })}\n`;
const old = "/home/me/.local/state/nbs";

type Facts = Record<string, unknown>;
const move = (extra: Facts = {}): Facts => ({ source: { exists: true, kind: "dir", dev: 1, bytes: 100 }, target: { exists: false }, targetDev: 1, targetFree: 10 ** 9, leftover: false, matches: null, ...extra });
const absent = (): Facts => move({ source: { exists: false } });
/** The old state with run logs of the interface only; nbs-instance/state/ made by an earlier writer. */
const facts = (moves: Record<string, Facts> = {}, extra: Facts = {}) => ({
  from: "/srv/nbs",
  record: null,
  instance: { exists: true, kind: "dir" },
  state: { exists: true, kind: "dir" },
  moves: { uiRuns: move(), provisionLogs: absent(), prune: absent(), meetings: absent(), ...moves },
  ...extra,
});
const moves = (plan: { actions: Array<Record<string, unknown>> }) => plan.actions.filter((action) => ["renamePath", "copyTree", "checkCopy"].includes(action.type as string));
const recordWrites = (plan: { actions: Array<Record<string, unknown>> }) => plan.actions.filter((action) => action.path === record);

test("LAY-R6, R8: the user's four state folders, from where the old layout put them (XDG_STATE_HOME's rules) to nbs-instance/state/", () => {
  assert.deepEqual(userStateMoves(config, {}, "/home/me"), [
    { what: "uiRuns", from: `${old}/ui-runs`, to: `${state}/ui-runs` },
    { what: "provisionLogs", from: `${old}/provision-vm`, to: `${state}/provision-vm` },
    { what: "prune", from: `${old}/prune`, to: `${state}/prune` },
    { what: "meetings", from: `${old}/meetings`, to: `${state}/meetings` },
  ]);
  // An absolute XDG_STATE_HOME held the interface's runs, prune's report and provision-vm's logs; the meetings stayed in ~/.local/state.
  assert.deepEqual(
    userStateMoves(config, { XDG_STATE_HOME: "/x/state" }, "/home/me").map(({ what, from }) => [what, from]),
    [["uiRuns", "/x/state/nbs/ui-runs"], ["provisionLogs", "/x/state/nbs/provision-vm"], ["prune", "/x/state/nbs/prune"], ["meetings", `${old}/meetings`]],
  );
});

test("LAY-R8: on one filesystem each existing folder is renamed; a missing one is a note; the old root is recorded first (LAY-D8, before any move)", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moves(plan), [{ type: "renamePath", from: `${old}/ui-runs`, to: `${state}/ui-runs` }]);
  assert.match(plan.notes.join("\n"), /\/home\/me\/\.local\/state\/nbs\/prune doesn't exist: nothing to move/);
  const writes = recordWrites(plan);
  assert.equal(writes.length, 2, "the record before the moves, then the moves it finished");
  assert.deepEqual(JSON.parse(writes[0].content as string), { from: "/srv/nbs", moved: [] });
  assert.ok(plan.actions.indexOf(writes[0]) < plan.actions.findIndex((action) => action.type === "renamePath"), "recorded before any move (review m1: a resume finds it)");
  assert.deepEqual(JSON.parse(writes[1].content as string), { from: "/srv/nbs", moved: [`${state}/ui-runs`] });
  assert.equal(plan.actions.indexOf(writes[1]), plan.actions.length - 1, "the finished moves recorded last (LAY-D9)");
});

test("LAY-R8: across filesystems a copy into <target>.nbs-new, its check, then the rename; the old copy left and named", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ targetDev: 2 }) }));
  assert.deepEqual(moves(plan), [
    { type: "copyTree", from: `${old}/ui-runs`, to: `${state}/ui-runs.nbs-new` },
    { type: "checkCopy", from: `${old}/ui-runs`, to: `${state}/ui-runs.nbs-new`, git: false },
    { type: "renamePath", from: `${state}/ui-runs.nbs-new`, to: `${state}/ui-runs` },
  ]);
  assert.match(plan.notes.join("\n"), /ui-runs is left .*remove it yourself/);
});

test("LAY-R8: nbs-instance/state/ missing (no writer has run since install-host): made first, as the user", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({}, { state: { exists: false } }));
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions[0].path, state);
  assert.equal(plan.actions[0].mode, 0o700);
});

test("LAY-R8: idempotent: moved and recorded plans nothing; a target matching its left source counts as done", () => {
  const done = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ source: { exists: false }, target: { exists: true, kind: "dir" } }) }, { record: recorded("/srv/nbs", [`${state}/ui-runs`]) }));
  assert.deepEqual(done.stops, []);
  assert.deepEqual(done.actions, []);
  const matching = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: true, targetDev: 2 }) }));
  assert.deepEqual(moves(matching), []);
});

test("LAY-R8: stops before any change: a target with other content (an interface run since the switch), a leftover copy, a link, another old root recorded, no setting or no --from", () => {
  const cases: Array<[Facts, RegExp]> = [
    [facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: false }) }), /ui-runs exists with other content/],
    [facts({ uiRuns: move({ leftover: true }) }), /ui-runs\.nbs-new is left from an interrupted copy/],
    [facts({ uiRuns: move({ source: { exists: true, kind: "symlink", dev: 1 } }) }), /ui-runs is not a folder/],
    [facts({}, { record: recorded("/srv/other") }), /records a move from \/srv\/other, not \/srv\/nbs/],
    [facts({}, { record: "not json" }), /moved-from\.json can't be read/],
    [facts({}, { from: undefined }), /--from <old root> is needed/],
    [facts({}, { from: "srv/nbs" }), /--from srv\/nbs: an absolute path/],
    [facts({}, { from: "/home/me/work/old" }), /--from \/home\/me\/work\/old overlaps the new root/],
    [facts({}, { from: "/home" }), /--from \/home overlaps the new root/],
    [facts({}, { state: { exists: true, kind: "symlink" } }), /nbs-instance\/state is not a folder/],
  ];
  for (const [observed, reason] of cases) {
    const plan = planUserStateMoves(config, {}, "/home/me", observed);
    assert.match(plan.stops.join("\n"), reason);
    assert.deepEqual(plan.actions, []);
  }
  assert.match(planUserStateMoves({ ...config, layout: undefined }, {}, "/home/me", facts()).stops.join("\n"), /layout is not split/);
});

test("LAY-D8: the record names the old root, or null when missing or not one", () => {
  assert.equal(parseMovedFrom(`${JSON.stringify({ from: "/srv/nbs" })}\n`), "/srv/nbs");
  for (const text of [null, "", "{}", "[]", "nope", JSON.stringify({ from: "relative" }), JSON.stringify({ from: 3 })]) assert.equal(parseMovedFrom(text), null, String(text));
});

// Review of the LAY-S5a tests, m1: migrate-layout's first step, before any move-workspace: only the record (and
// nbs-instance/ and its state/, the user's, when install-host hasn't made them yet).
test("LAY-R8, D8: record only: the instance folder and state/ when missing (755, 700), then the record; no move", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({}, { state: { exists: false }, instance: { exists: false } }), { recordOnly: true });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => [action.path, action.mode ?? null]), [["/home/me/work/nbs-instance", 0o755], [state, 0o700], [record, null]]);
  const [write] = recordWrites(plan);
  assert.deepEqual(JSON.parse(write.content as string), { from: "/srv/nbs", moved: [] });
  assert.deepEqual(planUserStateMoves(config, {}, "/home/me", facts({}, { record: recorded("/srv/nbs") }), { recordOnly: true }).actions, [], "recorded already");
});

test("LAY-R8 (review m8): moves done but not recorded (an interruption after the rename): only the record is written, listing them (the source gone is the rename's proof); record written but moves partly done: the rest is moved and recorded", () => {
  const done = move({ source: { exists: false }, target: { exists: true, kind: "dir" } });
  const recordOnly = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: done }));
  assert.deepEqual(recordOnly.actions.map((action) => action.path ?? action.type), [record]);
  assert.deepEqual(JSON.parse(recordOnly.actions[0].content as string), { from: "/srv/nbs", moved: [`${state}/ui-runs`] });
  const rest = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: done, prune: move() }, { record: recorded("/srv/nbs", [`${state}/ui-runs`]) }));
  assert.deepEqual(moves(rest), [{ type: "renamePath", from: `${old}/prune`, to: `${state}/prune` }]);
  assert.deepEqual(JSON.parse(recordWrites(rest).at(-1)?.content as string), { from: "/srv/nbs", moved: [`${state}/ui-runs`, `${state}/prune`] });
});

// LAY-D9 (the director's decision, by: agent): a later run never needs a left copy deleted to go on; "already moved"
// only for a target the record lists as moved, never guessed (a writer may have made the folder: prune, the meeting
// timer, nbs ui, provision-vm, once nbs-instance/ exists).
test("LAY-D9: a target the record lists as moved from this --from, changed since (an interface run), its old copy left: already moved, a note, no action", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: false }) }, { record: recorded("/srv/nbs", [`${state}/ui-runs`]) }));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /ui-runs: already moved: the old copy left at \/home\/me\/\.local\/state\/nbs\/ui-runs/);
});

test("LAY-D9: a target with other content not listed as moved (a writer made it during the move) stops, saying what to do; nothing is called a left copy", () => {
  for (const text of [null, recorded("/srv/nbs"), recorded("/srv/nbs", [`${state}/prune`])]) {
    const plan = planUserStateMoves(config, {}, "/home/me", facts({ meetings: move({ target: { exists: true, kind: "dir" }, matches: false }) }, { record: text }));
    assert.match(plan.stops.join("\n"), /meetings exists with other content and is not recorded as moved: move its files aside \(not \/home\/me\/\.local\/state\/nbs\/meetings\), then run again/, String(text));
    assert.deepEqual(plan.actions, [], String(text));
    assert.doesNotMatch(plan.notes.join("\n"), /already moved/, String(text));
  }
});

test("LAY-D9: migrate-layout records each finished move-workspace's targets: appended once, in order, to this --from's record; another root's record is refused", () => {
  const first = recordMoved(recorded("/srv/nbs"), "/srv/nbs", ["/x/exchange/shop/mailbox.git", "/x/exchange/shop/logs"]);
  assert.ok(first.ok);
  assert.deepEqual(JSON.parse(first.text), { from: "/srv/nbs", moved: ["/x/exchange/shop/mailbox.git", "/x/exchange/shop/logs"] });
  const again = recordMoved(first.text, "/srv/nbs", ["/x/exchange/shop/logs", "/x/exchange/blog/logs"]);
  assert.deepEqual(JSON.parse(again.ok ? again.text : "null").moved, ["/x/exchange/shop/mailbox.git", "/x/exchange/shop/logs", "/x/exchange/blog/logs"]);
  for (const text of [null, recorded("/srv/other"), "nope"]) assert.equal(recordMoved(text, "/srv/nbs", ["/x"]).ok, false, String(text));
});

// Arbiter, round 3 (gap 1): a copy across filesystems leaves its source; interrupted before the final record, the
// rerun finds the target matching it and records the move, so a later run (LAY-S5b's) never stops on the user's own logs.
test("LAY-D9: across filesystems, interrupted before the final record: the target matching its left source is recorded as moved by the rerun, nothing copied again", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: true, targetDev: 2 }) }, { record: recorded("/srv/nbs") }));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(moves(plan), []);
  assert.deepEqual(plan.actions.map((action) => action.path), [record]);
  assert.deepEqual(JSON.parse(plan.actions[0].content as string), { from: "/srv/nbs", moved: [`${state}/ui-runs`] });
  // Changed afterwards (an interface run), the next run counts it moved: a note, never a stop.
  const later = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: false, targetDev: 2 }) }, { record: plan.actions[0].content as string }));
  assert.deepEqual(later.stops, []);
  assert.match(later.notes.join("\n"), /ui-runs: already moved/);
});

// Arbiter, round 3 (gap 2): one rule everywhere: a record without `moved` has no move recorded.
test("LAY-D9: a record without moved is this --from's record with no move recorded: other content stops, the moves go on and are recorded, migrate-layout's appends work", () => {
  const bare = `${JSON.stringify({ from: "/srv/nbs" })}\n`;
  const other = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ target: { exists: true, kind: "dir" }, matches: false }) }, { record: bare }));
  assert.match(other.stops.join("\n"), /ui-runs exists with other content and is not recorded as moved/);
  const fresh = planUserStateMoves(config, {}, "/home/me", facts({}, { record: bare }));
  assert.deepEqual(JSON.parse(recordWrites(fresh).at(-1)?.content as string), { from: "/srv/nbs", moved: [`${state}/ui-runs`] });
  assert.deepEqual(planUserStateMoves(config, {}, "/home/me", facts({}, { record: bare }), { recordOnly: true }).actions, [], "a record already");
  const appended = recordMoved(bare, "/srv/nbs", ["/x/logs"]);
  assert.deepEqual(appended.ok ? JSON.parse(appended.text) : null, { from: "/srv/nbs", moved: ["/x/logs"] });
  assert.equal(parseMovedFrom(bare), "/srv/nbs");
});

test("LAY-D9: migrate-layout's record of a project's moves (move-user-state --record-moved): appended once; nothing when listed; stops without a record, with another root's, without --from or the setting", () => {
  const targets = ["/home/me/work/exchange/shop/mailbox.git", "/home/me/work/exchange/shop/logs"];
  const plan = planRecordMoved(config, "/srv/nbs", recorded("/srv/nbs", [`${state}/ui-runs`]), targets);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.path), [record]);
  assert.deepEqual(JSON.parse(plan.actions[0].content as string).moved, [`${state}/ui-runs`, ...targets]);
  assert.deepEqual(planRecordMoved(config, "/srv/nbs", recorded("/srv/nbs", targets), targets).actions, [], "listed already");
  const cases: Array<[Parameters<typeof planRecordMoved>, RegExp]> = [
    [[config, "/srv/nbs", null, targets], /moved-from\.json is missing: migrate-layout records the old root first/],
    [[config, "/srv/nbs", recorded("/srv/other"), targets], /records a move from \/srv\/other/],
    [[config, "/srv/nbs", "nope", targets], /moved-from\.json can't be read/],
    [[config, undefined, recorded("/srv/nbs"), targets], /--from <old root> is needed/],
    [[{ ...config, layout: undefined }, "/srv/nbs", recorded("/srv/nbs"), targets], /layout is not split/],
  ];
  for (const [args, reason] of cases) {
    const stopped = planRecordMoved(...args);
    assert.match(stopped.stops.join("\n"), reason);
    assert.deepEqual(stopped.actions, []);
  }
});

// ---- Review of LAY-S5a ----
// C-B1 (b): --record-moved records only a move proven done, never every target of the project.
test("LAY-D9 (review C-B1): a project's targets are recorded only when proven moved: target there and source gone or matching; never a source that never existed or one that doesn't match", () => {
  const mailbox = { what: "mailbox", from: "/srv/nbs/shop.git", to: "/x/exchange/shop/mailbox.git" };
  const logs = { what: "logs", from: "/srv/nbs/archive/shop", to: "/x/exchange/shop/logs" };
  const proven = (mailboxFacts: Facts, logsFacts: Facts) => provenTargets([mailbox, logs], { mailbox: mailboxFacts, logs: logsFacts });
  const there = { exists: true, kind: "dir" };
  assert.deepEqual(proven(move({ source: { exists: false }, target: there }), move({ target: there, matches: true })), [mailbox.to, logs.to], "renamed, and copied");
  assert.deepEqual(proven(absent(), absent()), [], "no source, no target: nothing moved");
  assert.deepEqual(proven(move({ target: there, matches: false }), move({ target: there, matches: "unknown" })), [], "a target that doesn't match, or can't be compared: not proven");
  assert.deepEqual(proven(move(), absent()), [], "the source still there, no target: not moved");
});

// S3: the user's copies need their size plus 10 % free on the target's filesystem, counted together.
test("LAY-R8 (review S3): the run logs' copies across filesystems need their size plus 10 % free, counted together: short, stops before any change", () => {
  const each = { targetDev: 2, source: { exists: true, kind: "dir", dev: 1, bytes: 1000 }, targetFree: 1500 };
  const short = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move(each), meetings: move(each) }));
  assert.match(short.stops.join("\n"), /1500 bytes free.*2200 needed/);
  assert.deepEqual(short.actions, []);
  assert.deepEqual(planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ ...each, targetFree: 1100 }) })).stops, []);
});

// m2: the user's own leftover is removed without sudo.
test("LAY-R8 (review m2): a leftover copy of the user's own says to remove it without sudo", () => {
  const plan = planUserStateMoves(config, {}, "/home/me", facts({ uiRuns: move({ leftover: true }) }));
  assert.match(plan.stops.join("\n"), /ui-runs\.nbs-new is left from an interrupted copy: remove it \(rm -rf \/home\/me\/work\/nbs-instance\/state\/ui-runs\.nbs-new\)/);
  assert.doesNotMatch(plan.stops.join("\n"), /sudo/);
});
