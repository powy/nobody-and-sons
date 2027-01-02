import { test } from "node:test";
import assert from "node:assert/strict";
import { chainsOf, nextTurn, stackLine } from "./turns.mjs";

const item = (id, extra = {}) => ({ id, title: id, branch: `feat/${id}`, after: [], areas: [], ...extra });
/** A task first started at minute `minute` (its attempts' first start orders the turns). */
const task = (id, state, minute = 0) => ({ id, branch: `feat/${id}`, state, attempts: [{ startedAt: new Date(Date.UTC(2026, 11, 10, 8, minute)).toISOString() }] });
const tasksOf = (...list) => Object.fromEntries(list.map((one) => [one.id, one]));
const turn = (items, tasks, merged = new Set(), options = {}) => nextTurn(items, tasks, merged, { slicesPerTurn: 4, ...options });
const picked = (result) => (result.kind === "item" ? result.item.id : result.kind);

// A feature x with slices x1 → x2 → x3 (chained by after), and two independent items y and z.
const roadmap = [item("x1"), item("x2", { after: ["x1"] }), item("x3", { after: ["x2"] }), item("y"), item("z")];

test("REV-R5, REV-D6: an item's tasks are the items chained after it by after, in roadmap order", () => {
  const chains = chainsOf(roadmap);
  assert.deepEqual(chains.map((chain) => chain.map((one) => one.id)), [["x1", "x2", "x3"], ["y"], ["z"]]);
});

test("REV-R5: a turn: up to slicesPerTurn tasks of one item, each stacked on the previous one's branch; then the next item", () => {
  assert.deepEqual(turn(roadmap, {}), { kind: "item", item: roadmap[0], base: "main", stack: { position: 1, of: 3, head: "feat/x1" } });
  const afterOne = tasksOf(task("x1", "done", 1));
  assert.deepEqual(turn(roadmap, afterOne), { kind: "item", item: roadmap[1], base: "feat/x1", stack: { position: 2, of: 3, head: "feat/x1" } });
  const afterTwo = tasksOf(task("x1", "done", 1), task("x2", "done", 2));
  assert.equal(picked(turn(roadmap, afterTwo, new Set(), { slicesPerTurn: 2 })), "y", "two tasks of x: y's turn");
  assert.equal(turn(roadmap, afterTwo, new Set(), { slicesPerTurn: 3 }).base, "feat/x2", "a third task of x, stacked on x2");
});

test("REV-R5: after the last item, the first again; its next task stacks on what of it is still unmerged", () => {
  const tasks = tasksOf(task("x1", "done", 1), task("y", "done", 2), task("z", "done", 3));
  const result = turn(roadmap, tasks, new Set(), { slicesPerTurn: 1 });
  assert.equal(picked(result), "x2");
  assert.equal(result.base, "feat/x1", "x1 unmerged: x2 stacks on it");
  assert.equal(turn(roadmap, tasks, new Set(["x1"]), { slicesPerTurn: 1 }).base, "main", "x1 merged: from main");
});

test("REV-R5: slicesPerTurn 1 alternates after every task", () => {
  const order = [];
  let tasks = {};
  for (let minute = 1; minute <= 5; minute += 1) {
    const result = turn(roadmap, tasks, new Set(), { slicesPerTurn: 1 });
    order.push(picked(result));
    tasks = { ...tasks, [result.item.id]: task(result.item.id, "done", minute) };
  }
  assert.deepEqual(order, ["x1", "y", "z", "x2", "x3"]);
});

test("REV-R5: skipped for a turn: an item needing an unmerged item that is not its own chain's, a done or a blocked item", () => {
  // w needs x1 and y: its chain parent is the later of them in roadmap order (y); x1 must be merged first.
  const items = [item("x1"), item("y"), item("w", { after: ["y", "x1"] })];
  assert.deepEqual(chainsOf(items).map((chain) => chain.map((one) => one.id)), [["x1"], ["y", "w"]]);
  const tasks = tasksOf(task("x1", "done", 1), task("y", "done", 2));
  assert.equal(picked(turn(items, tasks)), "none");
  const merged = turn(items, tasks, new Set(["x1"]));
  assert.equal(picked(merged), "w");
  assert.equal(merged.base, "feat/y");
  assert.equal(picked(turn([item("a"), item("b")], tasksOf(task("a", "blocked", 1)))), "b");
  assert.equal(picked(turn([item("a"), item("b", { after: ["a"] }), item("c")], tasksOf(task("a", "blocked", 1)))), "c", "a blocked: what stacks on it waits");
});

