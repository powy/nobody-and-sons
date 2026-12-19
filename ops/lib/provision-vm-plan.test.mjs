import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  HOST_KEY_FILE,
  INNER_NETWORK,
  REQUIRED_TOOLS,
  SSH_DROPIN_FILE,
  TEST_HOST_MARKER,
  TEST_HOST_PACKAGES,
  innerNetworkXml,
  sshDropinContent,
  claudeAnswered,
  claudeNeedsLogin,
  cloneUrl,
  copyKitArgs,
  loginShell,
  parseProbe,
  planProvisionVm,
  probeScript,
  provisionLogPath,
  shellQuote,
  vmRepoDir,
} from "./provision-vm-plan.mjs";
import { SSH_SOCKET_DROPIN_FILE, sshSocketDropinContent } from "./provision-vm-plan.mjs";
import { directorRunning } from "./nbs-vm-plan.mjs";
import { describeAction } from "./plan.mjs";
import { authorizedLinesHash } from "./provision-vm-plan.mjs";
import { VM_AGENT_KIT_DIR, agentKitHash, copyAgentKitArgs } from "./provision-vm-plan.mjs";
import { logServeConfig, logServeScript } from "./log-serve.mjs";
import { printable } from "./vm-content.mjs";
import { MANAGED_SETTINGS } from "./base-image-content.mjs";

const config = { hostName: "box", root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
// HRLY-R9: what the probe reports with no wrapper and no marked line: the hash of nothing.
const NOTHING = createHash("sha256").update("").digest("hex");
// VM-R11: a VM made from a current image has the factory's Claude settings already. The file holds the settings
// without a final newline, as the image writes it (IMG-R12).
const MANAGED = createHash("sha256").update(MANAGED_SETTINGS.trim()).digest("hex");
// AGC-R8: the agent kit staged in the VM is the host's, and its dry run plans nothing.
const AGENT_KIT = "a".repeat(64);
// VM-R18: the director's files installed in the VM are the factory's.
const DIRECTOR_FILES = "d".repeat(64);
const settingsRight = { claudeManaged: MANAGED, directorGoals: true, directorRepo: true, claudeTrust: "yes", agentKit: AGENT_KIT, agentKitPlan: "nothing", directorSession: false, directorFiles: DIRECTOR_FILES };
const freshVm = { repo: false, origin: "", hostKey: "", miseConfig: false, miseMissing: false, logServe: NOTHING, logKeys: NOTHING, ...settingsRight };
const settingsLines = `claude-managed=${MANAGED}\ndirector-goals=yes\ndirector-repo=yes\nclaude-trust=yes\nagent-kit=${AGENT_KIT}\nagent-kit-plan=nothing\ndirector-session=no\ndirector-files=${DIRECTOR_FILES}\n`;
const facts = {
  projectName: "shop",
  commands: Object.fromEntries(REQUIRED_TOOLS.map((tool) => [tool, `/usr/bin/${tool}`])),
  domainRunning: true,
  address: "192.168.122.50",
  knownHostsFile: "/vm/nbs-shop.known_hosts",
  knownHostsExists: true,
  poolError: null,
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  hostKey: "ssh-ed25519 AAAAC3NzaHostKey root@box",
  probe: freshVm,
  probeError: null,
  agentKitDir: "/factory/kit/agent-setup",
  agentKitHash: AGENT_KIT,
  directorFilesDir: "/tmp/nbs-director-files-x",
  directorFilesHash: DIRECTOR_FILES,
  directorFilesCommit: "1234567890abcdef1234567890abcdef12345678",
  publishedLogKeys: [],
};
const types = (plan) => plan.actions.map((action) => action.type);

test("VM-R7: the checkout is ~/<project> in the VM, cloned from the project's bare repo through the host alias", () => {
  assert.equal(vmRepoDir("shop"), "/home/agent/shop");
  assert.equal(cloneUrl("/srv/nbs", "shop"), "nbs-host:/srv/nbs/shop.git");
});

test("VM-R7: commands run in an interactive login shell, quoted for the remote shell", () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(loginShell("cd ~/shop && mise install"), `bash -lic 'cd ~/shop && mise install'`);
});

test("VM-R7, VM-R19: a fresh VM gets the host's key, the clone, then the Claude check (no project kit)", () => {
  const plan = planProvisionVm(config, facts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["trustHost", "cloneRepo", "checkClaude"]);
  const clone = plan.actions.find((action) => action.type === "cloneRepo");
  assert.equal(clone.script, "git clone 'nbs-host:/srv/nbs/shop.git' '/home/agent/shop'");
});

test("VM-R7: the host key is pinned from the host's own file, never trusted on first use", () => {
  assert.equal(HOST_KEY_FILE, "/etc/ssh/ssh_host_ed25519_key.pub");
  // The key file's comment is left out of the pinned line; a file that isn't an ed25519 key pins nothing.
  assert.equal(planProvisionVm(config, { ...facts, hostKey: "ssh-ed25519 AAAAC3NzaHostKey root@box\n" }).actions[0].line, "192.168.122.1 ssh-ed25519 AAAAC3NzaHostKey");
  assert.match(planProvisionVm(config, { ...facts, hostKey: "garbage" }).stops.join("\n"), /no usable SSH key of the host/);
  const trust = planProvisionVm(config, facts).actions[0];
  assert.match(trust.script, /192\.168\.122\.1 ssh-ed25519 AAAAC3NzaHostKey/);
  assert.match(trust.script, /\.ssh\/known_hosts/);
});

test("VM-R7: runtimes are installed when the project declares them with mise", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", miseConfig: true, miseMissing: true, kit: true } });
  assert.deepEqual(types(plan), ["installRuntimes", "checkClaude"]);
  assert.equal(plan.actions[0].script, "cd '/home/agent/shop' && mise trust && mise install");
});

test("VM-R7, VM-D14: no runtimes step before the repo exists; the plan says to run again", () => {
  // Before the clone, the probe can't see the project's mise files.
  const plan = planProvisionVm(config, facts);
  assert.ok(!types(plan).includes("installRuntimes"), "no mise step is guessed before the repo exists");
  assert.ok(plan.notes.some((note) => /run again/.test(note) && /mise/.test(note)));
});

test("VM-R7: each step done is skipped, so a run after a partial failure resumes", () => {
  const done = { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "", miseConfig: true, miseMissing: false, kit: true };
  assert.deepEqual(types(planProvisionVm(config, { ...facts, probe: done })), ["checkClaude"]);
});

test("VM-R7: an existing checkout with another origin is never touched", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "git@github.com:me/shop.git" } });
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /\/home\/agent\/shop.*git@github\.com:me\/shop\.git/);
});

