#!/usr/bin/env node
// director-loop [--dry-run] [--once] [project] (spec docs/specs/DIR-director.md, DIR-S2a): sequences the director's
// tasks, one headless claude session each, within the quota gate (director-gate). Each step: commit what changed in
// the director's folder from outside (DIR-R12); end the running attempt when its session is gone, past its time or a
// stop is requested (DIR-R11); with nothing running, take the next roadmap item (DIR-R4, R14, R15) and, on the gate's
// go, start its session. A done branch is pushed to the mailbox (DIR-Q6). Exit 0; 2 for usage, a bad roadmap or
// settings, or an unexpected error. --dry-run says the step it would take and changes nothing.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { lastRateLimitStatus } from "./lib/quota.mjs";
import { parseRoadmap } from "./lib/roadmap.mjs";
import { parseSettings } from "./lib/settings.mjs";
import { endAttempt, judgeAttempt, nextItem, startAttempt } from "./lib/tasks.mjs";

const USAGE = "usage: director-loop [--dry-run] [--once] [project]";
const GATE = join(dirname(fileURLToPath(import.meta.url)), "director-gate.mjs");
const STEP_PAUSE_MS = 60_000;
const STOP_GRACE_MS = 60_000;
const SKILL = "~/.claude/skills/director/SKILL.md";

class UsageError extends Error {}

const parseArguments = (args) => {
  try {
    const options = { "dry-run": { type: "boolean", default: false }, once: { type: "boolean", default: false } };
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options });
    if (positionals.length > 1) throw new UsageError(USAGE);
    return { dryRun: values["dry-run"], once: values.once, project: positionals[0] };
  } catch (error) {
    throw new UsageError(error instanceof UsageError ? error.message : `${error.message}\n${USAGE}`);
  }
};

/** The project named, or the only folder of ~/director (like director-gate). */
const chooseProject = (named, home) => {
  if (named !== undefined) {
    if (!/^[A-Za-z0-9_-]+$/.test(named)) throw new UsageError(`not a project name: ${named} (letters, digits, - and _ only)`);
    return named;
  }
  const folder = join(home, "director");
  const projects = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  if (projects.length !== 1) throw new UsageError(`several or no projects in ~/director: say which one: ${USAGE}`);
  return projects[0].name;
};

const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const stamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z$/, ".$1Z");