test("REV-R5: a chained item waits while the task it stacks on is not done (waiting, running)", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { after: ["a"], areas: ["src"] }), item("c", { areas: ["docs"] })];
  assert.equal(picked(turn(items, tasksOf(task("a", "waiting", 1)))), "a", "a waiting task comes again in its place");
  assert.equal(picked(turn(items, tasksOf(task("a", "running", 1)), new Set(), { busy: [["src"]] })), "c", "a running: nothing of its chain starts beside it");
});

test("REV-R6: an item whose base is a spec waiting for approval is skipped until the spec is merged; the others go on", () => {
  const items = [item("spec"), item("s1", { after: ["spec"] }), item("y")];
  const tasks = tasksOf(task("spec", "done", 1));
  assert.equal(picked(turn(items, tasks, new Set(), { specWaiting: new Set(["spec"]) })), "y");
  const merged = turn(items, tasks, new Set(["spec"]), { specWaiting: new Set() });
  assert.equal(picked(merged), "s1");
  assert.equal(merged.base, "main");
});

test("REV-R5: when every other item is skipped, the current one goes on past slicesPerTurn", () => {
  const items = [item("x1"), item("x2", { after: ["x1"] }), item("x3", { after: ["x2"] }), item("y", { after: ["x3"] }), item("z")];
  const tasks = tasksOf(task("x1", "done", 1), task("x2", "done", 2), task("z", "blocked", 0));
  const result = turn(items, tasks, new Set(), { slicesPerTurn: 2 });
  assert.equal(picked(result), "x3");
  assert.equal(result.base, "feat/x2");
});

test("REV-R5: a small task is an item of one task: done after its first turn", () => {
  const items = [item("fix"), item("y")];
  assert.equal(picked(turn(items, tasksOf(task("fix", "done", 1)))), "y");
  assert.deepEqual(turn(items, {}).stack, { position: 1, of: 1, head: "feat/fix" });
});

test("DIR-R15: a stop item halts the director when nothing above it can start; work above it goes first", () => {
  const stop = { stop: true, reason: "review" };
  assert.deepEqual(turn([stop, item("a")], {}), { kind: "stop", reason: "review" });
  assert.equal(picked(turn([item("a"), stop, item("b")], {})), "a");
  assert.deepEqual(turn([item("a"), stop, item("b")], tasksOf(task("a", "done", 1))), { kind: "stop", reason: "review" });
});

test("DIR-R4, DIR-R6: nothing left says why (done, blocked, waiting, running, areas)", () => {
  const items = [item("a"), item("b"), item("c", { after: ["b"] }), item("d", { areas: ["src"] }), item("e", { areas: ["src/api"] })];
  const result = turn(items, tasksOf(task("a", "done", 1), task("b", "blocked", 2), task("d", "running", 3)), new Set(), { busy: [["src"]] });
  assert.equal(result.kind, "none");
  for (const part of [/1 done/, /1 blocked/, /1 waiting for a merge/, /1 running/, /1 waiting for a running task's areas/]) assert.match(result.why, part);
});

test("DIR-R6: beside a running task, an item whose areas overlap waits; one apart starts", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { areas: ["src/api"] }), item("c", { areas: ["docs"] })];
  assert.equal(picked(turn(items, tasksOf(task("a", "running", 1)), new Set(), { busy: [["src"]] })), "c");
});

test("REV-R5: an item started before (its task's first attempt) keeps the turn's count; a retry is not a new task", () => {
  const tasks = tasksOf(task("x1", "done", 1), { ...task("x2", "waiting", 2), attempts: [{ startedAt: "2026-12-10T08:02:00.000Z" }, { startedAt: "2026-12-10T08:30:00.000Z" }] });
  assert.equal(picked(turn(roadmap, tasks, new Set(), { slicesPerTurn: 2 })), "x2", "x2's retry, within the turn it started in");
});

