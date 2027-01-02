// Unit tests of the big tests asked for by the user (spec docs/specs/CHK-full-checks.md, CHK-R2, CHK-D12).
import { test } from "node:test";
import assert from "node:assert/strict";
import { queueAfter, suiteStatus, wantedSuites } from "./suite.mjs";
import { askedEntries, askedNext, askedSuites, parseSuiteRequest, suiteRequestName, suiteRequestText, SUITE_REQUEST, withAsked } from "./suite-request.mjs";

const at = (minute) => new Date(Date.UTC(2027, 0, 2, 10, minute));
const iso = (minute) => at(minute).toISOString();
const done = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: `tip-${id}`, ...extra });
const tasks = Object.fromEntries(["a", "b", "c", "z"].map((id) => [id, done(id)]));
const member = (id) => ({ id, branch: `feat/${id}`, tip: `tip-${id}` });
/** The stacks as readSuiteView gives them. `suites`: id → [its verdict at its tip, the minute of its judgment]; `fulls`: id → its full check's (a pass unless said). */
const viewOf = ({ stacks = [["a", "b", "c"], ["z"]], when = "asked", suites = {}, fulls = {}, known = tasks, merged = [], refreshing = [], correcting = [] } = {}) => ({
  stacks,
  tasks: known,
  tips: new Map(Object.values(known).map(({ id, branch }) => [branch, `tip-${id}`])),
  when,
  merged: new Set(merged),
  records: new Map(Object.entries(suites).map(([id, [, minute]]) => [id, { at: iso(minute) }])),
  suiteVerdictOf: (id) => suites[id]?.[0],
  fullVerdictOf: (id) => (id in fulls ? fulls[id] : "pass"),
  followsSoon: (id) => refreshing.includes(id),
  correctionPending: (id) => correcting.includes(id),
  hasOpenBase: () => false,
  failsBelow: () => false,
});
const every = { at: iso(10) };
const only = (id, minute = 10) => ({ at: iso(minute), branch: `feat/${id}` });
const asked = (given, ...requests) => askedSuites(viewOf(given), requests);
const runs = (answers) => askedEntries(answers).map(({ id, covers, waits }) => [id, covers.map((one) => one.id).join(" "), ...(waits === undefined ? [] : [waits])]);
const isOver = (answers) => answers.map((answer) => answer.isOver);

test("CHK-D12: without a branch, every stack that lacks a pass at its tips, on its top, whatever suiteWhen says", () => {
  for (const when of ["stack", "branch", "idle", "asked"]) assert.deepEqual(runs(asked({ when }, every)), [["c", "a b c"], ["z", "z"]], when);
  assert.deepEqual(askedEntries(asked({}, every))[1], { ...member("z"), covers: [member("z")], asked: every.at });
  assert.deepEqual(runs(asked({ suites: { c: ["passed", 1] } }, every)), [["z", "z"]]);
});

test("CHK-D12: with a branch, its stack up to it; the branches above it and the other stacks are left out", () => {
  assert.deepEqual(runs(asked({}, only("b"))), [["b", "a b"]]);
  assert.deepEqual(runs(asked({ stacks: [["a", "b"], ["a", "c"]] }, only("a"))), [["a", "a"]], "under two tops, once");
  // What moves or lacks its full check above it says nothing of it.
  assert.deepEqual(runs(asked({ fulls: { c: undefined }, correcting: ["c"] }, only("b"))), [["b", "a b"]]);
});

test("CHK-D12: a branch that failed before the request is run again; one judged since is not, and the request is over", () => {
  assert.deepEqual(runs(asked({ suites: { b: ["failed", 5] } }, only("b"))), [["b", "a b"]]);
  const judged = asked({ suites: { b: ["failed", 15] } }, only("b"));
  assert.deepEqual([runs(judged), isOver(judged)], [[], [true]]);
  // The correction that its failure calls for doesn't keep the request.
  assert.deepEqual(isOver(asked({ suites: { b: ["failed", 15] }, correcting: ["b"] }, only("b"))), [true]);
});

test("CHK-D12: a top that passed speaks for its stack; a branch below it that failed is run again only when asked for by name", () => {
  const suites = { a: ["failed", 5], c: ["passed", 1] };
  assert.deepEqual(runs(asked({ suites }, every)), [["z", "z"]]);
  assert.deepEqual(runs(asked({ suites }, only("a"))), [["a", "a"]]);
});