test("VM-R7: without the host's SSH key (VM-S3b not built), a clone can't be planned", () => {
  const plan = planProvisionVm(config, { ...facts, hostKey: null });
  assert.match(plan.stops.join("\n"), /\/etc\/ssh\/ssh_host_ed25519_key\.pub/);
  const cloned = planProvisionVm(config, { ...facts, hostKey: null, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git" } });
  assert.deepEqual(cloned.stops, [], "once cloned, the host key is no longer needed");
});

test("VM-R7: stops before anything when the VM can't be reached or read", () => {
  const stopsOf = (overrides) => planProvisionVm(config, { ...facts, ...overrides }).stops.join("\n");
  assert.match(stopsOf({ projectName: "nope", probe: null }), /unknown project nope/);
  assert.match(stopsOf({ domainRunning: false, address: null, probe: null }), /nbs-shop is not running/);
  assert.match(stopsOf({ knownHostsExists: false, probe: null }), /no recorded host key for nbs-shop/);
  assert.match(stopsOf({ userKeyUsable: false, probe: null }), /ssh-add/);
  assert.match(stopsOf({ probe: null, probeError: "Permission denied" }), /cannot read nbs-shop's state over SSH: Permission denied/);
  assert.match(stopsOf({ commands: { ...facts.commands, rsync: null } }), /missing tools: rsync/);
});

test("VM-R7: the clone needs the VM's push key authorized on the host (VM-R4): the plan says so", () => {
  assert.ok(planProvisionVm(config, facts).notes.some((note) => /authorize-vm/.test(note)));
});

test("VM-R9: Claude is proved to work with one tiny headless call", () => {
  const check = planProvisionVm(config, facts).actions.at(-1);
  assert.equal(check.type, "checkClaude");
  assert.match(check.script, /^claude -p /);
  assert.ok(claudeAnswered("Welcome to the VM\nOK\n"));
  assert.ok(claudeAnswered("OK."));
  assert.ok(!claudeAnswered("OK\nError: quota exceeded"), "only the last line counts");
  assert.ok(!claudeAnswered("NOT OK"));
  assert.ok(claudeNeedsLogin("Invalid API key · Please run /login"));
  assert.ok(!claudeNeedsLogin("Error: getaddrinfo ENOTFOUND api.anthropic.com"));
});

test("VM-R7: the probe only reads, and its answer is parsed into facts", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  // AGC-R8: the staged kit's --dry-run is the one install it runs (it plans, never writes).
  const dryRun = '"$k/install.mjs" --tool "$t" --vm --dry-run';
  assert.ok(script.includes(dryRun));
  assert.doesNotMatch(script.replaceAll(dryRun, ""), /\b(clone|install|rm|mv)\b|\bmise trust\b/);
  assert.doesNotMatch(script, />>|[^2]>\s*[^/&]/, "no redirection except to /dev/null");
  assert.deepEqual(parseProbe(`repo=yes\norigin=nbs-host:/srv/nbs/shop.git\nhost=ssh-ed25519 AAAAC3NzaHostKey\nmise-config=yes\nmise-missing=yes\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`), {
    ok: true,
    value: { repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", miseConfig: true, miseMissing: true, testHost: null, logServe: NOTHING, logKeys: NOTHING, ...settingsRight },
  });
  assert.equal(parseProbe("bash: no job control in this shell\nrepo=maybe\n").ok, false);
  assert.equal(parseProbe("").ok, false);
});

test("VM-R7: the output is kept in a log file on the host", () => {
  assert.equal(provisionLogPath("/home/me/.local/state", "shop", "20261203T010000Z"), "/home/me/.local/state/nbs/provision-vm/shop-20261203T010000Z.log");
});

test("VM-R8: every action has a printed description", () => {
  for (const action of planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", miseConfig: true, miseMissing: true } }).actions.concat(planProvisionVm(config, facts).actions)) {
    assert.doesNotThrow(() => describeAction(action), action.type);
  }
});

test("VM-D12: a VM holding another key for the host stops before the clone, and a matching key skips the pin", () => {
  const other = planProvisionVm(config, { ...facts, probe: { ...freshVm, hostKey: "ssh-ed25519 AAAAOtherKey" } });
  assert.equal(other.actions.length, 0);
  assert.match(other.stops.join("\n"), /another key for the host 192\.168\.122\.1/);
  const same = planProvisionVm(config, { ...facts, probe: { ...freshVm, hostKey: "ssh-ed25519 AAAAC3NzaHostKey" } });
  assert.deepEqual(types(same), ["cloneRepo", "checkClaude"]);
});

test("VM-D16: text from the VM is printable only: no escape sequences reach the terminal or the log", () => {
  assert.equal(printable("ok\x1b]52;c;ZWNobyBoaQ==\x07\r\nnext\tcol"), "ok?]52;c;ZWNobyBoaQ==??\nnext\tcol");
  assert.equal(parseProbe(`repo=yes\norigin=x\x1b[2Jy\nhost=\nmise-config=no\nmise-missing=no\nkit=yes\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`).ok, false);
  assert.equal(parseProbe(`repo=yes\norigin=${"a".repeat(501)}\nhost=\nmise-config=no\nmise-missing=no\nkit=yes\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`).ok, false);
});

test("VM-R7: every step has a time limit, and the kit copy an rsync timeout", () => {
  for (const action of planProvisionVm(config, facts).actions) assert.ok(action.timeoutMinutes > 0, action.type);
  assert.ok(copyKitArgs({ from: "/k", to: "/v", address: "192.168.122.50", knownHostsFile: "/vm/k" }).includes("--timeout=120"));
});

test("VM-R7: a known_hosts path with spaces stops before the VM is contacted", () => {
  assert.match(planProvisionVm(config, { ...facts, knownHostsFile: "/my vms/k", probe: null }).stops.join("\n"), /a path with spaces/);
});

// DEV-R4: the test-host profile (projects.<name>.testHost).
const testHostConfig = { ...config, projects: [{ name: "shop", owner: "me", repo: "shop", testHost: true }] };
const bareTestHost = { missingPackages: [...TEST_HOST_PACKAGES], libvirtGroup: false, managerGroup: false, innerNetwork: "", ownAddress: "192.168.122.50/24", sshDropin: "", marker: false };
const doneTestHost = {
  missingPackages: [],
  libvirtGroup: true,
  managerGroup: true,
  innerNetwork: INNER_NETWORK.address,
  ownAddress: "192.168.122.50/24",
  sshDropin: createHash("sha256").update(sshDropinContent()).digest("hex"),
  marker: true,
};
const clonedVm = { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", kit: true };
const testHostFacts = (testHost, probe = clonedVm) => ({ ...facts, probe: { ...probe, testHost } });
const TEST_HOST_STEPS = ["testHostPackages", "testHostGroup", "testHostManager", "testHostNetwork", "testHostSshd", "testHostMarker"];

test("DEV-R4: only a testHost VM's probe reads the test-host state", () => {
  const plain = probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: false });
  const testHost = probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: true });
  assert.doesNotMatch(plain, /th-/);
  for (const key of ["th-missing", "th-group", "th-manager", "th-net", "th-own", "th-sshd", "th-marker"]) assert.match(testHost, new RegExp(`${key}=`), key);
  assert.match(testHost, /sudo -n virsh/, "the probe only reads, as root without a password prompt");
  assert.match(testHost, /\/etc\/nbs\/test-host/);
});

test("DEV-R4: the probe's test-host answer is parsed and checked", () => {
  const base = `repo=yes\norigin=nbs-host:/srv/nbs/shop.git\nhost=\nmise-config=no\nmise-missing=no\nkit=yes\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`;
  const answer = `${base}th-missing=qemu-utils xorriso\nth-group=no\nth-manager=no\nth-net=\nth-own=192.168.122.50/24\nth-sshd=none\nth-marker=no\n`;
  const parsed = parseProbe(answer);
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.value.testHost, { missingPackages: ["qemu-utils", "xorriso"], libvirtGroup: false, managerGroup: false, innerNetwork: "", ownAddress: "192.168.122.50/24", sshDropin: "", marker: false });
  assert.equal(parseProbe(base).value.testHost, null, "no th- lines: not a test host");
  assert.equal(parseProbe(answer.replace("qemu-utils xorriso", "evil;rm")).ok, false, "only the profile's own package names are accepted");
  assert.equal(parseProbe(answer.replace("th-own=192.168.122.50/24", "th-own=nope")).ok, false);
});

