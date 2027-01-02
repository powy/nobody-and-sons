// Unit tests of the big tests' queue (spec docs/specs/CHK-full-checks.md, CHK-R2, CHK-R4, CHK-R5, CHK-D10, CHK-D11).
import { test } from "node:test";
import assert from "node:assert/strict";
import { nextEntry, parseQueue, queueAfter, runEnd, runTimeLeft, suiteFaults, suiteRecords, suiteRecordPath, suiteStatus, suiteVerdict, wantedSuites } from "./suite.mjs";

const done = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", ...extra });
const tasks = Object.fromEntries(["a", "b", "c", "z"].map((id) => [id, done(id)]));
const tips = new Map(Object.keys(tasks).map((id) => [`feat/${id}`, `tip-${id}`]));
const member = (id, tip = `tip-${id}`) => ({ id, branch: `feat/${id}`, tip });
/** What the queue should hold; `suites`, `fulls`: id → its verdict at its tip (a full pass unless said). */
const viewOf = ({ stacks = [["a", "b", "c"], ["z"]], when = "stack", suites = {}, fulls = {}, known = tasks, refreshing = [], correcting = [], onOthers = [], onFailing = [] } = {}) =>
  ({ stacks, tasks: known, tips, when, suiteVerdictOf: (id) => suites[id], fullVerdictOf: (id) => (id in fulls ? fulls[id] : "pass"), followsSoon: (id) => refreshing.includes(id), correctionPending: (id) => correcting.includes(id), hasOpenBase: (id) => onOthers.includes(id), failsBelow: (id) => onFailing.includes(id) });
const wanted = (given) => wantedSuites(viewOf(given));
const faults = (given) => suiteFaults(viewOf(given));
const summary = (entries) => entries.map(({ id, covers, waits }) => [id, covers.map((one) => one.id).join(" "), ...(waits === undefined ? [] : [waits])]);

test("CHK-D10: stack (the default) and idle: the top of each stack that lacks a pass at its tip, once for the stack", () => {
  for (const when of ["stack", "idle"]) assert.deepEqual(summary(wanted({ when })), [["c", "a b c"], ["z", "z"]], when);
  assert.deepEqual(wanted()[1], { ...member("z"), covers: [member("z")] });
});

test("CHK-D10: a stack whose top has a verdict at its tip is not run again, whatever it is", () => {
  assert.deepEqual(summary(wanted({ suites: { c: "passed", z: "failed" } })), []);
  assert.deepEqual(summary(wanted({ suites: { a: "passed", b: "failed" } })), [["c", "a b c"], ["z", "z"]], "the top has none: it runs");
});

test("CHK-D10: branch: every delivered branch without a verdict, each for itself, bases first; a branch under two tops once", () => {
  assert.deepEqual(summary(wanted({ stacks: [["a", "b"], ["a", "c"]], when: "branch", suites: { b: "passed" } })), [["a", "a"], ["c", "c"]]);
});

test("CHK-D10: asked: nothing enters by itself", () => {
  assert.deepEqual(wanted({ when: "asked" }), []);
});

test("CHK-D10: the big tests wait for the stack's full check, its refresh, and a session that may move it", () => {
  const why = (given) => summary(wanted({ stacks: [["a", "b"]], ...given }))[0]?.[2];
  assert.equal(why({ fulls: { b: undefined } }), "its stack's full check comes first");
  assert.equal(why({ refreshing: ["a"] }), "its stack follows its base first");
  assert.equal(why({ known: { ...tasks, a: done("a", { upkeep: { state: "due" } }) } }), "a session may move its stack");
  assert.equal(why({}), undefined);
});

test("CHK-D10: a stack whose top fails its full check is run on its highest branch that passes it; one that fails whole, not at all", () => {
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], fulls: { c: "fail" } })), [["b", "a b"]]);
  assert.deepEqual(wanted({ stacks: [["a", "b"]], fulls: { a: "fail", b: "fail" } }), []);
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], when: "branch", fulls: { c: "fail" } })), [["a", "a"], ["b", "b"]]);
});

/** The runs of a stack of `size` whose branches fail from `fault` up, until nothing is left to run; then the faults known. */
const traced = (size, fault) => {
  const stack = Array.from({ length: size }, (_, index) => `s${index}`);
  const known = Object.fromEntries(stack.map((id) => [id, done(id)]));
  const follow = (suites, runs) => {
    const given = { stacks: [stack], known, suites };
    const [next] = wanted(given);
    if (next === undefined) return { runs, suites, faults: faults(given) };
    assert.deepEqual(faults(given), [], "no fault before it is known");
    const passes = stack.indexOf(next.id) < fault;
    const covered = passes ? next.covers.filter(({ id }) => suites[id] === undefined).map(({ id }) => [id, "passed"]) : [[next.id, "failed"]];
    return follow({ ...suites, ...Object.fromEntries(covered) }, [...runs, next.id]);
  };
  return follow({}, []);
};

