// ROL-S4 (ROL-R6): the walk of a stack from the bottom: what comes before a correction starts, from the mailbox's tips.
import { test } from "node:test";
import assert from "node:assert/strict";
import { walkStep } from "./stack-walk.mjs";
import { interruptingCorrection, nextCorrection, nextRunnable, stuckCorrections, withCorrectionsHeld } from "./corrections.mjs";

const task = (id, base, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: `${id}1`, base, attempts: [{ startedAt: "2026-12-27T08:00:00.000Z", session: "s.jsonl", result: "done" }], ...extra });
/** The stack a ← b ← c ← d, on main, each task changed by `changes` (id → fields). */
const stack = (changes = {}) => Object.fromEntries([["a", "main"], ["b", "feat/a"], ["c", "feat/b"], ["d", "feat/c"]].map(([id, base]) => [id, task(id, base, changes[id])]));
/** The mailbox: branch → tip; `held`: tip → the tips it holds besides itself. */
const mailbox = (tips, held) => ({ tips: new Map(Object.entries(tips)), contains: (lower, upper) => lower === upper || (held[upper] ?? []).includes(lower) });
const TIPS = { main: "m1", "feat/a": "a1", "feat/b": "b1", "feat/c": "c1", "feat/d": "d1" };
const HELD = { a1: ["m1"], b1: ["m1", "a1"], c1: ["m1", "a1", "b1"], d1: ["m1", "a1", "b1", "c1"] };
const FOLLOWED = mailbox(TIPS, HELD);
/** a was corrected: its tip is a2, which no branch above holds. */
const CORRECTED = mailbox({ ...TIPS, "feat/a": "a2" }, { ...HELD, a2: ["m1", "a1"] });
const walk = (id, tasks, box, merged = []) => walkStep(tasks[id], { tasks, merged: new Set(merged), ...box });

test("ROL-R6: a branch whose bases hold the tips below them has nothing before its correction; the merge of its own base is the start's", () => {
  assert.equal(walk("c", stack(), FOLLOWED), null);
  assert.equal(walk("a", stack(), FOLLOWED), null, "the lowest branch has none below");
  assert.equal(walk("b", stack(), CORRECTED), null, "b takes a's tip when its own correction starts (FLW-R3)");
});

test("ROL-R6: the branches between two corrections get their base's tip first, the lowest first, one a step", () => {
  assert.deepEqual(walk("d", stack(), CORRECTED), { bring: { id: "b", base: "feat/a" } });
  const afterB = mailbox({ ...TIPS, "feat/a": "a2", "feat/b": "b2" }, { ...HELD, a2: ["m1", "a1"], b2: ["m1", "a1", "a2", "b1"] });
  assert.deepEqual(walk("d", stack(), afterB), { bring: { id: "c", base: "feat/b" } });
  const afterC = mailbox({ ...TIPS, "feat/a": "a2", "feat/b": "b2", "feat/c": "c2" }, { ...HELD, a2: ["m1", "a1"], b2: ["m1", "a1", "a2", "b1"], c2: ["m1", "a1", "a2", "b1", "b2", "c1"] });
  assert.equal(walk("d", stack(), afterC), null);
});

test("ROL-R6: main is no branch below: a main that moved holds no correction; it is brought where a base merged since left its tip out", () => {
  const moved = mailbox({ ...TIPS, main: "m2" }, { ...HELD, m2: ["m1"] });
  assert.equal(walk("c", stack(), moved), null);
  // a corrected (a2), then merged: b follows main now, and holds a's tip of before.
  const { "feat/a": _gone, ...left } = TIPS;
  const merged = mailbox({ ...left, main: "m2" }, { ...HELD, m2: ["m1", "a1", "a2"] });
  const tasks = stack({ a: { tip: "a2" } });
  assert.deepEqual(walk("c", tasks, merged, ["a"]), { bring: { id: "b", base: "main" } });
  assert.equal(walk("b", tasks, merged, ["a"]), null, "its own start merges main");
  assert.equal(walk("c", stack(), merged, ["a"]), null, "a merged at the tip b holds: nothing of it is missing");
  // FLW-D12: a merged at its work tip, a2; its later refresh, a3, never reaches main: b holding main is enough.
  const atWorkTip = mailbox({ ...left, main: "m2", "feat/b": "b2" }, { ...HELD, m2: ["m1", "a1", "a2"], b2: ["m1", "a1", "a2", "b1", "m2"], c1: ["m1", "a1", "b1"] });
  assert.equal(walk("c", stack({ a: { tip: "a3", workTip: "a2" } }), atWorkTip, ["a"]), null);
});

test("ROL-R6: a branch that can't follow main holds nothing above it", () => {
  const moved = mailbox({ ...TIPS, main: "m2" }, { ...HELD, m2: ["m1"] });
  const pair = { base: "main", tip: "a1", baseTip: "m2" };
  assert.equal(walk("c", stack({ a: { notFollowing: { ...pair, reason: "two designs" } } }), moved), null);
  assert.equal(walk("c", stack({ a: { upkeep: { ...pair, state: "due", failure: { kind: "conflict", files: ["x"] }, at: "2026-12-27T08:00:00.000Z" } } }), moved), null);
});