test("DEV-R4: a bare testHost VM gets packages, the libvirt group, the inner network, the SSH drop-in and the marker, before the checkout steps", () => {
  const plan = planProvisionVm(testHostConfig, testHostFacts(bareTestHost));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), [...TEST_HOST_STEPS, "checkClaude"]);
  for (const action of plan.actions) assert.doesNotThrow(() => describeAction(action), action.type);
});

test("DEV-R4: a testHost VM already set up plans no test-host step; a plain VM never gets one", () => {
  assert.deepEqual(types(planProvisionVm(testHostConfig, testHostFacts(doneTestHost))), ["checkClaude"]);
  assert.deepEqual(types(planProvisionVm(config, { ...facts, probe: clonedVm })), ["checkClaude"]);
});

test("DEV-R4: only the missing packages are installed, without prompts, as root", () => {
  const install = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, missingPackages: ["xorriso"] })).actions[0];
  assert.equal(install.type, "testHostPackages");
  assert.deepEqual(install.packages, ["xorriso"]);
  assert.match(install.script, /DEBIAN_FRONTEND=noninteractive/);
  assert.match(install.script, /sudo -n .*apt-get install -y .*'xorriso'/);
  assert.ok(TEST_HOST_PACKAGES.includes("libvirt-daemon-system") && TEST_HOST_PACKAGES.includes("qemu-system-x86") && TEST_HOST_PACKAGES.includes("virtinst"));
});

test("DEV-R4: agent joins group libvirt", () => {
  const group = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, libvirtGroup: false })).actions[0];
  assert.equal(group.type, "testHostGroup");
  assert.match(group.script, /sudo -n usermod -aG libvirt agent/);
});

test("DEV-R4: the user manager is restarted when it lacks the group, never while the director runs, and checked from a service", () => {
  const plan = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, managerGroup: false }));
  assert.deepEqual(types(plan), ["testHostManager", "checkClaude"]);
  const script = plan.actions[0].script;
  assert.match(script, /^if .*tmux has-session.*; then .*exit 3; fi$/m, "refused while the director runs");
  assert.ok(script.indexOf("exit 3") < script.indexOf("systemctl restart user@"), "the refusal comes first");
  assert.match(script, /sudo -n systemctl restart user@\$\(id -u agent\)\.service/);
  assert.match(script, /systemd-run --user --pipe --wait .*id -nG/, "read from a service, not the login");
  assert.ok(script.lastIndexOf("systemd-run") > script.indexOf("systemctl restart"), "checked after the restart");
  assert.match(script, /is-active --quiet default\.target \|\| \{[^}]*exit 1; \}/, "a manager that didn't come back fails the step");
  assert.match(script, /\[ "\$\(\{ if timeout 30 systemd-run [^]*\)" = yes \] \|\| \{[^}]*exit 1; \}/, "the service's answer decides the exit code, without the no-manager shortcut");
  assert.ok(script.includes(directorRunning("shop")), "the director's own running test");
  assert.match(script, /systemctl --user is-enabled nbs-director@shop\.service[^\n]*= enabled \]; then [^\n]*exit 3; fi/, "refused too while the director's unit is enabled: the restart would start it");
  assert.ok(script.indexOf("is-enabled") < script.indexOf("systemctl restart user@"), "the enabled check comes before the restart");
  assert.doesNotThrow(() => describeAction(plan.actions[0]));
  const probe = probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: true });
  assert.match(probe, /th-manager=.*systemd-run --user --pipe/);
  assert.match(
    probe,
    /th-manager=\$\(\{ [^;]*; if systemctl is-failed --quiet user@\$\(id -u\)\.service[^;]*; then echo no; elif ! systemctl --user is-active --quiet default\.target[^;]*; then echo yes; else if timeout 10 systemd-run --user --pipe --wait --quiet id -nG[^;]*grep -qx libvirt; then echo yes; else echo no; fi; fi; \}\)/,
    "a failed manager: no; none running: nothing stale (yes); a running one: the answer of a service it starts",
  );
  assert.match(planProvisionVm(testHostConfig, testHostFacts(bareTestHost)).notes.join("\n"), /next login.*SSH sessions opened before/, "the SSH note while the group is added");
  assert.doesNotMatch(planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, managerGroup: false })).notes.join("\n"), /SSH sessions/, "no SSH note once the group is there");
  const noManager = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, libvirtGroup: false, managerGroup: true }));
  assert.deepEqual(types(noManager).slice(0, 2), ["testHostGroup", "testHostManager"], "group missing: the manager is restarted too, even if the probe found none");
  assert.doesNotMatch(planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, managerGroup: false })).notes.join("\n"), /director runs/, "no note without a director");
  const joined = planProvisionVm(testHostConfig, testHostFacts({ ...bareTestHost }));
  assert.ok(types(joined).indexOf("testHostManager") > types(joined).indexOf("testHostGroup"), "after the group is added");
  assert.match(planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, managerGroup: false }, { ...clonedVm, directorSession: true })).notes.join("\n"), /director runs.*user manager/);
});

test("DEV-R4, DEV-D2: the inner network keeps the name default, on a subnet that doesn't overlap the VM's own", () => {
  assert.deepEqual(INNER_NETWORK, { subnet: "192.168.123.0/24", address: "192.168.123.1" });
  const xml = innerNetworkXml();
  assert.match(xml, /<name>default<\/name>/);
  assert.match(xml, /<forward mode=['"]nat['"]/);
  assert.match(xml, /<ip address=['"]192\.168\.123\.1['"] netmask=['"]255\.255\.255\.0['"]>/);
  assert.match(xml, /<range start=['"]192\.168\.123\.2['"] end=['"]192\.168\.123\.254['"]/);
  const network = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, innerNetwork: "192.168.122.1" })).actions[0];
  assert.equal(network.type, "testHostNetwork");
  assert.match(network.script, /net-destroy default/);
  assert.match(network.script, /net-define/);
  assert.match(network.script, /net-autostart default/);
  assert.match(network.script, /net-start default/);
});

test("DEV-R4: a VM whose own address is in the inner subnet stops the test-host steps", () => {
  const plan = planProvisionVm(testHostConfig, testHostFacts({ ...bareTestHost, ownAddress: "192.168.123.7/24" }));
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /192\.168\.123\.0\/24/);
});

test("DEV-R4, VM-D17: the SSH drop-in keeps agent's access whatever DHCP gives, checked by sshd before any restart", () => {
  assert.equal(SSH_DROPIN_FILE, "/etc/ssh/sshd_config.d/05-nbs-dev.conf");
  assert.match(sshDropinContent(), /^AllowUsers agent$/m);
  assert.match(sshDropinContent(), /^ListenAddress 0\.0\.0\.0$/m);
  const sshd = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, sshDropin: "0".repeat(64) })).actions[0];
  assert.equal(sshd.type, "testHostSshd");
  assert.match(sshd.script, /sshd -t/);
  assert.ok(sshd.script.indexOf("sshd -t") < sshd.script.indexOf("restart"), "the config is checked before sshd restarts");
});

test("DEV-R4, DEV-R6: the marker is /etc/nbs/test-host", () => {
  assert.equal(TEST_HOST_MARKER, "/etc/nbs/test-host");
  const marker = planProvisionVm(testHostConfig, testHostFacts({ ...doneTestHost, marker: false })).actions[0];
  assert.equal(marker.type, "testHostMarker");
  assert.match(marker.script, /\/etc\/nbs\/test-host/);
});

