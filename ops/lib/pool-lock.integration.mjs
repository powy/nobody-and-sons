// Integration test of the pool lock (PRN-R3) and of the prune report's writing (PRN-R7, prune-state.mjs), in a scratch folder.
// Prerequisites: Linux (/proc). No libvirt.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { POOL_LOCK, releasePoolLock, takePoolLock } from "./pool-lock.mjs";
import { writeReport } from "./prune-state.mjs";

let scratch;
before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-lock-"));
});
after(() => {
  rmSync(scratch, { recursive: true, force: true });
});

const module = fileURLToPath(new URL("./pool-lock.mjs", import.meta.url));

// A process that takes the lock as `what`, says "held", and waits to be killed.
const holder = async (dir, what) => {
  const program = `
    import { takePoolLock } from ${JSON.stringify(module)};
    const taken = takePoolLock(${JSON.stringify(dir)}, ${JSON.stringify(what)}, new Date());
    console.log(taken.ok ? "held" : "refused");
    setTimeout(() => {}, 60000);
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "pipe", "inherit"] });
  const exited = new Promise((resolve) => child.on("exit", () => resolve("exited")));
  const said = await Promise.race([new Promise((resolve) => child.stdout.once("data", (chunk) => resolve(String(chunk).trim()))), exited]);
  assert.equal(said, "held");
  return child;
};

test("PRN-R3: while a live process holds the pool's lock, another run is refused and told who holds it", async () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  const child = await holder(dir, "build-base-image");
  try {
    const taken = takePoolLock(dir, "prune", new Date());
    assert.equal(taken.ok, false);
    assert.equal(taken.holder.pid, child.pid);
    assert.equal(taken.holder.what, "build-base-image");
  } finally {
    child.kill("SIGKILL");
    await new Promise((resolve) => child.on("exit", resolve));
  }
});

test("PRN-R3: the lock of a process that is gone is stale: taken over", async () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  const child = await holder(dir, "build-base-image");
  child.kill("SIGKILL");
  await new Promise((resolve) => child.on("exit", resolve));
  assert.equal(existsSync(join(dir, POOL_LOCK)), true, "a killed process leaves its lock");
  const taken = takePoolLock(dir, "prune", new Date());
  assert.equal(taken.ok, true);
  assert.equal(JSON.parse(readFileSync(join(dir, POOL_LOCK), "utf8")).pid, process.pid);
  releasePoolLock(dir);
  assert.equal(existsSync(join(dir, POOL_LOCK)), false);
});

test("PRN-R3: a lock file that is not one (garbage) is stale; a release never removes another process's lock", () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  writeFileSync(join(dir, POOL_LOCK), "not json");
  assert.equal(takePoolLock(dir, "prune", new Date()).ok, true);
  writeFileSync(join(dir, POOL_LOCK), JSON.stringify({ pid: 1, what: "x" }));
  releasePoolLock(dir);
  assert.equal(existsSync(join(dir, POOL_LOCK)), true);
});

const thisBoot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();

test("PRN-R3: the lock records this boot: a lock naming a live PID of this boot holds, the same PID from another boot is stale", () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  const start = readFileSync("/proc/1/stat", "utf8");
  const startOfOne = start.slice(start.lastIndexOf(")") + 2).split(" ")[19];
  writeFileSync(join(dir, POOL_LOCK), JSON.stringify({ pid: 1, bootId: thisBoot, start: startOfOne, what: "x", started: "earlier" }));
  const held = takePoolLock(dir, "prune", new Date());
  assert.equal(held.ok, false, "PID 1 of this boot is alive (even if another user's)");
  assert.equal(held.holder.what, "x");
  writeFileSync(join(dir, POOL_LOCK), JSON.stringify({ pid: 1, bootId: "another-boot", start: startOfOne, what: "x", started: "earlier" }));
  assert.equal(takePoolLock(dir, "prune", new Date()).ok, true);
  assert.equal(JSON.parse(readFileSync(join(dir, POOL_LOCK), "utf8")).bootId, thisBoot);
});

test("PRN-R3: the lock is taken exclusively: of six runs starting at once, exactly one gets it", async () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  const program = `
    import { takePoolLock } from ${JSON.stringify(module)};
    console.log(takePoolLock(${JSON.stringify(dir)}, "racer", new Date()).ok ? "held" : "refused");
    setTimeout(() => {}, 3000);
  `;
  const runs = Array.from({ length: 6 }, () => spawn(process.execPath, ["--input-type=module", "-e", program], { stdio: ["ignore", "pipe", "inherit"] }));
  const said = await Promise.all(
    runs.map((child) => new Promise((resolve) => {
      child.stdout.once("data", (chunk) => resolve(String(chunk).trim()));
      child.once("exit", () => resolve("exited"));
    })),
  );
  for (const child of runs) child.kill("SIGKILL");
  assert.deepEqual(said.filter((word) => word === "held").length, 1, said.join(" "));
});

test("PRN-R3: a lock that cannot be read stops the run with the error; it is never taken over", { skip: process.getuid() === 0 && "root reads any file" }, () => {
  const dir = mkdtempSync(join(scratch, "pool-"));
  writeFileSync(join(dir, POOL_LOCK), "{}");
  chmodSync(join(dir, POOL_LOCK), 0o000);
  try {
    assert.throws(() => takePoolLock(dir, "prune", new Date()), /EACCES/);
    assert.equal(statSync(join(dir, POOL_LOCK)).mode & 0o777, 0o000, "left as it was");
  } finally {
    chmodSync(join(dir, POOL_LOCK), 0o644);
  }
});

test("PRN-R7: the report is written whole into <state>/nbs/prune/last.json, private, with no temporary file left", () => {
  const state = mkdtempSync(join(scratch, "state-"));
  writeReport(state, { at: "2026-12-07T01:00:00.000Z", freedBytes: 1 });
  writeReport(state, { at: "2026-12-07T02:00:00.000Z", freedBytes: 2 });
  const folder = join(state, "nbs", "prune");
  assert.deepEqual(readdirSync(folder), ["last.json"]);
  assert.deepEqual(JSON.parse(readFileSync(join(folder, "last.json"), "utf8")), { at: "2026-12-07T02:00:00.000Z", freedBytes: 2 });
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(join(folder, "last.json")).mode & 0o777, 0o600);
});
