#!/usr/bin/env node
// SSH gate for one project's VM (HOST-D6, spec docs/specs/VM-project-vm.md, VM-R4).
// Every VM key in factory's authorized_keys is `restrict,command="git-gate <project> <mailbox>" <key>` (WS-R7; an
// older line names the factory's root instead: `git-gate <project> <root>`), so sshd runs
// this instead of whatever the VM asked for; the VM's request is in SSH_ORIGINAL_COMMAND.
// It allows only a push to, or a fetch from, that project's bare repo, then hands over to git-shell.
// Installed with its first line replaced by the factory's Node (ADR-0004); single file, node: imports only.
import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;
const GIT_SERVICES = ["git-receive-pack", "git-upload-pack"];
// WS-R7: the mailbox named by the forced command: an absolute path of plain segments (no ., .., empty or spaced one).
const PLAIN_PATH = /^(\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;
export const isPlainPath = (path) => PLAIN_PATH.test(path) && !path.split("/").some((segment) => segment === "." || segment === "..");

/**
 * Whether a VM's SSH request is allowed (pure).
 * @param {string|undefined} request SSH_ORIGINAL_COMMAND, e.g. `git-receive-pack '/srv/nbs/shop.git'`
 * @param {string} project the project this key belongs to (from authorized_keys)
 * @param {string} root the mailbox's exact path (ends in .git, WS-R7), or the old layout's root folder
 * @returns {{ok: true, command: string} | {ok: false, reason: string}} the command for git-shell, or why not
 */
export const gateDecision = (request, project, root) => {
  if (!PROJECT_NAME.test(project ?? "")) return { ok: false, reason: "this key has no valid project" };
  if (!request) return { ok: false, reason: "interactive login is not allowed" };
  const match = request.match(/^(git-[a-z-]+) '?([^'\s]+)'?$/);
  if (!match || !GIT_SERVICES.includes(match[1])) return { ok: false, reason: `only git push and fetch are allowed (got: ${request.slice(0, 80)})` };
  // WS-R7: an argument ending in .git is the mailbox itself; any other is an old-layout root (until WS-S6).
  if (root.endsWith(".git") && !isPlainPath(root)) return { ok: false, reason: "this key's forced command names no valid mailbox" };
  const repo = root.endsWith(".git") ? root : `${root}/${project}.git`;
  const path = match[2].replace(/\/+$/, "");
  if (path !== repo) return { ok: false, reason: `this key may only use ${repo}` };
  return { ok: true, command: `${match[1]} '${repo}'` };
};

const runAsGate = () => {
  // Arguments come from the forced command, written by root: `git-gate <project> <mailbox or root>`. Never from the
  // environment.
  const [project, root] = process.argv.slice(2);
  if (!root?.startsWith("/")) {
    process.stderr.write("factory: refused: the gate needs the mailbox's path\n");
    process.exitCode = 1;
    return;
  }
  const decision = gateDecision(process.env.SSH_ORIGINAL_COMMAND, project, root);
  if (!decision.ok) {
    process.stderr.write(`factory: refused: ${decision.reason}\n`);
    process.exitCode = 1;
    return;
  }
  const result = spawnSync("git-shell", ["-c", decision.command], { stdio: "inherit" });
  process.exitCode = result.status ?? 1;
};

const isRunDirectly = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isRunDirectly) runAsGate();
