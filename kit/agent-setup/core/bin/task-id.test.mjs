import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The kit's task ID: the form kit projects' CI checks (snacky-scaffolding), always with its ticket part (DIR-D23 review).
const tool = join(dirname(fileURLToPath(import.meta.url)), "task-id.mjs");
const run = (...args) => spawnSync(process.execPath, [tool, ...args], { encoding: "utf8" });
const STAMP = "\\d{4}-\\d{2}-\\d{2}-\\d{4}Z";

test("task ID: without a ticket, its ticket part is none", () => {
  assert.match(run("fix rounding").stdout.trim(), new RegExp(`^${STAMP}_none_fix-rounding$`));
});

test("task ID: a ticket is its number, a leading # dropped", () => {
  assert.match(run("full refund", "12").stdout.trim(), new RegExp(`^${STAMP}_12_full-refund$`));
  assert.match(run("full refund", "#12").stdout.trim(), new RegExp(`^${STAMP}_12_full-refund$`));
});

test("task ID: a ticket that isn't a number is refused, saying so", () => {
  const result = run("full refund", "RFD-12");
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /ticket.*number/);
});

test("branch names are unchanged: <type>/<ticket>-<slug>, or <type>/<slug>", () => {
  assert.equal(run("--branch", "feat", "full refund", "12").stdout.trim(), "feat/12-full-refund");
  assert.equal(run("--branch", "fix", "session expiry").stdout.trim(), "fix/session-expiry");
});
