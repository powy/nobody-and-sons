#!/usr/bin/env node
// Adds a project declared in config/hosts/<host>.json to this host (spec docs/specs/HOST-host-install.md, HOST-S3):
// bare repo with its pre-receive hook and remotes, archive folders, then the manual steps left (tokens).
// Safe to run again: it plans only what is missing or wrong.
//
// Usage: node ops/add-project.mjs <project> [--host <name>] [--dry-run]
//   With sudo: sudo /opt/nbs/node/bin/node ops/add-project.mjs <project>
import { accessSync, constants, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { parseArgs } from "node:util";
import { hasMainRef, planAddProject } from "./lib/add-project-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, observePath, readAccounts, run } from "./lib/host.mjs";
import { projectPaths } from "./lib/layout.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { parseGitConfigList } from "./lib/system-files.mjs";

const USAGE = "Usage: node ops/add-project.mjs <project> [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } },
    });
    if (values.help) return { ok: true, help: true };
    if (positionals.length !== 1) return { ok: false, error: "expected exactly one project name" };
    return { ok: true, project: positionals[0], host: values.host, dryRun: Boolean(values["dry-run"]), help: false };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

const isRoot = () => process.getuid() === 0;

/** File text; null when missing; undefined when this user may not read it. */
const readIfAllowed = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    if (error.code === "EACCES") return undefined;
    throw error;
  }
};

const readGitConfig = (repo) => {
  try {
    accessSync(`${repo}/config`, constants.R_OK);
  } catch {
    return null;
  }
  // --file reads that file only: no safe.directory check, no other user's config.
  return parseGitConfigList(run("git", ["config", "--file", `${repo}/config`, "--list"], { capture: true }));
};

const observeProject = (config, projectName) => {
  const accounts = readAccounts();
  const paths = projectPaths(config.root, projectName);
  const pathsToObserve = [
    config.root,
    paths.bareRepo,
    `${paths.bareRepo}/config`,
    `${paths.bareRepo}/hooks`,
    `${paths.bareRepo}/hooks/pre-receive`,
    paths.archive,
    paths.state,
    paths.projectToken,
    paths.backupToken,
  ];
  const observed = Object.fromEntries(pathsToObserve.map((path) => [path, observePath(path, accounts)]));
  return {
    passwd: accounts.passwd,
    paths: observed,
    hookSource: readFileSync(new URL("./hooks/pre-receive.mjs", import.meta.url), "utf8"),
    hookContent: readIfAllowed(`${paths.bareRepo}/hooks/pre-receive`),
    gitConfig: observed[paths.bareRepo].exists ? readGitConfig(paths.bareRepo) : new Map(),
    mainFetched: hasMainRef(observePath(`${paths.bareRepo}/refs/heads/main`, accounts).exists === true, readIfAllowed(`${paths.bareRepo}/packed-refs`)),
  };
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(new URL("../config/", import.meta.url).pathname, hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const declared = loaded.config.projects.some((project) => project.name === commandLine.project);
  const facts = declared ? observeProject(loaded.config, commandLine.project) : { passwd: [], paths: {} };
  const plan = planAddProject(loaded.config, commandLine.project, facts);
  console.log(formatPlan(`add-project ${commandLine.project}: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
  if (plan.stops.length) return 1;
  if (commandLine.dryRun || !plan.actions.length) return 0;
  if (!isRoot()) {
    console.error("\nRun it with sudo to apply this plan (or add --dry-run). Nothing was changed.");
    return 1;
  }
  console.log("");
  return (await applyPlan(plan.actions)) ? 0 : 1;
};

process.exitCode = await main();
