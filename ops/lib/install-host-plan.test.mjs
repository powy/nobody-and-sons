import { test } from "node:test";
import assert from "node:assert/strict";
import { NODE_BASE_DESIRED, hostPaths, managedPaths, nodeReleasePaths, packageFor, planInstallHost, requiredCommands, networkLookupState } from "./install-host-plan.mjs";
import { SSH_SOCKET_DROPIN, gateCommandFiles, sshdConfig } from "./vm-access-plan.mjs";
import { describeAction } from "./plan.mjs";

const GATE_SOURCE = "#!/usr/bin/env node\n// gate\n";
const rootDir = { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 };
const gateInstalled = () => ({
  dir: rootDir,
  names: ["git-gate", "no-interactive-login"],
  files: Object.fromEntries(gateCommandFiles(GATE_SOURCE).map((file) => [file.name, { exists: true, kind: "file", content: file.content, owner: file.owner, group: file.group, mode: file.mode }])),
});
const sshConfigured = () => ({
  hostAddress: "192.168.122.1",
  sshdInstalled: true,
  sshdConfigText: sshdConfig("192.168.122.1"),
  socketDropInText: SSH_SOCKET_DROPIN,
  paths: { "/etc/ssh/sshd_config.d": rootDir, "/etc/systemd/system/ssh.socket.d": rootDir },
});

const config = { root: "/srv/nbs", libvirtPool: "scald", node: { version: "24.23.0", sha256: { "linux-x64": "a".repeat(64) } }, projects: [] };
const release = nodeReleasePaths(config, "x64");
const allCommands = Object.fromEntries(requiredCommands("x64").map(({ command }) => [command, `/usr/bin/${command}`]));

const observedAsDesired = (desired) => ({ exists: true, kind: desired.kind, owner: desired.owner, group: desired.group, mode: desired.mode });

/** A machine where install-host already ran, for user alice. */
const installed = () => ({
  platform: "linux",
  arch: "x64",
  kvm: true,
  osRelease: { id: "ubuntu", idLike: ["debian"] },
  commands: allCommands,
  passwd: [{ name: "factory", uid: 998, gid: 998, home: "/var/lib/factory", shell: "/usr/bin/git-shell" }],
  groups: [{ name: "factory", gid: 998, members: ["alice"] }],
  shells: ["/bin/sh", "/usr/bin/git-shell"],
  invokingUser: "alice",
  // PRN-R12: linger already on for alice (install-host enabled it).
  linger: true,
  paths: {
    ...Object.fromEntries([NODE_BASE_DESIRED, ...hostPaths(config.root)].map((desired) => [desired.path, observedAsDesired(desired)])),
    [release.bin]: { exists: true, kind: "file" },
    "/srv": { exists: true, kind: "dir", owner: "root", group: "root", mode: 0o755 },
  },
  nodeLink: { exists: true, isSymlink: true, target: release.folder },
  authorizedKeys: "",
  gateSource: GATE_SOURCE,
  gateCommands: gateInstalled(),
  ssh: sshConfigured(),
  libvirtPool: { virsh: true, root: true, libvirtGroup: true, pool: { exists: true, state: "running", persistent: true, autostart: true, target: "/var/lib/libvirt/images/nbs-scald" }, folder: { exists: false } },
});

/** A fresh Ubuntu machine with nothing of the factory. */
const fresh = () => ({
  ...installed(),
  commands: { ...allCommands, "git-shell": null, git: null },
  passwd: [],
  groups: [],
  shells: ["/bin/sh"],
  paths: { "/srv": installed().paths["/srv"] },
  nodeLink: { exists: false },
  authorizedKeys: null,
  gateCommands: { dir: { exists: false }, names: [], files: {} },
  ssh: { hostAddress: null, sshdInstalled: false, sshdConfigText: null, socketDropInText: null, paths: {} },
  libvirtPool: { virsh: false, libvirtGroup: false, pool: null, folder: { exists: false } },
});

const types = (plan) => plan.actions.map((action) => action.type);

test("HOST-R6: a second run on an installed machine plans no action", () => {
  assert.deepEqual(planInstallHost(config, installed()), { stops: [], actions: [], notes: [] });
});

test("HOST-R3–R5: a fresh Debian-family machine gets the whole plan, in order", () => {
  const plan = planInstallHost(config, fresh());
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), [
    "installPackages",
    "createDir",
    "installNode",
    "pointLink",
    "createAccount",
    "appendLine",
    ...hostPaths(config.root).map((desired) => (desired.kind === "dir" ? "createDir" : "createFile")),
    "createDir",
    "createFile",
    "createFile",
    "addToGroup",
  ]);
  assert.match(plan.notes.join("\n"), /run install-host again/, "VM-R6: the SSH server waits for libvirt's bridge");
  assert.deepEqual(plan.actions[0].packages, ["git"]);
  assert.equal(plan.actions[1].path, "/opt/nbs", "the release folder exists before the download");
});

test("HOST-R3: on another distribution, missing commands are listed and the script stops", () => {
  const plan = planInstallHost(config, { ...fresh(), osRelease: { id: "fedora", idLike: [] } });
  assert.equal(types(plan).includes("installPackages"), false);
  assert.match(plan.stops[0], /missing commands: git, git-shell/);
});

test("HOST-R3: no /dev/kvm stops the script", () => {
  const plan = planInstallHost(config, { ...installed(), kvm: false });
  assert.match(plan.stops[0], /\/dev\/kvm/);
});

test("HOST-R3: not Linux stops the script before anything else", () => {
  const plan = planInstallHost(config, { ...installed(), platform: "darwin" });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /Linux/);
});

test("HOST-R3: an unsupported architecture stops the script", () => {
  assert.match(planInstallHost(config, { ...installed(), arch: "ia32" }).stops[0], /unsupported architecture/);
});

test("HOST-R3: arm64 needs the ARM QEMU", () => {
  assert.deepEqual(requiredCommands("arm64").find((item) => item.command.startsWith("qemu-system")), { command: "qemu-system-aarch64", package: "qemu-system-arm" });
});

test("HOST-R13: the Node release is downloaded with its pinned checksum into /opt/nbs", () => {
  const plan = planInstallHost(config, { ...installed(), paths: { ...installed().paths, [release.bin]: { exists: false } } });
  assert.deepEqual(plan.actions, [
    { type: "installNode", version: "24.23.0", platform: "linux-x64", sha256: "a".repeat(64), base: "/opt/nbs", target: "/opt/nbs/node-v24.23.0-linux-x64" },
  ]);
});

test("HOST-R13: a version bump repoints /opt/nbs/node and keeps the old release", () => {
  const plan = planInstallHost(config, { ...installed(), nodeLink: { exists: true, isSymlink: true, target: "node-v24.11.1-linux-x64" } });
  assert.deepEqual(plan.actions, [{ type: "pointLink", link: "/opt/nbs/node", target: "node-v24.23.0-linux-x64" }]);
});

test("HOST-R13: /opt/nbs/node that is not a symlink stops the script", () => {
  const plan = planInstallHost(config, { ...installed(), nodeLink: { exists: true, isSymlink: false } });
  assert.match(plan.stops[0], /not a symlink/);
});

test("HOST-R13: no checksum for this platform stops the script", () => {
  const plan = planInstallHost({ ...config, node: { ...config.node, sha256: {} } }, installed());
  assert.match(plan.stops[0], /no checksum for linux-x64/);
});

test("HOST-R4: an existing factory with another shell gets git-shell", () => {
  const facts = installed();
  const plan = planInstallHost(config, { ...facts, passwd: [{ ...facts.passwd[0], shell: "/bin/bash" }] });
  assert.deepEqual(plan.actions, [{ type: "setShell", name: "factory", shell: "/usr/bin/git-shell" }]);
});

