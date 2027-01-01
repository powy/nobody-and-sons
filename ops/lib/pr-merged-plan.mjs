// Branches merged on GitHub (spec docs/specs/PRM-pr-and-meetings.md, PRM-S3, PRM-R3's listing, R4, PRM-D14): what each
// branch is, from facts gathered once; the listing's text; the title of a branch sent again. Pure.
import { PR_TITLE_MAX } from "./pr-plan.mjs";

/** The newest of these PRs (GitHub numbers them in order); undefined without one. */
export const newestPr = (prs) => prs.toSorted((a, b) => b.number - a.number)[0];
const latest = (prs, state) => newestPr(prs.filter((pr) => pr.state === state));

/**
 * PRM-R4: one branch's status, or null when it is not listed.
 * @param {{name: string, tipInMain: boolean, onGitHub: boolean, prs: object[], mergedHeadInMain: boolean,
 *   commitsSince: Array<{subject: string, merge?: boolean}>}} facts prs: the project owner's PRs of this branch;
 *   mergedHeadInMain: the latest merged PR's head is in main; commitsSince: <tip> --not main
 */
export const branchStatus = ({ name, tipInMain, onGitHub, prs, mergedHeadInMain, commitsSince }) => {
  // An open PR carries the branch (a follow-up after its merge included): nothing to say here.
  if (prs.some((pr) => pr.state === "OPEN")) return null;
  const merged = latest(prs, "MERGED");
  if (merged && tipInMain) return { kind: "merged", name, pr: merged.number };
  const work = commitsSince.filter((commit) => !commit.merge).map((commit) => commit.subject);
  // FLW-S2: only merges since (the director's refreshes after it was sent): nothing to send, merged.
  if (merged && mergedHeadInMain && work.length === 0) return { kind: "merged", name, pr: merged.number };
  if (merged && mergedHeadInMain) return { kind: "mergedWithWork", name, pr: merged.number, commits: work };
  const closed = latest(prs, "CLOSED");
  if (!merged && closed && !onGitHub) return { kind: "deletedUnmerged", name, pr: closed.number };
  return null;
};

/** PRM-R3: the listing printed after nbs pr --sync. */
export const formatListing = (project, entries) => {
  if (!entries.length) return [`${project}: no branch merged or deleted on GitHub`];
  return entries.flatMap((entry) => {
    if (entry.kind === "merged") return [`${entry.name}: merged (PR #${entry.pr}): nothing new; the VM may delete it`];
    if (entry.kind === "deletedUnmerged") return [`${entry.name}: deleted on GitHub without being merged (PR #${entry.pr}), closed: see whether it holds work to keep`];
    return [
      `${entry.name}: merged (PR #${entry.pr}), ${entry.commits.length} commit${entry.commits.length === 1 ? "" : "s"} since:`,
      ...entry.commits.slice(0, SHOWN).map((subject) => `  - ${subject}`),
      ...(entry.commits.length > SHOWN ? [`  … and ${entry.commits.length - SHOWN} more`] : []),
      `  send them: nbs pr ${project} ${entry.name}`,
    ];
  });
};

const CONTINUED = " (continued)";
const SHOWN = 50;

/** PRM-D14: the title of a branch's new PR after its merge, from the merged PR's title; within GitHub's limit. */
export const continuedTitle = (mergedTitle) => {
  const base = mergedTitle.endsWith(CONTINUED) ? mergedTitle.slice(0, -CONTINUED.length) : mergedTitle;
  // By code points: an emoji is never cut in half (review).
  return `${[...base].slice(0, PR_TITLE_MAX - CONTINUED.length).join("")}${CONTINUED}`;
};
