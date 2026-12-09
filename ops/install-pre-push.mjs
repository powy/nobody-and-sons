#!/usr/bin/env node
// Installs the pre-push guard into the user's checkout of this repo (docs/todo.md): ops/hooks/pre-push.mjs as it is
// on main, into the hooks folder Git uses (core.hooksPath respected), with its wrapper. Idempotent; run it again after
// a merge that changes the guard. It never replaces a pre-push hook that isn't the factory's, nor writes into a
// hooks folder other repos share. Run it with main checked out (this script and its lib run from the working tree).
// Usage: node ops/install-pre-push.mjs [--checkout <dir>] [--dry-run]
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { planPrePushInstall } from "./lib/pre-push-install.mjs";

const USAGE = "Usage: node ops/install-pre-push.mjs [--checkout <dir>] [--dry-run]";

const readOrNull = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const observeWrapper = (path) => {
  try {
    const stat = lstatSync(path);
    if (!stat.isFile()) return { kind: "other" };
    return { kind: "file", text: readFileSync(path, "utf8"), executable: (stat.mode & 0o111) !== 0 };
  } catch (error) {
    if (error.code === "ENOENT") return { kind: "none" };
    throw error;
  }
};

const main = () => {
  let options;
  try {
    options = parseArgs({ options: { checkout: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean" } } }).values;
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`);
    return 2;
  }
  if (options.help) {
    console.log(USAGE);
    return 0;
  }
  const cwd = options.checkout ?? process.cwd();
  const git = (...args) => spawnSync("git", args, { cwd, encoding: "utf8" });
  const hooks = git("rev-parse", "--path-format=absolute", "--git-path", "hooks");
  if (hooks.status !== 0) {
    console.error(`install-pre-push: ${cwd} is not a Git checkout (${hooks.stderr.trim()})`);
    return 1;
  }
  const hooksDir = hooks.stdout.trim();
  const gitDir = git("rev-parse", "--path-format=absolute", "--git-common-dir").stdout.trim();
  // refs/heads/main, never a tag named main.
  const shown = git("show", "refs/heads/main:ops/hooks/pre-push.mjs");
  const plan = planPrePushInstall({
    hooksDir,
    gitDir,
    hookSource: shown.status === 0 ? shown.stdout : null,
    wrapper: observeWrapper(`${hooksDir}/pre-push`),
    installedHook: readOrNull(`${hooksDir}/pre-push.mjs`),
    nodePath: process.execPath,
  });
  if (!plan.ok) {
    console.error(`install-pre-push: ${plan.error}`);
    return 1;
  }
  console.log(`install-pre-push: ${hooksDir}${options["dry-run"] ? " (dry run: nothing is changed)" : ""}`);
  if (!plan.actions.length) {
    console.log("  nothing to do: the guard from main is installed");
    return 0;
  }
  for (const action of plan.actions) console.log(`  write ${action.path} (${action.why})`);
  if (options["dry-run"]) return 0;
  for (const action of plan.actions) {
    const aside = `${action.path}.nbs-new`;
    writeFileSync(aside, action.content, { mode: action.mode });
    chmodSync(aside, action.mode);
    renameSync(aside, action.path);
  }
  return 0;
};

process.exitCode = main();
