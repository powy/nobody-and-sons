import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { FILTER_TOOLS, REQUIRED_TOOLS, TRAFFIC_FILTER, classifyFilterLookup, filterParameters, filterXmlArgs, newestBaseImage, parseDomainAddress, parseDomainFilter, parseDomainInfo, parseNetworkAddress, planCreateVm, vmNetworkArg } from "./create-vm-plan.mjs";
import { describeAction } from "./plan.mjs";
import { firstBootScript, sshWaitHint, userSshEntry, vmMetaData, vmUserData } from "./vm-content.mjs";

const config = {
  hostName: "box",
  libvirtPool: "scald",
  projects: [{ name: "shop", owner: "me", repo: "shop", vm: { vcpus: 4, memoryGiB: 4, diskGiB: 40 } }],
};
const userKey = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExample me@desk";
const facts = {
  projectName: "shop",
  commands: Object.fromEntries([...REQUIRED_TOOLS, "ebtables", "iptables"].map((tool) => [tool, `/usr/bin/${tool}`])),
  pool: { path: "/vm", active: true, writable: true },
  poolFiles: ["nbs-base-20261201T1656Z.qcow2", "nbs-base-20261201T1656Z.json", "nbs-base-20261202T0900Z.qcow2", "other.qcow2"],
  image: null,
  imageError: null,
  domainExists: false,
  diskExists: false,
  userPublicKey: userKey,
  userPublicKeyPath: "/home/me/.ssh/id_ed25519.pub",
  userKeyUsable: true,
  hostAddress: "192.168.122.1",
  // VM-R13: libvirt has the filter; an existing VM (when there is one) has it on its interface.
  trafficFilter: true,
  domainFiltered: true,
};
const stamp = "20261202T1000Z";
const types = (plan) => plan.actions.map((action) => action.type);

test("VM-R1: the newest published base image is used; one without its manifest is still being built", () => {
  assert.equal(newestBaseImage(facts.poolFiles), "nbs-base-20261201T1656Z.qcow2");
  assert.equal(newestBaseImage(["a.qcow2"]), null);
});

test("VM-R1, R2: an overlay on the base image with the project's disk cap, a seed, a VM started by hand", () => {
  const plan = planCreateVm(config, facts, stamp);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["createOverlay", "writeSeed", "defineVm", "waitForVm"]);
  assert.deepEqual(plan.actions[0], { type: "createOverlay", backing: "/vm/nbs-base-20261201T1656Z.qcow2", path: "/vm/nbs-shop.qcow2", sizeGiB: 40 });
  assert.deepEqual(plan.actions[2], { type: "defineVm", name: "nbs-shop", disk: "/vm/nbs-shop.qcow2", seedIso: "/vm/nbs-shop.seed.iso", memoryMiB: 4096, vcpus: 4, osVariant: "ubuntu24.04", cpu: "host-passthrough", autostart: false, filter: "clean-traffic", filterParameters: { CTRL_IP_LEARNING: "dhcp", DHCPSERVER: "192.168.122.1" } });
  assert.equal(plan.actions[3].pushKeyFile, "/vm/nbs-shop.push.pub");
});

test("VM-R1: --image chooses the base image", () => {
  assert.equal(planCreateVm(config, { ...facts, image: "/elsewhere/img.qcow2" }, stamp).actions[0].backing, "/elsewhere/img.qcow2");
});

test("VM-R1: an existing VM is never recreated; a disk without its VM stops the script", () => {
  const existing = planCreateVm(config, { ...facts, domainExists: true }, stamp);
  assert.deepEqual(existing.actions, []);
  assert.match(existing.notes[0], /already exists/);
  assert.match(planCreateVm(config, { ...facts, diskExists: true }, stamp).stops[0], /nbs-shop\.qcow2 exists/);
});

test("DEV-R2: every VM gets the host's CPU, VMX included, whatever virt-install's default", () => {
  const defineVm = planCreateVm(config, facts, stamp).actions.find((action) => action.type === "defineVm");
  assert.equal(defineVm.cpu, "host-passthrough");
  assert.match(describeAction(defineVm), /host CPU \(host-passthrough\)/);
});

