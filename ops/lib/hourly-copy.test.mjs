import { test } from "node:test";
import assert from "node:assert/strict";
import { copyArgs, excludeAddress, planVmCopy, vmNetwork, withEarlierBases } from "./hourly-copy.mjs";
import { LOG_MODULES } from "./log-serve.mjs";
import { logKeySshArgs } from "./vm-log-key-plan.mjs";

const keys = { key: "/var/lib/factory/vm-keys/shop/id_ed25519", knownHostsFile: "/var/lib/factory/vm-keys/shop/known_hosts" };
const archive = "/srv/nbs/archive/shop";
const stamp = "20261206T010000Z";
const ready = {
  domain: "running",
  address: "192.168.122.50",
  keyExists: true,
  knownHostsExists: true,
  freeBytes: 50 * 1024 ** 3,
  historyExists: false,
  existingDirs: LOG_MODULES("shop").map(({ to }) => `${archive}/${to}`),
};
const plan = (facts) => planVmCopy({ project: "shop", archive, stamp, keys, facts: { ...ready, ...facts } });

test("HRLY-D10: the VMs' network, from libvirt's default network (for the service's sandbox)", () => {
  assert.equal(vmNetwork("<network><ip address='192.168.122.1' netmask='255.255.255.0'>"), "192.168.122.0/24");
  assert.equal(vmNetwork(`<network><ip address="192.168.123.1" prefix="24"/>`), "192.168.123.0/24");
  assert.equal(vmNetwork("<network><ip address='10.20.30.1' netmask='255.255.0.0'>"), "10.20.0.0/16");
  assert.equal(vmNetwork("<network><ip family='ipv6' address='fd00::1' prefix='64'/></network>"), null);
  assert.equal(vmNetwork("<network></network>"), null);
  assert.equal(vmNetwork("<network><ip family='ipv6' address='fd00::1' prefix='64'/><ip address='192.168.122.1' netmask='255.255.255.0'/></network>"), "192.168.122.0/24", "IPv6 listed first");
  assert.equal(vmNetwork("<network><ip address='192.168.122.1' netmask='255.0.255.0'>"), null, "not a netmask");
});

test("HRLY-R6, LOGS-R4: one module's copy: factory's key alone, the daemon's module, into the pass's staging folder, the archive as its basis; nothing deleted, links skipped", () => {
  const module = LOG_MODULES("shop")[1];
  const args = copyArgs({ address: "192.168.122.50", keys, module, dest: archive, stamp });
  assert.deepEqual(args.slice(-2), ["agent@192.168.122.50::claude-projects/", `${archive}/incoming/${stamp}/vm-logs/claude/`]);
  assert.equal(args[args.indexOf("--rsh") + 1], ["ssh", ...logKeySshArgs(keys)].join(" "));
  for (const flag of ["--recursive", "--times", "--no-links", "--chmod=D750,F640", "--max-size=200M", "--timeout=120", "--no-inc-recursive", "--info=skip1"]) assert.ok(args.includes(flag), flag);
  assert.ok(args.includes(`--compare-dest=${archive}/vm-logs/claude/`), "unchanged files aren't staged again; a changed file's archive copy is the transfer's basis");
  assert.ok(!args.some((arg) => /^--backup/.test(arg)), "LOGS-R4: no --backup: the promotion alone moves a rewritten copy to history");
  assert.ok(!args.some((arg) => /^--(delete|remove-source-files|inplace|append)/.test(arg)), "never deletes or rewrites in place");
  assert.ok(!args.some((arg) => /^--(copy-links|copy-unsafe-links|copy-dirlinks)$|^-[a-zA-Z]*L/.test(arg)), "never follows links");
});

test("HRLY-R6: a running VM with its key: the three modules copied, missing archive folders made first", () => {
  const result = plan({ existingDirs: [] });
  assert.equal(result.error, undefined);
  assert.deepEqual(result.dirs, LOG_MODULES("shop").map(({ to }) => `${archive}/${to}`));
  assert.deepEqual(result.copies.map(({ module }) => module), ["agent-workflow-logs", "claude-projects", "director"]);
  assert.deepEqual(plan({}).dirs, [], "nothing made when the folders exist");
});

test("HRLY-R6: no VM yet, or a VM that isn't running: nothing copied, a note, not an error", () => {
  for (const domain of ["absent", "off"]) {
    const result = plan({ domain });
    assert.deepEqual(result.copies, []);
    assert.equal(result.error, undefined);
    assert.match(result.note, /nothing copied/);
  }
});

