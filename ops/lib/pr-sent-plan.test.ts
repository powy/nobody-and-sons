import { test } from "node:test";
import assert from "node:assert/strict";
import { approvedAt, sendResult, sentLine } from "./pr-sent-plan.ts";

// SND-R11: the line a send leaves in sent.jsonl, and what --approve reads back from it.

const BRANCH = { branch: "feat/a", tip: "b".repeat(40), base: "main", pullRequest: 124 };
const RECORD = { at: "2026-12-24T10:04:00.000Z", kind: "send", project: "shop", approved: "d".repeat(64), branches: [BRANCH], result: "sent" } as const;

test("SND-R11: a record is one JSON line", () => {
  const line = sentLine(RECORD);
  assert.deepEqual([line.indexOf("\n"), JSON.parse(line)], [line.length - 1, RECORD]);
});

test("SND-R11: the result of a send: all sent, a failure half-way, or nothing that reached GitHub", () => {
  assert.equal(sendResult(true, [BRANCH]), "sent");
  assert.equal(sendResult(false, [BRANCH]), "partial");
  assert.equal(sendResult(false, []), "failed");
});

test("SND-R7: when a digest was approved is read from its line; null without one, or with no time; a broken line is passed over", () => {
  const digest = RECORD.approved;
  const log = ['{"at":"2026-', sentLine({ ...RECORD, approved: "terminal" }).trim(), "null", "3", sentLine(RECORD).trim(), ""].join("\n");
  assert.equal(approvedAt(log, digest), RECORD.at);
  assert.equal(approvedAt(log, "e".repeat(64)), null);
  assert.equal(approvedAt(JSON.stringify({ ...RECORD, at: "long ago\n" }), digest), null);
  assert.equal(approvedAt("", digest), null);
});
