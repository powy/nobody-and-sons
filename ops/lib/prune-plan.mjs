// Pure core of ops/prune.mjs (spec docs/specs/PRN-pruning.md): its command line, the plans of its targets composed
// into one, the guard on what may be removed (PRN-R10), and the report (PRN-R7).
import { isAbsolute, join, normalize } from "node:path";
import { parseArgs } from "node:util";
import { emptyPlan, gib } from "./plan.mjs";
import { factoryPaths, instanceFolder, splitFolders, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { parseRecord } from "./moved-record.ts";

/** The targets prune knows, in the order it runs them (PRN-R2). */
export const TARGETS = ["base-images", "ui-runs", "removed-vms"];

/** The actions that remove files: each has the paths it removes and their bytes. */
const REMOVALS = new Set(["removeImageFiles", "removeRunLogs"]);
export const isRemoval = (action) => REMOVALS.has(action.type);

/** prune's command line (PRN-R2). */
export const parsePruneArgs = (args) => {
  try {
    const { values } = parseArgs({
      args,
      options: { host: { type: "string" }, "dry-run": { type: "boolean" }, only: { type: "string", multiple: true }, help: { type: "boolean", short: "h" } },
    });
    const unknown = (values.only ?? []).filter((target) => !TARGETS.includes(target));
    if (unknown.length) return { ok: false, error: `unknown target ${unknown.join(", ")}: ${TARGETS.join(", ")}` };
    const only = values.only?.length ? TARGETS.filter((target) => values.only.includes(target)) : TARGETS;
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]), only, help: Boolean(values.help) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/** True when `path` is `dir` or inside it (both absolute, normalized). */
const within = (path, dir) => path === dir || path.startsWith(`${dir}/`);

/** True when `path` is a direct child of `dir` (no `..`, no subfolder). */
const childOf = (path, dir) => normalize(path) === path && path.startsWith(`${dir}/`) && !path.slice(dir.length + 1).includes("/");

// PRN-R10: why a target's plan may not run, whatever produced it.
const refusals = ({ plan, allowedDirs, forbiddenDirs }) => [
  ...allowedDirs.flatMap((dir) =>
    forbiddenDirs
      .filter((forbidden) => within(dir, forbidden) || within(forbidden, dir))
      .map((forbidden) => `its folder ${dir} ${dir === forbidden ? "is" : within(dir, forbidden) ? "is inside" : "holds"} ${forbidden}`),
  ),
  ...plan.actions
    .filter(isRemoval)
    .flatMap((action) => action.paths)
    .filter((path) => !isAbsolute(path) || !allowedDirs.some((dir) => childOf(path, dir)))
    .map((path) => `refusing to remove ${path}: outside ${allowedDirs.join(", ")}`),
];

const prefixed = (target, lines) => lines.map((line) => `${target}: ${line}`);

/**
 * One plan from the targets' plans (PRN-R2, PRN-R10): a target whose plan stops, or removes a path outside its own
 * folder, is not pruned and fails the run; the others go on.
 * @param {{target: string, plan: object, allowedDirs: string[], forbiddenDirs: string[]}[]} results
 */
export const composePrune = (results) => {
  const judged = results.map((result) => ({ ...result, notPruned: [...result.plan.stops, ...refusals(result)] }));
  const pruned = judged.filter((result) => result.notPruned.length === 0);
  const freedBytes = pruned.reduce((sum, result) => sum + result.plan.freedBytes, 0);
  return {
    ...emptyPlan(),
    actions: pruned.flatMap((result) => result.plan.actions),
    notes: [
      ...judged.flatMap((result) => (result.notPruned.length ? prefixed(result.target, result.notPruned.map((reason) => `not pruned: ${reason}`)) : prefixed(result.target, result.plan.notes))),
      ...(freedBytes ? [`in total, pruning frees about ${gib(freedBytes)}`] : []),
    ],
    failed: judged.filter((result) => result.notPruned.length).map((result) => result.target),
    freedBytes,
  };
};

/** PRN-R3: a real run holds the pool's lock only when it prunes the pool (base images); run logs aren't in it. */
export const needsPoolLock = (only) => only.includes("base-images");

/**
 * The folders prune never removes anything in (PRN-R10): the factory's root (its archive inside) and the personal logs;
 * with the split layout (LAY-R2, WS-S4), exchange/ (the state, the mailboxes, the logs), each project's workspace and
 * the instance's sources/ and data/, never the factory root itself, which holds vms/, the instance's pool prune works on;
 * after the move (LAY-R8, D8), the old root, which holds the raw logs' left copies.
 * @param {string|null} [movedFrom] the old root the move's record names (oldRootGuard), null without a record
 */
export const forbiddenFolders = (config, home, movedFrom = null) =>
  usesWorkspaces(config)
    ? [
        ...(movedFrom ? [movedFrom] : []),
        splitFolders(config.root).exchange,
        factoryPaths(config).state,
        join(home, ".agent-workflow"),
        ...(config.projects ?? []).map(({ name }) => workspacePaths(config, name).workspace),
        `${instanceFolder(config)}/sources`,
        `${instanceFolder(config)}/data`,
      ]
    : [config.root, join(home, ".agent-workflow")];

/**
 * LAY-D8 (review of the LAY-S5a tests, m1): the old root from the move's record text: none without a record; a record
 * that exists but can't be read stops prune before any target (never fails open). A record without `moved` is one.
 * @param {string|null} text
 * @returns {{ok: true, from: string|null} | {ok: false, reason: string}}
 */
export const oldRootGuard = (text) => {
  const record = parseRecord(text);
  if (record === null) return { ok: true, from: null };
  if (record === "unreadable") return { ok: false, reason: "the move's record moved-from.json can't be read (not {\"from\": <old root>, \"moved\": [...]}): fix it or remove it, then run prune again" };
  return { ok: true, from: record.from };
};

const removalsOf = (plan) => plan.actions.filter(isRemoval);
const entry = ({ stamp, paths, bytes }) => (stamp === undefined ? { paths, bytes } : { stamp, paths, bytes });
const bytesOf = (removals) => removals.reduce((sum, removal) => sum + removal.bytes, 0);

/**
 * The report of one run (PRN-R7).
 * @param {{at: Date, dryRun: boolean, results: object[], done: object[], applyError: string|null,
 *   disks: {path: string, totalBytes: number, usedBytes: number, freeBytes: number}[]}} run done: the removals that
 *   actually went, in order
 */
export const pruneReport = ({ at, dryRun, results, done, applyError, disks }) => {
  const targets = Object.fromEntries(
    results.map((result) => {
      const notPruned = [...result.plan.stops, ...refusals(result)];
      const planned = notPruned.length ? [] : removalsOf(result.plan);
      const removed = planned.filter((removal) => done.includes(removal));
      return [
        result.target,
        {
          planned: planned.map(entry),
          removed: removed.map(entry),
          kept: notPruned.length ? [] : result.plan.notes.filter((note) => note.startsWith("kept ")),
          plannedBytes: bytesOf(planned),
          freedBytes: bytesOf(removed),
          notPruned,
        },
      ];
    }),
  );
  const all = Object.values(targets);
  return {
    at: at.toISOString(),
    dryRun,
    failed: Boolean(applyError) || all.some((target) => target.notPruned.length > 0),
    applyError,
    targets,
    plannedBytes: all.reduce((sum, target) => sum + target.plannedBytes, 0),
    freedBytes: all.reduce((sum, target) => sum + target.freedBytes, 0),
    disks,
  };
};

/** The report of a real run stopped before any target, the pool's lock held or not taken (PRN-R7, review M4). */
export const refusedReport = ({ at, dryRun, reason }) => ({
  at: at.toISOString(),
  dryRun,
  failed: true,
  applyError: null,
  refused: reason,
  targets: {},
  plannedBytes: 0,
  freedBytes: 0,
  disks: [],
});

/** The user's state folder: $XDG_STATE_HOME when absolute, else ~/.local/state (the interface's rule, UI-R10). */
export const stateFolder = (env, home) => (env.XDG_STATE_HOME && isAbsolute(env.XDG_STATE_HOME) ? env.XDG_STATE_HOME : join(home, ".local", "state"));
