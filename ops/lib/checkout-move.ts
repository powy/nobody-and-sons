// Pure core of the move of the user's checkouts into their workspaces under projects/ (spec docs/specs/LAY-layout.md,
// LAY-R8, LAY-Q5, LAY-S5c, LAY-D17…D20): the checkouts named with --checkout <project>=<path> (the old layout doesn't
// know where they are), each moved as the user (a rename, else a copy, its check and a rename), recorded right after,
// then its worktrees' links rewritten (the nested ones, by the move) and repaired (the others, by git worktree repair).
import { checkoutPath, movedFromRecord, splitFolders, workspacePaths } from "./layout.mjs";
import { copySpaceStops, moveDone, NOT_SPLIT, planTreeMove } from "./move-workspace-plan.mjs";
import { fromStops, isPlainAbsolute, parseRecord, recordStops, recordText, withMoved } from "./moved-record.ts";
import type { MoveRecord } from "./moved-record.ts";

type Config = { root: string; layout?: string; hostName?: string; projects: Array<{ name: string }> };
type Action = Record<string, unknown>;
type Plan = { stops: string[]; actions: Action[]; notes: string[] };
type Observed = { exists?: boolean; kind?: string; git?: string; dev?: number; bytes?: number; unreadable?: boolean };
/**
 * A worktree of the checkout, as read from the checkout's .git/worktrees/<id>/: its path (as recorded; a nested one
 * may still name the old place), whether it is there, whether its .git file can be rewritten, its uncommitted changes
 * (true, false, "unknown"), whether it is locked; points: the checkout its .git file names; backlink: the path the
 * checkout's record of it names.
 */
type Worktree = { id: string; path: string; exists: boolean; writable: boolean; locked?: boolean; dirty: boolean | "unknown"; points: string | null; backlink?: string };
/** One checkout's facts: move-workspace's move facts (source with git: main/linked/none), the workspace and its worktrees/ folder, the worktrees, the local config's paths under the old place. */
type CheckoutFacts = Record<string, unknown> & {
  source?: Observed;
  target?: Observed;
  workspace?: Observed;
  worktreesFolder?: Observed;
  worktrees?: Worktree[];
  configPaths?: Array<{ key: string; value: string }>;
};
type Facts = { from?: string; record?: string | null; checkouts: Record<string, string>; observed: Record<string, CheckoutFacts | undefined> };

const empty = (): Plan => ({ stops: [], actions: [], notes: [] });
const within = (path: string, dir: string): boolean => path === dir || path.startsWith(`${dir}/`);

/** LAY-D17: --checkout <project>=<path>, by project (the first given wins: checkoutArgStops refuses a second). */
export const parseCheckoutArgs = (args: string[]): Record<string, string> =>
  args.reduce<Record<string, string>>((map, arg) => {
    const at = arg.indexOf("=");
    const project = arg.slice(0, at);
    return at > 0 && !(project in map) ? { ...map, [project]: arg.slice(at + 1) } : map;
  }, {});

/** LAY-D17: why the --checkout values can't be moved (none when they can). */
export const checkoutArgStops = (config: Config, args: string[]): string[] => {
  const declared = config.projects.map((project) => project.name);
  const projects = splitFolders(config.root).projects;
  const seen = new Set<string>();
  return args.flatMap((arg) => {
    const at = arg.indexOf("=");
    if (at <= 0) return [`--checkout ${arg}: give <project>=<path>`];
    const project = arg.slice(0, at);
    const path = arg.slice(at + 1);
    if (seen.has(project)) return [`--checkout ${project} is given twice`];
    seen.add(project);
    if (!declared.includes(project)) return [`${project} is not a project of this host (config/hosts/${config.hostName ?? "<host>"}.json)`];
    if (!isPlainAbsolute(path)) return [`--checkout ${project}=${path}: a plain absolute path is needed (no empty, . or .. segments, not /)`];
    if (path === checkoutPath(config, project)) return [`--checkout ${project}=${path} is already in place: drop --checkout ${project}`];
    if (within(path, projects) || within(projects, path)) return [`--checkout ${project}=${path} overlaps ${projects}, where the checkouts go: give the checkout's old place`];
    return [];
  });
};

