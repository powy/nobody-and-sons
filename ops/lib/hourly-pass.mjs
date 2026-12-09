// One hourly pass (spec docs/specs/HRLY-hourly-service.md, HRLY-S1, HRLY-S3): the I/O around the pure parts. Run by
// ops/hourly.mjs as factory; the integration tests run it on a scratch root.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, linkSync, lstatSync, statSync, mkdirSync, readFileSync, renameSync, rmdirSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LEFTOVER_GIT_FILES } from "./copy-filters.mjs";
import { diskFolders, disksRecord, fsUse, parsePoolInfo, poolInfoArgs } from "./disks-plan.mjs";
import { parseDomainAddress } from "./create-vm-plan.mjs";
import { MAX_USAGE_BYTES, parseUsage, planVmCopy, withEarlierBases } from "./hourly-copy.mjs";
import { lockHolder, unsafeWorkspaceFolders } from "./hourly-plan.mjs";
import { FACTORY_HOME, factoryPaths, partialDir, usesWorkspaces, VM_KEYS_DIR, workspacePaths } from "./layout.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { LOG_MODULES } from "./log-serve.mjs";
import { countsLine } from "./log-promote.ts";
import { earlierStaged, makeStagingFolder, promoteAll, promoteStaged, releaseIncomingLock, takeIncomingLock } from "./log-promote-io.ts";
import { runStamp } from "./plan.mjs";
import { historyDir, inodesStop, inodesTooFew, MIN_FREE_BYTES, nearestInodeFloor } from "./pull-logs-plan.mjs";
import { logKeySshArgs } from "./vm-log-key-plan.mjs";
import { printable, vmName } from "./vm-content.mjs";
import { bootId, startTimeOf } from "./proc.mjs";
import { parseBranchRefs, reviewQueue } from "./to-review.mjs";

/** A path there, a link included (lstat: never followed). */
const pathExists = (path) => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

const GIT_TIMEOUT_MS = 60 * 1000;
const GIT_MAX_BUFFER = 4 * 1024 * 1024;
/** HRLY-R4: branches read per project; the rest are counted. A pass stops reading once past its time limit. */
export const MAX_BRANCHES = 200;
export const PASS_TIME_LIMIT_MS = 10 * 60 * 1000;
const MAX_ERROR = 300;

// VM-D9: git's messages can quote what the VM pushed: printable, one line, short, before any terminal or file.
// Invisible format characters too (HRLY-R4): the journal shows what the queue would.
const firstLine = (error) =>
  printable(String(error.stderr || error.message).trim().split("\n")[0])
    .replace(/[\p{Cf}\u2028\u2029]/gu, "?")
    .slice(0, MAX_ERROR);

/** HRLY-D1: one branch, read without a working tree; its own error when it can't be (the project's others stay). */
const readBranch = (git, name) => {
  const ref = `refs/heads/${name}`;
  try {
    const [lastCommit, ...subject] = git("log", "-1", "--format=%ct%x00%s", ref).trim().split("\0");
    // No merge base (an orphan branch): what it adds compared with main's tree.
    // Only git's "no common ancestor" (exit 1) means an orphan; a timeout or any other failure is this branch's error.
    const range = git("merge-base", "refs/heads/main", ref, { noCommonAncestor: null }) === null ? `refs/heads/main..${ref}` : `refs/heads/main...${ref}`;
    return {
      name,
      ahead: Number(git("rev-list", "--count", `refs/heads/main..${ref}`).trim()),
      lastCommit: Number(lastCommit),
      subject: subject.join(" "),
      // -z: paths as they are, never quoted; --no-renames: a new report is added, even if git sees a rename.
      reports: git("diff", "-z", "--no-renames", "--name-only", "--diff-filter=A", range, "--", "docs/reports/").split("\0").filter((path) => path.endsWith(".md")),
    };
  } catch (error) {
    return { name, error: firstLine(error) };
  }
};