test("HOST-R4: an existing factory with another home stops the script", () => {
  const facts = installed();
  const plan = planInstallHost(config, { ...facts, passwd: [{ ...facts.passwd[0], home: "/home/factory" }] });
  assert.match(plan.stops[0], /home \/home\/factory/);
});

test("HOST-R4: git-shell is added to /etc/shells when absent", () => {
  const plan = planInstallHost(config, { ...installed(), shells: ["/bin/sh"] });
  assert.deepEqual(plan.actions, [{ type: "appendLine", path: "/etc/shells", line: "/usr/bin/git-shell" }]);
});

test("HOST-R4, VM-Q7: git-shell-commands holds exactly the gate and no-interactive-login; anything else stops the script", () => {
  const plan = planInstallHost(config, { ...installed(), gateCommands: { ...gateInstalled(), names: ["git-gate", "no-interactive-login", "sh"] } });
  assert.match(plan.stops[0], /git-shell-commands/);
});

test("VM-R6: install-host sets up the VMs' SSH server once libvirt's bridge exists", () => {
  const plan = planInstallHost(config, { ...installed(), ssh: { ...sshConfigured(), sshdInstalled: false, sshdConfigText: null } });
  assert.deepEqual(types(plan), ["createFile", "installPackages", "checkSshdConfig", "daemonReload", "restartSocket"]);
});

test("HOST-R4: authorized_keys is created empty, mode 600", () => {
  const facts = installed();
  const paths = { ...facts.paths, "/var/lib/factory/.ssh/authorized_keys": { exists: false } };
  assert.deepEqual(planInstallHost(config, { ...facts, paths }).actions, [
    { type: "createFile", path: "/var/lib/factory/.ssh/authorized_keys", kind: "file", owner: "factory", group: "factory", mode: 0o600, content: "" },
  ]);
});

test("HOST-R5: the root folder is readable by group factory and by no one else", () => {
  const root = hostPaths("/data/nbs").filter((desired) => desired.path.startsWith("/data/nbs"));
  assert.deepEqual(root.map((desired) => [desired.path, desired.owner, desired.group, desired.mode]), [
    ["/data/nbs", "factory", "factory", 0o750],
    ["/data/nbs/archive", "factory", "factory", 0o750],
    ["/data/nbs/index", "factory", "factory", 0o750],
  ]);
});

test("HOST-R6: a root folder with a wrong mode is fixed", () => {
  const facts = installed();
  const paths = { ...facts.paths, "/srv/nbs": { ...facts.paths["/srv/nbs"], mode: 0o755 } };
  assert.deepEqual(types(planInstallHost(config, { ...facts, paths })), ["fixOwnerMode"]);
});

test("HOST-Q2: the user running sudo is added to group factory", () => {
  const facts = installed();
  const plan = planInstallHost(config, { ...facts, groups: [{ ...facts.groups[0], members: [] }] });
  assert.deepEqual(plan.actions, [{ type: "addToGroup", user: "alice", group: "factory" }]);
});

test("HOST-Q2: run as root without sudo, the plan only notes how to get read access", () => {
  const plan = planInstallHost(config, { ...installed(), invokingUser: null });
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes[0], /sudo/);
});

test("HOST-F3: an existing root folder owned by someone else is never taken over", () => {
  const facts = installed();
  const plan = planInstallHost(config, { ...facts, paths: { ...facts.paths, "/srv/nbs": { ...facts.paths["/srv/nbs"], owner: "root" } } });
  assert.match(plan.stops.join("\n"), /\/srv\/nbs exists and belongs to root/);
});

test("HOST-F3: a root folder whose parent is missing stops the script before any change", () => {
  const plan = planInstallHost({ ...config, root: "/data/nbs" }, fresh());
  assert.match(plan.stops.join("\n"), /\/data does not exist/);
});

test("HOST-R4: factory whose primary group is not factory stops the script", () => {
  const facts = installed();
  const plan = planInstallHost(config, { ...facts, passwd: [{ ...facts.passwd[0], gid: 100 }] });
  assert.match(plan.stops.join("\n"), /primary group/);
});

test("HOST-D6: a key without restrict,command= in authorized_keys stops the script", () => {
  const restricted = 'restrict,command="/opt/nbs/bin/git-gate shop" ssh-ed25519 AAAA vm-shop\n';
  assert.deepEqual(planInstallHost(config, { ...installed(), authorizedKeys: restricted }).stops, []);
  const plan = planInstallHost(config, { ...installed(), authorizedKeys: `${restricted}ssh-ed25519 AAAA anyone\n` });
  assert.match(plan.stops.join("\n"), /1 key\(s\) without restrict/);
});

test("HOST-R3: the list of required commands never contains holes", () => {
  assert.equal(requiredCommands("ia32").every(Boolean), true);
});

test("HOST-R14: install-host defines, starts and autostarts the config's pool when it is missing; one in place plans nothing", () => {
  const missingPool = planInstallHost(config, { ...installed(), libvirtPool: { ...installed().libvirtPool, pool: { exists: false } } });
  assert.deepEqual(missingPool.stops, []);
  const poolActions = missingPool.actions.filter((action) => ["definePool", "startPool", "autostartPool"].includes(action.type));
  assert.deepEqual(poolActions.map((action) => [action.type, action.name]), [["definePool", "scald"], ["startPool", "scald"], ["autostartPool", "scald"]]);
  assert.ok(!types(planInstallHost(config, installed())).some((type) => type.endsWith("Pool")));
});

test("HOST-R14: on a fresh host (libvirt not installed yet), install-host says the pool waits for its next run, without stopping", () => {
  const plan = planInstallHost(config, fresh());
  assert.deepEqual(plan.stops, []);
  assert.match(plan.notes.join("\n"), /libvirt pool scald.*run install-host again/);
});

test("HOST-R14: virsh without libvirt's daemon yet: the daemon's package is installed, the pool waits for the next run, nothing stops", () => {
  const plan = planInstallHost(config, { ...installed(), commands: { ...allCommands, libvirtd: null }, libvirtPool: { ...installed().libvirtPool, virsh: false, pool: null } });
  assert.deepEqual(plan.stops, []);
  assert.ok(types(plan).includes("installPackages"));
  assert.match(plan.notes.join("\n"), /libvirt pool scald.*run install-host again/);
});

test("WS-D13, WS-S4: with layout split and no pool yet, install-host makes the instance's pool nbs in its vms/ (root:libvirt 2775)", () => {
  const moved = { ...config, libvirtPool: "nbs", root: "/home/me/work", layout: "split" };
  const missing = { ...installed().libvirtPool, pool: { exists: false }, folder: { exists: false }, instance: { exists: true }, chain: trustedChain(), instanceRecord: null };
  const plan = planInstallHost(moved, { ...splitFacts(installed()), libvirtPool: missing });
  assert.deepEqual(plan.stops, []);
  const images = "/home/me/work/vms";
  assert.deepEqual(plan.actions.filter((action) => action.path === images || /Pool$/.test(action.type)), [
    { type: "createDir", path: images, kind: "dir", owner: "root", group: "libvirt", mode: 0o2775 },
    { type: "definePool", name: "nbs", target: images },
    { type: "startPool", name: "nbs" },
    { type: "autostartPool", name: "nbs" },
  ]);
  assert.doesNotMatch(plan.notes.join("\n"), /not built yet/);
  assert.deepEqual(planInstallHost({ ...moved, libvirtPool: "scald" }, installed()).actions.filter((action) => /Pool$/.test(action.type)), [], "an existing pool the host names is kept as before");
  assert.ok(types(planInstallHost({ ...config, libvirtPool: "nbs" }, { ...installed(), libvirtPool: missing })).includes("definePool"), "without the setting, as before");
});

