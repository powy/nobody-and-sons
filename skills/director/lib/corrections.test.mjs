// FLW-S4 (FLW-R8, R9, R10, R12, FLW-D19, FLW-Q6): a correction's file name, which one goes next and on which task,
// its records and its prompt.
import { test } from "node:test";
import assert from "node:assert/strict";
import { correctionEnded, correctionMoved, correctionPrompt, correctionsDue, interruptingCorrection, nextCorrection, parseCorrectionName } from "./corrections.mjs";

const A = "a".repeat(40);
const B = "b".repeat(40);
const task = (id, extra = {}) => ({ id, branch: `feat/${id}`, state: "done", tip: A, base: "main", attempts: [{ startedAt: "2026-12-15T08:00:00.000Z", session: "s.jsonl", result: "done" }], ...extra });
const next = (names, tasks, merged = []) => nextCorrection({ names, tasks, merged: new Set(merged) });

test("FLW-D19: a correction's name is <YYYYMMDDTHHMMSSZ>-<task id>.md; anything else isn't one", () => {
  assert.deepEqual(parseCorrectionName("20261215T100000Z-login.md"), { file: "20261215T100000Z-login.md", id: "login", receivedAt: "2026-12-15T10:00:00.000Z" });
  assert.equal(parseCorrectionName("20261215T100000Z-sign-in-2.md").id, "sign-in-2");
  for (const name of ["notes.md", "20261215T100000Z-Login.md", "20261215T100000Z-a--b.md", "20261315T100000Z-a.md", "20261215T100000Z-a.txt", "20261215T100000-a.md", `20261215T100000Z-${"a".repeat(64)}.md`, "done"]) {
    assert.equal(parseCorrectionName(name), null, name);
  }
});

test("FLW-R8: none pending: nothing; the oldest by its stamp goes first, then by name", () => {
  const tasks = { a: task("a"), b: task("b") };
  assert.equal(next([], tasks), null);
  assert.deepEqual(next(["20261215T110000Z-a.md", "20261215T100000Z-b.md"], tasks), { file: "20261215T100000Z-b.md", task: "b" });
  assert.equal(next(["20261215T100000Z-b.md", "20261215T100000Z-a.md"], tasks).file, "20261215T100000Z-a.md");
});

test("FLW-R8: among corrections of one stack, the lowest branch first, whatever their stamps", () => {
  const tasks = { a: task("a"), b: task("b", { base: "feat/a" }), c: task("c", { base: "feat/b" }), d: task("d") };
  assert.equal(next(["20261215T090000Z-c.md", "20261215T110000Z-a.md"], tasks).file, "20261215T110000Z-a.md", "a is under c");
  assert.equal(next(["20261215T090000Z-c.md", "20261215T100000Z-b.md", "20261215T110000Z-a.md"], tasks).task, "a");
  assert.equal(next(["20261215T090000Z-d.md", "20261215T110000Z-a.md"], tasks).task, "d", "another stack: the stamp decides");
});

test("FLW-D19: a name that isn't a correction's, or a task the loop never started, is refused, saying why", () => {
  assert.match(next(["notes.md"], {}).refuse, /name/);
  assert.equal(next(["notes.md"], {}).file, "notes.md");
  assert.match(next(["20261215T100000Z-ghost.md"], { a: task("a") }).refuse, /ghost/);
  assert.equal(next(["notes.md", "20261215T100000Z-a.md"], { a: task("a") }).refuse !== undefined, true, "refusals first: they take no session");
});

test("FLW-R10: a done, blocked or waiting task runs its correction; a running one's waits while the others go", () => {
  for (const state of ["done", "blocked", "waiting"]) assert.deepEqual(next(["20261215T100000Z-a.md"], { a: task("a", { state }) }), { file: "20261215T100000Z-a.md", task: "a" }, state);
  const tasks = { a: task("a", { state: "running" }), b: task("b") };
  assert.equal(next(["20261215T090000Z-a.md", "20261215T100000Z-b.md"], tasks).task, "b");
  assert.equal(next(["20261215T090000Z-a.md"], { a: tasks.a }), null);
});

