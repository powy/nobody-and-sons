// Test-host run of the interface's service (spec docs/specs/RMT-remote-interface.md, RMT-R1, RMT-Q8, RMT-Q15, RMT-D13):
// the real step installs nbs-ui.service and nbs-ui.socket for agent's user manager, from a scratch checkout whose nbs
// is a stub that takes its time, with that checkout as the installed engine. CHANGES THE SYSTEM (two user units and the
// link /opt/nbs/engine, removed at the end): refuses to run without /etc/nbs/test-host (DEV-R6), or when one of them
// is already there. Needs sudo without a password, and /opt/nbs/node. Takes about 3 minutes (the service checks a
// refused checkout again every minute).
// Run: node --test ops/lib/ui-service.testhost.ts
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINE_LINK } from "./layout.mjs";
import { requireTestHost } from "./testhost-guard.mjs";
import { uiUnitPaths } from "./ui-service-plan.ts";

requireTestHost();

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const HOST = "nbs-nobody-and-sons";
const ORIGIN = "http://127.8.7.38:8738";
const scratch = mkdtempSync(join(tmpdir(), "nbs-th-ui-"));
const checkout = join(scratch, "checkout");
const state = join(scratch, "state");
const ended = join(scratch, "ended");
const paths = uiUnitPaths({}, homedir());
const there = (path: string) => lstatSync(path, { throwIfNoEntry: false }) !== undefined;
for (const taken of [paths.service, paths.socket, ENGINE_LINK]) if (there(taken)) throw new Error(`${taken} exists: this test-host run would change what isn't its own`);

