// Integration (FLW-S5: FLW-R7): nbs correct's dry run, on a scratch file: nothing read from an editor or standard
// input, nothing written, the VM never contacted (no virsh, no ssh: the project names no VM that exists).
// Prerequisite: none. Run: node --test ops/lib/correct-io.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCorrect } from "./correct-io.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-correct-io-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const dryRun = (file) => {
  const said = [];
  const complained = [];
  const status = runCorrect({}, { name: "shop" }, "login", file, {
    dryRun: true,
    clock: () => new Date("2026-12-15T10:02:03Z"),
    stdinIsTerminal: true,
    environment: { EDITOR: "false" },
    say: (line) => said.push(line),
    complain: (line) => complained.push(line),
  });
  return { status, said, complained };
};

test("FLW-R7: the dry run with --file reads the file, checks it, and says what it would write", () => {
  const file = join(scratch, "remark.md");
  writeFileSync(file, "Rename the button.\n");
  assert.deepEqual(dryRun(file), { status: 0, said: ["(dry run) would write corrections/20261215T100203Z-login.md for login in nbs-shop (19 bytes)"], complained: [] });
});

test("FLW-R7: the dry run refuses an empty file, and a file that can't be read, with exit 1", () => {
  const empty = join(scratch, "empty.md");
  writeFileSync(empty, "\n");
  const refused = dryRun(empty);
  assert.equal(refused.status, 1);
  assert.match(refused.complained[0], /^nbs correct: the remark is empty.*: nothing written$/);
  const missing = dryRun(join(scratch, "missing.md"));
  assert.equal(missing.status, 1);
  assert.match(missing.complained[0], /^nbs correct: the remark could not be read: .*: nothing written$/);
});

test("FLW-R7: the dry run without --file opens no editor and reads no standard input", () => {
  const { status, said } = dryRun(null);
  assert.equal(status, 0);
  assert.match(said[0], /^\(dry run\) would read the remark from standard input or an editor, then write corrections\/20261215T100203Z-login\.md for login in nbs-shop$/);
});
