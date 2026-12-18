import assert from "node:assert/strict";
import { test } from "node:test";
import { REQUIRED_AGENTS, launchedAgents, missingAgents, reviewMissingVerdict } from "./review-ran.mjs";

const line = (value) => JSON.stringify(value);
const call = (id, type, extra = {}) => line({ type: "assistant", parent_tool_use_id: null, message: { content: [{ type: "tool_use", id, name: "Agent", input: { subagent_type: type } }] }, ...extra });
const result = (id, isError) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, is_error: isError }] } });
// The shapes of a real log: the acknowledgement of an agent started in the background, and its completion later.
const ack = (id) => line({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: id, content: [{ type: "text", text: "Async agent launched successfully. agentId: x" }] }] }, tool_use_result: { isAsync: true, status: "async_launched" } });
const done = (id, status = "completed") => line({ type: "system", subtype: "task_notification", tool_use_id: id, status, summary: "report" });
const log = (...lines) => lines.join("\n");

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
  assert.deepEqual(missingAgents(text), ["arbiter", "reviewer-design"]);
  assert.deepEqual(missingAgents(""), REQUIRED_AGENTS);
});

test("the verdict is null when nothing is missing, else a failed attempt naming what to run", () => {
  assert.equal(reviewMissingVerdict(log(call("1", "arbiter"), result("1"), call("2", "reviewer-correctness"), result("2"), call("3", "reviewer-design"), result("3"))), null);
  const verdict = reviewMissingVerdict(log(call("1", "arbiter"), result("1")));
  assert.equal(verdict.result, "failed");
  assert.match(verdict.reason, /no run of the reviewer-correctness, reviewer-design agents/);
});
