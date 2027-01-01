import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalLines, approved, batchOrder, terminalRefusal } from "./pr-batch-plan.mjs";

// PRM-D15 (by: user, 2026-12-08): nbs pr asks one approval for a whole batch, after showing branches, titles, bases and
// order. PRM-D16: the bases and the order.

test("PRM-D16: independent branches go against main, in the order given", () => {
  assert.deepEqual(batchOrder([{ name: "feat/b", ancestors: [] }, { name: "feat/a", ancestors: [] }]), { order: [{ name: "feat/b", base: "main" }, { name: "feat/a", base: "main" }], refused: [] });
});

test("PRM-D16: a branch built on another of the batch goes against it, after it; the nearest one is its base", () => {
  const branches = [
    { name: "feat/c", ancestors: ["feat/a", "feat/b"] },
    { name: "feat/b", ancestors: ["feat/a"] },
    { name: "feat/a", ancestors: [] },
  ];
  assert.deepEqual(batchOrder(branches), {
    order: [
      { name: "feat/a", base: "main" },
      { name: "feat/b", base: "feat/a" },
      { name: "feat/c", base: "feat/b" },
    ],
    refused: [],
  });
});

test("PRM-D16: a branch built on a mailbox branch outside the batch stops it, naming the one to add", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: [], outside: ["feat/a"] }]);
  assert.match(result.refused[0].error, /feat\/b is built on feat\/a.*add feat\/a/);
});

// PRM-D21 (by: user, 2026-12-14): a branch left out of the batch whose PR is open is a base, never sent again.
test("PRM-D21: a branch built on one left out with an open PR goes against it; that one is not in the order", () => {
  const branches = [
    { name: "feat/c", ancestors: ["feat/a", "feat/b"] },
    { name: "feat/a", ancestors: [], sent: true },
    { name: "feat/b", ancestors: ["feat/a"] },
  ];
  assert.deepEqual(batchOrder(branches), {
    order: [
      { name: "feat/b", base: "feat/a" },
      { name: "feat/c", base: "feat/b" },
    ],
    refused: [],
  });
});

test("PRM-D21: the left-out refusal says the branch has no open PR, and no longer sends to --sync (every run syncs)", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: [], outside: ["feat/a"] }]);
  assert.match(result.refused[0].error, /feat\/a.*no open PR.*add feat\/a/);
  assert.doesNotMatch(result.refused[0].error, /--sync/);
});

test("PRM-D21 (review): a branch at the same commit as a sent base has nothing to send, and is told so", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: ["feat/a"] }, { name: "feat/a", ancestors: ["feat/b"], sent: true }]);
  assert.match(result.refused[0].error, /feat\/b has no commit of its own over feat\/a.*leave feat\/b out/);
  assert.doesNotMatch(result.refused[0].error, /send one of them/);
});

test("PRM-D21 (review): a branch of the batch between two bases: main, then the sent base, then the branch on it", () => {
  const branches = [
    { name: "feat/c", ancestors: ["feat/a", "feat/b"] },
    { name: "feat/b", ancestors: ["feat/a"], sent: true },
    { name: "feat/a", ancestors: [] },
  ];
  assert.deepEqual(batchOrder(branches), { order: [{ name: "feat/a", base: "main" }, { name: "feat/c", base: "feat/b" }], refused: [] });
});

