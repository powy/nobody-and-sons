// Whether work reached the mailbox's main (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-D12): I/O, shared by
// the loop, the full check it watches (CHK-D8) and the check of a roadmap folder (CUT-Q19).
import { git } from "./git.mjs";
import { workTipOf } from "./follow.mjs";
import { isRetired } from "./retire.mjs";

/** Whether commit `tip` holds commit `ancestor`, in this checkout. */
export const contains = (checkout, ancestor, tip) => git(checkout, "merge-base", "--is-ancestor", ancestor, tip).status === 0;

/** A fetch that changes nothing but what it was asked for: FETCH_HEAD is left alone, and no gc starts. Beside a session in the same repository, and in a dry run. */
export const SIDE_EFFECT_FREE_FETCH = ["--no-write-fetch-head", "--no-auto-maintenance"];

/** FLW-D12: whether main holds one of a branch's `tips` (its work tip, its tip), the mailbox fetched first; sessions may work in the checkout (CHK-D10). */
export const mergedNow = (checkout, tips) => {
  git(checkout, "fetch", "-q", ...SIDE_EFFECT_FREE_FETCH, "origin");
  return tips.some((tip) => contains(checkout, tip, "origin/main"));
};

/**
 * DIR-R4: the ids of the done tasks whose branch the mailbox's main contains (fetched first, unless `fetch` is false).
 * FLW-S2: or the tip of its own work: a branch refreshed after it was sent, merged at that earlier tip, is merged too.
 */
export const mergedTasks = (checkout, tasks, { fetch, main = "origin/main" }) => {
  if (fetch) git(checkout, "fetch", "-q", "origin");
  const inMain = (commit) => contains(checkout, commit, main);
  return new Set(
    Object.values(tasks)
      .filter((task) => task.state === "done")
      // FLW-R15: a retired task is merged for good: no git check.
      .filter((task) => isRetired(task) || inMain(`origin/${task.branch}`) || (workTipOf(task) !== undefined && inMain(workTipOf(task))))
      .map((task) => task.id),
  );
};
