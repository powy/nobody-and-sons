// Integration test of the clean stop's review fixes (spec docs/specs/CMD-user-commands.md, CMD-R12, CMD-D14, CMD-D17):
// the real script, run by bash, against fake directors in a scratch tmux server (its own socket, ./test-tmux.mjs).
// Each fake gets its own HOME and marker files through its arguments. Prerequisite: bash, tmux, node.
// Changes nothing outside the scratch folder. Run: node --test ops/lib/nbs-director-stop.integration.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanStopScript, parseWrappedUp } from "./nbs-vm-plan.mjs";
import { runTmux, runTmuxScript, spawnTmuxScript } from "./test-tmux.mjs";

let scratch;
const socket = () => join(scratch, "sock");
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-director-stop-"));
});
after(() => {
  runTmux(["-S", socket(), "kill-server"], { PATH: process.env.PATH });
  rmSync(scratch, { recursive: true, force: true });
});

// A silent fake director that records a Ctrl-C (SIGINT) in its marker file, then exits.
const FAKE = `
const fs = require("fs");
process.on("SIGINT", () => { fs.writeFileSync(process.argv[2], "interrupted"); process.exit(130); });
process.stdin.resume();
setInterval(() => {}, 1000);
`;

const tmuxCommand = () => `tmux -S ${socket()}`;
const homeWith = (name, command) => {
  const home = join(scratch, name);
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  writeFileSync(join(home, "fake.js"), FAKE);
  const env = { PATH: process.env.PATH, HOME: home };
  // One session at a time: each test closes it; the session gets its own HOME (-e), not the server's.
  const started = runTmux(["-S", socket(), "new-session", "-d", "-s", "director-shop", "-e", `HOME=${home}`, "-c", home, command(home)], env);
  assert.equal(started.status, 0, started.stderr);
  return { home, env, marker: join(home, "interrupted") };
};
const fake = (home) => `exec node ${join(home, "fake.js")} ${join(home, "interrupted")}`;
const sessionThere = (env) => runTmux(["-S", socket(), "has-session", "-t", "=director-shop"], env).status === 0;

test("CMD-D17: the Ctrl-C after the wait reaches the director's pane (its process gets SIGINT)", () => {
  const { env, marker } = homeWith("sigint", fake);
  const result = runTmuxScript(cleanStopScript("shop", 2, { tmux: tmuxCommand() }), env, 120000);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), false, result.stdout);
  assert.ok(existsSync(marker), "the fake director got SIGINT");
  assert.equal(sessionThere(env), false);
});

test("CMD-R12 (review): a shell in the pane (Claude not running) skips the message and the wait: gone", () => {
  const { home, env } = homeWith("shell", () => "bash --norc --noprofile");
  const begun = Date.now();
  const result = runTmuxScript(cleanStopScript("shop", 60, { tmux: tmuxCommand() }), env, 120000);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), "gone", result.stdout);
  assert.ok(Date.now() - begun < 20000, "no 60 s wait");
  assert.equal(existsSync(join(home, "director", "shop", ".nbs-stop-requested")), false);
  assert.equal(sessionThere(env), false);
});

test("CMD-R12, CMD-D14 (review): when the host goes away, the script ends at its next heartbeat: Claude untouched, the request removed", async () => {
  const { home, env, marker } = homeWith("hangup", fake);
  const request = join(home, "director", "shop", ".nbs-stop-requested");
  const child = spawnTmuxScript(cleanStopScript("shop", 60, { tmux: tmuxCommand() }), env);
  const exited = new Promise((resolve) => child.on("exit", (code, signal) => resolve({ code, signal })));
  // The first heartbeat says the wait has begun; then the host's end of the pipe closes.
  await new Promise((resolve) => child.stdout.once("data", resolve));
  assert.ok(existsSync(request), "the request was written");
  child.stdout.destroy();
  const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
  const { code } = await exited;
  clearTimeout(timer);
  assert.notEqual(code, 0, "it ended on the closed pipe");
  assert.equal(existsSync(request), false, "the request is removed");
  assert.equal(sessionThere(env), true, "the director's session is left");
  assert.equal(existsSync(marker), false, "no Ctrl-C reached it");
  runTmux(["-S", socket(), "kill-session", "-t", "=director-shop"], env);
});
