// Integration test of the clean stop of the director's loop service (spec docs/specs/DIR-director.md, Contracts, "The
// loop service"; docs/specs/CMD-user-commands.md, CMD-R15, CMD-R12): the real script, run by bash, against a stub
// systemctl on the PATH (it records its calls and answers the unit's state), then against the real loop.
// Prerequisite: bash, git, node. Changes nothing outside the scratch folder.
// Run: node --test ops/lib/nbs-director-service.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanStopServiceScript, parseWrappedUp } from "./nbs-vm-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-director-service-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// The unit is active while $HOME/loop.pid names a live process, or as $HOME/unit-state says; disable --now ends it.
const SYSTEMCTL = `#!/bin/bash
echo "XDG_RUNTIME_DIR=\${XDG_RUNTIME_DIR:-} $*" >> "$HOME/systemctl.calls"
active() { if [ -f "$HOME/loop.pid" ]; then kill -0 "$(cat "$HOME/loop.pid")" 2>/dev/null; else [ "$(cat "$HOME/unit-state" 2>/dev/null)" = active ]; fi; }
case "$*" in
  *" show "*"-p ActiveState"*) if active; then echo active; else echo inactive; fi;;
  *"disable --now"*) echo inactive > "$HOME/unit-state"; if [ -f "$HOME/loop.pid" ]; then kill "$(cat "$HOME/loop.pid")" 2>/dev/null; fi;;
esac
exit 0
`;

const makeHome = (name, state) => {
  const home = join(scratch, name);
  mkdirSync(join(home, "bin"), { recursive: true });
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  writeFileSync(join(home, "bin", "systemctl"), SYSTEMCTL, { mode: 0o755 });
  if (state) writeFileSync(join(home, "unit-state"), state);
  return home;
};
const env = (home) => {
  const { XDG_RUNTIME_DIR: _unset, ...rest } = process.env;
  return { ...rest, HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}` };
};
const runStop = (home, wrapUpSeconds) => spawnSync("bash", ["-c", cleanStopServiceScript("shop", wrapUpSeconds)], { encoding: "utf8", env: env(home), timeout: 60_000 });
const runStopAsync = (home, wrapUpSeconds) =>
  new Promise((resolve) => {
    const child = spawn("bash", ["-c", cleanStopServiceScript("shop", wrapUpSeconds)], { env: env(home) });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
const calls = (home) => readFileSync(join(home, "systemctl.calls"), "utf8");
const request = (home) => join(home, "director", "shop", ".nbs-stop-requested");
const answer = (home) => join(home, "director", "shop", ".nbs-wrapped-up");
const uid = String(process.getuid());

test("CMD-R15: the loop answers the request: wrapped up; then the unit is disabled and stopped; both files removed", async () => {
  const home = makeHome("answers", "active");
  // A fake loop: answers the request, then ends.
  const loop = spawn("bash", ["-c", `while [ ! -e "${request(home)}" ]; do sleep 0.1; done; touch "${answer(home)}"`]);
  const result = await runStopAsync(home, 20);
  loop.kill();
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), true);
  assert.match(calls(home), /--user disable --now nbs-director@shop\.service/);
  assert.equal(existsSync(request(home)), false);
  assert.equal(existsSync(answer(home)), false);
});

test("CMD-R15: no answer in time: not wrapped up; the unit is disabled and stopped anyway", () => {
  const home = makeHome("silent", "active");
  const result = runStop(home, 2);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), false);
  assert.match(calls(home), /--user disable --now nbs-director@shop\.service/);
  assert.equal(existsSync(request(home)), false);
});

test("CMD-R15: the unit not running: gone, no request left; still disabled so a reboot doesn't start it", () => {
  const home = makeHome("inactive", "inactive");
  const result = runStop(home, 5);
  assert.equal(parseWrappedUp(result.stdout), "gone");
  assert.match(calls(home), /--user disable --now nbs-director@shop\.service/);
  assert.equal(existsSync(request(home)), false);
});

test("CMD-R15: the unit ending without answering during the wait: gone", async () => {
  const home = makeHome("ends", "active");
  const ender = spawn("bash", ["-c", `while [ ! -e "${request(home)}" ]; do sleep 0.1; done; sleep 1; echo inactive > "${join(home, "unit-state")}"`]);
  const result = await runStopAsync(home, 20);
  ender.kill();
  assert.equal(parseWrappedUp(result.stdout), "gone");
});

test("CMD-R15: every systemctl --user call has XDG_RUNTIME_DIR, set to the user's when the caller has none (a timer's run)", () => {
  const home = makeHome("xdg", "inactive");
  runStop(home, 1);
  const lines = calls(home).trim().split("\n");
  assert.ok(lines.length > 0);
  for (const line of lines) assert.ok(line.startsWith(`XDG_RUNTIME_DIR=/run/user/${uid} --user `), line);
});

test("CMD-R15, DIR-R12: against the real loop: the stop request is answered by the loop itself, at once", async () => {
  const home = makeHome("real");
  const git = (cwd, ...args) => assert.equal(spawnSync("git", args, { cwd, encoding: "utf8" }).status, 0, `git ${args.join(" ")}`);
  const folder = join(home, "director", "shop");
  writeFileSync(join(folder, "goals.md"), "# Goals\n");
  writeFileSync(join(folder, "roadmap.md"), "");
  git(folder, "init", "-q", "-b", "main");
  git(folder, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-q", "--allow-empty", "-m", "init");
  git(folder, "config", "user.name", "director");
  git(folder, "config", "user.email", "director@nbs.invalid");
  mkdirSync(join(home, "shop"));
  git(join(home, "shop"), "init", "-q", "-b", "main");
  const loopScript = new URL("../../skills/director/director-loop.mjs", import.meta.url).pathname;
  const loop = spawn(process.execPath, [loopScript, "shop"], { env: env(home), stdio: "ignore" });
  writeFileSync(join(home, "loop.pid"), String(loop.pid));
  await new Promise((resolve) => setTimeout(resolve, 1500));
  const started = Date.now();
  const result = await runStopAsync(home, 60);
  loop.kill("SIGKILL");
  assert.equal(parseWrappedUp(result.stdout), true, result.stdout + result.stderr);
  assert.ok(Date.now() - started < 20_000, "answered without waiting out the loop's pause");
});
