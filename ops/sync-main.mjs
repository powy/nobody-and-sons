#!/usr/bin/env node
// Brings GitHub's main into every declared project's mailbox (spec docs/specs/FLW-follow-main-and-corrections.md,
// FLW-R1), as you, by nbs pr --sync's path (PRM-R3): fetched into the checkout's origin/main, checked against GitHub,
// bundled, then taken by factory through ADR-0015's wrapper with sudo -n (ADR-0025: no password; asked, it fails).
// Nothing is done for a project whose mailbox already has GitHub's main. Run by the nbs-sync-main user timer every 15
// minutes (ops/sync-main-timer.mjs); its log is the journal: journalctl --user -u nbs-sync-main.
// A project that fails is said and fails the run; the others go on.
// Usage: node ops/sync-main.mjs [--host <name>] [--dry-run]
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { readAccounts } from "./lib/host.mjs";
import { FACTORY, checkoutPath } from "./lib/layout.mjs";
import { printable } from "./lib/pr-plan.mjs";
import { runSync } from "./lib/pr-sync-io.mjs";
import { takeWords } from "./lib/pr-sync-plan.mjs";
import { syncReport, syncTargets } from "./lib/sync-main-plan.mjs";

const USAGE = "Usage: node ops/sync-main.mjs [--host <name>] [--dry-run]";

/** The take as factory, sudo -n (no terminal to ask on): {ok} or {ok: false, error} with the wrapper's own words. */
const takeAsFactory = (project) => {
  const words = takeWords(project, { unattended: true });
  const result = spawnSync(words[0], words.slice(1), { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (result.status === 0) return { ok: true };
  const said = printable(`${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-2).join(" / "));
  return { ok: false, error: result.error ? result.error.message : said || `${words.at(-2)} exited with ${result.status}` };
};

const main = () => {
  let values;
  try {
    ({ values } = parseArgs({ args: process.argv.slice(2), options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } }));
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  const hostName = hostNameFrom(values.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const { config } = loaded;
  const dryRun = Boolean(values["dry-run"]);
  const factoryGid = readAccounts().gid(FACTORY);
  if (factoryGid === undefined && !dryRun) {
    console.error(`no ${FACTORY} account on this host: run nbs factory init first`);
    return 1;
  }
  const checkouts = Object.fromEntries(config.projects.map((project) => [project.name, existsSync(`${checkoutPath(config, project.name)}/.git`)]));
  const targets = syncTargets(config, checkouts);
  // The dry run shows the skipped projects and each project's steps; a real run says only what changed or failed
  // (review of FLW-S1: no line every 15 minutes for a project not cloned yet).
  if (dryRun) for (const note of targets.notes) console.log(note);
  const say = dryRun ? (line) => console.log(line) : () => {};
  const results = targets.projects.map((project) => ({
    project,
    ...runSync(config, project, { dryRun, take: () => takeAsFactory(project), factoryGid, say, unattended: true }),
  }));
  // A sync of yours (nbs pr) running for that project: it brings main in itself, so this is no failure.
  for (const busy of results.filter((result) => result.busy)) console.log(`${busy.project}: skipped, ${busy.error}`);
  const counted = results.map((result) => (result.busy ? { project: result.project, ok: true, moved: false } : result));
  // Each line on its own stream: a failure is an error in the journal, a moved main is not.
  for (const result of counted) for (const line of syncReport([result]).lines) (result.ok ? console.log : console.error)(line);
  return syncReport(counted).exitCode;
};

process.exitCode = main();