test("CHK-R5, CHK-D11: a stack whose top fails is run by halves down to the lowest branch that fails: at most three more runs in a stack of eight; those below it keep their pass", () => {
  for (let fault = 0; fault < 8; fault += 1) {
    const { runs, suites, faults: found } = traced(8, fault);
    assert.equal(runs[0], "s7", "the top first");
    assert.ok(runs.length <= 4, `fault ${fault}: ${runs}`);
    assert.equal(new Set(runs).size, runs.length, "no tip run twice");
    assert.deepEqual(found, [`s${fault}`]);
    for (let below = 0; below < fault; below += 1) assert.equal(suites[`s${below}`], "passed", `s${below}, below s${fault}`);
  }
});

test("CHK-D11: the trace goes on whatever suiteWhen says, asked included; with branch, each branch has a run of its own", () => {
  for (const when of ["stack", "idle", "asked"]) assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], when, suites: { c: "failed" } })), [["a", "a"]], when);
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], suites: { a: "passed", c: "failed" } })), [["b", "a b"]], "a pass would cover those below");
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], fulls: { c: "fail" }, suites: { b: "failed" } })), [["a", "a"]], "below a top that fails its full check");
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], when: "branch", suites: { b: "failed" } })), [["a", "a"], ["c", "c"]]);
});

test("CHK-D11: a branch added on a stack that fails waits for the branch at fault to be known; one under two failing tops is traced, and found, once", () => {
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], suites: { b: "failed" } })), [["a", "a"]], "before its new top, c");
  assert.deepEqual(summary(wanted({ stacks: [["a", "b"], ["a", "c"]], suites: { b: "failed", c: "failed" } })), [["a", "a"]]);
  assert.deepEqual(faults({ stacks: [["a", "b"], ["a", "c"]], suites: { a: "failed", b: "failed", c: "failed" } }), ["a"]);
});

test("CHK-D11: a pass above a branch that fails by itself doesn't clear it; a failure above a pass is its own", () => {
  assert.deepEqual(faults({ stacks: [["a", "b"]], suites: { a: "failed", b: "passed" } }), ["a"]);
  assert.deepEqual(faults({ stacks: [["a", "b", "c"]], suites: { a: "failed", b: "passed", c: "failed" } }), ["c"]);
  assert.deepEqual(faults({ suites: { c: "passed", z: "passed" } }), []);
});

test("CHK-D11: a branch whose unmerged base is in no stack (its task is blocked, or it can't follow it) isn't blamed; one above a pass is", () => {
  assert.deepEqual(faults({ stacks: [["b", "c"]], suites: { b: "failed", c: "failed" }, onOthers: ["b", "c"] }), []);
  assert.deepEqual(faults({ stacks: [["b", "c"]], suites: { b: "passed", c: "failed" }, onOthers: ["b", "c"] }), ["c"]);
});

test("CHK-D11: a stack built on a branch outside it that is known to fail isn't traced, unless one of its branches passes: the failure is that one's", () => {
  const given = { stacks: [["b", "c"]], onOthers: ["b", "c"] };
  assert.deepEqual(wanted({ ...given, suites: { c: "failed" }, onFailing: ["b"] }), []);
  assert.deepEqual(summary(wanted({ ...given, suites: { c: "failed" } })), [["b", "b"]], "nothing known of that branch");
  const passing = { stacks: [["a", "b", "c"]], onOthers: ["a"], onFailing: ["a"], suites: { a: "passed", c: "failed" } };
  assert.deepEqual(summary(wanted(passing)), [["b", "a b"]]);
  assert.deepEqual(faults({ ...passing, suites: { ...passing.suites, b: "passed" } }), ["c"]);
});

test("CHK-D11: a stack one of whose branches has a correction to come, or that is about to move, is neither run nor blamed", () => {
  assert.deepEqual(summary(wanted({ stacks: [["a", "b", "c"]], suites: { a: "passed", b: "failed" }, correcting: ["b"] })), [["c", "a b c", "a correction of its stack comes first"]]);
  assert.deepEqual(wanted({ stacks: [["a", "b"]], suites: { b: "failed" }, correcting: ["a"] }), []);
  for (const held of [{ correcting: ["a"] }, { refreshing: ["a"] }, { known: { ...tasks, b: done("b", { upkeep: { state: "due" } }) } }]) {
    assert.deepEqual(faults({ stacks: [["a", "b"]], suites: { a: "failed", b: "failed" }, ...held }), [], JSON.stringify(held));
  }
});

const at = (minute) => new Date(Date.UTC(2027, 0, 2, 10, minute));
const entry = (id, covers = [member(id)], extra = {}) => ({ ...covers.at(-1), covers, queuedAt: at(0).toISOString(), ...extra });
const want = (...covers) => ({ ...covers.at(-1), covers });

