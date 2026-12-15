// The host side of ADR-0015's bundles (spec docs/specs/PRM-pr-and-meetings.md, PRM-S0, PRM-D11): the root-owned
// wrappers the user runs as factory through sudo (the two bundle wrappers; FLW-R15's retire), their sudoers rule, and
// their arguments. Pure.
import { ENGINE_LINK, FACTORY, FACTORY_HOME, NODE_BIN, WRAPPERS_DIR, usesWorkspaces } from "./layout.mjs";
import { combinePlans, emptyPlan, ownership, planPath } from "./plan.mjs";
import { shellQuote } from "./provision-vm-plan.mjs";
import { RETIRE_WRAPPER } from "./retire-plan.mjs";

/** Each wrapper's path and the engine script it runs. */
export const WRAPPERS = {
  [`${WRAPPERS_DIR}/nbs-take-main`]: "factory-take-main.mjs",
  [`${WRAPPERS_DIR}/nbs-bundle-branches`]: "factory-bundle-branches.mjs",
  // FLW-R15: the mailbox's merged branches deleted (FLW-D17).
  [RETIRE_WRAPPER]: "factory-retire-merged.mjs",
};

/** The sudoers rule's file (read by sudo in name order; 60: after the distribution's). */
export const BUNDLE_SUDOERS = "/etc/sudoers.d/60-nbs-bundles";

// The gate's pattern for a project's name (ops/gate/git-gate.mjs); a user name sudoers takes without quoting.
const PROJECT_NAME = /^[a-z][a-z0-9-]*$/;
const SUDOERS_USER = /^[a-z_][a-z0-9_-]*$/;
// The config's host-name pattern (config.mjs): safe inside single quotes.
const HOST_NAME = /^[a-z0-9][a-z0-9-]*$/;

/**
 * A wrapper's text: exactly one argument (the project), from /, the engine's script with the host's name written in.
 * sudo's rule lists the wrapper without arguments (any): this check is what limits them.
 */
export const wrapperContent = (path, hostName) => {
  if (!HOST_NAME.test(hostName)) throw new Error(`not a host name: ${JSON.stringify(hostName)}`);
  return [
    "#!/bin/sh",
    `# nbs (ADR-0015, PRM-S0): run as ${FACTORY} through sudo by the user; one argument, the project. Managed by install-host.`,
    `[ "$#" -eq 1 ] || { echo "usage: sudo -u ${FACTORY} ${path} <project>" >&2; exit 2; }`,
    "cd / || exit 1",
    // An empty environment: nothing of the caller's (NODE_OPTIONS, GIT_*) reaches factory's node, whatever sudo keeps.
    `exec /usr/bin/env -i PATH=/usr/bin:/bin HOME=${FACTORY_HOME} ${NODE_BIN} ${ENGINE_LINK}/ops/${WRAPPERS[path]} ${shellQuote(hostName)} "$1"`,
    "",
  ].join("\n");
};

/**
 * The sudoers rule: the user runs the wrappers as factory, without a password (FLW-R2, ADR-0025: a timer brings main
 * in unattended; FLW-R15: it retires merged branches); nothing else. The wrappers' own checks are the only limit on
 * their arguments.
 */
export const sudoersContent = (user) =>
  [
    "# nbs (ADR-0015, ADR-0025, FLW-R15): the user runs the mailbox wrappers as factory, no password asked. Managed by install-host.",
    `${user} ALL=(${FACTORY}) NOPASSWD: ${Object.keys(WRAPPERS).join(", ")}`,
    "",
  ].join("\n");

const ROOT_FILE = { kind: "file", owner: "root", group: "root" };

/** A root file written whole: created, replaced when its text differs, put back to its owner and mode otherwise. */
const planRootFile = (desired, observed, replaceType = "replaceFile") => {
  if (!observed) return [{ type: replaceType === "replaceFile" ? "createFile" : replaceType, ...desired }];
  if (observed.text !== desired.content) return [{ type: replaceType, ...desired }];
  const drift = observed.owner !== desired.owner || observed.group !== desired.group || observed.mode !== desired.mode;
  return drift ? [{ type: "fixOwnerMode", path: desired.path, kind: "file", owner: desired.owner, group: desired.group, mode: desired.mode, from: ownership(observed) }] : [];
};

/**
 * PRM-S0: /opt/nbs/bin (root, 755), the wrappers (root, 755) and the sudoers rule (root, 440) for the workspaces
 * root's owner (WS-D10), with the setting.
 * @param {object} config parsed config
 * @param {{workspacesOwner: string|null, visudo: boolean, binDir: object, wrappers: Object<string, object|null>,
 *   sudoers: object|null}} facts binDir as planPath observes it; wrappers and sudoers: {text, owner, group, mode}, or
 *   null when missing
 */