/** HRLY-D1, HRLY-R3: a mailbox's branches; null branches and the reason when the mailbox can't be read. */
const readMailbox = (config, project, deadline) => {
  const gitDir = workspacePaths(config, project.name).mailbox;
  const git = (...args) => {
    const options = typeof args.at(-1) === "object" ? args.pop() : {};
    try {
      return execFileSync("git", [`--git-dir=${gitDir}`, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, maxBuffer: GIT_MAX_BUFFER, stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      if ("noCommonAncestor" in options && error.status === 1) return options.noCommonAncestor;
      throw error;
    }
  };
  if (!existsSync(gitDir)) return { name: project.name, branches: null, error: `no mailbox at ${gitDir}` };
  let names;
  try {
    names = parseBranchRefs(git("for-each-ref", "--format=%(refname)", "refs/heads/"));
  } catch (error) {
    return { name: project.name, branches: null, error: firstLine(error) };
  }
  const branches = [];
  for (const name of names.slice(0, MAX_BRANCHES)) {
    if (Date.now() > deadline) break;
    branches.push(readBranch(git, name));
  }
  return { name: project.name, branches, notRead: names.length - branches.length };
};

const readIfThere = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
};

/**
 * HRLY-R2: takes the lock, or names the live pass holding it. The lock is written whole to a temporary file, then
 * linked to its name (fails if it exists): never seen half-written. A stale lock is removed and the link tried again.
 */
const takeLock = (path, now) => {
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, JSON.stringify({ bootId: bootId(), pid: process.pid, start: startTimeOf(process.pid), started: now.toISOString() }), { mode: 0o640 });
  try {
    for (const attempt of [1, 2]) {
      try {
        linkSync(temporary, path);
        return { ok: true };
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        const holder = lockHolder(readIfThere(path), { bootId: bootId(), startTimeOf });
        if (holder) return { ok: false, holder };
        if (attempt === 1) rmSync(path, { force: true });
      }
    }
    return { ok: false, holder: { pid: "?", started: "just now" } };
  } finally {
    rmSync(temporary, { force: true });
  }
};

const releaseLock = (path) => {
  try {
    if (JSON.parse(readFileSync(path, "utf8")).pid === process.pid) rmSync(path, { force: true });
  } catch {
    // Already gone: nothing to release.
  }
};