test("WS-R5, LAY-R2: with layout split, install-host makes the factory's state folder in exchange/ and its index (as factory, 2750: review of LAY-S2), never the root itself nor the old layout's archive/ or index/", () => {
  const moved = { ...config, root: "/home/me/work", layout: "split" };
  const plan = planInstallHost(moved, splitFacts());
  assert.deepEqual(plan.actions.filter((action) => action.path?.startsWith?.("/home/me/work/exchange/state")), [
    { type: "makeDirAsFactory", path: "/home/me/work/exchange/state", mode: 0o2750 },
    { type: "makeDirAsFactory", path: "/home/me/work/exchange/state/index", mode: 0o2750 },
  ]);
  const touched = plan.actions.map((action) => action.path).filter((path) => typeof path === "string");
  assert.equal(touched.includes("/home/me/work"), false, "never the root itself (the user's, LAY-R4)");
  assert.equal(touched.some((path) => /^\/home\/me\/work\/(archive|index)(\/|$)/.test(path)), false, "never the old layout's archive/ or index/");
  // Facts that make the old layout's root check stop (its parent missing): with layout split, that check is gone (the
  // root is the user's, never made by install-host, LAY-R4).
  const noRoot = { ...fresh(), paths: {} };
  assert.ok(planInstallHost(config, noRoot).stops.some((stop) => stop.includes("paths.root")), "without the setting it stops");
  assert.equal(planInstallHost(moved, noRoot).stops.some((stop) => stop.includes("paths.root")), false, "with layout split, not the old layout's root check");
  assert.deepEqual(planInstallHost(config, fresh()).actions.filter((action) => action.path?.startsWith?.("/home/me/work/exchange/state")), [], "without the setting, as before");
});

test("WS-R5, WS-S3b: with the setting, a second run finds the state folders and plans nothing for them", () => {
  const moved = { ...config, root: "/home/me/work", layout: "split" };
  const state = { exists: true, kind: "dir", owner: "factory", group: "factory", mode: 0o2750 };
  // LAY-S2: the root's own folders as install-host made them.
  const facts = splitFacts(installed());
  const made = { "/home/me/work/projects": dirOf("me", "me", 0o755), "/home/me/work/nbs-instance": dirOf("me", "me", 0o755), "/home/me/work/exchange": dirOf("factory", "factory", 0o2750) };
  const paths = { ...facts.paths, ...made, "/home/me/work/exchange/state": state, "/home/me/work/exchange/state/index": state };
  for (const path of Object.keys(paths)) if (path.startsWith(config.root)) delete paths[path];
  const plan = planInstallHost(moved, { ...facts, paths });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.filter((action) => action.type === "createDir" || action.type === "fixOwnerMode"), []);
});

test("WS-R5, WS-S3b review: a paths.root that is a prefix of the factory's home (as text) never drops the home from install-host's list", () => {
  for (const root of ["/var/lib", "/var/lib/fac"]) {
    const paths = managedPaths({ ...config, root, layout: "split" }).map((desired) => desired.path);
    for (const kept of ["/var/lib/factory", "/var/lib/factory/.ssh", "/var/lib/factory/.ssh/authorized_keys"]) assert.ok(paths.includes(kept), `${root}: ${kept}`);
  }
});

const movedPool = { ...config, libvirtPool: "nbs", root: "/home/me/work", layout: "split" };
const instanceImages = "/home/me/work/vms";
const dirOf = (owner, group, mode) => ({ exists: true, kind: "dir", owner, group, mode });
/** WS-R6: the chain above images/ as a well-kept host has it (the user's folders, others may pass). */
const trustedChain = () => ({
  "/": dirOf("root", "root", 0o755),
  "/home": dirOf("root", "root", 0o755),
  "/home/me": dirOf("me", "me", 0o751),
  "/home/me/work": dirOf("me", "me", 0o755),
  "/home/me/work/nbs-instance": dirOf("me", "me", 0o755),
});
const poolFacts = (extra) => ({ ...splitFacts(installed()), libvirtPool: { ...installed().libvirtPool, pool: { exists: false }, folder: { exists: false }, instance: { exists: true }, chain: trustedChain(), instanceRecord: null, ...extra } });

test("WS-R4, LAY-R4 (LAY-S2): a missing factory root (the user's, never made by install-host) stops, with the mkdir and chown to run", () => {
  const facts = poolFacts({ instance: { exists: false } });
  const { "/home/me/work": _, ...paths } = facts.paths;
  const plan = planInstallHost(movedPool, { ...facts, paths });
  assert.ok(plan.stops.some((stop) => stop.includes("/home/me/work") && /mkdir/.test(stop)));
});

test("WS-R4, WS-S4: an existing pool nbs in images/ plans nothing and no note; one elsewhere is kept and named against images/", () => {
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: instanceImages };
  const folder = { exists: true, isDir: true, isSymlink: false, owner: "root", group: "libvirt", mode: 0o2775 };
  const kept = planInstallHost(movedPool, poolFacts({ pool: there, folder }));
  assert.equal(kept.actions.some((action) => /Pool$/.test(action.type) || action.path === instanceImages), false);
  assert.doesNotMatch(kept.notes.join("\n"), /already exists at/);
  const elsewhere = planInstallHost(movedPool, poolFacts({ pool: { ...there, target: "/data/pools/nbs" } }));
  assert.match(elsewhere.notes.join("\n"), /libvirt pool nbs already exists at \/data\/pools\/nbs, not \/home\/me\/work\/vms/);
});

test("WS-R8, WS-S4: on SELinux enforcing, images/ is labelled for VM disks (semanage then restorecon) before the pool is defined; labelled or not enforcing, nothing", () => {
  const enforcing = (label) => ({ selinux: { enforcing: true, label }, semanage: true });
  const fresh4 = planInstallHost(movedPool, poolFacts(enforcing(null)));
  assert.deepEqual(fresh4.stops, []);
  assert.deepEqual(fresh4.actions.filter((action) => action.path === instanceImages || /Pool$/.test(action.type)).map((action) => action.type), ["createDir", "labelFolder", "definePool", "startPool", "autostartPool"]);
  assert.deepEqual(fresh4.actions.find((action) => action.type === "labelFolder"), { type: "labelFolder", path: instanceImages, seType: "virt_image_t" });
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: instanceImages };
  const folder = { exists: true, isDir: true, isSymlink: false, owner: "root", group: "libvirt", mode: 0o2775 };
  assert.deepEqual(planInstallHost(movedPool, poolFacts({ pool: there, folder, ...enforcing("unconfined_u:object_r:user_home_t:s0") })).actions.filter((action) => action.type === "labelFolder").length, 1, "an existing pool's folder unlabelled is labelled");
  assert.equal(types(planInstallHost(movedPool, poolFacts({ pool: there, folder, ...enforcing("system_u:object_r:virt_image_t:s0") }))).includes("labelFolder"), false);
  assert.equal(types(planInstallHost(movedPool, poolFacts({ selinux: { enforcing: false } }))).includes("labelFolder"), false);
  assert.equal(types(planInstallHost(movedPool, poolFacts({}))).includes("labelFolder"), false, "no SELinux facts: no SELinux");
});