/** A folder of the user's: made when missing (as add-project makes it, WS-Q7), stopped on when not a folder. */
const userFolder = (path: string, observed: Observed | undefined): Plan => {
  if (!observed?.exists) return { ...empty(), actions: [{ type: "makeUserDir", path, mode: 0o755 }] };
  return observed.kind === "dir" ? empty() : { ...empty(), stops: [`${path} is not a folder (or is a link): fix it by hand, then run again`] };
};

/** A worktree's place once moved: a nested one (under the old place) under the target, the others where they are. */
const placeOf = (path: string, old: string, target: string): string => (within(path, old) ? `${target}${path.slice(old.length)}` : path);

/** LAY-D19: why the repair would break a worktree: missing, or its .git file can't be rewritten; its changes named. */
const worktreeStops = (project: string, worktree: Worktree): string[] => {
  const changes = worktree.dirty === true ? ", which has uncommitted changes," : "";
  if (!worktree.exists) {
    const unlock = worktree.locked ? `git worktree unlock ${worktree.path}, then ` : "";
    return [`worktree ${worktree.path} of ${project} is missing: the move can't repair it (its uncommitted changes can't be seen): mount it, or ${unlock}git worktree prune once you no longer need it, then run again`];
  }
  if (!worktree.writable) return [`${worktree.path}/.git can't be rewritten by you: the repair would fail and the worktree${changes} would lose its checkout: make it writable, then run again`];
  return [];
};

/**
 * LAY-R8, LAY-D9, D19, D20: one checkout's plan: its workspace folders; the move (planTreeMove: a rename, else a copy,
 * its check with git's, and a rename; the old copy left); the record right after; the nested worktrees' two links
 * rewritten to the target (the checkout's record of each first, then its .git file); the others repaired by git.
 */
const planOne = (config: Config, project: string, old: string, facts: CheckoutFacts, recorded: string[]): Plan & { done: string | null } => {
  const target = checkoutPath(config, project) as string;
  const ws = workspacePaths(config, project) as { workspace: string; worktrees: string };
  const folders = [userFolder(ws.workspace, facts.workspace), userFolder(ws.worktrees, facts.worktreesFolder)];
  const source = facts.source ?? { exists: false };
  const targetFacts = facts.target ?? { exists: false };
  const early = [...folders.flatMap((plan) => plan.stops)];
  if (source.exists && !targetFacts.exists && source.kind === "dir" && source.git !== "main") {
    early.push(source.git === "linked" ? `${old} is a linked worktree, not the main checkout: give the main checkout (git rev-parse --git-common-dir in it names its .git)` : `${old} is not a git checkout (no .git folder): give the main checkout`);
  }
  if (early.length) return { ...empty(), stops: early, done: null };
  const tree = planTreeMove({ from: old, to: target, git: true, keep: null }, { ...facts, source, target: targetFacts }, { recorded }) as Plan;
  if (tree.stops.length) return { ...tree, done: null };
  const moving = tree.actions.length > 0;
  const done = moving || moveDone({ to: target }, { ...facts, source, target: targetFacts }, recorded);
  if (!done) return { ...tree, done: null };
  const worktrees = (facts.worktrees ?? []).map((worktree) => ({ ...worktree, place: placeOf(worktree.path, old, target), nested: within(worktree.path, old) || within(worktree.path, target) }));
  const relink = worktrees.filter((worktree) => worktree.nested && (moving || worktree.points !== target || (worktree.backlink !== undefined && worktree.backlink !== worktree.place)));
  const repair = worktrees.filter((worktree) => !worktree.nested && (moving || worktree.points !== target));
  const involved = moving ? worktrees : [...relink, ...repair];
  const stops = involved.flatMap((worktree) => worktreeStops(project, worktree));
  if (stops.length) return { ...empty(), stops, notes: tree.notes, done: null };
  const copied = tree.actions.some((action) => action.type === "copyTree");
  return {
    stops: [],
    actions: [
      ...folders.flatMap((plan) => plan.actions),
      ...tree.actions,
      ...(relink.length ? [{ type: "relinkWorktrees", checkout: target, worktrees: relink.map((worktree) => ({ id: worktree.id, path: worktree.place })) }] : []),
      ...(repair.length ? [{ type: "repairWorktrees", checkout: target, paths: repair.map((worktree) => worktree.path) }] : []),
    ],
    notes: [
      ...tree.notes,
      ...(copied ? [`don't work in ${old}: commits made there won't be in ${target}; its records still name your worktrees (don't run git worktree commands in it); rm -rf ${old} once you have checked ${target}`] : []),
      ...(moving ? [`Editors and shells open in ${old} still point there: reopen them in ${target}`] : []),
      ...(moving ? worktrees.filter((worktree) => !worktree.nested).map((worktree) => `${worktree.path} stays where it is (repaired): git worktree move ${worktree.path} ${ws.worktrees}/${worktree.path.slice(worktree.path.lastIndexOf("/") + 1)} to have it with the others`) : []),
      ...(facts.configPaths ?? []).map(({ key, value }) => `${key} names ${value}, under the old place: change it (git config ${key} …) once moved`),
    ],
    done: target,
  };
};