/** HRLY-R4: written whole: a temporary file next to it, renamed over it. */
const writeWhole = (path, text) => {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, text, { flag: "wx", mode: 0o640 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

/**
 * PRN-R8: a folder's filesystem (statfs: it needs no read right on the folder), or why it can't be read; a folder
 * already marked (a refused project) is left as it is.
 */
const folderUse = (folder) => {
  if (folder.error !== undefined) return folder;
  try {
    return { ...folder, use: fsUse(statfsSync(folder.path)) };
  } catch (error) {
    return { ...folder, error: firstLine(error) };
  }
};

/** PRN-R8: the pool's use, from libvirt read-only (its folder is hidden from the service, WS-R5), or why not. */
const poolUse = (name, poolInfo) => {
  try {
    const use = parsePoolInfo(poolInfo(name));
    return use ? { name, use } : { name, error: "libvirt gave no byte counts (pool inactive?): not recorded" };
  } catch (error) {
    return { name, error: firstLine(error) };
  }
};

/**
 * PRN-R8: the disks' use, written whole in the index as disks.json; a dry run says what it would write. It never changes
 * the pass's status: what can't be read or written is said, and the record's age shows it (PRN-R9).
 */
const recordDisks = (config, { factory, dryRun, say, now, poolInfo, refused }) => {
  const record = disksRecord({ at: now, folders: diskFolders(config, factory, refused).map(folderUse), pool: config.libvirtPool ? poolUse(config.libvirtPool, poolInfo) : null });
  const target = join(factory.index, "disks.json");
  const text = `${JSON.stringify(record, null, 2)}\n`;
  if (dryRun) {
    say(`hourly (dry run): would write ${target}:\n${printable(text)}`);
    return;
  }
  try {
    writeWhole(target, text);
  } catch (error) {
    say(`hourly: ${target} not written: ${firstLine(error)}`);
  }
};

const VIRSH_TIMEOUT_MS = 30 * 1000;
/** HRLY-R6: the copies end within the service's 15 minutes: none starts after this, measured from the pass's start. */
export const COPY_TIME_LIMIT_MS = 13 * 60 * 1000;
/** rsync: some files vanished while being sent (a live log rotated): the rest was copied. */
const RSYNC_VANISHED = 24;
/** What rsync may print before it is stopped (a sender can make it print a lot). */
const RSYNC_MAX_BUFFER = 4 * 1024 * 1024;

// rsync's cause is its last line ("rsync error: … (code N)"), after per-file messages naming what the VM sent.
const lastLine = (text) => String(text ?? "").trim().split("\n").filter(Boolean).at(-1) ?? "";
const rsyncError = (result) =>
  result.error ? firstLine(result.error) : firstLine({ message: lastLine(result.stderr) || `rsync exited with ${result.status ?? result.signal}` });

const virsh = (...args) =>
  execFileSync("virsh", ["--readonly", "--connect", LIBVIRT_URI, ...args], { encoding: "utf8", timeout: VIRSH_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

/** PRN-R8: libvirt's read-only answer about the pool, in bytes, timed like the pass's other virsh calls. */
const readPoolInfo = (pool) => execFileSync("virsh", poolInfoArgs(LIBVIRT_URI, pool), { encoding: "utf8", timeout: VIRSH_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

// HRLY-D9: running, off, no such domain (no VM yet), or why libvirt can't tell.
const observeDomain = (name) => {
  try {
    return virsh("domstate", name).trim() === "running" ? "running" : "off";
  } catch (error) {
    return /failed to get domain|domain not found/i.test(String(error.stderr)) ? "absent" : { error: firstLine(error) };
  }
};

// The VM's address, or why libvirt can't give it (never mistaken for "no address yet").
const observeAddress = (name) => {
  try {
    return { address: parseDomainAddress(virsh("domifaddr", name, "--source", "lease")), addressError: null };
  } catch (error) {
    return { address: null, addressError: firstLine(error) };
  }
};

const freeOf = (path) => {
  try {
    const stats = statfsSync(path);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
};

// The nearest folder that exists, from `path` up (the archive may not exist yet).
const existingFolder = (path) => (existsSync(path) || dirname(path) === path ? path : existingFolder(dirname(path)));

/**
 * HRLY-D9: the least free space of the archive's filesystem and the root's (the mailboxes): the archive may be a
 * filesystem of its own (HRLY-Q7). Null when neither can be read.
 */
const freeBytes = (root, archive) => {
  const known = [freeOf(existingFolder(archive)), freeOf(root)].filter((free) => free !== null);
  return known.length ? Math.min(...known) : null;
};

const inodesOf = (path) => {
  try {
    const stats = statfsSync(path);
    return { path, free: stats.ffree, total: stats.files };
  } catch {
    return null;
  }
};

/**
 * HRLY-D9: the free inodes of the archive's filesystem or the root's, whichever is nearer its floor (`minFreeInodes`:
 * tests only). Null when neither is read or counts inodes (btrfs reports 0 in total).
 */
const freeInodes = (root, archive, minFreeInodes) => nearestInodeFloor([inodesOf(existingFolder(archive)), inodesOf(root)], minFreeInodes);

/** HRLY-D9: how long rsync has to stop after SIGTERM before it is killed. */
const KILL_AFTER_MS = 10 * 1000;

/** HRLY-R6: what planVmCopy needs about one project, read from libvirt, factory's key folder and the archive. */
const observeCopy = ({ root, config, project, keysDir, stamp, minFreeInodes }) => {
  const { logs: archive, state } = workspacePaths(config, project);
  const keys = { key: join(keysDir, project, "id_ed25519"), knownHostsFile: join(keysDir, project, "known_hosts") };
  const domain = observeDomain(vmName(project));
  return {
    archive,
    keys,
    facts: {
      domain,
      ...(domain === "running" ? observeAddress(vmName(project)) : { address: null, addressError: null }),
      keyExists: existsSync(keys.key),
      knownHostsExists: existsSync(keys.knownHostsFile),
      freeBytes: freeBytes(root, archive),
      freeInodes: freeInodes(root, archive, minFreeInodes),
      historyExists: existsSync(historyDir(archive, stamp)),
      existingDirs: LOG_MODULES(project).map(({ to }) => `${archive}/${to}`).filter((dir) => existsSync(dir)),
      // VM-Q8: any of git's command files left by an older copy; a link counts too (lstat, never followed).
      gitConfigCopied: LEFTOVER_GIT_FILES.some((name) => pathExists(join(state, ".git", name))),
    },
  };
};

// rsync's --info=skip1 lines (files over the size limit), from what the VM sent: printable, one line each.
const skippedLines = (stdout) =>
  String(stdout ?? "")
    .split("\n")
    .filter((line) => /^skipping /.test(line))
    .map((line) => printable(line).slice(0, MAX_ERROR));

/** HRLY-D9: how often free space is read while rsync runs. */
const FREE_CHECK_MS = 2000;

/**
 * HRLY-D9: one rsync, watched: free space read when it starts and every `checkMs` while it runs, and rsync stopped
 * below `minFreeBytes` or the inode floor (a VM can send a lot, file after file, or many empty files) or at the time
 * limit. Never throws.
 */
const runRsync = (args, { root, archive, timeoutMs, minFreeBytes, minFreeInodes, checkMs }) =>
  new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let stopped = null;
    let settled = false;
    let kill = null;
    const child = spawn("rsync", args, { stdio: ["ignore", "pipe", "pipe"] });
    const keep = (text, chunk) => (text.length < RSYNC_MAX_BUFFER ? text + chunk : text);
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout = keep(stdout, chunk)));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr = keep(stderr, chunk)));
    const stop = (why) => {
      if (stopped) return;
      stopped = why;
      child.kill("SIGTERM");
      // A process tree that ignores it never holds the pass past its time.
      kill = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
    };
    const watch = () => {
      const free = freeBytes(root, archive);
      if (free !== null && free < minFreeBytes) return stop(`only ${Math.floor(free / 1024 ** 2)} MiB free for ${archive}`);
      const inodes = freeInodes(root, archive, minFreeInodes);
      if (inodesTooFew(inodes, minFreeInodes)) stop(inodesStop(inodes, archive, minFreeInodes).replace(/: at least .*$/, ""));
    };
    const timer = setInterval(watch, checkMs);
    const limit = setTimeout(() => stop("the pass's time is up"), timeoutMs);
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      clearTimeout(limit);
      clearTimeout(kill);
      resolve({ ...result, stdout, stderr, stopped });
    };
    child.on("error", (error) => settle({ error }));
    child.on("close", (status, signal) => settle({ status, signal }));
    watch();
  });

