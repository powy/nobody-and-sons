import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUIRED_AGENTS, launchedAgents, missingAgents, retryReviewText, reviewMissingVerdict } from "./review-ran.mjs";

const line = (value) => JSON.stringify(value);
const call = (id, type, extra = {}) => line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: type } }] }, ...extra });
const result = (id, isError) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError }] } });
// The shapes of a real log: the acknowledgement of an agent started in the background, and its completion later.
const ack = (id) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "Async agent launched successfully. agentId: a9b230c0d6f05d4e9" }] }] }, tool_use_result: { isAsync: true, status: "async_launched" } });
const done = (id, status = "completed") => line({ type: "system", subtype: "task_notification", tool_use_id: id, status, summary: "report" });
const log = (...lines) => lines.join("\n");
const taskStarted = (id, type) => line({ type: "system", subtype: "task_started", tool_use_id: id, subagent_type: type });
const started = (id, type) => log(call(id, type), taskStarted(id, type), ack(id));
const ran = (id, type) => log(started(id, type), done(id));
const reviewers = (round) => log(ran(`c${round}`, "reviewer-correctness"), ran(`d${round}`, "reviewer-design"), ran(`r${round}`, "reviewer-risk"));
const message = (id) => line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name: "SendMessage", input: { to: "a9b230c0d6f05d4e9", message: "Round 2" } }] } });
const answered = (id, text) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: JSON.stringify({ success: true, message: text }) }] }] } });
// A finished agent continued with a message: a call of `SendMessage`, answered at once, then a run of its own under
// that call's id, whose `task_started` names the agent.
const resume = (id, type) => log(message(id), taskStarted(id, type), answered(id, "Resuming agent a9b230c"));
const NOT_ON_FINDINGS = /^arbiter: not run on the review's findings/;

test("the agents launched and answered are found", () => {
  const text = log(call("1", "arbiter"), result("1"), call("2", "reviewer-design"), result("2", false));
  assert.deepEqual([...launchedAgents(text)].sort(), ["arbiter", "reviewer-design"]);
});

test("a background agent counts once its notification says completed, not on its acknowledgement", () => {
  assert.deepEqual([...launchedAgents(log(call("1", "arbiter"), ack("1")))], []);
  assert.deepEqual([...launchedAgents(log(call("1", "arbiter"), ack("1"), done("1", "failed")))], []);
  assert.deepEqual([...launchedAgents(log(call("1", "arbiter"), ack("1"), done("1")))], ["arbiter"]);
});

test("a call of another tool never counts, whatever its input", () => {
  const bash = line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id: "5", name: "Bash", input: { subagent_type: "arbiter" } }] } });
  assert.deepEqual([...launchedAgents(log(bash, result("5")))], []);
});

test("a launch refused (error result) or never answered counts for nothing", () => {
  const text = log(call("1", "arbiter"), result("1", true), call("2", "reviewer-design"));
  assert.deepEqual([...launchedAgents(text)], []);
});

test("what the session says, or a subagent's own call, is no launch", () => {
  const said = line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "text", text: "I ran the arbiter" }] } });
  const nested = call("3", "arbiter", { parent_tool_use_id: "toolu_x" });
  assert.deepEqual([...launchedAgents(log(said, nested, result("3")))], []);
});

test("the older Task tool counts, and junk lines are skipped", () => {
  const old = line({ type: "assistant", message: { content: [{ type: "tool_use", id: "9", name: "Task", input: { subagent_type: "arbiter" } }] } });
  assert.deepEqual([...launchedAgents(log("not json", "null", "[]", old, result("9")))], ["arbiter"]);
});

test("missingAgents lists the required ones not launched, in order", () => {
  const text = log(call("1", "reviewer-correctness"), result("1"));
  assert.deepEqual(missingAgents(text), ["arbiter", "reviewer-design", "reviewer-risk"]);
  assert.deepEqual(missingAgents(""), REQUIRED_AGENTS);
});