test("VM-R2, ADR-0009: a new VM doesn't start with the host, and the plan says so", () => {
  const defineVm = planCreateVm(config, facts, stamp).actions.find((action) => action.type === "defineVm");
  assert.equal(defineVm.autostart, false);
  assert.match(describeAction(defineVm), /doesn't start with the host/);
  assert.doesNotMatch(describeAction(defineVm), /starts with the host/);
});

test("DEV-R3: virsh dominfo gives the VM's vCPUs and memory", () => {
  const dominfo = "Id:             1\nName:           nbs-shop\nCPU(s):         4\nMax memory:     4194304 KiB\nUsed memory:    4194304 KiB\n";
  assert.deepEqual(parseDomainInfo(dominfo), { vcpus: 4, memoryMiB: 4096 });
  assert.equal(parseDomainInfo("garbage"), null);
});

test("DEV-R3: an existing VM sized as configured gets no resize note", () => {
  const plan = planCreateVm(config, { ...facts, domainExists: true, domainInfo: { vcpus: 4, memoryMiB: 4096 } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.equal(plan.notes.length, 1);
});

test("DEV-R3: an existing VM sized otherwise is left alone; the virsh commands for the next boot are printed", () => {
  const plan = planCreateVm(config, { ...facts, domainExists: true, domainInfo: { vcpus: 2, memoryMiB: 2048 } }, stamp);
  assert.deepEqual(plan.actions, []);
  const text = plan.notes.join("\n");
  assert.match(text, /nbs-shop has 2 vCPUs and 2048 MiB; the config says 4 vCPUs and 4096 MiB/);
  assert.match(text, /virsh --connect qemu:\/\/\/system setmaxmem nbs-shop 4096M --config/);
  assert.match(text, /virsh --connect qemu:\/\/\/system setmem nbs-shop 4096M --config/);
  assert.match(text, /virsh --connect qemu:\/\/\/system setvcpus nbs-shop 4 --config --maximum/);
  assert.match(text, /virsh --connect qemu:\/\/\/system setvcpus nbs-shop 4 --config\b(?! --maximum)/);
  assert.match(text, /shut the VM down and start it again/);
});

test("DEV-R3: only what differs is printed", () => {
  const text = planCreateVm(config, { ...facts, domainExists: true, domainInfo: { vcpus: 4, memoryMiB: 2048 } }, stamp).notes.join("\n");
  assert.match(text, /setmem nbs-shop 4096M/);
  assert.doesNotMatch(text, /setvcpus/);
});

test("DEV-R3: an existing VM whose size can't be read is still left alone, with no resize note", () => {
  const plan = planCreateVm(config, { ...facts, domainExists: true, domainInfo: null }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.doesNotMatch(plan.notes.join("\n"), /virsh/);
});

test("VM-R1: unknown project, no base image, no SSH key or a missing tool stop the script", () => {
  assert.match(planCreateVm(config, { ...facts, projectName: "nope" }, stamp).stops[0], /unknown project nope/);
  assert.match(planCreateVm(config, { ...facts, poolFiles: [] }, stamp).stops[0], /no base image/);
  assert.match(planCreateVm(config, { ...facts, userPublicKey: null }, stamp).stops[0], /no SSH public key/);
  assert.match(planCreateVm(config, { ...facts, commands: { ...facts.commands, "ssh-keyscan": null } }, stamp).stops[0], /missing tools: ssh-keyscan/);
});

test("VM-R3: the first-boot script is valid bash and puts only public material in the VM", () => {
  const script = firstBootScript({ project: "shop", userPublicKey: userKey, hostAddress: "192.168.122.1" });
  execFileSync("bash", ["-n"], { input: script });
  assert.ok(script.includes(`printf '%s\\n' '${userKey}' > "$home/.ssh/authorized_keys"`));
  assert.match(script, /runuser -u agent -- ssh-keygen -q -t ed25519 -N '' -C 'nbs-shop-push' -f \/home\/agent\/\.ssh\/nbs_push/);
  assert.match(script, /Host nbs-host\n  HostName 192\.168\.122\.1\n  User factory\n  IdentityFile \/home\/agent\/\.ssh\/nbs_push\n  IdentitiesOnly yes/);
  assert.doesNotMatch(script, /BEGIN [A-Z ]*PRIVATE KEY|password|token/);
});

test("VM-R3: the user-data creates no user and allows no password; meta-data gives a new identity per VM", () => {
  const userData = vmUserData({ project: "shop", userPublicKey: userKey, hostAddress: "192.168.122.1" });
  assert.match(userData, /^users: \[\]$/m);
  assert.match(userData, /^ssh_pwauth: false$/m);
  assert.match(userData, /- \[bash, \/var\/lib\/nbs\/first-boot\.sh\]/);
  assert.equal(vmMetaData("shop", stamp), "instance-id: nbs-shop-20261202T1000Z\nlocal-hostname: nbs-shop\n");
});

test("VM-Q5: the SSH entry printed for the user logs in as agent with the VM's recorded host key", () => {
  assert.equal(userSshEntry("shop", "192.168.122.50", "/vm/nbs-shop.known_hosts"), "Host nbs-shop\n  HostName 192.168.122.50\n  User agent\n  UserKnownHostsFile /vm/nbs-shop.known_hosts\n  ForwardAgent no");
});

test("VM-R1: addresses are read from virsh output", () => {
  assert.equal(parseNetworkAddress("<network><ip address='192.168.122.1' netmask='255.255.255.0'>"), "192.168.122.1");
  assert.equal(parseDomainAddress(" vnet0      52:54:00:aa:bb:cc    ipv4         192.168.122.50/24\n"), "192.168.122.50");
});

test("VM-D5: a key that can't be used without a terminal stops the script before anything is created, but not a run that creates nothing", () => {
  const plan = planCreateVm(config, { ...facts, userKeyUsable: false }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops[0], /can't be used without a terminal: load it with ssh-add/);
  const existing = planCreateVm(config, { ...facts, userKeyUsable: false, domainExists: true }, stamp);
  assert.deepEqual(existing.stops, []);
  assert.match(existing.notes[0], /already exists/);
});

test("VM-D5: while waiting, a refused key or a changed host key is explained; other errors just mean the VM is not up yet", () => {
  assert.match(sshWaitHint("agent@192.168.122.5: Permission denied (publickey)."), /refused for now.*ssh-add -l/);
  assert.match(sshWaitHint("Host key verification failed."), /host key differs/);
  assert.equal(sshWaitHint("ssh: connect to host 192.168.122.5 port 22: Connection refused"), null);
  assert.equal(sshWaitHint("cat: .ssh/nbs_push.pub: No such file or directory"), null);
});

// VM-R13: libvirt's clean-traffic filter on every new VM's interface.
test("VM-R13: a new VM's interface carries libvirt's clean-traffic filter (no forged MAC, IP or ARP)", () => {
  assert.equal(TRAFFIC_FILTER, "clean-traffic");
  assert.equal(vmNetworkArg("clean-traffic"), "network=default,model=virtio,filterref=clean-traffic");
  const defineVm = planCreateVm(config, facts, stamp).actions.find((action) => action.type === "defineVm");
  assert.equal(defineVm.filter, "clean-traffic");
  assert.match(describeAction(defineVm), /clean-traffic/);
});

test("VM-R13: the VM's address is learned only from libvirt's own DHCP answer, never from the first packet it sends", () => {
  assert.deepEqual(filterParameters("192.168.122.1"), { CTRL_IP_LEARNING: "dhcp", DHCPSERVER: "192.168.122.1" });
  assert.deepEqual(filterXmlArgs(filterParameters("192.168.122.1")), [
    "--xml", "./devices/interface[1]/filterref/parameter[1]/@name=CTRL_IP_LEARNING",
    "--xml", "./devices/interface[1]/filterref/parameter[1]/@value=dhcp",
    "--xml", "./devices/interface[1]/filterref/parameter[2]/@name=DHCPSERVER",
    "--xml", "./devices/interface[1]/filterref/parameter[2]/@value=192.168.122.1",
  ]);
  assert.deepEqual([...FILTER_TOOLS].sort(), ["ebtables", "iptables"]);
});

test("VM-R13: without ebtables or iptables (libvirt applies the filter with them) nothing is created", () => {
  const { ebtables, ...commands } = facts.commands;
  const plan = planCreateVm(config, { ...facts, commands }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /ebtables/);
});

test("VM-R13: libvirt's answers to the filter lookup: there, missing, driver missing or stopped, other", () => {
  assert.equal(classifyFilterLookup({ ok: true }), true);
  assert.equal(classifyFilterLookup({ ok: false, stderr: "error: failed to get nwfilter 'clean-traffic'\nerror: Network filter not found: no nwfilter with matching name 'clean-traffic'\n" }), false);
  for (const stderr of [
    "error: failed to connect to the hypervisor\nerror: Failed to connect socket to '/var/run/libvirt/virtnwfilterd-sock': No such file or directory\n",
    "error: failed to get nwfilter 'clean-traffic'\nerror: this function is not supported by the connection driver: virNWFilterLookupByName\n",
  ]) {
    const result = classifyFilterLookup({ ok: false, stderr });
    assert.equal(result.driver, true, stderr);
    assert.match(planCreateVm(config, { ...facts, trafficFilter: result }, stamp).stops.join("\n"), /filter driver is missing or stopped.*install it/);
  }
  assert.deepEqual(classifyFilterLookup({ ok: false, stderr: "error: something else\n" }), { error: "error: something else" });
});

test("VM-R13: an existing VM is left alone (exit 0) even when libvirt has no filter or tool now", () => {
  const plan = planCreateVm(config, { ...facts, domainExists: true, trafficFilter: false, commands: { ...facts.commands, iptables: null } }, stamp);
  assert.deepEqual(plan.stops, []);
  assert.match(plan.notes[0], /already exists/);
});

test("VM-R13: without the filter in libvirt (its nwfilter driver), or when it can't be read, nothing is created", () => {
  for (const trafficFilter of [false, { error: "failed to connect" }]) {
    const plan = planCreateVm(config, { ...facts, trafficFilter }, stamp);
    assert.deepEqual(plan.actions, [], JSON.stringify(trafficFilter));
    assert.match(plan.stops.join("\n"), /clean-traffic/);
  }
  assert.match(planCreateVm(config, { ...facts, trafficFilter: false }, stamp).stops.join("\n"), /nwfilter/);
});

test("VM-R13: an existing VM without the filter is left as it is (VM-R1), with the way to add it", () => {
  const plan = planCreateVm(config, { ...facts, domainExists: true, domainFiltered: false }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /nbs-shop has no clean-traffic filter.*virsh --connect qemu:\/\/\/system edit nbs-shop.*<filterref filter='clean-traffic'><parameter name='CTRL_IP_LEARNING' value='dhcp'\/><parameter name='DHCPSERVER' value='192\.168\.122\.1'\/><\/filterref>/);
  assert.match(plan.notes.join("\n"), /shut the VM down and start it again/);
  assert.doesNotMatch(planCreateVm(config, { ...facts, domainExists: true }, stamp).notes.join("\n"), /clean-traffic/);
});

test("VM-R13: whether a domain's XML has the filter on an interface", () => {
  const xml = (inner) => `<domain><devices><interface type='network'><source network='default'/>${inner}</interface></devices></domain>`;
  // Learning from the first packet (no parameter) is not enough: a root in the VM chooses that packet.
  assert.equal(parseDomainFilter(xml("<filterref filter='clean-traffic'/>"), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml('<filterref filter="clean-traffic">\n<parameter name="CTRL_IP_LEARNING" value="any"/></filterref>'), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml('<filterref filter="clean-traffic">\n  <parameter name="CTRL_IP_LEARNING" value="dhcp"/>\n  <parameter name="DHCPSERVER" value="192.168.122.1"/>\n</filterref>'), "192.168.122.1"), true);
  assert.equal(parseDomainFilter(xml("<filterref filter='clean-traffic-gateway'><parameter name='CTRL_IP_LEARNING' value='dhcp'/></filterref>"), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml("<filterref filter='allow-arp'/>"), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml("<filterref filter='clean-traffic-gateway'/>"), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml(""), "192.168.122.1"), false);
  // A second interface without the parameters: not filtered as asked.
  const good = "<interface type='network'><filterref filter='clean-traffic'><parameter name='CTRL_IP_LEARNING' value='dhcp'/><parameter name='DHCPSERVER' value='192.168.122.1'/></filterref></interface>";
  assert.equal(parseDomainFilter(`<domain><devices>${good}${good}</devices></domain>`, "192.168.122.1"), true);
  assert.equal(parseDomainFilter(`<domain><devices>${good}<interface type='network'><filterref filter='clean-traffic'/></interface></devices></domain>`, "192.168.122.1"), false);
  // DHCP answers from another server, or none named: not the host's.
  assert.equal(parseDomainFilter(xml("<filterref filter='clean-traffic'><parameter name='CTRL_IP_LEARNING' value='dhcp'/></filterref>"), "192.168.122.1"), false);
  assert.equal(parseDomainFilter(xml("<filterref filter='clean-traffic'><parameter name='CTRL_IP_LEARNING' value='dhcp'/><parameter name='DHCPSERVER' value='192.168.122.9'/></filterref>"), "192.168.122.1"), false);
});

// ---- WS-S2c: with workspaces.root set, the VM lives in its workspace, in its own pool (WS-R3, WS-R8) ----
const moved = { ...config, root: "/srv/nbs", workspacesRoot: "/home/me/work" };
const vmFolder = "/home/me/work/shop-ws/shop-vm-development";
const movedFacts = {
  ...facts,
  user: "me",
  workspace: { exists: true, kind: "dir", owner: "me", mode: 0o755 },
  leftovers: [],
  vmFolder: { exists: false },
  vmPool: { exists: false },
  selinux: { enforcing: false, labelled: false },
};

test("WS-R8, WS-S2c: a missing VM folder and pool are made (the user's folder, 755; a dir pool nbs-vm-<project>, started and autostarted), then the VM in it", () => {
  const plan = planCreateVm(moved, movedFacts, stamp);
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.slice(0, 4), [
    { type: "createVmFolder", path: vmFolder, mode: 0o755 },
    { type: "definePool", name: "nbs-vm-shop", target: vmFolder },
    { type: "startPool", name: "nbs-vm-shop" },
    { type: "autostartPool", name: "nbs-vm-shop" },
  ]);
  assert.deepEqual(types(plan).slice(4), ["createOverlay", "writeSeed", "defineVm", "waitForVm"]);
  // The base image still comes from the images' pool (WS-S4 moves it).
  assert.deepEqual(plan.actions[4], { type: "createOverlay", backing: "/vm/nbs-base-20261201T1656Z.qcow2", path: `${vmFolder}/nbs-shop.qcow2`, sizeGiB: 40 });
  assert.equal(plan.actions[6].disk, `${vmFolder}/nbs-shop.qcow2`);
  assert.equal(plan.actions[7].pushKeyFile, `${vmFolder}/nbs-shop.push.pub`);
});

test("WS-R8, WS-S2c: a pool in place, running and autostarted, on its folder, plans only the VM", () => {
  const ready = { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 }, vmPool: { exists: true, state: "running", persistent: true, autostart: true, target: vmFolder } };
  assert.deepEqual(types(planCreateVm(moved, ready, stamp)), ["createOverlay", "writeSeed", "defineVm", "waitForVm"]);
  const stopped = { ...ready, vmPool: { ...ready.vmPool, state: "inactive", autostart: false } };
  assert.deepEqual(types(planCreateVm(moved, stopped, stamp)).slice(0, 2), ["startPool", "autostartPool"]);
});

test("WS-R8, WS-S2c: a VM folder that is not the user's, not a folder or closed to others, or a pool elsewhere, transient or unreadable, stops before anything is made", () => {
  const cases = [
    [{ vmFolder: { exists: true, kind: "dir", owner: "root", mode: 0o755 } }, /shop-vm-development.*root/],
    [{ vmFolder: { exists: true, kind: "symlink", owner: "me", mode: 0o777 } }, /shop-vm-development.*not a folder/],
    [{ vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o750 } }, /shop-vm-development.*chmod 755/],
    [{ vmPool: { exists: true, state: "running", persistent: true, autostart: true, target: "/elsewhere" } }, /nbs-vm-shop.*\/elsewhere/],
    [{ vmPool: { exists: true, state: "running", persistent: false, autostart: false, target: vmFolder } }, /nbs-vm-shop.*transient/],
    [{ vmPool: { error: "access denied" } }, /nbs-vm-shop.*access denied/],
    [{ vmPool: { exists: true, state: "degraded", persistent: true, autostart: true, target: vmFolder } }, /nbs-vm-shop.*degraded/],
  ];
  for (const [change, reason] of cases) {
    const plan = planCreateVm(moved, { ...movedFacts, ...change }, stamp);
    assert.deepEqual(plan.actions, [], String(reason));
    assert.ok(plan.stops.some((stop) => reason.test(stop)), String(reason));
  }
});

test("WS-R8, WS-S2c: on an SELinux-enforcing host, an unlabelled VM folder stops with the root commands to run", () => {
  const plan = planCreateVm(moved, { ...movedFacts, selinux: { enforcing: true, labelled: false } }, stamp);
  assert.deepEqual(plan.actions, []);
  const stop = plan.stops.join("\n");
  assert.match(stop, /sudo semanage fcontext -a -t virt_image_t '\/home\/me\/work\/shop-ws\/shop-vm-development\(\/\.\*\)\?'/);
  assert.match(stop, /sudo restorecon -R \/home\/me\/work\/shop-ws\/shop-vm-development/);
  // The folder doesn't exist yet: made first, so the rule's label applies to it (restorecon fails on a missing path).
  assert.ok(stop.indexOf("mkdir -m 755 /home/me/work/shop-ws/shop-vm-development") < stop.indexOf("semanage"));
  assert.ok(stop.indexOf("mkdir -m 755") >= 0);
  assert.ok(stop.indexOf("semanage") < stop.indexOf("restorecon"));
  const there = planCreateVm(moved, { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 }, selinux: { enforcing: true, labelled: false } }, stamp);
  assert.deepEqual(there.actions, []);
  assert.doesNotMatch(there.stops.join("\n"), /mkdir/);
  assert.match(there.stops.join("\n"), /sudo restorecon -R \/home\/me\/work\/shop-ws\/shop-vm-development/);
  assert.deepEqual(planCreateVm(moved, { ...movedFacts, selinux: { enforcing: true, labelled: true } }, stamp).stops, []);
});

test("WS-R8, WS-S2c: a folder already there and no pool yet: the pool is defined on it, the folder left as it is", () => {
  const plan = planCreateVm(moved, { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 } }, stamp);
  assert.deepEqual(types(plan), ["definePool", "startPool", "autostartPool", "createOverlay", "writeSeed", "defineVm", "waitForVm"]);
});