test("REV-D5: the review document's stack line: its place in its stack, the stack's first branch and its base", () => {
  assert.equal(stackLine({ position: 3, of: 6, head: "feat/x" }, "feat/x-s2"), "Stack: 3 of 6 on feat/x, base feat/x-s2");
  assert.equal(stackLine({ position: 1, of: 1, head: "fix/typo" }, "main"), "Stack: 1 of 1 on fix/typo, base main");
});

test("DIR-R6: without running tasks, areas change nothing (the maximum at 1 is as before)", () => {
  const items = [item("a", { areas: ["src"] }), item("b")];
  assert.equal(picked(turn(items, {})), "a");
  assert.equal(picked(turn(items, {}, new Set(), { busy: [] })), "a");
});

test("DIR-R15: an item skipped for an unmerged item doesn't hide a stop item after it", () => {
  const items = [item("a"), item("b", { after: ["a"] }), { stop: true, reason: "" }, item("c")];
  assert.deepEqual(turn(items, tasksOf(task("a", "blocked", 1))), { kind: "stop", reason: "" });
});

test("DIR-R6: a running item is never next, even when its areas aren't among the busy ones", () => {
  const items = [item("a", { areas: ["src"] }), item("b", { areas: ["docs"] })];
  assert.equal(picked(turn(items, tasksOf(task("a", "running", 1)), new Set(), { busy: [] })), "b");
});

test("REV-R5 (gate): retries are not counted: a task done after two attempts is one task of the turn", () => {
  const twice = { ...task("x2", "done", 2), attempts: [{ startedAt: "2026-12-10T08:02:00.000Z" }, { startedAt: "2026-12-10T08:30:00.000Z" }] };
  assert.equal(picked(turn(roadmap, tasksOf(task("x1", "done", 1), twice), new Set(), { slicesPerTurn: 3 })), "x3");
});

test("REV-D5 (gate): the place in the stack counts the item's merged tasks too: the base changes, not the position", () => {
  const result = turn(roadmap, tasksOf(task("x1", "done", 1)), new Set(["x1"]));
  assert.deepEqual(result.stack, { position: 2, of: 3, head: "feat/x1" });
  assert.equal(result.base, "main");
});

test("REV-R5 (review): a chained item never starts while the task it stacks on waits for a retry", () => {
  const items = [item("a"), item("b", { after: ["a"] }), item("c")];
  const tasks = tasksOf(task("a", "waiting", 1), task("c", "done", 2));
  assert.equal(picked(turn(items, tasks, new Set(), { slicesPerTurn: 1 })), "a");
});

test("REV-R5 (review): the base is the branch the parent task pushed, even if the roadmap renamed it since", () => {
  const items = [item("a", { branch: "feat/a-renamed" }), item("b", { after: ["a"] })];
  assert.equal(turn(items, tasksOf(task("a", "done", 1))).base, "feat/a");
});

test("REV-D11 (review): in a chain that branches, the place is the roadmap's order within the item; the base names the real parent", () => {
  const items = [item("x1"), item("x2a", { after: ["x1"] }), item("x2b", { after: ["x1"] })];
  const result = turn(items, tasksOf(task("x1", "done", 1), task("x2a", "blocked", 2)));
  assert.equal(picked(result), "x2b");
  assert.deepEqual(result.stack, { position: 3, of: 3, head: "feat/x1" });
  assert.equal(result.base, "feat/x1");
});

// CHK-D8: a done task whose refreshed branch has no full check yet (`unchecked`), or failed it (`failing`).
const chainAndY = [item("x1"), item("x2", { after: ["x1"] }), item("y")];

test("CHK-D8: a branch whose refresh isn't checked, or failed its check, is no base for a new item; an item apart starts", () => {
  const tasks = tasksOf(task("x1", "done", 1));
  for (const options of [{ unchecked: new Set(["x1"]) }, { failing: new Set(["x1"]) }]) assert.equal(picked(turn(chainAndY, tasks, new Set(), options)), "y");
  assert.equal(picked(turn(chainAndY, tasks, new Set(["x1"]), { unchecked: new Set(["x1"]) })), "x2", "merged: it starts from main");
});