/** git in a folder: { status, out, err }. */
const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  return { status: result.status, out: (result.stdout ?? "").trim(), err: (result.stderr ?? "").trim() };
};
const mustGit = (cwd, ...args) => {
  const result = git(cwd, ...args);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} in ${cwd}: ${result.err}`);
  return result.out;
};

// .nbs-* files are nbs's, never committed (CMD-R12).
const NOT_NBS = ":(exclude).nbs-*";

/** DIR-R12, VM-R14: commits the folder's changes with this message, when it is a git repo and anything changed. */
const commitFolder = (folder, message, paths = ["."]) => {
  if (git(folder, "rev-parse", "--git-dir").status !== 0) return;
  mustGit(folder, "add", "-A", "--", ...paths, NOT_NBS);
  if (git(folder, "diff", "--cached", "--quiet").status !== 0) mustGit(folder, "commit", "-q", "-m", message);
};

/** DIR-R12: the paths changed from outside: anything but the loop's own (tasks/, status.json) and nbs's files. */
const outsideChanges = (folder) => {
  if (git(folder, "rev-parse", "--git-dir").status !== 0) return [];
  const listed = spawnSync("git", ["status", "--porcelain", "-z", "--untracked-files=all", "--", ".", NOT_NBS, ":(exclude)tasks", ":(exclude)status.json"], { cwd: folder, encoding: "utf8" }).stdout ?? "";
  // -z: "XY path" entries ended by NUL; a rename adds its old path as the next entry (also changed from outside).
  return listed.split("\0").filter(Boolean).map((entry) => (/^[ MADRCU?!]{2} /.test(entry) ? entry.slice(3) : entry));
};

const readTasks = (tasksFolder) =>
  existsSync(tasksFolder)
    ? Object.fromEntries(
        readdirSync(tasksFolder)
          .filter((name) => name.endsWith(".json") && !name.endsWith(".outcome.json"))
          .map((name) => JSON.parse(readFileSync(join(tasksFolder, name), "utf8")))
          .map((task) => [task.id, task]),
      )
    : {};

const writeTask = (tasksFolder, task) => {
  mkdirSync(tasksFolder, { recursive: true });
  const path = join(tasksFolder, `${task.id}.json`);
  writeFileSync(`${path}.tmp`, `${JSON.stringify(task, null, 2)}\n`);
  renameSync(`${path}.tmp`, path);
};

/** Whether the attempt's session still runs: its process alive and a claude (a reused pid is not). */
const sessionAlive = (pid) => {
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, "utf8");
    if (/\) Z /.test(stat)) return false;
    return readFileSync(`/proc/${pid}/cmdline`, "utf8").includes("claude");
  } catch {
    return false;
  }
};

/** DIR-R11: the session's own quota event said the subscription refused it. */
const quotaRefused = (sessionPath) => {
  const status = existsSync(sessionPath) ? lastRateLimitStatus(readFileSync(sessionPath, "utf8")) : undefined;
  return status !== undefined && status !== "allowed";
};

/** DIR-R4: the done tasks whose branch the mailbox's main contains (fetched first). */
const mergedTasks = (checkout, tasks) => {
  git(checkout, "fetch", "-q", "origin");
  return new Set(
    Object.values(tasks)
      .filter((task) => task.state === "done")
      .filter((task) => git(checkout, "merge-base", "--is-ancestor", `origin/${task.branch}`, "origin/main").status === 0)
      .map((task) => task.id),
  );
};

/** DIR-R11, CMD-R12: SIGINT to the session's group, SIGTERM after the grace time. */
const interrupt = (pid) => {
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      try {
        process.kill(pid, name);
      } catch {}
    }
  };
  signal("SIGINT");
  const deadline = Date.now() + STOP_GRACE_MS;
  while (sessionAlive(pid) && Date.now() < deadline) sleep(200);
  if (sessionAlive(pid)) signal("SIGTERM");
  while (sessionAlive(pid) && Date.now() < deadline + 10_000) sleep(200);
};

/** DIR-R11: what the session left uncommitted, committed on the task's branch, so the checkout is clean again. */
const commitLeftovers = (checkout, task, result) => {
  if (!git(checkout, "status", "--porcelain").out) return;
  if (git(checkout, "branch", "--show-current").out !== task.branch) git(checkout, "switch", "-q", task.branch);
  mustGit(checkout, "add", "-A");
  mustGit(checkout, "commit", "-q", "-m", `chore(director): work in progress of ${task.id}, ${result}`);
};

/**
 * DIR-R8 (S2a part), DIR-Q6: a done branch checked (checkCommand) and pushed: the result as it stands then. A failed
 * check fails the attempt; a refused push blocks the task, the gate's answer in its question.
 */
const deliver = (checkout, task, settings, judged) => {
  if (settings.checkCommand !== null) {
    const check = spawnSync("sh", ["-c", settings.checkCommand], { cwd: checkout, encoding: "utf8" });
    if (check.status !== 0) return { result: "failed", reason: `the check command failed (exit ${check.status}): ${settings.checkCommand}` };
  }
  const push = git(checkout, "push", "-q", "origin", `${task.branch}:${task.branch}`);
  if (push.status === 0) return judged;
  const answer = push.err.split("\n").filter(Boolean).slice(-4).join(" ");
  return { result: "blocked", reason: "the mailbox refused the push", question: `The mailbox refused the push of ${task.branch}: ${answer}. What should change?` };
};

/** DIR-R11: ends the running attempt when it is over; returns the task as it now stands. */
const settleRunning = (paths, task, settings, { now, stopRequested, dryRun }) => {
  const attempt = task.attempts.at(-1);
  const sessionPath = join(paths.sessions, attempt.session);
  const outcomePath = join(paths.tasks, `${task.id}.outcome.json`);
  const alive = sessionAlive(attempt.pid);
  const judged = judgeAttempt({ task, now, alive, taskHours: settings.taskHours, quotaRefused: quotaRefused(sessionPath), stopRequested, outcomeText: readIfPresent(outcomePath) });
  if (judged === null) {
    console.log(`${task.id}: its session is running (attempt ${task.attempts.length}, since ${attempt.startedAt})`);
    return task;
  }
  if (dryRun) {
    console.log(`(dry run) ${task.id}: would end its attempt as ${judged.result}: ${judged.reason}`);
    return task;
  }
  if (alive) interrupt(attempt.pid);
  commitLeftovers(paths.checkout, task, judged.result);
  const result = judged.result === "done" ? deliver(paths.checkout, task, settings, judged) : judged;
  const ended = endAttempt(task, { now: new Date(), ...result }, settings.maxAttempts);
  writeTask(paths.tasks, ended);
  commitFolder(paths.folder, `director: ${task.id} ${result.result}${result.reason ? `: ${result.reason}` : ""}`.slice(0, 200));
  console.log(`${task.id}: attempt ${ended.attempts.length} ${result.result}${result.reason ? `: ${result.reason}` : ""}; task ${ended.state}`);
  return ended;
};

/** DIR-R2: the gate, as a script: { go, report }. Its errors are said, and wait. */
const askGate = (project, dryRun) => {
  const gate = spawnSync(process.execPath, [GATE, ...(dryRun ? ["--dry-run"] : []), project], { encoding: "utf8" });
  const report = `${gate.stdout}${gate.stderr}`.trim();
  if (gate.status === 2 || gate.status === null) console.error(`director-gate failed: ${report}`);
  return { go: gate.status === 0, report };
};

const prompt = (project, item, task, outcomePath) =>
  [
    `You are the director of ${project}, working unattended. Follow ${SKILL} and the project's AGENTS.md.`,
    `Your task, one roadmap item: ${item.id}: ${item.title}. Work on the branch ${item.branch} (already checked out); commit your work there.`,
    task?.attempts.length ? `Earlier attempts of this task: ${task.attempts.map((attempt, index) => `attempt ${index + 1}: ${attempt.result}${attempt.reason ? ` (${attempt.reason})` : ""}`).join("; ")}.` : "",
    `Before you end, write ${outcomePath} as JSON: {"outcome": "done", "summary": "<what you did>"} when the task is done and its checks pass, or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"} when it needs the user.`,
  ]
    .filter(Boolean)
    .join("\n\n");

