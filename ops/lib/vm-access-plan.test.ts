import { test } from "node:test";
import assert from "node:assert/strict";
import {
  GIT_SHELL_COMMANDS_DIR,
  SSHD_CONFIG_PATH,
  SSHD_SERVICE_DROPIN,
  SSHD_SERVICE_DROPIN_PATH,
  SSH_SOCKET_DROPIN,
  SSH_SOCKET_DROPIN_PATH,
  authorizedKeyLine,
  gateCommandFiles,
  planAuthorizeVm,
  planGateCommands,
  planSshServer,
  sshdConfig,
} from "./vm-access-plan.ts";
import { describeAction } from "./plan.mjs";

/** An action the test looks into (a plan's actions are records of unknown values): the fields it reads. */
type Found = { content: string; path: string; unit: string; service: string; expect: { listenAddress: string; user: string } };
const found = (action: unknown) => action as Found;

const GATE_SOURCE = "#!/usr/bin/env node\n// gate\nconsole.log('gate');\n";
const asInstalled = (file: ReturnType<typeof gateCommandFiles>[number]) => ({ exists: true, kind: "file", content: file.content, owner: file.owner, group: file.group, mode: file.mode });
const installedGate = () => ({
  dir: { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 },
  names: ["git-gate", "no-interactive-login"],
  files: Object.fromEntries(gateCommandFiles(GATE_SOURCE).map((file) => [file.name, asInstalled(file)])),
});
const types = (plan: { actions: Array<Record<string, unknown>> }) => plan.actions.map((action) => action.type);

test("VM-Q7: git-shell-commands holds exactly the gate and no-interactive-login, root-owned", () => {
  assert.equal(GIT_SHELL_COMMANDS_DIR, "/var/lib/factory/git-shell-commands");
  const [gate, noLogin] = gateCommandFiles(GATE_SOURCE);
  assert.equal(gate.path, "/var/lib/factory/git-shell-commands/git-gate");
  assert.equal(gate.content, "#!/opt/nbs/node/bin/node\n// gate\nconsole.log('gate');\n", "ADR-0004: the factory's Node by absolute path");
  assert.deepEqual([gate.owner, gate.group, gate.mode], ["root", "root", 0o755]);
  assert.equal(noLogin.path, "/var/lib/factory/git-shell-commands/no-interactive-login");
  assert.match(noLogin.content, /^#!\/bin\/sh\n/);
  assert.match(noLogin.content, /exit 128/);
});

test("VM-Q7: a missing folder is created with both commands; an installed one plans nothing", () => {
  const fresh = planGateCommands({ gateSource: GATE_SOURCE, gateCommands: { dir: { exists: false }, names: [], files: {} } });
  assert.deepEqual(types(fresh), ["createDir", "createFile", "createFile"]);
  assert.deepEqual([fresh.actions[0].owner, fresh.actions[0].mode], ["root", 0o755]);
  assert.deepEqual(planGateCommands({ gateSource: GATE_SOURCE, gateCommands: installedGate() }), { stops: [], actions: [], notes: [] });
});

test("VM-Q7: a changed gate is replaced (managed code, like the pre-receive hook)", () => {
  const facts = installedGate();
  const changed = { ...facts, files: { ...facts.files, "git-gate": { ...facts.files["git-gate"], content: "old" } } };
  const plan = planGateCommands({ gateSource: GATE_SOURCE, gateCommands: changed });
  assert.deepEqual(types(plan), ["replaceFile"]);
  assert.equal(plan.actions[0].path, "/var/lib/factory/git-shell-commands/git-gate");
});

test("VM-Q7: any other file in git-shell-commands, or a folder factory owns, stops the script", () => {
  const extra = planGateCommands({ gateSource: GATE_SOURCE, gateCommands: { ...installedGate(), names: ["git-gate", "no-interactive-login", "sh"] } });
  assert.match(extra.stops.join("\n"), /git-shell-commands.*sh/);
  const leftover = planGateCommands({ gateSource: GATE_SOURCE, gateCommands: { ...installedGate(), names: ["git-gate", "git-gate.nbs-new", "no-interactive-login"] } });
  assert.match(leftover.stops.join("\n"), /interrupted run/);
  const owned = planGateCommands({ gateSource: GATE_SOURCE, gateCommands: { ...installedGate(), dir: { exists: true, kind: "dir", owner: "factory", group: "factory", mode: 0o755 } } });
  assert.equal(owned.actions[0].type, "fixOwnerMode");
});

test("VM-R6, VM-Q2: the SSH server listens on the bridge only, for factory only, keys only", () => {
  const text = sshdConfig("192.168.122.1");
  for (const line of ["ListenAddress 192.168.122.1", "AllowUsers factory", "PasswordAuthentication no", "KbdInteractiveAuthentication no", "PermitRootLogin no", "AuthenticationMethods publickey"]) {
    assert.ok(text.split("\n").includes(line), line);
  }
  assert.equal(SSHD_CONFIG_PATH, "/etc/ssh/sshd_config.d/10-nbs.conf");
  assert.equal(SSH_SOCKET_DROPIN_PATH, "/etc/systemd/system/ssh.socket.d/10-nbs.conf");
});

test("VM-R6: on a host without sshd, the config is written before openssh-server is installed, then the socket restarts", () => {
  const plan = planSshServer({ hostAddress: "192.168.122.1", sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} });
  assert.deepEqual(types(plan), ["createDir", "createDir", "createFile", "createFile", "installPackages", "checkSshdConfig", "daemonReload", "restartSocket"]);
  assert.deepEqual(plan.actions[4].packages, ["openssh-server"]);
  assert.deepEqual([found(plan.actions.at(-1)).unit, found(plan.actions.at(-1)).service], ["ssh.socket", "ssh.service"], "a running sshd keeps its old settings");
  assert.equal(plan.actions[3].content, SSH_SOCKET_DROPIN);
  assert.match(SSH_SOCKET_DROPIN, /FreeBind=yes/, "the bridge appears after ssh.socket at boot");
});