test("HRLY-R6: what keeps a running VM from being copied is an error naming what to do", () => {
  const cases = [
    [{ domain: { error: "failed to connect to the hypervisor" } }, /state can't be read: failed to connect/],
    [{ address: null }, /no IPv4 address/],
    [{ address: null, addressError: "failed to connect to the hypervisor" }, /address can't be read: failed to connect/],
    [{ keyExists: false }, /vm-log-key\.mjs shop/],
    [{ knownHostsExists: false }, /vm-log-key\.mjs shop/],
    [{ freeBytes: 1024 ** 3 }, /free/],
    [{ historyExists: true }, /history\/20261206T010000Z/],
  ];
  for (const [facts, message] of cases) {
    const result = plan(facts);
    assert.deepEqual(result.copies, [], JSON.stringify(facts));
    assert.match(result.error, message);
  }
});

test("HRLY-R6: what the VM reports is never trusted as a path or an option: the address must be an IPv4 address", () => {
  assert.match(plan({ address: "-oProxyCommand=x" }).error, /no IPv4 address/);
  assert.match(plan({ address: "192.168.122.50 evil" }).error, /no IPv4 address/);
});

test("HRLY-D10: the service's addresses are the VMs' subnet without the host's own (its SSH, libvirt's DNS forwarder)", () => {
  assert.deepEqual(excludeAddress("192.168.122.0/24", "192.168.122.1"), ["192.168.122.0/32", "192.168.122.2/31", "192.168.122.4/30", "192.168.122.8/29", "192.168.122.16/28", "192.168.122.32/27", "192.168.122.64/26", "192.168.122.128/25"]);
  assert.deepEqual(excludeAddress("10.0.0.0/30", "10.0.0.2"), ["10.0.0.0/31", "10.0.0.3/32"]);
  assert.equal(excludeAddress("192.168.122.0/24", "10.0.0.1"), null, "an address outside the subnet");
});

test("HRLY-R7, HRLY-D11: the VM's usage report is kept only when it is a JSON object with a daily list, at most 1 MiB", async () => {
  const { parseUsage, MAX_USAGE_BYTES } = await import("./hourly-copy.mjs");
  assert.equal(MAX_USAGE_BYTES, 1024 ** 2);
  const report = JSON.stringify({ daily: [{ date: "2026-12-06", totalCost: 1.5 }], totals: {} });
  assert.deepEqual(parseUsage(report), { ok: true, text: `${JSON.stringify(JSON.parse(report), null, 2)}\n` });
  // Within 1 MiB but too deep to be written again.
  const deep = parseUsage(`{"daily":[],"x":${"[".repeat(500000)}${"]".repeat(500000)}}`);
  assert.deepEqual(deep, { ok: false, error: "the usage report can't be written again" });
  for (const bad of ["", "not json", "[]", "null", JSON.stringify({ daily: "x" }), JSON.stringify({ totals: {} }), `{"daily":[]}${" ".repeat(1024 ** 2)}`]) {
    const parsed = parseUsage(bad);
    assert.equal(parsed.ok, false, bad.slice(0, 40));
    assert.match(parsed.error, /usage/);
  }
});

test("LOGS-R4 (review): a killed receiver's temporary file stays outside the staging folder; no option a backported rsync 3.2.3 lacks", () => {
  const args = copyArgs({ address: "192.168.122.50", keys, module: LOG_MODULES("shop")[1], dest: archive, stamp });
  assert.ok(args.includes(`--temp-dir=${archive}/incoming/.partial`), args.join(" "));
  assert.ok(!args.includes("--fsync"), "--fsync needs rsync 3.2.4");
});

test("LOGS-R5 (review): earlier staging folders still holding the module are bases after the archive's own, newest first, at most rsync's 20 in all", () => {
  const args = copyArgs({ address: "192.168.122.50", keys, module: LOG_MODULES("shop")[1], dest: archive, stamp });
  const with2 = withEarlierBases(args, archive, "vm-logs/claude", ["20261206T020000Z", "20261206T010000Z"]);
  const bases = with2.filter((arg) => arg.startsWith("--compare-dest="));
  assert.deepEqual(bases, [`--compare-dest=${archive}/vm-logs/claude/`, `--compare-dest=${archive}/incoming/20261206T020000Z/vm-logs/claude/`, `--compare-dest=${archive}/incoming/20261206T010000Z/vm-logs/claude/`]);
  assert.deepEqual(with2.slice(-2), args.slice(-2), "source and destination last");
  assert.deepEqual(withEarlierBases(args, archive, "vm-logs/claude", []), args);
  const many = Array.from({ length: 30 }, (_, at) => `202612${String(at).padStart(2, "0")}T000000Z`);
  assert.equal(withEarlierBases(args, archive, "vm-logs/claude", many).filter((arg) => arg.startsWith("--compare-dest=")).length, 20);
});