/** HRLY-D11: ccusage in the VM can take a while on long histories; its answer is bounded. */
const USAGE_TIMEOUT_MS = 60 * 1000;

/**
 * HRLY-R7, HRLY-D11: the VM's usage report, asked with factory's key, written whole as usage.json (a temporary file
 * renamed); null when written, else why not (the last good one stays).
 */
const recordUsage = async ({ archive, keys, address, deadline, usageTimeoutMs }) => {
  const left = Math.min(usageTimeoutMs, deadline - Date.now());
  if (left <= 0) return "usage: the pass's time is up";
  const answer = await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    let kill = null;
    const child = spawn("ssh", [...logKeySshArgs(keys), `agent@${address}`, "usage"], { stdio: ["ignore", "pipe", "pipe"] });
    // Stopped (time, size): settled at once; killed if it hasn't ended KILL_AFTER_MS later.
    const stop = (error) => {
      // The pipes closed: a writer that never ends gets SIGPIPE, and nothing more is read.
      child.stdout.destroy();
      child.stderr.destroy();
      child.kill("SIGTERM");
      kill = setTimeout(() => child.kill("SIGKILL"), KILL_AFTER_MS);
      kill.unref();
      settle({ error });
    };
    const settle = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      resolve({ ...result, stdout, stderr });
    };
    const limit = setTimeout(() => stop(new Error("no answer in time")), left);
    child.stdout.setEncoding("utf8").on("data", (chunk) => {
      if (settled) return;
      stdout += chunk;
      // HRLY-D11: reading stops past the limit.
      if (Buffer.byteLength(stdout) > MAX_USAGE_BYTES) stop(new Error(`the usage report is over ${MAX_USAGE_BYTES} bytes`));
    });
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      if (stderr.length < RSYNC_MAX_BUFFER) stderr += chunk;
    });
    child.on("error", (error) => settle({ error }));
    child.on("close", (status, signal) => {
      clearTimeout(kill);
      settle({ status: status ?? signal });
    });
  });
  if (answer.error) return `usage: ${firstLine(answer.error)}`;
  if (answer.status !== 0) return `usage: ${firstLine({ message: lastLine(answer.stderr) || `exited with ${answer.status}` })}`;
  const parsed = parseUsage(answer.stdout);
  if (!parsed.ok) return `usage: ${parsed.error}`;
  try {
    writeWhole(join(archive, "usage.json"), parsed.text);
  } catch (error) {
    return `usage: ${firstLine(error)}`;
  }
  return null;
};

