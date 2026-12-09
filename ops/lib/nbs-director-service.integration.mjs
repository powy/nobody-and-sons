// Integration test of the clean stop of the director's loop service (spec docs/specs/DIR-director.md, Contracts, "The
// loop service"; docs/specs/CMD-user-commands.md, CMD-R15, CMD-R12): the real script, run by bash, against a stub
// systemctl on the PATH (it records its calls and answers the unit's state), then against the real loop; the probe and
// the launcher nbs-director against stub systemctl and tmux (the unit template's path given by the test).
// Prerequisite: bash, git, node. Changes nothing outside the scratch folder.
// Run: node --test ops/lib/nbs-director-service.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanStopServiceScript, parseServiceStopped, parseVmProbe, parseWrappedUp, planStartVm, vmProbeScript } from "./nbs-vm-plan.mjs";
import { symlinkSync } from "node:fs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-director-service-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

// The unit is active while $HOME/loop.pid names a live process, or as $HOME/unit-state says; disable --now ends it.
const SYSTEMCTL = `#!/bin/bash
echo "XDG_RUNTIME_DIR=\${XDG_RUNTIME_DIR:-} $*" >> "$HOME/systemctl.calls"
active() { if [ -f "$HOME/loop.pid" ]; then kill -0 "$(cat "$HOME/loop.pid")" 2>/dev/null; else [ "$(cat "$HOME/unit-state" 2>/dev/null)" = active ]; fi; }
case "$*" in
  *" show "*"UnitFileState"*) if active; then echo ActiveState=active; else echo ActiveState=inactive; fi; echo "UnitFileState=$(cat "$HOME/unit-file" 2>/dev/null || echo disabled)";;
  *" show "*"-p ActiveState"*) if active; then echo active; else echo inactive; fi;;
  *"disable --now"*) if [ -f "$HOME/disable-fails" ]; then echo enabled > "$HOME/unit-file"; exit 1; fi
                     echo inactive > "$HOME/unit-state"; echo disabled > "$HOME/unit-file"; if [ -f "$HOME/loop.pid" ]; then kill "$(cat "$HOME/loop.pid")" 2>/dev/null; fi;;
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
  assert.equal(parseServiceStopped(result.stdout), true);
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

test("CMD-R15 (review): a disable that fails is said: the service is not reported stopped", () => {
  const home = makeHome("disable-fails", "active");
  writeFileSync(join(home, "disable-fails"), "");
  const result = runStop(home, 1);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseServiceStopped(result.stdout), false);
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

// The probe, run by bash: the director's state from the unit on a VM with the service, from tmux otherwise.
const PROBE_SYSTEMCTL = `#!/bin/bash
echo "XDG_RUNTIME_DIR=\${XDG_RUNTIME_DIR:-} $*" >> "$HOME/systemctl.calls"
if [ "$1" = --user ] && [[ "$*" == *"-p ActiveState"* ]]; then cat "$HOME/unit-state"; fi
if [ "$1" = --user ] && [ "$2" = is-enabled ]; then cat "$HOME/unit-file" 2>/dev/null || echo disabled; fi
exit 0
`;
const TMUX = `#!/bin/bash
echo "$*" >> "$HOME/tmux.calls"
[ "$1" = has-session ] && exit "$(cat "$HOME/tmux-has" 2>/dev/null || echo 1)"
exit 0
`;
const probeHome = (name, { state, template }) => {
  const home = join(scratch, name);
  mkdirSync(join(home, "bin"), { recursive: true });
  writeFileSync(join(home, "bin", "systemctl"), PROBE_SYSTEMCTL, { mode: 0o755 });
  writeFileSync(join(home, "bin", "tmux"), TMUX, { mode: 0o755 });
  if (state) writeFileSync(join(home, "unit-state"), `${state}\n`);
  if (template) writeFileSync(join(home, "template.service"), "[Service]\n");
  return home;
};
const runProbe = (home, unitTemplate) =>
  spawnSync("bash", ["-c", vmProbeScript("shop", { unitTemplate })], { encoding: "utf8", env: env(home), timeout: 30_000 });

test("CMD-R15: the probe on a VM with the service: the director runs while its unit is active, activating or deactivating; tmux not asked", () => {
  for (const [state, running] of [["active", true], ["activating", true], ["deactivating", true], ["inactive", false], ["failed", false]]) {
    const home = probeHome(`probe-${state}`, { state, template: true });
    const result = runProbe(home, join(home, "template.service"));
    assert.equal(result.status, 0, result.stderr);
    const facts = parseVmProbe(result.stdout);
    assert.equal(facts.ok, true, result.stdout);
    assert.equal(facts.value.service, true);
    assert.equal(facts.value.director, running, `${state}: ${result.stdout}`);
    assert.equal(facts.value.enabled ?? false, false, "not enabled");
    assert.equal(existsSync(join(home, "tmux.calls")), false, "tmux not asked");
    const userCalls = calls(home).split("\n").filter((line) => line.includes(" --user "));
    assert.ok(userCalls.length > 0);
    for (const line of userCalls) assert.ok(line.startsWith(`XDG_RUNTIME_DIR=/run/user/${uid} `), line);
  }
});

test("CMD-R15: the probe on a VM without the service asks tmux, as before", () => {
  const home = probeHome("probe-tmux", {});
  writeFileSync(join(home, "tmux-has"), "0");
  const result = runProbe(home, join(home, "no-such.service"));
  const facts = parseVmProbe(result.stdout);
  assert.equal(facts.value.service ?? false, false);
  assert.equal(facts.value.director, true);
  assert.match(readFileSync(join(home, "tmux.calls"), "utf8"), /has-session -t =director-shop/);
});

test("CMD-R15: the probe's default unit template is the image's", () => {
  assert.match(vmProbeScript("shop"), /test -f \/etc\/systemd\/user\/nbs-director@\.service/);
});

// The launcher nbs-director (VM-D8): on a VM with the service it starts nothing.
const launcher = new URL("../../skills/director/nbs-director", import.meta.url).pathname;
const launcherHome = (name, template) => {
  const home = probeHome(name, { state: "active", template });
  mkdirSync(join(home, "shop", ".git"), { recursive: true });
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  writeFileSync(join(home, "director", "shop", "goals.md"), "# Goals\n");
  writeFileSync(join(home, "bin", "claude"), `#!/bin/bash\necho started >> "$HOME/claude.calls"\n`, { mode: 0o755 });
  return home;
};
const FLAGS_HELPER = new URL("../../skills/director/director-flags.mjs", import.meta.url).pathname;
const directorEnv = (home) => ({ ...env(home), NBS_NODE: process.execPath, NBS_DIRECTOR_FLAGS: FLAGS_HELPER });
const runLauncher = (home, template) =>
  spawnSync("bash", [launcher, "shop"], { encoding: "utf8", env: { ...directorEnv(home), NBS_DIRECTOR_UNIT_TEMPLATE: template }, timeout: 30_000 });

