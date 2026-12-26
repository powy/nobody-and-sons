// Unit tests of the times report (nbs report times): the task files parsed, the times computed, the text rendered.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTaskTimes, timesReport, timesText } from "./report-times.ts";
import type { TaskTimes } from "./report-times.ts";

const MINUTE = 60_000;

const parsed = (fields: Record<string, unknown>): TaskTimes => {
  const task = parseTaskTimes(JSON.stringify({ id: "cart", branch: "feat/cart", state: "done", attempts: [], ...fields }));
  if ("error" in task) assert.fail(task.error);
  return task;
};
const refusal = (source: string): string => {
  const task = parseTaskTimes(source);
  return "error" in task ? task.error : assert.fail("the task file was accepted");
};
const attempt = (startedAt: string, endedAt?: string, more: Record<string, unknown> = {}) => ({ startedAt, ...(endedAt ? { endedAt } : {}), ...more });
/** A delivered item of one attempt, `minutes` long. */
const delivered = (id: string, startedAt: string, minutes: number) =>
  parsed({ id, attempts: [attempt(startedAt, new Date(Date.parse(startedAt) + minutes * MINUTE).toISOString(), { result: "done" })] });
const report = (tasks: TaskTimes[], since: string | null = null, notes: string[] = []) => timesReport({ project: "shop", since, tasks, notes });

test("an item's time is the sum of its attempts, the failed, stopped and corrected ones included, the waits between them left out", () => {
  const task = parsed({
    attempts: [
      attempt("2026-12-08T08:00:00.000Z", "2026-12-08T08:30:00.000Z", { result: "failed" }),
      attempt("2026-12-08T09:00:00.000Z", "2026-12-08T09:05:00.000Z", { result: "stopped" }),
      attempt("2026-12-08T10:00:00.000Z", "2026-12-08T10:20:00.000Z", { result: "done" }),
      attempt("2026-12-08T15:00:00.000Z", "2026-12-08T15:10:00.000Z", { result: "done", correction: "20261208T140000Z-cart.md" }),
    ],
  });
  assert.deepEqual(report([task]).items, [
    { id: "cart", state: "done", startedAt: "2026-12-08T08:00:00.000Z", deliveredAt: "2026-12-08T15:10:00.000Z", timeMs: 65 * MINUTE, attempts: 4, checksMs: null },
  ]);
});

test("the checks' time is the sum of what the attempts record, and null when none does", () => {
  const first = attempt("2026-12-08T08:00:00Z", "2026-12-08T08:30:00Z", { checkMs: 6 * MINUTE });
  const second = attempt("2026-12-08T09:00:00Z", "2026-12-08T09:30:00Z", { checkMs: 7 * MINUTE });
  const silent = attempt("2026-12-08T10:00:00Z", "2026-12-08T10:30:00Z");
  const checksOf = (attempts: unknown[]) => report([parsed({ attempts })]).items[0].checksMs;
  assert.equal(checksOf([first, second, silent]), 13 * MINUTE);
  assert.equal(checksOf([silent]), null);
  for (const checkMs of [-1, "60000", null]) assert.equal(checksOf([{ ...silent, checkMs }]), null, String(checkMs));
  // JSON.parse reads 1e999 as Infinity, and two 1e308 add up to it.
  for (const checkMs of ["1e999", "1e308"]) {
    const huge = parseTaskTimes(`{"id":"cart","state":"done","attempts":[{"startedAt":"2026-12-08T08:00:00Z","endedAt":"2026-12-08T08:30:00Z","checkMs":${checkMs}}]}`);
    assert.ok(!("error" in huge));
    assert.equal(report([huge]).items[0].checksMs, null, checkMs);
  }
});

test("the count, the median, the mean and the count per UTC day are of the delivered items only", () => {
  const running = parsed({ id: "pay", state: "running", attempts: [attempt("2026-12-09T08:00:00Z", "2026-12-09T18:00:00Z", { result: "failed" }), attempt("2026-12-09T19:00:00Z")] });
  const tasks = [delivered("a", "2026-12-08T08:00:00Z", 10), delivered("b", "2026-12-08T23:50:00Z", 20), delivered("c", "2026-12-09T08:00:00Z", 60), delivered("d", "2026-12-09T10:00:00Z", 30), running];
  assert.deepEqual(report(tasks).delivered, { count: 4, medianMs: 25 * MINUTE, meanMs: 30 * MINUTE, perDay: [{ day: "2026-12-08", count: 1 }, { day: "2026-12-09", count: 3 }] });
  assert.equal(report(tasks.slice(0, 3)).delivered.medianMs, 20 * MINUTE);
  const pay = report(tasks).items.find((item) => item.id === "pay");
  assert.deepEqual(pay, { id: "pay", state: "running", startedAt: "2026-12-09T08:00:00Z", deliveredAt: null, timeMs: 600 * MINUTE, attempts: 2, checksMs: null });
});

test("the days are in date order, each item on the day of its delivery, not of its start", () => {
  const retried = parsed({
    id: "retried",
    attempts: [attempt("2026-12-08T08:00:00Z", "2026-12-08T08:10:00Z", { result: "failed" }), attempt("2026-12-10T08:00:00Z", "2026-12-10T08:10:00Z", { result: "done" })],
  });
  assert.deepEqual(report([retried, delivered("quick", "2026-12-09T08:00:00Z", 10)]).delivered.perDay, [{ day: "2026-12-09", count: 1 }, { day: "2026-12-10", count: 1 }]);
});

