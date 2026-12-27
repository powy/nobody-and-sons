// Pure core of the move of the user's run logs and state into nbs-instance/state/ (spec docs/specs/LAY-layout.md,
// LAY-R6, LAY-R8, LAY-S5a), and of the move's record (LAY-D8, D9): the old root and each finished move's target,
// written by the user (ops/move-user-state.mjs, run by migrate-layout).
import { instanceFolder, movedFromRecord, userStatePaths } from "./layout.mjs";
import { copySpaceStops, moveDone, NOT_SPLIT, planTreeMove } from "./move-workspace-plan.mjs";
import { fromStops, parseRecord, recordStops, recordText, withMoved } from "./moved-record.ts";
import type { MoveRecord } from "./moved-record.ts";

export { recordMoved } from "./moved-record.ts";

type Config = { root: string; layout?: string };
type Env = Record<string, string | undefined>;
type Observed = { exists?: boolean; kind?: string; unreadable?: boolean };
type Action = Record<string, unknown>;
type Plan = { stops: string[]; actions: Action[]; notes: string[] };
/** One move's facts, as move-workspace's (source, target, targetDev, targetFree, leftover, matches). */
type MoveFacts = Record<string, unknown>;
/** What the shell observed: from (--from), record (its text, null when missing), instance and state, moves (by what). */
type Facts = Record<string, unknown> & { moves?: Record<string, MoveFacts> };

/** The user's state folders, by their userStatePaths key. */
const WHAT = ["uiRuns", "provisionLogs", "prune", "reviews", "ui"] as const;

/** LAY-R6, R8: the user's state folders, from where the old layout put them (XDG_STATE_HOME's rules) to nbs-instance/state/. */
export const userStateMoves = (config: Config, env: Env, home: string): Array<{ what: string; from: string; to: string }> => {
  const old = userStatePaths({ ...config, layout: undefined }, env, home) as Record<string, string>;
  const neu = userStatePaths(config, env, home) as Record<string, string>;
  return WHAT.map((what) => ({ what, from: old[what], to: neu[what] }));
};

type Move = { what: string; from: string; to: string };

/**
 * PRV-R9, PRV-D9: the rename of the review reports' folder on a host already on the split layout: <state>/meetings to
 * <state>/reviews; null on the old layout (nbs review needs the split layout).
 */
export const reviewsRename = (config: Config, env: Env, home: string): Move | null => {
  if (config.layout !== "split") return null;
  const paths = userStatePaths(config, env, home) as Record<string, string>;
  return { what: "reviewsRename", from: paths.reviewsBeforeRename, to: paths.reviews };
};

/**
 * PRV-D9: the old layout's folder of the reports against <state>/meetings: the move as it was before PRV-S4, observed so
 * that <state>/meetings is renamed only when it is that move's result (move-user-state).
 */
export const reviewsLegacyMove = (config: Config, env: Env, home: string): Move | null => {
  const rename = reviewsRename(config, env, home);
  if (!rename) return null;
  const old = userStatePaths({ ...config, layout: undefined }, env, home).reviews as string;
  return { what: "reviewsLegacy", from: old, to: rename.from };
};

/**
 * PRV-R9, PRV-D9: the rename's plan: <state>/meetings alone is renamed (LAY-R8's rename); nothing there, or renamed
 * before, nothing to do or say; both there, refused (the user decides what to keep: never merged by a script). Only
 * ever a rename: <state>/meetings on another filesystem (a mount) is refused, never copied (a copy would leave it, and
 * nbs review prepare refused while it is there). Unreadable, not a folder, a leftover copy: LAY-R8's stops.
 */
export const planReviewsRename = (move: Move, facts: MoveFacts): Plan => {
  const source = facts.source as (Observed & { dev?: unknown }) | undefined;
  const target = facts.target as Observed | undefined;
  const tree = () => planTreeMove({ ...move, git: false, keep: null }, facts, { recorded: [] }) as Plan;
  if (!source?.exists && !source?.unreadable) return empty();
  if (source.unreadable || target?.unreadable || facts.leftover) return tree();
  if (target?.exists) return { ...empty(), stops: [`${move.to} and ${move.from} both exist: move the files of ${move.from} into ${move.to} by hand (or remove the one you no longer need), then run again`] };
  if (source.kind !== "dir") return tree();
  if (source.dev !== facts.targetDev) return { ...empty(), stops: [`${move.from} is on another filesystem than ${move.to.slice(0, move.to.lastIndexOf("/"))} (a mount?): rename it to ${move.to} by hand (or unmount it), then run again`] };
  return tree();
};