/** HRLY-R6: copies one project's VM; null when done (or nothing to do), else why not (every module is tried). */
const copyProject = async ({ root, config, project, keysDir, stamp, now, dryRun, say, deadline, minFreeBytes, minFreeInodes, checkMs, usageTimeoutMs }) => {
  if (Date.now() >= deadline) return "not copied: the pass's time is up";
  const observed = observeCopy({ root, config, project, keysDir, stamp, minFreeInodes });
  const plan = planVmCopy({ project, stamp, minFreeBytes, minFreeInodes, ...observed });
  if (plan.note) say(`hourly: ${plan.note}`);
  if (plan.error) return plan.error;
  if (!plan.copies.length) return null;
  if (dryRun) {
    say(`hourly (dry run): would copy ${plan.copies.map(({ module }) => module).join(", ")} from ${vmName(project)} (${observed.facts.address}) into ${observed.archive}`);
    return null;
  }
  // This pass's history folder, made here and not by rsync: if it exists already, another copy runs this second.
  const history = historyDir(observed.archive, stamp);
  try {
    for (const dir of plan.dirs) mkdirSync(dir, { recursive: true, mode: 0o750 });
    mkdirSync(join(history, ".."), { recursive: true, mode: 0o750 });
  } catch (error) {
    return firstLine(error);
  }
  try {
    mkdirSync(history, { mode: 0o750 });
  } catch (error) {
    return error.code === "EEXIST" ? `${history} already exists: another copy ran this second` : firstLine(error);
  }
  const errors = [];
  try {
    await stageAndPromote({ archive: observed.archive, history, copies: plan.copies, project, stamp, now, root, say, errors, deadline, minFreeBytes, minFreeInodes, checkMs });
  } finally {
    // No file changed this pass: the empty folder made above goes (it never held a log).
    try {
      rmdirSync(history);
    } catch {
      // Not empty: it keeps the previous copies.
    }
  }
  // HRLY-R7: the usage report, whatever the copies did (it doesn't depend on them).
  // HRLY-D11: a usage report not recorded is said, on its own line; the logs' copy is what the pass reports.
  const usage = await recordUsage({ archive: observed.archive, keys: observed.keys, address: observed.facts.address, deadline, usageTimeoutMs });
  if (usage !== null) say(`hourly: ${project}: ${usage.replace(/^usage: /, "usage not recorded: ")}`);
  if (errors.length) return errors.join("; ");
  say(`hourly: ${project}: copied from ${vmName(project)}`);
  return null;
};

