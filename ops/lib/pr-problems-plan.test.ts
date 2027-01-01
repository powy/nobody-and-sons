import { test } from "node:test";
import assert from "node:assert/strict";
import { nameProblems, notChecked, problem, problemLines, problemsHeadline } from "./pr-problems-plan.ts";
import { branchRefusal } from "./pr-plan.mjs";

// SND-R1: every problem of every branch, grouped by branch, before anything is asked.

test("SND-R1: two names the gate refuses are both named, in today's words, and the rest is said not checked", () => {
  const names = ["main", "feat/cart", "feature/x"];
  const lines = problemLines(names, nameProblems(names));
  assert.deepEqual(lines, [
    "main",
    `  problem: ${branchRefusal("main")}`,
    "  not checked: its commits, base, title and pull request (the gate refuses its name)",
    "feature/x",
    `  problem: ${branchRefusal("feature/x")}`,
    "  not checked: its commits, base, title and pull request (the gate refuses its name)",
  ]);
  assert.match(lines[1] ?? "", /not a branch the gate accepts: "main" \(<type>\/<slug>, type: feat, /);
});

test("SND-R1: problems found check by check are grouped by branch, in the order the branches were named", () => {
  const found = [problem("fix/b", "one"), problem("feat/a", "two"), problem("fix/b", "three"), notChecked("fix/b", "its title", "no base")];
  assert.deepEqual(problemLines(["feat/a", "fix/b", "fix/clean"], found), ["feat/a", "  problem: two", "fix/b", "  problem: one", "  problem: three", "  not checked: its title (no base)"]);
});

test("SND-R1: the headline counts the problems and their branches, not what wasn't checked", () => {
  assert.equal(problemsHeadline([problem("feat/a", "one"), notChecked("feat/a", "its title", "no base")]), "1 problem in 1 branch: nothing was pushed");
  assert.equal(problemsHeadline([problem("feat/a", "one"), problem("feat/a", "two"), problem("fix/b", "three")]), "3 problems in 2 branches: nothing was pushed");
});

test("SND-R1: a refusal of several lines stays under its branch, each line indented", () => {
  const found = [problem("feat/a", ["no title. By hand:", "  git fetch", "  gh pr create"])];
  assert.deepEqual(problemLines(["feat/a"], found), ["feat/a", "  problem: no title. By hand:", "      git fetch", "      gh pr create"]);
});

test("SND-R1: a newline, a tab or a control character in a name or a text makes no line of its own; a long name is cut", () => {
  const bad = "feat/a\nfix/b\n  problem: forged";
  const lines = problemLines([bad], [...nameProblems([bad]), problem(bad, "its PR goes against x\ny\t\u001b[2K")]);
  assert.equal(lines.length, 4);
  assert.equal(lines[0], "feat/a\\nfix/b\\n  problem: forged");
  assert.equal(lines[3], "  problem: its PR goes against x\\ny\\t\\x1b[2K");
  const long = `feat/${"a".repeat(300)}`;
  const cut = problemLines([long], nameProblems([long.toUpperCase()]).map((found) => ({ ...found, branch: long })));
  assert.equal(cut[0], `${long.slice(0, 200)}…`);
  assert.match(cut[1] ?? "", /: "FEAT\/A{195}…" \(/);
});
