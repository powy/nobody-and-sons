// The review a task must have run before its branch leaves the VM (spec docs/specs/CHK-full-checks.md, CHK-R9).
// Judged from the session's own log (the stream-json file of sessions/), never from what the session says. Pure.

/** CHK-R9: the agents a done session must have launched: the arbiter, and the review skill's two standing reviewers. */
export const REQUIRED_AGENTS = ["arbiter", "reviewer-correctness", "reviewer-design"];

/** The tools that launch a subagent (named `Agent` today, `Task` before). */
const LAUNCHERS = new Set(["Agent", "Task"]);

const parseLine = (line) => {
  try {
    const value = JSON.parse(line);
    return value !== null && typeof value === "object" ? value : null;
  } catch {
    return null;
  }
};

const blocksOf = (event) => (Array.isArray(event?.message?.content) ? event.message.content : []);

/**
 * CHK-R9: the subagent types the session itself launched, from its log (JSON lines): each `Agent` call of the session's
 * own assistant turns (not a subagent's: `parent_tool_use_id` set) whose result did not come back as an error. Text that
 * only mentions an agent, or a tool call the log never closed with a result, counts for nothing.
 */
export const launchedAgents = (logText) => {
  const events = logText.split("\n").filter(Boolean).map(parseLine).filter(Boolean);
  const failed = new Set();
  const answered = new Set();
  for (const event of events.filter((each) => each.type === "user")) {
    for (const block of blocksOf(event)) {
      if (block?.type !== "tool_result") continue;
      answered.add(block.tool_use_id);
      if (block.is_error === true) failed.add(block.tool_use_id);
    }
  }
  const launched = events
    .filter((each) => each.type === "assistant" && (each.parent_tool_use_id ?? null) === null)
    .flatMap(blocksOf)
    .filter((block) => block?.type === "tool_use" && LAUNCHERS.has(block.name) && answered.has(block.id) && !failed.has(block.id))
    .map((block) => block.input?.subagent_type)
    .filter((type) => typeof type === "string");
  return new Set(launched);
};

/** CHK-R9: the required agents the log shows no launch of, in the required order. */
export const missingAgents = (logText, required = REQUIRED_AGENTS) => {
  const launched = launchedAgents(logText);
  return required.filter((agent) => !launched.has(agent));
};

/**
 * CHK-R9: the attempt's failure when agents are missing (null when none): the reason is what the retry's prompt
 * lists under the earlier attempts, so it says what to run.
 */
export const reviewMissingVerdict = (missing) =>
  missing.length === 0
    ? null
    : { result: "failed", reason: `the session's log shows no run of the ${missing.join(", ")} agent${missing.length > 1 ? "s" : ""}: run the arbiter on the tests and the review skill with its reviewer agents (reviewer-correctness, reviewer-design), then end` };
