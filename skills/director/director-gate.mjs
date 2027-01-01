#!/usr/bin/env node
// director-gate [--dry-run] [project]: may the director start a new task? (spec docs/specs/DIR-director.md, DIR-S1)
// Reads the settings (DIR-R1) and the quota of the latest sessions (DIR-R2), runs a one-line probe session when that
// is missing or older than an hour, writes the status file (DIR-R13) and prints `go` or `wait` with each limit.
// Exit 0: go; 1: wait; 2: usage, settings or unexpected error. --dry-run never probes and never writes.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { parseSettings } from "./lib/settings.mjs";
import { gateDecision, isFresh, lastRateLimitEvent, withWeekFloor } from "./lib/quota.mjs";
import { gateReport, gateStatus, parseStatus } from "./lib/status.mjs";

// DIR-D10: the smallest model, one turn: the quota is per account, the probe should cost as little as possible.
const PROBE_ARGS = ["-p", "Reply with: ok", "--model", "haiku", "--max-turns", "1", "--output-format", "stream-json", "--verbose"];
const PROBE_TIMEOUT_MS = 120_000;
// DIR-D12: a probe that gave no data is not run again before this, so a logged-out VM can't spend quota or fill
// the log folder (whose files are never deleted) at every step.
const PROBE_INTERVAL_MS = 15 * 60_000;
// How many of the newest session files are searched for an event (a crashed session or failed probe hides none).
const SESSIONS_READ = 5;
const PROBE_SUFFIX = "-probe.jsonl";

const USAGE = "usage: director-gate [--dry-run] [project]";

class UsageError extends Error {}

const parseArguments = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { "dry-run": { type: "boolean", default: false } } });
    if (positionals.length > 1) throw new UsageError(USAGE);
    return { dryRun: values["dry-run"], project: positionals[0] };
  } catch (error) {
    throw new UsageError(error instanceof UsageError ? error.message : `${error.message}\n${USAGE}`);
  }
};

/** The project named, or the only folder of ~/director (like nbs-director). */
const chooseProject = (named, home) => {
  if (named !== undefined) {
    if (!/^[A-Za-z0-9_-]+$/.test(named)) throw new UsageError(`not a project name: ${named} (letters, digits, - and _ only)`);
    return named;
  }
  const folder = join(home, "director");
  const projects = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  if (projects.length !== 1) throw new UsageError("several or no projects in ~/director: say which one: director-gate [--dry-run] <project>");
  return projects[0].name;
};

const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** The session outputs, newest first by last change. */
const sessionFiles = (sessionsFolder) =>
  existsSync(sessionsFolder)
    ? readdirSync(sessionsFolder)
        .filter((name) => name.endsWith(".jsonl"))
        .map((name) => ({ name, path: join(sessionsFolder, name), changed: statSync(join(sessionsFolder, name)).mtime }))
        .sort((left, right) => right.changed - left.changed)
    : [];

/** The last event of each of the newest few session outputs (undefined: none; null: a refusal that can't be read). */
const recentEvents = (files) => files.slice(0, SESSIONS_READ).map((file) => lastRateLimitEvent(readFileSync(file.path, "utf8"), file.changed));

/** DIR-D10: the quota event of the newest session output that holds one, among the last few; null ends the search. */
const latestQuota = (events) => events.find((quota) => quota !== undefined) ?? undefined;

/** DIR-D22 (review): the weekly figures seen before: the recent sessions' and the last status file's. */
const earlierWeeks = (events, previous) => {
  const fromStatus = [previous.quota?.week, previous.weekFloor]
    .filter((week) => week && typeof week.resetsAt === "string")
    .map((week) => ({ usedPercent: week.usedPercent, resetsAt: Date.parse(week.resetsAt) / 1000 }));
  return [...events.filter(Boolean).map((quota) => quota.week), ...fromStatus];
};

/** DIR-D22 (review): the highest weekly figure known, kept in the status file through steps without data. */
const weekFloor = (quota, earlier) => {
  const weeks = quota ? [quota.week] : earlier;
  const best = weeks.filter((week) => Number.isFinite(week.usedPercent) && Number.isFinite(week.resetsAt)).sort((left, right) => right.resetsAt - left.resetsAt || right.usedPercent - left.usedPercent)[0];
  return best ? { usedPercent: best.usedPercent, resetsAt: new Date(best.resetsAt * 1000).toISOString().replace(/\.\d{3}Z$/, "Z") } : undefined;
};