test("ROL-R6: a merge that needs a session has it before the correction; one that can't be made holds it, with the reason", () => {
  const pair = { base: "feat/a", tip: "b1", baseTip: "a2" };
  const due = { ...pair, state: "due", failure: { kind: "conflict", files: ["x"] }, at: "2026-12-27T08:00:00.000Z" };
  assert.deepEqual(walk("c", stack({ b: { upkeep: due } }), CORRECTED), { upkeep: "b" });
  const marked = { ...pair, reason: "two designs", question: "Which?" };
  const { stuck } = walk("c", stack({ b: { notFollowing: marked } }), CORRECTED);
  for (const part of ["feat/b", "feat/a", "two designs"]) assert.ok(stuck.includes(part), stuck);
  assert.match(walk("d", stack({ b: { notFollowing: marked } }), CORRECTED).stuck, /feat\/b/, "however far above");
  // Another pair than the mailbox's: tried again.
  for (const old of [{ upkeep: { ...due, baseTip: "a1" } }, { notFollowing: { ...marked, baseTip: "a1" } }]) {
    assert.deepEqual(walk("c", stack({ b: old }), CORRECTED), { bring: { id: "b", base: "feat/a" } });
  }
});

test("ROL-R6: a branch below whose task isn't done is never moved: what it lacks holds the correction; when it lacks nothing, it doesn't", () => {
  const { stuck } = walk("c", stack({ b: { state: "blocked" } }), CORRECTED);
  assert.ok(stuck.includes("feat/b") && stuck.includes("blocked"), stuck);
  assert.equal(walk("c", stack({ b: { state: "blocked" } }), FOLLOWED), null);
});

test("ROL-R6: a branch or a base the mailbox doesn't show changes nothing, and a cycle of bases ends", () => {
  assert.equal(walk("c", stack(), mailbox({}, {})), null);
  assert.equal(walk("a", stack({ a: { base: "feat/c" } }), FOLLOWED), null);
});

const FILES = { a: "20261227T100000Z-a.md", c: "20261227T080000Z-c.md", d: "20261227T090000Z-d.md" };
const pending = (ids, tasks, box) => ({ names: ids.map((id) => FILES[id]), tasks, merged: new Set(), ...box });

test("ROL-R6: of a stack's corrections the lowest is next, whatever its stamp; the upper one comes with the step of the walk it waits for", () => {
  assert.deepEqual(nextCorrection(pending(["a", "c"], stack(), FOLLOWED)), { file: FILES.a, task: "a" });
  assert.deepEqual(nextCorrection(pending(["c"], stack(), CORRECTED)), { file: FILES.c, task: "c", walk: { bring: { id: "b", base: "feat/a" } } });
  assert.deepEqual(nextCorrection(pending(["c"], stack(), FOLLOWED)), { file: FILES.c, task: "c" });
});

test("ROL-R6: a correction doesn't start while the one below it runs", () => {
  const running = pending(["a", "c"], stack({ a: { state: "running" } }), FOLLOWED);
  assert.equal(nextCorrection(running), null);
  const stuck = stuckCorrections(running);
  assert.deepEqual(stuck.map(({ file }) => file), [FILES.c]);
  assert.ok(stuck[0].reason.includes(FILES.a), stuck[0].reason);
});

test("ROL-R6, FLW-R8: a correction that runs isn't one that waits, though a branch below it now lacks its base's tip", () => {
  const below = { b: { state: "blocked" } };
  assert.deepEqual(stuckCorrections(pending(["c"], stack({ ...below, c: { state: "running" } }), CORRECTED)), []);
  assert.deepEqual(stuckCorrections(pending(["c"], stack(below), CORRECTED)).map(({ file }) => file), [FILES.c]);
});

test("ROL-R6, ROL-D23: the walk of the correction that runs next is known beside files to refuse", () => {
  const view = pending(["c"], stack(), CORRECTED);
  const walked = { file: FILES.c, task: "c", walk: { bring: { id: "b", base: "feat/a" } } };
  assert.deepEqual(nextRunnable({ ...view, names: ["notes.md", "20261227T070000Z-nobody.md", FILES.c] }), walked);
  assert.equal(nextRunnable({ ...view, names: ["notes.md"] }), null);
});

test("ROL-R6: the roadmap sees a task between two attempts whose correction is pending as blocked, the others as they are", () => {
  const tasks = stack({ b: { state: "waiting" }, c: { state: "waiting" } });
  const seen = withCorrectionsHeld(tasks, [FILES.c, FILES.d, "notes.md"]);
  assert.deepEqual(Object.values(seen).map(({ id, state }) => [id, state]), [["a", "done"], ["b", "waiting"], ["c", "blocked"], ["d", "done"]]);
  assert.equal(tasks.c.state, "waiting", "its own file isn't touched");
});

test("ROL-R6: a correction the walk can't reach is said with its reason, interrupts nothing, and lets the other stacks' go", () => {
  const marked = { base: "feat/a", tip: "b1", baseTip: "a2", reason: "two designs", question: "Which?" };
  const tasks = { ...stack({ b: { notFollowing: marked } }), other: task("other", "main") };
  const both = pending(["d", "c"], tasks, CORRECTED);
  assert.deepEqual(stuckCorrections(both).map(({ file }) => file), [FILES.c, FILES.d], "oldest first");
  assert.match(stuckCorrections(both)[0].reason, /feat\/b.*two designs/);
  assert.equal(nextCorrection(both), null);
  assert.equal(interruptingCorrection(both), null);
  const other = "20261227T110000Z-other.md";
  const withOther = { ...both, names: [...both.names, other] };
  assert.deepEqual(nextCorrection(withOther), { file: other, task: "other" });
  assert.equal(interruptingCorrection(withOther), other);
  assert.deepEqual(stuckCorrections(pending(["c"], stack(), CORRECTED)), [], "a step of the walk to make isn't a hold");
  assert.equal(interruptingCorrection(pending(["c"], stack(), CORRECTED)), FILES.c, "it interrupts, for the walk to go on");
});
