import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BLOCKED_RANGES, RULES_PATH, TABLES, UNIT_NAME, UNIT_PATH, firewallDaemons, firewallRules, firewallUnit, requiredByAll } from "./firewall-content.mjs";
import { REQUIRED_TOOLS, firewallLayout, planVmFirewall } from "./firewall-plan.ts";

const network = { bridge: "virbr0", hostAddress: "192.168.122.1" };
const rules = () => firewallRules(network);
const hasNft = () => {
  try {
    execFileSync("nft", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
};
const chain = (text: string, name: string) => text.match(new RegExp(`chain ${name} \\{([\\s\\S]*?)\\n\\s*\\}`))?.[1] ?? "";

test("VM-R5: the file replaces only the factory's tables, so loading it twice is safe", () => {
  const text = rules();
  for (const { family, name } of TABLES) {
    assert.match(text, new RegExp(`^table ${family} ${name}$`, "m"), `declares ${family} ${name} (so the delete never fails)`);
    assert.match(text, new RegExp(`^delete table ${family} ${name}$`, "m"), `then deletes ${family} ${name}`);
  }
  assert.doesNotMatch(text, /flush ruleset/, "never touches libvirt's, Docker's or anyone else's rules");
});

test("VM-R5: from a VM to the host, only replies, DNS, DHCP and SSH to the bridge address; the rest is dropped", () => {
  const input = chain(rules(), "input");
  assert.match(input, /type filter hook input priority filter - 10; policy accept;/);
  assert.match(input, /iifname "virbr0" ct state established,related accept/);
  assert.match(input, /iifname "virbr0" udp dport \{ 53, 67 \} accept/);
  assert.match(input, /iifname "virbr0" tcp dport 53 accept/);
  assert.match(input, /iifname "virbr0" ip daddr 192\.168\.122\.1 tcp dport 22 accept/);
  assert.match(input, /iifname "virbr0" counter drop\s*$/, "the last rule drops everything else from the VMs");
});

test("VM-R5, ADR-0005: through the host, private and reserved ranges are dropped, the internet stays open, no IPv6", () => {
  const text = rules();
  for (const range of BLOCKED_RANGES) assert.ok(text.includes(range), range);
  assert.ok(BLOCKED_RANGES.includes("192.168.0.0/16") && BLOCKED_RANGES.includes("172.16.0.0/12"), "the LAN and Docker's networks");
  const forward = chain(text, "forward");
  assert.match(forward, /type filter hook forward priority filter - 10; policy accept;/);
  assert.match(forward, /iifname "virbr0" ip daddr @blocked counter drop/);
  assert.match(forward, /iifname "virbr0" meta nfproto ipv6 counter drop/);
  assert.doesNotMatch(forward, /policy drop/, "what is not blocked is left to libvirt's NAT rules");
});

test("VM-R5: one VM never reaches another on the same bridge", () => {
  const text = rules();
  assert.match(text, /table bridge nbs_vm \{[\s\S]*type filter hook forward priority filter; policy accept;[\s\S]*meta ibrname "virbr0" meta obrname "virbr0" counter drop/);
});

// Without root, nft parses the whole file (syntax errors fail here) and then stops at "cache initialization
// failed: Operation not permitted": that error alone means the file parsed. The full check runs as root
// at apply time (checkRules). Changed with the user's approval (2026-12-02).
test("VM-R5: nft itself parses the generated rules (syntax check, no root needed)", { skip: !hasNft() && "nft not installed" }, () => {
  const dir = mkdtempSync(join(tmpdir(), "nbs-fw-"));
  try {
    writeFileSync(join(dir, "rules.nft"), rules());
    try {
      execFileSync("nft", ["--check", "--file", join(dir, "rules.nft")], { stdio: ["ignore", "pipe", "pipe"] });
    } catch (error) {
      const stderr = String((error as { stderr: unknown }).stderr);
      assert.match(stderr, /cache initialization failed: Operation not permitted/, stderr);
      assert.doesNotMatch(stderr, /syntax error|\.nft:\d+/, stderr);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("VM-R5: the unit loads the rules before the network and libvirt, and deletes the tables when stopped", () => {
  const unit = firewallUnit();
  assert.match(unit, /^Type=oneshot$/m);
  assert.match(unit, /^RemainAfterExit=yes$/m);
  assert.match(unit, /^Before=network-pre\.target libvirtd\.service$/m);
  assert.match(unit, /^Wants=network-pre\.target$/m);
  assert.match(unit, new RegExp(`^ExecStart=/usr/sbin/nft -f ${RULES_PATH}$`, "m"));
  for (const { family, name } of TABLES) assert.match(unit, new RegExp(`^ExecStop=-/usr/sbin/nft delete table ${family} ${name}$`, "m"));
  assert.match(unit, /^WantedBy=multi-user\.target$/m);
});

const installed = () => ({
  isRoot: true,
  commands: Object.fromEntries(REQUIRED_TOOLS.map((name) => [name, `/usr/sbin/${name}`])),
  network,
  rulesFile: { exists: true, content: firewallRules(network) },
  unitFile: { exists: true, content: firewallUnit() },
  unitEnabled: true,
  tablesLoaded: TABLES.map(({ family, name }) => `${family} ${name}`),
  remove: false,
});
const fresh = () => ({ ...installed(), rulesFile: { exists: false, content: null }, unitFile: { exists: false, content: null }, unitEnabled: false, tablesLoaded: [] });
const types = (plan: { actions: Array<Record<string, unknown>> }) => plan.actions.map((action) => action.type);

test("VM-R5: a fresh host gets the rules, a check, the unit, and the rules loaded", () => {
  const plan = planVmFirewall(fresh());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["writeFile", "checkRules", "writeFile", "daemonReload", "enableUnit", "restartUnit"]);
  assert.deepEqual(plan.actions[0], { type: "writeFile", path: RULES_PATH, content: firewallRules(network), mode: 0o600 });
  assert.deepEqual(plan.actions[2], { type: "writeFile", path: UNIT_PATH, content: firewallUnit(), mode: 0o644 });
  assert.deepEqual(plan.actions.at(-1), { type: "restartUnit", unit: UNIT_NAME });
});

test("VM-R8: run again with everything in place, nothing to do", () => {
  assert.deepEqual(planVmFirewall(installed()).actions, []);
});

test("VM-R5: changed rules are rewritten, checked and reloaded; tables missing from the ruleset are reloaded", () => {
  assert.deepEqual(types(planVmFirewall({ ...installed(), rulesFile: { exists: true, content: "old" } })), ["writeFile", "checkRules", "restartUnit"]);
  assert.deepEqual(types(planVmFirewall({ ...installed(), tablesLoaded: ["inet nbs_vm"] })), ["restartUnit"]);
});

test("VM-R5: --remove stops and disables the unit (its stop deletes the tables) and keeps the files", () => {
  const plan = planVmFirewall({ ...installed(), remove: true });
  assert.deepEqual(plan.actions, [{ type: "stopUnit", unit: UNIT_NAME }, { type: "disableUnit", unit: UNIT_NAME }]);
  assert.match(plan.notes.join("\n"), /VMs are no longer filtered/);
});

test("VM-R5: not root, a missing tool or no libvirt network stops the script", () => {
  assert.match(planVmFirewall({ ...fresh(), isRoot: false }).stops[0], /run it with sudo/);
  assert.match(planVmFirewall({ ...fresh(), commands: { ...fresh().commands, nft: null } }).stops[0], /missing tools: nft/);
  assert.match(planVmFirewall({ ...fresh(), network: { error: "not found" } }).stops[0], /libvirt network default: not found/);
});

// Added after review (the tests above are the approved ones, unchanged).
test("VM-D10: the host answers a VM on its bridge address (and DHCP broadcast) only", () => {
  const input = chain(rules(), "input");
  const lines = input.trim().split("\n").map((line) => line.trim());
  assert.equal(lines[1], 'iifname "virbr0" ct state established,related accept');
  assert.equal(lines[2], 'iifname "virbr0" ip daddr != { 192.168.122.1, 255.255.255.255 } counter drop', "before any accept of DNS or DHCP");
});

test("VM-D10: fail closed and gapless — libvirt requires the unit, reload is one transaction, after nftables.service", () => {
  const unit = firewallUnit();
  assert.match(unit, /^RequiredBy=libvirtd\.service$/m);
  assert.match(unit, new RegExp(`^ExecReload=/usr/sbin/nft -f ${RULES_PATH}$`, "m"));
  assert.match(unit, /^After=nftables\.service$/m);
});

test("VM-R8: a changed unit alone is rewritten, enabled again (its [Install] links) and reloaded; a disabled unit alone is enabled", () => {
  assert.deepEqual(types(planVmFirewall({ ...installed(), unitFile: { exists: true, content: "old" } })), ["writeFile", "daemonReload", "enableUnit", "restartUnit"]);
  assert.deepEqual(types(planVmFirewall({ ...installed(), unitEnabled: false })), ["enableUnit"]);
});

test("VM-R8: --remove on a host without the firewall does nothing", () => {
  const plan = planVmFirewall({ ...fresh(), remove: true });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes[0], /nothing to remove/);
});

test("VM-D11: the network's public address, when known, is dropped too (router hairpin); unknown, a note says so", () => {
  const forward = chain(firewallRules({ ...network, publicAddress: "203.0.113.7" }), "forward");
  assert.match(forward, /iifname "virbr0" ip daddr 203\.0\.113\.7 counter drop/);
  const withAddress = planVmFirewall({ ...installed(), publicAddress: "203.0.113.7" });
  assert.deepEqual(types(withAddress), ["writeFile", "checkRules", "restartUnit"], "a new public address rewrites and reloads the rules");
  assert.match(withAddress.notes.join("\n"), /public address is blocked too/);
  assert.match(planVmFirewall(installed()).notes.join("\n"), /could not be found/);
});

// LNX-R3 (docs/specs/LNX-any-linux-host.md): fail-closed with either libvirt daemon layout.
const SEPARATE = ["virtqemud.service", "virtnetworkd.service"];

test("LNX-R3: the daemons that can start a VM or its network, per layout (host-facts' libvirtLayout)", () => {
  assert.deepEqual(firewallDaemons("libvirtd"), ["libvirtd.service"]);
  assert.deepEqual(firewallDaemons("separate"), SEPARATE);
});

test("LNX-R3: with the separate daemons, the unit is ordered before and required by both; libvirtd's unit is unchanged", () => {
  const unit = firewallUnit(SEPARATE);
  assert.match(unit, /^Before=network-pre\.target virtqemud\.service virtnetworkd\.service$/m);
  assert.match(unit, /^RequiredBy=virtqemud\.service virtnetworkd\.service$/m);
  assert.doesNotMatch(unit, /libvirtd/);
  assert.equal(firewallUnit(["libvirtd.service"]), firewallUnit());
});

test("LNX-R3: a host with the separate daemons gets their unit, enabled again (its [Install] links rebuilt)", () => {
  const plan = planVmFirewall({ ...installed(), libvirt: "separate" });
  assert.deepEqual(types(plan), ["writeFile", "daemonReload", "enableUnit", "restartUnit"]);
  assert.equal(plan.actions[0].content, firewallUnit(SEPARATE));
  assert.deepEqual(planVmFirewall({ ...installed(), libvirt: "separate", unitFile: { exists: true, content: firewallUnit(SEPARATE) } }).actions, []);
});

test("LNX-R3: a libvirtd host is unchanged; libvirt not installed stops (no daemon to require the unit)", () => {
  assert.deepEqual(planVmFirewall({ ...installed(), libvirt: "libvirtd" }).actions, []);
  const none = planVmFirewall({ ...installed(), libvirt: null });
  assert.deepEqual(none.actions, []);
  assert.match(none.stops.join("\n"), /libvirt isn't installed/);
});

test("LNX-R3: enabled means required by every daemon of the layout (systemctl show --property=RequiredBy)", () => {
  assert.equal(requiredByAll("libvirtd.service", ["libvirtd.service"]), true);
  assert.equal(requiredByAll("virtnetworkd.service virtqemud.service", SEPARATE), true);
  assert.equal(requiredByAll("virtqemud.service", SEPARATE), false);
  assert.equal(requiredByAll("libvirtd.service", SEPARATE), false);
  assert.equal(requiredByAll("", ["libvirtd.service"]), false);
});

test("LNX-R3, LNX-D6: the layout comes from libvirt's units alone: binaries installed but no unit in use give none", () => {
  const states = (enabled: string[]) => (name: string) => ({ enabled: enabled.includes(name), active: false });
  assert.equal(firewallLayout(states([])), null);
  assert.equal(firewallLayout(states(["libvirtd.service"])), "libvirtd");
  assert.equal(firewallLayout(states(["virtqemud.socket"])), "separate");
  assert.equal(firewallLayout((name) => ({ enabled: false, active: name === "virtqemud.service" })), "separate");
});

test("LNX-R3: --remove works on a host without libvirt: no stop, the unit stopped and disabled", () => {
  const plan = planVmFirewall({ ...installed(), libvirt: null, remove: true });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["stopUnit", "disableUnit"]);
});

// Added after the review (new tests; the approved ones are unchanged).
test("LNX-S4 review: both layouts enabled: the unit is required by libvirtd and the separate daemons", () => {
  const states = (enabled: string[], active: string[] = []) => (name: string) => ({ enabled: enabled.includes(name), active: active.includes(name) });
  assert.equal(firewallLayout(states(["libvirtd.service", "virtqemud.socket"])), "both");
  assert.deepEqual(firewallDaemons("both"), ["libvirtd.service", "virtqemud.service", "virtnetworkd.service"]);
  assert.match(firewallUnit(firewallDaemons("both")), /^RequiredBy=libvirtd\.service virtqemud\.service virtnetworkd\.service$/m);
});

test("LNX-S4 review: enablement decides: a daemon only active (started on demand) can't change the layout", () => {
  const states = (enabled: string[], active: string[] = []) => (name: string) => ({ enabled: enabled.includes(name), active: active.includes(name) });
  assert.equal(firewallLayout(states(["libvirtd.service"], ["virtqemud.service"])), "libvirtd");
  assert.equal(firewallLayout(states(["virtqemud.socket"], ["libvirtd.service"])), "separate");
  assert.equal(firewallLayout(states([], ["libvirtd.service"])), "libvirtd");
});

test("LNX-S4 review: systemctl missing gives one stop, not also the libvirt one", () => {
  const plan = planVmFirewall({ ...installed(), libvirt: null, commands: { ...installed().commands, systemctl: null } });
  assert.equal(plan.stops.length, 1);
  assert.match(plan.stops[0], /missing tools: systemctl/);
});
