// nbs pr (spec docs/specs/PRM-pr-and-meetings.md, PRM-S1, PRM-R1, R2, R9, PRM-D12): the pure parts: which branch, the
// PR's title and body, the staging repo's mirror of the bundle, the commands. Pure.
import { BRANCH_TYPES } from "../hooks/pre-receive.mjs";
import { FACTORY, checkoutPath, workspacePaths } from "./layout.mjs";
import { WRAPPERS } from "./bundle-wrappers.mjs";
import { shellLine } from "./nbs-steps.mjs";

// The gate's pattern (ops/hooks/pre-receive.mjs), without refs/heads/.
const BRANCH = new RegExp(`^(${BRANCH_TYPES.join("|")})/[a-z0-9][a-z0-9.-]*$`);

/** Why nbs pr refuses this branch name, or null: only a branch the gate accepts can be in the mailbox. */
export const branchRefusal = (branch) =>
  BRANCH.test(branch) && !branch.includes("..") ? null : `not a branch the gate accepts: ${JSON.stringify(branch)} (<type>/<slug>, type: ${BRANCH_TYPES.join(", ")})`;

/**
 * PRM-R2: the subject of the branch's first commit (oldest first) of the form <type>(<scope>)!: … with the branch's
 * type; null when none.
 * @param {string} branch
 * @param {Array<{subject: string, merge?: boolean}>} commits oldest first; merge: more than one parent
 */
export const prTitle = (branch, commits) => {
  const type = branch.split("/")[0];
  const form = new RegExp(`^${type}(\\([^()\\s]+\\))?!?: \\S`);
  return commits.filter((commit) => !commit.merge).map((commit) => commit.subject).find((subject) => form.test(subject)) ?? null;
};

/** PRM-R2, PRM-D12: the branch's one added report, else the list of its commits without the merge commits. */
export const prBody = ({ reports, commits }) =>
  reports.length === 1
    ? reports[0].text
    : commits
        .filter((commit) => !commit.merge)
        .map((commit) => `- ${commit.subject}\n`)
        .join("");

/**
 * PRM-D12: the staging repo mirrors the bundle's branches: the update-ref --stdin lines (each with its old value),
 * branches only, in name order: moved, created, then deleted.
 * @param {Map<string, string>} bundleRefs ref → oid, from the bundle's header
 * @param {Map<string, string>} stagingRefs ref → oid, the staging repo's branches
 */