test("VM-R6: a configured host plans nothing; a changed config is replaced and the socket restarted", () => {
  const dir = { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 };
  const configured = { hostAddress: "192.168.122.1", sshdInstalled: true, sshdConfigText: sshdConfig("192.168.122.1"), socketDropInText: SSH_SOCKET_DROPIN, paths: { "/etc/ssh/sshd_config.d": dir, "/etc/systemd/system/ssh.socket.d": dir } };
  assert.deepEqual(planSshServer(configured), { stops: [], actions: [], notes: [] });
  assert.deepEqual(types(planSshServer({ ...configured, sshdConfigText: "ListenAddress 0.0.0.0\n" })), ["replaceFile", "checkSshdConfig", "daemonReload", "restartSocket"]);
});

test("VM-R6: without libvirt's bridge yet, the SSH server waits for the next run, with libvirt's error when there is one", () => {
  const plan = planSshServer({ hostAddress: null, sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /run install-host again/);
  const failed = planSshServer({ hostAddress: null, hostAddressError: "failed to connect to the hypervisor", sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} });
  assert.match(failed.notes.join("\n"), /failed to connect to the hypervisor/);
});

test("VM-D17: a host that turned socket activation off stops the script instead of being switched back", () => {
  const plan = planSshServer({ hostAddress: "192.168.122.1", socketEnabled: false, sshdInstalled: true, sshdConfigText: null, socketDropInText: null, paths: {} });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /ssh\.socket is disabled/);
});

test("HOST-R3, VM-R6: outside the Debian family, a missing openssh-server stops the script", () => {
  const plan = planSshServer({ hostAddress: "192.168.122.1", debianFamily: false, sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /openssh-server/);
});

const config = { root: "/srv/nbs", libvirtPool: "scald", projects: [{ name: "shop", owner: "me", repo: "shop" }] };
const PUSH_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPushKey nbs-shop-push";
const authorizeFacts = { projectName: "shop", poolError: null, pushKeyText: `${PUSH_KEY}\n`, pushKeyFile: "/vm/nbs-shop.push.pub", authorizedKeys: "", gateInstalled: true };

test("VM-R4: the VM's push key is restricted to the gate for its project", () => {
  assert.equal(authorizedKeyLine("shop", "/srv/nbs", PUSH_KEY), `restrict,command="git-gate shop /srv/nbs" ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPushKey nbs-shop-push`);
});

test("VM-R4: authorize-vm appends the line once, then plans nothing", () => {
  const plan = planAuthorizeVm(config, authorizeFacts);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, [{ type: "appendLine", path: "/var/lib/factory/.ssh/authorized_keys", line: authorizedKeyLine("shop", "/srv/nbs", PUSH_KEY) }]);
  const again = planAuthorizeVm(config, { ...authorizeFacts, authorizedKeys: `${authorizedKeyLine("shop", "/srv/nbs", PUSH_KEY)}\n` });
  assert.deepEqual(again.actions, []);
});

