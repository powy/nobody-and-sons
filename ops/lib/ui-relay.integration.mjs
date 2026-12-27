// Integration test of the relay between the interface's server and a command of its page (spec
// docs/specs/RMT-remote-interface.md, RMT-D13): real processes, a scratch folder. Prerequisite: node on the PATH.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runChild } from "./ui-server.mjs";

const RELAY = fileURLToPath(new URL("./ui-relay.mjs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-relay-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

const relayed = async (script, options = {}) => {
  const output = [];
  const result = await runChild({ command: process.execPath, args: [RELAY, process.execPath, "-e", script], onOutput: (text) => output.push(text), ...options });
  return { result, output: output.join("") };
};

test("RMT-D13, UI-R5: the relay passes the command's output on, both streams, with its exit status", async () => {
  const { result, output } = await relayed('console.log("out"); console.error("err"); process.exitCode = 3');
  assert.deepEqual(result, { status: 3, signal: null });
  assert.match(output, /out\n/);
  assert.match(output, /err\n/);
});

test("RMT-D13: a command goes on writing, and ends by itself, once the server reading it is gone", { timeout: 15000 }, async () => {
  const ended = join(scratch, "ended");
  const script = `let n = 0; const t = setInterval(() => { console.log(n); console.error(n); if (++n === 10) { clearInterval(t); require("node:fs").writeFileSync(${JSON.stringify(ended)}, ""); } }, 100)`;
  const child = spawn(process.execPath, [RELAY, process.execPath, "-e", script], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  await new Promise((resolve) => child.stdout.once("data", resolve));
  child.stdout.destroy();
  child.stderr.destroy();
  const status = await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(status, 0);
  assert.ok(existsSync(ended));
});

test("RMT-D13, UI-D9: a stop lets the command end in its own time, and says the signal that ended one", { timeout: 15000 }, async () => {
  const graceful = await relayed('process.on("SIGTERM", () => setTimeout(() => { console.log("cleaned up"); process.exit(0); }, 300)); setInterval(() => {}, 1000)', { timeoutMs: 700 });
  assert.match(graceful.output, /cleaned up/);
  assert.equal(graceful.result.status, 0);
  const killed = await relayed("setInterval(() => {}, 1000)", { timeoutMs: 700 });
  assert.equal(killed.result.signal, "SIGTERM");
});
