// CHK-D8: one full check per refreshed stack, on its top (spec docs/specs/CHK-full-checks.md, CHK-R6). Pure: the loop
// runs git and the check, and writes the records.
//
// A stack is a list of done tasks' ids, bottom first, each branch holding the tip of the one below it. Its branches'
// verdicts (their checks records) say what comes next: the top is run first; its pass stands for the whole stack; its
// failure is traced by halves between the highest branch that passes and the lowest that fails, until the two touch.
// No state is kept but the records, each for one tip: a branch that moves has no verdict, and the stack starts over.
import { recordLevel } from "./checks-record.mjs";

/** CHK-R6: what a branch's checks record says of the full check at `tip`: "pass", "fail", or undefined when it says nothing. */
export const fullVerdict = (record, tip) => (record?.sha === tip && recordLevel(record) === "full" ? ["pass", "fail"].find((result) => result === record.result) : undefined);

/**
 * CHK-D8: the stacks of the done, unmerged tasks: one per top, a branch no other is built on; a branch under two tops is
 * in both. `order`: the tasks' ids, bases first; `bases`: id → the branch it follows; `tips`: branch → its tip in the
 * mailbox (a branch it doesn't show is in no stack); `contains(lower, upper)`: whether a tip holds another. A branch that
 * lacks its base's tip (its refresh failed) starts a stack of its own.
 */
export const stacksOf = ({ order, tasks, bases, tips, contains }) => {
  const shown = order.filter((id) => tips.has(tasks[id].branch));
  const below = new Map(
    shown.map((id) => {
      const base = shown.find((other) => other !== id && tasks[other].branch === bases.get(id));
      const holdsIt = base !== undefined && contains(tips.get(tasks[base].branch), tips.get(tasks[id].branch));
      return [id, holdsIt ? base : undefined];
    }),
  );
  const built = new Set(below.values());
  const down = (id) => (id === undefined ? [] : [...down(below.get(id)), id]);
  return shown.filter((id) => !built.has(id)).map(down);
};

/** CHK-D8: whether a stack's check waits: an upkeep or impact session, due or running on one of its branches, may move it. */
export const stackWaits = (stack, tasks) => stack.some((id) => [tasks[id].upkeep, tasks[id].impact].some((work) => work?.state === "due" || work?.state === "running"));

/**
 * CHK-D8: what a stack's verdicts (`verdictOf(id)`, fullVerdict's) call for, each key only when there is something:
 * `run`, the branch to check next; `passed` { by, ids }, the branches without a verdict that a pass above them covers;
 * `fault`, the lowest branch that fails, once known; `failed` { by, ids }, the branches above it without a verdict.
 */
export const stackPlan = (stack, verdictOf) => {
  const verdicts = stack.map(verdictOf);
  const unknown = (from, to) => stack.slice(from, to).filter((_, index) => verdicts[from + index] === undefined);
  const highestPass = verdicts.lastIndexOf("pass");
  const covered = highestPass === -1 ? [] : unknown(0, highestPass);
  const passed = covered.length > 0 ? { passed: { by: stack[highestPass], ids: covered } } : {};
  if (verdicts.at(-1) === undefined) return { ...passed, run: stack.at(-1) };
  if (verdicts.at(-1) === "pass") return passed;
  const lowestFail = verdicts.indexOf("fail", highestPass + 1);
  if (lowestFail > highestPass + 1) return { ...passed, run: stack[Math.floor((highestPass + lowestFail) / 2)] };
  const above = unknown(lowestFail + 1, stack.length);
  return { ...passed, ...(above.length > 0 ? { failed: { by: stack[lowestFail], ids: above } } : {}), fault: stack[lowestFail] };
};

/**
 * CHK-D8: the first stack that needs a run (stackPlan) and the task to run it on, { stack, task }, or undefined: among the
 * stacks holding one of `ids`, in their order, when given; never one of `unjudged`.
 */
export const stackToCheck = ({ tasks, stacks, verdictOf }, ids, unjudged) => {
  const rank = (stack) => ids.findIndex((id) => stack.includes(id));
  const asked = ids === undefined ? stacks : stacks.filter((stack) => rank(stack) !== -1).sort((a, b) => rank(a) - rank(b));
  return asked
    .filter((stack) => !stackWaits(stack, tasks))
    .map((stack) => ({ stack, task: tasks[stackPlan(stack, verdictOf).run] }))
    .find(({ task }) => task !== undefined && !unjudged.has(task.id));
};

/**
 * CHK-D8: what the stacks' plans say of branches that didn't run themselves, each once: { id, by, result }. A branch under
 * two tops may be in both plans: the pass of a run that held it counts before a failure that is only below it.
 */
export const coveredBy = (plans) => {
  const said = ["passed", "failed"].flatMap((word) =>
    plans.flatMap((plan) => (plan[word]?.ids ?? []).map((id) => ({ id, by: plan[word].by, result: word === "passed" ? "pass" : "fail" }))));
  return said.filter(({ id }, index) => said.findIndex((one) => one.id === id) === index);
};
