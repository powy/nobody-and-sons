// Integration test of one hourly pass (spec docs/specs/HRLY-hourly-service.md, HRLY-S1): a scratch root with a
// project's mailbox (a bare repo with branches made here), the pass run as this user (the factory check is the
// script's, ops/hourly.mjs). Prerequisite: git. Changes nothing outside the scratch folder.
// Run: node --test "ops/**/*.integration.mjs"
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPass } from "./hourly-pass.mjs";

let scratch;
let config;
const lines = [];
const say = (line) => lines.push(line);

before(() => {
  scratch = mkdtempSync(join(tmpdir(), "nbs-hourly-"));
  const root = join(scratch, "srv");
  execFileSync("mkdir", ["-p", join(root, "index")]);
  const work = join(scratch, "work");
  // Every commit at a fixed time: the queue sorts by committer date (HRLY-R4, %ct), never by chance.
  let commitDate = {};
  const git = (...args) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t.invalid", "-c", "init.defaultBranch=main", ...args], { cwd: work, encoding: "utf8", env: { ...process.env, ...commitDate } });
  execFileSync("mkdir", ["-p", work]);
  git("init", "--quiet");
  commitDate = { GIT_COMMITTER_DATE: "2026-11-30T10:00:00Z", GIT_AUTHOR_DATE: "2026-11-30T10:00:00Z" };
  git("commit", "--quiet", "--allow-empty", "-m", "init");
  git("switch", "--quiet", "-c", "feat/old");
  execFileSync("mkdir", ["-p", join(work, "docs/reports/A")]);
  writeFileSync(join(work, "docs/reports/A/S1_x.md"), "# report\n");
  writeFileSync(join(work, "docs/reports/A/diagram.png"), "not a report\n");
  git("add", "--all");
  commitDate = { GIT_COMMITTER_DATE: "2026-12-01T10:00:00Z", GIT_AUTHOR_DATE: "2026-12-01T10:00:00Z" };
  git("commit", "--quiet", "-m", "feat: old | <b>");
  git("switch", "--quiet", "main");
  git("switch", "--quiet", "-c", "fix/merged");
  git("switch", "--quiet", "main");
  git("switch", "--quiet", "-c", "feat/new");
  commitDate = { GIT_COMMITTER_DATE: "2026-12-02T10:00:00Z", GIT_AUTHOR_DATE: "2026-12-02T10:00:00Z" };
  git("commit", "--quiet", "--allow-empty", "-m", "feat: new");
  // A branch with no history in common with main: its reports are still listed.
  git("switch", "--quiet", "--orphan", "feat/orphan");
  execFileSync("mkdir", ["-p", join(work, "docs/reports/A")]);
  writeFileSync(join(work, "docs/reports/A/S9_orphan.md"), "# orphan\n");
  git("add", "docs/reports/A/S9_orphan.md");
  git("commit", "--quiet", "-m", "feat: orphan");
  git("switch", "--quiet", "main");
  // A commit date no Date can hold, as a hostile VM could push (risk review, HRLY-R3).
  const tree = git("rev-parse", "main^{tree}").trim();
  const parent = git("rev-parse", "main").trim();
  const forged = `tree ${tree}\nparent ${parent}\nauthor t <t@t.invalid> 99999999999999999 +0000\ncommitter t <t@t.invalid> 99999999999999999 +0000\n\nfeat: from the far future\n`;
  writeFileSync(join(scratch, "forged"), forged);
  const commit = execFileSync("git", ["hash-object", "-t", "commit", "-w", "--literally", join(scratch, "forged")], { cwd: work, encoding: "utf8" }).trim();
  git("update-ref", "refs/heads/feat/future", commit);
  execFileSync("git", ["clone", "--quiet", "--bare", work, join(root, "shop.git")]);
  config = { hostName: "box", root, projects: [{ name: "shop" }, { name: "gone" }] };
});
after(() => rmSync(scratch, { recursive: true, force: true }));

