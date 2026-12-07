// Test-host run of the director's loop service (spec docs/specs/DIR-director.md, Contracts, "The loop service";
// docs/specs/CMD-user-commands.md, CMD-R15): agent's real user manager runs the image's unit template, its Node and
// loop paths pointed at this checkout, for a throwaway project with an empty roadmap (no session, no gate, no claude).
// nbs's own scripts start it, probe it and stop it; a crash of the loop is restarted.
// The unit and the scripts get a scratch HOME (the loop's checkout, director's folder and logs are there, never in the
// real home: the loop writes a raw log). CHANGES THE SYSTEM (a user unit of agent, removed at the end): refuses to run without /etc/nbs/test-host (DEV-R6), or when a
// nbs-director@ template is already installed. Takes about 2 minutes (the restart waits RestartSec).
// Run: node --test ops/lib/nbs-director-service.testhost.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { cleanStopServiceScript, directorUnit, parseVmProbe, parseWrappedUp, planDirectorStartVm, UNIT_TEMPLATE, vmProbeScript } from "./nbs-vm-plan.mjs";
import { requireTestHost } from "./testhost-guard.mjs";

requireTestHost();

const project = { name: "nbs-th-svc", vm: { memoryGiB: 4 } };
const realHome = homedir();
const home = mkdtempSync(join(tmpdir(), "nbs-th-svc-"));
const unit = directorUnit(project.name);
const template = join(realHome, ".config", "systemd", "user", "nbs-director@.service");
const checkout = join(home, project.name);
const folder = join(home, "director", project.name);
const logs = join(home, ".agent-workflow", "logs", project.name);
const repo = new URL("../../", import.meta.url).pathname;

for (const taken of [template, UNIT_TEMPLATE]) {
  if (existsSync(taken)) throw new Error(`${taken} exists: this test-host run would change what isn't its own`);
}

const env = { ...process.env, HOME: home, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid()}` };
const run = (command, args) => spawnSync(command, args, { encoding: "utf8", env, timeout: 300_000 });
const systemctl = (...args) => run("systemctl", ["--user", ...args]);
const bash = (script) => run("bash", ["-c", script]);
const git = (cwd, ...args) => assert.equal(spawnSync("git", args, { cwd, encoding: "utf8" }).status, 0, `git ${args.join(" ")}`);
const state = () => systemctl("show", unit, "-p", "ActiveState", "--value").stdout.trim();
const mainPid = () => Number(systemctl("show", unit, "-p", "MainPID", "--value").stdout.trim());
const waitUntil = (condition, seconds, what) => {
  for (let index = 0; index < seconds * 4; index += 1) {
    if (condition()) return;
    spawnSync("sleep", ["0.25"]);
  }
  assert.fail(`timed out (${seconds} s): ${what}`);
};

after(() => {
  systemctl("disable", "--now", unit);
  systemctl("reset-failed", unit);
  rmSync(template, { force: true });
  systemctl("daemon-reload");
  rmSync(home, { recursive: true, force: true });
});

test("CMD-R15, DIR-R3: nbs's start enables and starts the loop's unit, which runs the loop in the checkout", () => {
  const text = readFileSync(join(repo, "skills/director/nbs-director@.service"), "utf8")
    .replace(/^ExecStart=.*$/m, `ExecStart=${process.execPath} ${repo}skills/director/director-loop.mjs %i`)
    .replace(/^Environment=PATH=\/opt\/nbs\/node\/bin:/m, `Environment=HOME=${home}\nEnvironment=PATH=${dirname(process.execPath)}:`)
    .replace(/^WorkingDirectory=.*$/m, `WorkingDirectory=${checkout}`);
  mkdirSync(dirname(template), { recursive: true });
  writeFileSync(template, text);
  assert.equal(systemctl("daemon-reload").status, 0);
  mkdirSync(checkout);
  git(checkout, "init", "-q", "-b", "main");
  git(checkout, "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-q", "--allow-empty", "-m", "init");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "goals.md"), "# Goals\n");
  writeFileSync(join(folder, "roadmap.md"), "");
  git(folder, "init", "-q", "-b", "main");
  git(folder, "config", "user.name", "director");
  git(folder, "config", "user.email", "director@nbs.invalid");
  git(folder, "add", ".");
  git(folder, "commit", "-q", "-m", "init");
  const start = planDirectorStartVm(project, { repo: true, goals: true, director: false, service: true }).actions[0];
  const started = bash(start.script);
  assert.equal(started.status, 0, started.stderr);
  waitUntil(() => state() === "active", 30, "the unit active");
  assert.equal(systemctl("is-enabled", unit).stdout.trim(), "enabled");
  waitUntil(() => existsSync(join(folder, ".nbs-loop.lock")), 30, "the loop's lock");
  assert.equal(readFileSync(`/proc/${mainPid()}/cwd/.git/HEAD`, "utf8").trim(), "ref: refs/heads/main", "in the checkout");
});

test("CMD-R15: the probe reads the running service", () => {
  const answer = bash(vmProbeScript(project.name, { unitTemplate: template }));
  const facts = parseVmProbe(answer.stdout);
  assert.equal(facts.ok, true, answer.stdout + answer.stderr);
  assert.equal(facts.value.service, true);
  assert.equal(facts.value.director, true);
});

test("DIR-R3: a crash of the loop is restarted by systemd a minute later", () => {
  const before = mainPid();
  assert.ok(before > 0);
  process.kill(before, "SIGKILL");
  waitUntil(() => state() !== "active" || mainPid() !== before, 10, "the crash seen");
  waitUntil(() => state() === "active" && mainPid() > 0 && mainPid() !== before, 90, "the restart");
  assert.ok(Number(systemctl("show", unit, "-p", "NRestarts", "--value").stdout.trim()) >= 1);
});

test("CMD-R15, DIR-R12: nbs's clean stop: the loop answers, its unit is disabled and stopped, the files removed", () => {
  const stopped = bash(cleanStopServiceScript(project.name, 120));
  assert.equal(stopped.status, 0, stopped.stderr);
  assert.equal(parseWrappedUp(stopped.stdout), true, stopped.stdout);
  assert.notEqual(state(), "active");
  assert.equal(systemctl("is-enabled", unit).stdout.trim(), "disabled");
  for (const file of [".nbs-stop-requested", ".nbs-wrapped-up", ".nbs-loop.lock"]) assert.equal(existsSync(join(folder, file)), false, file);
  assert.match(readFileSync(join(logs, "director", "loop.log"), "utf8"), /a stop was requested: wrapped up/, "the loop's log, in the scratch home");
  assert.equal(existsSync(join(realHome, project.name)) || existsSync(join(realHome, "director", project.name)), false, "nothing in the real home");
});
