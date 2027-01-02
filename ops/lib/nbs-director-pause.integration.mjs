// Integration (ROL-R18): the scripts of nbs director pause|resume and the probe that reads the pause, run by bash on a
// scratch home as in the VM. Prerequisite: bash, git. Changes nothing outside the scratch folder.
// Run: node --test ops/lib/nbs-director-pause.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseVmProbe, planDirectorPauseVm, planDirectorResumeVm, vmProbeScript } from "./nbs-vm-plan.mjs";

const scratch = mkdtempSync(join(tmpdir(), "nbs-director-pause-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const shop = { name: "shop" };
const bash = (home, script) => {
  const result = spawnSync("bash", ["-c", script], { encoding: "utf8", env: { PATH: "/usr/bin:/bin", HOME: home } });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
/** A VM's home: a checkout, the director's folder under git without nbs's exclude, and the loop's files when `knows`. */
const makeHome = (name, { knows = true } = {}) => {
  const home = join(scratch, name);
  const folder = join(home, "director", "shop");
  mkdirSync(join(home, "shop", ".git"), { recursive: true });
  mkdirSync(folder, { recursive: true });
  bash(home, `git init -q ${folder}`);
  if (knows) {
    const lib = join(home, ".claude", "skills", "director", "lib");
    mkdirSync(lib, { recursive: true });
    writeFileSync(join(lib, "pause.mjs"), "");
  }
  return { home, folder, request: join(folder, ".nbs-pause-requested") };
};
const probe = (home) => {
  const facts = parseVmProbe(bash(home, vmProbeScript("shop", { unitTemplate: join(home, "no-such.service") })));
  assert.equal(facts.ok, true, facts.error);
  return facts.value;
};
const scriptOf = (plan) => plan.actions[0].script;

test("ROL-R18: a pause is read back with its date, kept by a second one, and gone after the resume; git never sees it", () => {
  const { home, folder, request } = makeHome("round-trip");
  assert.equal("pausedAt" in probe(home), false);
  const pause = scriptOf(planDirectorPauseVm(shop, probe(home)));
  bash(home, pause);
  assert.match(probe(home).pausedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(bash(home, `cd ${folder} && git status --porcelain`), "");
  utimesSync(request, new Date("2027-01-02T09:00:00Z"), new Date("2027-01-02T09:00:00Z"));
  bash(home, pause);
  assert.equal(probe(home).pausedAt, "2027-01-02T09:00:00Z", "asked twice at once: the first date stays");
  bash(home, scriptOf(planDirectorResumeVm(shop, probe(home))));
  assert.equal("pausedAt" in probe(home), false);
  assert.deepEqual(readdirSync(folder), [".git"]);
});

test("ROL-R18: the probe says whether the VM's loop knows a pause", () => {
  assert.equal(probe(makeHome("new").home).pauseKnown, true);
  const { home, request } = makeHome("old", { knows: false });
  assert.equal("pauseKnown" in probe(home), false);
  assert.match(planDirectorPauseVm(shop, probe(home)).stops.join("\n"), /older than this command/);
  assert.equal(existsSync(request), false);
});