test("WS-R8, WS-S4: SELinux enforcing without semanage, or its mode unreadable, stops before any pool action, saying what to do", () => {
  const noTool = planInstallHost(movedPool, poolFacts({ selinux: { enforcing: true, label: null }, semanage: false }));
  assert.match(noTool.stops.join("\n"), /semanage.*policycoreutils-python-utils/);
  const unread = planInstallHost(movedPool, poolFacts({ selinux: { error: "EACCES" }, semanage: true }));
  assert.match(unread.stops.join("\n"), /SELinux.*can't be read.*EACCES/);
});

test("WS-S4: the plan says what labelling does, with the commands", () => {
  assert.equal(
    describeAction({ type: "labelFolder", path: instanceImages, seType: "virt_image_t" }),
    `label ${instanceImages} for VM disks (SELinux): semanage fcontext -a -t virt_image_t '${instanceImages}(/.*)?'; restorecon -R ${instanceImages}`,
  );
});

test("WS-R6, LAY-R3: before acting as root in the factory root (vms/ is in it), its chain is checked: a link, factory's folder, one others can write or can't pass, or another instance record stops before any change", () => {
  const actsOnImages = (plan) => plan.actions.some((action) => action.path === instanceImages || /Pool$/.test(action.type) || action.type === "labelFolder");
  const root = "/home/me/work";
  const cases = [
    [{ ...trustedChain(), [root]: { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 } }, /\/home\/me\/work is a link/],
    [{ ...trustedChain(), [root]: dirOf("factory", "factory", 0o755) }, /\/home\/me\/work is owned by factory/],
    [{ ...trustedChain(), "/home/me/work": dirOf("me", "me", 0o777) }, /\/home\/me\/work is writable by others/],
    [{ ...trustedChain(), "/home/me": dirOf("me", "me", 0o750) }, /\/home\/me does not let others pass/],
  ];
  for (const [chain, reason] of cases) {
    const plan = planInstallHost(movedPool, poolFacts({ chain }));
    assert.match(plan.stops.join("\n"), reason);
    assert.equal(actsOnImages(plan), false);
  }
  const other = planInstallHost(movedPool, poolFacts({ instanceRecord: JSON.stringify({ path: "/elsewhere/data" }) }));
  assert.match(other.stops.join("\n"), /instance\.json names the instance checkout \/elsewhere\/data/);
  assert.match(planInstallHost(movedPool, poolFacts({ chain: { ...trustedChain(), [instanceImages]: { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 } } })).stops.join("\n"), /vms is a link/, "vms/ itself, if there, as well");
});

test("WS-R4, WS-S4: with the setting, a pool the host names that doesn't exist is never defined (nothing is made for a named pool): a note says to define it", () => {
  const named = { ...movedPool, libvirtPool: "scald" };
  const plan = planInstallHost(named, poolFacts({}));
  assert.deepEqual(plan.stops, []);
  assert.equal(plan.actions.some((action) => /Pool$/.test(action.type) || action.type === "createDir" && /scald/.test(action.path)), false);
  assert.match(plan.notes.join("\n"), /libvirt pool scald.*host file.*doesn't exist.*define it/);
});

test("WS-R8, WS-S4: a pool found elsewhere than images/ is never labelled, even with SELinux enforcing", () => {
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: "/data/pools/nbs" };
  const plan = planInstallHost(movedPool, poolFacts({ pool: there, selinux: { enforcing: true, label: null }, semanage: true }));
  assert.equal(types(plan).includes("labelFolder"), false);
});

test("WS-R6, WS-S4 (arbiter): labelling an existing pool's images/ is a root action too: an untrusted chain stops it", () => {
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: instanceImages };
  const folder = { exists: true, isDir: true, isSymlink: false, owner: "root", group: "libvirt", mode: 0o2775 };
  const plan = planInstallHost(movedPool, poolFacts({ pool: there, folder, selinux: { enforcing: true, label: null }, semanage: true, chain: { ...trustedChain(), "/home/me/work": dirOf("me", "me", 0o777) } }));
  assert.match(plan.stops.join("\n"), /\/home\/me\/work is writable by others/);
  assert.equal(types(plan).includes("labelFolder"), false);
});

test("WS-S4 (review): the file-context rule escapes the path's regex characters (a dot in the factory root)", () => {
  const dotted = "/home/me/my.work/vms";
  assert.equal(
    describeAction({ type: "labelFolder", path: dotted, seType: "virt_image_t" }),
    `label ${dotted} for VM disks (SELinux): semanage fcontext -a -t virt_image_t '/home/me/my\\.work/vms(/.*)?'; restorecon -R ${dotted}`,
  );
});

test("WS-S4 (review): a pool nbs defined on images/ whose folder is gone stops, saying what to do; nothing is labelled", () => {
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: instanceImages };
  const plan = planInstallHost(movedPool, poolFacts({ pool: there, folder: { exists: false }, selinux: { enforcing: true, label: null }, semanage: true }));
  assert.match(plan.stops.join("\n"), /libvirt pool nbs.*\/home\/me\/work\/vms.*missing/);
  assert.equal(types(plan).includes("labelFolder"), false);
});

test("WS-S4 (review): a pool nbs found elsewhere skips the instance folder's checks: nothing is done there, nothing stops", () => {
  const there = { exists: true, state: "running", persistent: true, autostart: true, target: "/data/pools/nbs" };
  const plan = planInstallHost(movedPool, poolFacts({ pool: there, chain: { ...trustedChain(), "/home/me": dirOf("me", "me", 0o750) } }));
  assert.deepEqual(plan.stops, []);
});

test("PRM-S6, ADR-0015: install-host makes no token folder: factory holds no GitHub credential", () => {
  assert.equal(hostPaths("/srv/nbs").some((desired) => desired.path.startsWith("/etc/nbs/tokens")), false);
});

