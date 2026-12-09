// Integration test of the migration's authorized_keys rewrite on disk (WS-R7, WS-S5b): replaceFile writes its
// temporary file without following a link factory could plant in its own .ssh folder, in a scratch folder.
// Prerequisites: none (no root: owner and group are the current user's).
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { applyAction, readAccounts } from "./host.mjs";

let scratch;
const me = userInfo().username;
const myGroup = readAccounts().groupName(userInfo().gid);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-keys-"));
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test("WS-R7: replaceFile never writes through a link planted at its temporary path: the link is replaced, its target untouched", async () => {
  const path = join(scratch, "authorized_keys");
  const target = join(scratch, "elsewhere");
  writeFileSync(path, "old\n", { mode: 0o600 });
  writeFileSync(target, "precious\n");
  symlinkSync(target, `${path}.nbs-new`);
  await applyAction({ type: "replaceFile", path, kind: "file", owner: me, group: myGroup, mode: 0o600, content: "new\n" });
  assert.equal(readFileSync(path, "utf8"), "new\n");
  assert.equal(readFileSync(target, "utf8"), "precious\n");
});
