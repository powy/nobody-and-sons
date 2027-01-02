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

/** FLW-D16: what a merge with exactly the director's message merges: { base, branch }; null for any other message. */
const mergeNamed = (raw) => {
  const named = parseCommit(raw)?.message.match(/^Merge branch '([^'\n]+)' into ([^\n]+)\n$/);
  return named ? { base: named[1], branch: named[2] } : null;
};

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
  const named = mergeNamed(raw);
  if (named === null || named.branch !== branch || !bases.has(named.base)) return `${short(sha)}'s message isn't the director's "Merge branch '<base>' into ${branch}"`;
  const people = lines.filter((line) => line.key === "author" || line.key === "committer").map((line) => identityOf(line.value));
  if (people.some((person) => person !== identity)) return `${short(sha)} is not by ${identity}, who made the commit sent to GitHub`;
  return null;
};

/** FLW-D24: the other branch (one of `bases`) a resolution was made on, which this branch has to wait for; else null. */
export const resolvedElsewhere = ({ raw, branch, bases }) => {
  const named = mergeNamed(raw);
  return named !== null && named.branch !== branch && bases.has(named.branch) ? named.branch : null;
};

/** The files named in a held resolution's reason. */
const OTHERS_SHOWN = 5;

/**
 * FLW-D15 (amended 2026-12-26), FLW-D24: why a merge in the director's form (directorForm) that resolved a conflict isn't
 * sent, or null when only its check is left to look at (recordProblem): its first parent is GitHub's tip of the branch,
 * its second is in GitHub's tip of the base it names, main or a branch it shares unmerged work with, and it changed only the
 * files in conflict, at least one.
 * @param {{raw: string, parents: string[], onGitHub: string, files: string[], others: string[], inBase: (sha: string, base: string) => boolean, sharesUnmerged: (base: string) => boolean}} facts
 */
export const resolutionProblem = ({ raw, parents: [first, second], onGitHub, files, others, inBase, sharesUnmerged }) => {
  if (first !== onGitHub) return `its first parent isn't GitHub's ${short(onGitHub)}`;
  const { base } = mergeNamed(raw);
  if (base !== "main" && !sharesUnmerged(base)) return `${base} is neither main nor a branch it shares unmerged commits with`;
  if (!inBase(second, base)) return `its second parent isn't in GitHub's ${base}`;
  const more = others.length > OTHERS_SHOWN ? ` and ${others.length - OTHERS_SHOWN} more` : "";
  if (others.length) return `it also changes ${others.slice(0, OTHERS_SHOWN).join(", ")}${more}, not in conflict`;
  // git merge-tree may name none (some renamed folders): nothing to tell the user, so the user sends it.
  return files.length ? null : "git names no file in conflict";
};

/**
 * FLW-D15 (amended 2026-12-26): why the branch's checks record (readChecksRecord's) doesn't let a resolution go, or null
 * when it is a full pass, or that of documents only, that names this very tip.
 */
export const recordProblem = (tip, record) => {
  if (!record) return "no checks record for the branch in the hourly copy";
  if (record.error) return record.error;
  if (record.sha !== tip) return `its checks record is for ${short(record.sha)}, not this tip`;
  if (record.result !== "pass") return "its check failed at this tip";
  // REV-R3, CHK-R6: a project without a check command, or the light check of a refresh, proves too little; documents only need no more (CHK-D13).
  if (record.kind === "none" || (record.level !== "full" && record.level !== "documents")) return "no full check has passed at this tip yet";
  return null;
};

/** FLW-D15: a resolution held: what it is, and why it isn't sent. */
export const resolutionHeld = (content, why) => `${content}, not sent by the timer: ${why}`;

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

/** FLW-R14: the dry run's steps; sendResolutions: the host's follow.sendResolutions (FLW-D15). */
export const followDryRunLines = (project, { sendResolutions = false } = {}) => [
  `then the branches on GitHub follow their mailbox tip, for the director's merges only (FLW-R14):`,
  `+ ${shellLine(["git", "ls-remote", "origin", "refs/heads/*"])} (origin's push URL, checked as the project's repo; nothing more when every branch is in main)`,
  `+ ${shellLine(["sudo", "-n", "-u", FACTORY, `${WRAPPERS_DIR}/nbs-bundle-branches`, project])} (a fresh branches.bundle into the staging repo)`,
  "each branch whose mailbox tip moved: every added commit must be a two-parent merge equal to git merge-tree --write-tree of its parents",
  ...(sendResolutions ? ["or a resolved conflict of the director's, once the hourly copy holds a full check passed at that tip (FLW-D15)"] : []),
  `+ ${shellLine(["git", "push", "<origin>", "<tip>:refs/heads/<branch>"])} (from the staging repo, a fast-forward)`,
];