export const stagingUpdates = (bundleRefs, stagingRefs) => {
  const heads = [...bundleRefs].filter(([name]) => name.startsWith("refs/heads/")).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const moved = heads.filter(([name, oid]) => stagingRefs.has(name) && stagingRefs.get(name) !== oid).map(([name, oid]) => `update ${name} ${oid} ${stagingRefs.get(name)}`);
  const created = heads.filter(([name]) => !stagingRefs.has(name)).map(([name, oid]) => `create ${name} ${oid}`);
  const deleted = [...stagingRefs]
    .filter(([name]) => name.startsWith("refs/heads/") && !bundleRefs.has(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([name, oid]) => `delete ${name} ${oid}`);
  return [...moved, ...created, ...deleted];
};

/** PRM-R2: gh pr create, its body read from stdin. */
export const ghCreateWords = (branch, title, base = "main") => ["gh", "pr", "create", "--base", base, "--head", branch, "--title", title, "--body-file", "-"];

/** The push of the branch to GitHub: fast-forward only, never forced. */
export const pushWords = (branch, commit) => {
  // Review: an empty source would make the refspec a delete (":refs/heads/<b>"): only a full id or the branch itself.
  if (commit !== undefined && !isOid(commit)) throw new Error(`not a commit id: ${JSON.stringify(commit)}`);
  return ["git", "push", "origin", `${commit ?? `refs/heads/${branch}`}:refs/heads/${branch}`];
};

/** PRM-R9: what nbs pr runs, in order, as lines to read (the dry run). */
export const prDryRunLines = (config, project, branch) => {
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const bundleWrapper = Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-bundle-branches"));
  return [
    shellLine(["sudo", "-u", FACTORY, bundleWrapper, project]),
    `read ${paths.branchesBundle} (a regular file of ${FACTORY}'s, never through a link)`,
    `${shellLine(["git", "init", "--bare", paths.staging])} (when missing)`,
    `${shellLine(["git", `--git-dir=${paths.staging}`, "index-pack", "--stdin", "--strict", "--fix-thin"])} < the bundle's pack`,
    `${shellLine(["git", `--git-dir=${paths.staging}`, "update-ref", "--stdin"])} (its branches mirror the bundle's)`,
    shellLine(["git", `--git-dir=${paths.staging}`, "repack", "-a", "-d", "-q"]),
    `${shellLine(["git", `--git-dir=${paths.staging}`, "log", "--no-show-signature", "--reverse", `refs/heads/${branch}`, "--not", "refs/heads/main"])}: the title, the first commit with the branch's type (PRM-R2); none stops here`,
    `cd ${checkout}`,
    shellLine(["git", "-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", "fetch", "--no-tags", "--no-recurse-submodules", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`]),
    shellLine(pushWords(branch)),
    `GH_REPO=<owner/repo> ${shellLine(["gh", "pr", "list", "--head", branch, "--state", "open", "--json", "number,url,headRepositoryOwner"])}`,
    `GH_REPO=<owner/repo> ${shellLine(ghCreateWords(branch, "<title>"))} (when no PR is open)`,
  ];
};

// Control characters but newline and tab, C1 included: what a terminal would act on.
// Review of PRM-S3: bidi and zero-width characters too (they reorder or hide what the terminal shows).
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;

/** Review: text from the mailbox (subjects, git's messages) made safe to print: each control character as \xNN. */
export const printable = (text) =>
  String(text).replace(CONTROL, (character) => {
    const code = character.codePointAt(0);
    if (code > 0xffff) return `\\u{${code.toString(16)}}`;
    return code > 0xff ? `\\u${code.toString(16).padStart(4, "0")}` : `\\x${code.toString(16).padStart(2, "0")}`;
  });

/** A full object id (sha1 or sha256), as gh's headRefOid must be before it reaches git (review of PRM-S3). */
export const isOid = (text) => typeof text === "string" && /^([0-9a-f]{40}|[0-9a-f]{64})$/.test(text);

/** GitHub's limits on a PR's title and body (characters). */
export const PR_TITLE_MAX = 256;
export const PR_BODY_MAX = 65_000;

/** Review: why GitHub (or the terminal) would refuse this title, or null; checked before the push. */
export const titleRefusal = (title) => {
  if (/[\x00-\x1f\x7f-\x9f]/.test(title)) return `the title has control characters: ${printable(title)}`;
  if (title.length > PR_TITLE_MAX) return `the title is longer than ${PR_TITLE_MAX} characters (GitHub's limit): ${title.slice(0, 80)}…`;
  return null;
};

/** Review: the body within GitHub's limit: cut, with a last line saying so. */
export const fitBody = (body) => {
  if (body.length <= PR_BODY_MAX) return body;
  const note = `\n\n(cut at ${PR_BODY_MAX} characters: GitHub's limit; the whole text is in the branch)\n`;
  return body.slice(0, PR_BODY_MAX - note.length) + note;
};

/** Review: the bundle's branches: the gate's names and main only (HEAD and other refs are left aside); null when fine. */
export const bundleRefsRefusal = (refs) => {
  const bad = [...refs.keys()].filter((name) => name.startsWith("refs/heads/") && name !== "refs/heads/main" && branchRefusal(name.slice("refs/heads/".length)) !== null);
  return bad.length ? `the mailbox's bundle has branch names the gate would refuse: ${bad.map(printable).join(", ")}` : null;
};

/** Review: gh pr list --head matches any fork's branch of that name: only the project's own (when its owner is known). */
export const ownOpenPrs = (listed, owner) => (owner ? listed.filter((pr) => pr.headRepositoryOwner?.login?.toLowerCase() === owner.toLowerCase()) : listed);

/** Review: whether origin's URL is the project's GitHub repo (https, ssh or scp-like, .git or not; case ignored). */
export const isProjectRemote = (url, owner, repo) => {
  const match = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return Boolean(match) && match[1].toLowerCase() === owner.toLowerCase() && match[2].toLowerCase() === repo.toLowerCase();
};
