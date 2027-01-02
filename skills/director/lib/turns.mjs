// REV-S3: turns over the roadmap (spec docs/specs/REV-continuous-review.md, REV-R5, REV-R6, REV-D5, REV-D9 to D11; the
// user's answer REV-D6, recorded by docs/answers-2026-12-10: an item's tasks are one feature's slices, the items
// chained after it by `after`). Pure: the loop gives the roadmap, the task state files, the merged tasks and the specs
// waiting for approval. A chain is such an item with its slices; its head is the first of them.
import { areasOverlap } from "./tasks.mjs";

/** Each item's place in the roadmap, by its id; the stop items have none. */
export const orderOf = (items) => new Map(items.filter((item) => !item.stop).map((item, index) => [item.id, index]));

/**
 * REV-D9: an item's chain parent, the item it stacks on: the last of its `after` items in roadmap order (the others
 * must be merged before it starts), or none.
 */
export const parentOf = (item, order) =>
  item.after.length === 0 ? undefined : [...item.after].sort((a, b) => order.get(a) - order.get(b)).at(-1);

/** REV-D6, D9: the roadmap's items grouped by chain (an item and those chained after it by `after`), in roadmap order. */
export const chainsOf = (items) => {
  const work = items.filter((item) => !item.stop);
  const order = orderOf(items);
  const byId = new Map(work.map((item) => [item.id, item]));
  const headOf = (item, seen = new Set()) => {
    const parent = parentOf(item, order);
    // A cycle of `after` (roadmap.mjs refuses only an item waiting for itself): the item heads its own chain.
    if (parent === undefined || seen.has(item.id) || !byId.has(parent)) return item.id;
    return headOf(byId.get(parent), new Set([...seen, item.id]));
  };
  const chains = new Map();
  for (const item of work) {
    const head = headOf(item);
    chains.set(head, [...(chains.get(head) ?? []), item]);
  }
  return [...chains.values()];
};

/** When a task was first started (its first attempt): the order of the turns. */
const firstStart = (task) => task?.attempts?.[0]?.startedAt ?? "";

/**
 * REV-R5, REV-D10: the current turn, from the task state files: the chain of the task first started last, and how many tasks
 * of that chain were first started in a row (a retry is not a new task). None before any task.
 */
const currentTurn = (chains, tasks) => {
  const chainIndex = new Map(chains.flatMap((chain, index) => chain.map((item) => [item.id, index])));
  const started = Object.values(tasks)
    .filter((task) => chainIndex.has(task.id) && firstStart(task))
    .sort((a, b) => firstStart(a).localeCompare(firstStart(b)));
  if (started.length === 0) return { chain: -1, count: 0 };
  const chain = chainIndex.get(started.at(-1).id);
  const rest = started.findLastIndex((task) => chainIndex.get(task.id) !== chain);
  return { chain, count: started.length - 1 - rest };
};

/**
 * REV-R5: the branch an item starts from: its chain parent's while that one is unmerged, else main. The parent task's
 * own branch, the one it pushed (review: the roadmap's may have been renamed since), else the roadmap's.
 */
const baseOf = (item, order, merged, items, tasks) => {
  const parent = parentOf(item, order);
  if (parent === undefined || merged.has(parent)) return "main";
  return tasks[parent]?.branch ?? items.find((one) => one.id === parent).branch;
};

/**
 * Why an item can't start now (a key of the counts), or null when it can. Its base: its parent's branch while the
 * parent is unmerged, else main.
 */
const blocker = (item, chain, { tasks, merged, specWaiting, unchecked, failing, busy, order, newItemsHold }) => {
  const state = tasks[item.id]?.state;
  if (state === "done") return "done";
  if (state === "blocked") return "blocked";
  if (state === "running") return "running";
  const parent = parentOf(item, order);
  if (item.after.some((id) => id !== parent && !merged.has(id))) return "merge";
  if (parent !== undefined && !merged.has(parent)) {
    // REV-R5: stacked only on a done task of its own chain; REV-R6: never on a spec waiting for approval.
    if (!chain.some((one) => one.id === parent) || tasks[parent]?.state !== "done" || specWaiting.has(parent)) return "merge";
  }
  // One task of a chain at a time: the next stacks on the running one's branch.
  if (chain.some((one) => tasks[one.id]?.state === "running")) return "running";
  if (busy.some((areas) => areasOverlap(item.areas, areas))) return "areas";
  // ROL-R20: a task already started isn't a new item.
  if (newItemsHold !== null && tasks[item.id] === undefined) return "held";
  // CHK-D8: last, so that "check" says the check is all it waits for. A retry goes on: its branch holds its base already.
  if (tasks[item.id] === undefined && !merged.has(parent)) {
    if (failing.has(parent)) return "failing";
    if (unchecked.has(parent)) return "check";
  }
  return null;
};

