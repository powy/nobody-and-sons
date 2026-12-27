import { test } from "node:test";
import assert from "node:assert/strict";
import { pendingCorrections, vmWorkLines, vmWorkOf } from "./pr-vm-work-plan.ts";
import type { CorrectionFiles } from "./pr-vm-work-plan.ts";
import { parseTaskState } from "./review-plan.ts";
import type { TaskState } from "./review-plan.ts";

// SND-R9: the work a VM still has on a branch, from its task files and the names of its corrections.

const task = (id: string, fields: Record<string, unknown> = {}): TaskState => {
  const parsed = parseTaskState(JSON.stringify({ id, branch: `feat/${id}`, state: "done", attempts: [], ...fields }));
  assert.equal(parsed.error, undefined);
  return parsed as TaskState;
};
const correction = (id: string, second = "03"): string => `20261224T1002${second}Z-${id}.md`;
const files = (given: Partial<CorrectionFiles> = {}): CorrectionFiles => ({ received: [], ended: [], ...given });
/** What is said of feat/login, with its task's fields and the corrections' files. */
const said = (fields: Record<string, unknown>, corrections: Partial<CorrectionFiles> = {}): string[] => (vmWorkOf([task("login", fields)], files(corrections)).get("feat/login") ?? []).map(({ text }) => text);

test("SND-R9: each kind of work gives its line, and will move the branch's tip", () => {
  const cases: Array<[Record<string, unknown>, Partial<CorrectionFiles>, string]> = [
    [{}, { received: [correction("login")] }, "its tip will move: a correction is waiting"],
    [{}, { received: [correction("login"), correction("login", "04")] }, "its tip will move: 2 corrections are waiting"],
    [{ state: "running", attempts: [{ startedAt: "2026-12-24T09:00:00Z" }] }, {}, "its tip will move: an attempt is running"],
    [{ upkeep: { state: "due", base: "main" } }, {}, "its tip will move: an upkeep is due"],
    [{ upkeep: { state: "running", base: "main" } }, {}, "its tip will move: an upkeep is running"],
    [{ impact: { state: "due", corrections: [] } }, {}, "its tip will move: an impact is due"],
    [{ impact: { state: "running", corrections: [] } }, {}, "its tip will move: an impact is running"],
  ];
  for (const [fields, corrections, text] of cases) {
    assert.deepEqual(vmWorkOf([task("login", fields)], files(corrections)).get("feat/login"), [{ text, moves: true }], text);
  }
});

test("SND-R9: nothing running or due gives no line: a done task, an upkeep or an impact in another state, or malformed", () => {
  assert.deepEqual(said({}), []);
  for (const state of ["done", "failed", "", 7, null, "due\nrunning"]) assert.deepEqual(said({ upkeep: { state }, impact: { state } }), [], String(state));
  for (const value of ["due", null, ["due"], 3]) assert.deepEqual(said({ upkeep: value, impact: value }), [], String(value));
});

test("SND-R9: several kinds at once: one line each", () => {
  assert.deepEqual(said({ upkeep: { state: "due" }, impact: { state: "due" } }, { received: [correction("login")] }), [
    "its tip will move: a correction is waiting",
    "its tip will move: an upkeep is due",
    "its tip will move: an impact is due",
  ]);
});

test("SND-R9: the correction the running attempt runs is said as running, not as waiting; another one still waits", () => {
  const running = { state: "running", attempts: [{ result: "done" }, { correction: correction("login") }] };
  assert.deepEqual(said(running, { received: [correction("login")] }), ["its tip will move: a correction is running"]);
  assert.deepEqual(said(running, { received: [correction("login"), correction("login", "04")] }), ["its tip will move: a correction is running", "its tip will move: a correction is waiting"]);
  // An attempt that failed leaves the task waiting and its correction pending.
  assert.deepEqual(said({ state: "waiting", attempts: [{ correction: correction("login"), result: "failed" }] }, { received: [correction("login")] }), ["its tip will move: a correction is waiting"]);
});

