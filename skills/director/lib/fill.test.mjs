// Unit tests of filling the roadmap (spec docs/specs/DIR-director.md, DIR-R5, DIR-R9, DIR-D19, Contracts, "Filling
// the roadmap").
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFill, countUnreviewed, fillDecision, mergeFill, roadmapDone } from "./fill.mjs";
import { parseRoadmap } from "./roadmap.mjs";

const items = (text) => parseRoadmap(text).items;
const task = (state) => ({ state });

test("DIR-R5: the roadmap is done when every item is done or blocked; an empty one is done", () => {
  assert.equal(roadmapDone(items("- a: A\n- b: B\n"), { a: task("done"), b: task("blocked") }), true);
  assert.equal(roadmapDone([], {}), true);
  assert.equal(roadmapDone(items("- a: A\n- b: B\n"), { a: task("done") }), false, "b not started");
  assert.equal(roadmapDone(items("- a: A\n"), { a: task("waiting") }), false);
  assert.equal(roadmapDone(items("- a: A\n"), { a: task("running") }), false);
  assert.equal(roadmapDone(items("- a: A\n- b: B\n  - after: a\n"), { a: task("done"), b: task("waiting") }), false, "an item waiting for a merge is left");
  assert.equal(roadmapDone(items("- a: A\n- stop\n"), { a: task("done") }), true, "a stop item is no work");
});

const hashes = { goals: "g1", settings: "s1", roadmap: "r1" };

test("DIR-R5: keepGoing off: the roadmap is done, nothing is filled", () => {
  assert.deepEqual(fillDecision({ keepGoing: false, unreviewed: 0, limit: 20, lastFill: undefined, hashes }), { kind: "off" });
});

test("DIR-R9: at the unreviewed limit or past it, nothing is filled; below it, a fill", () => {
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 20, limit: 20, lastFill: undefined, hashes }), { kind: "limit", unreviewed: 20, limit: 20 });
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 3, limit: 0, lastFill: undefined, hashes }), { kind: "limit", unreviewed: 3, limit: 0 });
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 19, limit: 20, lastFill: undefined, hashes }), { kind: "fill" });
});

test("DIR-R9: the limit holds before the unchanged-fill rule", () => {
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 5, limit: 1, lastFill: { outcome: "nothing", hashes }, hashes }), { kind: "limit", unreviewed: 5, limit: 1 });
});

test("DIR-D19: a fill that added nothing isn't run again until goals, settings or roadmap change", () => {
  const nothing = { outcome: "nothing", hashes };
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: nothing, hashes }), { kind: "unchanged" });
  for (const key of ["goals", "settings", "roadmap"]) {
    assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: nothing, hashes: { ...hashes, [key]: "changed" } }), { kind: "fill" }, key);
  }
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: { outcome: "filled", hashes }, hashes }), { kind: "fill" }, "after a fill that added items");
});

test("DIR-R9: branches waiting for review: the mailbox's other than main, not merged into main", () => {
  assert.equal(countUnreviewed(["main", "feat/a", "feat/b", "fix/c"], new Set(["main", "feat/b"])), 2);
  assert.equal(countUnreviewed(["main"], new Set(["main"])), 0);
  assert.equal(countUnreviewed([], new Set()), 0);
});

const before = "# Roadmap\n- a: First\n  - branch: fix/a\n- b: Second\n";

test("DIR-D19: a fill appending items that each name their goal is accepted, its new ids listed", () => {
  const after = `${before}- c: Third\n  - goal: Ship it\n- d: Fourth\n  - goal: Long-term: speed\n  - after: c\n`;
  assert.deepEqual(checkFill(before, after), { ok: true, added: ["c", "d"] });
  assert.deepEqual(checkFill(before, before), { ok: true, added: [] });
});

test("DIR-D19: a fill is refused when an added item names no goal, the user's items changed or moved, or the roadmap breaks", () => {
  const refused = (after, pattern, label = after) => {
    const result = checkFill(before, after);
    assert.equal(result.ok, false, label);
    assert.match(result.error, pattern);
  };
  refused(`${before}- c: Third\n`, /c.*goal/);
  refused("# Roadmap\n- b: Second\n- a: First\n  - branch: fix/a\n- c: C\n  - goal: G\n", /items before the fill/);
  refused("# Roadmap\n- a: First, renamed\n  - branch: fix/a\n- b: Second\n- c: C\n  - goal: G\n", /items before the fill/);
  refused("# Roadmap\n- a: First\n- b: Second\n- c: C\n  - goal: G\n", /items before the fill/, "an option removed");
  refused("# Roadmap\n- a: First\n  - branch: fix/a\n", /items before the fill/, "an item removed");
  refused(`${before}- c: Third\n  - goal: G\n  - nope: x\n`, /roadmap/);
  refused(`${before}- stop\n`, /only items/);
  refused("# Roadmap\n- a: First\n  - branch: fix/a\n- x: New\n  - goal: G\n- b: Second\n", /items before the fill/, "inserted in the middle");
  refused("# Roadmap\n- x: New\n  - goal: G\n- a: First\n  - branch: fix/a\n- b: Second\n", /items before the fill/, "inserted at the top");
});

