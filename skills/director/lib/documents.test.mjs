// Unit tests of the documents-only branches (spec docs/specs/CHK-full-checks.md, CHK-R2, CHK-R4, CHK-D13): what a document
// is, then what a stack's full check and its big tests make of such a branch.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseChecksRecord } from "../../../ops/lib/review-report-plan.mjs";
import { checksRecord, checksRecordText, recordLevel } from "./checks-record.mjs";
import { changedPaths, changesOnlyDocuments, documentsNote } from "./documents.mjs";
import { reviewCopyLine } from "./full-check.mjs";
import { parseSettings } from "./settings.mjs";
import { baseVerdict, checkedStacks, fullVerdict, isDocumentsRecord, stackPlan, stackToCheck } from "./stack-check.mjs";
import { askedEntries, askedSuites } from "./suite-request.mjs";
import { suiteFaults, wantedSuites } from "./suite.mjs";

test("CHK-D13: with nothing to set, documents are everything under docs/, every .md and every .txt file, hidden ones included", () => {
  for (const path of ["README.md", "docs/guide.md", "docs/build/site.js", "docs/.vitepress/config.js", "src/cart/NOTES.md", ".github/pull_request_template.md", "robots.txt", "src/notes.txt", "a b/c\nd.md"]) {
    assert.equal(changesOnlyDocuments([path]), true, path);
  }
  for (const path of ["src/cart.js", "package.json", "docs", "src/docs/cart.js", "docs2/a.js", "README.md.js", "README", "md", "txt"]) assert.equal(changesOnlyDocuments([path]), false, path);
});

test("CHK-D13: the .txt files that are code by their name are code, wherever they are", () => {
  for (const path of ["requirements.txt", "requirements-dev.txt", "api/requirements.txt", "docs/requirements.txt", "constraints.txt", "constraints-3.12.txt", "CMakeLists.txt", "src/lib/CMakeLists.txt", "requirements/base.txt", "requirements/dev.txt", "api/requirements/prod.txt", "requirements/ci/test.txt", "constraints/base.txt"]) {
    assert.equal(changesOnlyDocuments([path]), false, path);
    assert.equal(changesOnlyDocuments([path], ["**"]), false, `${path}, with a list that holds it`);
  }
  for (const path of ["my-requirements.txt", "requirements.md", "requirements/README.md"]) assert.equal(changesOnlyDocuments([path]), true, path);
});

test("CHK-D13: a branch is documents only when every path it changes is one; nothing changed, or nothing git can tell, is code", () => {
  assert.equal(changesOnlyDocuments(["README.md", "docs/a.md"]), true);
  assert.equal(changesOnlyDocuments(["README.md", "src/cart.js", "docs/a.md"]), false);
  assert.equal(changesOnlyDocuments([]), false);
  assert.equal(changesOnlyDocuments(null), false);
});

test("CHK-D13: a project's own list replaces the default one; an empty list turns the rule off", () => {
  const own = ["handbook/**", "*.md", ".notes/*"];
  for (const path of ["handbook/a/b.js", "README.md", ".notes/a"]) assert.equal(changesOnlyDocuments([path], own), true, path);
  for (const path of ["docs/a.md", "src/a.md", "notes.txt"]) assert.equal(changesOnlyDocuments([path], own), false, path);
  assert.equal(changesOnlyDocuments(["README.md"], []), false);
});

test("CHK-R2, CHK-D13: the setting documentPaths is a list of path patterns, absent by default", () => {
  const read = (documentPaths) => parseSettings(JSON.stringify({ documentPaths }));
  assert.equal(Object.hasOwn(parseSettings("{}").settings, "documentPaths"), false);
  for (const list of [[], ["docs/**", "*.md"]]) assert.deepEqual(read(list).settings.documentPaths, list);
  // None of these could match a path as git names it, from the repository's root.
  for (const value of ["docs/**", null, [""], [" "], [1], ["/docs/**"], ["!src/**"], ["./docs/**"]]) assert.match(read(value).error ?? "", /^documentPaths must be a list of path patterns/, JSON.stringify(value));
});

test("CHK-D13: the changed paths are read from git's list, a rename given as its two sides", () => {
  assert.deepEqual(changedPaths("D\0src/cart.js\0A\0docs/cart.md\0M\0a b\n.md\0"), ["src/cart.js", "docs/cart.md", "a b\n.md"]);
  assert.deepEqual(changedPaths(""), []);
});

test("CHK-D13: the checks record's note says that no full check is needed, and what else is known of the light one", () => {
  assert.equal(documentsNote(), "full check: not needed, documents only");
  assert.equal(documentsNote("full check: reused the pass of 2027-01-02T10:00:00.000Z"), "full check: not needed, documents only; light check: reused the pass of 2027-01-02T10:00:00.000Z");
  const flaky = documentsNote("full check: passed at its second run: flaky (the first run's log: /a.log)");
  assert.equal(flaky, "full check: not needed, documents only; light check: passed at its second run: flaky (the first run's log: /a.log)");
  assert.equal(reviewCopyLine(flaky), flaky, "said in the review copy too");
});