test("CHK-D12: a request is over once nothing it asks for lacks a result, not before", () => {
  assert.deepEqual(isOver(asked({ suites: { c: ["passed", 1] } }, every)), [false], "z is left");
  assert.deepEqual(isOver(asked({ suites: { c: ["passed", 1], z: ["failed", 12] } }, every)), [true]);
  assert.deepEqual(isOver(asked({ suites: { b: ["passed", 1] } }, only("b"), every)), [true, false]);
  assert.deepEqual(isOver(asked({ stacks: [] }, every)), [true], "nothing delivered");
});

test("CHK-D12: what can't run yet waits, with its reason, and keeps the request", () => {
  const waiting = (given) => {
    const answers = asked({ stacks: [["a", "b"]], ...given }, only("b"));
    assert.deepEqual(isOver(answers), [false]);
    return runs(answers)[0]?.[2];
  };
  assert.equal(waiting({ fulls: { b: undefined } }), "its stack's full check comes first");
  assert.equal(waiting({ refreshing: ["a"] }), "its stack follows its base first");
  assert.equal(waiting({ correcting: ["a"] }), "a correction of its stack comes first");
});

test("CHK-D12: a branch whose task works on it again (in no stack) is waited for; a merged, unknown or blocked one ends the request", () => {
  const known = { ...tasks, b: done("b", { state: "running" }) };
  const working = asked({ stacks: [["a"]], known }, only("b"));
  assert.deepEqual([runs(working), isOver(working)], [[], [false]]);
  assert.equal("isGone" in working[0], false);
  for (const [given, why] of [[{ stacks: [["c"]], merged: ["b"] }, /merged/], [{ known: { a: tasks.a }, stacks: [["a"]] }, /no task/], [{ stacks: [["a"]], known: { ...tasks, b: done("b", { state: "blocked" }) } }, /blocked/]]) {
    const gone = asked(given, only("b"));
    assert.deepEqual([runs(gone), isOver(gone)], [[], [true]]);
    assert.match(gone[0].why, why);
    assert.equal(gone[0].isGone, true);
  }
});

test("CHK-D12: a request for every stack waits for a delivered branch whose task works on it again, not for one never delivered", () => {
  const working = (extra) => asked({ stacks: [["a"]], known: { a: tasks.a, b: done("b", { state: "running", ...extra }) }, suites: { a: ["passed", 1] } }, every);
  assert.deepEqual([runs(working({})), isOver(working({}))], [[], [false]]);
  assert.deepEqual(isOver(working({ tip: undefined })), [true]);
  assert.deepEqual(isOver(working({ state: "blocked" })), [true]);
});

test("CHK-D12: only the branches that pass the full check are run; a stack where none does is said, and isn't waited for", () => {
  assert.deepEqual(runs(asked({ stacks: [["a", "b", "c"]], fulls: { c: "fail" } }, every)), [["b", "a b"]]);
  assert.deepEqual(runs(asked({ stacks: [["a", "b"]], fulls: { b: "fail" } }, only("b"))), [["a", "a"]], "the highest that passes, up to the one asked for");
  const failing = asked({ stacks: [["a"]], fulls: { a: "fail" } }, only("a"));
  assert.deepEqual([runs(failing), isOver(failing)], [[], [true]]);
  assert.match(failing[0].why, /full check/);
});

test("CHK-D12: two requests for the same run make one entry, asked at the later time", () => {
  const entries = askedEntries(asked({}, only("c", 10), { at: iso(20) }));
  assert.deepEqual(entries.map(({ id, asked: when }) => [id, when]), [["c", iso(20)], ["z", iso(20)]]);
});

test("CHK-D12: what is asked goes before what suiteWhen queues, each tip once, whatever came first", () => {
  const view = viewOf({ when: "stack" });
  const wanted = withAsked(wantedSuites(view), askedEntries(askedSuites(view, [only("z")])));
  assert.deepEqual(wanted.map(({ id, asked: when }) => [id, when]), [["z", iso(10)], ["c", undefined]]);
  const before = queueAfter([], wantedSuites(view), at(1));
  assert.deepEqual(before.map(({ id }) => id), ["c", "z"]);
  const queue = queueAfter(before, wanted, at(11));
  assert.deepEqual(queue.map(({ id, queuedAt, asked: when }) => [id, queuedAt, when]), [["z", iso(1), iso(10)], ["c", iso(1), undefined]]);
  assert.deepEqual(queueAfter(queue, wantedSuites(view), at(12)).every((entry) => !("asked" in entry)), true, "a request that is over marks nothing");
});

