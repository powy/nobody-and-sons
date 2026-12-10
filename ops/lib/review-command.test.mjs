// REV-S5: nbs meeting becomes nbs review (the user's answer of 2026-12-09: no fixed meeting, review prepared on demand).
// The old name still works, with one line saying so: a host's installed timer unit and the user's habits still call it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { USAGE, oldNameNote, parseCommandLine } from "./nbs-plan.mjs";
import { reportText } from "./review-report-plan.mjs";

const CASES = [
  ["prepare", "shop"],
  ["prepare", "shop", "--dry-run"],
  ["push", "shop"],
  ["push", "shop", "--dry-run"],
  ["prepare", "--new"],
  ["prepare", "shop", "--new", "--dry-run"],
  ["prepare", "shop", "--host", "box"],
];

test("REV-S5: nbs review takes every subcommand and flag nbs meeting took", () => {
  for (const rest of CASES) {
    const parsed = parseCommandLine(["review", ...rest]);
    assert.equal(parsed.ok, true, `${rest.join(" ")}: ${parsed.error}`);
    assert.equal(parsed.command, "review", rest.join(" "));
    assert.equal(parsed.oldName, undefined, rest.join(" "));
  }
  const prepare = parseCommandLine(["review", "prepare", "shop", "--dry-run"]);
  assert.deepEqual([prepare.action, prepare.target, prepare.dryRun, prepare.onlyNew], ["prepare", "shop", true, false]);
  const all = parseCommandLine(["review", "prepare", "--new"]);
  assert.deepEqual([all.action, all.target, all.onlyNew], ["prepare", undefined, true]);
  assert.equal(parseCommandLine(["review", "push", "shop"]).action, "push");
});

test("REV-S5: nbs review refuses what nbs meeting refused, naming nbs review", () => {
  // PRV-R3 (PRV-S2): "prepare" alone is every project now, no longer refused.
  for (const rest of [["shop"], ["push"], ["push", "shop", "--new"], ["bogus", "shop"]]) {
    assert.equal(parseCommandLine(["review", ...rest]).ok, false, rest.join(" "));
    assert.equal(parseCommandLine(["meeting", ...rest]).ok, false, rest.join(" "));
  }
  assert.match(parseCommandLine(["review", "push", "shop", "--new"]).error, /nbs review prepare/);
  assert.match(parseCommandLine(["review", "shop"]).error, /nbs review expects prepare or push/);
  assert.doesNotMatch(parseCommandLine(["meeting", "push", "shop", "--new"]).error, /nbs meeting/);
  assert.match(parseCommandLine(["meeting", "shop"]).error, /nbs review expects/);
  // PRV-R3 (PRV-S2): a project is optional for prepare now; push still needs one, under either name.
  assert.match(parseCommandLine(["meeting", "push"]).error, /nbs review push expects/);
});

test("REV-S5: nbs meeting still works, as nbs review, marked as the old name", () => {
  for (const rest of CASES) {
    const old = parseCommandLine(["meeting", ...rest]);
    const now = parseCommandLine(["review", ...rest]);
    assert.equal(old.ok, true, `${rest.join(" ")}: ${old.error}`);
    assert.equal(old.oldName, "meeting", rest.join(" "));
    const { oldName, ...same } = old;
    assert.deepEqual(same, now, rest.join(" "));
  }
});

test("REV-S5: the old name gets one line saying the new one; the new name none", () => {
  const note = oldNameNote(parseCommandLine(["meeting", "prepare", "shop"]));
  assert.match(note, /nbs meeting is now nbs review/);
  assert.equal(note.split("\n").length, 1);
  assert.equal(oldNameNote(parseCommandLine(["review", "prepare", "shop"])), null);
  assert.equal(oldNameNote(parseCommandLine(["start", "shop"])), null);
  assert.equal(oldNameNote(parseCommandLine(["bogus"])), null);
});

test("REV-S5: the usage names nbs review, and nbs meeting only as its old name", () => {
  assert.match(USAGE, /^ {2}review prepare \[<project>\] \[--no-copy\] /m);
  assert.match(USAGE, /^ {2}review prepare \[<project>\] --new /m);
  assert.match(USAGE, /^ {2}review push <project> /m);
  assert.doesNotMatch(USAGE, /^ {2}meeting (prepare|push)/m);
  assert.match(USAGE, /^ {2}meeting .*old name/m);
});

test("REV-S5: the report tells the user to run nbs review push", () => {
  const text = reportText({ project: "shop", now: "2026-12-09T23:00:00Z", copyAt: null, entries: [], progress: { blocked: [], toConfirm: [] } });
  assert.match(text, /run them: nbs review push shop/);
  assert.doesNotMatch(text, /nbs meeting/);
});

// Review of REV-S5: a refusal under the old name says the new name first too.
test("REV-S5: a refusal under the old name still tells it is the old name; the note comes with it", () => {
  const refused = parseCommandLine(["meeting", "shop"]);
  assert.equal(refused.ok, false);
  assert.equal(refused.oldName, "meeting");
  assert.match(oldNameNote(refused), /nbs meeting is now nbs review/);
  assert.equal(parseCommandLine(["review", "shop"]).oldName, undefined);
  assert.equal(oldNameNote(parseCommandLine(["review", "shop"])), null);
  assert.equal(oldNameNote(parseCommandLine(["bogus"])), null);
});
