// The review a task must have run before its branch leaves the VM (spec docs/specs/CHK-full-checks.md, CHK-R9).
// Judged from the session's own log (the stream-json file of sessions/), never from what the session says. Pure.

const ARBITER = "arbiter";
const REQUIRED_REVIEWERS = ["reviewer-correctness", "reviewer-design", "reviewer-risk"];

/** CHK-R9, CUT-R4: the agents a done session must have launched: the arbiter, and the review skill's three reviewers. */
export const REQUIRED_AGENTS = [ARBITER, ...REQUIRED_REVIEWERS];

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
 * The runs that finished, from the log's events: the id of the call that started each, with the position of its end. A
 * tool result ends only a launch: a `SendMessage` is answered at once, while the run it resumes ends at its notification.
 */
const endsOf = (events, launches) => {
  const ends = new Map();
  events.forEach((event, position) => {
    if (event.type === "system" && event.subtype === "task_notification" && event.status === "completed") ends.set(event.tool_use_id, position);
    if (event.type !== "user") return;
    for (const block of blocksOf(event).filter((each) => each?.type === "tool_result" && each.is_error !== true)) {
      if (launches.has(block.tool_use_id) && !asyncAck(block, event)) ends.set(block.tool_use_id, position);
    }
  });
  return ends;
};

/** A session log's events (stream-json); the lines that aren't one (an error's text, a line cut short) left out. */
export const eventsOf = (logText) => logText.split("\n").filter(Boolean).map(parseLine).filter(Boolean);

/**
 * The tool calls of the session's own assistant turns (not a subagent's: `parent_tool_use_id` set), from the log's
 * events, each with `start`, its position.
 */
const callsOf = (events) =>
  events.flatMap((event, start) =>
    event.type === "assistant" && (event.parent_tool_use_id ?? null) === null
      ? blocksOf(event)
          .filter((block) => block?.type === "tool_use")
          .map((block) => ({ ...block, start }))
      : [],
  );

/** The tool calls the session itself made, from its log (JSON lines): { name, input, … }, answered or not. */
export const ownToolCalls = (logText) => callsOf(eventsOf(logText));

/**
 * CHK-R9: the agents' runs the session itself started and that finished, from its log (JSON lines), as { agent, start,
 * end }: positions in the log, `start` its call's and `end` its end's. A run is started by an `Agent` call of the
 * session's own assistant turns (not a subagent's: `parent_tool_use_id` set), or by a `SendMessage` that continues a
 * finished agent: `task_started` then names the agent under that call's id (none when the message only reaches an agent
 * still running). A launch answered at once (a result without error) is finished; a run in the background only when the
 * log holds its `task_notification` with status `completed` (the real agents all run so: the acknowledgement alone
 * proves only the start). Text that only mentions an agent, an error, a call never answered, an agent not completed:
 * nothing.
 */
const finishedRuns = (logText) => {
  const events = eventsOf(logText);
  const calls = callsOf(events);
  const launches = new Set(calls.filter((each) => LAUNCHERS.has(each.name)).map((each) => each.id));
  const resumed = new Map(events.filter((each) => each.type === "system" && each.subtype === "task_started").map((each) => [each.tool_use_id, each.subagent_type]));
  const agentOf = (call) => {
    if (launches.has(call.id)) return call.input?.subagent_type;
    return call.name === "SendMessage" ? resumed.get(call.id) : undefined;
  };
  const ends = endsOf(events, launches);
  return calls
    .filter((each) => ends.has(each.id))
    .map((each) => ({ agent: agentOf(each), start: each.start, end: ends.get(each.id) }))
    .filter((run) => typeof run.agent === "string");
};

const agentsOf = (runs) => new Set(runs.map((run) => run.agent));

/** CHK-R9: the subagent types with a finished run of the session's own (finishedRuns). */
export const launchedAgents = (logText) => agentsOf(finishedRuns(logText));

/**
 * CHK-R9: whether an arbiter run started after the last end of a required reviewer's: the one on the reviewers'
 * findings, which the run on the red tests is not. A review run again after a fix moves that end.
 */
const arbiterAfterReviewers = (runs) => {
  const lastReviewed = Math.max(...runs.filter((run) => REQUIRED_REVIEWERS.includes(run.agent)).map((run) => run.end));
  return runs.some((run) => run.agent === ARBITER && run.start > lastReviewed);
};

const missingFrom = (runs) => {
  const launched = agentsOf(runs);
  return REQUIRED_AGENTS.filter((agent) => !launched.has(agent));
};

/** CHK-R9: the required agents the log shows no launch of, in the required order. */
export const missingAgents = (logText) => missingFrom(finishedRuns(logText));

/**
 * How the reason of an attempt refused for a missing review starts. refusedFor knows such an attempt by it, and
 * takes the reason up to its first colon as what was missing: keep both when rewording. Read from the reason rather
 * than kept as a field of the attempt: the task state file's format is a contract (DIR spec).
 */
const NO_RUN = "the session's log shows no run of the ";

/**
 * The whole start of the reason of an attempt whose arbiter ran, but not after the last reviewer's end; read as
 * NO_RUN is.
 */
const NOT_ON_FINDINGS = "arbiter: not run on the review's findings";

/**
 * CHK-R9: the attempt's failure when the log lacks required agents, or an arbiter run after the last reviewer's end
 * (null when neither): the reason is what the retry's prompt lists under the earlier attempts, so it names what is
 * missing and what to run.
 */
export const reviewMissingVerdict = (logText) => {
  const runs = finishedRuns(logText);
  const missing = missingFrom(runs);
  if (missing.length > 0) {
    return { result: "failed", reason: `${NO_RUN}${missing.join(", ")} agent${missing.length > 1 ? "s" : ""}: launch ${missing.length > 1 ? "them" : "it"} for real (the arbiter on the tests, the review skill's reviewers, then the arbiter on their findings), then answer done` };
  }
  if (!arbiterAfterReviewers(runs)) {
    return { result: "failed", reason: `${NOT_ON_FINDINGS} (launch it once the last reviewer has finished, even when they found nothing, then answer done)` };
  }
  return null;
};

/** What a refused attempt lacked, from the start of its reason (NO_RUN, NOT_ON_FINDINGS); null for any other attempt. */
const refusedFor = ({ result, reason }) => {
  if (result !== "failed") return null;
  if (reason?.startsWith(NOT_ON_FINDINGS)) return NOT_ON_FINDINGS;
  // Up to the colon: the rest is advice retryReviewText already gives.
  return reason?.startsWith(NO_RUN) ? reason.split(":")[0] : null;
};

/**
 * CHK-R9: what the prompt of an attempt after the first says about the review ("" with no earlier attempt): the
 * required agents run again, the arbiter last, since the loop reads only the new attempt's log. `attempts`: the earlier
 * ones, ended. A last one refused for its review has what it lacked named.
 */
export const retryReviewText = (attempts) => {
  const last = attempts.at(-1);
  if (last === undefined) return "";
  const refused = refusedFor(last);
  return [
    `Before you answer \`done\`, run the ${REQUIRED_REVIEWERS.join(", ")} agents again, on the code as it ends, then the ${ARBITER} after the last of them has finished, on their findings, even when there are none, and even if an earlier attempt ran them or you change nothing: the loop judges only this attempt's own log, and refuses a \`done\` whose log lacks a finished run of any of them. An arbiter run before the reviewers' end, such as the one on the tests, doesn't count for the one after them.`,
    refused === null ? "" : `The last attempt was refused for this: ${refused}.`,
  ]
    .filter(Boolean)
    .join(" ");
};
