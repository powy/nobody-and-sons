#!/usr/bin/env node
// director-gate [--dry-run] [project]: may the director start a new task? (spec docs/specs/DIR-director.md, DIR-S1)
// Reads the settings (DIR-R1) and the quota of the latest session (DIR-R2), runs a one-line probe session when that
// is missing or older than an hour, writes the status file (DIR-R13) and prints `go` or `wait` with each limit.
// Exit 0: go; 1: wait; 2: usage or settings error. --dry-run never probes and never writes.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseSettings } from "./lib/settings.mjs";
import { gateDecision, lastRateLimitEvent, STALE_AFTER_SECONDS } from "./lib/quota.mjs";
import { gateReport, gateStatus } from "./lib/status.mjs";

// DIR-D10: the smallest model, one turn: the quota is per account, the probe should cost as little as possible.
const PROBE_ARGS = ["-p", "Reply with: ok", "--model", "haiku", "--max-turns", "1", "--output-format", "stream-json", "--verbose"];
const PROBE_TIMEOUT_MS = 120_000;

const fail = (message) => {
  process.stderr.write(`director-gate: ${message}\n`);
  process.exit(2);
};

const parseArguments = (args, home) => {
  const dryRun = args.includes("--dry-run");
  const rest = args.filter((arg) => arg !== "--dry-run");
  if (rest.length > 1 || rest.some((arg) => arg.startsWith("-"))) fail("usage: director-gate [--dry-run] [project]");
  if (rest.length === 1) {
    if (!/^[A-Za-z0-9_-]+$/.test(rest[0])) fail(`not a project name: ${rest[0]} (letters, digits, - and _ only)`);
    return { dryRun, project: rest[0] };
  }
  const folder = join(home, "director");
  const projects = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isDirectory()) : [];
  if (projects.length !== 1) fail("several or no projects in ~/director: say which one: director-gate [--dry-run] <project>");
  return { dryRun, project: projects[0].name };
};

const readIfPresent = (path) => (existsSync(path) ? readFileSync(path, "utf8") : undefined);

/** DIR-D10: the newest session output, by last change, with its quota event (or undefined). */
const latestQuota = (sessionsFolder) => {
  if (!existsSync(sessionsFolder)) return undefined;
  const files = readdirSync(sessionsFolder)
    .filter((name) => name.endsWith(".jsonl"))
    .map((name) => ({ path: join(sessionsFolder, name), changed: statSync(join(sessionsFolder, name)).mtime }))
    .sort((left, right) => right.changed - left.changed);
  return files.length === 0 ? undefined : lastRateLimitEvent(readFileSync(files[0].path, "utf8"), files[0].changed);
};

const isFresh = (quota, now) => quota !== undefined && (now - quota.observedAt) / 1000 <= STALE_AFTER_SECONDS;

const stamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

/** DIR-R2: one-line probe session; its output is kept with the sessions (raw log). */
const runProbe = (sessionsFolder, home) => {
  const result = spawnSync("claude", PROBE_ARGS, { cwd: home, encoding: "utf8", timeout: PROBE_TIMEOUT_MS, stdio: ["ignore", "pipe", "pipe"] });
  mkdirSync(sessionsFolder, { recursive: true });
  writeFileSync(join(sessionsFolder, `${stamp(new Date())}-probe.jsonl`), result.stdout ?? "", { flag: "wx" });
  if (result.error) process.stderr.write(`director-gate: the probe did not run: ${result.error.message}\n`);
  return lastRateLimitEvent(result.stdout ?? "", new Date());
};

const writeStatus = (path, status) => {
  const temporary = `${path}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(status, null, 2)}\n`);
  renameSync(temporary, path);
};

const main = () => {
  const home = homedir();
  const { dryRun, project } = parseArguments(process.argv.slice(2), home);
  const folder = join(home, "director", project);
  if (!existsSync(folder)) fail(`no director folder: ${folder}`);
  const settingsPath = join(folder, "settings.json");
  const parsed = parseSettings(readIfPresent(settingsPath));
  if (!parsed.ok) fail(`${settingsPath}: ${parsed.error}`);

  const sessionsFolder = join(home, ".agent-workflow", "logs", project, "director", "sessions");
  const seen = latestQuota(sessionsFolder);
  let quota = seen;
  if (!isFresh(seen, new Date())) {
    if (dryRun) process.stdout.write(`(dry run) no quota data from the last hour: would run a probe: claude ${PROBE_ARGS.join(" ")}\n`);
    else quota = runProbe(sessionsFolder, home) ?? seen;
  }
  const now = new Date();
  const decision = gateDecision(parsed.settings, quota, now);
  process.stdout.write(gateReport(decision, quota));
  if (!dryRun) writeStatus(join(folder, "status.json"), gateStatus(decision, quota, now));
  process.exit(decision.go ? 0 : 1);
};

main();
