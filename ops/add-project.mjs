#!/usr/bin/env node
// Adds a project declared in config/hosts/<host>.json to this host (spec docs/specs/HOST-host-install.md, HOST-S3):
// bare repo with its pre-receive hook and remotes, archive folders, then the manual steps left (tokens).
// Safe to run again: it plans only what is missing or wrong.
//
// Usage: node ops/add-project.mjs <project> [--host <name>] [--dry-run]
//   With sudo: sudo /opt/nbs/node/bin/node ops/add-project.mjs <project>
import { accessSync, constants, readFileSync } from "node:fs";
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { findProject, hasMainRef, planAddProject } from "./lib/add-project-plan.mjs";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { applyPlan, isRoot, observePath, readAccounts, readFileText, run } from "./lib/host.mjs";
import { INSTANCE_RECORD, factoryPaths, instanceFolder, oldLayoutNote, projectPaths, usesWorkspaces, workspacePaths } from "./lib/layout.mjs";
import { formatPlan } from "./lib/plan.mjs";
import { parseGitConfigList } from "./lib/system-files.mjs";
import { parentsOf } from "./lib/workspace-check.mjs";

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

const readGitConfig = (repo) => {
  try {
    accessSync(`${repo}/config`, constants.R_OK);
  } catch {
    return null;
  }
  // --file reads that file only: no safe.directory check, no other user's config.
  return parseGitConfigList(run("git", ["config", "--file", `${repo}/config`, "--list"], { capture: true }));
};

// WS-R3, R6: with workspaces.root, the workspace, its folders and every parent root checks (WS-S2b).
const workspaceFolders = (config, projectName) => {
  if (!usesWorkspaces(config)) return [];
  const paths = workspacePaths(config, projectName);
  return [...parentsOf(paths.workspace), ...parentsOf(instanceFolder(config)), paths.worktrees, paths.logs];
};

// WS-R6: the record's text; anything there but a file reads as no record at all ("" stops: not {"path": …}).
const readInstanceRecord = (accounts) => {
  const observed = observePath(INSTANCE_RECORD, accounts);
  if (observed.exists && observed.kind !== "file") return "";
  return readFileText(INSTANCE_RECORD);
};

const observeProject = (config, projectName) => {
  const accounts = readAccounts();
  const tokens = projectPaths(config.root, projectName);
  const paths = { ...workspacePaths(config, projectName), projectToken: tokens.projectToken, backupToken: tokens.backupToken };
  const pathsToObserve = [
    ...new Set([
      config.root,
      ...(usesWorkspaces(config) ? [factoryPaths(config).state] : []),
      paths.mailbox,
      `${paths.mailbox}/config`,
      `${paths.mailbox}/hooks`,
      `${paths.mailbox}/hooks/pre-receive`,
      paths.logs,
      paths.state,
      paths.projectToken,
      paths.backupToken,
      ...workspaceFolders(config, projectName),
    ]),
  ];
  const observed = Object.fromEntries(pathsToObserve.map((path) => [path, observePath(path, accounts)]));
  return {
    passwd: accounts.passwd,
    paths: observed,
    hookSource: readFileSync(new URL("./hooks/pre-receive.mjs", import.meta.url), "utf8"),
    hookContent: readFileText(`${paths.mailbox}/hooks/pre-receive`),
    gitConfig: observed[paths.mailbox].exists ? readGitConfig(paths.mailbox) : new Map(),
    mainFetched: hasMainRef(observePath(`${paths.mailbox}/refs/heads/main`, accounts).exists === true, readFileText(`${paths.mailbox}/packed-refs`)),
    instanceRecord: usesWorkspaces(config) ? readInstanceRecord(accounts) : null,
  };
};

const main = async () => {
  const commandLine = parseCommandLine(process.argv.slice(2));
  if (!commandLine.ok || commandLine.help) {
    console.error(commandLine.ok ? USAGE : `${commandLine.error}\n${USAGE}`);
    return commandLine.ok ? 0 : 2;
  }
  const hostName = hostNameFrom(commandLine.host, hostname());
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  if (!loaded.ok) {
    console.error(`Configuration error:\n${formatConfigErrors(loaded.errors)}`);
    return 1;
  }
  const note = oldLayoutNote(loaded.config);
  if (note) console.error(`Note: ${note}`);
  const found = findProject(loaded.config, commandLine.project);
  // Only a declared project is observed: its name was checked when the config was parsed.
  const plan = found.ok ? planAddProject(loaded.config, found.project, observeProject(loaded.config, found.project.name)) : found.plan;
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
