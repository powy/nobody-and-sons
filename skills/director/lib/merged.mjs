// Whether work reached the mailbox's main while something else ran (spec docs/specs/FLW-follow-main-and-corrections.md,
// FLW-D12): I/O, shared by the loop and the full check it watches (CHK-D8).
import { git } from "./git.mjs";

/** Whether commit `tip` holds commit `ancestor`, in this checkout. */
export const contains = (checkout, ancestor, tip) => git(checkout, "merge-base", "--is-ancestor", ancestor, tip).status === 0;

/** FLW-D12: whether main holds one of a branch's `tips` (its work tip, its tip), the mailbox fetched first. */
export const mergedNow = (checkout, tips) => {
  git(checkout, "fetch", "-q", "origin");
  return tips.some((tip) => contains(checkout, tip, "origin/main"));
};
