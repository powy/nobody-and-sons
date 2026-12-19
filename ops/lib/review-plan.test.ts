import { test } from "node:test";
import assert from "node:assert/strict";
import { FILE_MAX, LIST_MAX, capped, copyAge, newSuggestions, parseTaskState, reviewFacts, reviewOrder, settleList, suggestionLines, untrusted, waitingTasks } from "./review-plan.ts";
import type { TaskState } from "./review-plan.ts";

const A = "a".repeat(40);

test("REV-R2, R4: a task state file read: id, branch, state, question, the pushed tip and base, and when it was pushed (its last attempt's end)", () => {
  const text = JSON.stringify({
    id: "login",
    branch: "feat/login",
    state: "done",
    tip: A,
    base: "main",
    attempts: [
      { startedAt: "2026-12-09T08:00:00Z", endedAt: "2026-12-09T09:00:00Z", result: "failed" },
      { startedAt: "2026-12-09T09:10:00Z", endedAt: "2026-12-09T10:00:00Z", result: "done" },
    ],
  });
  assert.deepEqual(parseTaskState(text), { id: "login", branch: "feat/login", state: "done", question: "", tip: A, base: "main", pushedAt: "2026-12-09T10:00:00Z", reviewTime: null });
  assert.deepEqual(parseTaskState(JSON.stringify({ id: "b", branch: "feat/b", state: "blocked", question: "Which key?", attempts: [] })), {
    id: "b",
    branch: "feat/b",
    state: "blocked",
    question: "Which key?",
    tip: null,
    base: null,
    pushedAt: null,
    reviewTime: null,
  });
  // DIR-D23: the review time the session's answer gave, recorded by the loop.
  assert.equal((parseTaskState(JSON.stringify({ id: "c", branch: "feat/c", state: "done", reviewTime: "about 20 minutes" })) as TaskState).reviewTime, "about 20 minutes");
  assert.equal((parseTaskState(JSON.stringify({ id: "c", branch: "feat/c", state: "done", reviewTime: 7 })) as TaskState).reviewTime, null);
  // DIR-D23 (review): one line, as the loop keeps it, even from a state file written by hand.
  assert.equal((parseTaskState(JSON.stringify({ id: "c", branch: "feat/c", state: "done", reviewTime: "5 min\nmore" })) as TaskState).reviewTime, "5 min");
  assert.match(parseTaskState("{").error ?? "", /not JSON/);
  assert.match(parseTaskState("[]").error ?? "", /not an object/);
  assert.match(parseTaskState(JSON.stringify({ id: "x", branch: "feat/x", state: "done", tip: "nope" })).error ?? "", /tip/);
  // REV-R8: the id names a file of the copy (reviews/<id>.md): a roadmap id only (DIR spec: lowercase letters, digits, dashes).
  for (const id of ["../../x", "A", "-x", "a/b", "a".repeat(64), ""]) assert.ok(parseTaskState(JSON.stringify({ id, branch: "feat/x", state: "done" })).error, id);
});

test("REV-R4, R7: waiting for review: done tasks with a pushed tip, less those known merged (their tip in the staging repo's main); a branch the staging repo hasn't seen still waits", () => {
  const task = (id: string, state = "done", tip: string | null = A) => ({ id, branch: `feat/${id}`, state, question: "", tip, base: "main", pushedAt: "t", reviewTime: null });
  const tasks = [task("open"), task("merged"), task("unseen"), task("running", "running"), task("blocked", "blocked", null), task("untipped", "done", null)];
  assert.deepEqual(
    waitingTasks(tasks, { merged: new Set(["feat/merged"]) }).map((entry) => entry.id),
    ["open", "unseen"],
  );
  assert.deepEqual(
    waitingTasks(tasks, { merged: new Set() }).map((entry) => entry.id),
    ["open", "merged", "unseen"],
  );
});

