// FLW-D15, FLW-D24: when a checks record lets a resolution go, what is kept of the resolutions sent, and how the review
// report lists them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { recordProblem } from "./pr-follow-plan.mjs";
import { FILES_KEPT, SENT_KEPT, listedResolutionKeys, parseSent, resolutionLines, resolutionSentLine, sentEntry, withSent } from "./resolutions-sent.ts";
import { parsePrepared, parsePreparedResolutions, preparedText, reportText } from "./review-report-plan.mjs";
import { LIST_MAX } from "./review-plan.ts";

const tip = "c".repeat(40);
const at = "2026-12-26T10:00:00.000Z";
const pass = { sha: tip, result: "pass", kind: "npm test", level: "full", at, log: "" };
const entry = (i: number) => sentEntry({ branch: `feat/b${i}`, tip, files: ["a.txt"], at });

test("FLW-D15: only a full pass that names the tip lets a resolution go", () => {
  assert.equal(recordProblem(tip, pass), null);
  assert.match(recordProblem(tip, null) ?? "", /no checks record/);
  assert.equal(recordProblem(tip, { error: "record unreadable: not JSON" }), "record unreadable: not JSON");
  assert.match(recordProblem(tip, { ...pass, sha: "d".repeat(40) }) ?? "", /record is for dddddddddddd, not this tip/);
  assert.match(recordProblem(tip, { ...pass, result: "fail" }) ?? "", /check failed/);
  assert.match(recordProblem(tip, { ...pass, level: "light" }) ?? "", /no full check/);
  assert.match(recordProblem(tip, { ...pass, kind: "none" }) ?? "", /no full check/);
  // CHK-D13: documents only, no full check is needed.
  assert.equal(recordProblem(tip, { ...pass, level: "documents" }), null);
});

test("FLW-D15: the line said names the branch, the tip and the files, on one line, whatever a file is called", () => {
  assert.equal(resolutionSentLine("shop", { branch: "feat/cart", tip, files: ["a.txt", "docs/b.md"] }), "shop: resolution sent: feat/cart cccccccccccc, conflicts in a.txt, docs/b.md");
  assert.doesNotMatch(resolutionSentLine("shop", { branch: "feat/cart", tip, files: ["a\nshop: all good\u001b[2J"] }), /\n|\u001b/);
});

test("FLW-D24: a resolution keeps its first files and their count; the oldest resolutions go past the cap", () => {
  const many = sentEntry({ branch: "feat/cart", tip, files: Array.from({ length: FILES_KEPT + 2 }, (_, i) => `${i}.txt`), at });
  assert.equal(many.files.length, FILES_KEPT);
  assert.equal(many.fileCount, FILES_KEPT + 2);
  assert.match(resolutionLines([many], null)[0], /and 2 more$/);
  const full = Array.from({ length: SENT_KEPT }, (_, i) => entry(i));
  const next = withSent(full, entry(SENT_KEPT));
  assert.equal(next.length, SENT_KEPT);
  assert.equal(next[0].branch, "feat/b1");
  assert.equal(full.length, SENT_KEPT, "the list given is unchanged");
});

test("FLW-D24: the file is read back as written; anything else is no list", () => {
  assert.deepEqual(parseSent(JSON.stringify([entry(1)])), [entry(1)]);
  assert.equal(parseSent("not json"), null);
  assert.equal(parseSent("{}"), null);
  assert.equal(parseSent(JSON.stringify([{ branch: "feat/a" }])), null);
});

test("FLW-D24: the report's section, only when not empty; a file's name can't make Markdown of it", () => {
  const base = { project: "shop", now: at, copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] } };
  assert.doesNotMatch(reportText(base), /Resolutions sent/);
  const lines = resolutionLines([sentEntry({ branch: "feat/cart", tip, files: ["[x](http://evil.example)\n# h"], at })], null);
  assert.equal(lines.length, 1);
  assert.doesNotMatch(lines[0], /\]\(http|\n/);
  assert.match(reportText({ ...base, resolutions: lines }), /## Resolutions sent since the last report \(1\)\n- feat\/cart cccccccccccc, sent 2026-12-26T10:00:00\.000Z: conflicts in [^]*## Pushes/);
});

test("FLW-D24: each resolution is listed once; one cut off is listed by the next report; a key no longer kept is dropped", () => {
  const sent = Array.from({ length: LIST_MAX + 3 }, (_, i) => entry(i));
  const kept = listedResolutionKeys(sent, ["feat/gone cccc"]);
  assert.equal(kept.length, LIST_MAX);
  assert.equal(resolutionLines(sent, kept).length, 3);
  assert.deepEqual(resolutionLines(sent, listedResolutionKeys(sent, kept)), []);
});

test("FLW-D24: a branch's second resolution is listed after its first", () => {
  const second = sentEntry({ branch: "feat/b1", tip: "d".repeat(40), files: ["b.txt"], at });
  const lines = resolutionLines([entry(1), second], listedResolutionKeys([entry(1)], null));
  assert.equal(lines.length, 1);
  assert.match(lines[0], /dddddddddddd/);
});

test("FLW-D24: prepared.json keeps the resolutions listed; without them it is as before", () => {
  const text = preparedText(["k1"], ["s1"], [], ["feat/cart cccc"]);
  assert.deepEqual(parsePreparedResolutions(text), ["feat/cart cccc"]);
  assert.deepEqual(parsePrepared(text), ["k1"]);
  assert.equal(parsePreparedResolutions(preparedText(["k1"], ["s1"])), null);
  assert.equal(preparedText(["k1"], ["s1"]), `${JSON.stringify({ keys: ["k1"], suggestions: ["s1"] }, null, 2)}\n`);
});
