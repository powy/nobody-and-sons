import { test } from "node:test";
import assert from "node:assert/strict";
import { conflictIn, conflictNotes, conflictReason, conflictText, mergeStacks } from "./pr-conflicts-plan.ts";

// SND-R13: in which order the branches of a batch are merged to look for conflicts, and how a conflict is said.

const toMerge = (branch: string, base: string | null, ready = true) => ({ branch, base, ready });

test("SND-R13: branches on main are merged in the batch's order, each alone", () => {
  assert.deepEqual(mergeStacks([toMerge("feat/b", "main"), toMerge("feat/a", "main")]), [["feat/b"], ["feat/a"]]);
  assert.deepEqual(mergeStacks([]), []);
});

test("SND-R13: a stack is one merge, by its top, given from its bottom, at its bottom's place", () => {
  const stack = [toMerge("feat/one", "main"), toMerge("fix/other", "main"), toMerge("feat/two", "feat/one"), toMerge("feat/three", "feat/two")];
  assert.deepEqual(mergeStacks(stack), [["feat/one", "feat/two", "feat/three"], ["fix/other"]]);
});

test("SND-R13: two branches built on the same one are two stacks that share it", () => {
  const fork = [toMerge("feat/one", "main"), toMerge("feat/left", "feat/one"), toMerge("feat/right", "feat/one")];
  assert.deepEqual(mergeStacks(fork), [["feat/one", "feat/left"], ["feat/one", "feat/right"]]);
});

test("SND-R13: a base that isn't in the list, or isn't known, ends the stack", () => {
  assert.deepEqual(mergeStacks([toMerge("feat/top", "feat/left-out"), toMerge("feat/lost", null)]), [["feat/top"], ["feat/lost"]]);
});

test("SND-R13, SND-Q10: the branches that would be ready are merged first, then the others, each in the batch's order", () => {
  const mixed = [toMerge("feat/a", "main", false), toMerge("feat/b", "main"), toMerge("feat/c", "main", false), toMerge("feat/d", "main")];
  assert.deepEqual(mergeStacks(mixed), [["feat/b"], ["feat/d"], ["feat/a"], ["feat/c"]]);
});

test("SND-R13, SND-Q10: a stack ready up to its middle is merged up to there first, its top with the others", () => {
  const stack = [toMerge("feat/late", "main", false), toMerge("feat/one", "main"), toMerge("feat/two", "feat/one", false)];
  assert.deepEqual(mergeStacks(stack), [["feat/one"], ["feat/late"], ["feat/one", "feat/two"]]);
});

test("SND-R13, SND-Q2: a ready branch brings its base that isn't ready (its pull request is open) with it", () => {
  const stacks = mergeStacks([toMerge("feat/other", "main", false), toMerge("feat/sent", "main", false), toMerge("feat/top", "feat/sent")]);
  assert.deepEqual(stacks[0], ["feat/sent", "feat/top"]);
  assert.ok(stacks.some((stack) => stack.at(-1) === "feat/other"));
});

test("SND-R13: a conflict names the first five files, then counts the others", () => {
  const files = ["a", "b", "c", "d", "e", "f", "g", "h"];
  assert.deepEqual(conflictIn("feat/a", files), { with: "feat/a", files: ["a", "b", "c", "d", "e"], more: 3 });
  assert.equal(conflictText(conflictIn("feat/a", ["ops/x.ts"])), "conflicts with feat/a in ops/x.ts");
  assert.equal(conflictText(conflictIn("main", files.slice(0, 5))), "conflicts with main in a, b, c, d, e");
  assert.equal(conflictText(conflictIn("feat/a", files)), "conflicts with feat/a in a, b, c, d, e and 3 more");
});

test("SND-R13: a conflict with no one branch alone is with the branches before it", () => {
  assert.equal(conflictText(conflictIn(null, ["a"])), "conflicts with the branches before it in a");
  assert.equal(conflictReason(conflictIn(null, ["a"])), "conflicts with the branches before it");
  assert.equal(conflictReason(conflictIn("feat/a", ["a"])), "conflicts with feat/a");
});

test("SND-R13: a conflict in which git names no file is still said", () => {
  assert.equal(conflictText(conflictIn("main", [])), "conflicts with main");
});

test("SND-R13: no file name nor reason of git makes a line of its own, and a long name is cut", () => {
  const text = conflictText(conflictIn("feat/a", ["a\n  ready", "x".repeat(300)]));
  assert.ok(!text.includes("\n"), text);
  assert.ok(text.length < 300, String(text.length));
  assert.ok(!conflictText({ error: "fatal: one\ntwo" }).includes("\n"));
});

test("SND-R13: the notes of a send name each of its branches that conflicts, and say when conflicts weren't checked", () => {
  const unmergeable = new Map([["feat/b", conflictIn("feat/a", ["a"])], ["feat/left-out", conflictIn("main", ["b"])]]);
  const notes = conflictNotes(["feat/a", "feat/b"], { unmergeable });
  assert.equal(notes.length, 2, notes.join("\n"));
  assert.equal(notes[1], "    feat/b: conflicts with feat/a in a");
  assert.deepEqual(conflictNotes(["feat/a"], { unmergeable }), []);
  assert.deepEqual(conflictNotes(["feat/a"], {}), []);
  const skipped = conflictNotes(["feat/a"], { mergesSkipped: "this git is too old" });
  assert.equal(skipped.length, 1);
  assert.match(skipped[0] ?? "", /conflicts.*not checked: this git is too old/);
});
