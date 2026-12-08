// Integration test of nbs director stop's clean stop (spec docs/specs/CMD-user-commands.md, CMD-R12): the real
// script, run by bash, against a fake director in a tmux session of a scratch tmux server (its own socket, through ./test-tmux.mjs) and home.
// Prerequisite: bash, tmux, node. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cleanStopScript, parseWrappedUp } from "./nbs-vm-plan.mjs";
import { runTmux, runTmuxScript } from "./test-tmux.mjs";

let scratch;
const socket = () => join(scratch, "sock");
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-director-"));
});
after(() => {
  runTmux(["-S", socket(), "kill-server"], { PATH: process.env.PATH });
  rmSync(scratch, { recursive: true, force: true });
});

// A fake director: reads the lines typed into its pane; one asking it to wrap up gets the answer file (or none).
const FAKE = `
const fs = require("fs");
const answer = process.argv[2] === "answers";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (text) => {
  if (answer && /wrap up/i.test(text)) fs.writeFileSync(process.env.HOME + "/director/shop/.nbs-wrapped-up", new Date().toISOString());
});
setInterval(() => {}, 1000);
`;

const homeWith = (name, behaviour) => {
  const home = join(scratch, name);
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  writeFileSync(join(home, "fake-director.js"), FAKE);
  const env = { PATH: process.env.PATH, HOME: home };
  const started = runTmux(["-S", socket(), "new-session", "-d", "-s", "director-shop", "-c", home, `node ${join(home, "fake-director.js")} ${behaviour}`], env);
  assert.equal(started.status, 0, started.stderr);
  return { home, env };
};

const stopWith = (env, seconds) => runTmuxScript(cleanStopScript("shop", seconds, { tmux: `tmux -S ${socket()}` }), env, 120000);
const sessionThere = (env) => runTmux(["-S", socket(), "has-session", "-t", "=director-shop"], env).status === 0;

test("CMD-R12: a director that answers is stopped as soon as it has wrapped up; both files are removed", () => {
  const { home, env } = homeWith("answers", "answers");
  const begun = Date.now();
  const result = stopWith(env, 60);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), true, result.stdout);
  assert.ok(Date.now() - begun < 30000, "it didn't wait for the limit");
  assert.equal(sessionThere(env), false, "the session is closed");
  assert.equal(existsSync(join(home, "director", "shop", ".nbs-stop-requested")), false);
  assert.equal(existsSync(join(home, "director", "shop", ".nbs-wrapped-up")), false);
});

test("CMD-R12: an answer left by an earlier stop is not taken for this one: a silent director still waits for the limit", () => {
  const { home, env } = homeWith("leftover", "silent");
  writeFileSync(join(home, "director", "shop", ".nbs-wrapped-up"), "2026-01-01T00:00:00Z");
  const begun = Date.now();
  const result = stopWith(env, 3);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), false, result.stdout);
  assert.ok(Date.now() - begun >= 3000, "it waited");
  assert.equal(sessionThere(env), false);
});

test("CMD-R12: a director that doesn't answer is stopped anyway after the limit, and the script says so", () => {
  const { home, env } = homeWith("silent", "silent");
  const result = stopWith(env, 3);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(parseWrappedUp(result.stdout), false, result.stdout);
  assert.equal(sessionThere(env), false, "Ctrl-C and the session closed");
  assert.equal(existsSync(join(home, "director", "shop", ".nbs-stop-requested")), false);
});
