// The user's state folder refused before install-host made the instance folder (LAY-R6, LAY-R4, slice LAY-S4): on a
// scratch root. Prerequisite: none.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { userStateRefusal } from "./user-state.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-user-state-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

test("LAY-R6: with the split layout, no instance folder (missing, a link, a file) means no state written: run install-host", () => {
  const root = join(scratch, "root");
  mkdirSync(root);
  const split = { root, libvirtPool: "nbs", layout: "split" };
  assert.match(userStateRefusal(split), /missing: run install-host/);
  mkdirSync(join(scratch, "elsewhere"));
  symlinkSync(join(scratch, "elsewhere"), join(root, "nbs-instance"));
  assert.match(userStateRefusal(split), /link/);
  rmSync(join(root, "nbs-instance"));
  mkdirSync(join(root, "nbs-instance"));
  assert.equal(userStateRefusal(split), null);
  assert.equal(userStateRefusal({ root: join(scratch, "none"), libvirtPool: "scald" }), null, "the old layout: as before");
});

test("LAY-R6 (review of LAY-S4): a root that can't be read through says why, not that the instance folder is missing", () => {
  const file = join(scratch, "a-file");
  writeFileSync(file, "");
  const refusal = userStateRefusal({ root: file, libvirtPool: "nbs", layout: "split" });
  assert.match(refusal, /ENOTDIR/);
  assert.doesNotMatch(refusal, /is missing/);
});
