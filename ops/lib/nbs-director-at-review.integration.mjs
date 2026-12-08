// Integration tests of the scheduled stop's script (CMD-R13, CMD-D19; review round 1 of CMD-S6) against stubs of sudo,
// systemctl, systemd-run and systemd-analyze in a scratch HOME: no timer is made, nothing reaches the real systemd.
// Prerequisite: bash, base64, mktemp, and tmux on PATH (only `command -v` is used). Run:
// node --test ops/lib/nbs-director-at-review.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { planDirectorCancelVm, planDirectorStopAtVm } from "./nbs-vm-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-stop-at-review-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const shop = { name: "shop", vm: { memoryGiB: 4 } };
const vm = { repo: true, goals: true, director: true, branch: "main", clean: true, branches: [], stopAt: "" };

// Stubs log "<name> [arg]…". systemd-analyze adds an "Iteration #2" line under CALENDAR_REPEAT, and answers as in a
// zone printed as an offset (+03, with "(in UTC)" lines) under CALENDAR_ZONE; an older systemd's "Iter. #2" line under CALENDAR_OLD; systemctl show
// answers "active" under STOP_RUNNING; systemd-run fails under RUN_FAILS.
const homeWithStubs = (name) => {
  const home = join(scratch, name);
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  const stub = (command, body = "") => {
    writeFileSync(join(bin, command), `#!/bin/bash\n{ printf '%s' "${command}"; printf ' [%s]' "$@"; echo; } >> "$HOME/calls.log"\n${body}`);
    chmodSync(join(bin, command), 0o755);
  };
  stub("sudo", 'if [ "$1" = -n ]; then shift; fi\nexec "$@"');
  stub(
    "systemd-analyze",
    [
      'if [ -n "$CALENDAR_ZONE" ]; then',
      '  printf "%s\\n" "    Next elapse: Tue 2026-12-08 10:00:00 +03" "       (in UTC): Tue 2026-12-08 07:00:00 UTC" "   Iteration #2: Wed 2026-12-09 10:00:00 +03" "       (in UTC): Wed 2026-12-09 07:00:00 UTC"',
      "  exit 0",
      "fi",
      'echo "    Next elapse: Mon 2026-12-07 10:00:00 UTC"',
      '[ -z "$CALENDAR_REPEAT" ] || echo "   Iteration #2: Tue 2026-12-08 10:00:00 UTC"',
      '[ -z "$CALENDAR_OLD" ] || echo "       Iter. #2: Tue 2026-12-08 10:00:00 UTC"',
    ].join("\n"),
  );
  stub("systemd-run", '[ -z "$RUN_FAILS" ] || { echo "Unit nbs-director-stop-shop.service already exists." >&2; exit 1; }\ntouch "$HOME/timer"');
  stub("systemctl", 'if [ "$1" = show ]; then [ -n "$STOP_RUNNING" ] && echo active || echo inactive; fi\nif [ "$1" = stop ]; then rm -f "$HOME/timer"; fi');
  return { home, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home } };
};
const run = (script, env) => spawnSync("bash", ["-c", script], { env, encoding: "utf8" });
const calls = (home) => (existsSync(join(home, "calls.log")) ? readFileSync(join(home, "calls.log"), "utf8") : "");
const stopFile = (home) => join(home, ".local", "share", "nbs", "director-stop-shop.sh");

test("CMD-D19 (by: user, 2026-12-08): a repeating time is refused, nothing changes, and the one-time form is given", () => {
  const { home, env } = homeWithStubs("repeat");
  writeFileSync(join(home, "timer"), "");
  const result = run(planDirectorStopAtVm(shop, vm, "10:00").actions[0].script, { ...env, CALENDAR_REPEAT: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /'10:00' repeats/);
  assert.match(result.stderr, /Mon 2026-12-07 10:00:00 UTC.*Tue 2026-12-08 10:00:00 UTC/);
  assert.match(result.stderr, /--at '2026-12-07 10:00:00 UTC'/, "the one-time form of the next elapse");
  assert.equal(existsSync(stopFile(home)), false, "no script written");
  assert.equal(existsSync(join(home, "timer")), true, "the old timer stays");
  assert.doesNotMatch(calls(home), /systemctl \[stop\]|systemd-run/);
});

test("CMD-D19: in a zone printed as an offset, the one-time form suggested is the UTC one", () => {
  const { env } = homeWithStubs("zone");
  const result = run(planDirectorStopAtVm(shop, vm, "10:00").actions[0].script, { ...env, CALENDAR_ZONE: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /next at Tue 2026-12-08 10:00:00 \+03/);
  assert.match(result.stderr, /--at '2026-12-08 07:00:00 UTC'/);
  assert.doesNotMatch(result.stderr, /--at '[^']*\+03'/);
});

test("CMD-D19: an older systemd's \"Iter. #2\" line is a second elapse too: refused", () => {
  const { home, env } = homeWithStubs("old-systemd");
  const result = run(planDirectorStopAtVm(shop, vm, "10:00").actions[0].script, { ...env, CALENDAR_OLD: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /'10:00' repeats/);
  assert.doesNotMatch(calls(home), /systemd-run/);
});

test("CMD-D19: a one-time time is scheduled, with no word of repeating", () => {
  const { home, env } = homeWithStubs("once");
  const result = run(planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0].script, env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /scheduled for: Mon 2026-12-07 10:00:00 UTC/);
  assert.doesNotMatch(result.stdout + result.stderr, /repeat/);
  assert.equal(existsSync(join(home, "timer")), true);
});

test("CMD-D19: the timer gets the login shell's PATH", () => {
  const { home, env } = homeWithStubs("path");
  const result = run(planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0].script, env);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(calls(home).includes(`[--setenv=PATH=${env.PATH}]`), calls(home));
});

test("CMD-D19: a scheduled stop under way: --at changes nothing and says so", () => {
  const { home, env } = homeWithStubs("running");
  writeFileSync(join(home, "timer"), "");
  const result = run(planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0].script, { ...env, STOP_RUNNING: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /running now/);
  assert.equal(existsSync(stopFile(home)), false);
  assert.doesNotMatch(calls(home), /systemctl \[stop\]|systemd-run/);
});

test("CMD-D19: systemd-run failing says no stop is scheduled now, and leaves no temporary file", () => {
  const { home, env } = homeWithStubs("fails");
  const result = run(planDirectorStopAtVm(shop, vm, "2026-12-07 10:00").actions[0].script, { ...env, RUN_FAILS: "1" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no stop is scheduled now/);
  const folder = join(home, ".local", "share", "nbs");
  assert.deepEqual(spawnSync("ls", ["-A", folder], { encoding: "utf8" }).stdout.trim().split("\n"), ["director-stop-shop.sh"]);
});

test("CMD-D19: --cancel of a stop under way stops its service too", () => {
  const { home, env } = homeWithStubs("cancel-running");
  const result = run(planDirectorCancelVm(shop, { ...vm, stopRunning: true }).actions[0].script, env);
  assert.equal(result.status, 0, result.stderr);
  assert.match(calls(home), /systemctl \[stop\] \[nbs-director-stop-shop\.timer\] \[nbs-director-stop-shop\.service\]/);
});
