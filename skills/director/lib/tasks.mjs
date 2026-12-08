// The director's tasks (spec docs/specs/DIR-director.md, DIR-R4, R11, R14, R15; contract "Task state files"): which
// roadmap item comes next, and the life of a task's attempts. Pure: the loop reads and writes the files.

/** An area as compared: no leading ./, no trailing /; "" or "." is the whole project. */
const normalArea = (area) => area.trim().replace(/^(\.\/)+/, "").replace(/\/+$/, "");
const inside = (area, folder) => folder === "" || folder === "." || area === folder || area.startsWith(`${folder}/`);

/** DIR-R6, DIR-D21: two items' areas overlap when one is the other or a folder inside it; no areas overlap all. */
export const areasOverlap = (a, b) =>
  a.length === 0 ||
  b.length === 0 ||
  a.some((x) => b.some((y) => inside(normalArea(x), normalArea(y)) || inside(normalArea(y), normalArea(x))));

/**
 * DIR-R4, R6, R14, R15: the next item: { kind: "item", item }, { kind: "stop", reason }, or { kind: "none", why }.
 * `busy` (S6): the areas of each running task; an item overlapping one of them waits, a running item is skipped.
 */
export const nextItem = (items, tasks, merged, busy = []) => {
  const skipped = { done: 0, blocked: 0, merge: 0, running: 0, areas: 0 };
  for (const item of items) {
    if (item.stop) return { kind: "stop", reason: item.reason };
    const state = tasks[item.id]?.state;
    if (state === "done") skipped.done += 1;
    else if (state === "blocked") skipped.blocked += 1;
    else if (state === "running") skipped.running += 1;
    else if (!item.after.every((id) => merged.has(id))) skipped.merge += 1;
    else if (busy.some((areas) => areasOverlap(item.areas, areas))) skipped.areas += 1;
    else return { kind: "item", item };
  }
  const running = skipped.running ? `, ${skipped.running} running` : "";
  const areas = skipped.areas ? `, ${skipped.areas} waiting for a running task's areas` : "";
  return { kind: "none", why: `nothing left: ${skipped.done} done, ${skipped.blocked} blocked, ${skipped.merge} waiting for a merge${running}${areas}` };
};

/** DIR-R11: a new attempt of the item's task (a new task when there is none), running. */
// The roadmap's branch wins: a branch changed while the task waited is the one the session, the check and the push
// use. `identity`: what tells the session's process from a later one with its pid (startTicks, bootId).
// `checkout` (S6): the worktree the attempt runs in, when it isn't the checkout.
export const startAttempt = (task, item, { now, session, pid, identity = {}, checkout }) => ({
  ...task,
  id: item.id,
  branch: item.branch,
  state: "running",
  attempts: [...(task?.attempts ?? []), { startedAt: now.toISOString(), session, pid, ...identity, ...(checkout ? { checkout } : {}) }],
});

const HOUR_MS = 3_600_000;

/** The session's answer, judged: { result, reason, question? }, a failure saying what was wrong. */
const readAnswer = (text) => {
  if (text === undefined) return { result: "failed", reason: "the session ended without its answer (tasks/<id>.outcome.json)" };
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return { result: "failed", reason: "the session's answer is not JSON" };
  }
  const summary = typeof answer?.summary === "string" ? answer.summary : "";
  if (answer?.outcome === "done") return { result: "done", reason: summary };
  if (answer?.outcome === "blocked") {
    return typeof answer.question === "string" && answer.question.trim()
      ? { result: "blocked", reason: summary, question: answer.question }
      : { result: "failed", reason: "the session's answer is blocked without a question" };
  }
  return { result: "failed", reason: "the session's answer has no outcome done or blocked" };
};

/**
 * DIR-R11: how the running attempt stands: null while its session lives within its time; else its result: stopped
 * (a stop request), failed (past the time limit, or no good answer), quota (ended by the subscription's limit), done
 * or blocked (its answer).
 */
export const judgeAttempt = ({ task, now, alive, taskHours, quotaRefused, stopRequested, outcomeText }) => {
  // A stop interrupts a live session; one that already ended is judged by its answer.
  if (stopRequested && alive) return { result: "stopped", reason: "a stop was requested" };
  const started = new Date(task.attempts.at(-1).startedAt);
  if (alive && now - started > taskHours * HOUR_MS) return { result: "failed", reason: `the session ran past ${taskHours} hours` };
  if (alive) return null;
  const answer = readAnswer(outcomeText);
  // A valid answer wins over a quota refusal: the work is done or the question asked.
  if (quotaRefused && answer.result === "failed") return { result: "quota", reason: "the subscription's limit ended the session" };
  return answer;
};

const FAILED = "failed";

/** DIR-R11: the task once its running attempt ended; failed attempts beyond maxAttempts block it with a question. */
export const endAttempt = (task, { now, result, reason, question }, maxAttempts) => {
  const attempts = [...task.attempts.slice(0, -1), { ...task.attempts.at(-1), endedAt: now.toISOString(), result, reason }];
  const failures = attempts.filter((attempt) => attempt.result === FAILED);
  if (result === "done") return { ...task, attempts, state: "done" };
  if (result === "blocked") return { ...task, attempts, state: "blocked", question };
  if (result === FAILED && failures.length >= maxAttempts) {
    const what = failures.map((attempt, index) => `attempt ${index + 1}: ${attempt.reason}`).join("; ");
    return { ...task, attempts, state: "blocked", question: `${failures.length} attempts failed (${what}). What should change before it is tried again?` };
  }
  return { ...task, attempts, state: "waiting" };
};


/**
 * DIR-S2b: why the check command failed, from spawnSync's result, or null when it passed: its exit, the signal that
 * killed it, its time limit, or sh that couldn't start.
 */
export const checkFailure = (result, command) => {
  if (result.status === 0) return null;
  if (result.error?.code === "ETIMEDOUT") return `the check command failed (timed out): ${command}`;
  if (result.error && result.status === null && result.signal === null) return `the check command couldn't start (${result.error.message}): ${command}`;
  if (result.status === null) return `the check command failed (killed, ${result.signal}): ${command}`;
  return `the check command failed (exit ${result.status}): ${command}`;
};