test("the verdict is null when nothing is missing, else a failed attempt naming what to run", () => {
  assert.equal(reviewMissingVerdict(log(call("1", "reviewer-correctness"), result("1"), call("2", "reviewer-design"), result("2"), call("3", "reviewer-risk"), result("3"), call("4", "arbiter"), result("4"))), null);
  const verdict = reviewMissingVerdict(log(call("1", "arbiter"), result("1")));
  assert.equal(verdict.result, "failed");
  assert.match(verdict.reason, /no run of the reviewer-correctness, reviewer-design, reviewer-risk agents/);
});

test("CUT-R4: a log without a finished run of the risk reviewer is refused, naming it alone; with it, it passes", () => {
  const without = log(ran("c", "reviewer-correctness"), ran("d", "reviewer-design"));
  const arbiter = ran("a", "arbiter");
  for (const risk of ["", started("r", "reviewer-risk"), log(started("r", "reviewer-risk"), done("r", "failed"))]) {
    const verdict = reviewMissingVerdict(log(without, risk, arbiter));
    assert.equal(verdict?.result, "failed");
    assert.match(verdict.reason, /no run of the reviewer-risk agent:/);
  }
  assert.equal(reviewMissingVerdict(log(without, ran("r", "reviewer-risk"), arbiter)), null);
});

test("CUT-R4: the arbiter must start after the risk reviewer's end too", () => {
  const before = log(ran("c", "reviewer-correctness"), ran("d", "reviewer-design"), started("r", "reviewer-risk"), ran("a1", "arbiter"), done("r"));
  assert.match(reviewMissingVerdict(before)?.reason ?? "", NOT_ON_FINDINGS);
  assert.equal(reviewMissingVerdict(log(before, ran("a2", "arbiter"))), null);
});

test("CHK-R9: a log with only an arbiter run before the reviewers (the one on the tests) is refused; one more after them passes", () => {
  const onTests = log(ran("a1", "arbiter"), reviewers(1));
  const verdict = reviewMissingVerdict(onTests);
  assert.equal(verdict?.result, "failed");
  assert.match(verdict.reason, NOT_ON_FINDINGS);
  assert.equal(reviewMissingVerdict(log(onTests, ran("a2", "arbiter"))), null);
});

test("CHK-R9: the arbiter must start after the last required reviewer's end, not only end after it", () => {
  const reviewed = (...between) => log(ran("r", "reviewer-risk"), started("c", "reviewer-correctness"), started("d", "reviewer-design"), done("c"), ...between);
  assert.match(reviewMissingVerdict(reviewed(started("a", "arbiter"), done("d"), done("a")))?.reason ?? "", NOT_ON_FINDINGS);
  assert.equal(reviewMissingVerdict(reviewed(done("d"), started("a", "arbiter"), done("a"))), null);
});

test("CHK-R9: an arbiter launched after the reviewers that didn't finish is no run on their findings", () => {
  const before = log(ran("a1", "arbiter"), reviewers(1));
  assert.match(reviewMissingVerdict(log(before, started("a2", "arbiter")))?.reason ?? "", NOT_ON_FINDINGS);
  assert.match(reviewMissingVerdict(log(before, started("a2", "arbiter"), done("a2", "failed")))?.reason ?? "", NOT_ON_FINDINGS);
});

test("CHK-R9: a second review needs its own arbiter run, its reviewers launched again or continued with a message", () => {
  const first = log(reviewers(1), ran("a1", "arbiter"));
  for (const second of [ran("c2", "reviewer-correctness"), log(resume("m1", "reviewer-correctness"), done("m1"))]) {
    assert.match(reviewMissingVerdict(log(first, second))?.reason ?? "", NOT_ON_FINDINGS);
    assert.equal(reviewMissingVerdict(log(first, second, ran("a2", "arbiter"))), null);
  }
});

