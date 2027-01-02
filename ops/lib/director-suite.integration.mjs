// Integration (CHK-D12): nbs director suite from the host, the VM stood in for by its script run by bash with this repo's
// launcher on a scratch home. Prerequisite: bash and git. Run: node --test ops/lib/director-suite.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { runDirectorSuite } from "./director-suite-io.ts";

const director = fileURLToPath(new URL("../../skills/director/", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "nbs-suite-host-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

/** A project whose feat/a is delivered, its full check passed. */
const fresh = (name, { settings = { fullCheckCommand: "true", suiteCommand: "npm run big" }, domain = { domainState: "running" } } = {}) => {
  const home = join(scratch, name);
  const [checkout, folder] = [join(home, "shop"), join(home, "director", "shop")];
  for (const path of [checkout, join(folder, "tasks"), join(folder, "checks", "feat")]) mkdirSync(path, { recursive: true });
  const git = (...args) => {
    const result = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: checkout, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  git("init", "-q", "-b", "main");
  git("commit", "-q", "--allow-empty", "-m", "feat: main");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  git("commit", "-q", "--allow-empty", "-m", "feat: a");
  git("update-ref", "refs/remotes/origin/feat/a", "HEAD");
  const tip = git("rev-parse", "HEAD");
  writeFileSync(join(folder, "settings.json"), JSON.stringify(settings));
  writeFileSync(join(folder, "tasks", "a.json"), JSON.stringify({ id: "a", branch: "feat/a", base: "main", tip, state: "done", attempts: [] }));
  writeFileSync(join(folder, "checks", "feat", "a.json"), JSON.stringify({ sha: tip, level: "full", result: "pass" }));
  const said = [];
  const complained = [];
  const vm = {
    observeDomain: () => domain,
    vmAccess: () => ({ address: "192.0.2.1", knownHostsFile: "/dev/null" }),
    runInVm: (_access, script) => {
      const env = { PATH: "/usr/bin:/bin", HOME: home, NBS_NODE: process.execPath, NBS_DIRECTOR_SUITE: join(director, "director-suite.mjs") };
      const result = spawnSync("bash", ["-c", script.replaceAll("/usr/local/bin/nbs-director", `bash ${join(director, "nbs-director")}`)], { encoding: "utf8", env });
      return { ok: result.status === 0, stdout: result.stdout, stderr: result.stderr, ...(result.status === 0 ? {} : { error: `exit ${result.status}` }) };
    },
  };
  const run = ({ branch, dryRun = false } = {}) => runDirectorSuite({}, { name: "shop" }, branch, { dryRun, vm, say: (line) => said.push(line), complain: (line) => complained.push(line) });
  return { run, said, complained, requests: () => readdirSync(folder).filter((file) => file.startsWith(".nbs-suite-request-")) };
};

test("CHK-D12: the request reaches the director's folder in the VM; the dry run prints the stacks and writes nothing", () => {
  const { run, said, complained, requests } = fresh("ask");
  assert.equal(run({ dryRun: true }), 0, complained.join("\n"));
  assert.ok(said.includes("feat/a"), said.join("\n"));
  assert.deepEqual(requests(), []);
  assert.equal(run({ branch: "feat/a" }), 0, complained.join("\n"));
  assert.equal(requests().length, 1);
});

test("CHK-D12: a VM that is down, a project without big tests and an unknown branch are refused with their cause", () => {
  const down = fresh("down", { domain: { domainState: "shut off" } });
  assert.equal(down.run(), 1);
  assert.match(down.complained.join("\n"), /is not running: start it first \(nbs start shop\)/);
  const unset = fresh("unset", { settings: {} });
  assert.equal(unset.run(), 1);
  assert.match(unset.complained.join("\n"), /"suiteCommand"/);
  const unknown = fresh("unknown");
  assert.equal(unknown.run({ branch: "feat/nope" }), 1);
  assert.match(unknown.complained.join("\n"), /no task/);
  for (const each of [down, unset, unknown]) assert.deepEqual(each.requests(), []);
});
