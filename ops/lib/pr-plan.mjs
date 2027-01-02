// nbs pr (spec docs/specs/PRM-pr-and-meetings.md, PRM-S1, PRM-R1, R2, R9, PRM-D12): the pure parts: which branch, the
// PR's title and body, the staging repo's mirror of the bundle, the commands. Pure.
import { BRANCH_TYPES } from "../hooks/pre-receive.mjs";
import { titleFault } from "./commit-title.ts";
import { FACTORY, checkoutPath, workspacePaths } from "./layout.mjs";
import { WRAPPERS } from "./bundle-wrappers.mjs";
import { shellLine } from "./nbs-steps.mjs";

// The gate's pattern (ops/hooks/pre-receive.mjs), without refs/heads/.
const BRANCH = new RegExp(`^(${BRANCH_TYPES.join("|")})/[a-z0-9][a-z0-9.-]*$`);

/** Why nbs pr refuses this branch name, or null: only a branch the gate accepts can be in the mailbox. */
export const branchRefusal = (branch) =>
  BRANCH.test(branch) && !branch.includes("..") ? null : `not a branch the gate accepts: ${JSON.stringify(branch)} (<type>/<slug>, type: ${BRANCH_TYPES.join(", ")})`;

/** The title form PRM-R2 asks of a branch's type: <type>(<scope>)!: … */
const titleForm = (branch) => new RegExp(`^${branch.split("/")[0]}(\\([^()\\s]+\\))?!?: \\S`);

/**
 * PRM-R2: the subject of the branch's first commit (oldest first) of the form <type>(<scope>)!: … with the branch's
 * type; null when none.
 * @param {string} branch
 * @param {Array<{subject: string, merge?: boolean}>} commits oldest first; merge: more than one parent
 */
export const prTitle = (branch, commits) => {
  const form = titleForm(branch);
  return commits.filter((commit) => !commit.merge).map((commit) => commit.subject).find((subject) => form.test(subject)) ?? null;
};

// One of the types a branch can have: the types CI accepts in a PR's title (.github/workflows/pr-title.yml).
const TITLE_TYPE = new RegExp(`^(${BRANCH_TYPES.join("|")})(?=[(!:])`);

/** The type of a PR's title, or null when it has none of a branch's. */
const titleType = (title) => TITLE_TYPE.exec(title)?.[1] ?? null;

/** SND-R8: what the lists say of a title whose type isn't the branch's; null when they are the same, or it has none. */
export const titleTypeNote = (branch, title) => {
  const type = titleType(title);
  const branchType = branch.split("/")[0];
  return type === null || type === branchType ? null : `title: type ${type}, branch type ${branchType}`;
};

// PRM-D20: a kit report's place and task ID (DIR-D23, the projects' CI): docs/reports/<task ID>.md or
// docs/reports/<CODE>/S<n>_<task ID>.md, the task ID <YYYY-MM-DD-HHMM>Z_<digits|none>_<summary>. The director's own
// copy of the rule is skills/director/lib/review.mjs (skills/ and ops/ don't share code, docs/architecture.md).
const KIT_REPORT =
  /^docs\/reports\/(?:[A-Z][A-Z0-9]*\/S[1-9][0-9]*_)?((\d{4})-(\d{2})-(\d{2})-(\d{2})(\d{2})Z_(?:[0-9]+|none)_[a-z0-9]+(?:-[a-z0-9]+)*)\.md$/;

/** The task ID of a kit report's path (a real date and time), or null. */
const kitTaskId = (path) => {
  const found = KIT_REPORT.exec(path);
  if (!found) return null;
  const [, taskId, ...parts] = found;
  const [year, month, day, hour, minute] = parts.map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute));
  const real = date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day && date.getUTCHours() === hour && date.getUTCMinutes() === minute;
  return real ? taskId : null;
};

/** PRM-D20: the branch's kit report among its added reports: the newest task ID's; null when none is one. */
const kitReportOf = (reports) =>
  reports
    .map((report) => ({ report, taskId: kitTaskId(report.path) }))
    .filter(({ taskId }) => taskId !== null)
    .sort((a, b) => (a.taskId < b.taskId ? -1 : a.taskId > b.taskId ? 1 : 0))
    .at(-1)?.report ?? null;

/**
 * The path of the one report the PR's title or description comes from, among those the branch adds: its kit report, else
 * its only one; null when there is none, or several without a kit report.
 */