test("SND-R9, FLW-D19: a correction is pending until its name is among the ended ones, a second stamp after it or not", () => {
  const received = [correction("login"), correction("login", "04"), correction("cart-2")];
  assert.deepEqual([...pendingCorrections(files({ received }))], [["login", received.slice(0, 2)], ["cart-2", received.slice(2)]]);
  assert.deepEqual([...pendingCorrections(files({ received, ended: [correction("login"), `${correction("cart-2")}.20261224T110000Z`] }))], [["login", [correction("login", "04")]]]);
  // Another name that starts the same ends nothing.
  assert.deepEqual([...pendingCorrections(files({ received: [correction("login")], ended: [`${correction("login")}x`, correction("login-2")] })).keys()], ["login"]);
});

test("SND-R9, FLW-D19: with many corrections, only those not ended are pending", () => {
  const received = Array.from({ length: 20_000 }, (_, i) => correction(`task-${i}`));
  const ended = received.slice(1).map((name, i) => (i % 2 ? name : `${name}.20261224T110000Z`));
  assert.deepEqual([...pendingCorrections(files({ received, ended }))], [["task-0", [correction("task-0")]]]);
});

test("SND-D15: a branch gives its first five pieces of work, those that move its tip first, then the count of the others", () => {
  const stuck = Array.from({ length: 8 }, (_, i) => task(`t${i}`, { branch: "feat/login", notFollowing: { base: "main", reason: `r${i}` } }));
  const still = vmWorkOf(stuck, files()).get("feat/login") ?? [];
  assert.deepEqual(still.map(({ text }) => text), [0, 1, 2, 3, 4].map((i) => `it can't follow main: r${i}`).concat("and 3 more"));
  assert.ok(still.every(({ moves }) => !moves));
  // Work that moves the tip is never hidden by the rest, and still counts when it is itself among the others.
  const upkeeps = Array.from({ length: 7 }, (_, i) => task(`u${i}`, { branch: "feat/login", upkeep: { state: "due" } }));
  assert.equal(vmWorkOf([...stuck, ...upkeeps.slice(0, 1)], files()).get("feat/login")?.[0]?.text, "its tip will move: an upkeep is due");
  assert.deepEqual(vmWorkOf([...stuck, ...upkeeps], files()).get("feat/login")?.at(-1), { text: "and 10 more", moves: true, count: 10 });
});

test("SND-D15: past 20 lines, the approval gives each branch one line, and still names them all", () => {
  const tasks = Array.from({ length: 11 }, (_, i) => task(`t${i}`, { upkeep: { state: "due" }, impact: { state: "due" } }));
  const linesFor = (count: number): string[] => vmWorkLines(tasks.slice(0, count).map(({ branch }) => branch), { vmWork: vmWorkOf(tasks, files()), copyAge: 60 });
  assert.equal(linesFor(10).length, 21, "20 lines under the first");
  assert.deepEqual(linesFor(11).slice(1), tasks.map(({ branch }) => `    ${branch}: its tip will move: an upkeep is due (and 1 more)`));
  const crowded = Array.from({ length: 30 }, (_, i) => task(`c${i}`, { branch: `feat/b${i % 2}`, notFollowing: { base: "main", reason: "r" } }));
  const names = ["feat/b0", "feat/b1", ...tasks.map(({ branch }) => branch)];
  assert.equal(vmWorkLines(names, { vmWork: vmWorkOf([...crowded, ...tasks], files()), copyAge: 60 })[1], "    feat/b0: it can't follow main: r (and 14 more)");
});

test("SND-R9, FLW-D19: a file whose name is no correction's is ignored", () => {
  const received = ["done", ".correction.a1B2", "notes.md", "20261224T100203Z-Login.md", "20261224T100203Z-login.txt", "20261224T100203Z-.md", "20261224T100203Z-login.md\n", "20261324T100203Z-login.md", `20261224T100203Z-${"a".repeat(64)}.md`];
  assert.equal(pendingCorrections(files({ received })).size, 0);
});

