// The work a VM still has on the branches nbs pr sends (spec docs/specs/SND-send-without-typing.md, SND-R9, SND-Q9): its
// lines, and whether it will move the branch's tip. Pure: state-copy-io.ts reads the state copy.
import { copyAgeText } from "./pr-checks-plan.ts";
import { shownValue } from "./pr-problems-plan.ts";
import type { TaskState } from "./review-plan.ts";

/**
 * One piece of work, on one line. moves: it will move the branch's tip, so the branch isn't ready. count: on the line
 * that stands for the pieces not said, how many they are.
 */
export type VmWork = { text: string; moves: boolean; count?: number };

/** The work on each branch that has some. tasksUnread: some task files weren't read, so work may be missing. */
export type VmWorkFacts = { vmWork: Map<string, VmWork[]>; tasksUnread?: boolean };

// SND-D15: the VM decides how many tasks name a branch and how many branches there are: neither may push the approved
// list away from the question.
const PIECES_MAX = 5;
const LINES_MAX = 20;

/** The names of the state copy's corrections: `received` in corrections/, `ended` in its done/ and refused/. */
export type CorrectionFiles = { received: string[]; ended: string[] };

// FLW-D19: `<YYYYMMDDTHHMMSSZ>-<task id>.md`, as the loop reads it (skills/director/lib/corrections.mjs).
const CORRECTION_NAME = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-([a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;
const ID_MAX = 63;

/** The task id a correction's name holds; null when the loop would refuse the name. */
const taskOfCorrection = (name: string): string | null => {
  const [, year, month, day, hour, minute, second, id] = CORRECTION_NAME.exec(name) ?? [];
  if (id === undefined || id.length > ID_MAX) return null;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}.000Z`;
  const time = new Date(iso);
  return !Number.isNaN(time.getTime()) && time.toISOString() === iso ? id : null;
};

/**
 * FLW-D19: the corrections still to run, by the id of the task they name. The loop moves an ended one, but the hourly
 * copy never deletes, so its first file stays: its name in `ended`, a second stamp after it or not, is what tells.
 */
export const pendingCorrections = ({ received, ended }: CorrectionFiles): Map<string, string[]> => {
  // A correction's name has one dot: what follows a second one is the stamp. A set: the VM decides how many there are.
  const endedNames = new Set(ended.map((name) => name.split(".").slice(0, 2).join(".")));
  const pending = received.flatMap((name) => {
    const id = taskOfCorrection(name);
    return id === null || endedNames.has(name) ? [] : [{ id, name }];
  });
  return new Map([...Map.groupBy(pending, ({ id }) => id)].map(([id, found]) => [id, found.map(({ name }) => name)]));
};

const moving = (what: string): VmWork => ({ text: `its tip will move: ${what}`, moves: true });

const stateWork = ({ state, question, runningCorrection }: TaskState): VmWork[] => {
  if (state === "running") return [moving(runningCorrection === undefined ? "an attempt is running" : "a correction is running")];
  if (state === "blocked") return [{ text: `its tip will move once its task's question is answered: ${shownValue(question || "no question given")}`, moves: true }];
  return [];
};

/** What a task's file and its pending corrections say, one line per kind. */
const taskWork = (task: TaskState, corrections: string[]): VmWork[] => {
  const waiting = corrections.filter((name) => name !== task.runningCorrection).length;
  const { upkeep, impact, notFollowing } = task;
  return [
    ...stateWork(task),
    ...(waiting ? [moving(waiting === 1 ? "a correction is waiting" : `${waiting} corrections are waiting`)] : []),
    ...(upkeep ? [moving(`an upkeep is ${upkeep}`)] : []),
    ...(impact ? [moving(`an impact is ${impact}`)] : []),
    // SND-Q9: nothing is due on it, so it stays ready.
    ...(notFollowing ? [{ text: `it can't follow ${shownValue(notFollowing.base || "its base")}: ${shownValue(notFollowing.reason || "no reason given")}`, moves: false }] : []),
  ];
};

/** SND-D15: a branch's first pieces of work, those that move its tip first, then one that counts the others. */
const cappedWork = (work: VmWork[]): VmWork[] => {
  const ordered = [...work.filter(({ moves }) => moves), ...work.filter(({ moves }) => !moves)];
  const rest = ordered.slice(PIECES_MAX);
  return [...ordered.slice(0, PIECES_MAX), ...(rest.length ? [{ text: `and ${rest.length} more`, moves: rest.some(({ moves }) => moves), count: rest.length }] : [])];
};

/** SND-R9: the work on each branch that has some. A retired task has none: its corrections run on a new task (FLW-Q6). */
export const vmWorkOf = (tasks: TaskState[], corrections: CorrectionFiles): Map<string, VmWork[]> => {
  const pending = pendingCorrections(corrections);
  const found = tasks.filter(({ retired }) => !retired).flatMap((task) => taskWork(task, pending.get(task.id) ?? []).map((work) => ({ branch: task.branch, work })));
  return new Map([...Map.groupBy(found, ({ branch }) => branch)].map(([branch, all]) => [branch, cappedWork(all.map(({ work }) => work))]));
};

/** SND-R9: the line of a list or an approval when some task files weren't read; no name of theirs, which are the VM's. */
export const unreadTasksLines = (tasksUnread = false): string[] =>
  tasksUnread ? ["  some task files of the state copy can't be read: work in the VM may be missing here (nbs review prepare says which)"] : [];

/** SND-D15: a branch's work on one line: its first piece, and how many more there are. */
const shortLine = (name: string, [first, ...rest]: VmWork[]): string[] => {
  if (first === undefined) return [];
  const more = rest.reduce((sum, { count = 1 }) => sum + count, 0);
  return [`    ${shownValue(name)}: ${first.text}${more ? ` (and ${more} more)` : ""}`];
};

/**
 * SND-R9: the approval's lines naming the work on each of `names`, with the state copy's age, one line per branch when
 * there would be too many (SND-D15); then whether some task files weren't read. None without either.
 */
export const vmWorkLines = (names: string[], { vmWork, copyAge, tasksUnread }: VmWorkFacts & { copyAge: number | null }): string[] => {
  const whole = names.flatMap((name) => (vmWork.get(name) ?? []).map(({ text }) => `    ${shownValue(name)}: ${text}`));
  const lines = whole.length > LINES_MAX ? names.flatMap((name) => shortLine(name, vmWork.get(name) ?? [])) : whole;
  return [...(lines.length ? [`  sent with this in its VM (${copyAgeText(copyAge)}):`, ...lines] : []), ...unreadTasksLines(tasksUnread)];
};
