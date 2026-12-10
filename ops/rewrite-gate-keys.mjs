#!/usr/bin/env node
// Moves each VM's forced command from the old root to its project's mailbox (spec docs/specs/WS-workspaces.md, WS-R7,
// WS-S5b), a step of migrate-workspaces: only the exact line authorize-vm wrote is rewritten, same key; any other
// line naming a declared project stops. The file is written whole and renamed into place. Safe to run again.
//
// Usage: node ops/rewrite-gate-keys.mjs [--host <name>] [--dry-run]
//   Real run (authorized_keys belongs to factory):  sudo "$(mise which node)" ops/rewrite-gate-keys.mjs
import { hostname } from "node:os";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { formatConfigErrors, hostNameFrom, loadConfig } from "./lib/config.mjs";
import { KEYS_READ_MAX_BYTES, planRewriteGateKeys } from "./lib/gate-keys-plan.mjs";
import { applyPlan, isRoot, observePath, readAccounts, runAsFactory } from "./lib/host.mjs";
import { AUTHORIZED_KEYS, FACTORY_HOME, splitNotBuilt } from "./lib/layout.mjs";
import { formatPlan } from "./lib/plan.mjs";

const USAGE = "Usage: node ops/rewrite-gate-keys.mjs [--host <name>] [--dry-run]";

const parseCommandLine = (args) => {
  try {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { host: { type: "string" }, "dry-run": { type: "boolean" }, help: { type: "boolean", short: "h" } } });
    if (!values.help && positionals.length) return { ok: false, error: "no positional argument expected" };
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/**
 * factory's authorized_keys, read as factory (HRLY-F1: root never opens a file of factory's home through a link), one
 * byte past the limit so a longer file is seen: {text}, {tooLong}, {text: undefined} without root, or {failed} when
 * factory can't read it (a FIFO's timeout, its own mode).
 */
const readKeys = () => {
  if (!isRoot()) return { text: undefined };
  try {
    const text = runAsFactory("head", ["-c", String(KEYS_READ_MAX_BYTES + 1), "--", AUTHORIZED_KEYS], { capture: true, quiet: true, timeoutMs: 30 * 1000 });
    return Buffer.byteLength(text) > KEYS_READ_MAX_BYTES ? { text, tooLong: true } : { text };
  } catch (error) {
    return { failed: error.message };
  }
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
  // LAY-R7: with the split layout, only once its slice is built (review of LAY-S1).
  const notBuilt = splitNotBuilt(loaded.config, "rewrite-gate-keys");
  if (notBuilt) {
    console.error(notBuilt);
    return 1;
  }
  const accounts = readAccounts();
  const facts = { sshDir: observePath(`${FACTORY_HOME}/.ssh`, accounts), keysFile: observePath(AUTHORIZED_KEYS, accounts) };
  // A missing file is seen by the observation; only one that exists is read.
  const keys = facts.keysFile.exists ? readKeys() : { text: null };
  if (keys.failed) {
    console.error(`${AUTHORIZED_KEYS} can't be read as factory (${keys.failed}): check it by hand. Nothing was changed.`);
    return 1;
  }
  Object.assign(facts, { authorizedKeys: keys.text, keysTooLong: Boolean(keys.tooLong) });
  const plan = planRewriteGateKeys(loaded.config, facts);
  console.log(formatPlan(`rewrite-gate-keys: host ${hostName}${commandLine.dryRun ? " (dry run: nothing is changed)" : ""}`, plan));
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
