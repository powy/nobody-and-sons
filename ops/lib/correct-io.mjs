// FLW-S5: nbs correct's edges (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R7, FLW-D19, FLW-D20): the
// remark read (a file, standard input, or an editor), the VM's state from libvirt, the one SSH script that writes it.
import { spawnSync } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CORRECTION_MAX, NAME_TAKEN, NO_TASK, correctionFileName, correctionTextProblem, correctionWritten, writeCorrectionScript } from "./correct-plan.mjs";
import { observeDomain, runInVm, vmAccess } from "./nbs-vm.mjs";
import { vmName } from "./vm-content.mjs";

// Standard input as a descriptor, never as process.stdin: that stream makes a pipe non-blocking, and a read of a
// writer not yet ready would fail with EAGAIN (review FLW-F1). The caller asks isatty(0) for the same reason.
const STDIN = 0;

// At most CORRECTION_MAX + 1 bytes: enough to say a remark is too big without reading all of it.
const readCapped = (fd) => {
  const buffer = Buffer.alloc(CORRECTION_MAX + 1);
  let length = 0;
  for (;;) {
    const read = readSync(fd, buffer, length, buffer.length - length, null);
    if (read === 0 || length + read === buffer.length) return buffer.subarray(0, length + read);
    length += read;
  }
};

const readPath = (path) => {
  const fd = openSync(path, "r");
  try {
    return readCapped(fd);
  } finally {
    closeSync(fd);
  }
};

/**
 * FLW-R7: the remark from an editor ($VISUAL, then $EDITOR, then vi) on an empty file of a private temporary folder.
 * The editor's line runs through sh, as git runs it ("code --wait" works). Returns {bytes, file} (the folder is the
 * caller's to remove: kept when the write fails, so the text typed is never lost), or {error} (the folder removed).
 */
const readFromEditor = (environment) => {
  const editor = environment.VISUAL || environment.EDITOR || "vi";
  let folder;
  try {
    folder = mkdtempSync(join(tmpdir(), "nbs-correct-"));
  } catch (error) {
    return { error: `no temporary file for the editor: ${error.message}` };
  }
  const file = join(folder, "remark.md");
  const failed = (error) => {
    rmSync(folder, { recursive: true, force: true });
    return { error };
  };
  try {
    writeFileSync(file, "", { mode: 0o600 });
  } catch (error) {
    return failed(`no temporary file for the editor: ${error.message}`);
  }
  const run = spawnSync("sh", ["-c", `${editor} "$1"`, "sh", file], { stdio: "inherit" });
  if (run.error) return failed(`the editor (${editor}) could not run: ${run.error.message}`);
  if (run.status !== 0) return failed(`the editor (${editor}) exited with a failure (${run.status ?? run.signal})`);
  try {
    return { bytes: readPath(file), file };
  } catch (error) {
    return failed(`the remark could not be read: ${error.message}`);
  }
};

/**
 * FLW-R7: the remark's bytes, or {error}: --file (`-`: standard input), else standard input when it isn't a terminal,
 * else an editor (then with `file`, the temporary file that holds it).
 */
export const readRemark = (file, { stdinIsTerminal, environment }) => {
  try {
    if (file === "-" || (file === null && !stdinIsTerminal)) return { bytes: readCapped(STDIN) };
    if (file !== null) return { bytes: readPath(file) };
  } catch (error) {
    return { error: `the remark could not be read: ${error.message}` };
  }
  return readFromEditor(environment);
};

/**
 * FLW-R7: nbs correct. Options: dryRun; clock (the host's time, a Date: the file's stamp); stdinIsTerminal;
 * environment (for the editor); say and complain (one line each). Returns the exit status: 0 written, 1 refused or
 * failed (said).
 */
export const runCorrect = (config, project, taskId, file, { dryRun, clock, stdinIsTerminal, environment, say, complain }) => {
  const name = vmName(project.name);
  const refuse = (why) => {
    complain(`nbs correct: ${why}: nothing written`);
    return 1;
  };
  if (dryRun) {
    // The spec's dry run: nothing read from an editor or standard input, nothing written, the VM not contacted.
    const fileName = correctionFileName(clock(), taskId);
    if (file === null || file === "-") {
      say(`(dry run) would read the remark from standard input or an editor, then write corrections/${fileName} for ${taskId} in ${name}`);
      return 0;
    }
    const read = readRemark(file, { stdinIsTerminal, environment });
    const problem = read.error ?? correctionTextProblem(read.bytes);
    if (problem) return refuse(problem);
    say(`(dry run) would write corrections/${fileName} for ${taskId} in ${name} (${read.bytes.length} bytes)`);
    return 0;
  }
  // The VM first, and how to reach it: a remark typed in an editor is not asked for when it can't be taken.
  const domain = observeDomain(name);
  if (domain.domainError) return refuse(`${name}'s state can't be read (${domain.domainError})`);
  if (domain.domainState !== "running") return refuse(`${name} is not running: start it first (nbs start ${project.name})`);
  const access = vmAccess(config, project);
  if (access.error) return refuse(`cannot reach ${name}: ${access.error}`);
  const read = readRemark(file, { stdinIsTerminal, environment });
  const problem = read.error ?? correctionTextProblem(read.bytes);
  // An editor's temporary folder: removed once written, or when it holds nothing worth keeping (empty).
  const dropTyped = () => read.file && rmSync(join(read.file, ".."), { recursive: true, force: true });
  // A failure after the remark was typed: the text kept, and where (review FLW-F12, the editor's text never lost).
  const fail = (why) => {
    complain(`nbs correct: ${why}${read.file ? `; your text is kept in ${read.file} (fix it and run again with --file ${read.file})` : ""}`);
    return 1;
  };
  if (problem) {
    if (!read.file || read.bytes.toString("utf8").trim() === "") {
      dropTyped();
      return refuse(problem);
    }
    return fail(`${problem}: nothing written`);
  }
  // The name from the time the remark is ready (an editor may have been open for long).
  const written = correctionFileName(clock(), taskId);
  const result = runInVm(access, writeCorrectionScript(project.name, { id: taskId, name: written, bytes: read.bytes }));
  if (result.ok) {
    dropTyped();
    say(correctionWritten(written, taskId, result.stdout));
    return 0;
  }
  if (result.status === NO_TASK) return fail(`${project.name}'s director has no task ${taskId}: nothing written`);
  if (result.status === NAME_TAKEN) return fail(`corrections/${written} is already there (run it again a second later): nothing written`);
  // Review FLW-F: the connection may have dropped after the write: never a second copy without a look first.
  return fail(`the write in ${name} failed (${result.error}); corrections/${written} may be there all the same: check before running again`);
};