/**
 * REV-R5: the next task: { kind: "item", item, base, stack: { position, of, head } }, { kind: "stop", reason }, or
 * { kind: "none", why }. Options: slicesPerTurn, busy (the running tasks' areas, DIR-R6), specWaiting (ids of done
 * tasks whose branch is a spec waiting for approval, REV-R6), unchecked and failing (ids of done tasks whose refreshed
 * branch has no full check yet, or failed it, CHK-D8), newItemsHold (why no item that was never started may start, or null,
 * ROL-R20). Only the items above the first stop item count (DIR-R15).
 * CHK-D8: an item that leaves a chain comes with `checkFirst`, the ids of the items whose stacks are checked before it
 * starts: the chain left, then the chains whose turn has come and that wait only for a check.
 */
export const nextTurn = (items, tasks, merged, { slicesPerTurn, busy = [], specWaiting = new Set(), unchecked = new Set(), failing = new Set(), newItemsHold = null }) => {
  const stopAt = items.findIndex((item) => item.stop);
  const work = new Set((stopAt === -1 ? items : items.slice(0, stopAt)).map((item) => item.id));
  const order = orderOf(items);
  const chains = chainsOf(items);
  // Only the items above a stop item can start (DIR-R15); a chain keeps its whole length for the stack line.
  const open = chains.map((chain) => chain.filter((item) => work.has(item.id)));
  const context = { tasks, merged, specWaiting, unchecked, failing, busy, order, newItemsHold };
  const skipped = { done: 0, blocked: 0, merge: 0, running: 0, areas: 0, held: 0, check: 0, failing: 0 };
  const waitsForCheck = new Set();
  const candidates = open.map((chain, index) => {
    for (const item of chain) {
      const why = blocker(item, chain, context);
      if (why === null) return item;
      skipped[why] += 1;
      if (why === "check") waitsForCheck.add(index);
    }
    return undefined;
  });
  const { chain: current, count } = currentTurn(chains, tasks);
  // REV-D10: a task already started in this turn (a retry) goes on: it is one of the turn's tasks, not a new one.
  const goesOn = current >= 0 && candidates[current] && (count < slicesPerTurn || firstStart(tasks[candidates[current].id]) !== "");
  // The next chains in order after the current one, looping back, the current one last (past slicesPerTurn).
  const rotation = chains.map((_, index) => (current + 1 + index) % chains.length);
  const choice = goesOn ? current : (rotation.find((index) => candidates[index]) ?? -1);
  if (choice === -1) {
    // ROL-R20: removing the stop item would start nothing while items above it are held.
    if (stopAt !== -1 && skipped.held === 0) return { kind: "stop", reason: items[stopAt].reason };
    const running = skipped.running ? `, ${skipped.running} running` : "";
    const areas = skipped.areas ? `, ${skipped.areas} waiting for a running task's areas` : "";
    const check = skipped.check ? `, ${skipped.check} waiting for a full check of the branch below` : "";
    const failed = skipped.failing ? `, ${skipped.failing} on a branch that failed its full check` : "";
    const held = skipped.held ? `, ${skipped.held} held: ${newItemsHold}` : "";
    return { kind: "none", why: `nothing left: ${skipped.done} done, ${skipped.blocked} blocked, ${skipped.merge} waiting for a merge or a spec's approval${running}${areas}${held}${check}${failed}` };
  }
  const item = candidates[choice];
  const chain = chains[choice];
  const left = current === -1 || choice === current ? [] : [current];
  const passedOver = goesOn ? [] : rotation.slice(0, rotation.indexOf(choice)).filter((index) => waitsForCheck.has(index));
  const checkFirst = [...left, ...passedOver].flatMap((index) => chains[index].map((one) => one.id));
  return { kind: "item", item, base: baseOf(item, order, merged, items, tasks), stack: { position: chain.indexOf(item) + 1, of: chain.length, head: chain[0].branch }, ...(checkFirst.length > 0 ? { checkFirst } : {}) };
};

/** REV-D5, REV-D11: the review document's line naming its branch's place in its stack and its base. */
export const stackLine = (stack, base) => `Stack: ${stack.position} of ${stack.of} on ${stack.head}, base ${base}`;
