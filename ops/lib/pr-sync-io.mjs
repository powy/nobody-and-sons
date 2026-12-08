// nbs pr <project> --sync (spec docs/specs/PRM-pr-and-meetings.md, PRM-S2, PRM-R3, PRM-D13), run as the user: GitHub's
// main into the checkout's origin/main (nothing else of the checkout touched), checked against GitHub, bundled into the
// user's drop, then taken into the mailbox by factory through ADR-0015's wrapper (fast-forward only).
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, renameSync, rmSync } from "node:fs";
import { checkoutPath, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { isProjectRemote, printable } from "./pr-plan.mjs";
import { MAIN_FETCH, syncDryRunLines, takeWords, trackingRefusal } from "./pr-sync-plan.mjs";
import { shellLine } from "./nbs-steps.mjs";

const userEnv = () => Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("GIT_") || /^GIT_(SSH|SSH_COMMAND|ASKPASS)$/.test(key)));
const git = (cwd, args) => spawnSync("git", args, { cwd, encoding: "utf8", env: userEnv(), stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
const failed = (result) => (result.error ? result.error.message : String(result.stderr || result.stdout || "").trim().split("\n").slice(-3).join(" / "));
const stop = (error) => ({ ok: false, error: printable(error) });

/**
 * PRM-R3: nbs pr --sync. Options: dryRun; take() has factory take main.bundle ({ok, error}); say (one line).
 * Returns {ok, error?}.
 */
export const runSync = (config, project, { dryRun, take, say }) => {
  if (!usesWorkspaces(config)) return stop("nbs pr --sync needs workspaces.root: the bundles live in the workspaces (ADR-0015, PRM-D12)");
  const paths = workspacePaths(config, project);
  const checkout = checkoutPath(config, project);
  if (dryRun) {
    for (const line of syncDryRunLines(config, project)) say(line);
    return { ok: true };
  }
  if (!existsSync(`${checkout}/.git`)) return stop(`no checkout at ${checkout}: clone the project there first`);
  const originUrl = git(checkout, ["remote", "get-url", "origin"]);
  if (originUrl.status !== 0) return stop(`${checkout} has no remote origin (GitHub's repo)`);
  // PRM-D13, ADR-0015: main comes from GitHub's main: origin must be the host file's repo.
  const declared = config.projects.find((candidate) => candidate.name === project) ?? {};
  if (declared.owner && declared.repo && !isProjectRemote(originUrl.stdout, declared.owner, declared.repo)) {
    return stop(`${checkout}'s origin is ${originUrl.stdout.trim()}, not github.com/${declared.owner}/${declared.repo} (the host file's): nothing was fetched`);
  }
  say(`+ ${shellLine(["git", ...MAIN_FETCH])}`);
  const fetched = git(checkout, ["-c", "fetch.fsckObjects=true", "-c", "transfer.fsckObjects=true", ...MAIN_FETCH]);
  if (fetched.status !== 0) return stop(`GitHub's main can't be fetched: ${failed(fetched)}`);
  const tracking = git(checkout, ["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"]).stdout.trim() || null;
  const remote = git(checkout, ["ls-remote", "origin", "refs/heads/main"]);
  if (remote.status !== 0) return stop(`git ls-remote origin failed: ${failed(remote)}`);
  const refusal = trackingRefusal(tracking, remote.stdout.split(/\s/)[0] || null);
  if (refusal) return stop(refusal);
  const temporary = `${paths.mainBundle}.new`;
  rmSync(temporary, { force: true });
  const bundled = git(checkout, ["bundle", "create", "--quiet", temporary, "refs/remotes/origin/main"]);
  if (bundled.status !== 0) {
    rmSync(temporary, { force: true });
    return stop(`main.bundle can't be written: ${failed(bundled)}`);
  }
  chmodSync(temporary, 0o640);
  renameSync(temporary, paths.mainBundle);
  say(`+ ${shellLine(takeWords(project))}`);
  const taken = take();
  if (!taken.ok) return stop(`factory's take of main: ${taken.error}`);
  say(`the mailbox's main is now GitHub's main, ${tracking}`);
  return { ok: true };
};