const env = { ...process.env, XDG_STATE_HOME: state, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}` };
const run = (command: string, ...args: string[]) => spawnSync(command, args, { encoding: "utf8", env, cwd: checkout, timeout: 120_000 });
const ok = (command: string, ...args: string[]) => {
  const result = run(command, ...args);
  assert.equal(result.status, 0, `${command} ${args.join(" ")}: ${result.stdout}${result.stderr}`);
  return result.stdout;
};
const systemctl = (...args: string[]) => run("systemctl", "--user", ...args).stdout.trim();
const mainPid = () => Number(systemctl("show", "nbs-ui.service", "-p", "MainPID", "--value"));
const step = (...args: string[]) => run(process.execPath, "ops/ui-service.mjs", "--host", HOST, ...args);
const nbsUi = (...args: string[]) => run(process.execPath, join(REPO, "ops/nbs.mjs"), "ui", "--host", HOST, ...args);
const linkOf = (result: { stdout: string }) => result.stdout.match(/http:\S+\?key=\S+/)?.[0] ?? "";
const waitUntil = (condition: () => boolean, seconds: number, what: string) => {
  for (let index = 0; index < seconds * 4; index += 1) {
    if (condition()) return;
    spawnSync("sleep", ["0.25"]);
  }
  assert.fail(`timed out (${seconds} s): ${what}\n${systemctl("status", "nbs-ui.service", "nbs-ui.socket")}`);
};
const status = async (path = "/", options: RequestInit = {}) => (await fetch(`${ORIGIN}${path}`, { redirect: "manual", headers: { connection: "close" }, ...options })).status;
const login = async (link: string) => {
  const answer = await fetch(link, { redirect: "manual" });
  assert.equal(answer.status, 303);
  const cookie = answer.headers.get("set-cookie")?.split(";")[0] ?? "";
  const page = await fetch(`${ORIGIN}/`, { headers: { cookie } });
  assert.equal(page.status, 200);
  return { cookie, token: (await page.text()).match(/name="token" value="([^"]+)"/)?.[1] ?? "" };
};
const post = ({ cookie, token }: { cookie: string; token: string }) => fetch(`${ORIGIN}/run`, { method: "POST", headers: { cookie }, body: new URLSearchParams({ action: "start", target: "sample", token }) });
/** RMT-Q15: nobody else can listen where the interface does. */
const assertPortHeld = () => assert.equal(run(process.execPath, "-e", 'require("net").createServer().on("error", (e) => process.exit(e.code === "EADDRINUSE" ? 7 : 1)).listen(8738, "127.8.7.38", () => process.exit(0))').status, 7, "the port is held");

after(() => {
  systemctl("disable", "nbs-ui.service", "nbs-ui.socket");
  systemctl("kill", "--signal=SIGKILL", "nbs-ui.service");
  systemctl("stop", "nbs-ui.service", "nbs-ui.socket");
  for (const path of [paths.service, paths.socket]) rmSync(path, { force: true });
  systemctl("daemon-reload");
  systemctl("reset-failed", "nbs-ui.service", "nbs-ui.socket");
  spawnSync("sudo", ["-n", "rm", "-f", ENGINE_LINK]);
  rmSync(scratch, { recursive: true, force: true });
});

test("RMT-R1: the step installs and starts the service; a second run changes nothing; nbs ui prints a link that opens it", async () => {
  mkdirSync(checkout);
  for (const part of ["ops", "config", "package.json"]) cpSync(join(REPO, part), join(checkout, part), { recursive: true });
  writeFileSync(join(checkout, "ops/nbs.mjs"), `import { writeFileSync } from "node:fs";\nconst ticking = setInterval(() => console.log("working"), 1000);\nsetTimeout(() => {\n  clearInterval(ticking);\n  writeFileSync(${JSON.stringify(ended)}, "ended");\n}, 20000);\n`);
  ok("git", "init", "-q", "-b", "main");
  ok("git", "add", ".");
  ok("git", "-c", "user.name=t", "-c", "user.email=t@t.invalid", "commit", "-q", "-m", "init");
  ok("git", "update-ref", "refs/remotes/origin/main", "HEAD");
  ok("sudo", "-n", "ln", "-s", checkout, ENGINE_LINK);
  const planned = step("--dry-run");
  assert.equal(planned.status, 0, planned.stdout + planned.stderr);
  assert.equal(there(paths.service), false, "the dry run writes nothing");
  const installed = step();
  assert.equal(installed.status, 0, installed.stdout + installed.stderr);
  assert.equal(systemctl("is-enabled", "nbs-ui.service", "nbs-ui.socket"), "enabled\nenabled");
  const shown = nbsUi();
  assert.equal(shown.status, 0, shown.stderr);
  await login(linkOf(shown));
  assert.match(step().stdout, /Nothing to do/);
});

test("RMT-R1: nbs ui --foreground is refused in one line while the service holds the port", () => {
  const refused = nbsUi("--foreground");
  assert.equal(refused.status, 1);
  const lines = refused.stderr.split("\n").filter((line) => line.startsWith("nbs ui: "));
  assert.equal(lines.length, 1, refused.stderr);
  assert.match(lines[0], /service/);
  assert.doesNotMatch(refused.stderr, /\n\s+at /);
});

test("RMT-R1, RMT-D13, UI-D10: a command outlives a crash of the service, and still counts as the one running after its restart", { timeout: 120_000 }, async () => {
  const before = linkOf(nbsUi());
  const session = await login(before);
  const answer = await post(session);
  assert.equal(answer.status, 200);
  const crashed = mainPid();
  process.kill(crashed, "SIGKILL");
  await answer.text().catch(() => "");
  assertPortHeld();
  waitUntil(() => mainPid() > 0 && mainPid() !== crashed, 20, "the restart");
  const link = linkOf(nbsUi());
  assert.notEqual(link, before, "a new secret");
  assert.equal(await status(new URL(before).pathname + new URL(before).search), 401, "the old link is dead");
  const next = await login(link);
  assert.equal((await post(next)).status, 409, "one at a time across the restart");
  waitUntil(() => existsSync(ended), 40, "the command to end by itself");
  rmSync(ended);
});

test("RMT-D13: a restart waits for the command running, which ends by itself; the port stays held", { timeout: 120_000 }, async () => {
  const session = await login(linkOf(nbsUi()));
  const stopped = mainPid();
  const answer = await post(session);
  systemctl("restart", "--no-block", "nbs-ui.service");
  assertPortHeld();
  assert.match(await answer.text(), /exited with 0/);
  assert.ok(existsSync(ended));
  rmSync(ended);
  waitUntil(() => mainPid() > 0 && mainPid() !== stopped, 20, "the restart");
  assert.equal(nbsUi().status, 0);
});

test("RMT-R1: the step restarts the service when the host's file changed, never under a command, and without waiting", { timeout: 120_000 }, async () => {
  const link = linkOf(nbsUi());
  const running = mainPid();
  const answer = await post(await login(link));
  const file = join(checkout, "config/hosts", `${HOST}.json`);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), vm: { memoryGiB: 3 } }));
  const putOff = step();
  assert.equal(putOff.status, 0, putOff.stderr);
  assert.match(putOff.stdout, /nbs factory update again/);
  assert.equal(mainPid(), running);
  await answer.text();
  rmSync(ended);
  const bin = join(scratch, "bin");
  const calls = join(scratch, "calls");
  mkdirSync(bin);
  writeFileSync(join(bin, "systemctl"), `#!/bin/sh\necho "$*" >> ${calls}\nexec /usr/bin/systemctl "$@"\n`, { mode: 0o755 });
  const restarted = spawnSync(process.execPath, ["ops/ui-service.mjs", "--host", HOST], { encoding: "utf8", cwd: checkout, env: { ...env, PATH: `${bin}:${process.env.PATH}` } });
  assert.equal(restarted.status, 0, restarted.stdout + restarted.stderr);
  assert.ok(readFileSync(calls, "utf8").split("\n").some((line) => line.includes("restart") && line.includes("--no-block")));
  waitUntil(() => mainPid() > 0 && mainPid() !== running, 20, "the restart");
  const next = linkOf(nbsUi());
  assert.ok(next && next !== link, "a new link");
  assert.match(step().stdout, /Nothing to do/);
});