/** DIR-R3: switches the checkout to the task's branch (new: from the mailbox's main); null, or why it can't. */
const switchBranch = (checkout, branch) => {
  if (git(checkout, "status", "--porcelain").out) return `uncommitted changes in ${checkout}: nothing starts until they are committed or put away`;
  git(checkout, "fetch", "-q", "origin");
  const exists = (ref) => git(checkout, "rev-parse", "-q", "--verify", ref).status === 0;
  const args = exists(`refs/heads/${branch}`) ? [branch] : exists(`refs/remotes/origin/${branch}`) ? ["-c", branch, "--track", `origin/${branch}`] : ["-c", branch, "--no-track", "origin/main"];
  const result = git(checkout, "switch", "-q", ...args);
  return result.status === 0 ? null : `can't switch to ${branch}: ${result.err}`;
};

/** DIR-R3: one headless session for the item, detached, its output in the sessions folder. */
const startSession = (paths, project, item, tasks, settings) => {
  const problem = switchBranch(paths.checkout, item.branch);
  if (problem) {
    console.log(`${item.id}: ${problem}`);
    return;
  }
  const now = new Date();
  const session = `${stamp(now)}-${process.pid}-${item.id}.jsonl`;
  mkdirSync(paths.sessions, { recursive: true });
  mkdirSync(paths.tasks, { recursive: true });
  const outcomePath = join(paths.tasks, `${item.id}.outcome.json`);
  if (existsSync(outcomePath)) renameSync(outcomePath, `${outcomePath}.${stamp(now)}`);
  const output = openSync(join(paths.sessions, session), "a");
  const child = spawn("claude", ["-p", prompt(project, item, tasks[item.id], outcomePath), "--output-format", "stream-json", "--verbose"], {
    cwd: paths.checkout,
    detached: true,
    stdio: ["ignore", output, output],
    env: { ...process.env, DIRECTOR_TASK: item.id, DIRECTOR_BRANCH: item.branch, DIRECTOR_OUTCOME: outcomePath },
  });
  closeSync(output);
  child.unref();
  const task = startAttempt(tasks[item.id], item, { now, session, pid: child.pid });
  writeTask(paths.tasks, task);
  commitFolder(paths.folder, `director: start ${item.id} (attempt ${task.attempts.length})`);
  console.log(`${item.id}: started attempt ${task.attempts.length} on ${item.branch} (session ${session})`);
};

