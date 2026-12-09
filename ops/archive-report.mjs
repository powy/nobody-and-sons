#!/usr/bin/env node
// Reports what a project's archive keeps in history/ and how much of it is a byte prefix of a later copy of the same
// file (spec docs/specs/LOGS-log-retrieval.md, LOGS-R11). Read only: writes nothing, never follows a link. Its numbers
// inform LOGS-Q2. Runs as you (group factory reads the archive).
//
// Usage: node ops/archive-report.mjs <project> [--host <name>] [--dest <folder>]
// The archive is the project's logs folder, as layout.mjs names it from the host's config (--host, default this machine's name). --dest
// replaces it with any folder of the same layout (a copy of an archive): the config is then not read, and --host unused.
// "Redundant" is a byte prefix of the copy's nearest later history copy at least as long, or of the current copy: at
// most two comparisons per copy, so a file rewritten on every pass costs linear time. A copy that is a prefix of a
// farther copy only is counted rewritten: the redundant number can only undercount.
// Exit: 0 report printed; 1 the archive (or a folder or file in it) or the config unreadable, no report;
// 2 wrong command line; 3 missing project (not declared in the host file, or no archive folder).
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { copyPath, formatReport, isStamp, prefixChecks, printableLine, reportArchive, splitArchivePath } from "./lib/archive-report.mjs";
import { PROJECT_NAME, formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { workspacePaths } from "./lib/layout.mjs";
import { pullSources } from "./lib/pull-logs-plan.mjs";

const USAGE = "Usage: node ops/archive-report.mjs <project> [--host <name>] [--dest <folder>]";
const LARGEST_FILES = 10;
// Bytes read at a time from each file of a comparison: a large transcript is never held in memory whole. The two
// buffers are made once per run.
const CHUNK_BYTES = 64 * 1024;
const COPY_CHUNK = Buffer.alloc(CHUNK_BYTES);
const LATER_CHUNK = Buffer.alloc(CHUNK_BYTES);
const EXIT = { done: 0, unreadable: 1, usage: 2, missingProject: 3 };
// Read only, never through a link at the last step (the folders above were walked by lstat), and without waiting on
// a FIFO or device that took a file's place since the walk.
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

// Any read that fails, with the path it failed on: the report stops (no partial numbers). The path holds names the
// VM chose: printable (VM-D16).
const unreadable = (path, reason) =>
  Object.assign(new Error(printableLine(`${path}: ${reason}`)), { code: "ARCHIVE_UNREADABLE", reason });
const reading = (path, read) => {
  try {
    return read();
  } catch (error) {
    throw unreadable(path, error.code ?? error.message);
  }
};

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { dest: { type: "string" }, host: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    if (values.help) return { ok: true, help: true };
    if (positionals.length !== 1) return { ok: false, error: "one project name expected" };
    if (!PROJECT_NAME.test(positionals[0])) return { ok: false, error: `${printableLine(positionals[0])}: not a project name (lowercase letters, digits and dashes)` };
    return { ok: true, help: false, project: positionals[0], dest: values.dest ? resolve(values.dest) : null, host: values.host };
  } catch (error) {
    return { ok: false, error: printableLine(error.message) };
  }
};

/**
 * Every regular file under a folder, by lstat, never through a link (readdirSync's recursive option would follow
 * links to folders). An explicit stack, not recursion: a VM can make folders as deep as it likes.
 * @returns {{files: Array<{relativePath: string, size: number}>, skipped: number}} paths relative to the folder with
 *   "/" separators; skipped: entries neither files nor folders (links, devices...), not counted
 */
const walk = (folder, prefix) => {
  const files = [];
  let skipped = 0;
  const pending = [{ path: folder, relativePath: prefix }];
  while (pending.length) {
    const current = pending.pop();
    for (const name of reading(current.path, () => readdirSync(current.path)).sort().reverse()) {
      const path = `${current.path}/${name}`;
      const relativePath = current.relativePath ? `${current.relativePath}/${name}` : name;
      const stats = reading(path, () => lstatSync(path));
      if (stats.isDirectory()) pending.push({ path, relativePath });
      else if (stats.isFile()) files.push({ relativePath, size: stats.size });
      else skipped += 1;
    }
  }
  return { files, skipped };
};

// The archive's copies: history/<stamp>/... and the current tree (everything else). A history/ that is not a folder
// counts as skipped (neither file nor folder, or a file in its place); an entry of history/ that is not a folder
// named by a stamp is counted apart, as notStamped.
const observeArchive = (archive, modules) => {
  const top = reading(archive, () => readdirSync(archive)).sort();
  const historyFolder = `${archive}/history`;
  const historyIsFolder = top.includes("history") && reading(historyFolder, () => lstatSync(historyFolder)).isDirectory();
  const entries = historyIsFolder ? reading(historyFolder, () => readdirSync(historyFolder)).sort() : [];
  const stamps = entries.filter((name) => isStamp(name) && reading(`${historyFolder}/${name}`, () => lstatSync(`${historyFolder}/${name}`)).isDirectory());
  const inHistory = stamps.map((stamp) => {
    const { files, skipped } = walk(`${historyFolder}/${stamp}`, "");
    return { copies: files.map(({ relativePath, size }) => ({ stamp, ...splitArchivePath(relativePath, modules), size })), skipped };
  });
  const inCurrent = top
    // LOGS-S3 (review): incoming/ and its lock hold what a pass has not promoted yet, and change while it runs: not
    // the current tree, never walked.
    .filter((entry) => entry !== "history" && entry !== "incoming" && !entry.startsWith("incoming."))
    .map((name) => {
      const path = `${archive}/${name}`;
      const stats = reading(path, () => lstatSync(path));
      if (stats.isDirectory()) return walk(path, name);
      return stats.isFile() ? { files: [{ relativePath: name, size: stats.size }], skipped: 0 } : { files: [], skipped: 1 };
    });
  return {
    history: inHistory.flatMap(({ copies }) => copies),
    current: inCurrent.flatMap(({ files }) => files.map(({ relativePath, size }) => ({ ...splitArchivePath(relativePath, modules), size }))),
    skipped:
      (top.includes("history") && !historyIsFolder ? 1 : 0) +
      inHistory.reduce((sum, { skipped }) => sum + skipped, 0) +
      inCurrent.reduce((sum, { skipped }) => sum + skipped, 0),
    notStamped: entries.length - stamps.length,
  };
};