test("RMT-Q15: repeated crashes under connections free the port at no time, and don't end the service", { timeout: 180_000 }, () => {
  const limits = systemctl("show", "nbs-ui.service", "nbs-ui.socket", "-p", "StartLimitIntervalUSec", "-p", "TriggerLimitIntervalUSec");
  assert.equal(limits.match(/StartLimitIntervalUSec=0$/gm)?.length, 2, limits);
  assert.match(limits, /^TriggerLimitIntervalUSec=0$/m);
  const knocking = spawn(process.execPath, ["-e", 'setInterval(() => { const s = require("net").connect(8738, "127.8.7.38"); s.on("error", () => {}); setTimeout(() => s.destroy(), 500); }, 20)'], { stdio: "ignore" });
  try {
    crashRepeatedly();
  } finally {
    knocking.kill("SIGKILL");
  }
  assert.equal(systemctl("is-active", "nbs-ui.socket"), "active");
  assert.equal(nbsUi().status, 0);
});

const crashRepeatedly = () => {
  for (let index = 0; index < 7; index += 1) {
    const pid = mainPid();
    process.kill(pid, "SIGKILL");
    waitUntil(() => {
      assertPortHeld();
      return mainPid() > 0 && mainPid() !== pid;
    }, 20, `restart ${index + 1}`);
  }
};

test("RMT-Q8, RMT-Q15: a changed checkout is refused by the step and the service, the port held; put right, it is served again", { timeout: 180_000 }, async () => {
  const file = join(checkout, "ops/prune.mjs");
  const original = readFileSync(file, "utf8");
  writeFileSync(file, `${original}// changed\n`);
  const refused = step();
  assert.equal(refused.status, 1);
  assert.match(refused.stdout, /ops\/prune\.mjs/);
  systemctl("restart", "nbs-ui.service");
  waitUntil(() => /ops\/prune\.mjs/.test(nbsUi().stderr), 20, "nbs ui names the refusal");
  assert.equal(await status(), 503);
  assertPortHeld();
  writeFileSync(file, original);
  waitUntil(() => nbsUi().status === 0, 90, "the checkout accepted again");
  assert.equal(await status(), 401);
});
