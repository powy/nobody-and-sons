// FLW-S8: merged branches retired from the mailbox (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15,
// FLW-D17). Pure.
import { FACTORY, WRAPPERS_DIR } from "./layout.mjs";
import { shellLine } from "./nbs-steps.mjs";
import { refreshOnly } from "./pr-follow-plan.mjs";

/** The most commits beyond main judged per branch (as FLW-S7: each costs a few git runs). */
export const RETIRE_MAX_ADDED = 200;
export const RETIRE_WRAPPER = `${WRAPPERS_DIR}/nbs-retire-merged`;

/**
 * FLW-D17: null when a mailbox branch may be retired (its tip in main, or only clean merges beyond it: nothing main
 * lacks), else why it is kept. `commits`: those beyond main, as FLW-D15 judges them; `count`: how many there are.
 */
export const retireVerdict = ({ inMain, count, commits }) => {
  if (inMain) return null;
  if (count > RETIRE_MAX_ADDED) return `it has ${count} commits beyond main, more than the ${RETIRE_MAX_ADDED} judged`;
  return refreshOnly(commits);
};

const RETIRED_LINE = /^retired (\S+) ([0-9a-f]{12})$/;

/** The wrapper's output (`retired <branch> <sha12>` lines) as the timer says it; any other line dropped. */
export const retiredLines = (project, stdout) =>
  String(stdout)
    .split("\n")
    .map((line) => line.match(RETIRED_LINE))
    .filter(Boolean)
    .map(([, branch, sha]) => `${project}: ${branch} retired from the mailbox (merged, ${sha})`);

/** The wrapper's command, unattended (ADR-0025: no password). */
export const retireWords = (project) => ["sudo", "-n", "-u", FACTORY, RETIRE_WRAPPER, project];

/** What the dry run says of the step. */
export const retireDryRunLines = (project) => [
  `+ ${shellLine(retireWords(project))} (the mailbox's branches merged into main, or holding only clean merges beyond it, deleted; GitHub's untouched)`,
];
