// The proof of several builders (DIR-R16, DIR-D24): what a proof allows, what withdraws it, what the status says. Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildersAllowed, buildersText, parseProofs, parseRequest, proofRecord, proofText, provenSince, withdrawnProof, withProof } from "./builders-proof.mjs";
import { commandHash } from "./check-passes.mjs";

const FULL = "npm test";
const SUITE = "npm run e2e";
const at = new Date("2026-12-27T10:00:00.000Z");
const COMMIT = "a".repeat(40);
const run = (result = "pass", seconds = 100) => ({ result, exit: result === "pass" ? 0 : 1, seconds, log: "/logs/x.log" });
const proof = ({ builders = 2, results = Array(builders).fill("pass"), command = FULL, suite = null, single = run() } = {}) =>
  proofRecord({ at, commit: COMMIT, builders, command, suiteCommand: suite === null ? null : SUITE, single, runs: results.map((result) => run(result, 150)), suite: suite === null ? null : run(suite, 600), lowestFreeMemoryBytes: 2 ** 30, highestLoad: 7.25 });
const stateOf = (...proofs) => proofs.reduce(withProof, { proofs: [] });
const allowed = (state, asked, commands = {}) => buildersAllowed(state, { maxConcurrentTasks: asked, fullCheckCommand: FULL, ...commands });

test("DIR-R16: builders count up to the proven number, never above what is asked; one with no proof", () => {
  assert.deepEqual(allowed(stateOf(), 3), { builders: 1, asked: 3, proven: 1, suiteBeside: false });
  assert.equal(allowed(stateOf(proof({ builders: 2 })), 3).builders, 2);
  assert.equal(allowed(stateOf(proof({ builders: 4 })), 3).builders, 3);
  assert.equal(allowed(stateOf(proof({ builders: 4 })), 1).builders, 1, "a proof never raises the setting");
});

test("DIR-R16: a run that failed proves nothing; the highest number whose runs all passed counts", () => {
  assert.equal(allowed(stateOf(proof({ builders: 2, results: ["pass", "fail"] })), 2).builders, 1);
  assert.equal(allowed(stateOf(proof({ builders: 2 }), proof({ builders: 4 }), proof({ builders: 3 })), 8).proven, 4);
  assert.equal(allowed(stateOf(proof({ builders: 2 }), proof({ builders: 3, results: ["pass", "fail", "pass"] })), 3).proven, 2);
});

test("DIR-R16: fewer runs than builders, or a check that fails alone, prove nothing", () => {
  assert.equal(allowed(stateOf(proof({ builders: 3, results: ["pass", "pass"] })), 3).proven, 1);
  assert.equal(allowed(stateOf(proof({ builders: 2, single: run("fail"), results: [] })), 2).proven, 1);
});

test("DIR-R16: a later failure at n takes back the earlier proofs of n and above, not those below", () => {
  const state = stateOf(proof({ builders: 2 }), proof({ builders: 3 }), proof({ builders: 5 }), proof({ builders: 3, results: ["fail", "pass", "pass"] }));
  assert.equal(allowed(state, 8).proven, 2);
});

test("DIR-R16: a check that fails alone tried nothing together: the proofs that passed stay; a proof not ended takes them back", () => {
  const four = stateOf(proof({ builders: 4 }));
  const alone = (builders) => proof({ builders, single: run("fail"), results: [] });
  assert.equal(allowed(withProof(four, alone(2)), 8).proven, 4);
  assert.deepEqual(withProof(four, alone(4)), four, "one proof a number: the one that passed");
  assert.equal(allowed(withProof(four, proof({ builders: 2, single: null, results: [] })), 8).proven, 1);
});

test("DIR-R16: a full check may contradict the proofs since the last one that passed, whatever was tried after it", () => {
  const untried = { ...proof({ builders: 3, single: run("fail"), results: [] }), at: "2026-12-27T12:00:00.000Z" };
  assert.equal(provenSince(withProof(stateOf(proof({ builders: 4 })), untried)), at.getTime());
});

test("DIR-R16: a proof of another full check command counts for nothing", () => {
  assert.equal(allowed(stateOf(proof({ command: "npm run other" })), 2).proven, 1);
});