test("PRN-R12: install-host enables linger for the user who ran it through sudo, once, so the prune timer runs while logged out", () => {
  const plan = planInstallHost(config, { ...installed(), linger: false });
  assert.deepEqual(plan.actions, [{ type: "enableLinger", user: "alice" }]);
  assert.match(describeAction(plan.actions[0]), /loginctl enable-linger alice/);
  assert.deepEqual(planInstallHost(config, installed()).actions, [], "on already: nothing");
  assert.equal(planInstallHost(config, { ...installed(), invokingUser: null, linger: null }).actions.some((action) => action.type === "enableLinger"), false, "no user to enable it for");
  assert.equal(planInstallHost(config, { ...installed(), invokingUser: "root", linger: false }).actions.some((action) => action.type === "enableLinger"), false, "never for root");
  // No logind (no loginctl): linger can't be checked: said, never an action that would fail the run.
  const unknown = planInstallHost(config, { ...installed(), linger: null });
  assert.equal(unknown.actions.some((action) => action.type === "enableLinger"), false);
  assert.match(unknown.notes.join("\n"), /linger.*can't be checked/s);
});

test("PRN-R12 (S7 review): linger comes last in install-host's plan, and only for a plain user name", () => {
  const fresh = planInstallHost(config, { ...installed(), linger: false, groups: [] });
  assert.equal(fresh.actions.at(-1).type, "enableLinger");
  const odd = planInstallHost(config, { ...installed(), invokingUser: "--host=x", linger: false });
  // A name that walks out of logind's folder makes its linger file "exist": the name is checked first.
  assert.match(planInstallHost(config, { ...installed(), invokingUser: "../../../etc", linger: true }).notes.join("\n"), /not a plain user name/);
  assert.equal(odd.actions.some((action) => action.type === "enableLinger"), false);
  assert.match(odd.notes.join("\n"), /not a plain user name/);
});

// LNX-R2 (docs/specs/LNX-any-linux-host.md): packages on any Linux host.
const packageActions = (plan) => plan.actions.filter((action) => action.type === "installPackages");

test("LNX-R2: the required commands include virt-install and xorriso (Debian: virtinst, xorriso)", () => {
  const byCommand = Object.fromEntries(requiredCommands("x64").map((item) => [item.command, item.package]));
  assert.equal(byCommand["virt-install"], "virtinst");
  assert.equal(byCommand.xorriso, "xorriso");
});

test("LNX-R2: libvirt's daemon is libvirtd or virtqemud: either one is enough, neither is installed (Debian: libvirt-daemon-system)", () => {
  const withVirtqemud = planInstallHost(config, { ...installed(), commands: { ...allCommands, libvirtd: null, virtqemud: "/usr/sbin/virtqemud" } });
  assert.deepEqual(packageActions(withVirtqemud), []);
  assert.deepEqual(withVirtqemud.stops, []);
  const neither = planInstallHost(config, { ...installed(), commands: { ...allCommands, libvirtd: null, virtqemud: null }, packageManager: "apt-get" });
  assert.deepEqual(packageActions(neither).map((action) => action.packages), [["libvirt-daemon-system"]]);
  const withLibvirtd = planInstallHost(config, { ...installed(), commands: { ...allCommands, libvirtd: "/usr/sbin/libvirtd", virtqemud: null } });
  assert.deepEqual(packageActions(withLibvirtd), [], "Ubuntu: libvirtd alone is enough");
  assert.deepEqual(withLibvirtd.stops, []);
  const neitherOnFedora = planInstallHost(config, { ...installed(), osRelease: { id: "fedora", idLike: [] }, packageManager: "dnf", commands: { ...allCommands, libvirtd: null, virtqemud: null } });
  assert.deepEqual(packageActions(neitherOnFedora).map((action) => action.packages), [["libvirt-daemon-kvm"]]);
});

test("LNX-R2: one table gives every required command a Fedora package, on both architectures", () => {
  for (const arch of ["x64", "arm64"]) {
    for (const { command } of requiredCommands(arch)) assert.match(packageFor(command, "fedora") ?? "", /^[a-z0-9][a-z0-9+._-]*$/, `${arch} ${command}`);
  }
  assert.equal(packageFor("git-shell", "fedora"), "git-core");
  assert.equal(packageFor("virsh", "fedora"), "libvirt-client");
  assert.equal(packageFor("useradd", "fedora"), "shadow-utils");
  assert.equal(packageFor("qemu-system-x86_64", "fedora"), "qemu-system-x86-core");
  assert.equal(packageFor("virsh", "debian"), "libvirt-clients", "the Debian name stays requiredCommands' own");
});

test("LNX-R2: with dnf, the missing commands' packages are installed under Fedora's names, each once", () => {
  const fedora = { ...installed(), osRelease: { id: "fedora", idLike: [] }, packageManager: "dnf", commands: { ...allCommands, git: null, "git-shell": null, virsh: null, "virt-install": null } };
  const plan = planInstallHost(config, fedora);
  assert.deepEqual(packageActions(plan), [{ type: "installPackages", manager: "dnf", packages: ["git-core", "libvirt-client", "virt-install"] }]);
  assert.doesNotMatch(plan.stops.join("\n"), /missing commands/);
  assert.equal(describeAction(packageActions(plan)[0]), "install with dnf: git-core libvirt-client virt-install");
});

test("LNX-R2: with apt-get, the action says so; its description is unchanged", () => {
  const plan = planInstallHost(config, { ...installed(), packageManager: "apt-get", commands: { ...allCommands, xorriso: null } });
  assert.deepEqual(packageActions(plan), [{ type: "installPackages", manager: "apt-get", packages: ["xorriso"] }]);
  assert.equal(describeAction(packageActions(plan)[0]), "install with apt-get (after apt-get update): xorriso");
});

test("LNX-R2: an action without a manager (vm-access-plan's openssh-server) keeps apt-get's description", () => {
  assert.equal(describeAction({ type: "installPackages", packages: ["openssh-server"] }), "install with apt-get (after apt-get update): openssh-server");
});

test("LNX-R2: with rpm-ostree nothing is installed: the plan stops with the exact line, and says a reboot follows", () => {
  const atomic = { ...installed(), osRelease: { id: "bazzite", idLike: ["fedora"] }, packageManager: "rpm-ostree", commands: { ...allCommands, git: null, "git-shell": null, xorriso: null } };
  const plan = planInstallHost(config, atomic);
  assert.deepEqual(packageActions(plan), []);
  assert.deepEqual(plan.stops, [
    "missing commands: git, git-shell, xorriso. This system is image-based (rpm-ostree): install them with `sudo rpm-ostree install git-core xorriso`, reboot, then run install-host again",
  ]);
});

test("LNX-R2: with no known package manager, the stop names the commands, as before", () => {
  const plan = planInstallHost(config, { ...installed(), osRelease: { id: "arch", idLike: [] }, packageManager: null, commands: { ...allCommands, xorriso: null } });
  assert.deepEqual(packageActions(plan), []);
  assert.match(plan.stops[0], /^missing commands: xorriso\. Install them \(Debian names: xorriso\) and run again$/);
});

// Added after the review (new tests; the approved ones are unchanged).
test("LNX-S3 review: a RHEL-like host with dnf gets no Fedora names: the plan stops with the commands", () => {
  const rocky = { ...installed(), osRelease: { id: "rocky", idLike: ["rhel", "centos", "fedora"] }, packageManager: "dnf", commands: { ...allCommands, xorriso: null } };
  const plan = planInstallHost(config, rocky);
  assert.deepEqual(packageActions(plan), []);
  assert.match(plan.stops[0], /^missing commands: xorriso\. Install them/);
});

// LNX-S4b (LNX-D8, LNX-D9): libvirt's network, filter and sockets on Fedora; create-vm's other commands.
const SOCKETS = ["virtqemud.socket", "virtnetworkd.socket", "virtnwfilterd.socket", "virtstoraged.socket", "virtnodedevd.socket", "virtsecretd.socket"];
const socketStates = (enabled = SOCKETS, active = SOCKETS) => Object.fromEntries(SOCKETS.map((name) => [name, { enabled: enabled.includes(name), active: active.includes(name) }]));
const READY = { network: "present", filter: "present" };
const fedoraHost = (extra = {}) => ({ ...installed(), osRelease: { id: "fedora", idLike: [] }, packageManager: "dnf", libvirtLayout: "separate", libvirtSockets: socketStates(), libvirtConfig: READY, ...extra });
const ofType = (plan, type) => plan.actions.filter((action) => action.type === type);

test("LNX-S4b: create-vm's other commands are required too: ebtables, iptables and the ssh client tools", () => {
  const byCommand = Object.fromEntries(requiredCommands("x64").map((item) => [item.command, item.package]));
  assert.deepEqual(
    ["ebtables", "iptables", "ssh", "ssh-keyscan", "ssh-keygen", "ssh-add"].map((command) => [byCommand[command], packageFor(command, "fedora")]),
    [["ebtables", "iptables-nft"], ["iptables", "iptables-nft"], ["openssh-client", "openssh-clients"], ["openssh-client", "openssh-clients"], ["openssh-client", "openssh-clients"], ["openssh-client", "openssh-clients"]],
  );
});

test("LNX-S4b: a Fedora host with everything in place plans nothing more", () => {
  const plan = planInstallHost(config, fedoraHost());
  for (const type of ["installPackages", "enableUnits", "tryRestartUnits", "startNetwork"]) assert.deepEqual(ofType(plan, type), [], type);
});

test("LNX-S4b: with dnf, a missing network and filter bring Fedora's config packages, then their daemons restart and the network starts", () => {
  const plan = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "missing", filter: "missing" } }));
  assert.deepEqual(packageActions(plan), [{ type: "installPackages", manager: "dnf", packages: ["libvirt-daemon-config-network", "libvirt-daemon-config-nwfilter"] }]);
  const [restart] = ofType(plan, "tryRestartUnits");
  const [start] = ofType(plan, "startNetwork");
  assert.deepEqual(restart, { type: "tryRestartUnits", units: ["virtnetworkd.service", "virtnwfilterd.service"] });
  assert.deepEqual(start, { type: "startNetwork", name: "default" });
  const order = [packageActions(plan)[0], restart, start].map((action) => plan.actions.indexOf(action));
  assert.deepEqual([...order].sort((a, b) => a - b), order, "install, restart, then start");
  assert.equal(describeAction(restart), "restart virtnetworkd.service virtnwfilterd.service if running (they read the new configuration)");
  assert.equal(describeAction(start), "start libvirt's network default (libvirt autostarts it only at the daemon's first start of a boot)");
});