test("CHK-R9: the arbiter continued with a message counts as a run once its own end is logged, not on the message's answer", () => {
  const before = log(ran("a1", "arbiter"), reviewers(1), resume("m1", "arbiter"));
  assert.match(reviewMissingVerdict(before)?.reason ?? "", NOT_ON_FINDINGS);
  assert.equal(reviewMissingVerdict(log(before, done("m1"))), null);
});

test("CHK-R9: a subagent's own arbiter run after the reviewers is no run of the session's", () => {
  const nested = log(call("n1", "arbiter", { parent_tool_use_id: "toolu_x" }), taskStarted("n1", "arbiter"), done("n1"));
  assert.match(reviewMissingVerdict(log(ran("a1", "arbiter"), reviewers(1), nested))?.reason ?? "", NOT_ON_FINDINGS);
});

test("CHK-R9: a message queued for an agent still running starts no run: its start stays its launch, its end its own", () => {
  const queued = log(message("m1"), answered("m1", "Message queued for delivery"));
  const early = log(ran("r1", "reviewer-risk"), started("c1", "reviewer-correctness"), ran("d1", "reviewer-design"), started("a1", "arbiter"), done("c1"), queued, done("a1"));
  assert.match(reviewMissingVerdict(early)?.reason ?? "", NOT_ON_FINDINGS);
  const second = (...rest) => log(reviewers(1), ran("a1", "arbiter"), started("c2", "reviewer-correctness"), queued, ...rest);
  assert.equal(reviewMissingVerdict(second(done("c2"), ran("a2", "arbiter"))), null);
  assert.match(reviewMissingVerdict(second(started("a2", "arbiter"), done("c2"), done("a2")))?.reason ?? "", NOT_ON_FINDINGS);
});

test("CHK-R9: a first attempt gets no text about running the reviews again", () => {
  assert.equal(retryReviewText([]), "");
});

test("CHK-R9: after any earlier attempt, whatever its end, every required agent is asked for again, on the final code, with the reason", () => {
  for (const result of ["failed", "blocked", "quota", "stopped", "done"]) {
    const text = retryReviewText([{ result, reason: "tests fail" }]);
    for (const agent of REQUIRED_AGENTS) assert.ok(text.includes(agent), `${result}: ${agent}`);
    assert.match(text, /again/);
    assert.match(text, /on the code as it ends/);
    assert.match(text, /only this attempt's own log/);
    assert.match(text, /then the arbiter after the last of them has finished/);
    assert.doesNotMatch(text, /The last attempt was refused/);
  }
});

test("CHK-R9: a last attempt refused for a missing review: the text names the agents that were missing, and only those", () => {
  const refused = reviewMissingVerdict(log(call("1", "arbiter"), result("1"), call("2", "reviewer-correctness"), result("2"), call("3", "reviewer-risk"), result("3")));
  const last = (attempts) => retryReviewText(attempts).split("The last attempt was refused")[1];
  assert.match(last([refused]), /reviewer-design/);
  assert.doesNotMatch(last([refused]), /arbiter|reviewer-correctness|reviewer-risk/);
  const withoutRisk = reviewMissingVerdict(log(ran("c", "reviewer-correctness"), ran("d", "reviewer-design"), ran("a", "arbiter")));
  assert.equal(withoutRisk?.result, "failed", "CUT-R4");
  assert.match(last([withoutRisk]) ?? "", /no run of the reviewer-risk agent\./, "CUT-R4");
  assert.equal(last([refused, { result: "failed", reason: "tests fail" }]), undefined, "an older refusal is not the last one");
  assert.equal(last([{ ...refused, result: "blocked" }]), undefined, "a blocked session's own summary is no refusal");
});

test("CHK-R9: a last attempt refused for its arbiter's order: the text names it", () => {
  const refused = reviewMissingVerdict(log(ran("a1", "arbiter"), reviewers(1)));
  assert.match(retryReviewText([refused]), /The last attempt was refused for this: arbiter: not run on the review's findings\./);
});
