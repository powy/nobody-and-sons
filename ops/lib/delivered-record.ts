// How the host sees a branch in the director's state: its task file (tasks/<id>.json), and over it, once delivered, its
// record (delivered/<id>.json), which holds its life after delivery (spec docs/specs/ROL-builder-and-corrector.md,
// ROL-R4, ROL-D30). Every reader of the task files goes through here. Pure. Both files come from the VM: untrusted.
import { isOid } from "./pr-plan.mjs";
import { isObject } from "./review-plan.ts";

/** A file of the director's state as the VM wrote it: its fields are read by the parsers of review-plan and report-times. */
type Fields = Record<string, unknown>;

// The contract `delivered/<task id>.json` of the ROL spec, less the id, which is its task's.
const RECORD_FIELDS = new Set([
  "branch",
  "tip",
  "base",
  "stack",
  "deliveredAt",
  "workTip",
  "followedAt",
  "notFollowing",
  "upkeep",
  "upkeeps",
  "impact",
  "impacts",
  "corrections",
  "merged",
  "pushedAt",
  "reviewTime",
  "recordError",
]);

/** A JSON object's fields, or null when the text isn't one. */
export const fieldsOf = (source: string): Fields | null => {
  try {
    const value: unknown = JSON.parse(source);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
};

/** The record of the task `id`, or why the text isn't one: it must name that task, its branch and the pushed tip. */
export const parseDeliveredRecord = (source: string, id: string): { record: Fields; error?: undefined } | { record?: undefined; error: string } => {
  const record = fieldsOf(source);
  if (record === null) return { error: "delivered record unreadable: not JSON, or not an object" };
  if (record.id !== id) return { error: "not read: its id is not its file's name" };
  if (typeof record.branch !== "string" || record.branch === "") return { error: "delivered record unreadable: no branch" };
  if (!isOid(record.tip)) return { error: "delivered record unreadable: tip is not a full commit id" };
  return { record };
};

/** ROL-R5: the question of a record's last correction when it ended blocked, which nothing has answered yet; or null. */
const blockedQuestion = ({ corrections }: Fields): string | null => {
  const last: unknown = Array.isArray(corrections) ? corrections.at(-1) : undefined;
  return isObject(last) && last.result === "blocked" && typeof last.question === "string" && last.question.trim() !== "" ? last.question : null;
};

/** REV-R8: whether the question a view shows is in its record (the file that holds it whole), not in the task file. */
export const isRecordQuestion = (question: string, record: Fields | undefined): boolean => record !== undefined && blockedQuestion(record) === question;

/**
 * ROL-R4: a delivered task as its record leaves it. A field the record owns and doesn't have is gone, whatever the task
 * file says: the loop clears a field by removing it, and the task file no longer changes after the delivery.
 * A blocked correction leaves its task done (ROL-R5): the view says blocked, with the correction's question, so that it
 * waits for the user as it did when the correction was an attempt of the task.
 */
export const taskView = (task: Fields, record: Fields): Fields => {
  const question = task.state === "done" ? blockedQuestion(record) : null;
  return {
    ...Object.fromEntries(Object.entries(task).filter(([name]) => !RECORD_FIELDS.has(name))),
    ...Object.fromEntries(Object.entries(record).filter(([name]) => RECORD_FIELDS.has(name))),
    ...(question === null ? {} : { state: "blocked", question }),
  };
};

/**
 * A task file's text as its parsers are to read it: the view's with a record, the same text without one, or when it
 * isn't a task's (the parser then says what is wrong). Throws a RangeError on a file nested too deep to be written again,
 * which JSON.parse reads all the same.
 */
export const viewSource = (source: string, record: Fields | null): string => {
  const task = record === null ? null : fieldsOf(source);
  return record === null || task === null ? source : JSON.stringify(taskView(task, record));
};
