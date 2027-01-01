// Test-host run of the time limit on a command started through sudo (spec docs/specs/SND-send-without-typing.md,
// SND-R2, Constraints): sudo runs as root, so whether nbs, run as the user, can end it and the command it runs is tried
// here for real. A sleep as `nobody` stands in for factory's wrapper; nothing of the system changes. What the command
// starts itself isn't covered: it can outlive the limit (limited-run.ts).
// Prerequisite: sudo without a password. Refuses to run without /etc/nbs/test-host (DEV-R6).
// Run: node --test ops/lib/limited-run.testhost.ts
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { runLimited } from "./limited-run.ts";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

// A length no other sleep has: how what sudo started is found again.
const SECONDS = "31.4159";
const left = (): string => spawnSync("pgrep", ["-u", "nobody", "-f", `sleep ${SECONDS}`], { encoding: "utf8" }).stdout.trim();

test("SND-R2: a command run through sudo is ended at the time limit", () => {
  const started = Date.now();
  const result = runLimited("sudo", ["-n", "-u", "nobody", "sleep", SECONDS], { timeoutMs: 1000, killSignal: "SIGTERM" });
  assert.ok(Date.now() - started < 10_000);
  assert.equal(result.error?.message, "no answer in 1 s");
  assert.equal(left(), "");
});
