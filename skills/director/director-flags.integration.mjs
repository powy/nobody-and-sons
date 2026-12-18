// Integration (AGC-R9): director-flags.mjs prints the director role's claude flags from a project's settings.json.
// Prerequisite: node. Run: node --test skills/director/director-flags.integration.mjs
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = fileURLToPath(new URL("./director-flags.mjs", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nbs-director-flags-"));
after(() => rmSync(scratch, { recursive: true, force: true }));
const run = (name, settings, project = "shop") => {
  const home = join(scratch, name);
  mkdirSync(join(home, "director", "shop"), { recursive: true });
  if (settings !== undefined) writeFileSync(join(home, "director", "shop", "settings.json"), settings);
  return spawnSync(process.execPath, [SCRIPT, project], { encoding: "utf8", env: { PATH: process.env.PATH, HOME: home } });
};

test("AGC-R9: no settings.json: the director's defaults, on one line", () => {
  const result = run("none");
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, "--model 'opus' --effort 'high'\n");
});

test("AGC-R9: the director role's keys of settings.json; the task role's never", () => {
  const result = run("set", JSON.stringify({ directorModel: "fable", directorEffort: "xhigh", taskModel: "sonnet" }));
  assert.equal(result.stdout, "--model 'fable' --effort 'xhigh'\n", "quoted: the launchers type the line into a shell");
});

test("AGC-R9, DIR-D9: invalid settings stop with the reason, printing no flag", () => {
  const result = run("bad", JSON.stringify({ directorEffort: "huge" }));
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /directorEffort/);
});

test("AGC-R9: a project name that isn't plain is refused", () => {
  const result = run("name", undefined, "../shop");
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, "");
});

test("CHK-R3: without fullCheckCommand a start says so on stderr; with it, nothing", () => {
  assert.match(run("unset", JSON.stringify({})).stderr, /fullCheckCommand is not set/);
  assert.equal(run("set-full", JSON.stringify({ fullCheckCommand: "true" })).stderr, "");
});