test("REV-R4, R7: a review document read: its Review time line and its decisions to confirm (none is none)", () => {
  const text = [
    "# Login",
    "## What and why",
    "Adds login.",
    "## Decisions to confirm",
    "- Sessions last 8 hours (spec LOGIN-D2). Alternative: 24 hours.",
    "- Passwords hashed with scrypt.",
    "  more about scrypt",
    "## How to check",
    "npm test",
    "## Test results",
    "12 passed",
    "## Review time",
    "",
    "About 20 minutes; the session code most.",
    "Second line.",
  ].join("\n");
  assert.deepEqual(reviewFacts(text), {
    reviewTime: "About 20 minutes; the session code most.",
    decisions: ["Sessions last 8 hours (spec LOGIN-D2). Alternative: 24 hours.", "Passwords hashed with scrypt."],
  });
  assert.deepEqual(reviewFacts("## Decisions to confirm\nnone\n## Review time\nabout 5 minutes\n"), { reviewTime: "about 5 minutes", decisions: [] });
  assert.deepEqual(reviewFacts("## Decisions to confirm\nNone.\n"), { reviewTime: null, decisions: [] });
});

test("REV-R7, DIR-D23: in a kit report, the decisions to confirm are the items of 'Decisions made during the work' marked To confirm", () => {
  const text = [
    "# feat(auth): add the login page",
    "",
    "- **Task ID:** 2026-12-12-1015Z_none_login",
    "",
    "## Context",
    "Adds the login page.",
    "## Decisions made during the work",
    "- To confirm: sessions last 8 hours (spec LOGIN-D2). Alternative: 24 hours.",
    "  more about it",
    "- Passwords hashed with scrypt, as the spec says.",
    "- **To confirm:** the form posts to /api/login.",
    "* to confirm: no rate limit yet.",
    "## How to check",
    "npm test",
  ].join("\n");
  assert.deepEqual(reviewFacts(text), {
    reviewTime: null,
    // From the review (DIR-D23): an item's indented lines are joined to it.
    decisions: ["sessions last 8 hours (spec LOGIN-D2). Alternative: 24 hours. more about it", "the form posts to /api/login.", "no rate limit yet."],
  });
  assert.deepEqual(reviewFacts("## Decisions made during the work\nnone\n"), { reviewTime: null, decisions: [] });
  assert.deepEqual(reviewFacts("## Decisions made during the work\n- Kept the spec's names.\n"), { reviewTime: null, decisions: [] });
});

test("REV-R7, DIR-D23 (review): the bold may close before the colon: **To confirm**: is marked too", () => {
  assert.deepEqual(reviewFacts("## Decisions made during the work\n- **To confirm**: kept 8 hours.\n- To confirmed: not a marker.\n").decisions, ["kept 8 hours."]);
});

test("REV-R7, DIR-D23 (review): a numbered To confirm item counts, its indented lines join it, an empty one is no decision", () => {
  const source = [
    "## Decisions made during the work",
    "1. To confirm: sessions last 8 hours.",
    "   Alternative: 24 hours, rejected.",
    "2) **To confirm:** the form posts to /api/login.",
    "- To confirm:",
    "- To confirm: kept the names",
    "  of the spec.",
    "- Not marked.",
    "  - To confirm: nested, part of the item above.",
    "",
  ].join("\n");
  assert.deepEqual(reviewFacts(source).decisions, [
    "sessions last 8 hours. Alternative: 24 hours, rejected.",
    "the form posts to /api/login.",
    "kept the names of the spec.",
  ]);
});

test("REV-R8 (review): a heading line of 60 000 spaces is read at once (no regex backtracking)", () => {
  const started = performance.now();
  reviewFacts(`## a${" ".repeat(60_000)}x\n## Review time\n5 min\n`);
  assert.ok(performance.now() - started < 200, "reading took too long");
});

