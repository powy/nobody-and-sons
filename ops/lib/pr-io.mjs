// nbs pr <project> <branch> (spec docs/specs/PRM-pr-and-meetings.md, PRM-S1, PRM-R1, R2, R9, PRM-D12), run as the
// user: factory bundles the mailbox (ADR-0015's wrapper); the bundle's objects are checked into the user's staging repo;
// the branch goes from there into the checkout (fast-forward only), then to GitHub, then its PR. No git process of the
// user runs in the mailbox.
import { spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, openSync } from "node:fs";
import { checkoutPath, FACTORY, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { readBundleHeader } from "./bundle-wrappers-io.mjs";
import { branchRefusal, ghCreateWords, prBody, prDryRunLines, prTitle, pushWords, stagingUpdates } from "./pr-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";

// The user's environment, without what would point git elsewhere (GIT_DIR, GIT_CONFIG_*…); SSH and askpass kept.
const userEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") || /^GIT_(SSH|SSH_COMMAND|ASKPASS)$/.test(key)));

const run = (command, args, { cwd = "/", input, stdin } = {}) =>
  spawnSync(command, args, { cwd, encoding: "utf8", env: userEnv(), input, stdio: [stdin ?? (input === undefined ? "ignore" : "pipe"), "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024 });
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
  return header.refs;
};

const stop = (error) => ({ ok: false, error });

/**
 * PRM-R2, PRM-D12: the branch's commits (oldest first) and the reports it adds, from the staging repo, counted from the
 * mailbox's main (the only main the branch can have merged): a stale origin/main in the checkout changes nothing.
 */
const branchContent = (staging, branch) => {
  const hasMain = inStaging(staging, ["rev-parse", "--verify", "--quiet", "refs/heads/main"]).status === 0;
  const logged = inStaging(staging, ["log", "--reverse", "--format=%P%x09%s", `refs/heads/${branch}`, ...(hasMain ? ["--not", "refs/heads/main"] : [])]);
  if (logged.status !== 0) throw new Error(`the branch's commits can't be read: ${failed(logged)}`);
  const commits = logged.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [parents, ...subject] = line.split("\t");
      return { subject: subject.join("\t"), merge: parents.split(" ").filter(Boolean).length > 1 };
    });
  if (!hasMain) return { commits, reports: [] };
  const listed = inStaging(staging, ["diff", "--name-only", "--diff-filter=A", `refs/heads/main...refs/heads/${branch}`, "--", "docs/reports/"]);
  if (listed.status !== 0) throw new Error(`the branch's reports can't be read: ${failed(listed)}`);
  const reports = listed.stdout
    .split("\n")
    .filter((path) => path && !path.split("/").pop().startsWith("_"))
    .map((path) => ({ path, text: inStaging(staging, ["show", `refs/heads/${branch}:${path}`]).stdout }));
  return { commits, reports };
};

/**
 * PRM-R1: nbs pr. Options: dryRun; bundle() asks factory for branches.bundle ({ok, error}); factoryUid; gh (the gh
 * command); say (one line to the user). Returns {ok, error?}.
 */
export const runPr = (config, project, branch, { dryRun, bundle, factoryUid, gh, say }) => {
  if (!usesWorkspaces(config)) return stop("nbs pr needs workspaces.root: the bundles live in the workspaces (ADR-0015, PRM-D12)");
  const refusal = branchRefusal(branch);
  if (refusal) return stop(refusal);
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  if (dryRun) {
    for (const line of prDryRunLines(config, project, branch)) say(line);
    return { ok: true };
  }
  if (!existsSync(`${checkout}/.git`)) return stop(`no checkout at ${checkout}: clone the project there first`);
  const asked = bundle();
  if (!asked.ok) return stop(`factory's bundle: ${asked.error}`);
  let refs;
  try {
    const descriptor = openBranchesBundle(paths.branchesBundle, factoryUid);
    try {
      refs = refreshStaging(paths.staging, descriptor);
    } finally {
      closeSync(descriptor);
    }
  } catch (error) {
    return stop(error.message);
  }
  if (!refs.has(`refs/heads/${branch}`)) return stop(`the mailbox has no branch ${branch}`);
  let content;
  try {
    content = branchContent(paths.staging, branch);
  } catch (error) {
    return stop(error.message);
  }
  const title = prTitle(branch, content.commits);
  if (!title) {
    return stop(
      [
        `${branch} has no commit titled "${branch.split("/")[0]}(<scope>): …" (PRM-R2): nothing was pushed. To finish by hand, in ${checkout}:`,
        `  ${shellLine(["git", "fetch", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`])}`,
        `  ${shellLine(pushWords(branch))}`,
        `  ${shellLine(ghCreateWords(branch, "<type>(<scope>): <title>").slice(0, -2))} --body "…"`,
      ].join("\n"),
    );
  }
  const head = run("git", ["symbolic-ref", "--quiet", "HEAD"], { cwd: checkout }).stdout.trim();
  if (head === `refs/heads/${branch}`) return stop(`${branch} is checked out in ${checkout}: switch to another branch, then run again`);
  const fetched = run("git", ["-c", "transfer.fsckObjects=true", "-c", "fetch.fsckObjects=true", "fetch", "--no-tags", paths.staging, `refs/heads/${branch}:refs/heads/${branch}`], { cwd: checkout });
  if (fetched.status !== 0) {
    const why = failed(fetched);
    if (/refusing to fetch into/.test(why)) return stop(`${branch} is checked out in a worktree of ${checkout}: ${why}`);
    if (/non-fast-forward|rejected/.test(why)) return stop(`${checkout}'s ${branch} has diverged from the mailbox's (only a fast-forward is taken): ${why}`);
    return stop(`${branch} can't be taken into ${checkout}: ${why}`);
  }
  say(`+ ${shellLine(pushWords(branch))}`);
  const pushed = run("git", pushWords(branch).slice(1), { cwd: checkout });
  if (pushed.status !== 0) return stop(`the push to GitHub failed (only a fast-forward is pushed): ${failed(pushed)}`);
  const listed = run(gh, ["pr", "list", "--head", branch, "--state", "open", "--json", "number,url"], { cwd: checkout });
  if (listed.status !== 0) return stop(`gh pr list failed: ${failed(listed)}`);
  let open;
  try {
    open = JSON.parse(listed.stdout || "[]");
  } catch {
    return stop(`gh pr list answered something that isn't JSON: ${listed.stdout.slice(0, 200)}`);
  }
  if (open.length) {
    say(`a PR is already open for ${branch}: ${open.map((pr) => pr.url).join(", ")} (it has the pushed commits)`);
    return { ok: true };
  }
  const words = ghCreateWords(branch, title);
  say(`+ ${shellLine(words)}`);
  const created = run(gh, words.slice(1), { cwd: checkout, input: prBody(content) });
  if (created.status !== 0) return stop(`gh pr create failed: ${failed(created)}`);
  say(created.stdout.trim());
  return { ok: true };
};