/**
 * LOGS-R4, R5, R8, R10: the project's copy through its staging folder, under the archive's lock: what earlier passes
 * left staged promoted first, then each module copied into this pass's staging folder and promoted, its counts said.
 * Every problem is pushed to `errors` (the project then counts as an error, HRLY-R3); nothing staged is ever removed
 * unpromoted (LOGS-D3).
 */
const stageAndPromote = async ({ archive, history, copies, project, stamp, now, root, say, errors, deadline, minFreeBytes, minFreeInodes, checkMs }) => {
  const sayIn = (line) => say(`hourly: ${project}: ${line}`);
  // LOGS-R8: one writer per archive, never waited for. Only factory's passes write there (pull-vm-logs is retired,
  // LOGS-D6) and HRLY-R2's lock keeps them apart: a lock found held is an error, never a pass that copied nothing.
  const lock = takeIncomingLock(archive, "the hourly pass", now);
  if (!lock.ok) {
    errors.push(
      "holder" in lock
        ? `${archive}/incoming.lock is held (pid ${lock.holder.pid}, since ${lock.holder.started}): nothing staged or promoted`
        : `${lock.stuck} was left by a run that died while replacing a stale lock of ${archive}: remove it by hand once no pass runs`,
    );
    return;
  }
  try {
    const leftovers = promoteAll(archive, history, sayIn, deadline);
    if (Object.values(leftovers).some((value) => (Array.isArray(value) ? value.length : value))) sayIn(`earlier staging folders: ${countsLine(leftovers)}`);
    if (leftovers.leftStaged.length) errors.push(`${leftovers.leftStaged.length} entries of earlier staging folders left staged`);
    const staging = makeStagingFolder(archive, stamp);
    mkdirSync(partialDir(archive), { recursive: true, mode: 0o750 });
    const modules = new Map(LOG_MODULES(project).map(({ module, to }) => [module, to]));
    try {
      for (const { module, args } of copies) {
        const left = deadline - Date.now();
        if (left <= 0) {
          errors.push(`${module} and after: the pass's time is up`);
          break;
        }
        const to = modules.get(module);
        // Each module is tried, whatever the one before did (review: a folder not made skips only its module).
        try {
          mkdirSync(join(staging, to), { recursive: true, mode: 0o750 });
        } catch (error) {
          errors.push(`${module}: ${firstLine(error)}`);
          continue;
        }
        const bases = withEarlierBases(args, archive, to, earlierStaged(archive, stamp, to));
        const result = await runRsync(bases, { root, archive, timeoutMs: left, minFreeBytes, minFreeInodes, checkMs });
        for (const line of skippedLines(result.stdout)) sayIn(`${module}: ${line}`);
        // LOGS-R5: what the copy staged is promoted whatever it ended with: rsync writes each file in the partial folder
        // and renames it into staging only once whole and flushed (--temp-dir, --fsync).
        const counts = promoteStaged(archive, history, stamp, to, sayIn, deadline);
        sayIn(`${to}: ${countsLine(counts)}`);
        if (counts.leftStaged.length) errors.push(`${to}: ${counts.leftStaged.length} left staged`);
        // Stopped for space or time: the modules after it would meet the same.
        if (result.stopped) {
          errors.push(`${module} stopped, and the modules after it not copied: ${result.stopped}`);
          break;
        }
        // Each module is tried, whatever the one before did: a file the VM made unreadable never stops the others.
        if (result.status === RSYNC_VANISHED) sayIn(`${module}: some files vanished while copied (copied next pass)`);
        else if (result.status !== 0) errors.push(`${module}: ${rsyncError(result)}`);
      }
    } finally {
      // LOGS-R5: a staging folder is removed only when empty; what stays waits for the next pass. The partial folder
      // too: a file left there by a killed receiver is kept (never promoted, never deleted).
      for (const folder of [staging, partialDir(archive)]) {
        try {
          rmdirSync(folder);
        } catch (error) {
          // Not empty: kept. A receiver killed mid-file leaves its part in the partial folder: said, never promoted.
          if (folder !== staging && error.code === "ENOTEMPTY") sayIn(`${folder} holds parts of files a stopped copy left: kept, never promoted`);
        }
      }
    }
  } catch (error) {
    errors.push(firstLine(error));
  } finally {
    releaseIncomingLock(archive);
  }
};