test("VM-R4: the same key with another restriction, or another key for the project, stops", () => {
  const otherProject = planAuthorizeVm(config, { ...authorizeFacts, authorizedKeys: `restrict,command="git-gate blog /srv/nbs" ${PUSH_KEY}\n` });
  assert.match(otherProject.stops.join("\n"), /already in .*authorized_keys/);
  const otherKey = planAuthorizeVm(config, { ...authorizeFacts, authorizedKeys: `restrict,command="git-gate shop /srv/nbs" ssh-ed25519 AAAAOther old\n` });
  assert.match(otherKey.stops.join("\n"), /another key for shop/);
});

test("VM-R4: stops on what authorize-vm can't trust or doesn't have", () => {
  const stopsOf = (overrides: Record<string, unknown>) => planAuthorizeVm(config, { ...authorizeFacts, ...overrides }).stops.join("\n");
  assert.match(stopsOf({ projectName: "nope" }), /unknown project nope/);
  assert.match(stopsOf({ pushKeyText: null }), /no push key .*create-vm/);
  assert.match(stopsOf({ pushKeyText: "ssh-rsa AAAA x\n" }), /not one ed25519 public key/);
  assert.match(stopsOf({ pushKeyText: `${PUSH_KEY}\n${PUSH_KEY}\n` }), /not one ed25519 public key/);
  assert.match(stopsOf({ pushKeyText: 'ssh-ed25519 AAAA" evil\n' }), /not one ed25519 public key/);
  assert.match(stopsOf({ pushKeyText: undefined }), /can't be read/);
  assert.match(stopsOf({ sshDir: { exists: true, kind: "symlink" } }), /not a folder/, "HOST-F4: root never writes through a planted link");
  assert.match(stopsOf({ gateInstalled: false }), /install-host/);
  assert.match(stopsOf({ authorizedKeys: null }), /install-host/);
});

test("VM-R4: without root, authorized_keys can't be read: the plan says so and still shows the line", () => {
  const plan = planAuthorizeVm(config, { ...authorizeFacts, authorizedKeys: undefined });
  assert.equal(plan.actions.length, 1);
  assert.match(plan.notes.join("\n"), /without root/);
});

test("VM-R4, VM-R6: every action has a printed description", () => {
  const actions = [
    ...planSshServer({ hostAddress: "192.168.122.1", sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} }).actions,
    ...planGateCommands({ gateSource: GATE_SOURCE, gateCommands: { dir: { exists: false }, names: [], files: {} } }).actions,
    ...planAuthorizeVm(config, authorizeFacts).actions,
  ];
  for (const action of actions) assert.doesNotThrow(() => describeAction(action as { type: string }), String(action.type));
});

// ---- WS-R7, WS-S3a: with layout split, the key's forced command names its mailbox ----
const moved = { ...config, root: "/home/me/work", layout: "split" };
const mailbox = "/home/me/work/exchange/shop/mailbox.git";

test("WS-R7, WS-S3a: with the setting, the key line names the mailbox's exact path", () => {
  const plan = planAuthorizeVm(moved, authorizeFacts);
  assert.deepEqual(plan.actions.map((action) => action.line), [`restrict,command="git-gate shop ${mailbox}" ${PUSH_KEY}`]);
  assert.equal(authorizedKeyLine("shop", mailbox, PUSH_KEY), `restrict,command="git-gate shop ${mailbox}" ${PUSH_KEY}`);
});

test("WS-R7, WS-S3a: an old-layout line for the project is never rewritten by authorize-vm (the migration does it): it stops", () => {
  const plan = planAuthorizeVm(moved, { ...authorizeFacts, authorizedKeys: `${authorizedKeyLine("shop", "/srv/nbs", PUSH_KEY)}\n` });
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.length > 0);
});

test("WS-R7, WS-S3a: a mailbox path that can't be written in a forced command stops", () => {
  const plan = planAuthorizeVm({ ...moved, root: "/home/me/my work" }, authorizeFacts);
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes("forced command")));
});

test("WS-R7, WS-S3a: with the setting, a second run finds the mailbox line and plans nothing", () => {
  const plan = planAuthorizeVm(moved, { ...authorizeFacts, authorizedKeys: `restrict,command="git-gate shop ${mailbox}" ${PUSH_KEY}\n` });
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
});