/** One step of the loop; returns "stopped" when a stop request was answered. */
const step = (paths, project, dryRun) => {
  const outside = outsideChanges(paths.folder);
  if (outside.length && !dryRun) commitFolder(paths.folder, `outside: ${outside.join(", ")} changed`, outside);
  if (outside.length && dryRun) console.log(`(dry run) would commit what changed from outside: ${outside.join(", ")}`);
  const parsedSettings = parseSettings(readIfPresent(join(paths.folder, "settings.json")));
  if (!parsedSettings.ok) throw new UsageError(`settings.json: ${parsedSettings.error}`);
  const roadmap = parseRoadmap(readIfPresent(join(paths.folder, "roadmap.md")) ?? "");
  if (!roadmap.ok) throw new UsageError(`roadmap.md: ${roadmap.error}`);
  const settings = parsedSettings.settings;
  const stopRequested = existsSync(join(paths.folder, ".nbs-stop-requested"));
  const tasks = readTasks(paths.tasks);
  const settled = Object.values(tasks)
    .filter((task) => task.state === "running")
    .map((task) => settleRunning(paths, task, settings, { now: new Date(), stopRequested, dryRun }));
  if (stopRequested) {
    if (dryRun) {
      console.log("(dry run) a stop is requested: would answer wrapped-up and exit");
      return "stopped";
    }
    commitFolder(paths.folder, "director: stopped on request");
    writeFileSync(join(paths.folder, ".nbs-wrapped-up"), `${new Date().toISOString()}\n`);
    console.log("a stop was requested: wrapped up");
    return "stopped";
  }
  // A step that ends an attempt starts nothing: the next step does.
  if (settled.length > 0) return "running";
  const next = nextItem(roadmap.items, readTasks(paths.tasks), mergedTasks(paths.checkout, tasks));
  if (next.kind === "stop") {
    console.log(`stop item next${next.reason ? `: ${next.reason}` : ""}: nothing starts until it is removed from the roadmap`);
    return "idle";
  }
  if (next.kind === "none") {
    console.log(next.why);
    return "idle";
  }
  const gate = askGate(project, dryRun);
  if (!gate.go) {
    console.log(`${next.item.id} waits for the quota gate: ${gate.report}`);
    return "idle";
  }
  if (dryRun) {
    console.log(`(dry run) would start ${next.item.id} on ${next.item.branch}`);
    return "idle";
  }
  startSession(paths, project, next.item, readTasks(paths.tasks), settings);
  return "running";
};

const main = (args) => {
  const { dryRun, once, project: named } = parseArguments(args);
  const home = homedir();
  const project = chooseProject(named, home);
  const folder = join(home, "director", project);
  if (!existsSync(folder)) throw new UsageError(`no director's folder: ${folder}`);
  const paths = {
    folder,
    tasks: join(folder, "tasks"),
    checkout: join(home, project),
    sessions: join(home, ".agent-workflow", "logs", project, "director", "sessions"),
  };
  for (;;) {
    const state = step(paths, project, dryRun);
    if (once || state === "stopped") return 0;
    sleep(STEP_PAUSE_MS);
  }
};

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`director-loop: ${error.message}`);
  process.exitCode = 2;
}
