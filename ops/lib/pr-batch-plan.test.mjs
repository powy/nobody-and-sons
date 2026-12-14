import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalLines, approved, batchOrder, terminalRefusal } from "./pr-batch-plan.mjs";

// PRM-D15 (by: user, 2026-12-08): nbs pr asks one approval for a whole batch, after showing branches, titles, bases and
// order. PRM-D16: the bases and the order.

test("PRM-D16: independent branches go against main, in the order given", () => {
  assert.deepEqual(batchOrder([{ name: "feat/b", ancestors: [] }, { name: "feat/a", ancestors: [] }]), { order: [{ name: "feat/b", base: "main" }, { name: "feat/a", base: "main" }] });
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
  });
});

test("PRM-D16: a branch built on a mailbox branch outside the batch stops it, naming the one to add", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: [], outside: ["feat/a"] }]);
  assert.match(result.error, /feat\/b is built on feat\/a.*add feat\/a/);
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
  });
});

test("PRM-D21: the left-out refusal says the branch has no open PR, and no longer sends to --sync (every run syncs)", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: [], outside: ["feat/a"] }]);
  assert.match(result.error, /feat\/a.*no open PR.*add feat\/a/);
  assert.doesNotMatch(result.error, /--sync/);
});

test("PRM-D21 (review): a branch at the same commit as a sent base has nothing to send, and is told so", () => {
  const result = batchOrder([{ name: "feat/b", ancestors: ["feat/a"] }, { name: "feat/a", ancestors: ["feat/b"], sent: true }]);
  assert.match(result.error, /feat\/b has no commit of its own over feat\/a.*leave feat\/b out/);
  assert.doesNotMatch(result.error, /send one of them/);
});

test("PRM-D21 (review): a branch of the batch between two bases: main, then the sent base, then the branch on it", () => {
  const branches = [
    { name: "feat/c", ancestors: ["feat/a", "feat/b"] },
    { name: "feat/b", ancestors: ["feat/a"], sent: true },
    { name: "feat/a", ancestors: [] },
  ];
  assert.deepEqual(batchOrder(branches), { order: [{ name: "feat/a", base: "main" }, { name: "feat/c", base: "feat/b" }] });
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

test("PRM-D16: two branches at the same tip, or one built on two unrelated branches of the batch: stopped, both named", () => {
  const same = batchOrder([{ name: "feat/a", ancestors: ["feat/b"] }, { name: "feat/b", ancestors: ["feat/a"] }]);
  assert.match(same.error, /feat\/a.*feat\/b|feat\/b.*feat\/a/);
  const two = batchOrder([{ name: "feat/a", ancestors: [] }, { name: "feat/b", ancestors: [] }, { name: "feat/c", ancestors: ["feat/a", "feat/b"] }]);
  assert.match(two.error, /feat\/c.*feat\/a.*feat\/b/);
});

test("PRM-D15: only y or yes approves (spaces and case ignored); no terminal, no approval", () => {
  for (const answer of ["y", "yes", " YES ", "Y\n"]) assert.equal(approved(answer), true, answer);
  for (const answer of ["", "n", "no", "yess", "ye s", undefined, null]) assert.equal(approved(answer), false, String(answer));
  assert.match(terminalRefusal(false), /terminal.*nothing was pushed/);
  assert.equal(terminalRefusal(true), null);
});
