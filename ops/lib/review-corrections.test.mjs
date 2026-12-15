// FLW-S5 (FLW-R6, R12, FLW-D20): the review report's corrections and branches that don't follow, and the task file
// fields they come from.
import { test } from "node:test";
import assert from "node:assert/strict";
import { correctionKeys, correctionLines, notFollowingLines, parsePrepared, parsePreparedCorrections, parsePreparedSuggestions, preparedText, reportText } from "./review-report-plan.mjs";
import { parseTaskState } from "./review-plan.ts";

const A = "a".repeat(40);
const record = (file, extra = {}) => ({ file, receivedAt: "2026-12-15T10:00:00.000Z", startedAt: "2026-12-15T10:01:00.000Z", endedAt: "2026-12-15T10:30:00.000Z", result: "done", summary: "renamed the button", ...extra });
const task = (id, extra = {}) => parseTaskState(JSON.stringify({ id, branch: `feat/${id}`, state: "done", attempts: [], ...extra }));

test("FLW-R12: a task file keeps its correction records and its notFollowing mark; without them, nothing more", () => {
  const read = task("a", { corrections: [record("f.md", { tip: A }), { file: "g.md", task: "a-fix-1", receivedAt: "x" }, { nofile: 1 }, "junk"], notFollowing: { base: "main", reason: "conflict in x.txt", question: "Which side?", tip: A } });
  assert.deepEqual(read.corrections, [record("f.md", { tip: A }), { file: "g.md", task: "a-fix-1", receivedAt: "x" }], "records without a file dropped");
  assert.deepEqual(read.notFollowing, { base: "main", reason: "conflict in x.txt", question: "Which side?" });
  const plain = task("b");
  assert.equal("corrections" in plain, false);
  assert.equal("notFollowing" in plain, false);
  assert.equal(task("c", { corrections: [{ file: 7 }], notFollowing: "x" }).corrections, undefined);
});

test("FLW-R12, D20: the corrections no report listed, each once, with its result, summary and tip; a merged task's names its new task", () => {
  const tasks = [task("a", { corrections: [record("20261215T100000Z-a.md", { tip: A })] }), task("b", { state: "merged-ish", corrections: [{ file: "20261215T110000Z-b.md", receivedAt: "2026-12-15T11:00:00.000Z", task: "b-fix-1" }] }), task("c")];
  assert.deepEqual(correctionKeys(tasks), ["a 20261215T100000Z-a.md", "b 20261215T110000Z-b.md"]);
  assert.deepEqual(correctionLines(tasks, null), ["- a: 20261215T100000Z-a.md done: renamed the button (tip aaaaaaaaaaaa)", "- b (merged): 20261215T110000Z-b.md runs on b-fix-1"]);
  assert.deepEqual(correctionLines(tasks, ["a 20261215T100000Z-a.md"]), ["- b (merged): 20261215T110000Z-b.md runs on b-fix-1"]);
  const blocked = [task("d", { corrections: [record("f.md", { result: "blocked", summary: "line\nbreak" })] })];
  assert.match(correctionLines(blocked, null)[0], /^- d: f\.md blocked: .*line\\nbreak/, "one line, its text marked as the VM's");
});

test("FLW-R6: the branches that can't follow their base, with why and their question", () => {
  const tasks = [task("a", { notFollowing: { base: "feat/z", reason: "conflict in x.txt", question: "Keep ours?" } }), task("b")];
  const [line] = notFollowingLines(tasks);
  assert.match(line, /^- a \(feat\/a\): can't follow feat\/z: .*conflict in x\.txt.*; .*Keep ours\?/);
  assert.deepEqual(notFollowingLines([task("b")]), []);
});

test("FLW-D20: prepared.json keeps the corrections listed, next to the keys and suggestions; the old form still reads", () => {
  const text = preparedText(["k1"], ["s1"], ["a f.md", "a f.md"]);
  assert.deepEqual(parsePreparedCorrections(text), ["a f.md"]);
  assert.deepEqual(parsePrepared(text), ["k1"]);
  assert.deepEqual(parsePreparedSuggestions(text), ["s1"]);
  assert.equal(parsePreparedCorrections(preparedText(["k1"], ["s1"])), null);
  assert.equal(parsePreparedCorrections("not json"), null);
  assert.equal(preparedText(["k1"], ["s1"]), `${JSON.stringify({ keys: ["k1"], suggestions: ["s1"] }, null, 2)}\n`, "unchanged without corrections");
});

test("FLW-R12, R6: the report's two sections, after To settle, only when not empty", () => {
  const base = { project: "shop", now: "2026-12-15T12:00:00Z", copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] } };
  const plain = reportText(base);
  assert.doesNotMatch(plain, /Corrections since|Not following/);
  const full = reportText({ ...base, corrections: ["- a: f.md done: x"], notFollowing: ["- b (feat/b): can't follow main: y; z"] });
  assert.match(full, /## To settle \(0\)[^]*## Corrections since the last report \(1\)\n- a: f\.md done: x\n[^]*## Not following their base \(1\)\n- b \(feat\/b\): can't follow main: y; z\n[^]*## Pushes/);
});