test("CHK-D10: what is wanted enters the queue at its end; what is there keeps its place and its time", () => {
  const queue = queueAfter([entry("z")], [want(member("a")), want(member("z"))], at(5));
  assert.deepEqual(queue.map(({ id, queuedAt }) => [id, queuedAt]), [["z", at(0).toISOString()], ["a", at(5).toISOString()]]);
});

test("CHK-D10: an entry whose stack moved is replaced in its place by the new top, never run twice; one no longer wanted leaves", () => {
  const before = [entry("b", [member("a"), member("b")], { notBefore: at(50).toISOString(), reason: "its environment failed" }), entry("z"), entry("old")];
  const queue = queueAfter(before, [want(member("z")), want(member("a", "new-a"), member("b", "new-b"), member("c"))], at(5));
  assert.deepEqual(queue, [{ ...want(member("a", "new-a"), member("b", "new-b"), member("c")), queuedAt: at(0).toISOString() }, entry("z")], "a new tip doesn't wait for the old one's hour");
});

test("CHK-D10: an unjudged entry keeps its hour as long as its tip stays", () => {
  const held = entry("a", undefined, { notBefore: at(50).toISOString(), reason: "its environment failed" });
  assert.deepEqual(queueAfter([held], [want(member("a"))], at(5)), [held]);
});

test("CHK-D10: the running entry stays and isn't queued twice; its stack's new top waits behind it", () => {
  const running = entry("a", undefined, { run: { number: 1 } });
  assert.deepEqual(queueAfter([running], [want(member("a"))], at(5)), [running]);
  assert.deepEqual(queueAfter([running], [], at(5)), [running]);
  assert.deepEqual(queueAfter([running], [want(member("a"), member("b"))], at(5)).map(({ id }) => id), ["a", "b"]);
});

test("CHK-D10: one run at a time, in the queue's order, never one that waits; of a chain left, its own stacks only", () => {
  const entries = [entry("a", undefined, { waits: "its stack follows its base first" }), entry("b", undefined, { notBefore: at(30).toISOString() }), entry("z"), entry("c")];
  assert.equal(nextEntry(entries, { now: at(5) }).id, "z");
  assert.equal(nextEntry(entries, { now: at(30) }).id, "b");
  assert.equal(nextEntry(entries, { now: at(5), ids: ["c", "a"] }).id, "c");
  assert.equal(nextEntry(entries, { now: at(5), ids: ["a", "b"] }), undefined);
  assert.equal(nextEntry([...entries, entry("old", undefined, { run: { number: 1 } })], { now: at(5) }), undefined);
});

const run = { number: 1, runs: 2, hours: 2, log: "/logs/1.log" };
const second = { ...run, number: 2, log: "/logs/2.log", firstLog: "/logs/1.log" };
const ended = (answer, of = run) => runEnd(of, { status: 0, signal: null, timedOut: false, merged: false, ...answer });

test("CHK-D10: how a run ends: passed, run once more, failed at both", () => {
  assert.deepEqual(ended({}), { state: "passed", note: "suite: passed" });
  assert.deepEqual(ended({ status: 1 }), { again: true, reason: "exit 1" });
  assert.deepEqual(ended({ status: null, signal: "SIGKILL" }), { again: true, reason: "killed, SIGKILL" });
  assert.deepEqual(ended({}, second), { state: "passed", note: "suite: passed at its second run: flaky (the first run's log: /logs/1.log)" });
  assert.deepEqual(ended({ status: 1 }, second), { state: "failed", note: "suite: failed at both its runs (exit 1; logs: /logs/1.log, then /logs/2.log)" });
  assert.deepEqual(ended({ status: 1 }, { ...run, runs: 1 }), { state: "failed", note: "suite: failed (exit 1)" });
});

test("CHK-D10: suiteHours bounds an entry's two runs together: the second has what the first left", () => {
  const started = { ...run, startedAt: at(0).toISOString() };
  assert.equal(runTimeLeft(started, at(0)), 2 * 3_600_000);
  assert.equal(runTimeLeft({ ...started, number: 2 }, new Date(at(0).getTime() + 90 * 60_000)), 30 * 60_000);
  assert.equal(runTimeLeft({ ...started, hours: 1 }, at(59 + 30)), 0);
  assert.equal(runTimeLeft({ ...started, hours: 0.0000001 }, at(0)), 0, "a whole number of milliseconds");
});

test("CHK-D10: past suiteHours a run is a failure, without a second one", () => {
  assert.deepEqual(ended({ status: 0, timedOut: true }), { state: "failed", note: "suite: failed (ended at its time limit, 2 h)" });
  assert.deepEqual(ended({ status: 143, timedOut: true }, second), { state: "failed", note: "suite: failed at both its runs (ended at its time limit, 2 h; logs: /logs/1.log, then /logs/2.log)" });
});