/** HRLY-D9: the folder whose filesystem holds the mailboxes: paths.root, or (WS-R3) the project's mailbox. */
const spaceRoot = (config, project) => (usesWorkspaces(config) ? workspacePaths(config, project).mailbox : config.root);

/**
 * HRLY-R6: every project's copy, each within its share of the time left, starting with a different project each hour
 * (a slow VM never keeps the same others waiting). The projects not copied, with why.
 */
const copyAll = async ({ config, keysDir, stamp, dryRun, say, now, deadline, minFreeBytes, minFreeInodes, checkMs, usageTimeoutMs }) => {
  const names = config.projects.map((project) => project.name);
  const first = names.length ? now.getUTCHours() % names.length : 0;
  const order = [...names.slice(first), ...names.slice(0, first)];
  const notCopied = [];
  for (const [index, name] of order.entries()) {
    const share = Math.max(60 * 1000, Math.floor((deadline - Date.now()) / (order.length - index)));
    // Anything unexpected is this project's error: the others are still copied (HRLY-D9).
    try {
      const error = await copyProject({ root: spaceRoot(config, name), config, project: name, keysDir, stamp, now, dryRun, say, deadline: Math.min(deadline, Date.now() + share), minFreeBytes, minFreeInodes, checkMs, usageTimeoutMs });
      if (error !== null) notCopied.push({ name, error });
    } catch (error) {
      notCopied.push({ name, error: firstLine(error) });
    }
  }
  return notCopied.sort((a, b) => a.name.localeCompare(b.name));
};

/** A folder as the safety check needs it (WS-R5): never follows a link. */
const observeFolder = (path) => {
  try {
    const stat = lstatSync(path);
    return { path, exists: true, link: stat.isSymbolicLink(), dir: stat.isDirectory(), uid: stat.uid, dev: stat.dev, ino: stat.ino };
  } catch (error) {
    if (error.code === "ENOENT") return { path, exists: false };
    throw error;
  }
};

/** A protected folder's identity, or none when it is missing (a scratch host). */
const identity = (name) => {
  try {
    const stat = statSync(name);
    return [{ name, dev: stat.dev, ino: stat.ino }];
  } catch {
    return [];
  }
};

/**
 * WS-R5 (S3b review): the projects whose workspace folders can't be trusted, each with its reason; none without the
 * setting. Inside the unit's sandbox this sees what systemd bound in.
 */