test("REV-R4, REV-R7: an old-form document (before DIR-D23) still gives its Review time and Decisions to confirm, beside a kit one's", () => {
  assert.deepEqual(reviewFacts("## Decisions to confirm\n- A.\n## Decisions made during the work\n- To confirm: B.\n## Review time\n5 min\n"), {
    reviewTime: "5 min",
    decisions: ["A.", "B."],
  });
});

test("REV-R4: the review order: a base before the branches stacked on it, then the oldest push first", () => {
  const order = reviewOrder([
    { branch: "feat/c", base: "feat/b", pushedAt: "2026-12-09T08:00:00Z" },
    { branch: "feat/b", base: "main", pushedAt: "2026-12-09T09:00:00Z" },
    { branch: "feat/a", base: "main", pushedAt: "2026-12-09T10:00:00Z" },
    { branch: "feat/d", base: "feat/merged-already", pushedAt: "2026-12-09T07:00:00Z" },
    { branch: "feat/e", base: "feat/c", pushedAt: "2026-12-09T06:00:00Z" },
  ]);
  assert.deepEqual(
    order.map((entry) => entry.branch),
    ["feat/d", "feat/b", "feat/c", "feat/e", "feat/a"],
  );
  // The same push time: by branch name. A loop of bases (never written by the loop): every branch still listed once.
  assert.deepEqual(
    reviewOrder([
      { branch: "feat/y", base: "main", pushedAt: "t" },
      { branch: "feat/x", base: "main", pushedAt: "t" },
    ]).map((entry) => entry.branch),
    ["feat/x", "feat/y"],
  );
  assert.deepEqual(
    reviewOrder([
      { branch: "feat/p", base: "feat/q", pushedAt: "2" },
      { branch: "feat/q", base: "feat/p", pushedAt: "1" },
      { branch: "feat/r", base: "feat/q", pushedAt: "0" },
    ]).map((entry) => entry.branch).sort(),
    ["feat/p", "feat/q", "feat/r"],
  );
});

test("REV-R7: suggestions: the lines of suggestions.md, and only those no earlier report listed", () => {
  const text = "# Suggestions\n\n- Cache the catalogue\n- Dark mode\n\nSign in with a passkey\n";
  assert.deepEqual(suggestionLines(text), ["Cache the catalogue", "Dark mode", "Sign in with a passkey"]);
  assert.deepEqual(newSuggestions(suggestionLines(text), ["Dark mode"]), ["Cache the catalogue", "Sign in with a passkey"]);
  assert.deepEqual(newSuggestions(suggestionLines(text), null), ["Cache the catalogue", "Dark mode", "Sign in with a passkey"]);
});

test("REV-R7: one list of what waits for the user, in order: blocked tasks, decisions to confirm, new suggestions, the limits holding the work; each names where the answer goes", () => {
  const list = settleList({
    blocked: [{ branch: "feat/pay", question: "Which provider? Recommended: the test one." }],
    decisions: [{ branch: "feat/login", decision: "Sessions last 8 hours." }],
    suggestions: ["Dark mode"],
    status: { state: "waiting-for-quota", gate: { go: false, holds: [{ limit: "week", usedPercent: 81, limitPercent: 80, freesAt: "2026-12-10T00:00:00Z" }] } },
  });
  assert.deepEqual(
    list.map((entry) => entry.kind),
    ["blocked", "decision", "suggestion", "limit"],
  );
  assert.match(list[0].text, /feat\/pay.*Which provider/);
  assert.equal(list[0].answerIn, "roadmap.md");
  assert.equal(list[1].answerIn, "goals.md");
  assert.equal(list[2].answerIn, "roadmap.md");
  assert.match(list[3].text, /week.*81.*80/);
  assert.equal(list[3].answerIn, "settings.json");
  assert.deepEqual(settleList({ blocked: [], decisions: [], suggestions: [], status: { state: "ready", gate: { go: true, holds: [] } } }), []);
  assert.deepEqual(settleList({ blocked: [], decisions: [], suggestions: [], status: null }), []);
  // REV-R8: the VM's text made harmless; a suggestion keeps its line, to be remembered as listed.
  const hostile = settleList({ blocked: [{ branch: "feat/pay", question: "<script>x</script> [go](http://evil.example)\nnext" }], decisions: [], suggestions: ["<b>Dark</b>"], status: null });
  assert.doesNotMatch(hostile.map((entry) => entry.text).join(" "), /<script>|<b>|\]\(|\n/);
  assert.equal(hostile[1].line, "<b>Dark</b>");
});