test("no delivered item: a count of 0, no median and no mean", () => {
  assert.deepEqual(report([]).delivered, { count: 0, medianMs: null, meanMs: null, perDay: [] });
});

test("the items come in the order they started, those never started last", () => {
  const waiting = parsed({ id: "waiting", state: "blocked" });
  const items = report([waiting, delivered("late", "2026-12-09T08:00:00Z", 1), delivered("early", "2026-12-08T08:00:00Z", 1)]).items;
  assert.deepEqual(items.map((item) => item.id), ["early", "late", "waiting"]);
  assert.equal(items[2].startedAt, null);
});

test("--since keeps the items whose last attempt ended, or still runs, on that UTC day or after", () => {
  const tasks = [
    delivered("before", "2026-12-08T08:00:00Z", 10),
    delivered("overnight", "2026-12-08T23:55:00Z", 10),
    delivered("after", "2026-12-09T08:00:00Z", 10),
    parsed({ id: "running", state: "running", attempts: [attempt("2026-12-08T23:00:00Z")] }),
    parsed({ id: "gave-up", state: "blocked", attempts: [attempt("2026-12-08T09:00:00Z", "2026-12-08T10:00:00Z")] }),
    parsed({ id: "never-started", state: "blocked" }),
  ];
  const kept = report(tasks, "2026-12-09");
  assert.deepEqual(kept.items.map((item) => item.id), ["running", "overnight", "after"]);
  assert.equal(kept.delivered.count, 2);
  assert.equal(kept.since, "2026-12-09");
});

test("a task file that can't be timed is refused with its reason", () => {
  const task = (fields: Record<string, unknown>) => JSON.stringify({ id: "cart", branch: "feat/cart", state: "done", attempts: [], ...fields });
  assert.match(refusal("{"), /not JSON/);
  assert.match(refusal("[]"), /not an object/);
  assert.match(refusal(task({ id: "../cart" })), /id/);
  assert.match(refusal(task({ state: "\u001b[2J" })), /state/);
  assert.match(refusal(task({ attempts: "none" })), /attempts/);
  assert.match(refusal(task({ attempts: [null] })), /attempt 1/);
  assert.match(refusal(task({ attempts: [attempt("yesterday")] })), /attempt 1/);
  // Without a zone the time would be read as the host's local one.
  assert.match(refusal(task({ attempts: [attempt("2026-12-08 08:00")] })), /attempt 1/);
  assert.match(refusal(task({ attempts: [attempt("2026-12-08T08:00:00Z", "soon")] })), /attempt 1/);
  assert.match(refusal(task({ attempts: [attempt("2026-12-08T08:00:00Z", "2026-12-08T07:00:00Z")] })), /attempt 1/);
  // Only the last attempt can still run: an earlier one without an end would be left out of the sum unseen.
  assert.match(refusal(task({ attempts: [attempt("2026-12-08T08:00:00Z"), attempt("2026-12-08T09:00:00Z", "2026-12-08T10:00:00Z")] })), /attempt 1/);
  assert.match(refusal(task({ state: "done", attempts: [attempt("2026-12-08T08:00:00Z")] })), /done/);
  assert.match(refusal(task({ state: "done", attempts: [] })), /done/);
});

test("the text prints every value of the report", () => {
  const retried = parsed({
    id: "pay",
    attempts: [attempt("2026-12-08T09:00:00Z", "2026-12-08T10:00:00Z", { checkMs: 6 * MINUTE }), attempt("2026-12-08T10:00:00Z", "2026-12-08T10:05:00Z", { checkMs: 6 * MINUTE })],
  });
  const blocked = parsed({ id: "mail", state: "blocked", attempts: [attempt("2026-12-08T11:00:00Z", "2026-12-08T11:07:00Z")] });
  const lines = timesText(report([delivered("cart", "2026-12-08T08:00:00Z", 25), retried, blocked, delivered("ship", "2026-12-08T12:00:00Z", 60)], "2026-12-08", ["tasks/x.json not read: a link"]));
  assert.match(lines[0], /shop.*since 2026-12-08.*UTC/);
  assert.match(lines.join("\n"), /waits between .*attempts.* not counted/);
  const lineOf = (id: string) => lines.find((line) => line.endsWith(` ${id}`)) ?? assert.fail(`no line for ${id}:\n${lines.join("\n")}`);
  assert.match(lineOf("cart"), /2026-12-08 08:00 +0 h 25 +1 +not recorded +done +cart$/);
  assert.match(lineOf("pay"), /2026-12-08 09:00 +1 h 05 +2 +0 h 12 +done +pay$/);
  assert.match(lineOf("mail"), /2026-12-08 11:00 +0 h 07 +1 +not recorded +blocked +mail$/);
  const text = lines.join("\n");
  assert.match(text, /Delivered: 3 items, median 1 h 00, mean 0 h 50/);
  assert.match(text, /Not delivered: 1 item/);
  assert.match(text, /2026-12-08: 3/);
  assert.match(text, /tasks\/x\.json not read: a link/);
});

test("the text shows the first 20 notes and counts the rest", () => {
  const text = timesText(report([], null, Array.from({ length: 25 }, (_, index) => `note ${index + 1}.`))).join("\n");
  assert.match(text, /note 20\./);
  assert.doesNotMatch(text, /note 21\./);
  assert.match(text, /\+5 more: see --json/);
});

test("the text says when there is nothing to time", () => {
  assert.match(timesText(report([])).join("\n"), /no item/i);
});
