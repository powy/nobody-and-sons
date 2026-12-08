// Test-host run of the scheduled stop (spec docs/specs/CMD-user-commands.md, CMD-R13): real systemd-run, systemctl
// and systemd-analyze, as agent with sudo, for a throwaway project name whose session never exists. The timers are
// set far in the future and cancelled: none fires (its script would reach the live tmux server).
// CHANGES THE SYSTEM (transient timers, removed at the end): refuses to run without /etc/nbs/test-host (DEV-R6).
// Run: node --test ops/lib/nbs-director-at.testhost.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVmProbe, planDirectorCancelVm, planDirectorStopAtVm, scheduledStopUnit, vmProbeScript } from "./nbs-vm-plan.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

const project = { name: "nbs-th-stop", vm: { memoryGiB: 4 } };
const unit = scheduledStopUnit(project.name);
const home = mkdtempSync(join(tmpdir(), "nbs-th-stop-"));
// No TMUX: nothing here talks to tmux; the scripts only schedule.
const env = { PATH: process.env.PATH, HOME: home };
const bash = (script) => spawnSync("bash", ["-c", script], { env, encoding: "utf8" });
const cleanUp = () => {
  spawnSync("sudo", ["-n", "systemctl", "stop", `${unit}.timer`], { encoding: "utf8" });
  spawnSync("sudo", ["-n", "systemctl", "reset-failed", `${unit}.timer`, `${unit}.service`], { encoding: "utf8" });
};
after(() => {
  cleanUp();
  rmSync(home, { recursive: true, force: true });
});
// Only the probe's scheduled-stop lines: the rest asks tmux, and tests never reach the live tmux server.
const stopLines = vmProbeScript(project.name).split("\n").filter((line) => line.startsWith('echo "stop-'));
const probedStopAt = () => {
  const answer = bash(stopLines.join("\n"));
  assert.equal(stopLines.length, 2);
  const parsed = parseVmProbe(`repo=no\ngoals=no\ndirector=no\nbranch=\nclean=yes\n${answer.stdout}`);
  assert.ok(parsed.ok, answer.stdout + answer.stderr);
  assert.equal(parsed.value.stopRunning, undefined, "no stop under way");
  return parsed.value.stopAt ?? "";
};
const vm = { repo: false, goals: false, director: false, branch: "", clean: true, branches: [], stopAt: "" };

test("CMD-R13: a real timer is made as agent for the time given, the probe reads its next time, and a second --at replaces it", () => {
  cleanUp();
  const first = bash(planDirectorStopAtVm(project, vm, "2099-01-01 10:00").actions[0].script);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /scheduled for: .*2099-01-01 10:00:00/);
  assert.match(probedStopAt(), /2099-01-01 10:00:00/);
  const user = spawnSync("systemctl", ["show", `${unit}.service`, "-p", "User", "--value"], { encoding: "utf8" });
  assert.equal(user.stdout.trim(), "agent");
  const environment = spawnSync("systemctl", ["show", `${unit}.service`, "-p", "Environment", "--value"], { encoding: "utf8" });
  assert.ok(environment.stdout.includes(`PATH=${env.PATH}`), environment.stdout);
  const second = bash(planDirectorStopAtVm(project, { ...vm, stopAt: probedStopAt() }, "2099-02-01 10:00").actions[0].script);
  assert.equal(second.status, 0, second.stderr);
  assert.match(probedStopAt(), /2099-02-01 10:00:00/);
});

test("CMD-R13: a past time is refused by the real systemd-analyze, and nothing changes", () => {
  const before = probedStopAt();
  const result = bash(planDirectorStopAtVm(project, vm, "2020-01-01 10:00").actions[0].script);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /never/);
  assert.equal(probedStopAt(), before);
});

test("CMD-D19 (by: user, 2026-12-08): a repeating time is refused by the real systemd-analyze, with its one-time form, and nothing changes", () => {
  const before = probedStopAt();
  const result = bash(planDirectorStopAtVm(project, vm, "*-*-* 10:00").actions[0].script);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /repeats/);
  const suggested = result.stderr.match(/--at '([^']+)'/)?.[1];
  assert.ok(suggested, result.stderr);
  assert.equal(probedStopAt(), before);
  // The suggestion is a one-time time for the real systemd, at the refused time's first elapse.
  const analyze = (time) => spawnSync("env", ["-u", "TZ", "systemd-analyze", "calendar", time, "--iterations=2"], { encoding: "utf8" });
  const firstElapse = (output) => output.match(/^ *\(in UTC\): (.*)$/m)?.[1] ?? output.match(/^ *Next elapse: (.*)$/m)?.[1];
  const checked = analyze(suggested);
  assert.equal(checked.status, 0, checked.stderr);
  assert.doesNotMatch(checked.stdout, /Iter[a-z.]* #2:|Next elapse: never/);
  assert.equal(firstElapse(checked.stdout), firstElapse(analyze("*-*-* 10:00").stdout));
});

test("CMD-R13: --cancel removes the timer and its script; the probe then reads none", () => {
  const stopAt = probedStopAt();
  assert.notEqual(stopAt, "", "the first test left a timer to cancel");
  const cancel = bash(planDirectorCancelVm(project, { ...vm, stopAt }).actions[0].script);
  assert.equal(cancel.status, 0, cancel.stderr);
  assert.equal(probedStopAt(), "");
  assert.equal(existsSync(join(home, ".local", "share", "nbs", `director-stop-${project.name}.sh`)), false);
});
