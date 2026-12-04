// One hourly pass (spec docs/specs/HRLY-hourly-service.md, HRLY-S1): the I/O around the pure parts. Run by
// ops/hourly.mjs as factory; the integration test runs it on a scratch root.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LOCK_FILE, lockHolder } from "./hourly-plan.mjs";
import { projectPaths } from "./layout.mjs";
import { bootId, startTimeOf } from "./proc.mjs";
import { parseBranchRefs, reviewQueue } from "./to-review.mjs";

const GIT_TIMEOUT_MS = 60 * 1000;
const firstLine = (error) => String(error.stderr || error.message).trim().split("\n")[0];

/** HRLY-D1: a mailbox's branches, read without a working tree; null branches and the reason when it can't be read. */
const readMailbox = (root, project) => {
  const gitDir = projectPaths(root, project.name).bareRepo;
  const git = (...args) => execFileSync("git", [`--git-dir=${gitDir}`, ...args], { encoding: "utf8", timeout: GIT_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
  try {
    if (!existsSync(gitDir)) return { name: project.name, branches: null, error: `no mailbox at ${gitDir}` };
    const branches = parseBranchRefs(git("for-each-ref", "--format=%(refname)", "refs/heads/")).map((name) => {
      const ref = `refs/heads/${name}`;
      const [lastCommit, ...subject] = git("log", "-1", "--format=%ct%x00%s", ref).trim().split("\0");
      return {
        name,
        ahead: Number(git("rev-list", "--count", `refs/heads/main..${ref}`).trim()),
        lastCommit: Number(lastCommit),
        subject: subject.join(" "),
        // -z: paths as they are, never quoted (a non-ASCII name would be).
        reports: git("diff", "-z", "--name-only", "--diff-filter=A", `refs/heads/main...${ref}`, "--", "docs/reports/").split("\0").filter((path) => path.endsWith(".md")),
      };
    });
    return { name: project.name, branches };
  } catch (error) {
    return { name: project.name, branches: null, error: firstLine(error) };
  }
};

/** HRLY-R2: takes the lock (created only if absent; a stale one replaced once), or names the live pass holding it. */
const takeLock = (path, now) => {
  const lock = JSON.stringify({ bootId: bootId(), pid: process.pid, start: startTimeOf(process.pid), started: now.toISOString() });
  for (const attempt of [1, 2]) {
    try {
      writeFileSync(path, lock, { flag: "wx", mode: 0o640 });
      return { ok: true };
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      const holder = lockHolder(existsSync(path) ? readFileSync(path, "utf8") : null, { bootId: bootId(), startTimeOf });
      if (holder) return { ok: false, holder };
      if (attempt === 1) rmSync(path, { force: true });
    }
  }
  return { ok: false, holder: { pid: "?", started: "just now" } };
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
 * HRLY-R1–R4: one pass over every declared project. Resolves to the exit status: 0, or 1 when a project was skipped.
 * @param {{root: string, projects: Array<{name: string}>}} config
 * @param {{dryRun: boolean, say: (line: string) => void, now: Date}} options
 */
export const runPass = async (config, { dryRun, say, now }) => {
  const lockPath = join(config.root, LOCK_FILE);
  const lock = dryRun ? { ok: true } : takeLock(lockPath, now);
  if (!lock.ok) {
    say(`hourly: another pass is running (pid ${lock.holder.pid}, since ${lock.holder.started}): nothing to do.`);
    return 0;
  }
  try {
    const projects = config.projects.map((project) => readMailbox(config.root, project));
    for (const project of projects.filter((each) => each.branches === null)) say(`hourly: ${project.name} skipped: ${project.error}`);
    const queue = reviewQueue(projects, now);
    const target = join(config.root, "index", "to-review.md");
    if (dryRun) say(`hourly (dry run): would write ${target}:\n\n${queue}`);
    else writeWhole(target, queue);
    return projects.some((project) => project.branches === null) ? 1 : 0;
  } finally {
    if (!dryRun) releaseLock(lockPath);
  }
};
