// Integration test of nbs ui serve (spec docs/specs/RMT-remote-interface.md, RMT-R3): the command's run with a stand-in
// `tailscale` first in the PATH, which keeps its Serve configuration in a file of a scratch folder and notes each call, and a stand-in `sudo` that notes it was called.
// Nothing here joins a tailnet or runs the real tailscale.
// Prerequisite: node. Run: node --test ops/lib/ui-serve.integration.ts
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { run } from "./commands/ui.ts";

const NAME = "box.tail1234.ts.net";
const TARGET = "http://127.8.7.38:8738";
const ON = `serve --bg --https=443 ${TARGET}`;
const config = { hostName: "secret-host", projects: [], ui: { remote: { name: NAME, logins: ["me@example.com"] } } };
const scratch = mkdtempSync(join(tmpdir(), "nbs-ui-serve-"));
const bin = join(scratch, "bin");
const pathBefore = process.env.PATH;
const file = (name: string) => join(scratch, name);

const STAND_IN = `#!${process.execPath}
const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs");
const at = (name) => ${JSON.stringify(scratch)} + "/" + name;
const args = process.argv.slice(2).join(" ");
appendFileSync(at("calls"), args + "\\n");
const answer = { "status --json": "status.json", "serve status --json": "serve.json", "debug prefs": "prefs.json" }[args];
// No process.exit here: it would cut a long answer short.
if (answer) { process.stdout.write(readFileSync(at(answer), "utf8")); return; }
if (existsSync(at("refuses"))) { console.error("Access denied: serve config denied"); process.exit(1); }
if (existsSync(at("ignores"))) process.exit(0);
writeFileSync(at("serve.json"), args.endsWith(" off") ? "{}" : JSON.stringify({ TCP: { 443: { HTTPS: true } }, Web: { "${NAME}:443": { Handlers: { "/": { Proxy: process.argv.at(-1) } } } } }));
`;

before(() => {
  mkdirSync(bin);
  writeFileSync(join(bin, "tailscale"), STAND_IN);
  chmodSync(join(bin, "tailscale"), 0o755);
  writeFileSync(join(bin, "sudo"), `#!/bin/sh\necho "sudo $*" >> '${file("calls")}'\nexit 1\n`);
  chmodSync(join(bin, "sudo"), 0o755);
});
beforeEach(() => {
  process.env.PATH = `${bin}:${pathBefore}`;
  for (const name of ["calls", "refuses", "ignores"]) rmSync(file(name), { force: true });
  writeFileSync(file("status.json"), JSON.stringify({ BackendState: "Running", Self: { DNSName: `${NAME}.` } }));
  writeFileSync(file("serve.json"), "{}");
  writeFileSync(file("prefs.json"), JSON.stringify({ OperatorUser: userInfo().username }));
});
after(() => {
  process.env.PATH = pathBefore;
  rmSync(scratch, { recursive: true, force: true });
});

const serve = async ({ off = false, dryRun = false } = {}, given: object = config) => {
  const out: string[] = [];
  const errors: string[] = [];
  const status = await run({ config: given as typeof config, commandLine: { command: "ui", action: "serve", off }, say: (line) => out.push(line), complain: (line) => errors.push(line), hostName: "secret-host", dryRun });
  return { status, text: out.join("\n"), errors: errors.join("\n") };
};
const changes = () => (existsSync(file("calls")) ? readFileSync(file("calls"), "utf8").trim().split("\n") : []).filter((call) => !["status --json", "serve status --json", "debug prefs"].includes(call));

test("RMT-R3: nbs ui serve sets the entry up once, --off removes it once, a dry run changes nothing", async () => {
  const dry = await serve({ dryRun: true });
  assert.equal(dry.status, 0, dry.errors);
  assert.ok(dry.text.includes(`tailscale ${ON}`), dry.text);
  assert.deepEqual(changes(), []);
  const first = await serve();
  assert.equal(first.status, 0, first.errors);
  assert.ok(first.text.includes(`https://${NAME}/`), first.text);
  const second = await serve();
  assert.equal(second.status, 0, second.errors);
  assert.deepEqual(changes(), [ON]);
  const dryOff = await serve({ off: true, dryRun: true });
  assert.equal(dryOff.status, 0, dryOff.errors);
  assert.ok(dryOff.text.includes("tailscale serve --https=443 --set-path=/ off"), dryOff.text);
  assert.deepEqual(changes(), [ON]);
  // RMT-D26: taken off with remote access already gone from the host's file.
  assert.equal((await serve({ off: true }, { ...config, ui: undefined })).status, 0);
  assert.equal((await serve({ off: true })).status, 0);
  assert.deepEqual(changes(), [ON, "serve --https=443 --set-path=/ off"]);
});

test("RMT-R3: a stop prints its reason, runs nothing and ends with 1, in a dry run too", async () => {
  writeFileSync(file("prefs.json"), JSON.stringify({ OperatorUser: "" }));
  for (const dryRun of [false, true]) {
    const stopped = await serve({ dryRun });
    assert.equal(stopped.status, 1);
    assert.ok(stopped.errors.includes("sudo tailscale set --operator=$USER"), stopped.errors);
  }
  process.env.PATH = join(scratch, "empty");
  const missing = await serve();
  assert.equal(missing.status, 1);
  assert.match(missing.errors, /not installed/);
  assert.deepEqual(changes(), []);
});

test("RMT-R3: a tailnet of many devices is read whole, and a tailscale that can't be run isn't a missing one", async () => {
  writeFileSync(file("status.json"), JSON.stringify({ BackendState: "Running", Self: { DNSName: `${NAME}.` }, Peer: { other: { HostName: "x".repeat(2 * 1024 * 1024) } } }));
  const large = await serve({ dryRun: true });
  assert.equal(large.status, 0, large.errors);
  const notRunnable = join(scratch, "not-runnable");
  mkdirSync(notRunnable);
  writeFileSync(join(notRunnable, "tailscale"), "");
  chmodSync(join(notRunnable, "tailscale"), 0o644);
  process.env.PATH = notRunnable;
  const unusable = await serve({ dryRun: true });
  assert.equal(unusable.status, 1);
  assert.match(unusable.errors, /tailscale status --json failed/);
  assert.doesNotMatch(unusable.errors, /not installed/);
});

test("RMT-R3: a tailscale that refuses, or says yes and changes nothing, is an error", async () => {
  writeFileSync(file("refuses"), "");
  writeFileSync(file("prefs.json"), "unreadable");
  const refused = await serve();
  assert.equal(refused.status, 1);
  assert.ok(refused.errors.includes("sudo tailscale set --operator=$USER"), refused.errors);
  assert.deepEqual(changes(), [ON]);
  // The user is already the operator: the refusal has another cause, so the operator's line isn't printed.
  writeFileSync(file("prefs.json"), JSON.stringify({ OperatorUser: userInfo().username }));
  const operator = await serve();
  assert.equal(operator.status, 1);
  assert.ok(!operator.errors.includes("--operator"), operator.errors);
  assert.ok(operator.errors.includes(`sudo tailscale ${ON}`), operator.errors);
  rmSync(file("refuses"));
  writeFileSync(file("ignores"), "");
  const ignored = await serve();
  assert.equal(ignored.status, 1);
  assert.match(ignored.errors, /tailscale serve status/);
});
