// ROL-S9 (ROL-R4): a delivered branch's record read over its task file, field by field.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseDeliveredRecord, taskView, viewSource } from "./delivered-record.ts";
import { parseTaskTimes } from "./report-times.ts";
import { parseTaskState } from "./review-plan.ts";

const [A, B, C] = ["a", "b", "c"].map((digit) => digit.repeat(40));
const attempts = [{ startedAt: "2026-12-09T08:00:00.000Z", endedAt: "2026-12-09T09:00:00.000Z", result: "done" }];
// Every field the record owns (the ROL spec's Contracts), besides the id and the branch it names.
const inTask = {
  tip: A,
  base: "main",
  stack: { position: 1 },
  deliveredAt: "task",
  workTip: A,
  followedAt: "task",
  notFollowing: { base: "main", reason: "task" },
  upkeep: { state: "due" },
  upkeeps: ["task"],
  impact: { state: "due" },
  impacts: ["task"],
  corrections: [{ file: "task.md" }],
  merged: "task",
  pushedAt: "task",
  reviewTime: "task",
  recordError: "task",
};
const inRecord = {
  tip: B,
  base: "feat/base",
  stack: { position: 2 },
  deliveredAt: "record",
  workTip: C,
  followedAt: "record",
  notFollowing: { base: "feat/base", reason: "record" },
  upkeep: { state: "running" },
  upkeeps: ["record"],
  impact: { state: "running" },
  impacts: ["record"],
  corrections: [{ file: "record.md" }],
  merged: "record",
  pushedAt: "record",
  reviewTime: "record",
  recordError: "record",
};
const task = { id: "login", branch: "feat/login", state: "done", attempts, ...inTask };
const record = { id: "login", branch: "feat/login", ...inRecord };
const without = (value: object, field: string) => Object.fromEntries(Object.entries(value).filter(([name]) => name !== field));

test("ROL-R4: each field the record owns comes from the record, the others from the task file", () => {
  assert.deepEqual(taskView(task, record), { ...task, ...inRecord });
  assert.deepEqual(taskView({ ...task, generalReview: "not attempted" }, { ...record, state: "running", attempts: [], generalReview: "x", other: 1 }), { ...task, ...inRecord, generalReview: "not attempted" });
});

test("ROL-R4: a field the record no longer has is gone, whatever the task file, final at delivery, still says", () => {
  for (const field of Object.keys(inRecord)) assert.deepEqual(taskView(task, without(record, field)), without({ ...task, ...inRecord }, field), field);
});

test("ROL-R4: neither the task nor the record given is changed", () => {
  const before = structuredClone([task, record]);
  taskView(task, record);
  assert.deepEqual([task, record], before);
});

test("ROL-R4, ROL-R5: a done task whose last correction is blocked reads as blocked, with that correction's question", () => {
  const blocked = { file: "one.md", result: "blocked", question: "Which label?" };
  const view = (corrections: unknown, fields = {}) => {
    const { state, question } = taskView({ ...task, question: "an old one", ...fields }, { ...record, corrections });
    return [state, question];
  };
  assert.deepEqual(view([blocked]), ["blocked", "Which label?"]);
  assert.deepEqual(view([blocked, { file: "two.md", result: "done" }]), ["done", "an old one"], "answered since");
  assert.deepEqual(view([{ ...blocked, result: "done" }]), ["done", "an old one"]);
  assert.deepEqual(view([{ file: "one.md", result: "blocked", summary: "as the loop writes it in a task file" }]), ["done", "an old one"]);
  for (const question of ["", "  ", 7]) assert.deepEqual(view([{ ...blocked, question }]), ["done", "an old one"]);
  for (const corrections of [undefined, [], [null], "x"]) assert.deepEqual(view(corrections), ["done", "an old one"]);
  // While a correction is still an attempt of the task (until ROL-S12), the task file says how it stands.
  assert.deepEqual(view([blocked], { state: "running" }), ["running", "an old one"]);
  assert.deepEqual(view([blocked], { state: "blocked" }), ["blocked", "an old one"]);
});

test("ROL-R4, REV-R8: a record is read only when it is one of this task, with its branch and a full tip", () => {
  const parse = (value: unknown) => parseDeliveredRecord(typeof value === "string" ? value : JSON.stringify(value), "login");
  assert.deepEqual(parse(record), { record });
  assert.match(parse("{").error ?? "", /not JSON/);
  for (const value of [[], null, 3]) assert.match(parse(value).error ?? "", /not an object/);
  assert.match(parse({ ...record, id: "other" }).error ?? "", /its id is not its file's name/);
  for (const branch of [undefined, "", 7]) assert.match(parse({ ...record, branch }).error ?? "", /no branch/);
  for (const tip of [undefined, null, "abc", 7]) assert.match(parse({ ...record, tip }).error ?? "", /tip/);
});

test("ROL-R4: without a record a task file's text is given back as it is; with one, every parser reads the view", () => {
  for (const source of [JSON.stringify(task, null, 2), "{", "[]", ""]) assert.equal(viewSource(source, null), source);
  for (const source of ["{", "[]"]) assert.equal(viewSource(source, record), source, "the parser says what is wrong with it");
  const view = viewSource(JSON.stringify(task), record);
  assert.deepEqual(JSON.parse(view), taskView(task, record));
  assert.deepEqual(parseTaskTimes(view), parseTaskTimes(JSON.stringify(task)), "its times are the task file's");
});

test("ROL-R4, REV-R4: the push time is the record's; the end of the last attempt without one", () => {
  const pushedAt = (fields: object) => {
    const read = parseTaskState(viewSource(JSON.stringify(task), { ...record, ...fields }));
    return read.error === undefined ? read.pushedAt : read.error;
  };
  assert.equal(pushedAt({ pushedAt: "2026-12-11T10:00:00.000Z" }), "2026-12-11T10:00:00.000Z");
  for (const missing of [undefined, "", 7]) assert.equal(pushedAt({ pushedAt: missing }), "2026-12-09T09:00:00.000Z");
});
