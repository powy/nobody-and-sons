// Filling the roadmap (spec docs/specs/DIR-director.md, DIR-R5, DIR-R9, DIR-D19, Contracts, "Filling the roadmap"):
// when to fill, and whether a fill's result is accepted. Pure.
import { parseRoadmap } from "./roadmap.mjs";

/** DIR-R5: the roadmap is done when every item is done or blocked (a stop item is no work); an empty one is done. */
export const roadmapDone = (items, tasks) => items.filter((item) => !item.stop).every((item) => ["done", "blocked"].includes(tasks[item.id]?.state));

// Outcomes of a fill that hold the next one until goals.md, settings.json or roadmap.md change: it ran to its own
// end and gave nothing usable. A fill cut short ("stopped": a stop, taskHours, the quota) holds nothing.
const HOLDING = ["nothing", "refused", "failed"];

/**
 * DIR-R5, DIR-R9, DIR-D19: what to do with the roadmap done: { kind: "off" } (keepGoing false), "limit" (too much
 * waits for review), "unchanged" (the last fill gave nothing, or every item it added ended blocked, and nothing
 * changed since), or "fill".
 * @param {{keepGoing: boolean, unreviewed: number, limit: number, lastFill?: {outcome: string, hashes: object, added?: string[]}, hashes: object, tasks?: object}} facts
 */
export const fillDecision = ({ keepGoing, unreviewed, limit, lastFill, hashes, tasks = {} }) => {
  if (!keepGoing) return { kind: "off" };
  if (unreviewed >= limit) return { kind: "limit", unreviewed, limit };
  const same = Boolean(lastFill?.hashes) && ["goals", "settings", "roadmap"].every((key) => lastFill.hashes[key] === hashes[key]);
  if (same && HOLDING.includes(lastFill.outcome)) return { kind: "unchanged" };
  const allBlocked = lastFill?.outcome === "filled" && (lastFill.added ?? []).length > 0 && lastFill.added.every((id) => tasks[id]?.state === "blocked");
  if (same && allBlocked) return { kind: "unchanged" };
  return { kind: "fill" };
};

/** DIR-R9: the mailbox's branches waiting for review: other than main, not merged into main. */
export const countUnreviewed = (branches, merged) => branches.filter((branch) => branch !== "main" && !merged.has(branch)).length;

const sameItem = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * DIR-D19: a fill's result: { ok: true, added: [ids] } when the roadmap still parses, the items before it are
 * unchanged and in order at its start, and every item after them is a new item naming its goal, its id not one of
 * `knownIds` (an old task's: it would count as done at once); { ok: false, error }.
 */
export const checkFill = (beforeText, afterText, knownIds = []) => {
  const before = parseRoadmap(beforeText);
  const after = parseRoadmap(afterText);
  if (!after.ok) return { ok: false, error: `the roadmap no longer parses: ${after.error}` };
  if (!before.ok) return { ok: false, error: `the roadmap before the fill didn't parse: ${before.error}` };
  const kept = after.items.slice(0, before.items.length);
  if (kept.length !== before.items.length || !kept.every((item, index) => sameItem(item, before.items[index]))) {
    return { ok: false, error: "the items before the fill were changed, moved or removed" };
  }
  const added = after.items.slice(before.items.length);
  if (added.some((item) => item.stop)) return { ok: false, error: "a fill adds only items, not a stop" };
  const goalless = added.filter((item) => !item.goal).map((item) => item.id);
  const reused = added.filter((item) => knownIds.includes(item.id)).map((item) => item.id);
  if (reused.length) return { ok: false, error: `${reused.join(", ")}: already the id of a task` };
  if (goalless.length) return { ok: false, error: `${goalless.join(", ")}: added without a goal (each added item names the goal it serves)` };
  return { ok: true, added: added.map((item) => item.id) };
};

/** The text a fill appended to a file: the tail after `start`, or null when it changed more than its end. */
const appended = (start, work) => (work.startsWith(start) ? work.slice(start.length) : null);

/**
 * DIR-D19: a fill's copies merged back into the director's folder. `start`: roadmap.md and suggestions.md when the
 * fill started (also the copies it got); `live`: the folder's now (the user may have changed them meanwhile);
 * `work`: the fill's copies at its end; `cut`: it was ended (stop, taskHours) or refused by the quota; `answered`:
 * it wrote a valid outcome. Returns { outcome ("filled", "nothing", "refused", "failed", "stopped", "set-aside"), reason?,
 * added, roadmap? (the folder's new roadmap.md), suggestions? (its new suggestions.md), notes }.
 */
export const mergeFill = ({ start, live, work, knownIds = [], cut = false, answered = true }) => {
  const notes = [];
  const tail = appended(start.suggestions, work.suggestions);
  if (tail === null) notes.push("suggestions.md was changed, not only added to: its changes are not taken");
  const suggestions = tail ? `${live.suggestions}${live.suggestions && !live.suggestions.endsWith("\n") ? "\n" : ""}${tail}` : undefined;
  const emptyOutcome = cut ? "stopped" : answered ? "nothing" : "failed";
  if (work.roadmap === start.roadmap) return { outcome: emptyOutcome, added: [], suggestions, notes };
  if (live.roadmap !== start.roadmap) {
    // Set aside, not refused: the user's change is a change, so the next fill isn't held for it.
    return { outcome: "set-aside", reason: "roadmap.md was changed in the folder during the fill: the user's version is kept", added: [], suggestions, notes };
  }
  const checked = checkFill(start.roadmap, work.roadmap, knownIds);
  if (!checked.ok) return { outcome: cut ? "stopped" : "refused", reason: checked.error, added: [], suggestions, notes };
  if (checked.added.length === 0) return { outcome: emptyOutcome, added: [], suggestions, notes };
  return { outcome: "filled", added: checked.added, roadmap: work.roadmap, suggestions, notes };
};
