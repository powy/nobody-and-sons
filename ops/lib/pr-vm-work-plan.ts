// The work a VM still has on the branches nbs pr sends (spec docs/specs/SND-send-without-typing.md, SND-R9, SND-Q9): its
// lines, and whether it will move the branch's tip. Pure: state-copy-io.ts reads the state copy.
import { copyAgeText } from "./pr-checks-plan.ts";
import { shownValue } from "./pr-problems-plan.ts";
import type { TaskState } from "./review-plan.ts";

/** One piece of work, on one line. moves: it will move the branch's tip, so the branch isn't ready. */
export type VmWork = { text: string; moves: boolean };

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
  const hasEnded = (name: string): boolean => ended.some((other) => other === name || other.startsWith(`${name}.`));
  const pending = received.flatMap((name) => {
    const id = taskOfCorrection(name);
    return id === null || hasEnded(name) ? [] : [{ id, name }];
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

/** SND-R9: the work on each branch that has some. A retired task has none: its corrections run on a new task (FLW-Q6). */
export const vmWorkOf = (tasks: TaskState[], corrections: CorrectionFiles): Map<string, VmWork[]> => {
  const pending = pendingCorrections(corrections);
  const found = tasks.filter(({ retired }) => !retired).flatMap((task) => taskWork(task, pending.get(task.id) ?? []).map((work) => ({ branch: task.branch, work })));
  return new Map([...Map.groupBy(found, ({ branch }) => branch)].map(([branch, all]) => [branch, all.map(({ work }) => work)]));
};

/** SND-R9: the approval's lines naming the work on each of `names`, with the state copy's age; none without work. */
export const vmWorkLines = (names: string[], { vmWork, copyAge }: { vmWork: Map<string, VmWork[]>; copyAge: number | null }): string[] => {
  const lines = names.flatMap((name) => (vmWork.get(name) ?? []).map(({ text }) => `    ${shownValue(name)}: ${text}`));
  return lines.length ? [`  sent with this in its VM (${copyAgeText(copyAge)}):`, ...lines] : [];
};
