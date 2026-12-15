// FLW-S4: corrections in the loop (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R8, R9, R10, R12, FLW-D19).
// A correction is one file in ~/director/<project>/corrections/, run as a new attempt of its task. Pure: the loop
// lists the folder, moves the files, runs the gate and the session.
import { listed } from "./follow.mjs";

const NAME = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
// The roadmap's rule for an id (lib/roadmap.mjs).
const ID_MAX = 63;

/**
 * FLW-D19: a correction's file name, `<YYYYMMDDTHHMMSSZ>-<task id>.md`: { file, id, receivedAt (ISO) }, or null when it
 * isn't one (the task id as the roadmap's: lowercase letters and digits, single dashes, at most 63).
 */
export const parseCorrectionName = (name) => {
  const match = NAME.exec(name);
  if (match === null || match[7].length > ID_MAX) return null;
  const [, year, month, day, hour, minute, second, id] = match;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  const time = new Date(iso);
  // A date that doesn't exist (a 13th month) rolls over: refused.
  if (Number.isNaN(time.getTime()) || time.toISOString() !== iso) return null;
  return { file: name, id, receivedAt: iso };
};

/** FLW-Q6: the first `<id>-fix-<n>` not taken by a task. */
const newTaskId = (id, tasks) => {
  const free = (n) => (Object.hasOwn(tasks, `${id}-fix-${n}`) ? free(n + 1) : n);
  return { id: `${id}-fix-${free(1)}`, n: free(1) };
};

/**
 * Where a parsed correction goes: { refuse } or { task, newTask? } (a merged task's correction on its new task: the one
 * its record names, else one to make).
 */
const resolve = (correction, tasks, merged) => {
  const named = tasks[correction.id];
  if (named === undefined) return { refuse: `no task ${correction.id} was ever started` };
  if (!merged.has(named.id) && typeof named.merged !== "string") return { task: named.id };
  const moved = (named.corrections ?? []).find((record) => record.file === correction.file && record.task);
  if (moved && Object.hasOwn(tasks, moved.task)) return { task: moved.task };
  const { id, n } = newTaskId(named.id, tasks);
  if (id.length > ID_MAX) return { refuse: `${named.id} is merged and its new task ${id} would be longer than ${ID_MAX} characters` };
  return { task: id, newTask: { id, branch: `fix/${named.id}-${n}`, base: "main", correctionOf: named.id } };
};

/** The ids of the tasks a task stacks on, from its base down (its recorded base's task, and that one's). */
const tasksBelow = (taskId, tasks) => {
  const below = (id, seen) => {
    const base = tasks[id]?.base;
    const under = Object.values(tasks).find((other) => other.branch === base && other.id !== id);
    return under === undefined || seen.has(under.id) ? [] : [under.id, ...below(under.id, new Set([...seen, under.id]))];
  };
  return below(taskId, new Set([taskId]));
};

/**
 * FLW-R8, R10, FLW-Q6: what the next pending correction does, from the pending files' names (in any order), the tasks
 * by id and the merged tasks' ids: null (none pending); { file, refuse } (why it is set aside); or { file, task } (the
 * id of the task whose new attempt runs it) with `newTask` ({ id, branch, base, correctionOf }) when that task is to be
 * made: the named task is merged. Order: the oldest by stamp, then name; a pending correction of a task it stacks on
 * first.
 */
