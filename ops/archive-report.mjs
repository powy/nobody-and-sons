#!/usr/bin/env node
// Reports what a project's archive keeps in history/ and how much of it is a byte prefix of a later copy of the same
// file (spec docs/specs/LOGS-log-retrieval.md, LOGS-R11). Read only: writes nothing, never follows a link. Its numbers
// inform LOGS-Q2. Runs as you (group factory reads the archive).
//
// Usage: node ops/archive-report.mjs <project> [--host <name>] [--dest <folder>]
// Exit: 0 report printed; 1 the archive (or a folder or file in it) or the config unreadable, no report;
// 2 wrong command line; 3 missing project (not declared in the host file, or no archive folder).
import { closeSync, constants, lstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { hostname } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { copyPath, formatReport, laterCopies, reportArchive, splitArchivePath } from "./lib/archive-report.mjs";
import { PROJECT_NAME, formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { projectPaths } from "./lib/layout.mjs";
import { pullSources } from "./lib/pull-logs-plan.mjs";

const USAGE = "Usage: node ops/archive-report.mjs <project> [--host <name>] [--dest <folder>]";
const LARGEST_FILES = 10;
// Bytes read at a time from each file of a comparison: a large transcript is never held in memory whole.
const CHUNK_BYTES = 64 * 1024;
const EXIT = { done: 0, unreadable: 1, usage: 2, missingProject: 3 };

// Any read that fails, with the path it failed on: the report stops (no partial numbers).
const unreadable = (path, cause) => Object.assign(new Error(`${path}: ${cause.code ?? cause.message}`), { code: "ARCHIVE_UNREADABLE", path });
const reading = (path, read) => {
  try {
    return read();
  } catch (error) {
    throw unreadable(path, error);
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
    if (!PROJECT_NAME.test(positionals[0])) return { ok: false, error: `${positionals[0]}: not a project name (lowercase letters, digits and dashes)` };
    return { ok: true, help: false, project: positionals[0], dest: values.dest ? resolve(values.dest) : null, host: values.host };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/**
 * Every regular file under a folder, by lstat, never through a link (readdirSync's recursive option would follow
 * links to folders). Paths relative to the folder, "/" separators.
 * @returns {{files: Array<{relativePath: string, size: number}>, skipped: number}} skipped: entries neither files
 *   nor folders (links, devices...), not counted
 */
const walk = (folder, prefix = "") =>
  reading(folder, () => readdirSync(folder))
    .sort()
    .map((name) => {
      const path = `${folder}/${name}`;
      const relativePath = prefix ? `${prefix}/${name}` : name;
      const stats = reading(path, () => lstatSync(path));
      if (stats.isDirectory()) return walk(path, relativePath);
      if (stats.isFile()) return { files: [{ relativePath, size: stats.size }], skipped: 0 };
      return { files: [], skipped: 1 };
    })
    .reduce((all, part) => ({ files: [...all.files, ...part.files], skipped: all.skipped + part.skipped }), { files: [], skipped: 0 });

// The archive's copies: history/<stamp>/... and the current tree (everything else). history/ itself, or an entry in
// it, that is not a folder counts as skipped.
const observeArchive = (archive, modules) => {
  const top = reading(archive, () => readdirSync(archive)).sort();
  const historyStats = top.includes("history") ? reading(`${archive}/history`, () => lstatSync(`${archive}/history`)) : null;
  const historyIsFolder = Boolean(historyStats?.isDirectory());
  const stamps = historyIsFolder ? reading(`${archive}/history`, () => readdirSync(`${archive}/history`)).sort() : [];
  const inHistory = stamps.map((stamp) => {
    const folder = `${archive}/history/${stamp}`;
    if (!reading(folder, () => lstatSync(folder)).isDirectory()) return { copies: [], skipped: 1 };
    const { files, skipped } = walk(folder);
    return { copies: files.map(({ relativePath, size }) => ({ stamp, ...splitArchivePath(relativePath, modules), size })), skipped };
  });
  const inCurrent = top
    .filter((name) => name !== "history")
    .map((name) => {
      const path = `${archive}/${name}`;
      const stats = reading(path, () => lstatSync(path));
      if (stats.isFile()) return { files: [{ relativePath: name, size: stats.size }], skipped: 0 };
      if (!stats.isDirectory()) return { files: [], skipped: 1 };
      const { files, skipped } = walk(path, name);
      return { files, skipped };
    });
  return {
    history: inHistory.flatMap(({ copies }) => copies),
    current: inCurrent.flatMap(({ files }) => files.map(({ relativePath, size }) => ({ ...splitArchivePath(relativePath, modules), size }))),
    skipped:
      (historyStats && !historyIsFolder ? 1 : 0) +
      inHistory.reduce((sum, { skipped }) => sum + skipped, 0) +
      inCurrent.reduce((sum, { skipped }) => sum + skipped, 0),
  };
};

// Read only, never through a link at the last step (the folders above were walked by lstat).
const openToRead = (path) => reading(path, () => openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW));

/** Whether the first `length` bytes of two files are equal, read chunk by chunk, stopping at the first difference. */
const startsTheSame = (copyFile, laterFile, length) => {
  const copyFd = openToRead(copyFile);
  try {
    const laterFd = openToRead(laterFile);
    try {
      const copyChunk = Buffer.alloc(CHUNK_BYTES);
      const laterChunk = Buffer.alloc(CHUNK_BYTES);
      for (let offset = 0; offset < length; offset += CHUNK_BYTES) {
        const wanted = Math.min(CHUNK_BYTES, length - offset);
        const copyRead = reading(copyFile, () => readSync(copyFd, copyChunk, 0, wanted, offset));
        const laterRead = reading(laterFile, () => readSync(laterFd, laterChunk, 0, wanted, offset));
        // A file that shrank since the walk can't be compared to the end: not a prefix.
        if (copyRead !== wanted || laterRead !== wanted) return false;
        if (!copyChunk.subarray(0, wanted).equals(laterChunk.subarray(0, wanted))) return false;
      }
      return true;
    } finally {
      closeSync(laterFd);
    }
  } finally {
    closeSync(copyFd);
  }
};

// The shell's part of the prefix check: candidates nearest first, the first that starts with the copy ends it.
const withPrefixChecks = (archive, history, current) =>
  laterCopies({ history, current }).map(({ copy, candidates }) => ({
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
  return { archive: projectPaths(loaded.config.root, commandLine.project).archive };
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
  // The folder given or configured may be a link (the user's choice); nothing inside it is followed.
  const kind = (() => {
    try {
      return statSync(archive).isDirectory() ? "folder" : "other";
    } catch (error) {
      return error.code === "ENOENT" || error.code === "ENOTDIR" ? "missing" : `unreadable: ${error.code ?? error.message}`;
    }
  })();
  if (kind === "missing" || kind === "other") {
    console.error(`no archive for ${commandLine.project}: ${archive} ${kind === "missing" ? "does not exist" : "is not a folder"}`);
    return EXIT.missingProject;
  }
  if (kind !== "folder") {
    console.error(`${archive}: ${kind}`);
    return EXIT.unreadable;
  }
  try {
    const modules = pullSources(commandLine.project).map(({ to }) => to);
    const observed = observeArchive(archive, modules);
    const history = withPrefixChecks(archive, observed.history, observed.current);
    const report = reportArchive({ history, current: observed.current, skipped: observed.skipped, top: LARGEST_FILES });
    console.log(formatReport({ project: commandLine.project, archive, report }));
    return EXIT.done;
  } catch (error) {
    if (error.code !== "ARCHIVE_UNREADABLE") throw error;
    console.error(`cannot read the archive, no report: ${error.message}`);
    return EXIT.unreadable;
  }
};

process.exitCode = main();