test("CMD-R15: nbs-director on a VM with the service starts nothing: it shows the unit and how to follow it", () => {
  const home = launcherHome("launcher-service", true);
  const result = runLauncher(home, join(home, "template.service"));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /journalctl --user -fu nbs-director@shop/);
  assert.match(calls(home), /--user .*nbs-director@shop/);
  assert.equal(existsSync(join(home, "tmux.calls")), false, "no tmux session");
  assert.equal(existsSync(join(home, "claude.calls")), false, "no claude");
});

test("CMD-R15: nbs-director on a VM without the service starts the tmux director, as before", () => {
  const home = launcherHome("launcher-tmux", false);
  const result = runLauncher(home, join(home, "no-such.service"));
  assert.equal(result.status, 0, result.stderr);
  const tmux = readFileSync(join(home, "tmux.calls"), "utf8");
  assert.match(tmux, /new-session -d -s director-shop/);
  assert.match(tmux, /send-keys -t =director-shop: claude --model 'opus' --effort 'medium' '\/loop \/director' Enter/, "AGC-R9: the director's defaults");
});

test("CMD-R15 (review): the probe says the service is enabled", () => {
  const home = probeHome("probe-enabled", { state: "inactive", template: true });
  writeFileSync(join(home, "unit-file"), "enabled\n");
  const facts = parseVmProbe(runProbe(home, join(home, "template.service")).stdout);
  assert.equal(facts.value.director, false);
  assert.equal(facts.value.enabled, true);
});

