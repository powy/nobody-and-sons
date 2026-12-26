// A run of the sync timer (spec docs/specs/FLW-follow-main-and-corrections.md, FLW-R1, R14, R15), run as the user by
// ops/sync-main.mjs: GitHub's main into each mailbox, then the open PRs follow their branches, then the merged branches
// are retired. The entry script gives it factory's wrappers (sudo) and the two streams; the tests give their own.
import { followOpenPrs } from "./pr-follow-io.mjs";
import { printable } from "./pr-plan.mjs";
import { runSync } from "./pr-sync-io.mjs";
import { syncReport } from "./sync-main-plan.mjs";

/** A step's result: a wrapper's (stdout), or one project's part of the run. */
export type StepResult = { ok: boolean; error?: string; stdout?: string };

/** What the sync (runSync) and the follow (followOpenPrs) return for one project. */
type ProjectResult = StepResult & { busy?: boolean; moved?: boolean; sha?: string | null };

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

/** The run over `projects` (syncTargets' names); returns its exit code: 1 when any project's part failed. */
export const syncProjects = (config: object, projects: string[], options: SyncRunOptions): number => {
  const { dryRun, take, retire, factoryGid, say, sayError } = options;
  const sync = (project: string): ProjectResult => runSync(config, project, { dryRun, take: () => take(project), factoryGid, say: dryRun ? say : () => {}, unattended: true });
  const results = projects.map((project) => ({ project, ...sync(project) }));
  // A sync of yours (nbs pr) running for that project: it brings main in itself, so this is no failure.
  for (const busy of results.filter((result) => result.busy)) say(`${busy.project}: skipped, ${busy.error}`);
  const counted = results.map((result) => (result.busy ? { project: result.project, ok: true, moved: false } : result));
  // Each line on its own stream: a failure is an error in the journal, a moved main is not.
  for (const result of counted) for (const line of syncReport([result]).lines) (result.ok ? say : sayError)(line);
  // FLW-R14: then the branches on GitHub follow the director's refreshes, for each project whose sync went through
  // (one that failed, or found nbs pr running, waits for the next run). Each push is said, in a real run too.
  const followed = results.filter((result) => result.ok && !result.busy).map(({ project }) => ({ project, ...followSafely(config, project, options) }));
  for (const failure of followed.filter((result) => !result.ok)) sayError(`${failure.project}: open PRs not followed: ${failure.error}`);
  // FLW-R15: then the mailbox's merged branches are retired, by factory's wrapper, for the same projects; not while
  // nbs pr holds the project's lock (one at a time, FLW-R1): the next run does it.
  const retired = followed.filter((result) => !result.busy).map(({ project }) => ({ project, ...retire(project) }));
  for (const failure of retired.filter((result) => !result.ok)) sayError(`${failure.project}: merged branches not retired: ${failure.error}`);
  const failedAfterSync = [...followed, ...retired].some((result) => !result.ok);
  return failedAfterSync ? 1 : syncReport(counted).exitCode;
};