const writeRecord = (path: string, record: MoveRecord, description: string): Action => ({ type: "writeUserFile", path, content: recordText(record), description });

/**
 * LAY-R8, LAY-S5c: the checkouts' plan, as the user: the record (written before the first move when missing, LAY-D9),
 * then for each project named with --checkout its folders, its move, the record right after, its worktrees' links.
 * A project without --checkout is left (a note when its checkout isn't in place).
 * @param facts from (--from), record (its text, null when missing), checkouts (by project), observed (by project)
 */
export const planCheckoutMoves = (config: Config, facts: Facts): Plan => {
  if (config.layout !== "split") return { ...empty(), stops: [NOT_SPLIT] };
  const early = fromStops(config, facts.from);
  if (early.length) return { ...empty(), stops: early };
  const from = facts.from as string;
  const recordPath = movedFromRecord(config) as string;
  const record = parseRecord(facts.record);
  const recorded = recordStops(record, from, recordPath);
  if (recorded.length || record === "unreadable") return { ...empty(), stops: recorded };
  const argStops = checkoutArgStops(config, Object.entries(facts.checkouts).map(([project, path]) => `${project}=${path}`));
  if (argStops.length) return { ...empty(), stops: argStops };
  const unnamed = config.projects
    .filter((project) => !(project.name in facts.checkouts) && !facts.observed[project.name]?.target?.exists)
    .map((project) => `${project.name}'s checkout isn't moved: give --checkout ${project.name}=<path>, or clone it into ${checkoutPath(config, project.name)}`);
  const current: MoveRecord = record ?? { from, moved: [] };
  const named = config.projects.filter((project) => project.name in facts.checkouts);
  const plans = named.map((project) => ({ project: project.name, plan: planOne(config, project.name, facts.checkouts[project.name], facts.observed[project.name] ?? {}, current.moved) }));
  // The spec's constraint (as move-workspace's): the copies need their size plus 10 % free on the target's filesystem.
  const space = copySpaceStops(plans.map(({ project, plan }) => ({ move: { from: facts.checkouts[project], to: checkoutPath(config, project) as string }, facts: facts.observed[project] ?? {}, plan })));
  const stops = [...plans.flatMap(({ plan }) => plan.stops), ...space];
  const notes = [...plans.flatMap(({ plan }) => plan.notes), ...unnamed];
  if (stops.length) return { stops, actions: [], notes };
  const moving = plans.some(({ plan }) => plan.actions.some((action) => action.type === "renamePath"));
  // Each move recorded right after its rename, before its links change (a resume never relies on the copy matching).
  const steps = plans.reduce<{ record: MoveRecord; actions: Action[] }>(
    (acc, { plan }) => {
      const next = plan.done ? withMoved(acc.record, [plan.done]) : acc.record;
      const recordIt = next.moved.length !== acc.record.moved.length ? [writeRecord(recordPath, next, "the moves finished")] : [];
      const at = plan.actions.findIndex((action) => action.type === "relinkWorktrees" || action.type === "repairWorktrees");
      const split = at === -1 ? plan.actions.length : at;
      return { record: next, actions: [...acc.actions, ...plan.actions.slice(0, split), ...recordIt, ...plan.actions.slice(split)] };
    },
    { record: current, actions: [] },
  );
  const first = record === null && moving ? [writeRecord(recordPath, current, "the old root, before any move")] : [];
  return { stops: [], actions: [...first, ...steps.actions], notes };
};
