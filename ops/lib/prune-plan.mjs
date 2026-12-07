// Pure core of ops/prune.mjs (spec docs/specs/PRN-pruning.md): its command line, the plans of its targets composed
// into one, the guard on what may be removed (PRN-R10), and the report (PRN-R7).

/** The targets prune knows, in the order it runs them (PRN-R2). */
export const TARGETS = ["base-images"];

/** prune's command line (PRN-R2). */
export const parsePruneArgs = (args) => {
  throw new Error("not implemented");
};

/**
 * One plan from the targets' plans (PRN-R2, PRN-R10): a target whose plan stops, or removes a path outside its own
 * folder, is not pruned and fails the run; the others go on.
 * @param {{target: string, plan: object, allowedDirs: string[], forbiddenDirs: string[]}[]} results
 */
export const composePrune = (results) => {
  throw new Error("not implemented");
};

/** The folders prune never removes anything in (PRN-R10): the factory's root (its archive inside) and the personal logs. */
export const forbiddenFolders = (config, home) => {
  throw new Error("not implemented");
};

/**
 * The report of one run (PRN-R7).
 * @param {{at: Date, dryRun: boolean, results: object[], done: object[], applyError: string|null,
 *   disks: {path: string, totalBytes: number, usedBytes: number, freeBytes: number}[]}} run done: the removals that
 *   actually went, in order
 */
export const pruneReport = ({ at, dryRun, results, done, applyError, disks }) => {
  throw new Error("not implemented");
};

/** The user's state folder: $XDG_STATE_HOME when absolute, else ~/.local/state (the interface's rule, UI-R10). */
export const stateFolder = (env, home) => {
  throw new Error("not implemented");
};