test("REV-R8: text from the VM: one line, printable, no link, no HTML", () => {
  const shown = untrusted("see [this](http://evil.example) <img src=x onerror=1>\nnext‮ line");
  assert.doesNotMatch(shown, /\n/);
  assert.doesNotMatch(shown, /‮/);
  assert.doesNotMatch(shown, /\]\(/);
  assert.doesNotMatch(shown, /<img/);
  assert.match(shown, /evil\.example/, "the text is kept, made harmless");
});

test("REV-R8: lists cut at 20 entries, the rest counted; files read up to 64 KiB", () => {
  assert.equal(LIST_MAX, 20);
  assert.equal(FILE_MAX, 64 * 1024);
  const lines = capped(Array.from({ length: 23 }, (_, i) => `item ${i}`), (item) => `- ${item}`, "suggestions.md");
  assert.equal(lines.length, 21);
  assert.equal(lines[19], "- item 19");
  assert.match(lines[20], /\+3 more.*suggestions\.md/, "the full file named by its path");
  assert.deepEqual(capped([], (item) => `- ${item}`, "x"), []);
});

test("REV-R4: the copy's age, said by a run by hand", () => {
  assert.match(copyAge("2026-12-09T10:00:00Z", "2026-12-09T10:47:30Z"), /47 minutes/);
  assert.match(copyAge("2026-12-09T07:00:00Z", "2026-12-09T10:10:00Z"), /3 hours 10 minutes/);
  assert.match(copyAge(null, "2026-12-09T10:10:00Z"), /unknown/);
});

test("REV-R8 (review): a text cut for the report says so and where the whole is; format characters shown, never acted on", () => {
  const long = `${"word ".repeat(100)}What should change?`;
  const shown = untrusted(long, "tasks/pay.json");
  assert.ok(shown.length < long.length);
  assert.match(shown, /…/);
  assert.match(shown, /tasks\/pay\.json/);
  assert.doesNotMatch(untrusted("a\u2066b\ufff9c"), /[\u2066\ufff9]/);
  assert.doesNotMatch(untrusted(`${"x".repeat(299)}😀😀`, "f"), /[\ud800-\udbff](?![\udc00-\udfff])/, "never half a character");
});

test("DSK-R2: a disk hold in the status file is listed as low disk space holding the work", () => {
  const list = settleList({ blocked: [], decisions: [], suggestions: [], status: { state: "waiting-for-disk", gate: { go: false, holds: [{ limit: "disk", freeBytes: 1, floorBytes: 5, reason: "/home/agent has 0.0 GiB free" }] } } });
  assert.equal(list.length, 1);
  assert.match(list[0].text, /low disk space holds the work: \/home\/agent has 0\.0 GiB free/);
  assert.match(list[0].answerIn, /the VM/);
});

test("CHK-R3: a checks hold in the status file is listed as the full checks holding the work, its answer in settings.json", () => {
  const list = settleList({ blocked: [], decisions: [], suggestions: [], status: { state: "waiting-for-checks", gate: { go: false, holds: [{ limit: "checks", reason: "fullCheckCommand is not set in settings.json" }] } } });
  assert.equal(list.length, 1);
  assert.match(list[0].text, /full checks hold the work: fullCheckCommand is not set/);
  assert.equal(list[0].answerIn, "settings.json");
});