test("CHK-D12: asked while it runs, the run under way is the one asked for", () => {
  const running = { ...member("z"), covers: [member("z")], queuedAt: iso(1), run: { number: 1, startedAt: iso(2) } };
  const queue = queueAfter([running], [{ ...member("z"), covers: [member("z")], asked: iso(10) }], at(11));
  assert.deepEqual(queue, [{ ...running, asked: iso(10) }]);
});

test("CHK-D12: an entry that waits its hour after a run that judged nothing is tried at once when asked after that run, not before", () => {
  // Put off at minute 5, until an hour later.
  const held = { ...member("z"), covers: [member("z")], queuedAt: iso(1), notBefore: iso(65), reason: "its environment failed" };
  const after = (minute) => queueAfter([held], [{ ...member("z"), covers: [member("z")], asked: iso(minute) }], at(11))[0];
  assert.equal(after(10).notBefore, undefined);
  assert.equal(after(3).notBefore, iso(65));
});

const entry = (id, extra = {}) => ({ ...member(id), covers: [member(id)], queuedAt: iso(0), asked: iso(10), ...extra });
const FULL_FIRST = "its stack's full check comes first";

test("CHK-D12: what the requests call for now: a run, else the full check of the stacks that wait for it, else nothing", () => {
  assert.equal(askedNext([entry("a", { waits: FULL_FIRST }), entry("b")], at(11)).run.id, "b");
  assert.deepEqual(askedNext([entry("a", { waits: FULL_FIRST, covers: [member("z"), member("a")] })], at(11)), { checkFirst: ["z", "a"] });
  for (const entries of [[], [entry("a", { asked: undefined })], [entry("a", { waits: "a correction of its stack comes first" })], [entry("a", { notBefore: iso(50) })], [entry("a", { run: { number: 1 } }), entry("b")]]) {
    assert.equal(askedNext(entries, at(11)), null, JSON.stringify(entries));
  }
});

test("CHK-D12: a full check that could not be judged puts the request off for its hour, or until that check has passed", () => {
  const held = entry("a", { waits: FULL_FIRST, notBefore: iso(65), reason: "its full check could not be judged" });
  assert.equal(askedNext([held], at(11)), null);
  assert.deepEqual(askedNext([held], at(66)), { checkFirst: ["a"] });
  const next = (waits, minute = 3) => queueAfter([held], [{ ...member("a"), covers: [member("a")], asked: iso(minute), ...(waits === undefined ? {} : { waits }) }], at(11))[0].notBefore;
  assert.equal(next(FULL_FIRST), iso(65));
  assert.equal(next(undefined), undefined);
  assert.equal(next(FULL_FIRST, 10), undefined, "asked again since");
});

test("CHK-D12: the status says which entry was asked for, waiting or running", () => {
  const { running, waiting } = suiteStatus({ when: "asked", entries: [entry("a", { run: { number: 1, startedAt: iso(11) } }), entry("b"), entry("c", { asked: undefined })], failed: [] });
  assert.equal(running.asked, iso(10));
  assert.deepEqual(waiting.map(({ branch, asked: when }) => [branch, when]), [["feat/b", iso(10)], ["feat/c", undefined]]);
  assert.equal("asked" in waiting[1], false);
});

test("CHK-D12: a request's file: a name of its own, never committed; read back as written, anything else refused", () => {
  assert.ok(SUITE_REQUEST.startsWith(".nbs-"));
  assert.ok(suiteRequestName(at(1), 7).startsWith(SUITE_REQUEST));
  assert.notEqual(suiteRequestName(at(1), 7), suiteRequestName(at(1), 8));
  for (const request of [every, only("b")]) assert.deepEqual(parseSuiteRequest(suiteRequestText(request), at(30)), request);
  for (const text of ["", "feat/b", "null", "[]", '{"at":"soon"}', '{"branch":"feat/b"}', JSON.stringify({ at: iso(1), branch: 3 })]) assert.equal(parseSuiteRequest(text, at(30)), null, text);
  for (const same of ["2027-01-02T12:10:00+02:00", "Sat, 02 Jan 2027 10:10:00 GMT"]) assert.deepEqual(parseSuiteRequest(JSON.stringify({ at: same }), at(30)), { at: iso(10) }, same);
  assert.equal(parseSuiteRequest(suiteRequestText({ at: iso(31) }), at(30)), null, "its time is still to come");
});
