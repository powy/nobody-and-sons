// HRLY-D12: which nbs runs print the disk warnings: the ones the user starts by hand before work or a review.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine, warnsAboutDisks } from "./nbs-plan.mjs";

const warns = (...args) => {
  const commandLine = parseCommandLine(args);
  assert.equal(commandLine.ok, true, args.join(" "));
  return warnsAboutDisks(commandLine);
};

test("HRLY-D12: nbs start <project> and nbs meeting prepare <project>, by hand, warn", () => {
  assert.equal(warns("start", "shop"), true);
  assert.equal(warns("start", "shop", "--dry-run"), true);
  assert.equal(warns("meeting", "prepare", "shop"), true);
  assert.equal(warns("meeting", "prepare", "shop", "--dry-run"), true);
  assert.equal(warns("meeting", "prepare", "shop", "--new"), true, "a project named: a hand run");
});

test("HRLY-D12 with REV-S5: nbs review prepare <project> warns, the timer's review prepare --new doesn't", () => {
  assert.equal(warns("review", "prepare", "shop"), true);
  assert.equal(warns("review", "prepare", "shop", "--new"), true, "a project named: a hand run");
  assert.equal(warns("review", "prepare", "--new"), false, "the timer's run");
  assert.equal(warns("review", "push", "shop"), false);
  // PRV-R3 (review of PRV-S2): every project, typed by hand, warns too.
  assert.equal(warns("review", "prepare"), true);
  assert.equal(warns("review", "prepare", "--no-copy", "--dry-run"), true);
});

test("HRLY-D12: the timer's run (prepare --new, no project) and every other command don't", () => {
  assert.equal(warns("meeting", "prepare", "--new"), false, "the timer's run");
  assert.equal(warns("meeting", "prepare", "--new", "--dry-run"), false);
  assert.equal(warns("meeting", "prepare", "--new", "--host", "x"), false, "as the timer's ExecStart runs it");
  assert.equal(warns("meeting", "push", "shop"), false);
  assert.equal(warns("stop", "shop"), false);
  assert.equal(warns("ui"), false);
  assert.equal(warns("pr", "shop", "--sync"), false);
  assert.equal(warns("director", "start", "shop"), false);
  assert.equal(warns("factory", "update"), false);
  assert.equal(warns("project", "update", "shop"), false);
});