/** What planUserStateMoves does about the reports' folder under its old name (PRV-D9). */
type LegacyReviews = { plan: Plan; skips: (move: Move) => boolean; recordedFor: (move: Move, moved: string[]) => string[]; finished: string[] };

/**
 * PRV-R9, PRV-D9: <state>/meetings (a split host before PRV-S4) is renamed to <state>/reviews only when it is the old
 * folder's move: recorded under that name, the old folder gone, or matching it (LAY-D9: never guessed); the old folder
 * is then not moved again, and a move not yet recorded is recorded under its new target. A move recorded under the old
 * name counts for the new one. An unreadable old folder, or one with other content: stops.
 */
const planLegacyReviews = (rename: Move, legacy: Move, observed: (what: string) => MoveFacts, moved: string[]): LegacyReviews => {
  const meetings = observed(rename.what).source as Observed | undefined;
  const there = Boolean(meetings?.exists || meetings?.unreadable);
  const recorded = moved.includes(legacy.to);
  const old = observed(legacy.what);
  const oldSource = old.source as Observed | undefined;
  const stop = (text: string): Plan => ({ ...empty(), stops: [text] });
  const decide = (): Plan => {
    if (!there) return empty();
    // Recorded, or a folder the rename itself refuses (unreadable, not a folder): the rename's own plan says it.
    if (recorded || meetings?.unreadable || meetings?.kind !== "dir") return planReviewsRename(rename, observed(rename.what));
    if (oldSource?.unreadable) return stop(`${legacy.from} can't be read by you: fix its owner (sudo chown -R "$(id -un)" ${legacy.from}) or remove it, then run again (it is compared with ${legacy.to} before the rename)`);
    if (moveDone(legacy, old, moved)) return planReviewsRename(rename, observed(rename.what));
    return stop(`${legacy.from} and ${legacy.to} both hold reports, and ${legacy.to} is not recorded as moved from it: merge them by hand into ${legacy.to} (or remove the one you no longer need), then run again`);
  };
  const plan = decide();
  return {
    plan,
    skips: (move) => there && move.to === rename.to,
    recordedFor: (move, list) => (move.to === rename.to && recorded ? [...list, rename.to] : list),
    finished: there && !recorded && plan.actions.length ? [rename.to] : [],
  };
};

/** LAY-R8 (review of LAY-S5a, m3): provision-vm's fact: the old root the record names, null without one, "unreadable". */
export const movedFromFact = (text: string | null | undefined): string | null | "unreadable" => {
  const record = parseRecord(text);
  return record === null || record === "unreadable" ? record : record.from;
};

/**
 * LAY-D9 (review of LAY-S5a, C-B1): the targets proven moved: there, and their source gone (renamed) or matching
 * (copied); never a target whose source never existed, or one that doesn't match.
 */
export const provenTargets = (moves: Array<{ what: string; to: string }>, observed: Record<string, MoveFacts>): string[] =>
  moves.filter((move) => observed[move.what] && moveDone(move, observed[move.what])).map((move) => move.to);

/** LAY-D8: the old root the record names, or null when missing or not a record. */
export const parseMovedFrom = (text: string | null | undefined): string | null => {
  const record = parseRecord(text);
  return record === null || record === "unreadable" ? null : record.from;
};

const empty = (): Plan => ({ stops: [], actions: [], notes: [] });

/** A folder of the user's: made when missing (mode given), stopped on when not a folder. */
const userFolder = (path: string, observed: Observed | undefined, mode: number): Plan => {
  if (!observed?.exists) return { ...empty(), actions: [{ type: "makeUserDir", path, mode }] };
  return observed.kind === "dir" ? empty() : { ...empty(), stops: [`${path} is not a folder (or is a link): fix it by hand, then run again`] };
};

const writeRecord = (path: string, record: MoveRecord, description: string): Action => ({ type: "writeUserFile", path, content: recordText(record), description });

/**
 * LAY-R8, D8, D9: the plan: nbs-instance/ and its state/ when missing (the user's, 755 and 700); the record before any
 * move (a resume finds it); each folder's move (a rename, else a copy, its check and a rename; a recorded target is
 * done, LAY-D9); the record listing every finished move last. recordOnly: migrate-layout's first step, the record alone.
 * @param facts from (--from), record (its text, null when missing), instance and state (observed), moves (by what)
 */
