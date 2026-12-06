// One hourly pass (spec docs/specs/HRLY-hourly-service.md, HRLY-S1, HRLY-S3): the I/O around the pure parts. Run by
// ops/hourly.mjs as factory; the integration tests run it on a scratch root.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statfsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseDomainAddress } from "./create-vm-plan.mjs";
import { planVmCopy } from "./hourly-copy.mjs";
import { LOCK_FILE, lockHolder } from "./hourly-plan.mjs";
import { projectPaths, VM_KEYS_DIR } from "./layout.mjs";
import { LIBVIRT_URI } from "./libvirt.mjs";
import { LOG_MODULES } from "./log-serve.mjs";
import { runStamp } from "./plan.mjs";
import { historyDir } from "./pull-logs-plan.mjs";
import { vmName } from "./vm-content.mjs";
import { bootId, startTimeOf } from "./proc.mjs";
import { printable } from "./vm-content.mjs";
import { parseBranchRefs, reviewQueue } from "./to-review.mjs";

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
const readMailbox = (root, project, deadline) => {
  const gitDir = projectPaths(root, project.name).bareRepo;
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

const VIRSH_TIMEOUT_MS = 30 * 1000;
/** HRLY-R6: the copies end within the service's 15 minutes: none starts after this, measured from the pass's start. */
export const COPY_TIME_LIMIT_MS = 13 * 60 * 1000;
/** rsync: some files vanished while being sent (a live log rotated): the rest was copied. */
const RSYNC_VANISHED = 24;

const virsh = (...args) =>
  execFileSync("virsh", ["--readonly", "--connect", LIBVIRT_URI, ...args], { encoding: "utf8", timeout: VIRSH_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });

// HRLY-D9: running, off, no such domain (no VM yet), or why libvirt can't tell.
const observeDomain = (name) => {
  try {
    return virsh("domstate", name).trim() === "running" ? "running" : "off";
  } catch (error) {
    return /failed to get domain|domain not found/i.test(String(error.stderr)) ? "absent" : { error: firstLine(error) };
  }
};

const observeAddress = (name) => {
  try {
    return parseDomainAddress(virsh("domifaddr", name, "--source", "lease"));
  } catch {
    return null;
  }
};

const freeBytes = (path) => {
  try {
    const stats = statfsSync(path);
    return stats.bavail * stats.bsize;
  } catch {
    return null;
  }
};

/** HRLY-R6: what planVmCopy needs about one project, read from libvirt, factory's key folder and the archive. */
const observeCopy = ({ root, project, keysDir, stamp }) => {
  const archive = projectPaths(root, project).archive;
  const keys = { key: join(keysDir, project, "id_ed25519"), knownHostsFile: join(keysDir, project, "known_hosts") };
  const domain = observeDomain(vmName(project));
  return {
    archive,
    keys,
    facts: {
      domain,
      address: domain === "running" ? observeAddress(vmName(project)) : null,
      keyExists: existsSync(keys.key),
      knownHostsExists: existsSync(keys.knownHostsFile),
      freeBytes: freeBytes(root),
      historyExists: existsSync(historyDir(archive, stamp)),
      existingDirs: LOG_MODULES(project).map(({ to }) => `${archive}/${to}`).filter((dir) => existsSync(dir)),
    },
  };
};

/** HRLY-R6: copies one project's VM; null when done (or nothing to do), else why not. */
const copyProject = ({ root, project, keysDir, stamp, dryRun, say, deadline }) => {
  const observed = observeCopy({ root, project, keysDir, stamp });
  const plan = planVmCopy({ project, stamp, ...observed });
  if (plan.note) say(`hourly: ${plan.note}`);
  if (plan.error) return plan.error;
  if (!plan.copies.length) return null;
  if (dryRun) {
    say(`hourly (dry run): would copy ${plan.copies.map(({ module }) => module).join(", ")} from ${vmName(project)} (${observed.facts.address}) into ${observed.archive}`);
    return null;
  }
  for (const dir of plan.dirs) mkdirSync(dir, { recursive: true, mode: 0o750 });
  for (const { module, args } of plan.copies) {
    const left = deadline - Date.now();
    if (left <= 0) return `not copied from ${module} on: the pass's time is up`;
    const result = spawnSync("rsync", args, { encoding: "utf8", timeout: left, stdio: ["ignore", "pipe", "pipe"] });
    if (result.status === RSYNC_VANISHED) say(`hourly: ${project}: ${module}: some files vanished while copied (copied next pass)`);
    else if (result.status !== 0) return `${module}: ${firstLine({ stderr: result.stderr, message: result.error?.message ?? `rsync exited with ${result.status ?? result.signal}` })}`;
  }
  say(`hourly: ${project}: copied from ${vmName(project)}`);
  return null;
};

/**
 * HRLY-R1–R4, HRLY-R6: one pass over every declared project: the review queue, then the copy from each running VM.
 * Resolves to the exit status: 0, or 1 when a project was skipped or not copied.
 * @param {{root: string, projects: Array<{name: string}>}} config
 * @param {{dryRun: boolean, say: (line: string) => void, now: Date, keysDir?: string}} options keysDir: factory's
 *   log keys (tests only)
 */
export const runPass = async (config, { dryRun, say, now, keysDir = VM_KEYS_DIR }) => {
  const lockPath = join(config.root, LOCK_FILE);
  const lock = dryRun ? { ok: true } : takeLock(lockPath, now);
  if (!lock.ok) {
    say(`hourly: another pass is running (pid ${lock.holder.pid}, since ${lock.holder.started}): nothing to do.`);
    return 0;
  }
  try {
    const start = Date.now();
    const deadline = start + PASS_TIME_LIMIT_MS;
    const projects = config.projects.map((project) => readMailbox(config.root, project, deadline));
    for (const project of projects.filter((each) => each.branches === null)) say(`hourly: ${project.name} skipped: ${project.error}`);
    for (const project of projects.filter((each) => each.notRead)) say(`hourly: ${project.name}: ${project.notRead} branches not read (limit or time)`);
    const queue = reviewQueue(projects, now);
    const target = join(config.root, "index", "to-review.md");
    // The queue's text is already printable (markdownCell): safe for a terminal.
    if (dryRun) say(`hourly (dry run): would write ${target}:\n\n${queue}`);
    else writeWhole(target, queue);
    const stamp = runStamp(now);
    const notCopied = config.projects
      .map((project) => ({ name: project.name, error: copyProject({ root: config.root, project: project.name, keysDir, stamp, dryRun, say, deadline: start + COPY_TIME_LIMIT_MS }) }))
      .filter(({ error }) => error !== null);
    for (const { name, error } of notCopied) say(`hourly: ${name} not copied: ${error}`);
    return projects.some((project) => project.branches === null) || notCopied.length ? 1 : 0;
  } finally {
    if (!dryRun) releaseLock(lockPath);
  }
};