test("FLW-Q6: a merged task's correction runs on a new task, fix/<id>-<n>, from main; its later attempts on that same task", () => {
  const tasks = { a: task("a", { merged: "2026-12-15T09:00:00.000Z" }) };
  assert.deepEqual(next(["20261215T100000Z-a.md"], tasks, ["a"]), { file: "20261215T100000Z-a.md", task: "a-fix-1", newTask: { id: "a-fix-1", branch: "fix/a-1", base: "main", correctionOf: "a" } });
  assert.equal(next(["20261215T100000Z-a.md"], { ...tasks, "a-fix-1": task("a-fix-1") }, ["a"]).newTask.id, "a-fix-2", "the first n not taken");
  const moved = { a: correctionMoved(tasks.a, { file: "20261215T100000Z-a.md", receivedAt: "2026-12-15T10:00:00.000Z", task: "a-fix-1" }), "a-fix-1": task("a-fix-1", { state: "waiting", branch: "fix/a-1" }) };
  assert.deepEqual(next(["20261215T100000Z-a.md"], moved, ["a"]), { file: "20261215T100000Z-a.md", task: "a-fix-1" });
  const long = "a".repeat(58);
  assert.match(next([`20261215T100000Z-${long}.md`], { [long]: task(long) }, [long]).refuse, /63/);
});

test("FLW-R12: the records: the merged task names the new one; an ended correction keeps its file, times, result, summary and tip", () => {
  const moved = correctionMoved(task("a"), { file: "f.md", receivedAt: "2026-12-15T10:00:00.000Z", task: "a-fix-1" });
  assert.deepEqual(moved.corrections, [{ file: "f.md", receivedAt: "2026-12-15T10:00:00.000Z", task: "a-fix-1" }]);
  const ended = correctionEnded(task("a", { corrections: [{ file: "old.md" }] }), { file: "f.md", receivedAt: "2026-12-15T10:00:00.000Z", startedAt: "2026-12-15T10:05:00.000Z", now: new Date("2026-12-15T10:30:00Z"), result: "done", summary: "renamed the button", tip: B });
  assert.equal(ended.corrections.length, 2, "added, never replaced");
  assert.deepEqual(ended.corrections[1], { file: "f.md", receivedAt: "2026-12-15T10:00:00.000Z", startedAt: "2026-12-15T10:05:00.000Z", endedAt: "2026-12-15T10:30:00.000Z", result: "done", summary: "renamed the button", tip: B });
  const blocked = correctionEnded(task("a"), { file: "f.md", receivedAt: "x", startedAt: "y", now: new Date("2026-12-15T10:30:00Z"), result: "blocked", summary: "needs a choice" });
  assert.equal("tip" in blocked.corrections[0], false);
});

test("FLW-R9, R10: the prompt gives the rules, the remark's path not its text, the branch; a blocked task's question; a new task's merged one", () => {
  const base = { project: "shop", task: task("a"), file: "20261215T100000Z-a.md", filePath: "/h/director/shop/corrections/20261215T100000Z-a.md", outcomePath: "/h/director/shop/tasks/a.outcome.json", rules: "~/.claude/skills/director/CORRECTION.md" };
  const plain = correctionPrompt(base);
  for (const part of [/shop/, /feat\/a/, /CORRECTION\.md/, /\/h\/director\/shop\/corrections\/20261215T100000Z-a\.md/, /\/h\/director\/shop\/tasks\/a\.outcome\.json/, /"done"/, /"blocked"/, /nothing more|nothing else/]) assert.match(plain, part);
  const asked = correctionPrompt({ ...base, task: task("a", { state: "blocked", question: "Which API?" }) });
  assert.match(asked, /Which API\?/);
  assert.match(asked, /answer/);
  const fresh = correctionPrompt({ ...base, task: task("a-fix-1", { branch: "fix/a-1", correctionOf: "a" }) });
  assert.match(fresh, /fix\/a-1/);
  assert.match(fresh, /merged/);
  assert.match(fresh, /\ba\b.*review document|review document/);
  const conflict = correctionPrompt({ ...base, conflict: { base: "main", files: ["x.txt"] } });
  assert.match(conflict, /merge origin\/main.*x\.txt|x\.txt[^]*merge origin\/main/);
  assert.match(correctionPrompt({ ...base, place: "Stack: 2 of 2 on feat/z, base feat/z" }), /Stack: 2 of 2/);
});

// From S4's review.
test("FLW-R10 (review): a blocked task's question reaches the correction's retries, kept on its first attempt; an old question of a task no longer blocked never does", () => {
  const base = { project: "shop", file: "f.md", filePath: "/c/f.md", outcomePath: "/t/a.outcome.json", rules: "CORRECTION.md" };
  const retried = task("a", { state: "waiting", question: "Which API?", attempts: [{ startedAt: "t", correction: "f.md", resumes: "Which API?", result: "failed", reason: "x" }] });
  assert.match(correctionPrompt({ ...base, task: retried }), /Which API\?/);
  assert.doesNotMatch(correctionPrompt({ ...base, task: task("a", { question: "Old one?" }) }), /Old one\?/);
});

