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

/** Whether a tool_result is the acknowledgement of an agent started in the background (its report comes later). */
const asyncAck = (block, event) =>
  event.tool_use_result?.isAsync === true || event.tool_use_result?.status === "async_launched" || JSON.stringify(block.content ?? "").includes("Async agent launched");

/**
 * CHK-R9: the subagent types the session itself launched and that finished, from its log (JSON lines): each `Agent`
 * call of the session's own assistant turns (not a subagent's: `parent_tool_use_id` set). A call answered at once (a
 * result without error) counts; one started in the background counts only when the log holds its `task_notification`
 * with status `completed` (the real agents all run so: the acknowledgement alone proves only the start). Text that only
 * mentions an agent, an error, a call never answered, an agent not completed: nothing.
 */
export const launchedAgents = (logText) => {
  const events = logText.split("\n").filter(Boolean).map(parseLine).filter(Boolean);
  const finished = new Set();
  for (const event of events) {
    if (event.type === "system" && event.subtype === "task_notification" && event.status === "completed") finished.add(event.tool_use_id);
    if (event.type !== "user") continue;
    for (const block of blocksOf(event).filter((each) => each?.type === "tool_result" && each.is_error !== true)) {
      if (!asyncAck(block, event)) finished.add(block.tool_use_id);
    }
  }
  const launched = events
    .filter((each) => each.type === "assistant" && (each.parent_tool_use_id ?? null) === null)
    .flatMap(blocksOf)
    .filter((block) => block?.type === "tool_use" && LAUNCHERS.has(block.name) && finished.has(block.id))
    .map((block) => block.input?.subagent_type)
    .filter((type) => typeof type === "string");
  return new Set(launched);
};

/** CHK-R9: the required agents the log shows no launch of, in the required order. */
export const missingAgents = (logText) => {
  const launched = launchedAgents(logText);
  return REQUIRED_AGENTS.filter((agent) => !launched.has(agent));
};

/**
 * How the reason of an attempt refused for a missing review starts. retryReviewText knows such an attempt by it, and
 * takes the reason up to its first colon as what was missing: keep both when rewording. Read from the reason rather
 * than kept as a field of the attempt: the task state file's format is a contract (DIR spec).
 */
const NO_RUN = "the session's log shows no run of the ";

/**
 * CHK-R9: the attempt's failure when the log lacks required agents (null when none): the reason is what the retry's
 * prompt lists under the earlier attempts, so it names what is missing and what to run.
 */
export const reviewMissingVerdict = (logText) => {
  const missing = missingAgents(logText);
  return missing.length === 0
    ? null
    : { result: "failed", reason: `${NO_RUN}${missing.join(", ")} agent${missing.length > 1 ? "s" : ""}: launch ${missing.length > 1 ? "them" : "it"} for real (the arbiter on the tests, the review skill's reviewers), then answer done` };
};

/**
 * CHK-R9: what the prompt of an attempt after the first says about the review ("" with no earlier attempt): the
 * required agents run again, since the loop reads only the new attempt's log. `attempts`: the earlier ones, ended. A
 * last one refused for a missing review has the agents it lacked named.
 */
export const retryReviewText = (attempts) => {
  const last = attempts.at(-1);
  if (last === undefined) return "";
  const refused = last.result === "failed" && last.reason?.startsWith(NO_RUN);
  return [
    `Before you answer \`done\`, run the ${REQUIRED_AGENTS.join(", ")} agents again, on the code as it ends, even if an earlier attempt ran them or you change nothing: the loop judges only this attempt's own log, and refuses a \`done\` whose log lacks a finished run of any of them.`,
    // The reason up to its colon: what was missing; the rest is advice this text already gives.
    refused ? `The last attempt was refused for this: ${last.reason.split(":")[0]}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
};