test("VM-R1, WS-S2c: a disk in the VM folder without its VM stops, as in the old layout", () => {
  const plan = planCreateVm(moved, { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 }, diskExists: true }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes(`${vmFolder}/nbs-shop.qcow2`)));
});

test("WS-R8, WS-S2c: an existing VM is still left alone with the setting (VM-R1): no pool or folder step", () => {
  const plan = planCreateVm(moved, { ...movedFacts, domainExists: true, domainInfo: { vcpus: 4, memoryMiB: 4096 } }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.notes.some((note) => note.includes("never recreated")));
});

test("WS-R3, WS-S2c: the workspace must be there (add-project), a folder, open to others; the VM folder must not be writable by group or others", () => {
  const cases = [
    [{ workspace: { exists: false } }, /shop-ws.*add-project/],
    [{ workspace: { exists: true, kind: "file", owner: "me", mode: 0o644 } }, /shop-ws.*not a folder/],
    [{ workspace: { exists: true, kind: "dir", owner: "me", mode: 0o750 } }, /shop-ws.*chmod/],
    [{ vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o775 } }, /shop-vm-development.*writable/],
    [{ vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o757 } }, /shop-vm-development.*writable/],
  ];
  for (const [change, reason] of cases) {
    const plan = planCreateVm(moved, { ...movedFacts, ...change }, stamp);
    assert.deepEqual(plan.actions, [], String(reason));
    assert.ok(plan.stops.some((stop) => reason.test(stop)), String(reason));
  }
});

