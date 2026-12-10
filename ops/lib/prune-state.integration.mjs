// prune's report written into a folder given whole (LAY-R6, slice LAY-S4: the split layout's nbs-instance/state/prune):
// on a scratch folder. Prerequisite: none.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeReportIn } from "./prune-state.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-prune-state-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("LAY-R6: prune's report goes into the folder named, made private when missing; whole, never a temporary file left", () => {
  const folder = join(scratch, "nbs-instance", "state", "prune");
  writeReportIn(folder, { at: "2026-12-09T01:00:00.000Z", freedBytes: 1 });
  writeReportIn(folder, { at: "2026-12-09T02:00:00.000Z", freedBytes: 2 });
  assert.deepEqual(readdirSync(folder), ["last.json"]);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, "last.json"), "utf8")), { at: "2026-12-09T02:00:00.000Z", freedBytes: 2 });
  assert.equal(statSync(join(folder, "last.json")).mode & 0o777, 0o600);
  assert.equal(statSync(folder).mode & 0o777, 0o700);
});
