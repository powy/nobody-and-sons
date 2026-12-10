import { test } from "node:test";
import assert from "node:assert/strict";
import { pullSources, runStamp } from "./pull-logs-plan.mjs";


test("VM-R10, HRLY-R9: the logs, Claude Code's raw transcripts and the director files, and their folders in the archive", () => {
  assert.deepEqual(pullSources("shop"), [
    { from: ".agent-workflow/logs/", to: "vm-logs/agent-workflow" },
    { from: ".claude/projects/", to: "vm-logs/claude" },
    { from: "director/shop/", to: "state" },
  ]);
});

test("VM-D9, HRLY-R6: each pass's history folder is named to the second, so two runs never share one", () => {
  assert.equal(runStamp(new Date("2026-12-02T14:00:05.678Z")), "20261202T140005Z");
  assert.notEqual(runStamp(new Date("2026-12-02T14:00:05Z")), runStamp(new Date("2026-12-02T14:00:06Z")));
});