test("DEV-R4: on a test host, a checkout that can't be handled skips the checkout steps instead of stopping the test-host ones", () => {
  const foreign = planProvisionVm(testHostConfig, testHostFacts(bareTestHost, { ...freshVm, repo: true, origin: "" }));
  assert.deepEqual(foreign.stops, []);
  assert.deepEqual(types(foreign), [...TEST_HOST_STEPS, "checkClaude"]);
  assert.match(foreign.notes.join("\n"), /checkout steps skipped/);
  assert.match(foreign.notes.join("\n"), /origin \(none\)/);
  const noHostKey = planProvisionVm(testHostConfig, { ...testHostFacts(bareTestHost, freshVm), hostKey: null });
  assert.deepEqual(noHostKey.stops, []);
  assert.ok(!types(noHostKey).includes("cloneRepo"));
  assert.match(noHostKey.notes.join("\n"), /checkout steps skipped/);
});

// Added after review round 1 of DEV-S2 (findings DEV-F1, F3, F4, F5 and minor ones).
const stepOf = (type, testHost) => planProvisionVm(testHostConfig, testHostFacts(testHost)).actions.find((action) => action.type === type);

test("DEV-R4 (DEV-F1): the inner network's old definition is removed before the new one is defined", () => {
  const { script } = stepOf("testHostNetwork", { ...doneTestHost, innerNetwork: "" });
  assert.match(script, /net-undefine default/);
  assert.ok(script.indexOf("net-undefine") < script.indexOf("net-define"));
});

test("DEV-R4 (DEV-F3): after the install, libvirt's stock network no longer starts at boot unless it is the inner one", () => {
  const { script } = stepOf("testHostPackages", { ...doneTestHost, missingPackages: ["libvirt-daemon-system"] });
  assert.match(script, /net-autostart --disable default/);
  assert.match(script, /192\.168\.123\.1/);
  assert.ok(script.indexOf("apt-get install") < script.indexOf("net-autostart --disable"));
});

test("DEV-R4 (DEV-F5): ssh.socket gets ReusePort, so the copy's bridge address can share port 22 with 0.0.0.0", () => {
  assert.equal(SSH_SOCKET_DROPIN_FILE, "/etc/systemd/system/ssh.socket.d/05-nbs-dev.conf");
  assert.match(sshSocketDropinContent(), /^\[Socket\]$/m);
  assert.match(sshSocketDropinContent(), /^ReusePort=yes$/m);
  const { script } = stepOf("testHostSshd", { ...doneTestHost, sshDropin: "" });
  assert.ok(script.includes(SSH_SOCKET_DROPIN_FILE));
  assert.ok(script.indexOf(SSH_SOCKET_DROPIN_FILE) < script.indexOf("daemon-reload"), "written before systemd reads it");
  const probe = probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: true });
  assert.ok(probe.includes(SSH_SOCKET_DROPIN_FILE), "the probe checks it too: a missing one reruns the step");
  assert.ok(probe.includes(createHash("sha256").update(sshSocketDropinContent()).digest("hex")));
});

test("DEV-R4 (DEV-F4): if ssh.socket can't restart, sshd is started on its own and the step fails", () => {
  const { script } = stepOf("testHostSshd", { ...doneTestHost, sshDropin: "" });
  assert.match(script, /if ! sudo -n systemctl restart ssh\.socket; then sudo -n systemctl start --job-mode=ignore-dependencies ssh\.service;.*exit 1; fi/, "ssh.service requires ssh.socket");
});

test("DEV-R4 (round 2): a failed ssh.socket reruns the SSH step, which then takes the socket path; ReusePort only after sshd -t", () => {
  assert.match(probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: true }), /! systemctl is-failed --quiet ssh\.socket; then echo "th-sshd=/);
  const { script } = stepOf("testHostSshd", { ...doneTestHost, sshDropin: "" });
  assert.match(script, /if systemctl is-enabled --quiet ssh\.socket; then/);
  assert.ok(script.indexOf("sshd -t") < script.indexOf(SSH_SOCKET_DROPIN_FILE), "a refused config leaves the socket untouched");
});

test("DEV-R4: a leftover backup of the SSH drop-in is removed before a new one is made", () => {
  const { script } = stepOf("testHostSshd", { ...doneTestHost, sshDropin: "" });
  assert.ok(script.indexOf(`rm -f ${SSH_DROPIN_FILE}.old`) < script.indexOf("cp -p"));
});

test("DEV-R4: a held package counts as installed", () => {
  assert.match(probeScript({ project: "shop", hostAddress: "192.168.122.1", testHost: true }), /grep -q 'ok installed\$'/);
});

test("DEV-R4: a VM without an IPv4 default route stops with a clear reason", () => {
  const base = `repo=yes\norigin=nbs-host:/srv/nbs/shop.git\nhost=\nmise-config=no\nmise-missing=no\nkit=yes\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`;
  const parsed = parseProbe(`${base}th-missing=\nth-group=yes\nth-manager=yes\nth-net=\nth-own=\nth-sshd=none\nth-marker=no\n`);
  assert.ok(parsed.ok);
  const plan = planProvisionVm(testHostConfig, testHostFacts(parsed.value.testHost));
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /no IPv4 default route/);
});

test("DEV-D3: on a test host, another key pinned for the host skips the checkout too; a plain VM still stops", () => {
  const pinned = { ...freshVm, hostKey: "ssh-ed25519 AAAAOther" };
  const testHost = planProvisionVm(testHostConfig, testHostFacts(doneTestHost, pinned));
  assert.deepEqual(testHost.stops, []);
  assert.deepEqual(types(testHost), ["checkClaude"]);
  assert.match(testHost.notes.join("\n"), /checkout steps skipped: .*another key/);
  assert.match(planProvisionVm(config, { ...facts, probe: pinned }).stops.join("\n"), /another key/);
  assert.match(planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "" } }).stops.join("\n"), /origin \(none\)/);
});