test("LNX-S4b: only the daemon whose config package comes is restarted; with libvirtd, libvirtd is", () => {
  const onlyFilter = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "present", filter: "missing" } }));
  assert.deepEqual(packageActions(onlyFilter).map((action) => action.packages), [["libvirt-daemon-config-nwfilter"]]);
  assert.deepEqual(ofType(onlyFilter, "tryRestartUnits").map((action) => action.units), [["virtnwfilterd.service"]]);
  assert.deepEqual(ofType(onlyFilter, "startNetwork"), []);
  const libvirtd = planInstallHost(config, fedoraHost({ libvirtLayout: "libvirtd", libvirtConfig: { network: "missing", filter: "present" } }));
  assert.deepEqual(ofType(libvirtd, "tryRestartUnits").map((action) => action.units), [["libvirtd.service"]]);
  const both = planInstallHost(config, fedoraHost({ libvirtLayout: "both", libvirtConfig: { network: "missing", filter: "present" } }));
  assert.deepEqual(ofType(both, "tryRestartUnits").map((action) => action.units), [["libvirtd.service", "virtnetworkd.service"]]);
});

test("LNX-S4b: a network defined but not active is started, on its own", () => {
  const plan = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "inactive", filter: "present" } }));
  assert.deepEqual(ofType(plan, "startNetwork"), [{ type: "startNetwork", name: "default" }]);
  assert.deepEqual(packageActions(plan), []);
  assert.deepEqual(ofType(plan, "tryRestartUnits"), []);
});

test("LNX-S4b: a missing package and a missing config package go in one dnf install", () => {
  const plan = planInstallHost(config, fedoraHost({ commands: { ...allCommands, xorriso: null }, libvirtConfig: { network: "missing", filter: "present" } }));
  assert.deepEqual(packageActions(plan).map((action) => action.packages), [["xorriso", "libvirt-daemon-config-network"]]);
});

test("LNX-S4b: libvirt not reachable: nothing for its config, a note with the error and run again; apt hosts never get any of it", () => {
  const unknown = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "unknown", filter: "unknown", error: "failed to connect to the hypervisor" } }));
  assert.deepEqual(packageActions(unknown), []);
  assert.match(unknown.notes.join("\n"), /libvirt's network and filter can't be read yet \(failed to connect to the hypervisor\).*run install-host again/);
  assert.deepEqual(packageActions(planInstallHost(config, fedoraHost({ libvirtConfig: undefined }))), []);
  const debian = planInstallHost(config, { ...installed(), packageManager: "apt-get", libvirtLayout: null, libvirtSockets: socketStates([], []), libvirtConfig: { network: "missing", filter: "missing" } });
  for (const type of ["installPackages", "enableUnits", "tryRestartUnits", "startNetwork"]) assert.deepEqual(ofType(debian, type), [], type);
});

test("LNX-S4b: with dnf, the sockets not both enabled and started are enabled and started, after the packages, and the next run checks the rest", () => {
  const fresh = planInstallHost(config, fedoraHost({ commands: { ...allCommands, libvirtd: null, virtqemud: null }, libvirtLayout: null, libvirtSockets: socketStates([], []), libvirtConfig: undefined }));
  const [enable] = ofType(fresh, "enableUnits");
  assert.deepEqual(enable, { type: "enableUnits", units: SOCKETS });
  assert.ok(fresh.actions.indexOf(enable) > fresh.actions.indexOf(packageActions(fresh)[0]));
  assert.equal(describeAction(enable), `enable and start ${SOCKETS.join(" ")}`);
  assert.match(fresh.notes.join("\n"), /libvirt's sockets.*run install-host again/);
  // LNX-D8: the binaries there but no unit enabled (a fresh host after its first packages).
  const binariesOnly = planInstallHost(config, fedoraHost({ libvirtLayout: null, libvirtSockets: socketStates([], []), libvirtConfig: { network: "unknown", filter: "unknown", error: "no socket" } }));
  assert.deepEqual(ofType(binariesOnly, "enableUnits").map((action) => action.units), [SOCKETS]);
  const filterSocketOff = planInstallHost(config, fedoraHost({ libvirtSockets: socketStates(SOCKETS.filter((name) => name !== "virtnwfilterd.socket"), SOCKETS.filter((name) => name !== "virtnwfilterd.socket")) }));
  assert.deepEqual(ofType(filterSocketOff, "enableUnits").map((action) => action.units), [["virtnwfilterd.socket"]]);
  const enabledNotStarted = planInstallHost(config, fedoraHost({ libvirtSockets: socketStates(SOCKETS, []) }));
  assert.deepEqual(ofType(enabledNotStarted, "enableUnits").map((action) => action.units), [SOCKETS]);
  assert.deepEqual(ofType(planInstallHost(config, fedoraHost({ libvirtLayout: "libvirtd", libvirtSockets: socketStates([], []) })), "enableUnits"), [], "libvirtd's own layout: its sockets aren't these");
});

// Added after the review (new tests; the approved ones are unchanged).
test("LNX-S4b review: a network or filter removed by hand (its package installed) stops with the fix, never a reinstall", () => {
  const plan = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "missing", filter: "missing", packages: { network: true, filter: true } } }));
  assert.deepEqual(packageActions(plan), []);
  for (const type of ["tryRestartUnits", "startNetwork"]) assert.deepEqual(ofType(plan, type), [], type);
  assert.match(plan.stops.join("\n"), /default network is missing although libvirt-daemon-config-network is installed.*net-define/);
  assert.match(plan.stops.join("\n"), /clean-traffic filter is missing although libvirt-daemon-config-nwfilter is installed.*dnf reinstall/);
  const onlyNetworkGone = planInstallHost(config, fedoraHost({ libvirtConfig: { network: "missing", filter: "missing", packages: { network: true, filter: false } } }));
  assert.deepEqual(packageActions(onlyNetworkGone).map((action) => action.packages), [["libvirt-daemon-config-nwfilter"]]);
});

test("LNX-S4b review: a masked socket stops with the fix; it is never enabled", () => {
  const sockets = { ...socketStates(), "virtnodedevd.socket": { enabled: false, active: false, masked: true } };
  const plan = planInstallHost(config, fedoraHost({ libvirtSockets: sockets }));
  assert.deepEqual(ofType(plan, "enableUnits"), []);
  assert.match(plan.stops.join("\n"), /virtnodedevd\.socket is masked: unmask it/);
});

test("LNX-S4b review: the sockets' note only when the network and filter couldn't be read", () => {
  const oneOff = socketStates(SOCKETS.filter((name) => name !== "virtsecretd.socket"));
  const plan = planInstallHost(config, fedoraHost({ libvirtSockets: oneOff }));
  assert.deepEqual(ofType(plan, "enableUnits").map((action) => action.units), [["virtsecretd.socket"]]);
  assert.doesNotMatch(plan.notes.join("\n"), /run install-host again/);
});

test("LNX-S4b Fedora run: a missing network is read from all of virsh's message, not its first line", () => {
  const fedora45 = "error: failed to get network 'default'\nerror: Network not found: no network with matching name 'default'";
  assert.equal(networkLookupState(fedora45), "missing");
  assert.equal(networkLookupState("error: failed to get network 'default'"), "unknown");
  assert.equal(networkLookupState("error: failed to connect to the hypervisor\nerror: Failed to connect socket to '/var/run/libvirt/virtnetworkd-sock': No such file or directory"), "unknown");
  assert.equal(networkLookupState(undefined), "unknown");
});

