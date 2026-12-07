// Filling the roadmap (spec docs/specs/DIR-director.md, DIR-R5, DIR-R9, DIR-D19, Contracts, "Filling the roadmap"):
// when to fill, and whether a fill's result is accepted. Pure.
import { parseRoadmap } from "./roadmap.mjs";

/** DIR-R5: the roadmap is done when every item is done or blocked (a stop item is no work); an empty one is done. */
export const roadmapDone = (items, tasks) => items.filter((item) => !item.stop).every((item) => ["done", "blocked"].includes(tasks[item.id]?.state));

/**
 * DIR-R5, DIR-R9, DIR-D19: what to do with the roadmap done: { kind: "off" } (keepGoing false), "limit" (too much
 * waits for review), "unchanged" (the last fill added nothing and nothing changed since), or "fill".
 * @param {{keepGoing: boolean, unreviewed: number, limit: number, lastFill?: {outcome: string, hashes: object}, hashes: object}} facts
 */
export const fillDecision = ({ keepGoing, unreviewed, limit, lastFill, hashes }) => {
  if (!keepGoing) return { kind: "off" };
  if (unreviewed >= limit) return { kind: "limit", unreviewed, limit };
  const same = lastFill?.hashes && ["goals", "settings", "roadmap"].every((key) => lastFill.hashes[key] === hashes[key]);
  if (lastFill?.outcome !== "filled" && lastFill?.outcome !== undefined && same) return { kind: "unchanged" };
  return { kind: "fill" };
};

/** DIR-R9: the mailbox's branches waiting for review: other than main, not merged into main. */
export const countUnreviewed = (branches, merged) => branches.filter((branch) => branch !== "main" && !merged.has(branch)).length;

const sameItem = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * DIR-D19: a fill's result: { ok: true, added: [ids] } when the roadmap still parses, the items before it are
 * unchanged and in order at its start, and every item after them is a new item naming its goal; { ok: false, error }.
 */
export const checkFill = (beforeText, afterText) => {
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
  if (goalless.length) return { ok: false, error: `${goalless.join(", ")}: added without a goal (each added item names the goal it serves)` };
  return { ok: true, added: added.map((item) => item.id) };
};