test("PRM-D21: the approval names the open PR of a base left out of the batch", () => {
  const lines = approvalLines("shop", [{ name: "feat/b", base: "feat/a", basePr: 5, title: "feat(b): the b" }]);
  assert.match(lines.join("\n"), /1\. feat\/b → feat\/a \(PR #5 open\): feat\(b\): the b/);
  assert.match(lines.at(-1), /1 branch /);
});

test("PRM-D15: the approval shows every branch, numbered in order, with its title and base, and asks once", () => {
  const lines = approvalLines("shop", [
    { name: "feat/a", base: "main", title: "feat(a): the a" },
    { name: "feat/b", base: "feat/a", title: "feat(b): the b" },
    { name: "fix/c", base: "main", nothing: true },
  ]);
  const text = lines.join("\n");
  assert.match(text, /1\. feat\/a → main: feat\(a\): the a/);
  assert.match(text, /2\. feat\/b → feat\/a: feat\(b\): the b/);
  assert.match(text, /fix\/c: already in main, nothing to send/);
  assert.match(lines.at(-1), /2 branches.*GitHub.*\?/);
  assert.equal(lines.filter((line) => line.endsWith("?")).length, 1);
});

test("PRM-D15, PRM-D20: the approval shows each branch's description under its title: its first 12 lines, the rest counted", () => {
  const long = Array.from({ length: 15 }, (_, i) => `line ${i + 1}`).join("\n");
  const lines = approvalLines("shop", [
    { name: "feat/a", base: "main", title: "feat(a): the a", body: "Adds a.\n\nReport: docs/reports/2026-12-12-1015Z_none_a.md\n" },
    { name: "feat/b", base: "feat/a", title: "feat(b): the b", body: `${long}\n` },
  ]);
  const text = lines.join("\n");
  assert.match(text, /1\. feat\/a → main: feat\(a\): the a\n {5}Adds a\.\n {5}\n {5}Report: docs\/reports\/2026-12-12-1015Z_none_a\.md\n/);
  assert.match(text, / {5}line 12\n {5}… 3 more lines\n/);
  assert.doesNotMatch(text, /line 13/);
  assert.equal(lines.filter((line) => line.endsWith("?")).length, 1);
});

test("PRM-D20 (review): no description under a PR already open (nothing new is sent to it); a long line is cut", () => {
  const lines = approvalLines("shop", [
    { name: "feat/a", base: "main", title: "feat(a): the a", openPr: 7, body: "Adds a.\n" },
    { name: "feat/b", base: "main", title: "feat(b): the b", body: `${"y".repeat(500)}\n` },
  ]);
  const text = lines.join("\n");
  assert.doesNotMatch(text, /Adds a\./);
  assert.match(text, / {5}y{200}…\n/);
  assert.doesNotMatch(text, /y{201}/);
});

test("SND-R8: the approval says, right under its title, that a branch's title has another type than the branch", () => {
  const lines = approvalLines("shop", [
    { name: "feat/a", base: "main", title: "fix(a): the a", body: "Repairs a.\n" },
    { name: "feat/b", base: "main", title: "feat(b): the b", body: "Adds b.\n" },
    { name: "feat/c", base: "main", nothing: true },
    { name: "feat/d", base: "main", title: "docs(d): the d", openPr: 7, body: "Says d.\n" },
  ]);
  const at = lines.indexOf("  1. feat/a → main: fix(a): the a");
  assert.deepEqual(lines.slice(at + 1, at + 3), ["     title: type fix, branch type feat", "     Repairs a."]);
  // With an open PR too, as nbs pr --check says it.
  assert.ok(lines.includes("     title: type docs, branch type feat"));
  assert.equal(lines.filter((line) => line.includes("branch type")).length, 2);
});

test("PRM-D16: two branches at the same tip, or one built on two unrelated branches of the batch: stopped, both named", () => {
  const same = batchOrder([{ name: "feat/a", ancestors: ["feat/b"] }, { name: "feat/b", ancestors: ["feat/a"] }]);
  // SND-R1: said under each of the two.
  assert.deepEqual(same.refused, [
    { name: "feat/a", error: "feat/a and feat/b are at the same commit: send one of them" },
    { name: "feat/b", error: "feat/b and feat/a are at the same commit: send one of them" },
  ]);
  const two = batchOrder([{ name: "feat/a", ancestors: [] }, { name: "feat/b", ancestors: [] }, { name: "feat/c", ancestors: ["feat/a", "feat/b"] }]);
  assert.deepEqual(two.refused, [{ name: "feat/c", error: "feat/c is built on feat/a and feat/b, neither built on the other: no single base for its PR; send them apart" }]);
  assert.deepEqual(two.order.map(({ name }) => name), ["feat/a", "feat/b"], "the others keep their base");
});

test("PRM-D15: only y or yes approves (spaces and case ignored); no terminal, no approval", () => {
  for (const answer of ["y", "yes", " YES ", "Y\n"]) assert.equal(approved(answer), true, answer);
  for (const answer of ["", "n", "no", "yess", "ye s", undefined, null]) assert.equal(approved(answer), false, String(answer));
  assert.match(terminalRefusal(false), /terminal.*nothing was pushed/);
  assert.equal(terminalRefusal(true), null);
});

test("SND-R1: each branch gets its own error, and the others their base: two left-out bases, two at one commit, one built on them", () => {
  const { order, refused } = batchOrder([
    { name: "feat/a", ancestors: [], outside: ["feat/x"] },
    { name: "feat/b", ancestors: [], outside: ["feat/y", "feat/z"] },
    { name: "fix/one", ancestors: ["fix/two"] },
    { name: "fix/two", ancestors: ["fix/one"] },
    { name: "fix/on-both", ancestors: ["fix/one", "fix/two"] },
    { name: "fix/above", ancestors: ["fix/one", "fix/two", "fix/on-both"] },
    { name: "fix/free", ancestors: [] },
  ]);
  assert.deepEqual(refused, [
    { name: "feat/a", error: "feat/a is built on feat/x, not in the batch and with no open PR on GitHub: add feat/x to it (its PR goes first), then run again" },
    { name: "feat/b", error: "feat/b is built on feat/y, feat/z, not in the batch and with no open PR on GitHub: add feat/y, feat/z to it (its PR goes first), then run again" },
    { name: "fix/one", error: "fix/one and fix/two are at the same commit: send one of them" },
    { name: "fix/two", error: "fix/two and fix/one are at the same commit: send one of them" },
  ]);
  // fix/on-both has no single base while the two are there: in neither list, so its title isn't checked.
  assert.deepEqual(order, [{ name: "fix/above", base: "fix/on-both" }, { name: "fix/free", base: "main" }]);
});

test("SND-R1: a branch built on a left-out branch isn't also called without a single base: that one may join its two bases", () => {
  const { refused } = batchOrder([{ name: "feat/a", ancestors: [] }, { name: "feat/b", ancestors: [] }, { name: "feat/c", ancestors: ["feat/a", "feat/b"], outside: ["feat/join"] }]);
  assert.deepEqual(refused.map(({ name }) => name), ["feat/c"]);
  assert.match(refused[0].error, /add feat\/join/);
});

test("SND-R1: two sent bases at one commit are said under the branch built on them, never under a branch nobody named", () => {
  const { order, refused } = batchOrder([
    { name: "feat/c", ancestors: ["feat/a", "feat/b"] },
    { name: "feat/a", ancestors: ["feat/b"], sent: true },
    { name: "feat/b", ancestors: ["feat/a"], sent: true },
  ]);
  assert.deepEqual(refused, [{ name: "feat/c", error: "feat/a and feat/b are at the same commit: send one of them" }]);
  assert.deepEqual(order, []);
});

test("SND-D12: two sent bases at one commit further down don't matter: the nearest base is known", () => {
  const { order, refused } = batchOrder([
    { name: "feat/c", ancestors: ["feat/x", "feat/y", "feat/s"] },
    { name: "feat/x", ancestors: ["feat/y"], sent: true },
    { name: "feat/y", ancestors: ["feat/x"], sent: true },
    { name: "feat/s", ancestors: ["feat/x", "feat/y"], sent: true },
  ]);
  assert.deepEqual(refused, []);
  assert.deepEqual(order, [{ name: "feat/c", base: "feat/s" }]);
});

test("SND-R3: what the approval says of the checks comes after every description, just before the question", () => {
  const entries = [
    { name: "feat/a", base: "main", title: "feat(a): the a", body: "Adds a.\n" },
    { name: "fix/c", base: "main", nothing: true },
  ];
  const lines = approvalLines("shop", entries, ["  sent without a full check:", "    feat/a: no record"]);
  assert.deepEqual(lines.slice(1, -1), [
    "  1. feat/a → main: feat(a): the a",
    "     Adds a.",
    "  fix/c: already in main, nothing to send",
    "  sent without a full check:",
    "    feat/a: no record",
  ]);
  assert.match(lines.at(-1), /\?$/);
});
