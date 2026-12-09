// Integration test of the scheduled stop's scripts (spec docs/specs/CMD-user-commands.md, CMD-R13), run by bash
// against stubs of sudo, systemd-analyze, systemd-run and systemctl that only record their arguments, in a scratch
// HOME. Prerequisite: bash. Changes nothing outside the scratch folder (no timer is made).
// Run: node --test ops/lib/nbs-director-at.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planDirectorCancelVm, planDirectorStopAtVm } from "./nbs-vm-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-director-at-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const vm = { repo: true, goals: true, director: true, branch: "main", clean: true, branches: [], stopAt: "" };

// Each stub appends "<name> [arg] [arg]…" to calls.log (one bracket per argument, so quoting shows). systemd-analyze
// fails when CALENDAR_BAD is set and answers "never" when CALENDAR_PAST is set; systemctl stop fails (as systemd does)
// unless the systemd-run stub made the timer.
const homeWithStubs = (name) => {
  const home = join(scratch, name);
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const stub = (command, body = "") => {
    writeFileSync(join(bin, command), `#!/bin/bash\n{ printf '%s' "${command}"; printf ' [%s]' "$@"; echo; } >> "$HOME/calls.log"\n${body}`);
    chmodSync(join(bin, command), 0o755);
  };
  stub("sudo", 'if [ "$1" = -n ]; then shift; fi\nexec "$@"');
  stub("systemd-analyze", '[ -z "$CALENDAR_BAD" ] || { echo "Failed to parse calendar specification" >&2; exit 1; }\nif [ -n "$CALENDAR_PAST" ]; then echo "    Next elapse: never"; else echo "    Next elapse: Mon 2026-12-07 10:00:00 UTC"; fi');
  stub("systemd-run", 'touch "$HOME/timer"');
  stub("systemctl", 'if [ "$1" = stop ]; then [ -e "$HOME/timer" ] || { echo "Failed to stop $2: Unit $2 not loaded." >&2; exit 5; }; rm -f "$HOME/timer"; fi');
  return { home, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home } };
};
const run = (script, env) => spawnSync("bash", ["-c", script], { env, encoding: "utf8" });
const calls = (home) => (existsSync(join(home, "calls.log")) ? readFileSync(join(home, "calls.log"), "utf8") : "");

test("CMD-R13: a valid time: the old timer stopped, the clean stop written private, a timer made running it as agent", () => {
  const { home, env } = homeWithStubs("valid");
  const action = planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0];
  const result = run(action.script, env);
  assert.equal(result.status, 0, result.stderr);
  const file = action.scriptPath.replace(/^~/, home);
  assert.equal(readFileSync(file, "utf8").trim(), action.stopScript.trim());
  assert.equal(statSync(file).mode & 0o777, 0o700);
  const log = calls(home);
  assert.match(log, /systemd-analyze \[calendar\] \[2026-12-07 10:00\]/);
  assert.match(log, /systemctl \[stop\] \[nbs-director-stop-shop\.timer\]/);
  const timer = log.split("\n").find((line) => line.startsWith("systemd-run "));
  assert.ok(timer.includes("[--uid=agent] [--unit=nbs-director-stop-shop] [--on-calendar=2026-12-07 10:00]"), timer);
  // The timer runs the very file written above.
  assert.ok(timer.endsWith(`[/bin/bash] [${file}]`), timer);
  assert.ok(log.indexOf("systemctl [stop]") < log.indexOf("systemd-run "));
  assert.match(result.stdout, /Mon 2026-12-07 10:00:00 UTC/, "the time as systemd resolved it");
});

test("CMD-R13: a time systemd refuses: nothing written, no timer touched, the reason said", () => {
  const { home, env } = homeWithStubs("invalid");
  const action = planDirectorStopAtVm(shop, vm, "someday").actions[0];
  const result = run(action.script, { ...env, CALENDAR_BAD: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /calendar/);
  assert.equal(existsSync(action.scriptPath.replace(/^~/, home)), false);
  assert.doesNotMatch(calls(home), /systemd-run|systemctl/);
});

test("CMD-R13: a time that never comes (past): refused before anything changes, the reason said", () => {
  const { home, env } = homeWithStubs("past");
  const action = planDirectorStopAtVm(shop, vm, "2020-01-01 10:00").actions[0];
  const result = run(action.script, { ...env, CALENDAR_PAST: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /never/);
  assert.equal(existsSync(action.scriptPath.replace(/^~/, home)), false);
  assert.doesNotMatch(calls(home), /systemd-run|systemctl/);
});

test("CMD-R13: --cancel stops the timer and removes the script", () => {
  const { home, env } = homeWithStubs("cancel");
  const scheduled = planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0];
  assert.equal(run(scheduled.script, env).status, 0);
  const cancel = planDirectorCancelVm(shop, { ...vm, stopAt: "Mon 2026-12-07 10:00:00 UTC" }).actions[0];
  const result = run(cancel.script, env);
  assert.equal(result.status, 0, result.stderr);
  const log = calls(home);
  assert.match(log.slice(log.lastIndexOf("systemd-run ")), /systemctl \[stop\] \[nbs-director-stop-shop\.timer\]/);
  assert.equal(existsSync(scheduled.scriptPath.replace(/^~/, home)), false);
});

// A fired or never-made timer: stop fails (exit 5), and neither --at nor --cancel may fail for it.
test("CMD-R13: the first --at in a VM (no timer yet) and a cancel after the timer fired both succeed", () => {
  const { home, env } = homeWithStubs("first");
  const action = planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0];
  const first = run(action.script, env);
  assert.equal(first.status, 0, first.stderr);
  rmSync(join(home, "timer"));
  const cancel = run(planDirectorCancelVm(shop, { ...vm, stopAt: "x" }).actions[0].script, env);
  assert.equal(cancel.status, 0, cancel.stderr);
});
