// FLW-S5, review FLW-F2: the report's corrections are cut as its other lists, and prepared.json keeps only the keys
// shown (or listed before and still in a task file): what a VM writes never makes it grow past what the files hold.
import { test } from "node:test";
import assert from "node:assert/strict";
import { correctionLines, listedCorrectionKeys, reportText } from "./review-report-plan.mjs";
import { LIST_MAX, parseTaskState } from "./review-plan.ts";

const stamp = (i) => `20261215T10${String(i).padStart(4, "0")}Z-a.md`;
const records = (count) => Array.from({ length: count }, (_, i) => ({ file: stamp(i), result: "done", summary: `fix ${i}` }));
const task = (corrections) => parseTaskState(JSON.stringify({ id: "a", branch: "feat/a", state: "done", attempts: [], corrections }));

test("FLW-F2: a report shows LIST_MAX corrections, the rest counted; only those shown are remembered; the next report lists the rest", () => {
  const tasks = [task(records(LIST_MAX + 3))];
  const lines = correctionLines(tasks, null);
  const report = reportText({ project: "shop", now: "x", copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] }, corrections: lines });
  assert.match(report, new RegExp(`## Corrections since the last report \\(${LIST_MAX + 3}\\)`));
  assert.match(report, /- … \+3 more: see the next report/);
  const kept = listedCorrectionKeys(tasks, null);
  assert.equal(kept.length, LIST_MAX);
  assert.deepEqual(correctionLines(tasks, kept).length, 3);
  assert.equal(listedCorrectionKeys(tasks, kept).length, LIST_MAX + 3);
});

test("FLW-F2: keys whose record is gone from a task read are dropped; a task file not read keeps its keys; a record not ended is never remembered", () => {
  const tasks = [task([...records(2), { file: "20261215T120000Z-a.md", startedAt: "x" }])];
  assert.deepEqual(listedCorrectionKeys(tasks, ["a 20261215T100000Z-a.md", "a 20261215T090000Z-a.md", "z 20261215T100000Z-z.md"]), ["a 20261215T100000Z-a.md", "z 20261215T100000Z-z.md", "a 20261215T100001Z-a.md"]);
});

test("review: a record's new task is kept only when it is a roadmap id", () => {
  const [kept, dropped] = task([{ file: "f.md", task: "a-fix-1" }, { file: "g.md", task: "<b>x</b> anything" }]).corrections;
  assert.equal(kept.task, "a-fix-1");
  assert.equal("task" in dropped, false);
});
