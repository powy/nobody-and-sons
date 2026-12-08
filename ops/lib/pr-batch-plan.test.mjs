import { test } from "node:test";
import assert from "node:assert/strict";
import { approvalLines, batchOrder } from "./pr-batch-plan.mjs";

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