// AGC-R9: the typed line, run by bash as the pane's shell would, in the checkout: the arguments claude gets.
const typedLine = (home) => readFileSync(join(home, "tmux.calls"), "utf8").split("\n").find((line) => line.includes("send-keys")).replace(/^.*send-keys -t =director-shop: /, "").replace(/ Enter$/, "");
const argsOf = (home, line) => {
  writeFileSync(join(home, "bin", "claude"), `#!/bin/bash\nprintf '%s\\n' "$@" > "$HOME/claude.args"\n`, { mode: 0o755 });
  const ran = spawnSync("bash", ["-c", line], { cwd: join(home, "shop"), encoding: "utf8", env: env(home) });
  assert.equal(ran.status, 0, ran.stderr);
  return readFileSync(join(home, "claude.args"), "utf8").trim().split("\n");
};

test("AGC-R9: nbs-director types claude with the director's model and effort from settings.json, reaching claude as written", () => {
  const home = launcherHome("launcher-flags", false);
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ directorModel: "claude-opus-5-5[1m]", directorEffort: "high", taskModel: "haiku" }));
  // A file the unquoted pattern would match: the shell must not put it in the model's place.
  writeFileSync(join(home, "shop", "claude-opus-5-51"), "");
  const result = runLauncher(home, join(home, "no-such.service"));
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(argsOf(home, typedLine(home)), ["--model", "claude-opus-5-5[1m]", "--effort", "high", "/loop /director"]);
});

test("AGC-R9, DIR-D9: nbs-director with invalid settings stops with the reason: no session, no claude", () => {
  const home = launcherHome("launcher-bad", false);
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ directorEffort: "huge" }));
  const result = runLauncher(home, join(home, "no-such.service"));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /directorEffort/);
  // Asking whether one runs (to rejoin it) is fine; making a session or typing into one is not.
  const tmux = existsSync(join(home, "tmux.calls")) ? readFileSync(join(home, "tmux.calls"), "utf8") : "";
  assert.doesNotMatch(tmux, /new-session|send-keys/, "no tmux session");
  assert.equal(existsSync(join(home, "claude.calls")), false, "no claude");
});

// The host's nbs start / nbs director start script, run by bash in a home like the VM's (the helper where the image
// puts it, linked to this repo's).
const shop = { name: "shop", vm: { memoryGiB: 4 } };
const startScript = () => planStartVm(shop, { repo: true, goals: true, director: false, branch: "main", clean: true, branches: [] }).actions.find((action) => action.type === "startDirector").script;
const startHome = (name, { helper = true, settings } = {}) => {
  const home = launcherHome(name, false);
  if (helper) {
    mkdirSync(join(home, ".claude", "skills", "director"), { recursive: true });
    symlinkSync(FLAGS_HELPER, join(home, ".claude", "skills", "director", "director-flags.mjs"));
  }
  if (settings) writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify(settings));
  return home;
};
const runStart = (home) => spawnSync("bash", ["-c", startScript()], { encoding: "utf8", env: { ...env(home), NBS_NODE: process.execPath }, timeout: 30_000 });

test("AGC-R9: nbs start types claude with the director's flags from the VM's settings.json", () => {
  const home = startHome("start-flags", { settings: { directorModel: "fable", directorEffort: "xhigh" } });
  const result = runStart(home);
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(join(home, "tmux.calls"), "utf8"), /new-session -d -s director-shop/);
  assert.deepEqual(argsOf(home, typedLine(home)), ["--model", "fable", "--effort", "xhigh", "/loop /director"]);
});

