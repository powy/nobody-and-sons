import { test } from "node:test";
import assert from "node:assert/strict";
import { titleProblem, titleProblems } from "./commit-title.ts";

// A refusal's reason, or "" when the title passes (then the match fails, as it should).
const problemOf = (title: string): string => titleProblem(title) ?? "";

test("a Conventional title with or without scope is accepted", () => {
  assert.equal(titleProblem("fix(hooks): refuse a deletion pushed with a zero new id"), null);
  assert.equal(titleProblem("docs: describe how to read the history"), null);
  assert.equal(titleProblem("feat(api)!: drop the v1 routes"), null);
});

test("git's own revert title is accepted", () => {
  assert.equal(titleProblem('Revert "feat(ops): provision a VM"'), null);
});

test("a title without a type, or with an unknown type, is refused", () => {
  assert.match(problemOf("add the gate"), /must read/);
  assert.match(problemOf("feature(ops): add the gate"), /must read/);
  assert.match(problemOf("fix(hooks):no space"), /must read/);
});

test("an empty subject is refused, whatever its case or final dot", () => {
  assert.match(problemOf("fix: WIP"), /says nothing/);
  assert.match(problemOf("test(ops): fix tests."), /says nothing/);
  assert.match(problemOf("chore: address review"), /says nothing/);
});

test("titleProblems names each failing commit by its short sha", () => {
  const problems = titleProblems([
    { sha: "1234567890abcdef", title: "feat(ops): add the gate" },
    { sha: "abcdef1234567890", title: "wip" },
  ]);
  assert.equal(problems.length, 1);
  assert.match(problems[0], /^abcdef1 /);
});