// LNX-S5: install-host hands planSshServer the package manager, so a dnf host installs openssh-server.
test("LNX-S5: on a dnf host, install-host plans openssh-server through dnf", () => {
  const ssh = { hostAddress: "192.168.122.1", sshService: "none", sshInUse: false, sshdInstalled: false, serviceRunning: false, sshdConfigText: null, serviceDropInText: null, socketDropInText: null, paths: {} };
  const plan = planInstallHost(config, fedoraHost({ ssh }));
  assert.deepEqual(
    plan.actions.filter((action) => action.type === "installPackages" && action.packages.includes("openssh-server")),
    [{ type: "installPackages", manager: "dnf", packages: ["openssh-server"] }],
  );
  assert.ok(plan.actions.some((action) => action.type === "restartService"));
});

// LNX-S6 (LNX-R6): where SELinux is enforcing, factory's .ssh labelled ssh_home_t (persisting across a relabel).
const FACTORY_SSH = "/var/lib/factory/.ssh";
const sshLabel = (extra = {}) => ({ selinux: "enforcing", label: "system_u:object_r:var_lib_t:s0", semanage: true, ...extra });
const labelActions = (plan) => plan.actions.filter((action) => action.type === "labelFolder" && action.path === FACTORY_SSH);

test("LNX-R6: enforcing, factory's .ssh not ssh_home_t: labelled after the folder is made", () => {
  const plan = planInstallHost(config, fedoraHost({ factorySsh: sshLabel() }));
  assert.deepEqual(labelActions(plan), [{ type: "labelFolder", path: FACTORY_SSH, seType: "ssh_home_t" }]);
  assert.equal(
    describeAction(labelActions(plan)[0]),
    "label /var/lib/factory/.ssh for sshd (factory's keys) (SELinux): semanage fcontext -a -t ssh_home_t '/var/lib/factory/\\.ssh(/.*)?'; restorecon -R /var/lib/factory/.ssh",
  );
  const { [FACTORY_SSH]: _made, ...withoutSsh } = installed().paths;
  const fresh = planInstallHost(config, fedoraHost({ factorySsh: sshLabel({ label: null }), paths: withoutSsh }));
  const made = fresh.actions.findIndex((action) => action.path === FACTORY_SSH && action.type !== "labelFolder");
  const labelled = fresh.actions.findIndex((action) => action.type === "labelFolder" && action.path === FACTORY_SSH);
  assert.ok(made >= 0 && labelled > made, "made first, then labelled");
});

test("LNX-R6: already ssh_home_t, permissive, disabled or not observed: no label", () => {
  for (const factorySsh of [sshLabel({ label: "system_u:object_r:ssh_home_t:s0" }), sshLabel({ selinux: "permissive" }), sshLabel({ selinux: "disabled", semanage: false }), undefined]) {
    assert.deepEqual(labelActions(planInstallHost(config, fedoraHost({ factorySsh }))), [], JSON.stringify(factorySsh));
  }
});

test("LNX-R6: enforcing without semanage: dnf brings policycoreutils-python-utils with the other packages; elsewhere a stop", () => {
  const dnf = planInstallHost(config, fedoraHost({ factorySsh: sshLabel({ semanage: false }), commands: { ...allCommands, xorriso: null } }));
  assert.deepEqual(packageActions(dnf).map((action) => action.packages), [["xorriso", "policycoreutils-python-utils"]]);
  assert.equal(labelActions(dnf).length, 1, "labelled once semanage is installed, in the same run");
  const other = planInstallHost(config, { ...installed(), osRelease: { id: "arch", idLike: [] }, packageManager: null, factorySsh: sshLabel({ semanage: false }) });
  assert.match(other.stops.join("\n"), /SELinux is enforcing and \/var\/lib\/factory\/\.ssh needs the label ssh_home_t: install semanage \(package policycoreutils-python-utils\)/);
});

test("LNX-R6: SELinux's mode unreadable stops", () => {
  const plan = planInstallHost(config, fedoraHost({ factorySsh: sshLabel({ selinux: "unknown" }) }));
  assert.match(plan.stops.join("\n"), /SELinux's mode can't be read.*run install-host as root/);
});

test("LNX-R6, LNX-D2: on rpm-ostree, missing semanage gives the rpm-ostree line, a reboot and a run again", () => {
  const plan = planInstallHost(config, fedoraHost({ packageManager: "rpm-ostree", factorySsh: sshLabel({ semanage: false }) }));
  assert.match(plan.stops.join("\n"), /needs the label ssh_home_t: .*sudo rpm-ostree install policycoreutils-python-utils.*reboot, then run install-host again/);
  assert.deepEqual(labelActions(plan), []);
});

// Added after the LNX-S6 risk review (new tests; the approved ones are unchanged).
test("LNX-S6 review: authorized_keys not ssh_home_t (a chcon without -R) is labelled too", () => {
  const plan = planInstallHost(config, fedoraHost({ factorySsh: sshLabel({ label: "system_u:object_r:ssh_home_t:s0", keysLabel: "system_u:object_r:var_lib_t:s0" }) }));
  assert.deepEqual(labelActions(plan), [{ type: "labelFolder", path: FACTORY_SSH, seType: "ssh_home_t" }]);
  const both = planInstallHost(config, fedoraHost({ factorySsh: sshLabel({ label: "system_u:object_r:ssh_home_t:s0", keysLabel: "system_u:object_r:ssh_home_t:s0" }) }));
  assert.deepEqual(labelActions(both), []);
});

