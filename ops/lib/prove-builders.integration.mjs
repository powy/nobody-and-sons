// Integration (DIR-R16): nbs director prove-builders from the host, the VM stood in for by its script run by bash with
// this repo's launcher on a scratch home. Prerequisite: bash. Run: node --test ops/lib/prove-builders.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runProveBuilders } from "./prove-builders-io.ts";

const director = fileURLToPath(new URL("../../skills/director/", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nbs-prove-host-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const fresh = (name, { settings = { fullCheckCommand: "npm test" }, domain = { domainState: "running" } } = {}) => {
  const home = join(scratch, name);
  const folder = join(home, "director", "shop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "settings.json"), JSON.stringify(settings));
  const said = [];
  const complained = [];
  const vm = {
    observeDomain: () => domain,
    vmAccess: () => ({ address: "192.0.2.1", knownHostsFile: "/dev/null" }),
    runInVm: (_access, script) => {
      const env = { PATH: "/usr/bin:/bin", HOME: home, NBS_NODE: process.execPath, NBS_DIRECTOR_PROVE_BUILDERS: join(director, "director-prove-builders.mjs") };
      const result = spawnSync("bash", ["-c", script.replaceAll("/usr/local/bin/nbs-director", `bash ${join(director, "nbs-director")}`)], { encoding: "utf8", env });
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr, status: result.status, ...(result.status === 0 ? {} : { error: `exit ${result.status}` }) };
    },
  };
  const run = (dryRun = false) => runProveBuilders({}, { name: "shop" }, 3, { dryRun, vm, say: (line) => said.push(line), complain: (line) => complained.push(line) });
  return { run, said, complained, request: join(folder, ".nbs-prove-builders") };
};

test("DIR-R16: the request reaches the director's folder in the VM; the dry run writes nothing", () => {
  const { run, said, complained, request } = fresh("ask");
  assert.equal(run(true), 0, complained.join("\n"));
  assert.match(said.join("\n"), /then 3 times at the same moment/);
  assert.equal(existsSync(request), false);
  assert.equal(run(), 0, complained.join("\n"));
  assert.equal(readFileSync(request, "utf8"), "3\n");
});

test("DIR-R16: a VM that is down, or a project without a full check, is refused with its cause", () => {
  const down = fresh("down", { domain: { domainState: "shut off" } });
  assert.equal(down.run(), 1);
  assert.match(down.complained.join("\n"), /is not running: start it first \(nbs start shop\)/);
  const unset = fresh("unset", { settings: {} });
  assert.equal(unset.run(), 1);
  assert.match(unset.complained.join("\n"), /fullCheckCommand is not set/);
  for (const each of [down, unset]) assert.equal(existsSync(each.request), false);
});