/** DIR-D12: when a probe may run again, if the newest probe gave no data less than the interval ago. */
const nextProbeAt = (files, now) => {
  const lastProbe = files.find((file) => file.name.endsWith(PROBE_SUFFIX));
  if (!lastProbe || lastRateLimitEvent(readFileSync(lastProbe.path, "utf8"), lastProbe.changed)) return undefined;
  const allowedAt = new Date(lastProbe.changed.getTime() + PROBE_INTERVAL_MS);
  return allowedAt > now ? allowedAt : undefined;
};

const stamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.(\d+)Z$/, ".$1Z");

/** DIR-R2: one-line probe session; its output is kept with the sessions (raw log), its failure said. */
const runProbe = (sessionsFolder, home) => {
  const result = spawnSync("claude", PROBE_ARGS, { cwd: home, encoding: "utf8", timeout: PROBE_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(sessionsFolder, { recursive: true });
  // Milliseconds and the process id: two gates probing in the same second never collide.
  writeFileSync(join(sessionsFolder, `${stamp(new Date())}-${process.pid}${PROBE_SUFFIX}`), result.stdout ?? "", { flag: "wx" });
  const quota = lastRateLimitEvent(result.stdout ?? "", new Date());
  if (!quota) {
    const why = result.error ? result.error.message : `exit ${result.status ?? result.signal}: ${(result.stderr ?? "").trim().split("\n").at(-1) ?? ""}`;
    console.error(`director-gate: the probe gave no quota data (${why})`);
  }
  return quota;
};

/** Written whole, then renamed into place; the temporary file never outlives the call. */
const writeStatus = (path, status) => {
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(status, null, 2)}\n`, { flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

/** The gate's step; returns the exit code. */
const main = (args) => {
  const home = homedir();
  const { dryRun, project: named } = parseArguments(args);
  const project = chooseProject(named, home);
  const folder = join(home, "director", project);
  if (!existsSync(folder)) throw new UsageError(`no director folder: ${folder}`);
  const settingsPath = join(folder, "settings.json");
  const parsed = parseSettings(readIfPresent(settingsPath));
  if (!parsed.ok) throw new UsageError(`${settingsPath}: ${parsed.error}`);

  const sessionsFolder = join(home, ".agent-workflow", "logs", project, "director", "sessions");
  const files = sessionFiles(sessionsFolder);
  const events = recentEvents(files);
  const statusPath = join(folder, "status.json");
  const previous = parseStatus(readIfPresent(statusPath));
  const earlier = earlierWeeks(events, previous);
  let quota = withWeekFloor(latestQuota(events), earlier);
  let waitForProbe = isFresh(quota, new Date()) ? undefined : nextProbeAt(files, new Date());
  if (!isFresh(quota, new Date()) && !waitForProbe) {
    if (dryRun) console.log(`(dry run) no quota data from the last hour: would run a probe: claude ${PROBE_ARGS.join(" ")}`);
    else {
      const probed = runProbe(sessionsFolder, home);
      // DIR-D12: a probe that gave nothing is the last one for a while: the hold says until when.
      if (probed) quota = withWeekFloor(probed, earlier);
      else waitForProbe = new Date(Date.now() + PROBE_INTERVAL_MS);
    }
  }
  const now = new Date();
  const decision = gateDecision(parsed.settings, quota, now, { nextProbeAt: waitForProbe });
  console.log(gateReport(decision, quota).trimEnd());
  const floor = weekFloor(quota, earlier);
  // REV-R6, CHK-D8, FLW-D25, DIR-R16: `specs`, `fullChecks`, `upkeep` and `builders` are the loop's, written before it
  // asks the gate: kept.
  if (!dryRun) writeStatus(statusPath, { ...gateStatus(decision, quota, now), ...(floor ? { weekFloor: floor } : {}), ...(previous.specs ? { specs: previous.specs } : {}), ...(previous.fullChecks ? { fullChecks: previous.fullChecks } : {}), ...(previous.upkeep ? { upkeep: previous.upkeep } : {}), ...(previous.builders ? { builders: previous.builders } : {}) });
  return decision.go ? 0 : 1;
};

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`director-gate: ${error instanceof UsageError ? error.message : error.stack}`);
  process.exitCode = 2;
}
