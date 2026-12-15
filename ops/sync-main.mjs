#!/usr/bin/env node
// Brings GitHub's main into every declared project's mailbox (spec docs/specs/FLW-follow-main-and-corrections.md,
// FLW-R1), as you, by nbs pr --sync's path (PRM-R3): fetched into the checkout's origin/main, checked against GitHub,
// bundled, then taken by factory through ADR-0015's wrapper with sudo -n (ADR-0025: no password; asked, it fails).
// Nothing is done for a project whose mailbox already has GitHub's main. Run by the nbs-sync-main user timer every 15
// minutes (ops/sync-main-timer.mjs); its log is the journal: journalctl --user -u nbs-sync-main.
// Then (FLW-R14, FLW-S7) each project's branches on GitHub (their open PRs) follow their mailbox tip when it adds only
// the director's merges: factory's branches bundle (sudo -n, the other wrapper), a check on content, a push from the
// staging repo. Last (FLW-R15, FLW-S8) the mailbox's merged branches are retired by factory's third wrapper,
// nbs-retire-merged. A project that fails is said and fails the run; the others go on.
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
import { WRAPPERS } from "./lib/bundle-wrappers.mjs";
import { followOpenPrs } from "./lib/pr-follow-io.mjs";
import { RETIRE_WRAPPER, retireDryRunLines, retireWords, retiredLines } from "./lib/retire-plan.mjs";
import { runSync } from "./lib/pr-sync-io.mjs";
import { takeWords } from "./lib/pr-sync-plan.mjs";
import { syncReport, syncTargets } from "./lib/sync-main-plan.mjs";

const USAGE = "Usage: node ops/sync-main.mjs [--host <name>] [--dry-run]";

/**
 * A wrapper as factory, sudo -n (no terminal to ask on): {ok, stdout} or {ok: false, stdout, error} with the wrapper's
 * own words.
 */
const asFactoryUnattended = (words) => {
  const result = spawnSync(words[0], words.slice(1), { stdio: ["ignore", "pipe", "pipe"], encoding: "utf8" });
  if (result.status === 0) return { ok: true, stdout: result.stdout ?? "" };
  const said = printable(`${result.stdout ?? ""}${result.stderr ?? ""}`.trim().split("\n").slice(-2).join(" / "));
  return { ok: false, stdout: result.stdout ?? "", error: result.error ? result.error.message : said || `${words.at(-2)} exited with ${result.status}` };
};
/** FLW-R14 (review): one project's unexpected error is its failure, said; the other projects go on. */
const followSafely = (config, project, options) => {
  try {
    return followOpenPrs(config, project, options);
  } catch (error) {
    return { ok: false, error: printable(String(error.message ?? error).split("\n")[0]) };
  }
};
const takeAsFactory = (project) => asFactoryUnattended(takeWords(project, { unattended: true }));
// FLW-S7: factory's branches.bundle, for the open PRs to follow (ADR-0025: no password).
const BUNDLE_WRAPPER = Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-bundle-branches"));
const bundleAsFactory = (project) => () => asFactoryUnattended(["sudo", "-n", "-u", FACTORY, BUNDLE_WRAPPER, project]);

/** FLW-R15: factory's nbs-retire-merged for one project, its retired branches said; the dry run says the step. */
const retire = (project, dryRun) => {
  if (dryRun) {
    for (const line of retireDryRunLines(project)) console.log(line);
    return { ok: true };
  }
  // Review: an engine updated before install-host ran again has no wrapper yet: said, not a failure every 15 minutes.
  if (!existsSync(RETIRE_WRAPPER)) {
    console.log(`${project}: merged branches not retired: ${RETIRE_WRAPPER} isn't installed (run install-host again)`);
    return { ok: true };
  }
  // The branches retired before a failure are said too: their deletion is done.
  const result = asFactoryUnattended(retireWords(project));
  for (const line of retiredLines(project, result.stdout)) console.log(printable(line));
  return result;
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
  const accounts = readAccounts();
  const factoryGid = accounts.gid(FACTORY);
  const factoryUid = accounts.uid(FACTORY);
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
  // FLW-R14: then the branches on GitHub follow the director's refreshes, for each project whose sync went through
  // (one that failed, or found nbs pr running, waits for the next run). Each push is said, in a real run too.
  const followed = results
    .filter((result) => result.ok && !result.busy)
    .map(({ project }) => ({ project, ...followSafely(config, project, { dryRun, bundle: bundleAsFactory(project), factoryUid, say: (line) => console.log(line), unattended: true }) }));
  for (const failure of followed.filter((result) => !result.ok)) console.error(`${failure.project}: open PRs not followed: ${failure.error}`);
  // FLW-R15: then the mailbox's merged branches are retired, by factory's wrapper, for the same projects; not while
  // nbs pr holds the project's lock (one at a time, FLW-R1): the next run does it.
  const retiredResults = followed.filter((result) => !result.busy).map(({ project }) => ({ project, ...retire(project, dryRun) }));
  for (const failure of retiredResults.filter((result) => !result.ok)) console.error(`${failure.project}: merged branches not retired: ${failure.error}`);
  const failedAfterSync = [...followed, ...retiredResults].some((result) => !result.ok);
  return failedAfterSync ? 1 : syncReport(counted).exitCode;
};

process.exitCode = main();