test("LNX-S6 review: on rpm-ostree, semanage's package joins the missing commands' line (one reboot)", () => {
  const plan = planInstallHost(config, fedoraHost({ packageManager: "rpm-ostree", commands: { ...allCommands, xorriso: null }, factorySsh: sshLabel({ semanage: false }) }));
  assert.match(plan.stops.join("\n"), /sudo rpm-ostree install xorriso policycoreutils-python-utils`/);
});

// ---- LAY-S2: install-host makes the split root's folders (LAY-R3, R4). ----
const splitRoot = "/home/me/work";
const split = { ...config, root: splitRoot, layout: "split" };
/** A host where install-host runs from user me's sudo, the factory root made by me (its chain as a well-kept host has it). */
const splitFacts = (base = fresh()) => ({
  ...base,
  invokingUser: "me",
  passwd: [...base.passwd, { name: "me", uid: 1000, gid: 1000, home: "/home/me", shell: "/bin/bash" }],
  // PRN-R12's group as install-host left it, for this user.
  groups: base.groups.map((group) => (group.name === "factory" ? { ...group, members: [...group.members, "me"] } : group)),
  paths: {
    ...base.paths,
    "/": dirOf("root", "root", 0o755),
    "/home": dirOf("root", "root", 0o755),
    "/home/me": dirOf("me", "me", 0o751),
    [splitRoot]: dirOf("me", "me", 0o755),
  },
});
const SPLIT_MADE = [
  [`${splitRoot}/projects`, "me", "me", 0o755],
  [`${splitRoot}/nbs-instance`, "me", "me", 0o755],
  [`${splitRoot}/exchange`, "factory", "factory", 0o2750],
  [`${splitRoot}/exchange/state`, "factory", "factory", 0o2750],
  [`${splitRoot}/exchange/state/index`, "factory", "factory", 0o2750],
];

test("LAY-R2, R3, R4: with layout split, install-host makes projects/ and nbs-instance/ (the user's, 755), then exchange/ (factory, 2750) before its state/ and index/; never the root itself", () => {
  const plan = planInstallHost(split, splitFacts());
  assert.deepEqual(plan.stops, []);
  // Root makes the three folders in the user's root; factory, its own state/ and index/ in exchange/ (review: root makes
  // nothing below exchange/).
  const made = plan.actions.filter((action) => ["createDir", "makeDirAsFactory"].includes(action.type) && action.path.startsWith(`${splitRoot}/`) && !action.path.startsWith(`${splitRoot}/vms`));
  assert.deepEqual(made.map((action) => [action.type, action.path, action.owner, action.group, action.mode]), [
    ["createDir", ...SPLIT_MADE[0]],
    ["createDir", ...SPLIT_MADE[1]],
    ["createDir", ...SPLIT_MADE[2]],
    ["makeDirAsFactory", SPLIT_MADE[3][0], undefined, undefined, 0o2750],
    ["makeDirAsFactory", SPLIT_MADE[4][0], undefined, undefined, 0o2750],
  ]);
  // Arbiter 5: the dry run's line names the owner and the mode.
  const line = describeAction(plan.actions.find((action) => action.path === `${splitRoot}/projects`));
  assert.match(line, /me/);
  assert.match(line, /755/);
  assert.equal(plan.actions.some((action) => action.path === splitRoot), false, "the root is the user's (LAY-R4)");
  const exchangeAt = plan.actions.findIndex((action) => action.path === `${splitRoot}/exchange`);
  const accountAt = plan.actions.findIndex((action) => action.type === "createAccount");
  assert.ok(accountAt >= 0);
  assert.ok(exchangeAt > accountAt, "exchange/ after the factory account exists");
});

test("LAY-R4: with layout split, a missing factory root stops install-host, with the mkdir and chown to run", () => {
  const facts = splitFacts();
  const { [splitRoot]: _, ...paths } = facts.paths;
  const plan = planInstallHost(split, { ...facts, paths });
  const stop = plan.stops.find((line) => line.includes(splitRoot)) ?? "";
  assert.match(stop, /mkdir/);
  assert.match(stop, /chown me/);
});

test("LAY-R3, R4: a factory root that isn't the invoking user's (root's, factory's, a link), or a run without a user behind sudo, stops before any change", () => {
  const cases = [
    [{ [splitRoot]: dirOf("root", "root", 0o755) }, {}, /belongs to/],
    [{ [splitRoot]: dirOf("factory", "factory", 0o755) }, {}, /belongs to/],
    [{ [splitRoot]: { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 } }, {}, /link/],
    [{}, { invokingUser: null }, /your own account/],
    // Review: sudo from root's own shell (SUDO_USER=root) is no user either.
    [{}, { invokingUser: "root" }, /your own account/],
    // Arbiter 1: the root itself writable by group factory or by others (WS-R6).
    [{ [splitRoot]: dirOf("me", "factory", 0o775) }, {}, /WS-R6/],
    [{ [splitRoot]: dirOf("me", "me", 0o757) }, {}, /WS-R6/],
  ];
  for (const [paths, extra, why] of cases) {
    const facts = splitFacts();
    const plan = planInstallHost(split, { ...facts, ...extra, paths: { ...facts.paths, ...paths } });
    const stop = plan.stops.find((line) => line.includes(splitRoot)) ?? "";
    assert.match(stop, why, JSON.stringify([paths, extra]));
  }
});

test("LAY-R3 (WS-R6): an untrusted chain above the factory root, or a projects/, nbs-instance/ or exchange/ that can't be trusted, stops naming the folder", () => {
  const cases = [
    ["/home/me", dirOf("me", "factory", 0o770), /WS-R6/],
    ["/home", dirOf("root", "root", 0o777), /WS-R6/],
    [`${splitRoot}/projects`, dirOf("factory", "factory", 0o755), /WS-R6/],
    [`${splitRoot}/nbs-instance`, { exists: true, kind: "symlink", owner: "me", group: "me", mode: 0o777 }, /link/],
    [`${splitRoot}/exchange`, { exists: true, kind: "symlink", owner: "factory", group: "factory", mode: 0o777 }, /link/],
    [`${splitRoot}/exchange`, dirOf("me", "me", 0o755), /belongs to/],
    // Arbiter 2: projects/ and nbs-instance/ writable by group factory or by others stop (never fixed silently).
    [`${splitRoot}/projects`, dirOf("me", "factory", 0o775), /WS-R6/],
    [`${splitRoot}/nbs-instance`, dirOf("me", "me", 0o757), /WS-R6/],
    // Review C2: owned by another account than the root's: a stop, never a chown.
    [`${splitRoot}/projects`, dirOf("other", "other", 0o755), /belongs to/],
    [`${splitRoot}/nbs-instance`, dirOf("other", "other", 0o755), /belongs to/],
  ];
  for (const [path, observed, why] of cases) {
    const facts = splitFacts();
    const plan = planInstallHost(split, { ...facts, paths: { ...facts.paths, [path]: observed } });
    const stop = plan.stops.find((line) => line.includes(path)) ?? "";
    assert.match(stop, why, path);
  }
});

test("LAY-R3: factory must pass through the root to exchange/: a root others can't pass stops, with the chmod", () => {
  const facts = splitFacts();
  const plan = planInstallHost(split, { ...facts, paths: { ...facts.paths, [splitRoot]: dirOf("me", "me", 0o750) } });
  assert.ok(plan.stops.some((line) => line.includes(splitRoot) && line.includes("chmod o+x")));
});

test("LAY-R4, HOST-R6: a second run with layout split plans nothing for the root's folders", () => {
  const facts = splitFacts(installed());
  const paths = { ...facts.paths, ...Object.fromEntries(SPLIT_MADE.map(([path, owner, group, mode]) => [path, dirOf(owner, group, mode)])) };
  for (const path of Object.keys(paths)) if (path.startsWith(config.root)) delete paths[path];
  const plan = planInstallHost(split, { ...facts, paths });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
});

test("LAY-R4 (review of LAY-S2): a missing factory root stops with nothing else planned in it and no pool note", () => {
  const facts = poolFacts({ instance: { exists: false } });
  const { [splitRoot]: _, ...paths } = facts.paths;
  const plan = planInstallHost(movedPool, { ...facts, paths });
  assert.equal(plan.actions.some((action) => typeof action.path === "string" && action.path.startsWith(splitRoot)), false);
  assert.doesNotMatch(plan.notes.join("\n"), /install-host again/);
  assert.doesNotMatch(plan.actions.map(describeAction).join("\n"), /null/);
});

test("LAY-R3 (arbiter 4): exchange/ factory's at another mode is set back to 2750 (root, in the user's root)", () => {
  const facts = splitFacts();
  const plan = planInstallHost(split, { ...facts, paths: { ...facts.paths, [`${splitRoot}/exchange`]: dirOf("factory", "factory", 0o777) } });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.filter((action) => action.path === `${splitRoot}/exchange`).map((action) => [action.type, action.mode]), [["fixOwnerMode", 0o2750]]);
});

test("LAY-R3 (review of LAY-S2): exchange/state/ or its index not factory's stops; at another mode, factory sets it back", () => {
  const state = `${splitRoot}/exchange/state`;
  const base = splitFacts();
  const withExchange = { ...base.paths, [`${splitRoot}/exchange`]: dirOf("factory", "factory", 0o2750) };
  const foreign = planInstallHost(split, { ...base, paths: { ...withExchange, [state]: dirOf("me", "me", 0o755) } });
  assert.ok(foreign.stops.some((line) => line.includes(state)));
  const loose = planInstallHost(split, { ...base, paths: { ...withExchange, [state]: dirOf("factory", "factory", 0o777) } });
  assert.deepEqual(loose.actions.filter((action) => action.path === state), [{ type: "chmodAsFactory", path: state, mode: 0o2750, from: 0o777 }]);
});