test("CHK-D8: a retry goes on: its branch holds its base already", () => {
  const tasks = tasksOf(task("x1", "done", 1), task("x2", "waiting", 2));
  for (const options of [{ unchecked: new Set(["x1"]) }, { failing: new Set(["x1"]) }]) assert.equal(picked(turn(chainAndY, tasks, new Set(), options)), "x2");
});

test("CHK-D8: leaving a chain names it, to be checked first; staying in it names none", () => {
  const tasks = tasksOf(task("x1", "done", 1));
  assert.equal(turn(chainAndY, tasks).checkFirst, undefined, "x2 next: the same chain");
  assert.deepEqual(turn(chainAndY, tasks, new Set(), { unchecked: new Set(["x1"]) }).checkFirst, ["x1", "x2"]);
  assert.deepEqual(turn(chainAndY, tasks, new Set(), { slicesPerTurn: 1 }).checkFirst, ["x1", "x2"], "its turn is over");
  assert.equal(turn(chainAndY, {}).checkFirst, undefined, "no chain before the first");
});

test("CHK-D8: a chain whose turn has come and that waits only for a check is named too, after the one left", () => {
  const items = [item("w1"), item("x1"), item("x2", { after: ["x1"] }), item("y")];
  const tasks = tasksOf(task("x1", "done", 1), task("w1", "done", 2));
  const result = turn(items, tasks, new Set(), { unchecked: new Set(["x1"]) });
  assert.equal(picked(result), "y");
  assert.deepEqual(result.checkFirst, ["w1", "x1", "x2"]);
  assert.deepEqual(turn(items, tasks, new Set(), { failing: new Set(["x1"]) }).checkFirst, ["w1"], "a failed check isn't waited for");
  assert.deepEqual(turn([item("v"), item("w1"), item("y")], tasksOf(task("v", "done", 1), task("w1", "done", 2)), new Set(), { unchecked: new Set(["v", "w1"]) }).checkFirst, ["w1"], "v, unchecked, holds nothing: its check waits");
});

test("CHK-D8: nothing left says what waits for a full check, and what stacks on a branch that failed it", () => {
  const items = [item("a"), item("b", { after: ["a"] }), item("c"), item("d", { after: ["c"] })];
  const { why } = turn(items, tasksOf(task("a", "done", 1), task("c", "done", 2)), new Set(), { unchecked: new Set(["a"]), failing: new Set(["c"]) });
  for (const part of [/1 waiting for a full check of the branch below/, /1 on a branch that failed its full check/, /0 waiting for a merge/]) assert.match(why, part);
});

const HELD = "2 branches unmerged (limit 2)";

test("ROL-R20: with new items held, none starts, and the line says how many wait and why; a task already started is tried again, in any chain", () => {
  const tasks = tasksOf(task("x1", "done", 1), task("y", "done", 2));
  const held = turn(roadmap, tasks, new Set(), { newItemsHold: HELD });
  assert.equal(held.kind, "none");
  // x3 waits for x2: it is not one that could start.
  assert.ok(held.why.includes(`2 held: ${HELD}`), held.why);
  assert.equal(picked(turn(roadmap, tasks)), "z", "not held: the next item");
  const retried = { ...tasks, z: task("z", "waiting", 0) };
  assert.equal(picked(turn(roadmap, retried, new Set(), { newItemsHold: HELD })), "z");
});

test("ROL-R20, DIR-R15: the limit, not the stop item below, is why an item above it doesn't start", () => {
  const items = [item("a"), item("b"), { stop: true, reason: "look at it" }, item("c")];
  const tasks = tasksOf(task("a", "done", 1));
  assert.ok(turn(items, tasks, new Set(), { newItemsHold: HELD }).why?.includes(`1 held: ${HELD}`));
  assert.equal(picked(turn(items, tasksOf(task("a", "done", 1), task("b", "done", 2)), new Set(), { newItemsHold: HELD })), "stop");
});

test("ROL-R20, CHK-D8: an item held by the limit asks for no check of the branch below before it", () => {
  const tasks = tasksOf(task("x1", "done", 1));
  const held = turn(roadmap.slice(0, 3), tasks, new Set(), { newItemsHold: HELD, unchecked: new Set(["x1"]) });
  assert.ok(held.why.includes(`1 held: ${HELD}`), held.why);
  assert.doesNotMatch(held.why, /full check/);
});
