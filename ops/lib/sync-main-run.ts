// A run of the sync timer (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R1, R14, R15), run as the user by
// ops/sync-main.mjs: GitHub's main into each mailbox, then the open PRs follow their branches, then the merged branches
// are retired. The entry script gives it factory's wrappers (sudo) and the two streams; the tests give their own.
import { readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { workspacePaths } from "./layout.mjs";
import { followOpenPrs } from "./pr-follow-io.mjs";
import { printable } from "./pr-plan.mjs";
import { mainsNow, runSync } from "./pr-sync-io.mjs";
import { mainHeld, syncReport, wouldBringLine } from "./sync-main-plan.mjs";

/** A step's result: a wrapper's (stdout), or one project's part of the run. */
export type StepResult = { ok: boolean; error?: string; stdout?: string };

/** What the sync (runSync) and the follow (followOpenPrs) return for one project. */
type ProjectResult = StepResult & { busy?: boolean; moved?: boolean; sha?: string | null; github?: string | null; mailbox?: string | null; unreached?: boolean };

export type SyncRunOptions = {
  dryRun: boolean;
  /** factory's take of main.bundle, for one project; its error carries the wrapper's own words. */
  take: (project: string) => StepResult;
  /** factory's branches.bundle, for one project. */
  bundle: (project: string) => StepResult;
  /** factory's nbs-retire-merged, for one project. */
  retire: (project: string) => StepResult;
  factoryGid: number | undefined;
  factoryUid: number | undefined;
  say: (line: string) => void;
  sayError: (line: string) => void;
};

/** FLW-R14 (review): one project's unexpected error is its failure, said; the other projects go on. */
const followSafely = (config: object, project: string, { dryRun, bundle, factoryUid, say }: SyncRunOptions): ProjectResult => {
  try {
    return followOpenPrs(config, project, { dryRun, bundle: () => bundle(project), factoryUid, say, unattended: true });
  } catch (error) {
    return { ok: false, error: printable(String((error as Error).message ?? error).split("\n")[0]) };
  }
};

/** FLW-D23: the pair of commits whose failure was said, in the user's workspace; null when missing or bad. */
const heldFile = (config: object, project: string): string => `${workspacePaths(config, project).workspace}/main-held.json`;
const readHeld = (file: string): { github: string | null; mailbox: string | null } | null => {
  try {
    const parsed = JSON.parse(readFileSync(file, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
};
const writeHeld = (file: string, remember: object | null): void => {
  if (remember === null) return rmSync(file, { force: true });
  writeFileSync(`${file}.tmp`, `${JSON.stringify(remember, null, 2)}\n`);
  renameSync(`${file}.tmp`, file);
};

/** FLW-D23: main-held.json brought up to this run's result; returns whether the result is a failure to say now. */
const rememberResult = (config: object, project: string, result: ProjectResult, sayError: (line: string) => void): boolean => {
  const file = heldFile(config, project);
  const { say, remember } = mainHeld(readHeld(file), result);
  try {
    writeHeld(file, remember);
  } catch (error) {
    sayError(printable(`${project}: ${file} can't be written, so a failure is said again at each run: ${(error as Error).message}`));
  }
  return say;
};

/** The run over `projects` (syncTargets' names); returns its exit code: 1 when any project's part failed. */
export const syncProjects = (config: object, projects: string[], options: SyncRunOptions): number => {
  const { dryRun, take, retire, factoryGid, say, sayError } = options;
  const sync = (project: string): ProjectResult => {
    const result: ProjectResult = runSync(config, project, { dryRun, take: () => take(project), factoryGid, say: dryRun ? say : () => {}, unattended: true });
    return dryRun && result.ok ? mainsNow(config, project, { unattended: true }) : result;
  };
  const results = projects.map((project) => ({ project, ...sync(project) }));
  // A sync of yours (nbs pr) running for that project: it brings main in itself, so this is no failure.
  for (const busy of results.filter((result) => result.busy)) say(`${busy.project}: skipped, ${busy.error}`);
  if (dryRun) for (const result of results.filter(({ ok }) => ok)) say(wouldBringLine(result.project, result));
  // FLW-D23: a dry run says every failure it meets and remembers none; a busy project keeps what was said.
  const newFailures = new Map(results.filter((result) => !result.busy).map((result) => [result.project, dryRun || rememberResult(config, result.project, result, sayError)]));
  const counted = results.map((result) => (result.busy ? { project: result.project, ok: true, moved: false } : result));
  // Each line on its own stream: a failure is an error in the journal, a moved main is not.
  const toSay = counted.filter((result) => result.ok || newFailures.get(result.project));
  for (const result of toSay) for (const line of syncReport([result]).lines) (result.ok ? say : sayError)(line);
  // FLW-R14, FLW-D23: then the branches on GitHub follow the director's refreshes, whatever became of main; a project
  // where nbs pr runs waits for the next run. Each push is said, in a real run too.
  const followed = results.filter((result) => !result.busy).map(({ project }) => ({ project, ...followSafely(config, project, options) }));
  // GitHub not reached for main either is one failure, main's; any other failure of the follow is its own.
  const mainUnreached = new Set(results.filter((result) => result.unreached).map(({ project }) => project));
  for (const failure of followed.filter((result) => !result.ok && !(result.unreached && mainUnreached.has(result.project)))) {
    sayError(`${failure.project}: open PRs not followed: ${failure.error}`);
  }
  // FLW-R15: then the mailbox's merged branches are retired, by factory's wrapper, only where the sync went through (a
  // mailbox main GitHub lacks never decides a deletion); not while nbs pr holds the project's lock (one at a time,
  // FLW-R1): the next run does it.
  const synced = new Set(results.filter((result) => result.ok).map(({ project }) => project));
  const retired = followed.filter((result) => !result.busy && synced.has(result.project)).map(({ project }) => ({ project, ...retire(project) }));
  for (const failure of retired.filter((result) => !result.ok)) sayError(`${failure.project}: merged branches not retired: ${failure.error}`);
  const failedAfterSync = [...followed, ...retired].some((result) => !result.ok);
  return failedAfterSync ? 1 : syncReport(counted).exitCode;
};