const refusedProjects = (config, { factory, keysDir }) => {
  if (!usesWorkspaces(config)) return new Map();
  const guards = [FACTORY_HOME, `${FACTORY_HOME}/.ssh`, factory.state, keysDir].filter(Boolean).flatMap(identity);
  const folders = config.projects.map(({ name }) => {
    const { exchange, logs, mailbox } = workspacePaths(config, name);
    return { name, exchange: observeFolder(exchange), logs: observeFolder(logs), mailbox: observeFolder(mailbox) };
  });
  const othersOf = (name) =>
    folders.filter((other) => other.name !== name).flatMap((other) => [other.logs, other.mailbox].filter((folder) => folder.exists).map((folder) => ({ name: `${other.name}'s ${folder.path.split("/").at(-1)}`, dev: folder.dev, ino: folder.ino })));
  const refused = new Map();
  for (const folder of folders) {
    const reason = unsafeWorkspaceFolders(folder, { uid: process.getuid(), guards, others: othersOf(folder.name) });
    if (reason !== null) refused.set(folder.name, reason);
  }
  return refused;
};

/**
 * HRLY-R1–R4, HRLY-R6: one pass over every declared project: the review queue, then the copy from each running VM.
 * Resolves to the exit status: 0, or 1 when a project was skipped or not copied.
 * @param {{root: string, projects: Array<{name: string}>}} config
 * @param {{dryRun: boolean, say: (line: string) => void, now: Date, keysDir?: string, minFreeBytes?: number, minFreeInodes?: number, freeCheckMs?: number, poolInfo?: (pool: string) => string}} options
 *   keysDir: factory's log keys; minFreeBytes, minFreeInodes, freeCheckMs: the free-space and inode floors and how often
 *   they are read; poolInfo: libvirt's answer about the pool (tests only)
 */
export const runPass = async (config, { dryRun, say, now, factory = factoryPaths(config), keysDir = VM_KEYS_DIR, minFreeBytes = MIN_FREE_BYTES, minFreeInodes, freeCheckMs = FREE_CHECK_MS, usageTimeoutMs = USAGE_TIMEOUT_MS, poolInfo = readPoolInfo }) => {
  const lockPath = factory.hourlyLock;
  const lock = dryRun ? { ok: true } : takeLock(lockPath, now);
  if (!lock.ok) {
    // HRLY-R2, LOGS-D6: 75 (EX_TEMPFAIL), never 0: a pass asked for on demand that copied nothing must not read as a copy.
    say(`hourly: another pass is running (pid ${lock.holder.pid}, since ${lock.holder.started}): nothing done, run again once it ends.`);
    return 75;
  }
  try {
    const start = Date.now();
    const deadline = start + PASS_TIME_LIMIT_MS;
    const refused = refusedProjects(config, { factory, keysDir });
    const trusted = { ...config, projects: config.projects.filter((project) => !refused.has(project.name)) };
    const projects = [...trusted.projects.map((project) => readMailbox(config, project, deadline)), ...[...refused].map(([name, error]) => ({ name, branches: null, error }))];
    for (const project of projects.filter((each) => each.branches === null)) say(`hourly: ${project.name} skipped: ${project.error}`);
    for (const project of projects.filter((each) => each.notRead)) say(`hourly: ${project.name}: ${project.notRead} branches not read (limit or time)`);
    const queue = reviewQueue(projects, now);
    const target = factory.toReview;
    // The queue's text is already printable (markdownCell): safe for a terminal.
    if (dryRun) say(`hourly (dry run): would write ${target}:\n\n${queue}`);
    else writeWhole(target, queue);
    const stamp = runStamp(now);
    const notCopied = await copyAll({ config: trusted, keysDir, stamp, dryRun, say, now, deadline: start + COPY_TIME_LIMIT_MS, minFreeBytes, minFreeInodes, checkMs: freeCheckMs, usageTimeoutMs });
    for (const { name, error } of notCopied) say(`hourly: ${name} not copied: ${error}`);
    // After the copies: the record can never stop them (PRN-D14).
    recordDisks(config, { factory, dryRun, say, now, poolInfo, refused: new Map([...refused].map(([name, error]) => [name, firstLine({ message: String(error) })])) });
    return projects.some((project) => project.branches === null) || notCopied.length ? 1 : 0;
  } finally {
    if (!dryRun) releaseLock(lockPath);
  }
};
