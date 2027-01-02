// CHK-D8: one full check per refreshed stack, on its top (spec docs/specs/CHK-full-checks.md, CHK-R6). Pure: the loop
// runs git and the check, and writes the records.
//
// A stack is a list of done tasks' ids, bottom first, each branch holding the tip of the one below it. Its branches'
// verdicts (their checks records) say what comes next: the top is run first; its pass stands for the whole stack; its
// failure is traced by halves between the highest branch that passes and the lowest that fails, until the two touch.
// No state is kept but the records, each for one tip: a branch that moves has no verdict, and the stack starts over.
// A branch that changes only documents (`isDocumentsOnly(id)`, CHK-D13) takes no part in it: no run, and no verdict.
import { recordLevel } from "./checks-record.mjs";

const NO_DOCUMENTS = () => false;

/** CHK-D13: whether a branch's checks record says that it changes only documents at `tip`, and passed the light check. */
export const isDocumentsRecord = (record, tip) => record?.sha === tip && record.result === "pass" && recordLevel(record) === "documents";

/** CHK-D13: the branches of a stack that change more than documents. */
export const codeBranches = (stack, isDocumentsOnly = NO_DOCUMENTS) => stack.filter((id) => !isDocumentsOnly(id));

/** CHK-D13: a stack up to its highest code branch; empty when it is documents only. */
export const checkedPart = (stack, isDocumentsOnly = NO_DOCUMENTS) => stack.slice(0, stack.findLastIndex((id) => !isDocumentsOnly(id)) + 1);

/**
 * CHK-D13: the stacks that the full check and the big tests are for: each up to its highest code branch, once, and not when
 * another holds that branch below its own: that one's run stands for it, unless it can't run (`isHeldUp(stack)`) and this one can.
 */
export const checkedStacks = (stacks, isDocumentsOnly = NO_DOCUMENTS, isHeldUp = () => false) => {
  const parts = stacks.map((stack) => checkedPart(stack, isDocumentsOnly)).filter((part) => part.length > 0);
  const holds = (other, place, part, index) => other.includes(part.at(-1)) && (other.at(-1) !== part.at(-1) || place < index);
  return parts.filter((part, index) => !parts.some((other, place) => holds(other, place, part, index) && (!isHeldUp(other) || isHeldUp(part))));
};

/** CHK-D13: what a branch of a stack is worth as a base: its own verdict, or, for documents, that of the code below it: a pass when there is none. */
export const baseVerdict = (stack, id, { verdictOf, isDocumentsOnly = NO_DOCUMENTS }) => {
  const code = codeBranches(stack.slice(0, stack.indexOf(id) + 1), isDocumentsOnly).at(-1);
  return code === undefined ? "pass" : verdictOf(code);
};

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
export const stackPlan = (branches, verdictOf, isDocumentsOnly) => {
  const stack = codeBranches(branches, isDocumentsOnly);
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
 * stacks holding one of `ids`, in their order, when given; never one of `unjudged`. `stack`: its checkedStacks part.
 */
export const stackToCheck = ({ tasks, stacks, verdictOf, isDocumentsOnly }, ids, unjudged) => {
  const rank = (stack) => ids.findIndex((id) => stack.includes(id));
  const taskToRun = (stack) => tasks[stackPlan(stack, verdictOf, isDocumentsOnly).run];
  const isHeldUp = (stack) => stackWaits(stack, tasks) || unjudged.has(taskToRun(stack)?.id);
  const checked = checkedStacks(stacks, isDocumentsOnly, isHeldUp);
  const asked = ids === undefined ? checked : checked.filter((stack) => rank(stack) !== -1).sort((a, b) => rank(a) - rank(b));
  return asked
    .filter((stack) => !isHeldUp(stack))
    .map((stack) => ({ stack, task: taskToRun(stack) }))
    .find(({ task }) => task !== undefined);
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