// Opens a file of the archive to read; a FIFO, device, folder or link in its place is unreadable.
const openToRead = (path) => {
  const fd = reading(path, () => openSync(path, OPEN_FLAGS));
  const isFile = (() => {
    try {
      return fstatSync(fd).isFile();
    } catch (error) {
      closeSync(fd);
      throw unreadable(path, error.code ?? error.message);
    }
  })();
  if (isFile) return fd;
  closeSync(fd);
  throw unreadable(path, "not a regular file");
};

/** Whether the first `length` bytes of two files are equal, read chunk by chunk, stopping at the first difference. */
const startsTheSame = (copyFile, laterFile, length) => {
  const copyFd = openToRead(copyFile);
  try {
    const laterFd = openToRead(laterFile);
    try {
      for (let offset = 0; offset < length; offset += CHUNK_BYTES) {
        const wanted = Math.min(CHUNK_BYTES, length - offset);
        const copyRead = reading(copyFile, () => readSync(copyFd, COPY_CHUNK, 0, wanted, offset));
        const laterRead = reading(laterFile, () => readSync(laterFd, LATER_CHUNK, 0, wanted, offset));
        // A file that shrank since the walk can't be compared to the end: not a prefix.
        if (copyRead !== wanted || laterRead !== wanted) return false;
        if (!COPY_CHUNK.subarray(0, wanted).equals(LATER_CHUNK.subarray(0, wanted))) return false;
      }
      return true;
    } finally {
      closeSync(laterFd);
    }
  } finally {
    closeSync(copyFd);
  }
};

// The shell's part of the prefix check: candidates come one at a time, nearest first, and the first that starts with
// the copy ends it (Iterator.prototype.some stops the generator there).
const withPrefixChecks = (archive, history, current) =>
  prefixChecks({ history, current }).map(({ copy, candidates }) => ({
    ...copy,
    isPrefixOfLater: candidates.some((candidate) => startsTheSame(copyPath(archive, copy), copyPath(archive, candidate), copy.size)),
  }));

// The archive folder of the project, or why there is none: {archive} | {exit, message}.
const findArchive = (commandLine) => {
  if (commandLine.dest) return { archive: commandLine.dest };
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) return { exit: EXIT.unreadable, message: `Configuration error:\n${formatConfigErrors(loaded.errors)}` };
  if (!loaded.config.projects.some(({ name }) => name === commandLine.project)) {
    return { exit: EXIT.missingProject, message: `unknown project ${commandLine.project}: not declared in the host file of ${hostName}` };
  }
  // WS-R2: the project's logs folder as the layout names it, workspace or old layout.
  return { archive: workspacePaths(loaded.config, commandLine.project).logs };
};

// The folder given or configured may be a link (the user's choice); nothing inside it is followed.
const archiveKind = (archive) => {
  try {
    return statSync(archive).isDirectory() ? "folder" : "other";
  } catch (error) {
    return error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : `unreadable: ${error.code ?? error.message}`;
  }
};

const main = () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? EXIT.done : EXIT.usage;
  }
  const found = findArchive(commandLine);
  if (!found.archive) {
    console.error(found.message);
    return found.exit;
  }
  const { archive } = found;
  const kind = archiveKind(archive);
  if (kind === "missing" || kind === "other") {
    console.error(printableLine(`no archive for ${commandLine.project}: ${archive} ${kind === "missing" ? "does not exist" : "is not a folder"}`));
    return EXIT.missingProject;
  }
  if (kind !== "folder") {
    console.error(printableLine(`${archive}: ${kind}`));
    return EXIT.unreadable;
  }
  try {
    const modules = pullSources(commandLine.project).map(({ to }) => to);
    const observed = observeArchive(archive, modules);
    const history = withPrefixChecks(archive, observed.history, observed.current);
    const report = reportArchive({ history, current: observed.current, skipped: observed.skipped, top: LARGEST_FILES });
    console.log(formatReport({ project: commandLine.project, archive, report, notStamped: observed.notStamped }));
    return EXIT.done;
  } catch (error) {
    if (error.code !== "ARCHIVE_UNREADABLE") throw error;
    console.error(`cannot read the archive, no report: ${error.message}`);
    // A file or folder gone between the walk and its read: the hourly pass moved it to history.
    if (error.reason === "ENOENT") console.error("the archive changed during the report (an hourly pass?): run it again");
    return EXIT.unreadable;
  }
};

process.exitCode = main();