const TIP = "a".repeat(40);

test("CHK-D13: a record of the level documents is read as one, by the loop and by the host", () => {
  const record = checksRecord({ sha: TIP, checkCommand: "npm test", at: new Date("2027-01-02T10:00:00Z"), log: "/a.log", level: "documents" });
  assert.equal(recordLevel(record), "documents");
  assert.deepEqual(parseChecksRecord(checksRecordText(record)), record);
});

test("CHK-D13: such a record is no verdict of the full check, and says for its own tip that none is needed", () => {
  const record = { sha: TIP, level: "documents", result: "pass" };
  assert.equal(fullVerdict(record, TIP), undefined);
  assert.equal(isDocumentsRecord(record, TIP), true);
  for (const other of [{ ...record, sha: "b".repeat(40) }, { ...record, level: "light" }, { ...record, level: "full" }, { ...record, result: "fail" }, undefined]) assert.equal(isDocumentsRecord(other, TIP), false);
});

// The stacks below, ids bottom first: the documents-only branches are those named d….
const isDocumentsOnly = (id) => id.startsWith("d");
const done = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: `tip-${id}`, ...extra });
const tasks = Object.fromEntries(["a", "b", "c", "d1", "d2", "d3"].map((id) => [id, done(id)]));

test("CHK-D13: a stack is checked up to its highest code branch, once; one of documents only, never", () => {
  assert.deepEqual(checkedStacks([["a", "b"], ["c"]], isDocumentsOnly), [["a", "b"], ["c"]]);
  assert.deepEqual(checkedStacks([["a", "d1", "b", "d2"], ["d3"], ["d4", "d5"]], isDocumentsOnly), [["a", "d1", "b"]]);
  // The documents' stack adds no run of its own: the other top's stands for the code they share.
  assert.deepEqual(checkedStacks([["a", "d1"], ["a", "b"]], isDocumentsOnly), [["a", "b"]]);
  assert.deepEqual(checkedStacks([["a", "d1"], ["a", "d2"]], isDocumentsOnly), [["a"]]);
});

test("CHK-D13: no run, no pass and no failure falls on a documents-only branch of a stack", () => {
  const planned = (verdicts) => stackPlan(["a", "d1", "b"], (id) => verdicts[id], isDocumentsOnly);
  assert.deepEqual(planned({}), { run: "b" });
  assert.deepEqual(planned({ b: "pass" }), { passed: { by: "b", ids: ["a"] } });
  assert.deepEqual(planned({ b: "fail" }), { run: "a" });
  assert.deepEqual(planned({ a: "pass", b: "fail" }), { fault: "b" });
  assert.deepEqual(planned({ a: "fail", b: "fail" }), { fault: "a" });
});

test("CHK-D13: the next full check goes to the highest code branch; documents above one that has its pass add none", () => {
  const next = (verdicts) => stackToCheck({ tasks, stacks: [["a", "d1"], ["d2"]], verdictOf: (id) => verdicts[id], isDocumentsOnly }, undefined, new Set());
  assert.deepEqual(next({}), { stack: ["a"], task: tasks.a });
  assert.equal(next({ a: "pass" }), undefined);
});

test("CHK-D13: the code under two tops is checked through its documents' stack while the other top can't run", () => {
  const next = (given, unjudged = []) => stackToCheck({ tasks: { ...tasks, ...given }, stacks: [["a", "d1"], ["a", "b"]], verdictOf: () => undefined, isDocumentsOnly }, undefined, new Set(unjudged));
  assert.deepEqual(next({}), { stack: ["a", "b"], task: tasks.b });
  assert.deepEqual(next({ b: done("b", { upkeep: { state: "due" } }) }), { stack: ["a"], task: tasks.a });
  assert.deepEqual(next({}, ["b"]), { stack: ["a"], task: tasks.a }, "b's check said nothing of the code");
});

test("CHK-D13: as a base, a documents-only branch is worth the code below it; with none below, it is a pass", () => {
  const verdicts = { a: "fail", b: "pass" };
  const worth = (stack, id) => baseVerdict(stack, id, { verdictOf: (one) => verdicts[one], isDocumentsOnly });
  assert.equal(worth(["a", "d1", "d2"], "d2"), "fail");
  assert.equal(worth(["a", "b", "d1"], "d1"), "pass");
  assert.equal(worth(["c", "d1"], "d1"), undefined, "the code below has no verdict yet");
  assert.equal(worth(["d1", "d2", "a"], "d2"), "pass");
  assert.equal(worth(["a", "b"], "b"), "pass");
});

