// FLW-S7: open PRs follow their branch, for the director's refreshes only (spec
// docs/specs/FLW-follow-main-and-corrections.md, FLW-R14, FLW-D13, FLW-D15). Pure.
import { FACTORY, WRAPPERS_DIR } from "./layout.mjs";
import { shellLine } from "./nbs-steps.mjs";

export const short = (sha) => sha.slice(0, 12);

/** FLW-D15: the most commits beyond what is known judged per branch (each costs a few git runs): S7 and S8 alike. */
export const MAX_JUDGED = 200;

/** A commit object's text (git cat-file commit) as its header lines and its message; null when it has no blank line. */
const parseCommit = (raw) => {
  const end = raw.indexOf("\n\n");
  if (end === -1) return null;
  return { headers: raw.slice(0, end).split("\n"), message: raw.slice(end + 2) };
};

/** An author or committer header's value without its date: "Name <email>". */
export const identityOf = (value) => value.replace(/ [0-9]+ [+-][0-9]{4}$/, "");

const header = (line) => {
  const space = line.indexOf(" ");
  return space <= 0 ? { key: "", value: line } : { key: line.slice(0, space), value: line.slice(space + 1) };
};

/**
 * FLW-D16 (by: user): why an added commit isn't in the director's exact form, or null when it is: its headers exactly
 * tree, parent, parent, author, committer (no signature, no encoding, nothing continued); its message exactly
 * "Merge branch '<base>' into <branch>" and one newline, the base one of `bases`; its author and committer `identity`
 * (the committer of the branch's tip on GitHub, which the user sent), dates aside. No text the VM chose reaches GitHub.
 */
export const directorForm = ({ sha, raw, branch, bases, identity }) => {
  const commit = parseCommit(raw);
  if (commit === null) return `${short(sha)} can't be read as a commit`;
  const lines = commit.headers.map(header);
  if (lines.map((line) => line.key).join(" ") !== "tree parent parent author committer") return `${short(sha)} has headers other than the director's merges have`;
  const base = commit.message.match(/^Merge branch '([^'\n]+)' into ([^\n]+)\n$/);
  if (!base || base[2] !== branch || !bases.has(base[1])) return `${short(sha)}'s message isn't the director's "Merge branch '<base>' into ${branch}"`;
  const people = lines.filter((line) => line.key === "author" || line.key === "committer").map((line) => identityOf(line.value));
  if (people.some((person) => person !== identity)) return `${short(sha)} is not by ${identity}, who made the commit sent to GitHub`;
  return null;
};

/**
 * FLW-R14 (by: user): the held branches to say now, those whose tip wasn't held before (`previous`: branch → tip held
 * at the last run), and what to remember: each held branch's tip.
 */
export const newlyHeld = (previous, held) => ({
  say: held.filter(({ branch, tip }) => previous[branch] !== tip),
  remember: Object.fromEntries(held.map(({ branch, tip }) => [branch, tip])),
});

/**
 * FLW-R14: the branches on GitHub and in the mailbox at different commits, main and merged branches left out (a
 * branch on GitHub whose tip isn't in main stands for its open PR, FLW-D15). Sorted, so runs say them in one order.
 */
export const followCandidates = ({ github, mailbox, merged }) =>
  [...github.keys()]
    .filter((branch) => branch !== "main" && !merged.has(branch))
    .filter((branch) => mailbox.has(branch) && mailbox.get(branch) !== github.get(branch))
    .sort();

/**
 * Why one added commit isn't a refresh, or null when it is: a two-parent merge, clean, adding nothing of its own.
 * Security (ADR-0025's amendment): it also decides what factory's nbs-retire-merged deletes (FLW-S8).
 */
const notRefresh = ({ sha, parents, tree, mergedTree }) => {
  if (parents.length < 2) return `${short(sha)} is not a merge: new work`;
  if (parents.length > 2) return `${short(sha)} merges ${parents.length} parents`;
  if (mergedTree === null) return `${short(sha)} resolved a conflict`;
  if (mergedTree !== tree) return `${short(sha)} changes more than the merge of its parents`;
  return null;
};

/**
 * FLW-R14, FLW-D15: null when every commit the mailbox's tip adds is a two-parent merge whose tree is the clean merge
 * of its parents (mergedTree: git merge-tree's tree, null on a conflict); else why not, naming the first offending
 * commit. Content GitHub hasn't seen can't pass: each added commit is only a merge of what is already there.
 */
export const refreshOnly = (commits) => commits.map(notRefresh).find((reason) => reason !== null) ?? null;

/** FLW-R14: the run's lines: each branch brought up to date; held ones only when verbose (the dry run). */
export const followLines = (project, { pushed, held }, { verbose }) => [
  ...pushed.map(({ branch, tip }) => `${project}: ${branch} on GitHub brought up to ${short(tip)} (only the director's merges)`),
  ...(verbose ? held.map(({ branch, reason }) => `${project}: ${branch} not brought up to date: ${reason}; send it with nbs pr ${project} ${branch}`) : []),
];

/** FLW-R14: the dry run's steps. */
export const followDryRunLines = (project) => [
  `then the branches on GitHub follow their mailbox tip, for the director's merges only (FLW-R14):`,
  `+ ${shellLine(["git", "ls-remote", "origin", "refs/heads/*"])} (origin's push URL, checked as the project's repo; nothing more when every branch is in main)`,
  `+ ${shellLine(["sudo", "-n", "-u", FACTORY, `${WRAPPERS_DIR}/nbs-bundle-branches`, project])} (a fresh branches.bundle into the staging repo)`,
  "each branch whose mailbox tip moved: every added commit must be a two-parent merge equal to git merge-tree --write-tree of its parents",
  `+ ${shellLine(["git", "push", "<origin>", "<tip>:refs/heads/<branch>"])} (from the staging repo, a fast-forward)`,
];
