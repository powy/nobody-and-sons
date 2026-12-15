// FLW-S8: merged branches retired from the mailbox (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R15,
// FLW-D17). Pure.
const todo = () => {
  throw new Error("FLW-S8: not built yet");
};

/** FLW-D17: null when a mailbox branch may be retired, else why it is kept. */
export const retireVerdict = (_facts) => todo();
/** The wrapper's output (`retired <branch> <sha12>` lines) as the timer says it. */
export const retiredLines = (_project, _stdout) => todo();
/** The wrapper's command, unattended. */
export const retireWords = (_project) => todo();
/** What the dry run says of the step. */
export const retireDryRunLines = (_project) => todo();