// HRLY-R9: the log key's side in the VM.
const LOG_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOcurrentcurrentcurrentcurrentcurrentcurr";
const NEXT_LOG_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOnextnextnextnextnextnextnextnextnextnext";
const sha = (text) => createHash("sha256").update(text).digest("hex");
const readyVm = { repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", miseConfig: false, miseMissing: false, kit: true, logServe: NOTHING, logKeys: NOTHING, ...settingsRight };
const keyed = (probe, published = [`${LOG_KEY} nbs-log-copy:shop\n`]) => ({ ...facts, probe, publishedLogKeys: published });

test("HRLY-R9: the probe reports the wrapper's and the marked authorized_keys lines' hashes, read-only", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.match(script, /log-serve=/);
  assert.match(script, /log-keys=/);
  assert.match(script, / nbs-log-copy:shop\$/);
  assert.match(script, /LC_ALL=C sort/, "sorted bytewise, like authorizedLinesHash");
  assert.doesNotMatch(script, />>|[^2]>\s*[^/&]/, "no redirection except to /dev/null");
  const parsed = parseProbe(`repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${"a".repeat(64)}\nlog-keys=${"b".repeat(64)}\n${settingsLines}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.logServe, "a".repeat(64));
  assert.equal(parsed.value.logKeys, "b".repeat(64));
  assert.equal(parseProbe("repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=; rm -rf /\n").ok, false);
});

test("HRLY-R9: with a published key, the wrapper is installed and the key authorized; done again, nothing to do", () => {
  const plan = planProvisionVm(config, keyed(readyVm));
  assert.deepEqual(types(plan), ["installLogServe", "authorizeLogKeys", "checkClaude"]);
  const [install, authorize] = plan.actions;
  assert.match(install.script, /sudo -n/);
  assert.match(install.script, /\/usr\/local\/libexec\/nbs\/log-serve/);
  assert.deepEqual(authorize.lines, [`from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${LOG_KEY} nbs-log-copy:shop`]);
  const lines = authorize.lines;
  const done = planProvisionVm(config, keyed({ ...readyVm, logServe: sha(logServeScript("shop") + logServeConfig("shop")), logKeys: authorizedLinesHash(lines) }));
  assert.deepEqual(types(done), ["checkClaude"]);
});

test("HRLY-R9: authorizing replaces only the marked lines: the user's key and others stay, the file is replaced whole", () => {
  const { script } = planProvisionVm(config, keyed(readyVm)).actions.find((action) => action.type === "authorizeLogKeys");
  assert.match(script, /grep -v -E ' nbs-log-copy:shop\$'/);
  assert.match(script, /mktemp/);
  assert.match(script, /mv -f/);
  assert.match(script, /chmod 600/);
});

test("HRLY-R9, HRLY-D6: during a rotation both published keys are authorized; after it, only the new one", () => {
  const both = planProvisionVm(config, keyed(readyVm, [`${LOG_KEY} nbs-log-copy:shop\n`, `${NEXT_LOG_KEY} nbs-log-copy:shop\n`]));
  assert.equal(both.actions.find((action) => action.type === "authorizeLogKeys").lines.length, 2);
  const oldOnly = authorizedLinesHash([`from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${LOG_KEY} nbs-log-copy:shop`]);
  const after = planProvisionVm(config, keyed({ ...readyVm, logServe: sha(logServeScript("shop") + logServeConfig("shop")), logKeys: oldOnly }, [`${NEXT_LOG_KEY} nbs-log-copy:shop\n`]));
  assert.deepEqual(after.actions.find((action) => action.type === "authorizeLogKeys").lines, [`from="192.168.122.1",restrict,command="/usr/local/libexec/nbs/log-serve shop" ${NEXT_LOG_KEY} nbs-log-copy:shop`]);
});

test("HRLY-R9: no published key yet: no log-key step, a note with the vm-log-key line", () => {
  const plan = planProvisionVm(config, keyed({ ...readyVm, logKeys: authorizedLinesHash([]) }, []));
  assert.deepEqual(types(plan), ["checkClaude"]);
  assert.match(plan.notes.join("\n"), /sudo .*vm-log-key\.mjs shop/);
});

test("HRLY-R9: no published key any more, but marked lines left in the VM: they are removed", () => {
  const plan = planProvisionVm(config, keyed({ ...readyVm, logKeys: "c".repeat(64) }, []));
  assert.deepEqual(types(plan), ["authorizeLogKeys", "checkClaude"]);
  assert.deepEqual(plan.actions[0].lines, []);
});

test("HRLY-R9: a published key that isn't one stops before anything is changed", () => {
  const plan = planProvisionVm(config, keyed(readyVm, ["ssh-rsa AAAAB3 x\n"]));
  assert.match(plan.stops.join("\n"), /vm-keys\/shop/);
  assert.deepEqual(plan.actions, []);
});

test("HRLY-R9: the log-key steps' printed lines name the wrapper and the key's marker (the test host looks for them)", () => {
  const [install, authorize] = planProvisionVm(config, keyed(readyVm)).actions;
  assert.match(describeAction(install), /nbs\/log-serve/);
  assert.match(describeAction(authorize), /nbs-log-copy:shop/);
});

test("HRLY-R9: the probe's two hash lines are required, and must be hashes", () => {
  const base = "repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\n";
  assert.equal(parseProbe(base).ok, false);
  assert.equal(parseProbe(`${base}log-serve=${NOTHING}\n`).ok, false);
  assert.equal(parseProbe(`${base}log-serve=\nlog-keys=${NOTHING}\n`).ok, false);
  assert.equal(parseProbe(`${base}log-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines}`).ok, true);
});

test("HRLY-R9: the wrapper's settings are installed with it, and the probe hashes both", () => {
  const [install] = planProvisionVm(config, keyed(readyVm)).actions;
  assert.match(install.script, /\/usr\/local\/libexec\/nbs\/log-serve\.conf/);
  assert.match(probeScript({ project: "shop", hostAddress: "192.168.122.1" }), /cat \/usr\/local\/libexec\/nbs\/log-serve \/usr\/local\/libexec\/nbs\/log-serve\.conf/);
  const configOnlyChanged = planProvisionVm(config, keyed({ ...readyVm, logServe: sha(logServeScript("shop")) }));
  assert.ok(types(configOnlyChanged).includes("installLogServe"));
});

test("HRLY-R9, HRLY-D6: a published key that can't be read stops: never taken as absent (that would revoke a working key)", () => {
  const plan = planProvisionVm(config, { ...keyed({ ...readyVm, logKeys: "c".repeat(64) }), publishedLogKeys: { error: "/etc/nbs/vm-keys/shop.pub: EACCES" } });
  assert.match(plan.stops.join("\n"), /can't be read: .*EACCES/);
  assert.ok(!types(plan).includes("authorizeLogKeys"));
});

test("HRLY-R9: removing the marked lines says so: it doesn't read as an authorization", () => {
  const [remove] = planProvisionVm(config, keyed({ ...readyVm, logKeys: "c".repeat(64) }, [])).actions;
  assert.match(describeAction(remove), /^remove the factory's log-key lines marked nbs-log-copy:shop/);
});

test("HRLY-R9: a linked authorized_keys is never replaced by a plain file: the script stops", () => {
  const { script } = planProvisionVm(config, keyed(readyVm)).actions.find((action) => action.type === "authorizeLogKeys");
  assert.match(script, /\[ -L "\$f" \] && \{ echo "\$f is a link[^"]*" >&2; exit 1; \}/);
  assert.ok(script.indexOf("-L") < script.indexOf("mktemp"), "checked before anything is written");
});

// VM-R11: the factory's Claude settings in an existing VM.
test("VM-R11: the probe reads the managed settings' hash (the read restriction and env-guard's answer no longer: AGC-R8)", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.match(script, /claude-managed=\$\(cat \/etc\/claude-code\/managed-settings\.json 2>\/dev\/null \| sha256sum \| cut -d ' ' -f 1\)/);
  assert.doesNotMatch(script, /claude-block-reads=/, "the read restriction is the kit step's (AGC-R8)");
  assert.doesNotMatch(script, /claude-guard=/);
  const lines = `repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n`;
  assert.equal(parseProbe(lines).ok, false, "the settings lines are required");
  assert.equal(parseProbe(lines + settingsLines.replace(MANAGED, "nope")).ok, false);
  assert.equal(parseProbe(lines + settingsLines).ok, true);
});

test("VM-R11: settings already right: nothing to do for them", () => {
  const plan = planProvisionVm(config, facts);
  assert.ok(!types(plan).includes("writeManagedSettings"));
  assert.doesNotMatch(plan.notes.join("\n"), /env-guard/);
});

test("VM-R11, AGC-R8: other managed settings are replaced (root, 644) before the Claude check; the read restriction goes with the kit step", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, claudeManaged: NOTHING, agentKitPlan: "changes" } });
  const write = plan.actions.find((action) => action.type === "writeManagedSettings");
  assert.ok(write, types(plan).join(", "));
  assert.ok(types(plan).includes("bringAgentKit"));
  assert.match(write.script, /sudo -n /);
  assert.ok(write.script.includes(Buffer.from(MANAGED_SETTINGS.trim()).toString("base64")), "the image's content, base64 (no quoting)");
  assert.match(write.script, /\/etc\/claude-code\/managed-settings\.json/);
  assert.match(write.script, /644/);
  assert.ok(types(plan).indexOf("writeManagedSettings") < types(plan).indexOf("checkClaude"));
  assert.ok(describeAction(write).length > 0);
});

test("AGC-R8: the env-guard note is retired: env-guard comes from the kit, which provision-vm brings", () => {
  for (const probe of [freshVm, { ...freshVm, agentKit: NOTHING, agentKitPlan: "missing" }, { ...freshVm, agentKitPlan: "changes" }]) {
    assert.doesNotMatch(planProvisionVm(config, { ...facts, probe }).notes.join("\n"), /env-guard|dotfiles/);
  }
});

// VM-R12: a default goals.md for the director, written once.
test("VM-R12: the probe says whether the director's goals.md is there (a link counts: never written through)", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.ok(script.includes(`echo "director-goals=$(yn sh -c '[ -e "$HOME/director/shop/goals.md" ] || [ -L "$HOME/director/shop/goals.md" ]')"`), script);
  assert.equal(parseProbe(`repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines.replace("director-goals=yes\n", "")}`).ok, false, "required");
  assert.equal(parseProbe(`repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines.replace("director-goals=yes", "director-goals=no")}`).value.directorGoals, false);
});

test("VM-R12: no goals.md: the default is written as agent, private, never over a file (linked into place), with a note saying where to write the goals", async () => {
  const { defaultGoals } = await import("./director-goals.mjs");
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, directorGoals: false } });
  const write = plan.actions.find((action) => action.type === "writeDefaultGoals");
  assert.ok(write, types(plan).join(", "));
  assert.equal(write.path, "/home/agent/director/shop/goals.md");
  assert.ok(write.script.includes(Buffer.from(defaultGoals("shop")).toString("base64")), "the content, base64");
  assert.match(write.script, /^umask 077; mkdir -p \/home\/agent\/director\/shop && /);
  assert.match(write.script, /ln -T "\$t" \/home\/agent\/director\/shop\/goals\.md/);
  assert.doesNotMatch(write.script, /sudo/);
  assert.ok(types(plan).indexOf("writeDefaultGoals") < types(plan).indexOf("checkClaude"));
  assert.match(plan.notes.join("\n"), /write the director's goals in nbs-shop:~\/director\/shop\/goals\.md/);
  assert.ok(describeAction(write).includes("/home/agent/director/shop/goals.md"));
});

test("VM-R12: a goals.md already there (the user's) is never touched: no step, no note", () => {
  const plan = planProvisionVm(config, facts);
  assert.ok(!types(plan).includes("writeDefaultGoals"));
  assert.doesNotMatch(plan.notes.join("\n"), /goals\.md/);
});

// VM-R14: the director's folder under git.
test("VM-R14: the probe says whether the director's folder has its .git (required)", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.ok(script.includes(`echo "director-repo=$(yn sh -c '[ -e "$HOME/director/shop/.git" ] || [ -L "$HOME/director/shop/.git" ]')"`), script);
  assert.equal(parseProbe(`repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines.replace("director-repo=yes\n", "")}`).ok, false, "required");
  assert.equal(parseProbe(`repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${settingsLines.replace("director-repo=yes", "director-repo=no")}`).value.directorRepo, false);
});

test("VM-R14: no repo yet: one step makes it, as agent, after the default goals.md and before Claude's check", async () => {
  const { initDirectorRepoScript } = await import("./director-goals.mjs");
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, directorGoals: false, directorRepo: false } });
  const init = plan.actions.find((action) => action.type === "initDirectorRepo");
  assert.ok(init, types(plan).join(", "));
  assert.equal(init.path, "/home/agent/director/shop");
  assert.equal(init.script, initDirectorRepoScript("shop"));
  assert.ok(types(plan).indexOf("writeDefaultGoals") < types(plan).indexOf("initDirectorRepo"));
  assert.ok(types(plan).indexOf("initDirectorRepo") < types(plan).indexOf("checkClaude"));
  assert.match(describeAction(init), /\/home\/agent\/director\/shop.*git/);
});

test("VM-R14: a repo already there: no step", () => {
  assert.ok(!types(planProvisionVm(config, facts)).includes("initDirectorRepo"));
});

// VM-R15: the checkout and the director's folder trusted in advance (no folder-trust prompt at the first start).
const probeWith = (lines) => `repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n${lines}`;

test("VM-R15: the probe asks whether both folders are trusted in ~/.claude.json (required: yes, no or the kind of error)", async () => {
  const { trustCheckCommand } = await import("./vm-claude-settings.mjs");
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.ok(script.includes(`echo "claude-trust=$(${trustCheckCommand("/home/agent/.claude.json", ["/home/agent/shop", "/home/agent/director/shop"])})"`), script);
  assert.equal(parseProbe(probeWith(settingsLines.replace("claude-trust=yes\n", ""))).ok, false, "required");
  for (const answer of ["yes", "no", "error-link", "error-read", "error-json", "error-projects", "error-entry"]) {
    assert.equal(parseProbe(probeWith(settingsLines.replace("claude-trust=yes", `claude-trust=${answer}`))).value.claudeTrust, answer);
  }
  for (const refused of ["maybe", "error", "error-other"]) {
    assert.equal(parseProbe(probeWith(settingsLines.replace("claude-trust=yes", `claude-trust=${refused}`))).ok, false, `${refused} refused`);
  }
});

test("VM-R15: not trusted yet: one step trusts the checkout and the director's folder, as agent, before Claude's check", async () => {
  const { trustFoldersCommand } = await import("./vm-claude-settings.mjs");
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, claudeTrust: "no" } });
  const trust = plan.actions.find((action) => action.type === "trustFolders");
  assert.ok(trust, types(plan).join(", "));
  assert.equal(trust.path, "/home/agent/.claude.json");
  assert.deepEqual(trust.folders, ["/home/agent/shop", "/home/agent/director/shop"]);
  assert.equal(trust.script, trustFoldersCommand("/home/agent/.claude.json", ["/home/agent/shop", "/home/agent/director/shop"]));
  assert.ok(types(plan).indexOf("trustFolders") < types(plan).indexOf("checkClaude"));
  assert.ok(trust.timeoutMinutes > 0);
  assert.match(describeAction(trust), /\/home\/agent\/shop.*\/home\/agent\/director\/shop/);
});

test("VM-R15: both already trusted: no step (a second run plans nothing)", () => {
  assert.ok(!types(planProvisionVm(config, facts)).includes("trustFolders"));
});

test("VM-R15 (user, 2026-12-08): a broken ~/.claude.json is never rewritten: a clear warning says the trust prompt may appear and how to fix the file by hand", async () => {
  const fixes = {
    "error-link": /is a link.*replace it with a plain file.*chmod 600/,
    "error-read": /can't be read.*owner and mode/,
    "error-json": /isn't a JSON object.*repair it.*mv ~\/\.claude\.json/,
    "error-projects": /"projects".*isn't an object.*make it \{\}/,
    "error-entry": /entry under "projects".*isn't an object.*make that entry \{\}/,
  };
  const { TRUST_ANSWERS } = await import("./vm-claude-settings.mjs");
  // Every fault the probe can report has its warning: a new one without it would stall a director silently.
  assert.deepEqual(Object.keys(fixes), TRUST_ANSWERS.filter((answer) => answer.startsWith("error-")));
  for (const answer of ["yes", "no"]) {
    const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, claudeTrust: answer } });
    assert.ok(!plan.notes.some((note) => note.includes(".claude.json")), answer);
  }
  for (const [answer, fix] of Object.entries(fixes)) {
    const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, claudeTrust: answer } });
    assert.deepEqual(plan.stops, [], answer);
    assert.ok(types(plan).includes("checkClaude"), answer);
    assert.ok(!types(plan).includes("trustFolders"), answer);
    const warning = plan.notes.find((note) => note.includes(".claude.json"));
    assert.ok(warning, answer);
    assert.match(warning, /^Warning: ~\/\.claude\.json in nbs-shop /, answer);
    assert.match(warning, /folder-trust prompt/, answer);
    assert.match(warning, /\/home\/agent\/shop/, answer);
    assert.match(warning, /stall/, answer);
    assert.match(warning, /as agent/, answer);
    assert.match(warning, fix, answer);
    assert.match(warning, /run provision-vm again/, answer);
  }
});

// AGC-R8: provision-vm brings every VM to the kit.
const AGENT_KIT_PROBE = /^(agent-kit|agent-kit-plan|director-session)=/;

test("AGC-R8: the probe reads the staged kit's tree hash, its dry run for Claude Code and Codex, and the director's tmux session", () => {
  const script = probeScript({ project: "shop", hostAddress: "192.168.122.1" });
  assert.equal(VM_AGENT_KIT_DIR, "/home/agent/.local/share/nbs/agent-kit");
  assert.ok(script.includes("find . -type f -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum"), "the hash of the actual files, never a stamp");
  assert.ok(script.includes("for t in claude codex"), "both tools");
  assert.ok(script.includes('/opt/nbs/node/bin/node "$k/install.mjs" --tool "$t" --vm --dry-run'), "the factory's Node, the VM profile, a dry run");
  assert.match(script, /grep -x 'Nothing to do\.'/);
  assert.ok(script.includes('tmux has-session -t "=director-shop"'), "the director's own session, exact name");
  assert.doesNotMatch(script, /tmux (kill|new|send)/, "it only reads");
  const lines = `repo=no\norigin=\nhost=\nmise-config=no\nmise-missing=no\nkit=no\nlog-serve=${NOTHING}\nlog-keys=${NOTHING}\n`;
  const parsed = parseProbe(lines + settingsLines);
  assert.equal(parsed.ok, true, parsed.error);
  assert.equal(parsed.value.agentKit, AGENT_KIT);
  assert.equal(parsed.value.agentKitPlan, "nothing");
  assert.equal(parsed.value.directorSession, false);
  for (const value of ["changes", "missing"]) assert.equal(parseProbe(lines + settingsLines.replace("agent-kit-plan=nothing", `agent-kit-plan=${value}`)).value.agentKitPlan, value);
  assert.equal(parseProbe(lines + settingsLines.replace("director-session=no", "director-session=yes")).value.directorSession, true);
  for (const bad of [settingsLines.replace("agent-kit-plan=nothing", "agent-kit-plan=maybe"), settingsLines.replace(`agent-kit=${AGENT_KIT}`, "agent-kit=nope"), settingsLines.split("\n").filter((line) => !AGENT_KIT_PROBE.test(line)).join("\n")]) {
    assert.equal(parseProbe(lines + bad).ok, false, bad);
  }
});

test("AGC-R8: the host's kit hash is the probe's: sha256sum lines of ./path, sorted by bytes, hashed", () => {
  const sha = (text) => createHash("sha256").update(text).digest("hex");
  const files = [
    { path: "install.mjs", content: Buffer.from("b") },
    { path: "core/AGENTS.md", content: Buffer.from("a") },
    { path: "Z.md", content: Buffer.from("") },
  ];
  // C order: "./Z.md" < "./core/AGENTS.md" < "./install.mjs" (uppercase first).
  const expected = sha(`${sha("")}  ./Z.md\n${sha("a")}  ./core/AGENTS.md\n${sha("b")}  ./install.mjs\n`);
  assert.equal(agentKitHash(files), expected);
  assert.equal(agentKitHash([...files].reverse()), expected, "the order given doesn't matter");
  assert.equal(agentKitHash([]), NOTHING, "an empty or missing folder: the hash of nothing");
});

test("AGC-R8: a VM whose kit is current and plans nothing gets no kit step (a second run plans nothing)", () => {
  const plan = planProvisionVm(config, facts);
  assert.ok(!types(plan).some((type) => ["copyAgentKit", "bringAgentKit"].includes(type)), types(plan).join(", "));
});

test("AGC-R8: a staged kit older than the host's (or none) is copied, then the VM is brought to it, last before the Claude check", () => {
  for (const probe of [{ ...freshVm, agentKit: "b".repeat(64) }, { ...freshVm, agentKit: NOTHING, agentKitPlan: "missing" }]) {
    const plan = planProvisionVm(config, { ...facts, probe });
    const kinds = types(plan);
    assert.deepEqual(kinds.slice(-3), ["copyAgentKit", "bringAgentKit", "checkClaude"], kinds.join(", "));
    const copy = plan.actions.find((action) => action.type === "copyAgentKit");
    assert.equal(copy.from, "/factory/kit/agent-setup");
    assert.equal(copy.to, VM_AGENT_KIT_DIR);
    for (const action of plan.actions.filter((action) => /AgentKit$/.test(action.type))) assert.ok(describeAction(action).length > 0);
  }
});

test("AGC-R8: a current staged kit whose dry run plans changes (a hand change) is brought back, without a copy", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKitPlan: "changes" } });
  assert.ok(types(plan).includes("bringAgentKit"));
  assert.ok(!types(plan).includes("copyAgentKit"));
});

test("AGC-R8: bringing the kit checks the director's session first, installs both tools with --vm by the factory's Node, then checks a dry run plans nothing", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKitPlan: "changes" } });
  const { script } = plan.actions.find((action) => action.type === "bringAgentKit");
  const session = script.indexOf('tmux has-session -t "=director-shop"');
  const install = script.indexOf('/opt/nbs/node/bin/node "$k/install.mjs" --tool "$t" --vm ||');
  assert.ok(session >= 0 && install > session, "checked before anything is installed");
  assert.match(script, /exit 3/, "a running director: its own exit code, nothing changed");
  assert.ok(script.slice(session, install).includes("--dry-run"), "the files that would change are listed");
  assert.ok(script.includes(`k=${shellQuote(VM_AGENT_KIT_DIR)}`));
  assert.ok(script.slice(install).includes("--dry-run"), "checked afterwards");
  assert.match(script.slice(install), /grep -qx 'Nothing to do\.'/);
});

test("AGC-R8: the staged kit mirrors the host's: a file the kit dropped is removed from the copy", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKit: NOTHING, agentKitPlan: "missing" } });
  const args = copyAgentKitArgs(plan.actions.find((action) => action.type === "copyAgentKit"));
  assert.ok(args.includes("--delete"));
  assert.equal(args.at(-2), "/factory/kit/agent-setup/");
  assert.equal(args.at(-1), `agent@192.168.122.50:${VM_AGENT_KIT_DIR}/`);
  assert.ok(args.includes(`--rsync-path=mkdir -p /home/agent/.local/share/nbs && test ! -L /home/agent/.local/share/nbs && test ! -L ${VM_AGENT_KIT_DIR} && rsync`), "its parent made first (an older VM has none); never through a link (--delete would empty its target)");
  assert.ok(args.includes("--checksum"), "by content: a file changed in the VM with its time kept is copied again");
});

test("AGC-R8: a running director with a kit to bring is a note: the kit step will stop with nothing changed", () => {
  const running = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKitPlan: "changes", directorSession: true } });
  assert.deepEqual(running.stops, []);
  assert.match(running.notes.join("\n"), /director.*tmux session director-shop.*nbs-shop.*no agent file/i);
  const idle = planProvisionVm(config, { ...facts, probe: { ...freshVm, directorSession: true } });
  assert.doesNotMatch(idle.notes.join("\n"), /tmux session director-shop/, "nothing to bring: nothing to say");
});

test("AGC-R8: the kit copied is the host's committed tree; local changes in the host's folder are a note, never copied", () => {
  const dirty = planProvisionVm(config, { ...facts, agentKitDirty: true, probe: { ...freshVm, agentKit: NOTHING, agentKitPlan: "missing" } });
  assert.match(dirty.notes.join("\n"), /kit\/agent-setup has uncommitted changes.*last commit/);
  assert.doesNotMatch(planProvisionVm(config, facts).notes.join("\n"), /uncommitted changes/);
});

test("AGC-R8: a kit tree the host can't read (no checkout, a name sha256sum would escape) stops the run before the VM is changed", () => {
  const plan = planProvisionVm(config, { ...facts, agentKitError: "kit/agent-setup: not in a git checkout" });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /kit\/agent-setup: not in a git checkout/);
  assert.throws(() => agentKitHash([{ path: "a\\b", content: Buffer.from("") }]), /a\\b/);
  assert.throws(() => agentKitHash([{ path: "a\nb", content: Buffer.from("") }]), /name/);
});

test("AGC-R8: bringing the kit needs the factory's Node, and ends with env-guard denying unattended", async () => {
  const { GUARD_CHECK_COMMAND } = await import("./vm-claude-settings.mjs");
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKitPlan: "changes" } });
  const { script } = plan.actions.find((action) => action.type === "bringAgentKit");
  assert.ok(script.startsWith("[ -x /opt/nbs/node/bin/node ] || {"), script.split("\n")[0]);
  assert.match(script.split("\n")[0], /re-create/);
  const lines = script.split("\n");
  assert.ok(lines.at(-1).includes(GUARD_CHECK_COMMAND) && /= deny/.test(lines.at(-1)), lines.at(-1));
});

test("AGC-R8: whenever the kit step runs, a note says Codex skips its hooks until they are trusted in the VM", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, agentKitPlan: "changes" } });
  assert.match(plan.notes.join("\n"), /Codex in nbs-shop skips its hooks.*guard.*session log.*trust/i);
  assert.doesNotMatch(planProvisionVm(config, facts).notes.join("\n"), /Codex in nbs-shop/);
});

// ---- WS-R7, WS-R10, WS-S3a: with layout split, the VM's origin is its mailbox ----
// LAY-S1: the old layout under the same root (LAY-S5 adds --from).
const moved = { ...config, layout: "split" };
const newUrl = "nbs-host:/srv/nbs/exchange/shop/mailbox.git";

test("WS-R7, WS-S3a: with the setting, the clone comes from the mailbox", () => {
  const plan = planProvisionVm(moved, facts);
  assert.equal(plan.actions.find((action) => action.type === "cloneRepo").url, newUrl);
});

test("WS-R10, WS-S3a: an origin that is exactly the project's old-layout URL is set to the mailbox, shown in the plan", () => {
  const plan = planProvisionVm(moved, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", kit: true } });
  assert.deepEqual(plan.stops, []);
  const set = plan.actions.find((action) => action.type === "setOrigin");
  assert.equal(set.url, newUrl);
  assert.equal(set.script, `cd '/home/agent/shop' && git remote set-url origin '${newUrl}'`);
  assert.ok(types(plan).indexOf("setOrigin") === 0);
});

test("WS-R10, WS-S3a: any other origin is still never touched; an origin already on the mailbox plans nothing for it", () => {
  const other = planProvisionVm(moved, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/blog.git" } });
  assert.deepEqual(other.actions, []);
  assert.ok(other.stops.length > 0);
  const done = planProvisionVm(moved, { ...facts, probe: { ...freshVm, repo: true, origin: newUrl, hostKey: "", kit: true } });
  assert.deepEqual(types(done), ["checkClaude"]);
});

test("WS-R10, WS-S3a: without the setting, the old-layout URL is today's and nothing is rewritten", () => {
  const plan = planProvisionVm(config, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "", kit: true } });
  assert.deepEqual(types(plan), ["checkClaude"]);
});

test("WS-R10, WS-S3a: only the exact old-layout URL is rewritten: near-misses stop with the usual message", () => {
  for (const origin of ["nbs-host:/srv/nbs/shop.git/", "nbs-host:/srv/nbs//shop.git", "nbs-host:/srv/nbs/shop", "other:/srv/nbs/shop.git"]) {
    const plan = planProvisionVm(moved, { ...facts, probe: { ...freshVm, repo: true, origin } });
    assert.deepEqual(plan.actions, [], origin);
    assert.match(plan.stops.join("\n"), new RegExp(`not ${newUrl.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")}: move it away by hand`), origin);
  }
});