export const planUserStateMoves = (
  config: Config,
  env: Env,
  home: string,
  facts: Facts,
  { recordOnly = false }: { recordOnly?: boolean } = {},
): Plan => {
  if (config.layout !== "split") return { ...empty(), stops: [NOT_SPLIT] };
  const early = fromStops(config, facts.from as string | undefined);
  if (early.length) return { ...empty(), stops: early };
  const from = facts.from as string;
  const recordPath = movedFromRecord(config) as string;
  const record = parseRecord(facts.record as string | null);
  const instance = instanceFolder(config) as string;
  const state = userStatePaths(config, env, home).state as string;
  const folders = [userFolder(instance, (facts.instance as Observed | undefined) ?? { exists: true, kind: "dir" }, 0o755), userFolder(state, facts.state as Observed | undefined, 0o700)];
  const stops = [...recordStops(record, from, recordPath), ...folders.flatMap((plan) => plan.stops)];
  if (stops.length || record === "unreadable") return { ...empty(), stops };
  const made = folders.flatMap((plan) => plan.actions);
  const current: MoveRecord = record ?? { from, moved: [] };
  if (recordOnly) return { ...empty(), actions: [...made, ...(record === null ? [writeRecord(recordPath, current, "the old root, before any move")] : [])] };
  const moves = userStateMoves(config, env, home);
  const observed = (what: string): MoveFacts => facts.moves?.[what] ?? { source: { exists: false }, target: { exists: false } };
  const legacy = planLegacyReviews(reviewsRename(config, env, home) as Move, reviewsLegacyMove(config, env, home) as Move, observed, current.moved);
  const plans = moves.map((move) => (legacy.skips(move) ? empty() : (planTreeMove({ ...move, git: false, keep: null }, observed(move.what), { recorded: legacy.recordedFor(move, current.moved) }) as Plan)));
  // Review of LAY-S5a (S3): the copies need their size plus 10 % free on the target's filesystem, counted together.
  const planStops = [...legacy.plan.stops, ...plans.flatMap((plan) => plan.stops)];
  const moveStops = planStops.length ? planStops : copySpaceStops(moves.map((move, index) => ({ move, facts: observed(move.what), plan: plans[index] })));
  if (moveStops.length) return { ...empty(), stops: moveStops, notes: [...legacy.plan.notes, ...plans.flatMap((plan) => plan.notes)] };
  const moving = moves.filter((_, index) => plans[index].actions.length);
  const finished = [...moves.filter((move) => !legacy.skips(move) && (moving.includes(move) || moveDone(move, observed(move.what), current.moved))).map((move) => move.to), ...legacy.finished];
  const next = withMoved(current, finished);
  const changed = record === null || next.moved.length !== current.moved.length;
  return {
    stops: [],
    actions: [
      ...made,
      ...(record === null && (moving.length || legacy.plan.actions.length) ? [writeRecord(recordPath, current, "the old root, before any move")] : []),
      ...legacy.plan.actions,
      ...plans.flatMap((plan) => plan.actions),
      ...(changed ? [writeRecord(recordPath, next, "the moves finished")] : []),
    ],
    notes: [...legacy.plan.notes, ...plans.flatMap((plan) => plan.notes)],
  };
};

/**
 * LAY-D9: migrate-layout's record of one project's moves, once its move-workspace step exited 0: the project's targets
 * appended to the record (a target whose source didn't exist is never taken for a left copy: there is none).
 * @param targets the project's move targets (projectMoves)
 */
export const planRecordMoved = (config: Config, from: string | undefined, text: string | null, targets: string[]): Plan => {
  if (config.layout !== "split") return { ...empty(), stops: [NOT_SPLIT] };
  const early = fromStops(config, from);
  if (early.length) return { ...empty(), stops: early };
  const recordPath = movedFromRecord(config) as string;
  const record = parseRecord(text);
  if (record === null) return { ...empty(), stops: [`${recordPath} is missing: migrate-layout records the old root first (move-user-state --record-only); run it again`] };
  const stops = recordStops(record, from as string, recordPath);
  if (stops.length || record === "unreadable") return { ...empty(), stops };
  const next = withMoved(record, targets);
  return next.moved.length === record.moved.length ? empty() : { ...empty(), actions: [writeRecord(recordPath, next, "the moves finished")] };
};
