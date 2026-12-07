// Unit tests of filling the roadmap (spec docs/specs/DIR-director.md, DIR-R5, DIR-R9, DIR-D19, Contracts, "Filling
// the roadmap").
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFill, countUnreviewed, fillDecision, roadmapDone } from "./fill.mjs";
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