export const nextCorrection = ({ names, tasks, merged }) => {
  const sorted = [...names].sort();
  const unnamed = sorted.find((name) => parseCorrectionName(name) === null);
  if (unnamed !== undefined) return { file: unnamed, refuse: "its name isn't <YYYYMMDDTHHMMSSZ>-<task id>.md" };
  const resolved = sorted
    .map(parseCorrectionName)
    .sort((a, b) => a.receivedAt.localeCompare(b.receivedAt) || a.file.localeCompare(b.file))
    .map((correction) => ({ correction, to: resolve(correction, tasks, merged) }));
  // Refusals first: they take no session.
  const refused = resolved.find(({ to }) => to.refuse !== undefined);
  if (refused !== undefined) return { file: refused.correction.file, refuse: refused.to.refuse };
  // FLW-Q8: a running task's correction waits for its session's end.
  const runnable = resolved.filter(({ to }) => tasks[to.task]?.state !== "running");
  if (runnable.length === 0) return null;
  // The lowest of a stack first: a pending correction of a task below the chosen one's takes its place.
  const lowest = (chosen, seen) => {
    const below = tasksBelow(chosen.to.task, tasks);
    const under = runnable.find((other) => below.includes(other.to.task) && !seen.has(other.correction.file));
    return under === undefined ? chosen : lowest(under, new Set([...seen, under.correction.file]));
  };
  const { correction, to } = lowest(runnable[0], new Set([runnable[0].correction.file]));
  return { file: correction.file, task: to.task, ...(to.newTask ? { newTask: to.newTask } : {}) };
};

/**
 * FLW-R12, FLW-Q6: the merged task once a new task runs its correction: its `corrections` list names the file, when it
 * was received and the new task (`task`).
 */
export const correctionMoved = (task, { file, receivedAt, task: newTask }) => ({ ...task, corrections: [...(task.corrections ?? []), { file, receivedAt, task: newTask }] });

/**
 * FLW-R12: the task once its correction ended (its attempt left it done or blocked): its `corrections` list gets
 * { file, receivedAt, startedAt, endedAt, result, summary, tip? } (`tip` when pushed).
 */
export const correctionEnded = (task, { file, receivedAt, startedAt, now, result, summary, tip }) => ({
  ...task,
  corrections: [...(task.corrections ?? []), { file, receivedAt, startedAt, endedAt: now.toISOString(), result, summary, ...(tip ? { tip } : {}) }],
});

/**
 * FLW-R9, R10: the correction session's prompt: its rules (CORRECTION.md), the remark's path (never its text), the
 * task's branch and place, the question a blocked task asked, the merged task a new one corrects, the conflict to merge
 * first, how to answer.
 */
export const correctionPrompt = ({ project, task, file, filePath, outcomePath, rules, place, conflict }) => {
  const earlier = (task.attempts ?? []).filter((attempt) => attempt.correction === file && attempt.result);
  return [
    `You are a correction session of the director of ${project}, working unattended. Follow ${rules} (a correction session's rules, built on TASK.md beside it) and the project's AGENTS.md.`,
    task.correctionOf
      ? `The branch of task ${task.correctionOf} was already merged: this correction is new work on a new branch, ${task.branch} (task ${task.id}), from main, already checked out, for a new pull request. Write its own review document. Commit your work there.`
      : `The task: ${task.id}, on its branch ${task.branch} (already checked out); commit your work there and keep its review document true.`,
    `The user's remark is in ${filePath} (also in $DIRECTOR_CORRECTION): read it whole, do what it asks and nothing more.`,
    task.state === "blocked" && task.question ? `The task was blocked on this question: "${task.question}" The remark is the user's answer: go on with the task from there.` : "",
    place ? `Your branch's place in its stack (REV-D5): ${place}. In your review document's \`- **PR:**\` header line, write it in place of \`base: main\` (DIR-D23).` : "",
    conflict ? `The mailbox's ${conflict.base} conflicts with ${task.branch} (${listed(conflict.files)}): before anything else, merge origin/${conflict.base} into it and resolve the conflicts in a merge commit, never a rebase.` : "",
    earlier.length ? `Earlier attempts of this correction: ${earlier.map((attempt, index) => `attempt ${index + 1}: ${attempt.result}${attempt.reason ? ` (${attempt.reason})` : ""}`).join("; ")}.` : "",
    `Before you end, write ${outcomePath} as JSON: {"outcome": "done", "summary": "<what changed, or why nothing had to>"} when the remark is done, committed and checked, or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"} when it needs the user.`,
  ]
    .filter(Boolean)
    .join("\n\n");
};