test("WS-S2c: an earlier VM's files left in the folder (seed, push key, known hosts) stop, naming them", () => {
  const plan = planCreateVm(moved, { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 }, leftovers: [`${vmFolder}/nbs-shop.known_hosts`] }, stamp);
  assert.deepEqual(plan.actions, []);
  assert.ok(plan.stops.some((stop) => stop.includes(`${vmFolder}/nbs-shop.known_hosts`)));
});

test("WS-R8, WS-S2c: a pool on its folder written with a trailing slash is the same folder; SELinux unread stops", () => {
  const ready = { ...movedFacts, vmFolder: { exists: true, kind: "dir", owner: "me", mode: 0o755 }, vmPool: { exists: true, state: "running", persistent: true, autostart: true, target: `${vmFolder}/` } };
  assert.deepEqual(planCreateVm(moved, ready, stamp).stops, []);
  const unread = planCreateVm(moved, { ...movedFacts, selinux: { error: "EACCES" } }, stamp);
  assert.deepEqual(unread.actions, []);
  assert.ok(unread.stops.some((stop) => /SELinux.*EACCES/.test(stop)));
});

test("WS-R9, WS-S2c: without the setting, leftovers are not looked at (today's behaviour)", () => {
  assert.deepEqual(planCreateVm(config, { ...facts, leftovers: ["/vm/nbs-shop.known_hosts"] }, stamp).stops, []);
});
