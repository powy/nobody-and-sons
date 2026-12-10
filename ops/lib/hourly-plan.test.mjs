import { test } from "node:test";
import assert from "node:assert/strict";
import { lockHolder, parseHourlyArgs, userRefusal, unsafeWorkspaceFolders } from "./hourly-plan.mjs";

test("HRLY-R1: the command line: --host and --dry-run, nothing else", () => {
  assert.deepEqual(parseHourlyArgs([]), { ok: true, host: undefined, dryRun: false });
  assert.deepEqual(parseHourlyArgs(["--dry-run", "--host", "box"]), { ok: true, host: "box", dryRun: true });
  assert.equal(parseHourlyArgs(["--force"]).ok, false);
  assert.equal(parseHourlyArgs(["extra"]).ok, false);
});

test("HRLY-R1: only factory runs a pass; anyone else is told how: the factory's Node, a script factory can read", () => {
  assert.equal(userRefusal("factory", "/srv/engine/ops/hourly.mjs"), null);
  for (const user of ["agent", "root"]) {
    const message = userRefusal(user, "/srv/engine/ops/hourly.mjs");
    assert.match(message, /sudo -u factory \/opt\/nbs\/node\/bin\/node \/srv\/engine\/ops\/hourly\.mjs/);
    assert.match(message, /factory can read/);
  }
});

const lock = (fields) => JSON.stringify({ bootId: "boot-1", pid: 4242, start: "s4242", started: "2026-12-04T14:00:00Z", ...fields });
const probe = (alive) => ({ bootId: "boot-1", startTimeOf: (pid) => alive[pid] ?? null });

test("HRLY-R2, HRLY-D3: a lock held by a pass still running as recorded is live", () => {
  assert.deepEqual(lockHolder(lock({}), probe({ 4242: "s4242" })), { pid: 4242, started: "2026-12-04T14:00:00Z" });
});

test("HRLY-R2, HRLY-D3: a lock from another boot, or a PID now another process, or gone, is stale", () => {
  assert.equal(lockHolder(lock({ bootId: "boot-0" }), probe({ 4242: "s4242" })), null);
  assert.equal(lockHolder(lock({}), probe({ 4242: "later" })), null);
  assert.equal(lockHolder(lock({}), probe({})), null);
});

test("HRLY-R2: a lock that isn't one is stale", () => {
  for (const text of [null, "", "{", JSON.stringify({}), lock({ pid: 1 }), lock({ pid: "4242" }), lock({ start: null })]) {
    assert.equal(lockHolder(text, probe({ 4242: "s4242", 1: "s1" })), null, String(text));
  }
});

// WS-R5, WS-S3b review: systemd follows links in BindPaths= at each start, and a workspace is the user's.
test("WS-R5 (review): a project's logs folder or mailbox that is a link, not a folder, someone else's, or a protected folder is refused", () => {
  const dir = (ino, uid = 990) => ({ exists: true, link: false, dir: true, uid, dev: 1, ino });
  const guards = [{ name: "/var/lib/factory", dev: 1, ino: 10 }, { name: "/var/lib/factory/state", dev: 1, ino: 11 }];
  const check = (logs, mailbox, others = []) => unsafeWorkspaceFolders({ logs: { path: "/w/shop-ws/development-logs", ...logs }, mailbox: { path: "/w/shop-ws/development-buffer.git", ...mailbox } }, { uid: 990, guards, others });
  assert.equal(check(dir(20), dir(21)), null);
  assert.equal(check({ exists: false }, { exists: false }), null, "missing: the pass's own messages say so");
  assert.match(check({ ...dir(20), link: true }, dir(21)), /development-logs is a link/);
  assert.match(check(dir(20), { ...dir(21), dir: false }), /development-buffer\.git is not a folder/);
  assert.match(check(dir(20, 1000), dir(21)), /development-logs is not owned by the account running the pass/);
  assert.match(check(dir(11), dir(21)), /development-logs is \/var\/lib\/factory\/state/);
  assert.match(check(dir(20), dir(21), [{ name: "blog's development-logs", dev: 1, ino: 21 }]), /development-buffer\.git is blog's development-logs/);
  assert.match(check(dir(20), dir(20)), /development-buffer\.git is .*development-logs/);
});

test("LAY-R5: with the split layout, exchange/<project>/ itself is checked first: a link, not a folder, not factory's, or a protected folder refuses the project", () => {
  const dir = (ino, uid = 990) => ({ exists: true, link: false, dir: true, uid, dev: 1, ino });
  const guards = [{ name: "/var/lib/factory", dev: 1, ino: 10 }, { name: "/srv/n/exchange/state", dev: 1, ino: 11 }];
  const check = (exchange) =>
    unsafeWorkspaceFolders({ exchange: { path: "/srv/n/exchange/shop", ...exchange }, logs: { path: "/srv/n/exchange/shop/logs", ...dir(20) }, mailbox: { path: "/srv/n/exchange/shop/mailbox.git", ...dir(21) } }, { uid: 990, guards, others: [] });
  assert.equal(check(dir(19)), null);
  assert.match(check({ ...dir(19), link: true }), /exchange\/shop is a link/);
  assert.match(check({ ...dir(19), dir: false }), /exchange\/shop is not a folder/);
  assert.match(check(dir(19, 1000)), /exchange\/shop is not owned by the account running the pass/);
  assert.match(check(dir(11)), /exchange\/shop is \/srv\/n\/exchange\/state/);
  assert.equal(check({ exists: false }), null, "missing: the pass's own messages say so");
  // Checked first: with exchange/shop and its logs both links, the reason is exchange/shop.
  const both = unsafeWorkspaceFolders({ exchange: { path: "/srv/n/exchange/shop", ...dir(19), link: true }, logs: { path: "/srv/n/exchange/shop/logs", ...dir(20), link: true }, mailbox: { path: "/srv/n/exchange/shop/mailbox.git", ...dir(21) } }, { uid: 990, guards, others: [] });
  assert.match(both, /exchange\/shop is a link/);
});
