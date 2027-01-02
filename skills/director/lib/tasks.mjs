// The director's tasks (spec docs/specs/DIR-director.md, DIR-R6, R11; contract "Task state files"): the life of a
// task's attempts, and the areas rule. Which item comes next is turns.mjs's (REV-S3). Pure: the loop reads and writes
// the files.

/** An area as compared: no leading ./, no trailing /; "" or "." is the whole project. */
const normalArea = (area) => area.trim().replace(/^(\.\/)+/, "").replace(/\/+$/, "");
const inside = (area, folder) => folder === "" || folder === "." || area === folder || area.startsWith(`${folder}/`);

/** DIR-R6, DIR-D21: two items' areas overlap when one is the other or a folder inside it; no areas overlap all. */
export const areasOverlap = (a, b) =>
  a.length === 0 ||
  b.length === 0 ||
  a.some((x) => b.some((y) => inside(normalArea(x), normalArea(y)) || inside(normalArea(y), normalArea(x))));

/** DIR-R11: a new attempt of the item's task (a new task when there is none), running. */
// The roadmap's branch wins: a branch changed while the task waited is the one the session, the check and the push
// use. `identity`: what tells the session's process from a later one with its pid (startTicks, bootId).
// `checkout` (S6): the worktree the attempt runs in, when it isn't the checkout.
// `correction` (FLW-R9): the correction file this attempt runs; `resumes` (FLW-R10): the question of the blocked task it
// answers, kept for the correction's retries. `generalReviewCommand` (CUT-R6): the one its prompt gave, by which it is
// judged whatever the settings became (DIR-R1). `continues` (ROL-R16): the id of the interrupted session it goes on in.
export const startAttempt = (task, item, { now, session, pid, identity = {}, checkout, correction, resumes, generalReviewCommand, continues }) => ({
  ...task,
  id: item.id,
  branch: item.branch,
  state: "running",
  attempts: [...(task?.attempts ?? []), { startedAt: now.toISOString(), session, pid, ...identity, ...(checkout ? { checkout } : {}), ...(correction ? { correction } : {}), ...(resumes ? { resumes } : {}), ...(generalReviewCommand ? { generalReviewCommand } : {}), ...(continues ? { continues } : {}) }],
});

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

// DIR-D23: one line, as the contract says; bounded so the task's state stays under what the host reads (REV-R8).
const REVIEW_TIME_MAX = 300;

/** DIR-D23: a done answer's review time, its first line trimmed and cut; none when it isn't text, never a failure. */
const reviewTimeOf = (answer) => {
  const value = typeof answer.reviewTime === "string" ? answer.reviewTime.trim().split(/\r?\n/)[0].trim().slice(0, REVIEW_TIME_MAX) : "";
  return value ? { reviewTime: value } : {};
};

/**
 * The session's answer, judged: { result, reason, question?, reviewTime? }, a failure saying what was wrong. `file`:
 * where the answer was due, as the failure names it.
 */
const readAnswer = (text, file) => {
  if (text === undefined) return { result: "failed", reason: `the session ended without its answer (${file})` };
  let answer;
  try {
    answer = JSON.parse(text);
  } catch {
    return { result: "failed", reason: "the session's answer is not JSON" };
  }
  const summary = typeof answer?.summary === "string" ? answer.summary : "";
  if (answer?.outcome === "done") return { result: "done", reason: summary, ...reviewTimeOf(answer) };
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
export const judgeAttempt = ({ task, ...rest }) => judgeSession({ ...rest, startedAt: task.attempts.at(-1).startedAt, answerFile: "tasks/<id>.outcome.json" });

/**
 * DIR-R11, FLW-R5: how a running session stands (a task's attempt, an upkeep session): null while it lives within
 * its time from `startedAt` (`minutes` when given, FLW-D25, else taskHours); else stopped, failed, quota, done or
 * blocked, as judgeAttempt says, or interrupted: `interruptedFor`, the correction it is ended for, its file or "of <branch>: <why>" (ROL-R16).
 */
export const judgeSession = ({ startedAt, answerFile, now, alive, taskHours, minutes, quotaRefused, stopRequested, interruptedFor, outcomeText }) => {
  const limit = minutes === undefined ? { ms: taskHours * HOUR_MS, text: `${taskHours} hours` } : { ms: minutes * MINUTE_MS, text: `${minutes} minutes` };
  // A stop interrupts a live session; one that already ended is judged by its answer.
  if (stopRequested && alive) return { result: "stopped", reason: "a stop was requested" };
  if (alive && now - new Date(startedAt) > limit.ms) return { result: "failed", reason: `the session ran past ${limit.text}` };
  if (alive && interruptedFor !== undefined) return { result: "interrupted", reason: `interrupted for the correction ${interruptedFor}` };
  if (alive) return null;
  const answer = readAnswer(outcomeText, answerFile);
  // A valid answer wins over a quota refusal: the work is done or the question asked.
  if (quotaRefused && answer.result === "failed") return { result: "quota", reason: "the subscription's limit ended the session" };
  return answer;
};

const FAILED = "failed";

/** DIR-R11: the task once its running attempt ended; failed attempts beyond maxAttempts block it with a question. */
// DIR-D23: a done task keeps its answer's review time, for the host's review report; an earlier one never stays.
// CHK-R5: `check` ({ command, log, tail }, and firstLog after a second run, CHK-D7) of a failed full check stays on the attempt, for the retry's prompt: an interruption in between keeps it (ROL-R16).
// ROL-R16: an interrupted attempt keeps `sessionId`, which its session is resumed by, or `notResumed` when it couldn't be.
// ROL-R7: an attempt that blocks the task keeps `failedOn`, its "check" or a "question" (by default: a failed full check is the
// former, anything else the latter), and, for a check, `checked`: { tip, baseTip, reviewTime?, generalReview? }, the commit it ran on,
// the base's tip that commit held, and what the delivery would have recorded.
export const endAttempt = (task, { now, result, reason, question, reviewTime, check, checked, failedOn = check && result === FAILED ? "check" : "question", sessionId, notResumed }, maxAttempts) => {
  const earlier = task.attempts.slice(0, -1);
  const kept = result === "interrupted" ? earlier : earlier.map(({ check: _dropped, ...rest }) => rest);
  const attempts = [...kept, { ...task.attempts.at(-1), endedAt: now.toISOString(), result, reason, ...(check ? { check } : {}), ...(sessionId ? { sessionId } : {}), ...(notResumed ? { notResumed } : {}) }];
  // FLW-R9, R10: a correction's failures are counted apart from the task's earlier ones (a fresh count).
  const failures = attempts.filter((attempt) => attempt.result === FAILED && attempt.correction === attempts.at(-1).correction);
  if (result === "done") {
    const { reviewTime: _earlier, ...rest } = task;
    return { ...rest, attempts, state: "done", ...(reviewTime ? { reviewTime } : {}) };
  }
  const blockedAttempts = [...attempts.slice(0, -1), { ...attempts.at(-1), failedOn, ...(failedOn === "check" && checked ? { checked } : {}) }];
  if (result === "blocked") return { ...task, attempts: blockedAttempts, state: "blocked", question };
  if (result === FAILED && failures.length >= maxAttempts) {
    const what = failures.map((attempt, index) => `attempt ${index + 1}: ${attempt.reason}`).join("; ");
    return { ...task, attempts: blockedAttempts, state: "blocked", question: `${failures.length} attempts failed (${what}). What should change before it is tried again?` };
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