test("WS-R10, WS-S3a: the origin's change is described in the printed plan with both URLs", () => {
  const plan = planProvisionVm(moved, { ...facts, probe: { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", kit: true } });
  const text = describeAction(plan.actions.find((action) => action.type === "setOrigin"));
  assert.match(text, /nbs-host:\/srv\/nbs\/shop\.git/);
  assert.match(text, /exchange\/shop\/mailbox\.git/);
});

test("WS-D13: with the setting, the VM's known_hosts is in the instance pool: the pool's error stops provision-vm, as without", () => {
  assert.ok(planProvisionVm(moved, { ...facts, poolError: "not found or not readable" }).stops.some((stop) => stop.includes("not found or not readable")));
});

// LAY-S5a (test-host run): with --from, the old root is not the new one: provision-vm reads it from the move's record
// (LAY-D8), and the origin exception (WS-D5) is exactly that root's old-layout URL.
test("LAY-R8, WS-D5: the origin exception follows the move's record: the old root's URL is set to the new root's mailbox; without a record, it stops as any other origin", () => {
  const split = { ...config, root: "/srv/nobody-and-sons", layout: "split" };
  const probe = { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", kit: true };
  const plan = planProvisionVm(split, { ...facts, movedFrom: "/srv/nbs", probe });
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions.find((action) => action.type === "setOrigin")?.url, "nbs-host:/srv/nobody-and-sons/exchange/shop/mailbox.git");
  const unrecorded = planProvisionVm(split, { ...facts, movedFrom: null, probe });
  assert.match(unrecorded.stops.join("\n"), /already exists in nbs-shop with origin nbs-host:\/srv\/nbs\/shop\.git/);
  const otherRoot = planProvisionVm(split, { ...facts, movedFrom: "/srv/other", probe });
  assert.ok(otherRoot.stops.length > 0, "another old root recorded: not this origin's");
});

test("LAY-R8: provision-vm passes the record's old root to its plan (a script: its source is checked)", () => {
  const source = readFileSync(fileURLToPath(new URL("../provision-vm.mjs", import.meta.url)), "utf8");
  assert.match(source, /movedFrom: movedFromFact\(readRecordText\(movedFromRecord\(/);
});

// Review of LAY-S5a, m3: an unreadable record is named, not taken as no record in silence.
test("LAY-R8 (review m3): with the move's record unreadable, the origin's stop names it", () => {
  const split = { ...config, root: "/srv/nobody-and-sons", layout: "split" };
  const probe = { ...freshVm, repo: true, origin: "nbs-host:/srv/nbs/shop.git", hostKey: "ssh-ed25519 AAAAC3NzaHostKey", kit: true };
  const plan = planProvisionVm(split, { ...facts, movedFrom: "unreadable", probe });
  assert.match(plan.stops.join("\n"), /already exists in nbs-shop with origin nbs-host:\/srv\/nbs\/shop\.git.*the move's record moved-from\.json can't be read/);
});