test("WS-R7, WS-S3a: the old-layout line's stop names the key's other restriction and says to fix it by hand or migrate", () => {
  const plan = planAuthorizeVm(moved, { ...authorizeFacts, authorizedKeys: `${authorizedKeyLine("shop", "/srv/nbs", PUSH_KEY)}\n` });
  assert.match(plan.stops.join("\n"), /already in .*authorized_keys.*(by hand|migrat)/);
});

test("WS-D13: with the setting, the push key is in the instance pool: the pool's error stops authorize-vm, as without", () => {
  const plan = planAuthorizeVm(moved, { ...authorizeFacts, poolError: "not found or not readable" });
  assert.ok(plan.stops.some((stop) => stop.includes("not found or not readable")));
});

test("WS-R7, WS-S3a: a mailbox path the gate would refuse (a folder starting with a dot) stops authorize-vm instead of locking the VM out", () => {
  const plan = planAuthorizeVm({ ...moved, root: "/home/me/.nbs" }, authorizeFacts);
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes("/home/me/.nbs/exchange/shop/mailbox.git")));
});

// LNX-S5 (LNX-R4, LNX-R5, LNX-D3, LNX-D4): an SSH server in use is never taken over; sshd.service hosts.
const ADDRESS = "192.168.122.1";
const SUBNET = "192.168.122.0/24";
const rootDirAt = { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 };
const fedoraSsh = (extra = {}) => ({
  hostAddress: ADDRESS,
  vmSubnet: SUBNET,
  debianFamily: false,
  packageManager: "dnf",
  sshService: "sshd.service",
  sshInUse: false,
  sshdInstalled: true,
  socketEnabled: false, // what observeSsh reads on Fedora: no ssh.socket there
  serviceRunning: true,
  sshdConfigText: null,
  serviceDropInText: null,
  socketDropInText: null,
  paths: {},
  ...extra,
});
const fedoraConfigured = () =>
  fedoraSsh({ sshdConfigText: sshdConfig(ADDRESS), serviceDropInText: SSHD_SERVICE_DROPIN, paths: { "/etc/ssh/sshd_config.d": rootDirAt, "/etc/systemd/system/sshd.service.d": rootDirAt } });

