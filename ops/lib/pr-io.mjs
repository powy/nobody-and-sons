// nbs pr <project> <branch> (spec docs/specs/PRM-pr-and-meetings.md, PRM-S1, PRM-R1, R2, R9, PRM-D12), run as the
// user: factory bundles the mailbox (ADR-0015's wrapper); the bundle's objects are checked into the user's staging repo;
// the branch goes from there into the checkout (fast-forward only), then to GitHub, then its PR. No git process of the
// user runs in the mailbox.
import { closeSync, constants, existsSync, fstatSync, openSync } from "node:fs";
import { checkoutPath, FACTORY, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { readBundleHeader } from "./bundle-wrappers-io.mjs";
import { runLimited } from "./limited-run.ts";
import { branchRefusal, bundleRefsRefusal, cutValue, isOid, isProjectRemote, fitBody, ghCreateWords, ghEditWords, ownOpenPrs, prBody, prDryRunLines, prTitle, printable, pushWords, reportTitle, stagingUpdates, titleRefusal, usedReport, withoutCredentials } from "./pr-plan.mjs";
import { continuedTitle } from "./pr-merged-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";

// The user's environment, without what would point git elsewhere or weaken it (GIT_DIR, GIT_CONFIG_*, GIT_SSL_NO_VERIFY…);
// SSH, askpass and a corporate CA kept.
export const userEnv = () =>
  Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") || /^GIT_(SSH|SSH_COMMAND|SSH_VARIANT|ASKPASS|SSL_CAINFO|SSL_CAPATH)$/.test(key)));

const run = (command, args, { cwd = "/", input, stdin, env = {}, timeoutMs } = {}) =>
  runLimited(command, args, { cwd, env: { ...userEnv(), ...env }, input, stdio: [stdin ?? (input === undefined ? "ignore" : "pipe"), "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, timeoutMs });
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
// The staging repo is the user's, written only by nbs pr: no hook ever runs in it.
const inStaging = (staging, args, options) => run("git", ["-c", "core.hooksPath=/dev/null", `--git-dir=${staging}`, ...args], options);

/** branches.bundle: a regular file of factory's, opened without following a link; its descriptor, or an Error. */
const openBranchesBundle = (path, factoryUid) => {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`no ${path}: the bundle wasn't written`);
    if (error.code === "ELOOP") throw new Error(`${path} is not a regular file (a link): refused`);
    throw error;
  }
  const stat = fstatSync(descriptor);
  const refusal = !stat.isFile() ? `${path} is not a regular file: refused` : stat.uid !== factoryUid ? `${path} is not ${FACTORY}'s: refused` : null;
  if (refusal) {
    closeSync(descriptor);
    throw new Error(refusal);
  }
  return descriptor;
};

/** PRM-D12: the bundle's branches into the staging repo: its pack checked (index-pack --strict), its refs mirrored. */
const refreshStaging = (staging, descriptor) => {
  if (!existsSync(staging)) {
    const made = run("git", ["init", "--quiet", "--bare", staging]);
    if (made.status !== 0) throw new Error(`the staging repo can't be made: ${failed(made)}`);
  }
  const header = readBundleHeader(descriptor);
  const badNames = bundleRefsRefusal(header.refs);
  if (badNames) throw new Error(badNames);
  const indexed = inStaging(staging, ["index-pack", "--stdin", "--strict", "--fix-thin"], { stdin: descriptor });
  if (indexed.status !== 0) throw new Error(`the mailbox's bundle fails git's checks: ${failed(indexed)}`);
  const listed = inStaging(staging, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads/"]);
  if (listed.status !== 0) throw new Error(`the staging repo can't be read: ${failed(listed)}`);
  const current = new Map(listed.stdout.split("\n").filter(Boolean).map((line) => line.split(" ")));
  const updates = stagingUpdates(header.refs, current);
  if (updates.length) {
    const updated = inStaging(staging, ["update-ref", "--stdin"], { input: `${updates.join("\n")}\n` });
    if (updated.status !== 0) throw new Error(`the staging repo's branches can't be updated: ${failed(updated)}`);
  }
  // Each bundle is a full copy of the mailbox: one pack kept, what no branch reaches dropped (review).
  const repacked = inStaging(staging, ["repack", "-a", "-d", "-q"]);
  if (repacked.status !== 0) throw new Error(`the staging repo can't be repacked: ${failed(repacked)}`);
  return header.refs;
};

const stop = (error) => ({ ok: false, error });

/** PRM-D12: factory's fresh branches.bundle into the staging repo; its refs, or an Error thrown. Shared with PRM-S3. */
export const freshStaging = (paths, { bundle, factoryUid }) => {
  const asked = bundle();
  if (!asked.ok) throw new Error(`factory's bundle: ${asked.error}`);
  const descriptor = openBranchesBundle(paths.branchesBundle, factoryUid);
  try {
    return refreshStaging(paths.staging, descriptor);
  } finally {
    closeSync(descriptor);
  }
};

/** A git command in the staging repo, hooks off (PRM-S3 reads its ancestry facts there; FLW-S7 pushes from it, `env`). */
export const stagingGit = (staging, args, options) => inStaging(staging, args, options);

/**
 * The same without the user's or the system's configuration: no merge driver nor setting of the host changes what a merge
 * gives. timeoutMs: the limit of each command (none: waits).
 * @param {string} staging
 * @param {{ env?: Record<string, string>, timeoutMs?: number }} [options]
 */
export const checkingGit = (staging, { env = {}, timeoutMs } = {}) => (args) => stagingGit(staging, args, { env: { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, timeoutMs });

/** Review: gh is pointed at the project's own repo, not at whatever remote it would choose (upstream first). */
const ghRepoEnv = ({ owner, repo }) => (owner && repo ? { GH_REPO: `${owner}/${repo}` } : {});

/**
 * The project's own PRs from gh pr list (PRM-R10): GH_REPO from the host file; null and an error when gh fails, or
 * gives no answer in timeoutMs (none: waits).
 */
export const ghList = (config, project, gh, args, { repo, timeoutMs } = {}) => {
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (repo && !declared.owner) return { error: `${project} has no GitHub owner in the host file: gh can't be pointed at ${repo}` };
  // PRM-D17: repo names another repo of the owner (the backup repo).
  const env = ghRepoEnv({ owner: declared.owner, repo: repo ?? declared.repo });
  const listed = run(gh, ["pr", "list", ...args], { cwd: checkoutPath(config, project), env, timeoutMs });
  if (listed.status !== 0) return { error: `gh pr list failed: ${failed(listed)}` };
  try {
    const all = JSON.parse(listed.stdout || "[]");
    return { prs: ownOpenPrs(all, declared.owner), count: all.length };
  } catch {
    return { error: `gh pr list answered something that isn't JSON: ${listed.stdout.slice(0, 200)}` };
  }
};

// All that a batch reads of a pull request, so that one list can answer every question about it.
export const PR_FIELDS = "number,title,url,state,headRefName,headRefOid,baseRefName,headRepositoryOwner";
const LIST_LIMIT = 1000;

/** How a batch reads a branch's pull requests: (branch, "open", "merged" or "all") → {prs} or {error}; here one gh call each. */
export const pullRequestsByName = (config, project, gh, { timeoutMs } = {}) => (branch, state) =>
  ghList(config, project, gh, ["--head", branch, "--state", state, "--json", PR_FIELDS], { timeoutMs });

/**
 * SND-R2: the same for the whole mailbox, from one gh pr list: {prsOf}, or {error}. The list stops at 1000: when it is
 * full, a branch it shows nothing for is asked for by name.
 */
export const pullRequestsFromOneList = (config, project, gh, { timeoutMs } = {}) => {
  const listed = ghList(config, project, gh, ["--state", "all", "--limit", String(LIST_LIMIT), "--json", PR_FIELDS], { timeoutMs });
  if (listed.error) return { error: listed.error };
  const byName = pullRequestsByName(config, project, gh, { timeoutMs });
  const prsOf = (branch, state) => {
    const prs = listed.prs.filter((pr) => pr.headRefName === branch && (state === "all" || pr.state === state.toUpperCase()));
    return prs.length || listed.count < LIST_LIMIT ? { prs } : byName(branch, state);
  };
  return { prsOf };
};

/**
 * PRM-R2, PRM-D12: the branch's commits (oldest first) and the reports it adds, from the staging repo, counted from the
 * mailbox's main (the only main the branch can have merged): a stale origin/main in the checkout changes nothing.
 * A report's text is null unless it is the one used (usedReport): the VM decides how many a branch adds.
 */
const branchContent = (staging, branch, base = "main", at = `refs/heads/${branch}`) => {
  const hasMain = inStaging(staging, ["rev-parse", "--verify", "--quiet", "refs/heads/main"]).status === 0;
  const not = [...(hasMain ? ["refs/heads/main"] : []), ...(base !== "main" ? [`refs/heads/${base}`] : [])];
  const logged = inStaging(staging, ["log", "--no-show-signature", "--reverse", "--format=%P%x09%s", at, ...(not.length ? ["--not", ...not] : [])]);
  if (logged.status !== 0) throw new Error(`the branch's commits can't be read: ${cutValue(printable(failed(logged)))}`);
  const commits = logged.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [parents, ...subject] = line.split("\t");
      return { subject: subject.join("\t"), merge: parents.split(" ").filter(Boolean).length > 1 };
    });
  if (!hasMain) return { commits, reports: [] };
  // -z: names as they are (no quoting of accented names); the report used is read whole, or the run stops (review).
  const listed = inStaging(staging, ["diff", "-z", "--name-only", "--diff-filter=A", `refs/heads/${base}...${at}`, "--", "docs/reports/"]);
  if (listed.status !== 0) throw new Error(`the branch's reports can't be read: ${cutValue(printable(failed(listed)))}`);
  const paths = listed.stdout.split("\0").filter((path) => path && !path.split("/").pop().startsWith("_"));
  const used = usedReport(paths);
  const textOf = (path) => {
    const shown = inStaging(staging, ["show", `${at}:${path}`]);
    if (shown.status !== 0) throw new Error(`the report ${cutValue(printable(path))} can't be read: ${cutValue(printable(failed(shown)))}`);
    return shown.stdout;
  };
  return { commits, reports: paths.map((path) => ({ path, text: path === used ? textOf(path) : null })) };
};

/**
 * PRM-R1: nbs pr. Options: dryRun; bundle() asks factory for branches.bundle ({ok, error}); factoryUid; gh (the gh
 * command); say (one line to the user). Returns {ok, error?}.
 */
export const runPr = (config, project, branch, { dryRun, bundle, factoryUid, gh, base = "main", say: sayRaw }) => {
  // Review: everything printed may carry text from the mailbox: its control characters made visible.
  const say = (line) => sayRaw(printable(line));
  const result = prRun(config, project, branch, { dryRun, bundle, factoryUid, gh, base, say });
  return result.ok ? result : { ok: false, error: printable(result.error) };
};

/**
 * PRM-D14: the title of a branch sent again after its merge (its latest merged PR's head in the mailbox's main), from
 * that PR's title; null otherwise (a squash, or never merged: nbs pr stops as in S1).
 */
const mergedTitle = (branch, { prsOf, staging }) => {
  const listed = prsOf(branch, "merged");
  if (listed.error) return { error: listed.error };
  const merged = listed.prs.filter((pr) => pr.state === "MERGED" && pr.headRefName === branch).sort((a, b) => b.number - a.number)[0];
  if (!isOid(merged?.headRefOid)) return null;
  if (inStaging(staging, ["cat-file", "-e", `${merged.headRefOid}^{commit}`]).status !== 0) return null;
  if (inStaging(staging, ["merge-base", "--is-ancestor", merged.headRefOid, "refs/heads/main"]).status !== 0) return null;
  return continuedTitle(merged.title);
};

const prRun = (config, project, branch, { dryRun, bundle, factoryUid, gh, base, say }) => {
  if (!usesWorkspaces(config)) return stop("nbs pr needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");
  const refusal = branchRefusal(branch);
  if (refusal) return stop(refusal);
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  if (dryRun) {
    for (const line of prDryRunLines(config, project, branch, { base })) say(line);
    return { ok: true };
  }
  if (!existsSync(`${checkout}/.git`)) return stop(`no checkout at ${checkout}: clone the project there first`);
  let refs;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return stop(error.message);
  }
  if (!refs.has(`refs/heads/${branch}`)) return stop(`the mailbox has no branch ${branch}`);
  // PRM-R4, PRM-D14: a branch whose tip is in the mailbox's main has nothing to send.
  const hasMain = inStaging(paths.staging, ["rev-parse", "--verify", "--quiet", "refs/heads/main"]).status === 0;
  if (hasMain && inStaging(paths.staging, ["merge-base", "--is-ancestor", `refs/heads/${branch}`, "refs/heads/main"]).status === 0) {
    say(`${branch}'s tip is already in main: nothing new to send`);
    return { ok: true };
  }
  // Review: the commit the bundle names, pinned: the title, the body and the push all come from it.
  const commit = refs.get(`refs/heads/${branch}`);
  if (!isOid(commit)) return stop(`the bundle names no commit for ${branch}`);
  const titled = branchTitle(config, project, branch, { base, gh, commit });
  if (titled.error) return stop(titled.error);
  const { title, content } = titled;
  const head = run("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd: checkout }).stdout.trim();
  if (head === `refs/heads/${branch}`) return stop(`${branch} is checked out in ${checkout}: switch to another branch, then run again`);
  return sendBranch(config, project, branch, { base, gh, say, title, body: fitBody(prBody(content)), commit });
};

/**
 * PRM-R2, PRM-D14, PRM-D16: a branch's title and content, from the staging repo, counted from its base: {title,
 * content}, or {error} (no title: the lines to finish by hand, given as lines too; ghFailed when gh did, which stops a
 * whole batch, SND-R1). Shared with the batch, which reads them before asking, and gives its own prsOf.
 */
export const branchTitle = (config, project, branch, { base = "main", gh, commit, prsOf = pullRequestsByName(config, project, gh) }) => {
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  let content;
  try {
    content = branchContent(paths.staging, branch, base, commit);
  } catch (error) {
    return { error: error.message };
  }
  // PRM-D20: the branch's kit report names the PR first; a wrong one stops, never falls back to a commit's subject.
  const fromReport = reportTitle(content.reports);
  if (fromReport?.error) return { error: `${branch}: ${fromReport.error}` };
  const fromCommits = fromReport ? null : prTitle(branch, content.commits);
  const continued = fromReport || fromCommits ? null : mergedTitle(branch, { prsOf, staging: paths.staging });
  if (continued?.error) return { error: continued.error, ghFailed: true };
  const title = fromReport?.title ?? fromCommits ?? continued;
  const badTitle = title && titleRefusal(title);
  // Review: the message names what to fix: the report's # line, or the commit's subject.
  if (badTitle) return { error: `${branch}: ${badTitle}: nothing was pushed; ${fromReport ? "fix the # line of the branch's kit report (docs/reports/) in the VM" : "fix the commit's subject in the VM"}` };
  if (!title) {
    const lines = [
      `${branch} has no commit titled "${branch.split("/")[0]}(<scope>): …" (PRM-R2): nothing was pushed. To finish by hand, in ${checkout}:`,
      `  ${shellLine(["git", "fetch", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`])}`,
      `  ${shellLine(pushWords(branch))}`,
      `  ${shellLine(ghCreateWords(branch, "<type>(<scope>): <title>", base).slice(0, -2))} --body "…"`,
    ];
    return { error: lines.join("\n"), lines };
  }
  return { title, content };
};

/** A command run as the user, with the user's filtered environment (the review's gh calls). */
export const userRun = (command, args, options) => run(command, args, options);

/** A git command in the user's checkout, with the user's filtered environment (review of the batch). */
export const checkoutGit = (config, project, args) => run("git", args, { cwd: checkoutPath(config, project) });

/** Why a push to origin wouldn't go to the host file's repo, where gh opens the PR, or null; not checked without one declared. */
const originRefusal = (checkout, { owner, repo }) => {
  if (!owner || !repo) return null;
  const elsewhere = `not github.com/${owner}/${repo} (the host file's): nothing was pushed`;
  const origin = run("git", ["remote", "get-url", "origin"], { cwd: checkout }).stdout.trim();
  if (!isProjectRemote(origin, owner, repo)) return `${checkout}'s origin is ${withoutCredentials(origin) || "missing"}, ${elsewhere}`;
  // SND-R7: git pushes to each of its push addresses, which may be others than the one it fetches from.
  const addresses = run("git", ["remote", "get-url", "--push", "--all", "origin"], { cwd: checkout }).stdout.split("\n").filter(Boolean);
  const other = addresses.length ? addresses.find((address) => !isProjectRemote(address, owner, repo)) : "no address";
  return other === undefined ? null : `${checkout}'s origin pushes to ${withoutCredentials(other)}, ${elsewhere}`;
};

/** The number of the PR whose address gh pr create printed, or null. */
const createdNumber = (printed) => {
  const number = /\/(\d+)\s*$/.exec(printed)?.[1];
  return number === undefined ? null : Number(number);
};

/**
 * PRM-R1: the branch into the checkout, pushed, its PR opened against its base (or the open one said). commit: the
 * approved tip (PRM-D16): what is pushed, whatever the staging repo holds by then; it must be the fetched branch or
 * behind it (the gate refuses rewrites), else nothing is pushed. openPr: the number of the open PR the approval named
 * (SND-R7): none is created in its place. gitEnv: git's environment for the push, over the user's; timeoutMs: the limit
 * of the push and of each gh call (none: waits). Returns {ok, error?, pushed: whether the commit reached GitHub,
 * pullRequest: the number of its PR, null when it isn't known to have one}.
 */
export const sendBranch = (config, project, branch, { base = "main", gh, say, title, body, commit, openPr, gitEnv, timeoutMs }) => {
  const notPushed = (error) => ({ ...stop(error), pushed: false, pullRequest: null });
  const pushedOnly = (error) => ({ ...stop(error), pushed: true, pullRequest: null });
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  const fetched = run("git", ["-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", "fetch", "--no-tags", "--no-recurse-submodules", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`], { cwd: checkout });
  if (fetched.status !== 0) {
    const why = failed(fetched);
    if (/refusing to fetch into/.test(why)) return notPushed(`${branch} is checked out in a worktree of ${checkout}: ${why}`);
    if (/non-fast-forward|rejected/.test(why)) return notPushed(`${checkout}'s ${branch} has diverged from the mailbox's (only a fast-forward is taken): ${why}`);
    return notPushed(`${branch} can't be taken into ${checkout}: ${why}`);
  }
  if (commit !== undefined && !isOid(commit)) return notPushed(`${branch}: no approved commit to push: nothing was pushed`);
  if (commit && run("git", ["merge-base", "--is-ancestor", commit, `refs/heads/${branch}`], { cwd: checkout }).status !== 0) {
    return notPushed(`${branch} no longer holds the approved commit ${commit}: nothing was pushed`);
  }
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  const wrongOrigin = originRefusal(checkout, declared);
  if (wrongOrigin) return notPushed(wrongOrigin);
  say(`+ ${shellLine(pushWords(branch, commit))}`);
  const pushed = run("git", pushWords(branch, commit).slice(1), { cwd: checkout, env: gitEnv, timeoutMs });
  // A push ended by its limit, or that couldn't be followed to its end, may still have gone through.
  if (pushed.status !== 0) return notPushed(`the push to GitHub failed (only a fast-forward is pushed): ${failed(pushed)}${pushed.error ? "; look on GitHub whether the branch moved" : ""}`);
  const listed = ghList(config, project, gh, ["--head", branch, "--state", "open", "--json", "number,url,headRepositoryOwner"], { timeoutMs });
  if (listed.error) return pushedOnly(listed.error);
  const open = listed.prs;
  // SND-R7: merged or closed since the approval: a new PR is not what was approved.
  if (openPr !== undefined && !open.some(({ number }) => number === openPr)) return pushedOnly(`its pull request #${openPr} is no longer open: its commits were pushed, no new one was opened`);
  if (open.length) {
    say(`a PR is already open for ${branch}: ${open.map((pr) => pr.url).join(", ")} (it has the pushed commits)`);
    return { ok: true, pushed: true, pullRequest: openPr ?? open[0].number };
  }
  const words = ghCreateWords(branch, title, base);
  say(`+ ${shellLine(words)}`);
  const created = run(gh, words.slice(1), { cwd: checkout, input: body, env: ghRepoEnv(declared), timeoutMs });
  if (created.status !== 0) return pushedOnly(`gh pr create failed: ${failed(created)}`);
  say(created.stdout.trim());
  return { ok: true, pushed: true, pullRequest: createdNumber(created.stdout) };
};

/**
 * SND-R10: the title and body of an open PR replaced, by its number. timeoutMs: the limit of the gh call (none: waits).
 * Returns {ok, error?}.
 */
export const editPullRequest = (config, project, number, { title, body, gh, say, timeoutMs }) => {
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  const words = ghEditWords(number, title);
  say(`+ ${shellLine(words)}`);
  const edited = run(gh, words.slice(1), { cwd: checkoutPath(config, project), input: body, env: ghRepoEnv(declared), timeoutMs });
  // An edit ended by its limit, or that failed after GitHub took it, may still have gone through.
  return edited.status === 0 ? { ok: true } : stop(`gh pr edit failed: ${failed(edited)}; look on GitHub whether pull request #${number} changed`);
};