// Round 1 of the review: the fill works on copies, merged back (B1); a fill cut short holds nothing (B2).

test("DIR-D19: an id that is already a task's is refused (it would count as done at once)", () => {
  const result = checkFill(before, `${before}- old: Again\n  - goal: G\n`, ["old"]);
  assert.equal(result.ok, false);
  assert.match(result.error, /old: already the id of a task/);
});

test("DIR-D19: a fill cut short (stopped) holds nothing; one that failed, gave nothing or was refused holds", () => {
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: { outcome: "stopped", hashes }, hashes }), { kind: "fill" });
  for (const outcome of ["failed", "nothing", "refused"]) {
    assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: { outcome, hashes }, hashes }), { kind: "unchanged" }, outcome);
  }
});

test("DIR-D19: after a fill whose items all ended blocked, none until something changes; one done lets the next run", () => {
  const lastFill = { outcome: "filled", added: ["x", "y"], hashes };
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill, hashes, tasks: { x: task("blocked"), y: task("blocked") } }), { kind: "unchanged" });
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill, hashes, tasks: { x: task("blocked"), y: task("done") } }), { kind: "fill" });
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill, hashes: { ...hashes, goals: "g2" }, tasks: { x: task("blocked"), y: task("blocked") } }), { kind: "fill" });
});

const start = { roadmap: before, suggestions: "- old idea\n" };
const grown = `${before}- c: Third\n  - goal: G\n`;

test("DIR-D19: a fill's copies merged back: its items taken, its added suggestions appended to the folder's", () => {
  const merged = mergeFill({ start, live: { roadmap: before, suggestions: "- old idea\n- the user's own\n" }, work: { roadmap: grown, suggestions: "- old idea\n- new idea\n" } });
  assert.equal(merged.outcome, "filled");
  assert.deepEqual(merged.added, ["c"]);
  assert.equal(merged.roadmap, grown);
  assert.equal(merged.suggestions, "- old idea\n- the user's own\n- new idea\n", "the user's edit kept");
});

test("DIR-D19: the user's roadmap changed during the fill wins: the fill set aside (holding nothing), nothing of its roadmap taken", () => {
  const merged = mergeFill({ start, live: { roadmap: `${before}- u: The user's\n`, suggestions: start.suggestions }, work: { roadmap: grown, suggestions: start.suggestions } });
  assert.equal(merged.outcome, "set-aside");
  assert.deepEqual(fillDecision({ keepGoing: true, unreviewed: 0, limit: 20, lastFill: { outcome: "set-aside", hashes }, hashes }), { kind: "fill" });
  assert.equal(merged.roadmap, undefined);
  assert.match(merged.reason, /changed in the folder during the fill/);
});

test("DIR-D19: suggestions rewritten rather than added to are not taken, and said", () => {
  const merged = mergeFill({ start, live: start, work: { roadmap: before, suggestions: "- replaced\n" } });
  assert.equal(merged.suggestions, undefined);
  assert.match(merged.notes.join("\n"), /suggestions\.md was changed/);
});

test("DIR-D19: the outcome of a fill without items: stopped when cut short, failed without an answer, else nothing; valid items of a cut fill are kept", () => {
  const same = { roadmap: before, suggestions: start.suggestions };
  assert.equal(mergeFill({ start, live: start, work: same, cut: true }).outcome, "stopped");
  assert.equal(mergeFill({ start, live: start, work: same, answered: false }).outcome, "failed");
  assert.equal(mergeFill({ start, live: start, work: same }).outcome, "nothing");
  const cutWithItem = mergeFill({ start, live: start, work: { roadmap: grown, suggestions: start.suggestions }, cut: true });
  assert.equal(cutWithItem.outcome, "filled");
  assert.equal(cutWithItem.roadmap, grown);
  assert.equal(mergeFill({ start, live: start, work: { roadmap: `${before}- c: No goal\n`, suggestions: start.suggestions }, cut: true }).outcome, "stopped", "a cut fill's bad roadmap holds nothing");
});