test("LNX-R4: an SSH server in use stops the plan on every family, before anything, and says how to share it on purpose", () => {
  for (const facts of [
    { hostAddress: ADDRESS, sshService: "ssh.socket", sshInUse: true, sshdInstalled: true, sshdConfigText: null, socketDropInText: null, paths: {} },
    fedoraSsh({ sshInUse: true }),
    fedoraSsh({ sshInUse: true, hostAddress: null }),
  ]) {
    const plan = planSshServer(facts);
    assert.deepEqual(plan.actions, []);
    const stops = plan.stops.join("\n");
    assert.match(stops, new RegExp(`an SSH server is in use on this host \\(${facts.sshService}\\)`));
    assert.match(stops, /won't take it over \(LNX-R4\)/);
    assert.match(stops, /AllowUsers and ListenAddress/, "sharing on purpose, explained");
    assert.match(stops, /would write \/etc\/ssh\/sshd_config\.d\/10-nbs\.conf \(ListenAddress on libvirt.s bridge, AllowUsers factory, or factory@<the VMs. subnet> when shared\) and restart sshd/, "what would change");
  }
});

test("LNX-R4: when it can't be told whether the SSH server is in use, the plan stops and asks for a run as root", () => {
  const plan = planSshServer(fedoraSsh({ sshInUse: "unknown" }));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /can't tell whether the SSH server is in use.*run install-host as root/);
});

test("LNX-R4: a server not in use (the factory's own, or shared on purpose) or never observed is planned as before", () => {
  assert.deepEqual(planSshServer(fedoraConfigured()), { stops: [], actions: [], notes: [] });
  const debian = { hostAddress: ADDRESS, sshdInstalled: true, sshdConfigText: sshdConfig(ADDRESS), socketDropInText: SSH_SOCKET_DROPIN, paths: { "/etc/ssh/sshd_config.d": rootDirAt, "/etc/systemd/system/ssh.socket.d": rootDirAt } };
  assert.deepEqual(planSshServer({ ...debian, sshService: "ssh.socket", sshInUse: false }), { stops: [], actions: [], notes: [] });
});

test("LNX-R5, LNX-D3: sshd.service's drop-in orders it after libvirt's network daemon and keeps restarting it", () => {
  assert.equal(SSHD_SERVICE_DROPIN_PATH, "/etc/systemd/system/sshd.service.d/10-nbs.conf");
  const sections = SSHD_SERVICE_DROPIN.split(/^(?=\[)/m).filter((part) => part.startsWith("["));
  const unit = sections.find((part) => part.startsWith("[Unit]"));
  const service = sections.find((part) => part.startsWith("[Service]"));
  assert.match(unit as string, /^After=libvirtd\.service virtnetworkd\.service$/m);
  assert.match(unit as string, /^StartLimitIntervalSec=0$/m);
  assert.match(service as string, /^Restart=on-failure$/m);
  assert.match(service as string, /^RestartSec=5$/m);
});

test("LNX-R5: an sshd.service host gets the factory's config and the service drop-in, checked, then sshd.service enabled and restarted", () => {
  const plan = planSshServer(fedoraSsh());
  assert.deepEqual(plan.stops, []);
  const byPath = (path: string) => found(plan.actions.find((action) => action.path === path));
  assert.ok(byPath("/etc/ssh/sshd_config.d"), "the sshd_config.d folder");
  assert.ok(byPath("/etc/systemd/system/sshd.service.d"), "the drop-in's folder");
  assert.equal(byPath(SSHD_CONFIG_PATH).content, sshdConfig(ADDRESS));
  assert.equal(byPath(SSHD_SERVICE_DROPIN_PATH).content, SSHD_SERVICE_DROPIN);
  assert.equal(byPath("/etc/systemd/system/ssh.socket.d"), undefined, "no socket drop-in where there is no socket");
  assert.equal(byPath(SSH_SOCKET_DROPIN_PATH), undefined);
  assert.deepEqual(types(plan).slice(-3), ["checkSshdConfig", "daemonReload", "restartService"]);
  const restart = plan.actions.at(-1);
  assert.deepEqual(restart, { type: "restartService", unit: "sshd.service" });
  assert.equal(describeAction(restart), "apply the new SSH settings: systemctl enable sshd.service, then systemctl restart sshd.service");
});

test("LNX-R5: a configured sshd.service host plans nothing; stopped or disabled, it is enabled and restarted", () => {
  assert.deepEqual(types(planSshServer({ ...fedoraConfigured(), serviceRunning: false })), ["checkSshdConfig", "daemonReload", "restartService"]);
  assert.deepEqual(types(planSshServer({ ...fedoraConfigured(), serviceDropInText: "[Service]\nRestart=no\n" })), ["replaceFile", "checkSshdConfig", "daemonReload", "restartService"]);
});

test("LNX-R2, LNX-R5: with dnf, a missing openssh-server is installed after the config is written, before the check", () => {
  const plan = planSshServer(fedoraSsh({ sshdInstalled: false, sshService: "none", serviceRunning: false }));
  const install = plan.actions.findIndex((action) => action.type === "installPackages");
  assert.deepEqual(plan.actions[install], { type: "installPackages", manager: "dnf", packages: ["openssh-server"] });
  assert.ok(install > plan.actions.findIndex((action) => action.path === SSHD_CONFIG_PATH), "sshd never starts open");
  assert.ok(install < types(plan).indexOf("checkSshdConfig"));
  const other = planSshServer(fedoraSsh({ sshdInstalled: false, sshService: "none", packageManager: null }));
  assert.match(other.stops.join("\n"), /openssh-server/);
});

test("LNX-R5: outside the Debian family, sshd started by sshd.socket stops the plan (set up by hand)", () => {
  const plan = planSshServer(fedoraSsh({ sshService: "sshd.socket" }));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /sshd\.socket.*set the VMs' SSH server up by hand/);
});

// Added after the risk review (new tests; the approved ones are unchanged, except two shared-file tests' AllowUsers line for LNX-D15).
import { sharedSshdConfig, sshdReadsFactory } from "./vm-access-plan.ts";

const LOGIN_LINES = /^(AuthenticationMethods|PasswordAuthentication|KbdInteractiveAuthentication|PermitRootLogin)\b/m;

test("LNX-S5 review: sshd.service shared on purpose gets only the factory's address and user; its login settings stay the host's", () => {
  const plan = planSshServer(fedoraSsh({ sshShared: true }));
  const file = found(plan.actions.find((action) => action.path === SSHD_CONFIG_PATH));
  assert.equal(file.content, sharedSshdConfig(ADDRESS, { subnet: SUBNET }));
  assert.match(file.content, new RegExp(`^ListenAddress ${ADDRESS.replaceAll(".", "\\.")}$`, "m"));
  assert.match(file.content, /^AllowUsers factory@192\.168\.122\.0\/24$/m);
  assert.doesNotMatch(file.content, LOGIN_LINES);
  assert.match(sshdConfig(ADDRESS), LOGIN_LINES, "not shared: VM-R6's file, unchanged");
  assert.equal(found(planSshServer(fedoraSsh()).actions.find((action) => action.path === SSHD_CONFIG_PATH)).content, sshdConfig(ADDRESS));
});

test("LNX-S5 review: ssh.socket shared on purpose with no factory file yet stops; a host already set up is unchanged", () => {
  const debian = { hostAddress: ADDRESS, sshService: "ssh.socket", sshInUse: false, sshShared: true, sshdInstalled: true, socketEnabled: true, sshdConfigText: null, socketDropInText: null, paths: {} };
  const plan = planSshServer(debian);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /shared on purpose.*ssh\.socket.*set the VMs' SSH server up by hand/);
  const setUp = { ...debian, sshdConfigText: sshdConfig(ADDRESS), socketDropInText: SSH_SOCKET_DROPIN, paths: { "/etc/ssh/sshd_config.d": rootDirAt, "/etc/systemd/system/ssh.socket.d": rootDirAt } };
  assert.deepEqual(planSshServer(setUp), { stops: [], actions: [], notes: [] });
});

test("LNX-S5 review: the in-use stop advises sharing only for sshd.service, with every account and 0.0.0.0", () => {
  const service = planSshServer(fedoraSsh({ sshInUse: true })).stops.join("\n");
  assert.match(service as string, /numbered below 10/);
  assert.match(service as string, /every account that logs in today/);
  assert.match(service as string, /ListenAddress 0\.0\.0\.0 \(it reaches libvirt's bridge too, also at boot/, "specific addresses lose the bridge at boot on sshd.service");
  const socket = planSshServer(fedoraSsh({ sshInUse: true, sshService: "ssh.socket" })).stops.join("\n");
  assert.match(socket, /isn't set up by install-host: set the VMs' SSH server up by hand/);
  const sshdSocket = planSshServer(fedoraSsh({ sshInUse: true, sshService: "sshd.socket" })).stops.join("\n");
  assert.doesNotMatch(sshdSocket, /numbered below 10/, "sshd.socket would stop again after sharing: never advised");
});

test("LNX-S5 review: a masked sshd.service stops with the fix", () => {
  const plan = planSshServer(fedoraSsh({ serviceMasked: true, serviceRunning: false }));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /sshd\.service is masked: unmask it/);
});

test("LNX-S5 review: on sshd.service the check makes missing host keys and needs sshd -T to read the factory's file", () => {
  const check = found(planSshServer(fedoraSsh()).actions.find((action) => action.type === "checkSshdConfig"));
  assert.deepEqual(check, { type: "checkSshdConfig", makeHostKeys: true, expect: { listenAddress: ADDRESS, user: "factory" } });
  assert.equal(
    describeAction(check),
    `make sshd's missing host keys (ssh-keygen -A), check the SSH server's whole config before applying it (sshd -t), and that sshd reads ListenAddress ${ADDRESS} and AllowUsers factory (sshd -T)`,
  );
  const reads = `port 22\nlistenaddress 10.0.0.5:22\nlistenaddress ${ADDRESS}:22\nallowusers nbstest\nallowusers factory\n`;
  assert.deepEqual(sshdReadsFactory(reads, check.expect), []);
  assert.deepEqual(sshdReadsFactory("port 22\nlistenaddress 10.0.0.5:22\n", check.expect), [`ListenAddress ${ADDRESS} on port 22 (the VMs push there)`, "AllowUsers factory"]);
  assert.deepEqual(sshdReadsFactory("listenaddress 192.168.122.10:22\nallowusers factoryx\n", check.expect), [`ListenAddress ${ADDRESS} on port 22 (the VMs push there)`, "AllowUsers factory"]);
});

test("LNX-S5 review: sshd.service's retries slow down while the bridge isn't there", () => {
  assert.match(SSHD_SERVICE_DROPIN, /^RestartSteps=\d+$/m);
  assert.match(SSHD_SERVICE_DROPIN, /^RestartMaxDelaySec=5min$/m);
});

test("LNX-S5 Fedora run: sshd -T's keywords are read in any case (Fedora 45 prints them as written)", () => {
  const fedora45 = `Port 22\nListenAddress ${ADDRESS}:22\nAllowUsers nbstest\nAllowUsers factory\nAuthenticationMethods any\n`;
  assert.deepEqual(sshdReadsFactory(fedora45, { listenAddress: ADDRESS, user: "factory" }), []);
  assert.deepEqual(sshdReadsFactory("Port 22\nAllowUsers nbstest\n", { listenAddress: ADDRESS, user: "factory" }), [`ListenAddress ${ADDRESS} on port 22 (the VMs push there)`, "AllowUsers factory"]);
});

test("LNX-S5 gate follow-up: sshd -T's keyword in any case, its value exactly (sshd's user names are case-sensitive)", () => {
  const expect = { listenAddress: ADDRESS, user: "factory" };
  assert.deepEqual(sshdReadsFactory(`ListenAddress ${ADDRESS}:22\nAllowUsers FACTORY\n`, expect), ["AllowUsers factory"]);
  assert.deepEqual(sshdReadsFactory(`listenaddress ${ADDRESS}:22\nallowusers factory\n`, expect), []);
  assert.deepEqual(sshdReadsFactory(`ListenAddress ${ADDRESS}0:22\nAllowUsers factory\n`, expect), [`ListenAddress ${ADDRESS} on port 22 (the VMs push there)`]);
});

test("LNX-S5 Fedora run: a stricter folder of the distribution (sshd_config.d at 700) is kept, never loosened", () => {
  const strict = { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o700 };
  const plan = planSshServer({ ...fedoraConfigured(), paths: { "/etc/ssh/sshd_config.d": strict, "/etc/systemd/system/sshd.service.d": rootDirAt } });
  assert.deepEqual(plan, { stops: [], actions: [], notes: [] });
  const loose = planSshServer({ ...fedoraConfigured(), paths: { "/etc/ssh/sshd_config.d": { ...strict, mode: 0o777 }, "/etc/systemd/system/sshd.service.d": rootDirAt } });
  assert.ok(loose.actions.some((action) => action.path === "/etc/ssh/sshd_config.d"), "writable by others: fixed");
  const notRoot = planSshServer({ ...fedoraConfigured(), paths: { "/etc/ssh/sshd_config.d": { ...strict, owner: "nobody" }, "/etc/systemd/system/sshd.service.d": rootDirAt } });
  assert.ok(notRoot.actions.some((action) => action.path === "/etc/ssh/sshd_config.d"), "not root's: fixed");
});

test("LNX-S5 Fedora run: sshd.service shared on 0.0.0.0 gets no address of the factory's (it would be bound first and lose 0.0.0.0)", () => {
  const plan = planSshServer(fedoraSsh({ sshShared: true, sshSharedOnAll: true }));
  const file = found(plan.actions.find((action) => action.path === SSHD_CONFIG_PATH));
  assert.equal(file.content, sharedSshdConfig(ADDRESS, { onAll: true, subnet: SUBNET }));
  assert.doesNotMatch(file.content, /^ListenAddress/m);
  assert.match(file.content, /^AllowUsers factory@192\.168\.122\.0\/24$/m);
  assert.deepEqual(found(plan.actions.find((action) => action.type === "checkSshdConfig")).expect, { listenAddress: "0.0.0.0", user: `factory@${SUBNET}` });
  const specific = planSshServer(fedoraSsh({ sshShared: true, sshSharedOnAll: false }));
  assert.match(found(specific.actions.find((action) => action.path === SSHD_CONFIG_PATH)).content, new RegExp(`^ListenAddress ${ADDRESS.replaceAll(".", "\\.")}$`, "m"));
  assert.equal(found(specific.actions.find((action) => action.type === "checkSshdConfig")).expect.listenAddress, ADDRESS);
});

test("LNX-S5 Fedora run: the check before sshd restarts refuses 0.0.0.0 beside another address on its port, and needs port 22", () => {
  const onAll = { listenAddress: "0.0.0.0", user: "factory" };
  assert.deepEqual(sshdReadsFactory("ListenAddress 0.0.0.0:22\nAllowUsers factory\n", onAll), []);
  const clash = sshdReadsFactory(`ListenAddress 0.0.0.0:22\nListenAddress ${ADDRESS}:22\nAllowUsers factory\n`, onAll);
  assert.equal(clash.length, 1);
  assert.match(clash[0], new RegExp(`^ListenAddress ${ADDRESS.replaceAll(".", "\\.")}:22 beside 0\\.0\\.0\\.0 on the same port`));
  assert.deepEqual(sshdReadsFactory("ListenAddress 0.0.0.0:2222\nAllowUsers factory\n", onAll), ["ListenAddress 0.0.0.0 on port 22 (the VMs push there)"]);
  assert.deepEqual(sshdReadsFactory(`ListenAddress 0.0.0.0:2222\nListenAddress ${ADDRESS}:22\nAllowUsers factory\n`, { listenAddress: ADDRESS, user: "factory" }), [], "other ports don't clash");
  assert.deepEqual(sshdReadsFactory(`ListenAddress ${ADDRESS}:2222\nAllowUsers factory\n`, { listenAddress: ADDRESS, user: "factory" }), [`ListenAddress ${ADDRESS} on port 22 (the VMs push there)`]);
});

// LNX-D15 (user, 2026-12-09): on a shared sshd, factory logs in from the VMs' subnet only.
test("LNX-D15: shared sshd.service limits factory to the VMs' subnet, on 0.0.0.0 and on specific addresses", () => {
  for (const onAll of [false, true]) {
    const plan = planSshServer(fedoraSsh({ sshShared: true, sshSharedOnAll: onAll }));
    const file = found(plan.actions.find((action) => action.path === SSHD_CONFIG_PATH));
    assert.match(file.content, /^AllowUsers factory@192\.168\.122\.0\/24$/m);
    assert.doesNotMatch(file.content, /^AllowUsers factory$/m);
    const check = found(plan.actions.find((action) => action.type === "checkSshdConfig"));
    assert.equal(check.expect.user, "factory@192.168.122.0/24");
    assert.match(describeAction(check), /AllowUsers factory@192\.168\.122\.0\/24 \(sshd -T\)/);
  }
});

test("LNX-D15: not shared, the factory's file is VM-R6's, unchanged (sshd listens on the bridge only)", () => {
  const plan = planSshServer(fedoraSsh());
  assert.equal(found(plan.actions.find((action) => action.path === SSHD_CONFIG_PATH)).content, sshdConfig(ADDRESS));
  assert.equal(found(plan.actions.find((action) => action.type === "checkSshdConfig")).expect.user, "factory");
  const noSubnet = planSshServer(fedoraSsh({ vmSubnet: null }));
  assert.deepEqual(noSubnet.stops, [], "the subnet is needed only when shared");
  assert.equal(found(noSubnet.actions.find((action) => action.path === SSHD_CONFIG_PATH)).content, sshdConfig(ADDRESS));
});

test("LNX-D15: shared, with the VMs' subnet unreadable, stops before writing anything", () => {
  const plan = planSshServer(fedoraSsh({ sshShared: true, vmSubnet: null }));
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /VMs' subnet.*libvirt's network default/);
});

test("LNX-D15: a host shared before (AllowUsers factory) gets the subnet line, then the check and the restart", () => {
  const before = sharedSshdConfig(ADDRESS, { subnet: SUBNET }).replace(/^AllowUsers .*$/m, "AllowUsers factory");
  const plan = planSshServer(fedoraSsh({ sshShared: true, sshdConfigText: before, serviceDropInText: SSHD_SERVICE_DROPIN, paths: { "/etc/ssh/sshd_config.d": rootDirAt, "/etc/systemd/system/sshd.service.d": rootDirAt } }));
  assert.match(found(plan.actions.find((action) => action.path === SSHD_CONFIG_PATH)).content, /^AllowUsers factory@192\.168\.122\.0\/24$/m);
  assert.deepEqual(plan.actions.slice(-3).map((action) => action.type), ["checkSshdConfig", "daemonReload", "restartService"]);
});

test("LNX-D15: sshd -T must show factory@<subnet> exactly; a bare factory or another subnet doesn't count", () => {
  const expect = { listenAddress: "0.0.0.0", user: "factory@192.168.122.0/24" };
  // As OpenSSH 9.6's sshd -T prints it (checked with sshd -T -f on a scratch config).
  assert.deepEqual(sshdReadsFactory("listenaddress 0.0.0.0:22\nallowusers nbstest\nallowusers factory@192.168.122.0/24\n", expect), []);
  assert.deepEqual(sshdReadsFactory("listenaddress 0.0.0.0:22\nallowusers factory\n", expect), ["AllowUsers factory@192.168.122.0/24"]);
  assert.deepEqual(sshdReadsFactory("listenaddress 0.0.0.0:22\nallowusers factory@10.0.0.0/8\n", expect), ["AllowUsers factory@192.168.122.0/24"]);
});
