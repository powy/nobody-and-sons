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
export const ghCreateWords = (branch, title) => ["gh", "pr", "create", "--base", "main", "--head", branch, "--title", title, "--body-file", "-"];

/** The push of the branch to GitHub: fast-forward only, never forced. */
export const pushWords = (branch) => ["git", "push", "origin", `refs/heads/${branch}:refs/heads/${branch}`];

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
    `${shellLine(["git", `--git-dir=${paths.staging}`, "log", "--reverse", `refs/heads/${branch}`, "--not", "refs/heads/main"])}: the title, the first commit with the branch's type (PRM-R2); none stops here`,
    `cd ${checkout}`,
    shellLine(["git", "-c", "transfer.fsckObjects=true", "fetch", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`]),
    shellLine(pushWords(branch)),
    shellLine(["gh", "pr", "list", "--head", branch, "--state", "open", "--json", "number,url"]),
    `${shellLine(ghCreateWords(branch, "<title>"))} (when no PR is open)`,
  ];
};