test("FLW-Q6 (review): a new task's id and branch are never a roadmap item's or another task's; a loop stopped before the merged task's record finds the new task by its attempts", () => {
  const merged = { a: task("a", { merged: "2026-12-15T09:00:00.000Z" }) };
  const items = [{ id: "a-fix-1", branch: "feat/a-fix-1" }, { id: "z", branch: "fix/a-2" }];
  assert.equal(nextCorrection({ names: ["20261215T100000Z-a.md"], tasks: merged, merged: new Set(["a"]), items }).newTask.id, "a-fix-3");
  const orphan = { ...merged, "a-fix-1": task("a-fix-1", { state: "waiting", correctionOf: "a", attempts: [{ startedAt: "t", correction: "20261215T100000Z-a.md", result: "failed" }] }) };
  assert.deepEqual(nextCorrection({ names: ["20261215T100000Z-a.md"], tasks: orphan, merged: new Set(["a"]) }), { file: "20261215T100000Z-a.md", task: "a-fix-1" });
});

test("FLW-D19 (review): a name already in done/ is refused, never run twice", () => {
  assert.match(nextCorrection({ names: ["20261215T100000Z-a.md"], tasks: { a: task("a") }, merged: new Set(), ended: new Set(["20261215T100000Z-a.md"]) }).refuse, /already ended/);
});

test("FLW-R9 (review): the prompt names the branch checked out (the roadmap's), not the stored one", () => {
  const prompt = correctionPrompt({ project: "shop", task: task("a"), branch: "feat/a-renamed", file: "f.md", filePath: "/c/f.md", outcomePath: "/t/o.json", rules: "CORRECTION.md" });
  assert.match(prompt, /feat\/a-renamed/);
  assert.doesNotMatch(prompt, /feat\/a\b(?!-)/);
});