test("SND-R9: a correction goes to the branch of the task it names; one of no known task to none", () => {
  const work = vmWorkOf([task("login"), task("cart", { branch: "fix/other" })], files({ received: [correction("cart"), correction("gone")] }));
  assert.deepEqual([...work.keys()], ["fix/other"]);
});

test("SND-R9: of two tasks on one branch, neither hides the other's work, in either order", () => {
  const running = task("login", { state: "running", attempts: [{}] });
  const others: Array<[TaskState, string[]]> = [
    [task("again", { branch: "feat/login" }), []],
    [task("again", { branch: "feat/login", merged: "2026-12-24T09:00:00.000Z", upkeep: { state: "due" } }), []],
    [task("again", { branch: "feat/login", upkeep: { state: "due" } }), ["its tip will move: an upkeep is due"]],
  ];
  for (const [other, more] of others) {
    for (const tasks of [[running, other], [other, running]]) {
      const texts = (vmWorkOf(tasks, files()).get("feat/login") ?? []).map(({ text }) => text);
      assert.deepEqual(texts.toSorted(), ["its tip will move: an attempt is running", ...more]);
    }
  }
});

test("SND-R9, FLW-R15: a retired task's branch gets no line, whatever its files hold", () => {
  assert.deepEqual(said({ merged: "2026-12-24T09:00:00.000Z", upkeep: { state: "due" } }, { received: [correction("login")] }), []);
});

test("SND-Q9: a blocked task will move its branch once answered; a branch that can't follow its base is said, and won't", () => {
  const work = (fields: Record<string, unknown>) => vmWorkOf([task("login", fields)], files()).get("feat/login");
  assert.deepEqual(work({ state: "blocked", question: "Which key?" }), [{ text: "its tip will move once its task's question is answered: Which key?", moves: true }]);
  assert.deepEqual(work({ state: "blocked" }), [{ text: "its tip will move once its task's question is answered: no question given", moves: true }]);
  assert.deepEqual(work({ notFollowing: { base: "feat/cart", reason: "conflicts in a.ts" } }), [{ text: "it can't follow feat/cart: conflicts in a.ts", moves: false }]);
  assert.deepEqual(work({ notFollowing: {} }), [{ text: "it can't follow its base: no reason given", moves: false }]);
});

test("SND-Q9, FLW-R10: a blocked task whose answer waits as a correction has both lines", () => {
  assert.deepEqual(said({ state: "blocked", question: "Which key?" }, { received: [correction("login")] }), ["its tip will move once its task's question is answered: Which key?", "its tip will move: a correction is waiting"]);
});

test("SND-R9: a task's field makes no line of its own, and is cut at 200 characters", () => {
  const [blocked] = said({ state: "blocked", question: `Which?\nready\u202e${"a".repeat(300)}` });
  assert.match(blocked ?? "", /answered: Which\?\\nready\\u202ea+…$/);
  assert.ok((blocked ?? "").length < 270);
  const [stuck] = said({ notFollowing: { base: "main\nready", reason: "x\r\nready" } });
  assert.equal(stuck, "it can't follow main\\nready: x\\x0d\\nready");
});

test("SND-R9: the approval names each branch sent with work in its VM, with the copy's age; none: no line", () => {
  const tasks = [task("login", { upkeep: { state: "due" }, impact: { state: "due" } }), task("cart", { notFollowing: { base: "main", reason: "conflicts" } }), task("menu"), task("left-out", { state: "running" })];
  const vmWork = vmWorkOf(tasks, files());
  assert.deepEqual(vmWorkLines(["feat/menu", "feat/login", "feat/cart"], { vmWork, copyAge: 4800 }), [
    "  sent with this in its VM (the state copy is 1 h 20 min old: stale):",
    "    feat/login: its tip will move: an upkeep is due",
    "    feat/login: its tip will move: an impact is due",
    "    feat/cart: it can't follow main: conflicts",
  ]);
  assert.deepEqual(vmWorkLines(["feat/menu"], { vmWork, copyAge: 60 }), []);
});
