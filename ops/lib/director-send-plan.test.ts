import { test } from "node:test";
import assert from "node:assert/strict";
import { FILE_MAX, FOLDER_MAX, sendReport, sentFolderProblem, sentPayload, sentTextProblem } from "./director-send-plan.ts";
import type { SendResult, SentEntry } from "./director-send-plan.ts";

const file = (path: string, size = 1): SentEntry => ({ path, type: "file", size });
const entry = (path: string, type: SentEntry["type"]): SentEntry => ({ path, type, size: 0 });

test("CUT-R11: a folder of the five names, with subfolders, can be sent", () => {
  assert.equal(sentFolderProblem([file("roadmap.md"), file("goals.md"), file("settings.json"), entry("cuts", "folder"), file("cuts/a.md"), entry("briefs", "folder"), entry("briefs/more", "folder"), file("briefs/more/b.md")]), null);
  assert.equal(sentFolderProblem([entry("cuts", "folder")]), null, "an empty cuts/ counts (CUT-Q18)");
});

test("CUT-R11: each entry that can't be sent is refused by its path", () => {
  const cases: [SentEntry, RegExp][] = [
    [entry("roadmap.md", "link"), /^roadmap\.md is a link/],
    [entry("briefs/x", "link"), /^briefs\/x is a link/],
    [file("briefs/.env"), /^briefs\/\.env starts with a dot/],
    [file("briefs/a\nb.md"), /one line of UTF-8/],
    [file("briefs/a\ufffd.md"), /one line of UTF-8/],
    [file("cuts"), /^cuts is not a folder/],
    [entry("briefs", "other"), /^briefs is not a folder/],
    [entry("goals.md", "folder"), /^goals\.md is not a regular file/],
    [entry("goals.md", "other"), /^goals\.md is not a regular file/],
    [entry("briefs/pipe", "other"), /^briefs\/pipe is not a regular file/],
  ];
  for (const [bad, pattern] of cases) assert.match(sentFolderProblem([file("roadmap.md"), bad]) ?? "accepted", pattern, JSON.stringify(bad));
  assert.match(sentFolderProblem([]) ?? "accepted", /none of roadmap\.md, goals\.md, settings\.json, cuts, briefs/);
});

test("CUT-R11: the size limits are allowed, one byte more is not", () => {
  assert.equal(sentFolderProblem([file("goals.md", FILE_MAX)]), null);
  assert.match(sentFolderProblem([file("goals.md", FILE_MAX + 1)]) ?? "accepted", /goals\.md is over 256 KiB/);
  const full = Array.from({ length: FOLDER_MAX / FILE_MAX }, (_, index) => file(`briefs/${index}.md`, FILE_MAX));
  assert.equal(sentFolderProblem(full), null);
  assert.match(sentFolderProblem([...full, file("goals.md", 1)]) ?? "accepted", /over 2 MiB in all/);
});

test("CUT-R11: a text that isn't UTF-8, or holds a NUL, is refused", () => {
  assert.equal(sentTextProblem({ path: "goals.md", text: "é\n" }), null);
  assert.match(sentTextProblem({ path: "goals.md", text: "a\ufffd" }) ?? "accepted", /goals\.md is not UTF-8/);
  assert.match(sentTextProblem({ path: "goals.md", text: "a\0" }) ?? "accepted", /goals\.md is not a text file/);
});

test("CUT-R11: the payload is a line a folder, then a line a file, names and texts in base64", () => {
  assert.equal(sentPayload(["cuts"], [{ path: "goals.md", text: "é" }, { path: "cuts/a b.md", text: "" }]), "folder Y3V0cw==\nfile Z29hbHMubWQ= w6k=\nfile Y3V0cy9hIGIubWQ= \n");
});

const TARGET = { vm: "nbs-shop", project: "shop", dryRun: false };
const report = (result: Partial<SendResult>, dryRun = false) => {
  const { ok, lines } = sendReport({ ok: false, stdout: "", status: 1, ...result }, { ...TARGET, dryRun });
  return { ok, said: lines.join("\n") };
};
const PARTIAL = "nbs-send kept sent/S\nnbs-send installed goals.md\nnbs-send dropped cuts/old.md\n";

test("CUT-R11: each status that stopped the script before the install says why, and that nothing was installed", () => {
  const cases: [number, RegExp][] = [[3, /no director's folder for shop/], [4, /did not arrive whole/], [5, /did not accept the folder/], [6, /run it again/], [7, /can't take it/]];
  for (const [status, pattern] of cases) {
    const { ok, said } = report({ status, stdout: "nbs-send problem why\n" });
    assert.equal(ok, false);
    assert.match(said, /^why\n/);
    assert.match(said, pattern);
    assert.match(said, /: nothing installed$/);
  }
});

test("CUT-R11: a refusal just before roadmap.md says what was installed and where the old files are, or that nothing was", () => {
  const some = report({ status: 8, stdout: `${PARTIAL}nbs-send problem b is already started\n` });
  assert.match(some.said, /^b is already started\n.*roadmap\.md was not installed: installed goals\.md; removed cuts\/old\.md; what they replaced is in sent\/S\//);
  const none = report({ status: 8 });
  assert.match(none.said, /roadmap\.md was not installed: nothing installed$/);
});

test("CUT-R11: a connection lost, or a script stopped, says what is known and never that nothing was installed", () => {
  for (const status of [255, null, 1]) {
    const { ok, said } = report({ status, error: "Connection closed", stdout: PARTIAL });
    assert.equal(ok, false);
    assert.match(said, /Connection closed.*installed goals\.md.*sent\/S\/.*more may be there/);
    assert.doesNotMatch(said, /nothing installed/);
    assert.match(report({ status, error: "Connection closed" }).said, /no file is known to be installed.*more may be there/);
  }
});

test("CUT-R11: a script that ended well without its last line is a failure", () => {
  const { ok, said } = report({ ok: true, status: 0, stdout: PARTIAL });
  assert.equal(ok, false);
  assert.match(said, /didn't reach its end/);
});

test("CUT-R11: the dry run lists the changes with their count of lines; one that failed changed nothing", () => {
  const { ok, said } = report({ ok: true, status: 0, stdout: "nbs-send change +2 -1 roadmap.md\nnbs-send remove +0 -3 cuts/old.md\nnbs-send said removed from the roadmap: c: C\nnbs-send end \n" }, true);
  assert.equal(ok, true);
  assert.match(said, /^\(dry run\) nbs-shop accepts the folder; it would change, in lines:\n  roadmap\.md: \+2 -1\n  cuts\/old\.md \(removed\): \+0 -3\n  removed from the roadmap: c: C$/);
  assert.match(report({ status: 255, error: "Connection closed" }, true).said, /dry run.*Connection closed.*nothing changed$/);
});

test("CUT-R11: what the VM said is printable", () => {
  assert.doesNotMatch(report({ status: 5, stdout: "nbs-send problem a \x1b[31mred\n" }).said, /\x1b/);
});