test("DIR-R16: the big tests may run beside the builders only when a proof of that many held them too, for the present command", () => {
  const beside = (state, suiteCommand, asked = 2) => allowed(state, asked, { suiteCommand }).suiteBeside;
  assert.equal(beside(stateOf(proof({ suite: "pass" })), SUITE), true);
  assert.equal(beside(stateOf(proof({ suite: "pass" })), "npm run e2e:new"), false);
  assert.equal(beside(stateOf(proof()), SUITE), false, "proved before the project named its big tests");
  assert.equal(beside(stateOf(proof({ suite: "fail" })), SUITE), false);
  assert.equal(beside(stateOf(proof({ suite: "pass" })), undefined), false);
  assert.equal(beside(stateOf(proof({ suite: "pass" })), SUITE, 1), true, "two proven with them cover one");
  // Two builders proven with the big tests, three without: with three running, they wait.
  assert.equal(beside(stateOf(proof({ builders: 2, suite: "pass" }), proof({ builders: 3 })), SUITE, 3), false);
  assert.equal(allowed(stateOf(proof({ suite: "fail" })), 2, { suiteCommand: SUITE }).proven, 2, "the full checks all passed all the same");
});

test("DIR-R16: a withdrawn proof leaves one builder, and why; a new passing proof ends that, a failed one doesn't", () => {
  const withdrawn = withdrawnProof({ at, commit: COMMIT, reason: "a full check failed beside another" });
  assert.equal(allowed(withdrawn, 3).builders, 1);
  assert.equal(buildersText(allowed(withdrawn, 3), { withdrawn: withdrawn.withdrawn }), "1 builder: 3 asked, 1 proven (the proof was withdrawn at 2026-12-27T10:00:00.000Z: a full check failed beside another)");
  const again = withProof(withdrawn, proof());
  assert.equal(again.withdrawn, undefined);
  assert.equal(allowed(again, 2).builders, 2);
  assert.deepEqual(withProof(withdrawn, proof({ results: ["fail", "pass"] })).withdrawn, withdrawn.withdrawn);
});

test("DIR-R16: the status says how many builders run, are asked and are proven, and when the big tests keep their turn", () => {
  const text = (state, asked, suiteCommand) => buildersText(allowed(state, asked, { suiteCommand }), { suiteCommand });
  assert.equal(text(stateOf(proof({ builders: 2 })), 3), "2 builders: 3 asked, 2 proven");
  assert.equal(text(stateOf(proof({ builders: 3 })), 2), "2 builders: 2 asked, 3 proven");
  assert.equal(text(stateOf(proof()), 2, SUITE), "2 builders: 2 asked, 2 proven; the big tests keep their turn between tasks: no proof of 2 builders had them beside");
  assert.equal(text(stateOf(proof({ suite: "pass" })), 2, SUITE), "2 builders: 2 asked, 2 proven");
  assert.equal(text(stateOf(), 2, SUITE), "1 builder: 2 asked, 1 proven");
});

test("DIR-R16: the record holds when, the commit, each command's hash, n, every run, the lowest free memory and the highest load", () => {
  assert.deepEqual(proof({ suite: "pass" }), {
    at: at.toISOString(),
    commit: COMMIT,
    builders: 2,
    commandHash: commandHash(FULL),
    suiteCommandHash: commandHash(SUITE),
    passed: true,
    single: run(),
    runs: [run("pass", 150), run("pass", 150)],
    suite: run("pass", 600),
    lowestFreeMemoryBytes: 2 ** 30,
    highestLoad: 7.25,
  });
  assert.deepEqual([proof().suite, proof().suiteCommandHash], [null, null]);
});

test("DIR-R16: what is said of a proof sets each run's time beside a single run's", () => {
  assert.equal(proofText(proof()), "2 full checks at once passed: 150 s, 150 s; one alone: 100 s; lowest free memory 1.0 GiB, highest load 7.3");
  assert.match(proofText(proof({ results: ["pass", "fail"], suite: "pass" })), /^2 full checks at once failed: 150 s, 150 s \(failed, its log: \/logs\/x\.log\); the big tests beside them: 600 s; one alone: 100 s;/);
  assert.equal(proofText(proof({ single: run("fail"), results: [] })), "2 full checks at once not tried: one alone fails (100 s, its log: /logs/x.log)");
});

test("DIR-R16: a request is a whole number from 2 to 8; anything else is none", () => {
  assert.equal(parseRequest("3\n"), 3);
  for (const text of ["1", "9", "2.5", "two", "", "2 3", "-2", "02"]) assert.equal(parseRequest(text), null, text);
});

test("DIR-R16: a proofs file missing, unreadable or of another shape proves nothing; its sound entries still count", () => {
  for (const text of [undefined, "", "{ half", "null", "[]", '{"proofs": 3}']) assert.deepEqual(parseProofs(text), { proofs: [] }, String(text));
  const sound = proof();
  assert.deepEqual(parseProofs(JSON.stringify({ proofs: [sound, { ...sound, builders: 99 }, { ...sound, passed: "yes" }, null] })), { proofs: [sound] });
  const state = withdrawnProof({ at, commit: COMMIT, reason: "why" });
  assert.deepEqual(parseProofs(JSON.stringify(state)), state);
});