test("AGC-R9, DIR-D9: nbs start with invalid settings stops before the session is made", () => {
  const home = startHome("start-bad", { settings: { taskEffort: 7 } });
  const result = runStart(home);
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /taskEffort/);
  assert.equal(existsSync(join(home, "tmux.calls")), false, "no tmux session");
});

test("AGC-R9: nbs start in an older VM without the helper starts the director on the account's defaults, and says so", () => {
  const home = startHome("start-old", { helper: false, settings: { directorModel: "fable" } });
  const result = runStart(home);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no director-flags\.mjs/);
  assert.deepEqual(argsOf(home, typedLine(home)), ["/loop /director"]);
});

test("AGC-R9: without the test overrides, both launchers run the image's Node and helper, never the PATH's node", () => {
  const text = readFileSync(launcher, "utf8");
  assert.ok(text.includes("${NBS_NODE:-/opt/nbs/node/bin/node}"), "nbs-director's Node");
  assert.ok(text.includes("${NBS_DIRECTOR_FLAGS:-$HOME/.claude/skills/director/director-flags.mjs}"), "nbs-director's helper");
  assert.ok(startScript().includes("${NBS_NODE:-/opt/nbs/node/bin/node}"), "nbs start's Node");
  assert.ok(startScript().includes("~/.claude/skills/director/director-flags.mjs"), "nbs start's helper");
});

test("AGC-R9: a running director is rejoined even when settings.json has since become invalid: no flags needed to attach", () => {
  const home = launcherHome("launcher-rejoin-bad", false);
  writeFileSync(join(home, "tmux-has"), "0");
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ directorEffort: "huge" }));
  const result = runLauncher(home, join(home, "no-such.service"));
  assert.equal(result.status, 0, result.stderr);
  const tmux = readFileSync(join(home, "tmux.calls"), "utf8");
  assert.match(tmux, /^(attach|switch-client) -t director-shop$/m);
  assert.doesNotMatch(tmux, /new-session|send-keys/);
});

test("AGC-R9, DIR-D9: nbs start on a VM with the loop service refuses invalid settings before enabling it", () => {
  const home = startHome("start-service-bad", { settings: { directorModel: "-x" } });
  writeFileSync(join(home, "template.service"), "[Service]\n");
  const script = planStartVm(shop, { repo: true, goals: true, director: false, branch: "main", clean: true, branches: [], service: true }).actions.find((action) => action.type === "startDirector").script;
  const result = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...env(home), NBS_NODE: process.execPath }, timeout: 30_000 });
  assert.notEqual(result.status, 0);
  assert.match(`${result.stdout}${result.stderr}`, /directorModel/);
  const systemctl = existsSync(join(home, "systemctl.calls")) ? readFileSync(join(home, "systemctl.calls"), "utf8") : "";
  assert.doesNotMatch(systemctl, /enable/, "the service never enabled");
  // Valid settings: enabled as before.
  writeFileSync(join(home, "director", "shop", "settings.json"), JSON.stringify({ directorModel: "opus" }));
  const ok = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...env(home), NBS_NODE: process.execPath }, timeout: 30_000 });
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(readFileSync(join(home, "systemctl.calls"), "utf8"), /--user enable --now nbs-director@shop\.service/);
});

test("AGC-R9: nbs start on an older VM with the loop service and no helper enables it, saying the new keys need a newer image", () => {
  const home = startHome("start-service-old", { helper: false });
  const script = planStartVm(shop, { repo: true, goals: true, director: false, branch: "main", clean: true, branches: [], service: true }).actions.find((action) => action.type === "startDirector").script;
  const result = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...env(home), NBS_NODE: process.execPath }, timeout: 30_000 });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /no director-flags\.mjs.*need a newer image/);
  assert.match(readFileSync(join(home, "systemctl.calls"), "utf8"), /--user enable --now nbs-director@shop\.service/);
});