test("CHK-R5, CHK-D10: the environment's failure, a run cut from outside, and one whose end nobody saw judge nothing", () => {
  assert.deepEqual(ended({ status: 75 }), { unjudged: "its environment failed (exit 75)" });
  assert.deepEqual(ended({ status: 75 }, second), { unjudged: "its environment failed (exit 75)" });
  assert.deepEqual(ended({ status: 143, stopped: true }), { unjudged: "it was stopped" });
  assert.deepEqual(ended({ status: null, signal: "SIGTERM" }), { unjudged: "it was stopped" });
  assert.deepEqual(runEnd(run, undefined), { unjudged: "it ended without an answer" });
  assert.deepEqual(ended({ status: 143, merged: true }), { merged: true });
});

const covered = entry("c", [member("a"), member("b"), member("c")]);
const verdict = { at: at(9), command: "npm run e2e", log: "/logs/1.log" };

test("CHK-D10: a pass is recorded for every branch it covers, each at its own tip, the top's last; a verdict of its own stays", () => {
  const records = suiteRecords(covered, { ...verdict, state: "passed", note: "suite: passed" }, (id) => (id === "b" ? "failed" : undefined));
  const common = { state: "passed", at: "2027-01-02T10:09:00.000Z", kind: "npm run e2e", log: "/logs/1.log" };
  assert.deepEqual(records, [
    { branch: "feat/a", record: { sha: "tip-a", ...common, note: "suite: passed through feat/c at 2027-01-02T10:09:00.000Z" } },
    { branch: "feat/c", record: { sha: "tip-c", ...common, note: "suite: passed" } },
  ]);
});

test("CHK-D10: a flaky pass is said flaky on the branches it covers; a failure says something of the branch it ran on only", () => {
  const flaky = ended({}, second);
  assert.equal(suiteRecords(covered, { ...verdict, ...flaky }, () => undefined)[0].record.note, "suite: passed through feat/c at 2027-01-02T10:09:00.000Z, at its second run: flaky (the first run's log: /logs/1.log)");
  const failed = suiteRecords(covered, { ...verdict, state: "failed", note: "suite: failed (exit 1)" }, () => undefined);
  assert.deepEqual(failed.map(({ branch, record }) => [branch, record.sha, record.state]), [["feat/c", "tip-c", "failed"]]);
});

test("CHK-D10: a record counts for the exact tip it names, and nothing else", () => {
  assert.equal(suiteVerdict({ sha: "tip-a", state: "passed" }, "tip-a"), "passed");
  for (const state of ["failed", "correcting", "failing"]) assert.equal(suiteVerdict({ sha: "tip-a", state }, "tip-a"), "failed", state);
  assert.equal(suiteVerdict({ sha: "tip-a", state: "passed" }, "tip-b"), undefined);
  for (const record of [undefined, null, {}, { sha: "tip-a" }, { sha: "tip-a", state: "other" }]) assert.equal(suiteVerdict(record, "tip-a"), undefined);
  assert.equal(suiteRecordPath("feat/cart"), "suites/feat/cart.json", "where nbs pr reads it");
});

test("CHK-D10: the queue's file is read back; one that can't be read is an empty queue", () => {
  assert.deepEqual(parseQueue(JSON.stringify({ entries: [covered] })), [covered]);
  for (const text of [undefined, "", "{", "[]", "null", '{"entries":{}}', '{"entries":[null,{"id":"a"}]}']) assert.deepEqual(parseQueue(text), [], String(text));
});

test("CHK-D10: the status says what runs and since when, what waits and why, and the tips that failed", () => {
  const running = entry("c", covered.covers, { run: { ...run, startedAt: at(1).toISOString() } });
  const retried = entry("a", undefined, { notBefore: at(59).toISOString(), reason: "its environment failed (exit 75)" });
  assert.deepEqual(suiteStatus({ when: "stack", entries: [running, entry("z"), retried, entry("b", undefined, { waits: "a session may move its stack" })], failed: [] }), {
    when: "stack",
    running: { branch: "feat/c", tip: "tip-c", since: at(1).toISOString(), run: 1 },
    waiting: [
      { branch: "feat/z", tip: "tip-z", since: at(0).toISOString() },
      { branch: "feat/a", tip: "tip-a", since: at(0).toISOString(), why: `its environment failed (exit 75): tried again after ${at(59).toISOString()}` },
      { branch: "feat/b", tip: "tip-b", since: at(0).toISOString(), why: "a session may move its stack" },
    ],
  });
  const failed = [{ branch: "feat/c", tip: "tip-c", at: at(9).toISOString(), log: "/logs/1.log" }];
  assert.deepEqual(suiteStatus({ when: "idle", entries: [], failed }), { when: "idle", waiting: [], failed });
});