test("CHK-R5, R8: a correction's retry names the full command and the last failed check of this correction", () => {
  const failed = { correction: "f.md", result: "failed", reason: "r", check: { command: "npm run full", log: "/l", tail: "expected 1, got 2" } };
  const text = correctionPrompt({ project: "shop", task: task("a", { attempts: [failed] }), file: "f.md", filePath: "/c/f.md", outcomePath: "/t/o.json", rules: "CORRECTION.md", fullCheckCommand: "npm run full" });
  assert.match(text, /The last full check failed: `npm run full`/);
  assert.match(text, /expected 1, got 2/);
  assert.match(text, /run the project's full checks/);
});

test("CHK-R9: a correction's retry is asked for the reviews again; its first attempt is not, whatever the task's own attempts", () => {
  const refused = { result: "failed", reason: "the session's log shows no run of the arbiter agent: launch it for real" };
  const promptOf = (attempts) => correctionPrompt({ project: "shop", task: task("a", { attempts }), file: "f.md", filePath: "/c/f.md", outcomePath: "/t/o.json", rules: "CORRECTION.md" });
  assert.doesNotMatch(promptOf([refused]), /on the code as it ends|refused/);
  assert.equal(promptOf([refused]), promptOf([]));
  // The attempt that ran another correction is no attempt of this one either.
  assert.doesNotMatch(promptOf([{ ...refused, correction: "other.md" }]), /on the code as it ends|refused/);
  const retry = promptOf([refused, { correction: "f.md", ...refused }]);
  assert.match(retry, /on the code as it ends/);
  assert.match(retry, /The last attempt was refused.*arbiter/);
});

test("CHK-D6: a correction's prompt names the helper when the loop reuses passes", () => {
  const promptOf = (reuseFullCheck) => correctionPrompt({ project: "shop", task: task("a"), file: "f.md", filePath: "/c/f.md", outcomePath: "/t/o.json", rules: "CORRECTION.md", fullCheckCommand: "npm run full", reuseFullCheck });
  assert.match(promptOf(true), /`nbs-director full-check`/);
  assert.doesNotMatch(promptOf(false), /nbs-director full-check/);
});

// ROL-S24 (ROL-R16): what interrupts a running task.
const interrupting = (names, tasks, { merged = [], ended = [] } = {}) => interruptingCorrection({ names, tasks, merged: new Set(merged), ended: new Set(ended) });
const NEVER_PUSHED = { tip: undefined };

test("ROL-R16: a correction of a delivered branch interrupts, the oldest named; so does one of a merged task, or of a delivered branch whose last correction is blocked", () => {
  const tasks = { a: task("a"), b: task("b", { state: "running", ...NEVER_PUSHED }), c: task("c") };
  assert.equal(interrupting([], tasks), null);
  assert.equal(interrupting(["20261227T090000Z-c.md", "20261227T080000Z-a.md"], tasks), "20261227T080000Z-a.md");
  assert.equal(interrupting(["20261227T080000Z-a.md"], tasks, { merged: ["a"] }), "20261227T080000Z-a.md");
  assert.equal(interrupting(["20261227T080000Z-a.md"], { ...tasks, a: task("a", { state: "blocked" }) }), "20261227T080000Z-a.md");
  // ROL-Q14: a file for a merged task's correction that is blocked, never pushed, is no answer to a build.
  const fix = task("a-fix-1", { correctionOf: "a", state: "blocked", ...NEVER_PUSHED });
  assert.equal(interrupting(["20261227T080000Z-a-fix-1.md"], { ...tasks, "a-fix-1": fix }, { merged: ["a"] }), "20261227T080000Z-a-fix-1.md");
});

test("ROL-R16: a correction of a delivered branch goes before an older answer to a task never delivered, whose session would hold it", () => {
  const tasks = { a: task("a"), blocked: task("blocked", { state: "blocked", ...NEVER_PUSHED }) };
  assert.equal(next(["20261227T080000Z-blocked.md", "20261227T090000Z-a.md"], tasks).task, "a");
  assert.equal(next(["20261227T080000Z-blocked.md"], tasks).task, "blocked");
});

test("ROL-R16: an answer to a task never delivered, a file for the running task, or one that would be refused interrupts nothing, nor hides one that does", () => {
  const tasks = { a: task("a"), b: task("b", { state: "running" }), blocked: task("blocked", { state: "blocked", ...NEVER_PUSHED }), retried: task("retried", { state: "waiting", ...NEVER_PUSHED }) };
  const none = ["20261227T080000Z-blocked.md", "20261227T080000Z-retried.md", "20261227T080000Z-b.md", "20261227T080000Z-ghost.md", "notes.md"];
  assert.equal(interrupting(none, tasks), null);
  assert.equal(interrupting(["20261227T080000Z-a.md"], tasks, { ended: ["20261227T080000Z-a.md"] }), null);
  assert.equal(interrupting([...none, "20261227T100000Z-a.md"], tasks), "20261227T100000Z-a.md");
});

test("ROL-R16: a file for an interrupted task waits for its session's end, as for a running one; without its roadmap item it doesn't", () => {
  const interrupted = task("b", { state: "waiting", ...NEVER_PUSHED, attempts: [{ startedAt: "t", session: "s.jsonl", result: "interrupted", sessionId: "x" }] });
  const pending = { names: ["20261227T080000Z-b.md"], tasks: { b: interrupted }, merged: new Set() };
  assert.equal(nextCorrection({ ...pending, items: [{ id: "b", branch: "feat/b" }] }), null);
  assert.deepEqual(nextCorrection({ ...pending, items: [] }), { file: "20261227T080000Z-b.md", task: "b" });
});

// ROL-S29 (ROL-R13, R16): which work due is a correction: what repairs a delivered, unmerged branch and needs a session.
const TIPS = { main: "m2", "feat/a": "a1", "feat/b": "b1", "feat/c": "c1" };
/** a and c on main, b on a (started first), all delivered at their mailbox tips, none holding its base's, each changed by `changes`; `conflicting`: "<base tip> <branch tip>" each. */
const due = ({ changes = {}, tips = {}, conflicting = [], impactReady = () => true, merged = [], names = [], contains = () => false, correctionsInterrupt = true } = {}) => {
  const tasks = Object.fromEntries([["b", "feat/a"], ["a", "main"], ["c", "main"]].map(([id, base], index) => [id, task(id, { base, tip: `${id}1`, attempts: [{ startedAt: `2026-12-15T0${index}:00:00.000Z`, session: "s.jsonl", result: "done" }], ...changes[id] })]));
  const view = { names, tasks, merged: new Set(merged), tips: new Map(Object.entries({ ...TIPS, ...tips })), contains, conflicts: (baseTip, branchTip) => conflicting.includes(`${baseTip} ${branchTip}`), impactReady };
  return correctionsDue(view, { correctionsInterrupt });
};
const upkeepOf = (base, baseTip, tip, failure) => ({ state: "due", base, baseTip, tip, failure, at: "2026-12-27T08:00:00.000Z" });
const IMPACT = { state: "due", corrections: [{ task: "a", file: "f.md", from: "a0", to: "a1" }], at: "2026-12-27T08:00:00.000Z" };

test("ROL-R16: every kind of correction is due: the user's file, a base that conflicts, an upkeep due for a conflict or a failed check, an impact ready", () => {
  assert.deepEqual(due({ names: ["20261227T080000Z-a.md"] }), [{ file: "20261227T080000Z-a.md" }]);
  assert.deepEqual(due({ conflicting: ["m2 a1"] }), [{ id: "a", branch: "feat/a", why: "main conflicts with it" }]);
  assert.deepEqual(due({ conflicting: ["a1 b1"] }), [{ id: "b", branch: "feat/b", why: "feat/a conflicts with it" }]);
  assert.deepEqual(due({ changes: { a: { upkeep: upkeepOf("main", "m2", "a1", { kind: "conflict", files: ["x"] }) } } }), [{ id: "a", branch: "feat/a", why: "main conflicts with it" }]);
  assert.deepEqual(due({ changes: { a: { upkeep: upkeepOf("main", "m2", "a1", { kind: "check", reason: "exit 1" }) } } }), [{ id: "a", branch: "feat/a", why: "its check fails with main merged in" }]);
  assert.deepEqual(due({ changes: { b: { impact: IMPACT } } }), [{ id: "b", branch: "feat/b", why: "its impact session is ready" }]);
});

test("ROL-R16: the user's correction first, then the repairs, bases first", () => {
  const all = due({ names: ["20261227T080000Z-c.md"], conflicting: ["m2 c1", "a1 b1", "m2 a1"] });
  assert.deepEqual(all.map(({ file, id }) => file ?? id), ["20261227T080000Z-c.md", "a", "b", "c"]);
});

test("ROL-R13: what repairs nothing is no correction: a base that merges cleanly, an impact not ready or whose branch isn't at its recorded tip", () => {
  assert.deepEqual(due(), []);
  assert.deepEqual(due({ contains: () => true, conflicting: ["m2 a1"] }), [], "its base's tip is in it");
  assert.deepEqual(due({ changes: { b: { impact: IMPACT } }, impactReady: () => false }), []);
  assert.deepEqual(due({ changes: { b: { impact: IMPACT, tip: "b0" } } }), []);
});

test("ROL-R16: a pair of tips an upkeep failed on, or asked about, is never due again; one that moved since is", () => {
  const marked = { a: { notFollowing: { base: "main", baseTip: "m2", tip: "a1", reason: "x" } } };
  assert.deepEqual(due({ changes: marked, conflicting: ["m2 a1"] }), []);
  assert.deepEqual(due({ changes: marked, tips: { main: "m3" }, conflicting: ["m3 a1"] }).map(({ id }) => id), ["a"]);
  // An upkeep due for an older pair says nothing of the present one.
  const stale = { a: { upkeep: upkeepOf("main", "m1", "a1", { kind: "check", reason: "exit 1" }) } };
  assert.deepEqual(due({ changes: stale }), []);
  assert.deepEqual(due({ changes: stale, conflicting: ["m2 a1"] }).map(({ why }) => why), ["main conflicts with it"]);
});

test("ROL-R16: only a delivered, unmerged branch that the mailbox shows is repaired; above a merged one, main is its base", () => {
  assert.deepEqual(due({ conflicting: ["m2 b1"], merged: ["a"] }), [{ id: "b", branch: "feat/b", why: "main conflicts with it" }]);
  assert.deepEqual(due({ conflicting: ["m2 a1"], merged: ["a"] }), []);
  assert.deepEqual(due({ changes: { a: { state: "blocked" } }, conflicting: ["m2 a1"] }), []);
  assert.deepEqual(due({ tips: { "feat/a": undefined }, conflicting: ["m2 undefined"] }), []);
});

test("ROL-R16: correctionsInterrupt off: no repair is looked for; the user's correction is still named, for its wait to be said", () => {
  assert.deepEqual(due({ names: ["20261227T080000Z-c.md"], conflicting: ["m2 a1"], correctionsInterrupt: false }), [{ file: "20261227T080000Z-c.md" }]);
});
