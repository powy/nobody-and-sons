// REV-S3: turns over the roadmap (spec docs/specs/REV-continuous-review.md, REV-R5, REV-D5, REV-D6). Pure.

/** REV-D6: the roadmap's items grouped by chain (an item and those chained after it by `after`), in roadmap order. */
export const chainsOf = (_items) => {
  throw new Error("not built yet");
};

/**
 * REV-R5: the next task: { kind: "item", item, base, stack: { position, of, head } }, { kind: "stop", reason }, or
 * { kind: "none", why }. Options: slicesPerTurn, busy (the running tasks' areas), specWaiting (ids of done tasks
 * whose branch is a spec waiting for approval, REV-R6).
 */
export const nextTurn = (_items, _tasks, _merged, _options) => {
  throw new Error("not built yet");
};

/** REV-D5: the review document's line naming its branch's place in its stack and its base. */
export const stackLine = (_stack, _base) => {
  throw new Error("not built yet");
};