/** The delivered branches as readSuiteView gives them, each with a full pass but the documents; `suites`: id → its big tests' verdict. */
const viewOf = ({ stacks, when = "stack", suites = {}, refreshing = [], correcting = [], onOthers = [], onFailing = [] }) => ({
  stacks,
  tasks,
  tips: new Map(Object.values(tasks).map(({ branch, tip }) => [branch, tip])),
  when,
  merged: new Set(),
  records: new Map(Object.keys(suites).map((id) => [id, { at: "2027-01-02T09:00:00.000Z" }])),
  // The documents' own record says passed: none of the big tests ran on them.
  suiteVerdictOf: (id) => suites[id] ?? (isDocumentsOnly(id) ? "passed" : undefined),
  fullVerdictOf: (id) => (isDocumentsOnly(id) ? undefined : "pass"),
  followsSoon: (id) => refreshing.includes(id),
  correctionPending: (id) => correcting.includes(id),
  hasOpenBase: (id) => onOthers.includes(id),
  failsBelow: (id) => onFailing.includes(id),
  isDocumentsOnly,
});
const summary = (entries) => entries.map(({ id, covers, waits }) => [id, covers.map((one) => one.id).join(" "), ...(waits === undefined ? [] : [waits])]);
const wanted = (given) => summary(wantedSuites(viewOf(given)));
const faults = (given) => suiteFaults(viewOf(given));

test("CHK-D13: a stack of documents only is never given to the big tests; one with code is run on its highest code branch, for its code branches", () => {
  for (const when of ["stack", "branch", "idle"]) assert.deepEqual(wanted({ stacks: [["d1", "d2"], ["d3"]], when }), [], when);
  assert.deepEqual(wanted({ stacks: [["a", "b", "d1"]] }), [["b", "a b"]]);
  assert.deepEqual(wanted({ stacks: [["a", "d1", "b"]] }), [["b", "a b"]]);
  assert.deepEqual(wanted({ stacks: [["a", "d1", "b"]], when: "branch" }), [["a", "a"], ["b", "b"]]);
  assert.deepEqual(wanted({ stacks: [["a", "d1"]], suites: { a: "passed" } }), [], "nothing new to run");
  assert.deepEqual(wanted({ stacks: [["a", "d1"], ["a", "b"]] }), [["b", "a b"]], "under two tops, once");
});

test("CHK-D13: documents above the code never make its big tests wait; those below it do when they are about to move", () => {
  const stacks = [["d1", "a", "d2"]];
  assert.deepEqual(wanted({ stacks, refreshing: ["d2"], correcting: ["d2"] }), [["a", "a"]]);
  assert.deepEqual(wanted({ stacks, refreshing: ["d1"] }), [["a", "a", "its stack follows its base first"]]);
});

test("CHK-D13: the code under two tops gets its big tests, and its correction, while the other top is about to move", () => {
  const given = { stacks: [["a", "d1"], ["a", "b"]], correcting: ["b"] };
  assert.deepEqual(wanted(given), [["a", "a"], ["b", "a b", "a correction of its stack comes first"]]);
  assert.deepEqual(faults({ ...given, suites: { a: "failed" } }), ["a"]);
});

test("CHK-D11, CHK-D13: a failure is traced and corrected on the code branches only; not when the documents under it stand on an unmerged branch", () => {
  const between = { stacks: [["a", "d1", "b"]] };
  assert.deepEqual(wanted({ ...between, suites: { b: "failed" } }), [["a", "a"]]);
  assert.deepEqual(faults({ ...between, suites: { a: "passed", b: "failed" } }), ["b"]);
  const above = { stacks: [["d1", "a"]], suites: { a: "failed" } };
  assert.deepEqual(faults(above), ["a"]);
  assert.deepEqual(faults({ ...above, onOthers: ["d1"] }), [], "the fault may be below");
  assert.deepEqual(faults({ ...above, onFailing: ["d1"] }), []);
});

test("CHK-D12, CHK-D13: asked for a documents-only branch, the big tests run on the code below it; with none below, the request is over and says why", () => {
  const at = "2027-01-02T10:00:00.000Z";
  const asked = (stacks, name) => askedSuites(viewOf({ stacks, when: "asked" }), [{ at, ...(name === undefined ? {} : { branch: `feat/${name}` }) }]);
  assert.deepEqual(summary(askedEntries(asked([["a", "d1", "b"]], "d1"))), [["a", "a"]]);
  assert.deepEqual(summary(askedEntries(asked([["a", "b", "d1"], ["d2"]]))), [["b", "a b"]]);
  const [alone] = asked([["d1", "d2", "a"]], "d2");
  assert.deepEqual([alone.entries, alone.isOver, alone.isGone], [[], true, undefined]);
  assert.match(alone.why, /feat\/d2: documents only, no big tests are needed/);
  assert.equal(asked([["d1"]])[0].isOver, true);
});
