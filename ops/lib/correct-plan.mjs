// FLW-S5: nbs correct, a review remark (or a blocked task's answer) written into the director's folder in the VM
// (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R7, R13, FLW-D19, FLW-D20, contract "nbs correct and the
// review report (S5)"). Pure: the text's checks, the file's name, the script run in the VM, what is said.
import { parseDeliveredRecord, taskView } from "./delivered-record.ts";
import { directorFolder } from "./director-goals.mjs";
import { printable } from "./pr-plan.mjs";

/** FLW-D20: the largest remark written, in bytes (the text goes inside the SSH script). */
export const CORRECTION_MAX = 64 * 1024;

// As the roadmap's ids (skills/director/lib/roadmap.mjs): the director reads the id from the file's name.
const TASK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const TASK_ID_MAX = 63;

/** FLW-R7: a task id as the roadmap's: lowercase letters and digits, single dashes, at most 63. */
export const isTaskId = (text) => typeof text === "string" && text.length <= TASK_ID_MAX && TASK_ID.test(text);

const CORRECTION_NAME = /^[0-9]{8}T[0-9]{6}Z-[a-z0-9-]+\.md$/;

/** FLW-D19: the correction's file name, from the host's clock: `<YYYYMMDDTHHMMSSZ>-<id>.md` (UTC). */
export const correctionFileName = (now, id) => `${now.toISOString().slice(0, 19).replace(/[-:]/g, "")}Z-${id}.md`;

/** FLW-R7: why the remark (a Buffer) can't be written: empty, too big, not UTF-8; null when it can. */
export const correctionTextProblem = (bytes) => {
  // The remark is read up to one byte past the limit (correct-io's readCapped): its whole size isn't known.
  if (bytes.length > CORRECTION_MAX) return `the remark is over 64 KiB (at most ${CORRECTION_MAX} bytes)`;
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "the remark is not UTF-8 text";
  }
  return text.trim() === "" ? "the remark is empty" : null;
};

// ROL-R4: the line the write script prints between the task's file and its delivered record. No line of a JSON text is it.
const RECORD_MARK = "nbs: delivered record";

/** Exit statuses of the write script, besides 0 (written) and others (a failure, its stderr said). */
export const NO_TASK = 3;
export const NAME_TAKEN = 4;

/**
 * FLW-R7, FLW-D20: the shell script run as agent in the VM: exits NO_TASK without the task's state file, writes the
 * text whole in a dot file of corrections/ (umask 077) and links it to its name (never over one there: NAME_TAKEN),
 * then prints the task's state file, and its delivered record when it has one (ROL-R4). `folder` (the director's
 * folder) is for tests only.
 */
export const writeCorrectionScript = (project, { id, name, bytes }, folder = directorFolder(project)) => {
  // Both go into the script unquoted: checked here too, whoever the caller.
  if (!isTaskId(id) || !CORRECTION_NAME.test(name) || !name.endsWith(`Z-${id}.md`)) throw new Error(`not a task id or a correction's name: ${JSON.stringify(id)}, ${JSON.stringify(name)}`);
  const task = `${folder}/tasks/${id}.json`;
  const record = `${folder}/delivered/${id}.json`;
  const corrections = `${folder}/corrections`;
  const target = `${corrections}/${name}`;
  // `-e` follows a link, `-L` sees one whose target is gone: either way the name is taken.
  const taken = `{ [ -e ${target} ] || [ -L ${target} ]; }`;
  return [
    // Run in the VM's login shell (bash -lic): whatever the dotfiles set (set -e, aliases, functions) is undone, as
    // project-remove-plan's script does.
    // +C: a dotfile's noclobber would refuse the write into the temporary file mktemp made.
    "set +e +C",
    "unalias -a 2>/dev/null",
    "unset -f cat ln mkdir mktemp printf base64 rm exit umask true test [ 2>/dev/null",
    `[ -f ${task} ] || exit ${NO_TASK}`,
    `umask 077`,
    `mkdir -p ${corrections} || exit 1`,
    `if ${taken}; then exit ${NAME_TAKEN}; fi`,
    `t=$(mktemp ${corrections}/.correction.XXXXXX) || exit 1`,
    `printf %s ${bytes.toString("base64")} | base64 -d > "$t" || { rm -f "$t"; exit 1; }`,
    // ln never replaces a file: written whole under its name, or not at all (FLW-D19).
    `ln -T "$t" ${target}; s=$?; rm -f "$t"`,
    `if [ $s -ne 0 ]; then if ${taken}; then exit ${NAME_TAKEN}; fi; exit $s; fi`,
    // Written: the read that follows never makes it a failure (its state is then unknown, said so).
    `cat ${task} || true`,
    `if [ -f ${record} ]; then printf '\\n%s\\n' '${RECORD_MARK}'; cat ${record} || true; fi`,
  ].join("\n");
};

// Text from the VM as one printable line: line breaks and controls written as escapes, never acted on.
const vmLine = (text) => printable(JSON.stringify(String(text)).slice(1, -1));

const parsed = (text) => {
  try {
    const value = JSON.parse(text);
    return value !== null && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
};

// A login shell may print a line or two before the script (a dotfile, a distribution's hint): the state file, as the
// loop writes it (JSON on several lines, the first "{"), is then read from its first line.
const taskOf = (taskText) => {
  const whole = parsed(taskText);
  if (whole !== null) return whole;
  const lines = taskText.split("\n");
  const first = lines.findIndex((line) => line.startsWith("{"));
  return first > 0 ? parsed(lines.slice(first).join("\n")) : null;
};

// ROL-R4: the task with its delivered record over it, from what the script printed; null when either can't be read: a
// merged task would look unmerged.
const stateOf = (printed, id) => {
  const [taskText, recordText] = printed.split(`\n${RECORD_MARK}\n`);
  const task = taskOf(taskText);
  if (task === null || recordText === undefined) return task;
  const { record } = parseDeliveredRecord(recordText, id);
  return record === undefined ? null : taskView(task, record);
};

/**
 * FLW-R7: what is said once written, from the name and the task's state as the script printed it (unreadable: the state
 * is then unknown).
 */
export const correctionWritten = (name, id, printed) => {
  const written = `correction written: corrections/${name} for ${id}`;
  const task = stateOf(printed, id);
  if (task === null || typeof task.state !== "string") return `${written} (state unknown): the director reads it at its next step`;
  // FLW-R12, Q6: a merged task's correction runs on a new task, from main (skills/director/lib/corrections.mjs).
  if (typeof task.merged === "string") return `${written}: ${id} is merged: the correction is new work on a new branch`;
  const state = vmLine(task.state);
  if (task.state === "blocked" && typeof task.question === "string" && task.question.trim() !== "") return `${written} (${state}): it answers: ${vmLine(task.question)}`;
  return `${written} (${state}): the director runs it at its next step`;
};