test("HRLY-R4: a pass writes to-review.md from the mailboxes: waiting branches, oldest first, with their reports", async () => {
  const status = await runPass(config, { dryRun: false, say, now: new Date("2026-12-04T15:00:00Z") });
  const text = readFileSync(join(config.root, "index", "to-review.md"), "utf8");
  assert.match(text, /## shop/);
  assert.ok(text.indexOf("feat/old") < text.indexOf("feat/new"), text);
  assert.doesNotMatch(text, /fix\/merged/);
  assert.match(text, /feat: old \\\| &lt;b&gt;/);
  assert.match(text, /docs\/reports\/A\/S1_x\.md/);
  assert.doesNotMatch(text, /diagram\.png/);
  assert.match(text, /^\| feat\/orphan \| 1 \|.*docs\/reports\/A\/S9_orphan\.md/m);
  assert.match(text, /^\| feat\/future \| 1 \| \? \|/m);
  // HRLY-R3: a project without a mailbox is reported, the pass goes on, and ends with 1.
  assert.match(text, /## gone\n\nCould not be read/);
  assert.equal(status, 1);
  assert.deepEqual(readdirSync(join(config.root, "index")).filter((name) => !["to-review.md", "disks.json"].includes(name)), [], "a temporary file was left");
  assert.equal(existsSync(join(config.root, "hourly.lock")), false, "the lock was left");
});

test("HRLY-R1: a dry run prints the queue and writes nothing", async () => {
  rmSync(join(config.root, "index", "to-review.md"));
  lines.length = 0;
  await runPass(config, { dryRun: true, say, now: new Date() });
  assert.equal(existsSync(join(config.root, "index", "to-review.md")), false);
  assert.equal(existsSync(join(config.root, "hourly.lock")), false, "a dry run took the lock");
  assert.match(lines.join("\n"), /## shop/);
});

test("HRLY-R2: a pass finding a live lock stops with 75 (LOGS-D6: never read as a copy), names it, and writes nothing", async () => {
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  const stat = readFileSync(`/proc/${process.pid}/stat`, "utf8");
  const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  writeFileSync(join(config.root, "hourly.lock"), JSON.stringify({ bootId, pid: process.pid, start, started: "2026-12-04T14:00:00Z" }));
  lines.length = 0;
  const status = await runPass(config, { dryRun: false, say, now: new Date() });
  assert.equal(status, 75);
  assert.match(lines.join("\n"), new RegExp(`${process.pid}`));
  assert.equal(existsSync(join(config.root, "index", "to-review.md")), false);
  // Not this pass's: left as it was.
  assert.equal(existsSync(join(config.root, "hourly.lock")), true);
  rmSync(join(config.root, "hourly.lock"));
});

test("HRLY-R2: a stale lock (its process gone) is replaced, and the pass runs", async () => {
  writeFileSync(join(config.root, "hourly.lock"), JSON.stringify({ bootId: "another-boot", pid: 4242, start: "x", started: "2026-12-01T00:00:00Z" }));
  await runPass(config, { dryRun: false, say, now: new Date() });
  assert.equal(existsSync(join(config.root, "index", "to-review.md")), true);
  assert.equal(existsSync(join(config.root, "hourly.lock")), false);
});

test("WS-R5, WS-S3b: with the setting, a pass reads the workspace's mailbox and writes the queue in the state folder", async () => {
  // LAY-R2: the split layout's root, the mailbox in exchange/shop/, the state in exchange/state/.
  const splitRoot = join(scratch, "home", "work");
  const exchange = join(splitRoot, "exchange", "shop");
  execFileSync("mkdir", ["-p", exchange]);
  execFileSync("cp", ["-a", join(config.root, "shop.git"), join(exchange, "mailbox.git")]);
  const state = join(scratch, "state");
  execFileSync("mkdir", ["-p", join(state, "index")]);
  // A branch only the new mailbox has: nothing may come from, or go to, the old layout's places under the root.
  execFileSync("git", ["--git-dir", join(exchange, "mailbox.git"), "update-ref", "refs/heads/feat/only-in-workspace", "refs/heads/feat/new"]);
  const moved = { ...config, root: splitRoot, layout: "split", projects: [{ name: "shop" }] };
  const factory = { state, hourlyLock: join(state, "hourly.lock"), index: join(state, "index"), toReview: join(state, "index", "to-review.md") };
  lines.length = 0;
  await runPass(moved, { dryRun: false, say, now: new Date("2026-12-03T10:00:00Z"), factory });
  const queue = readFileSync(factory.toReview, "utf8");
  assert.match(queue, /feat\/only-in-workspace/);
  assert.equal(existsSync(factory.hourlyLock), false, "the lock is released");
  assert.deepEqual(readdirSync(splitRoot), ["exchange"], "nothing written in the old layout's places");
  // A live lock at the state folder's place: the pass stops there, with 75 (LOGS-D6: a pass asked for on demand that
  // copied nothing must not read as a copy).
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  const stat = readFileSync(`/proc/${process.pid}/stat`, "utf8");
  const start = stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19];
  writeFileSync(factory.hourlyLock, JSON.stringify({ bootId, pid: process.pid, start, started: "2026-12-03T10:59:00Z" }));
  lines.length = 0;
  assert.equal(await runPass(moved, { dryRun: false, say, now: new Date("2026-12-03T11:00:00Z"), factory }), 75);
  assert.match(lines.join("\n"), /another pass is running/);
  rmSync(factory.hourlyLock);
});

test("WS-R5 (review), LAY-R2: with the split layout, a project whose logs folder is a link is skipped before anything is written through it", async () => {
  const splitRoot = join(scratch, "home", "linked");
  const exchange = join(splitRoot, "exchange", "shop");
  execFileSync("mkdir", ["-p", exchange]);
  execFileSync("cp", ["-a", join(config.root, "shop.git"), join(exchange, "mailbox.git")]);
  const state = join(scratch, "state-linked");
  execFileSync("mkdir", ["-p", join(state, "index")]);
  symlinkSync(state, join(exchange, "logs"));
  const moved = { ...config, root: splitRoot, layout: "split", projects: [{ name: "shop" }] };
  const factory = { state, hourlyLock: join(state, "hourly.lock"), index: join(state, "index"), toReview: join(state, "index", "to-review.md") };
  lines.length = 0;
  const status = await runPass(moved, { dryRun: false, say, now: new Date("2026-12-03T12:00:00Z"), factory });
  assert.equal(status, 1);
  assert.match(lines.join("\n"), /shop skipped: .*logs is a link/);
  assert.doesNotMatch(readFileSync(factory.toReview, "utf8"), /feat\/new/, "the refused project's mailbox is not read either");
  assert.deepEqual(readdirSync(state).sort(), ["index"], "nothing copied through the link");
});

test("LAY-R5: with the split layout, a project whose exchange/<project>/ is a link is skipped before anything is read or written through it", async () => {
  const splitRoot = join(scratch, "home", "swapped");
  const elsewhere = join(scratch, "elsewhere-shop");
  execFileSync("mkdir", ["-p", join(splitRoot, "exchange"), join(elsewhere, "logs")]);
  execFileSync("cp", ["-a", join(config.root, "shop.git"), join(elsewhere, "mailbox.git")]);
  symlinkSync(elsewhere, join(splitRoot, "exchange", "shop"));
  const state = join(scratch, "state-swapped");
  execFileSync("mkdir", ["-p", join(state, "index")]);
  const moved = { ...config, root: splitRoot, layout: "split", projects: [{ name: "shop" }] };
  const factory = { state, hourlyLock: join(state, "hourly.lock"), index: join(state, "index"), toReview: join(state, "index", "to-review.md") };
  lines.length = 0;
  assert.equal(await runPass(moved, { dryRun: false, say, now: new Date("2026-12-03T13:00:00Z"), factory }), 1);
  assert.match(lines.join("\n"), /shop skipped: .*exchange\/shop is a link/);
  assert.doesNotMatch(readFileSync(factory.toReview, "utf8"), /feat\/new/, "its mailbox not read through the link");
  // The mailbox read above is the real check: with no VM running, the copy would write nothing anyway.
  assert.deepEqual(readdirSync(join(elsewhere, "logs")), [], "nothing written through the link");
});

test("PRN-R8: a pass records the disks' use in index/disks.json, whole; the pool through libvirt read-only", async () => {
  const asked = [];
  const poolInfo = (pool) => {
    asked.push(pool);
    return "Name: default\nCapacity:       1000\nAllocation:     400\nAvailable:      600\n";
  };
  lines.length = 0;
  await runPass({ ...config, libvirtPool: "default" }, { dryRun: false, say, now: new Date("2026-12-08T12:00:00Z"), poolInfo });
  const record = JSON.parse(readFileSync(join(config.root, "index", "disks.json"), "utf8"));
  assert.equal(record.at, "2026-12-08T12:00:00.000Z");
  const root = record.disks.find((disk) => disk.what === "root");
  assert.equal(root.path, config.root);
  assert.ok(root.totalBytes > 0 && root.freeBytes >= 0 && root.usedBytes >= 0, "the root's filesystem, from statfs");
  assert.ok(record.disks.some((disk) => disk.what === "archive"), "the archive's folder, read or why not");
  assert.deepEqual(record.disks.find((disk) => disk.pool === "default"), { what: "pool default", pool: "default", totalBytes: 1000, usedBytes: 400, freeBytes: 600 });
  assert.deepEqual(asked, ["default"]);
  assert.deepEqual(readdirSync(join(config.root, "index")).filter((name) => name.endsWith(".tmp")), [], "written whole");
});

const goodPool = () => "Capacity:       1000\nAllocation:     400\nAvailable:      600\n";
const freshRoot = (name) => {
  const root = join(scratch, name);
  execFileSync("mkdir", ["-p", join(root, "index")]);
  return { ...config, root, projects: [], libvirtPool: "default" };
};
const diskOf = (root, test) => JSON.parse(readFileSync(join(root, "index", "disks.json"), "utf8")).disks.find(test);

test("PRN-R8, PRN-D14: what can't be read (libvirt, an inactive pool, a missing archive) is recorded as such, and the pass still ends with 0", async () => {
  const fresh = freshRoot("disks-status");
  const blind = () => {
    throw Object.assign(new Error("virsh failed"), { stderr: "error: failed to connect to the hypervisor" });
  };
  assert.equal(await runPass(fresh, { dryRun: false, say, now: new Date("2026-12-08T12:00:00Z"), poolInfo: goodPool }), 0);
  assert.equal(diskOf(fresh.root, (disk) => disk.pool).totalBytes, 1000);
  assert.equal(await runPass(fresh, { dryRun: false, say, now: new Date("2026-12-08T13:00:00Z"), poolInfo: blind }), 0);
  assert.match(diskOf(fresh.root, (disk) => disk.pool).error, /failed to connect/);
  assert.equal(await runPass(fresh, { dryRun: false, say, now: new Date("2026-12-08T14:00:00Z"), poolInfo: () => "Name: default\nState: inactive\n" }), 0);
  const inactive = diskOf(fresh.root, (disk) => disk.pool);
  assert.match(inactive.error, /no byte counts/);
  assert.equal(inactive.totalBytes, undefined, "never zeros");
  // No archive folder in this root: an error, never its parent's filesystem.
  const archive = diskOf(fresh.root, (disk) => disk.what === "archive");
  assert.match(archive.error, /ENOENT|no such file/);
  assert.equal(archive.totalBytes, undefined);
  assert.equal(diskOf(fresh.root, (disk) => disk.what === "root").totalBytes > 0, true);
});

test("PRN-R8: disks.json that can't be written is said; the pass ends as it would have, its lock released, no temporary file left", async () => {
  const fresh = freshRoot("disks-unwritable");
  execFileSync("mkdir", ["-p", join(fresh.root, "index", "disks.json", "in-the-way")]);
  lines.length = 0;
  assert.equal(await runPass(fresh, { dryRun: false, say, now: new Date("2026-12-08T12:00:00Z"), poolInfo: goodPool }), 0);
  assert.match(lines.join("\n"), /disks\.json not written: /);
  assert.equal(existsSync(join(fresh.root, "hourly.lock")), false, "the lock is released");
  assert.deepEqual(readdirSync(join(fresh.root, "index")).filter((name) => name.endsWith(".tmp")), []);
  assert.equal(existsSync(join(fresh.root, "index", "to-review.md")), true, "the queue is still written");
});

test("PRN-R8, WS-R5: with workspaces, disks.json is in the state folder's index: the state folder, each trusted project's logs; a refused or missing project is an error, never read through", async () => {
  const splitRoot = join(scratch, "home", "disks");
  const shop = join(splitRoot, "exchange", "shop");
  execFileSync("mkdir", ["-p", join(shop, "logs"), join(splitRoot, "exchange", "linked")]);
  execFileSync("cp", ["-a", join(config.root, "shop.git"), join(shop, "mailbox.git")]);
  const elsewhere = join(scratch, "elsewhere");
  execFileSync("mkdir", ["-p", elsewhere]);
  symlinkSync(elsewhere, join(splitRoot, "exchange", "linked", "logs"));
  const state = join(scratch, "state-disks");
  execFileSync("mkdir", ["-p", join(state, "index")]);
  const moved = { ...config, root: splitRoot, layout: "split", libvirtPool: "nbs", projects: [{ name: "shop" }, { name: "linked" }, { name: "missing" }] };
  const factory = { state, hourlyLock: join(state, "hourly.lock"), index: join(state, "index"), toReview: join(state, "index", "to-review.md") };
  await runPass(moved, { dryRun: false, say, now: new Date("2026-12-08T12:00:00Z"), factory, poolInfo: goodPool });
  assert.deepEqual(readdirSync(splitRoot), ["exchange"], "nothing written in the old layout's places");
  const disks = JSON.parse(readFileSync(join(state, "index", "disks.json"), "utf8")).disks;
  const named = (what) => disks.find((disk) => disk.what === what);
  assert.equal(named("state").path, state);
  assert.ok(named("state").totalBytes > 0);
  assert.ok(named("logs of shop").totalBytes > 0);
  assert.match(named("logs of linked").error, /link/);
  assert.equal(named("logs of linked").totalBytes, undefined, "a refused project is never read through its link");
  assert.ok(named("logs of missing").error, "a missing workspace is an error");
  assert.equal(named("logs of missing").totalBytes, undefined, "never the filesystem of a folder above it");
  assert.equal(named("pool nbs").totalBytes, 1000);
});

test("PRN-R8: a dry run says what it would record and writes no disks.json", async () => {
  const fresh = join(scratch, "dry-root");
  execFileSync("mkdir", ["-p", join(fresh, "index")]);
  lines.length = 0;
  await runPass({ ...config, root: fresh, projects: [] }, { dryRun: true, say, now: new Date(), poolInfo: () => "Capacity: 1\nAllocation: 0\nAvailable: 1\n" });
  assert.equal(existsSync(join(fresh, "index", "disks.json")), false);
  assert.match(lines.join("\n"), /would write .*disks\.json/);
});