export const usedReport = (paths) => kitReportOf(paths.map((path) => ({ path })))?.path ?? (paths.length === 1 ? paths[0] : null);

const linesOf = (text) => text.split("\n").map((line) => line.replace(/\r$/, ""));

/**
 * A level-2 heading's text, as the director's check reads it (skills/director/lib/review.mjs `headingOf`, copied:
 * skills/ and ops/ don't share code): a space or tab after `##`, closing #s allowed; null for any other line. Read
 * without a backtracking regex (the report is the VM's).
 */
const headingOf = (line) => {
  if (!/^##[ \t]/.test(line)) return null;
  const text = line.slice(3).trim();
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end -= 1;
  const closed = end < text.length && end > 0 && /[ \t]/.test(text[end - 1]) ? text.slice(0, end).trim() : text;
  return closed === "" ? null : closed;
};

/** The most characters of one value of the VM's or GitHub's in a line of nbs pr's list (SND, Constraints). */
const VALUE_MAX = 200;

/** SND-R1 (review): such a value, already escaped (escaping lengthens it), cut so it can't push the rest off the screen. */
export const cutValue = (text, max = VALUE_MAX) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** Review: text of the VM's quoted in an error, cut so one line can't fill the terminal. */
const quoted = (text) => (text.length > 80 ? `${text.slice(0, 80)}…` : text);

/** SND-R8: why a PR can't take this title, or null: the commit title rule, with one of the types CI accepts for a PR. */
const reportTitleProblem = (title) => {
  // The commit title rule also accepts `style` and git's own `Revert "…"`, which CI refuses in a PR's title.
  const fault = titleType(title) === null ? { kind: "form" } : titleFault(title);
  if (fault === null) return null;
  return fault.kind === "form" ? `is not "<type>(<scope>): <what it does>", type one of ${BRANCH_TYPES.join(", ")}, scope of letters, digits and . / _ -` : "says nothing about the change";
};

/**
 * PRM-R2, PRM-D20: the PR's title from the branch's kit report, whatever its type (SND-D3): {title}; {error} when its
 * first line isn't `# ` or a PR can't take its title; null when the branch adds no kit report (R2's commit rule applies).
 */
export const reportTitle = (reports) => {
  const report = kitReportOf(reports);
  if (report === null) return null;
  const first = linesOf(report.text).find((line) => line.trim() !== "") ?? "";
  if (!first.startsWith("# ")) return { error: `${cutValue(printable(report.path))} has no '# <PR title>' first line (PRM-D20): nothing was pushed; fix the report in the VM` };
  const title = first.slice(2).trim();
  const why = reportTitleProblem(title);
  return why === null ? { title } : { error: `${cutValue(printable(report.path))}'s title "${quoted(title)}" ${why} (PRM-D20, SND-R8): nothing was pushed; fix the report in the VM` };
};

/** A header value left out of the description: empty, or `none` (with a remark or not: `none yet`). */
const isNone = (value) => value === "" || /^none\b/i.test(value);

/**
 * PRM-D20: a kit report's description: its Context as written (the director's heading rule), then its Report, Spec and
 * Ticket lines, the values read only from the header (before the first section).
 */
const kitDescription = (report) => {
  const lines = linesOf(report.text);
  const firstSection = lines.findIndex((line) => headingOf(line) !== null);
  const header = firstSection === -1 ? lines : lines.slice(0, firstSection);
  const valueOf = (field) => {
    const marker = `- **${field}:**`;
    const value = header.find((line) => line.startsWith(marker))?.slice(marker.length).trim() ?? "";
    return isNone(value) ? null : value;
  };
  const start = lines.findIndex((line) => headingOf(line) === "Context");
  const after = start === -1 ? [] : lines.slice(start + 1);
  const end = after.findIndex((line) => headingOf(line) !== null || /^#{1,2} /.test(line));
  const context = end === -1 ? after : after.slice(0, end);
  const first = context.findIndex((line) => line.trim() !== "");
  const last = context.findLastIndex((line) => line.trim() !== "");
  const text = first === -1 ? [] : [...context.slice(first, last + 1), ""];
  const spec = valueOf("Spec / slice");
  const ticket = valueOf("Ticket");
  return [...text, `Report: ${report.path}`, ...(spec ? [`Spec: ${spec}`] : []), ...(ticket ? [`Ticket: ${ticket}`] : [])].map((line) => `${line}\n`).join("");
};

/**
 * PRM-R2, PRM-D12, PRM-D20: the branch's kit report's description; else its one added report; else the list of its
 * commits without the merge commits.
 */
export const prBody = ({ reports, commits }) => {
  const kit = kitReportOf(reports);
  if (kit) return kitDescription(kit);
  const used = usedReport(reports.map(({ path }) => path));
  const only = reports.find(({ path }) => path === used);
  return only
    ? only.text
    : commits
        .filter((commit) => !commit.merge)
        .map((commit) => `- ${commit.subject}\n`)
        .join("");
};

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

/** SND-R10: gh pr edit, its body read from stdin. */
export const ghEditWords = (number, title) => ["gh", "pr", "edit", String(number), "--title", title, "--body-file", "-"];

/** The push of the branch to GitHub: fast-forward only, never forced. */
export const pushWords = (branch, commit) => {
  // Review: an empty source would make the refspec a delete (":refs/heads/<b>"): only a full id or the branch itself.
  if (commit !== undefined && !isOid(commit)) throw new Error(`not a commit id: ${JSON.stringify(commit)}`);
  return ["git", "push", "origin", `${commit ?? `refs/heads/${branch}`}:refs/heads/${branch}`];
};

/**
 * PRM-R9, PRM-D20: what nbs pr runs, in order, as lines to read (the dry run). base: the PR's base (default main), or
 * null for a branch of a batch whose base isn't known because of a problem (SND-R1): the line then says what decides
 * it, not a guess.
 */
export const prDryRunLines = (config, project, branch, { base = "main" } = {}) => {
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const bundleWrapper = Object.keys(WRAPPERS).find((path) => path.endsWith("/nbs-bundle-branches"));
  const create = base === null
    ? `${shellLine(["gh", "pr", "create", "--base"])} <main, or the branch of the batch it is built on> ${shellLine(["--head", branch, "--title", "<title>", "--body-file", "-"])}`
    : shellLine(ghCreateWords(branch, "<title>", base));
  return [
    shellLine(["sudo", "-u", FACTORY, bundleWrapper, project]),
    `read ${paths.branchesBundle} (a regular file of ${FACTORY}'s, never through a link)`,
    `${shellLine(["git", "init", "--bare", paths.staging])} (when missing)`,
    `${shellLine(["git", `--git-dir=${paths.staging}`, "index-pack", "--stdin", "--strict", "--fix-thin"])} < the bundle's pack`,
    `${shellLine(["git", `--git-dir=${paths.staging}`, "update-ref", "--stdin"])} (its branches mirror the bundle's)`,
    shellLine(["git", `--git-dir=${paths.staging}`, "repack", "-a", "-d", "-q"]),
    `${shellLine(["git", `--git-dir=${paths.staging}`, "log", "--no-show-signature", "--reverse", `refs/heads/${branch}`, "--not", "refs/heads/main"])}: the title and description: the branch's kit report's (its # line and Context, PRM-D20), else the first commit with the branch's type (PRM-R2); none, or a kit report's title that a PR can't take (SND-R8), stops here`,
    `cd ${checkout}`,
    shellLine(["git", "-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", "fetch", "--no-tags", "--no-recurse-submodules", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`]),
    shellLine(pushWords(branch)),
    `GH_REPO=<owner/repo> ${shellLine(["gh", "pr", "list", "--head", branch, "--state", "open", "--json", "number,url,headRepositoryOwner"])}`,
    `GH_REPO=<owner/repo> ${create} (when no PR is open)`,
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
  if (/[\x00-\x1f\x7f-\x9f]/.test(title)) return `the title has control characters: ${cutValue(printable(title), PR_TITLE_MAX)}`;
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

/** SND-R7: a remote's address as it may be said: the user part, which can hold a token, replaced by "…". */
export const withoutCredentials = (url) => url.replace(/:\/\/[^/]*@/g, "://…@");

/** Review: whether origin's URL is the project's GitHub repo (https, ssh or scp-like, .git or not; case ignored). */
export const isProjectRemote = (url, owner, repo) => {
  const match = /^(?:https:\/\/|ssh:\/\/git@|git@)github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(url.trim());
  return Boolean(match) && match[1].toLowerCase() === owner.toLowerCase() && match[2].toLowerCase() === repo.toLowerCase();
};
