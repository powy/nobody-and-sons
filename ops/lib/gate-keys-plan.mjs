// Pure core of rewrite-gate-keys (spec docs/specs/WS-workspaces.md, WS-R7, WS-S5b; LAY-R8, LAY-S5a): the move to the
// split layout moves each VM's forced command from the old root (--from) to its project's mailbox. Only the exact line authorize-vm wrote is rewritten;
// anything else naming a declared project stops the run (authorize-vm never rewrites a line: that stays).
import { isPlainPath } from "../gate/git-gate.mjs";
import { AUTHORIZED_KEYS, FACTORY, usesWorkspaces } from "./layout.mjs";
import { NOT_SPLIT } from "./move-workspace-plan.mjs";
import { fromStops } from "./moved-record.ts";
import { emptyPlan } from "./plan.mjs";
import { authorizedKeyLine, gateTarget } from "./vm-access-plan.mjs";

// The key part of a line authorize-vm wrote: one ed25519 public key with at most one comment word (as VM-R4 checks).
const ED25519_KEY = /^ssh-ed25519 [A-Za-z0-9+/]+={0,2}( [A-Za-z0-9@._:-]+)?$/;

/** Most bytes rewrite-gate-keys reads of authorized_keys (as factory): a longer file stops, never written back cut short. */
export const KEYS_READ_MAX_BYTES = 256 * 1024;

const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));

/** One line's fate: kept as it is, rewritten, or a stop (pure). */
const rewriteLine = (config, from, raw) => {
  const line = raw.trim();
  // A comment is kept as it is, as authorize-vm ignores it.
  if (line.startsWith("#")) return { line: raw };
  const project = config.projects.find((candidate) => line.includes(`command="git-gate ${candidate.name} `));
  if (!project) return { line: raw };
  const mailbox = gateTarget(config, project.name);
  const keyOf = (target) => {
    const prefix = authorizedKeyLine(project.name, target, "");
    const key = line.startsWith(prefix) ? line.slice(prefix.length) : null;
    return key !== null && ED25519_KEY.test(key) ? key : null;
  };
  if (keyOf(mailbox)) return { line: raw };
  const key = keyOf(from);
  if (key) return { line: authorizedKeyLine(project.name, mailbox, key) };
  return { stop: `${AUTHORIZED_KEYS} has a line for ${project.name} that is not the one authorize-vm wrote: fix it by hand, then run again` };
};

/**
 * WS-R7: the rewrite of factory's authorized_keys, written whole and renamed into place (pure).
 * @param {object} config parsed config (with the split layout)
 * @param {{from: string, authorizedKeys: string|null|undefined, sshDir: object}} facts from: the old root (--from); authorizedKeys null when missing,
 *   undefined when it can't be read (without root); sshDir, keysFile: observePath of factory's .ssh and authorized_keys;
 *   keysTooLong: the file is longer than KEYS_READ_MAX_BYTES; dryRun: a dry run (unreadable: a note, not a stop)
 */
export const planRewriteGateKeys = (config, facts) => {
  if (!usesWorkspaces(config)) return { ...emptyPlan(), stops: [NOT_SPLIT] };
  const wrongFrom = fromStops(config, facts.from);
  if (wrongFrom.length) return { ...emptyPlan(), stops: wrongFrom };
  // Test-host run of the LAY-S5a review: a file factory's .ssh hides from the user is unreadable, not missing.
  const unreadable = facts.authorizedKeys === undefined || Boolean(facts.sshDir?.unreadable) || Boolean(facts.keysFile?.unreadable);
  // migrate-layout's dry run runs every step as the user: it goes through, saying what it couldn't check.
  if (unreadable && facts.dryRun) return { ...emptyPlan(), notes: [`${AUTHORIZED_KEYS} can't be read without root: the forced commands' rewrite is not checked (sudo "$(mise which node)" ops/rewrite-gate-keys.mjs --from ${facts.from} --dry-run shows it)`] };
  const early = [
    ...(facts.sshDir?.exists && facts.sshDir.kind !== "dir" ? [`${parentOf(AUTHORIZED_KEYS)} is not a folder (${facts.sshDir.kind}): check it by hand`] : []),
    // Root writes the file's content back: only into a plain file, never through a link factory put there.
    ...(facts.keysFile?.exists && facts.keysFile.kind !== "file" ? [`${AUTHORIZED_KEYS} is not a plain file (${facts.keysFile.kind}): check it by hand`] : []),
    ...(facts.keysTooLong ? [`${AUTHORIZED_KEYS} is longer than ${KEYS_READ_MAX_BYTES} bytes: check it by hand`] : []),
    ...(facts.authorizedKeys === null && !unreadable ? [`${AUTHORIZED_KEYS} is missing: run install-host first`] : []),
    ...(unreadable ? [`${AUTHORIZED_KEYS} can't be read without root: run with sudo`] : []),
    // WS-R7: never write a line the gate would refuse.
    ...config.projects.map((project) => gateTarget(config, project.name)).filter((mailbox) => !isPlainPath(mailbox)).map((mailbox) => `the mailbox ${mailbox} can't be written in a forced command (letters, digits, / . _ - only; no folder name starting with a dot)`),
  ];
  if (early.length) return { ...emptyPlan(), stops: early };
  const results = facts.authorizedKeys.split("\n").map((raw) => rewriteLine(config, facts.from, raw));
  const stops = [...new Set(results.filter((result) => result.stop).map((result) => result.stop))];
  if (stops.length) return { ...emptyPlan(), stops };
  const content = results.map((result) => result.line).join("\n");
  if (content === facts.authorizedKeys) return emptyPlan();
  return { ...emptyPlan(), actions: [{ type: "replaceFile", path: AUTHORIZED_KEYS, kind: "file", owner: FACTORY, group: FACTORY, mode: 0o600, content }] };
};