const removeRule = (facts) => (facts.sudoers ? [{ type: "removeFile", path: BUNDLE_SUDOERS }] : []);

/**
 * What this host's /etc/sudoers would do to the rule (ADR-0013: any Linux): ignore it (no includedir of
 * /etc/sudoers.d, Arch's default), or ask for factory's password, which it has none (targetpw or runaspw, openSUSE's).
 * Notes only; nothing when the file can't be read (not root).
 */
export const sudoersMainNotes = (text) => {
  if (typeof text !== "string") return [];
  const active = text.split("\n").filter((line) => !/^\s*#(?!include)/.test(line));
  const includes = active.some((line) => /^\s*[#@]includedir\s+\/etc\/sudoers\.d\/?\s*$/.test(line));
  const otherPassword = active.some((line) => /^\s*Defaults\b/.test(line) && /(^|[\s,])(targetpw|runaspw)\b/.test(line));
  const requireTty = active.some((line) => /^\s*Defaults\b/.test(line) && /(^|[\s,])requiretty\b/.test(line));
  return [
    ...(includes ? [] : [`/etc/sudoers does not read /etc/sudoers.d (no active includedir): ${BUNDLE_SUDOERS} will be ignored and nbs pr refused; add "@includedir /etc/sudoers.d" with visudo`]),
    ...(otherPassword ? ["/etc/sudoers asks for the target account's password (targetpw or runaspw): factory has none, so the bundle wrappers can't be run; remove that default with visudo"] : []),
    // Review of FLW-S1: the timer runs sudo -n with no terminal (FLW-R1).
    ...(requireTty ? ["/etc/sudoers requires a terminal (requiretty): the nbs-sync-main timer can't run the take-main wrapper; remove that default with visudo"] : []),
  ];
};

export const planBundleWrappers = (config, facts) => {
  // Without the setting no rule stays behind (review, PRM-S0): it was only ever for the workspaces' owner.
  if (!usesWorkspaces(config)) return { ...emptyPlan(), actions: removeRule(facts) };
  if (!facts.visudo) return { ...emptyPlan(), stops: ["visudo is missing (sudo's own checker): install sudo, then run again"] };
  const folder = planPath({ path: WRAPPERS_DIR, kind: "dir", owner: "root", group: "root", mode: 0o755 }, facts.binDir ?? { exists: false });
  const wrappers = Object.keys(WRAPPERS).flatMap((path) => planRootFile({ path, ...ROOT_FILE, mode: 0o755, content: wrapperContent(path, config.hostName) }, facts.wrappers[path] ?? null));
  const user = facts.workspacesOwner;
  if (!user || user === "root" || !SUDOERS_USER.test(user)) {
    return combinePlans(folder, {
      ...emptyPlan(),
      actions: [...wrappers, ...removeRule(facts)],
      notes: [`no sudoers rule for the bundle wrappers: ${config.root} must be owned by your own account (${user ?? "it can't be read"}), the one nbs pr runs as`],
    });
  }
  // The rule is root-only (440): without root its text is unknown, never a reason to rewrite it.
  if (facts.sudoers && facts.sudoers.text === undefined) {
    return combinePlans(folder, { ...emptyPlan(), actions: wrappers, notes: [`${BUNDLE_SUDOERS}: cannot be checked without root`, ...sudoersMainNotes(facts.sudoersMain)] });
  }
  const rule = planRootFile({ path: BUNDLE_SUDOERS, ...ROOT_FILE, mode: 0o440, content: sudoersContent(user) }, facts.sudoers ?? null, "installSudoers");
  return combinePlans(folder, { ...emptyPlan(), actions: [...wrappers, ...rule], notes: sudoersMainNotes(facts.sudoersMain) });
};

/**
 * A wrapper's arguments (ADR-0015): this host's name (written in by install-host), then one declared project of the
 * gate's pattern, on a host with the setting. Every path is then built from the root-owned config (pure).
 */
export const parseWrapperArgs = (args, config) => {
  if (args.length !== 2) return { ok: false, error: "expected the host's name and one project" };
  const [host, project] = args;
  if (host !== config.hostName) return { ok: false, error: `this wrapper was installed for host ${host}, not ${config.hostName}: run install-host again` };
  if (!PROJECT_NAME.test(project)) return { ok: false, error: `not a project name: ${JSON.stringify(project)}` };
  if (!config.projects.some((candidate) => candidate.name === project)) return { ok: false, error: `${project} is not declared in the installed engine's host file (${ENGINE_LINK}/config/hosts/${config.hostName}.json): run nbs factory update` };
  if (!usesWorkspaces(config)) return { ok: false, error: "layout is not split: the bundles live in exchange/<project>/ (ADR-0015)" };
  return { ok: true, project };
};
