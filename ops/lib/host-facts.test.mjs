import { test } from "node:test";
import assert from "node:assert/strict";
import { distributionFamily, hostProfile, hostProfileLine, libvirtLayout, packageManager, selinuxMode, sshInUse, sshService } from "./host-facts.mjs";

// LNX-R1: the host's facts, read and shown, nothing acted on yet (LNX-D1).
const units = (states) => (unit) => states[unit] ?? { enabled: false, active: false };

test("LNX-R1: the distribution family from /etc/os-release's ID and ID_LIKE", () => {
  assert.equal(distributionFamily({ id: "ubuntu", idLike: ["debian"] }), "debian");
  assert.equal(distributionFamily({ id: "debian", idLike: [] }), "debian");
  assert.equal(distributionFamily({ id: "fedora", idLike: [] }), "fedora");
  assert.equal(distributionFamily({ id: "bazzite", idLike: ["fedora"] }), "fedora");
  assert.equal(distributionFamily({ id: "rocky", idLike: ["rhel", "centos", "fedora"] }), "fedora");
  assert.equal(distributionFamily({ id: "elementary", idLike: ["ubuntu"] }), "debian");
  assert.equal(distributionFamily({ id: "x", idLike: ["rhel"] }), "other", "a lone rhel: the cautious other");
  assert.equal(distributionFamily({ id: "arch", idLike: [] }), "other");
  assert.equal(distributionFamily({ id: "", idLike: [] }), "other");
});

test("LNX-R1: the package manager: rpm-ostree when the system is ostree-booted, else apt-get or dnf, else none", () => {
  assert.equal(packageManager({ ostreeBooted: true, commands: { "rpm-ostree": "/usr/bin/rpm-ostree", dnf: "/usr/bin/dnf" } }), "rpm-ostree");
  assert.equal(packageManager({ ostreeBooted: false, commands: { "apt-get": "/usr/bin/apt-get" } }), "apt-get");
  assert.equal(packageManager({ ostreeBooted: false, commands: { dnf: "/usr/bin/dnf" } }), "dnf");
  assert.equal(packageManager({ ostreeBooted: false, commands: {} }), null);
});

test("LNX-R1: libvirt's daemon layout: separate daemons when virtqemud is enabled or active, else libvirtd, else what is installed", () => {
  assert.equal(libvirtLayout({ unit: units({ "virtqemud.socket": { enabled: true, active: false } }), commands: { libvirtd: "/usr/sbin/libvirtd", virtqemud: "/usr/sbin/virtqemud" } }), "separate");
  assert.equal(libvirtLayout({ unit: units({ "libvirtd.service": { enabled: true, active: true } }), commands: { libvirtd: "/usr/sbin/libvirtd" } }), "libvirtd");
  assert.equal(libvirtLayout({ unit: units({ "libvirtd.service": { enabled: true, active: true } }), commands: { libvirtd: "/usr/sbin/libvirtd", virtqemud: "/usr/sbin/virtqemud" } }), "libvirtd", "both installed: the enabled unit wins");
  assert.equal(libvirtLayout({ unit: units({}), commands: { virtqemud: "/usr/sbin/virtqemud" } }), "separate");
  assert.equal(libvirtLayout({ unit: units({}), commands: { libvirtd: "/usr/sbin/libvirtd" } }), "libvirtd");
  assert.equal(libvirtLayout({ unit: units({}), commands: {} }), null);
});

test("LNX-R1: the SSH service: ssh.socket, else ssh.service or sshd.service, else none", () => {
  assert.equal(sshService(units({ "ssh.socket": { enabled: true, active: true }, "ssh.service": { enabled: false, active: true } })), "ssh.socket");
  assert.equal(sshService(units({ "sshd.service": { enabled: true, active: true } })), "sshd.service");
  assert.equal(sshService(units({ "ssh.service": { enabled: false, active: true } })), "ssh.service");
  assert.equal(sshService(units({})), "none");
});

test("LNX-R4: an SSH server is in use when enabled or active, without the factory's 10-nbs.conf and without a sharing drop-in", () => {
  const on = units({ "sshd.service": { enabled: true, active: true } });
  assert.equal(sshInUse({ unit: on, dropIns: [] }), true);
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "50-cloud-init.conf", text: "PasswordAuthentication no\n" }] }), true);
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "10-nbs.conf", text: "ListenAddress 192.168.122.1\nAllowUsers factory\n" }] }), false, "the factory's own");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "10-nbs.conf", text: "" }] }), false, "the factory's own, by its name alone");
  assert.equal(sshInUse({ unit: units({ "ssh.socket": { enabled: true, active: false } }), dropIns: [] }), true, "enabled, not active");
  assert.equal(sshInUse({ unit: units({ "ssh.service": { enabled: false, active: true } }), dropIns: [] }), true, "active, not enabled");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "30-y.conf", text: "  listenaddress 10.0.0.2\nallowusers bob\n" }] }), false, "keywords in any case, leading spaces");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "05-nbs-dev.conf", text: "ListenAddress 0.0.0.0\nAllowUsers agent\n" }] }), false, "sharing on purpose (DEV-R4)");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "20-x.conf", text: "AllowUsers agent\n" }] }), true, "AllowUsers alone is not sharing");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "20-x.conf", text: "# ListenAddress 1.2.3.4\n# AllowUsers bob\n" }] }), true, "comments count for nothing");
  assert.equal(sshInUse({ unit: units({}), dropIns: [] }), false, "no SSH server running or enabled");
});

// Added after the review (new tests; the approved ones are unchanged).
test("LNX-S1 review: what can't be read is unknown, never a guess: SELinux, the drop-ins' folder, one drop-in", () => {
  const on = units({ "sshd.service": { enabled: true, active: true } });
  assert.equal(selinuxMode(undefined), "unknown");
  assert.equal(sshInUse({ unit: on, dropIns: undefined }), "unknown");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "50-cloud-init.conf", text: undefined }] }), "unknown");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "50-cloud-init.conf", text: undefined }, { name: "10-nbs.conf", text: undefined }] }), false, "the factory's by name");
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "50-cloud-init.conf", text: undefined }, { name: "05-x.conf", text: "ListenAddress 0.0.0.0\nAllowUsers agent\n" }] }), false, "sharing found");
  assert.equal(sshInUse({ unit: units({}), dropIns: undefined }), false, "no SSH server");
  assert.equal(
    hostProfileLine({ family: "debian", packageManager: "apt-get", libvirt: "libvirtd", sshService: "ssh.socket", sshInUse: "unknown", selinux: "unknown" }),
    "This host: debian family, packages with apt-get, libvirt as libvirtd, SSH by ssh.socket (in use: unknown, run with sudo), SELinux unknown",
  );
});

test("LNX-S1 review: Fedora's sshd.socket is an SSH server; a socket comes before the services", () => {
  assert.equal(sshService(units({ "sshd.socket": { enabled: true, active: false }, "sshd.service": { enabled: false, active: true } })), "sshd.socket");
  assert.equal(sshInUse({ unit: units({ "sshd.socket": { enabled: true, active: false } }), dropIns: [] }), true);
});

test("LNX-S1 review: sharing written Keyword=value counts; settings inside a Match block don't", () => {
  const on = units({ "sshd.service": { enabled: true, active: true } });
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "05-x.conf", text: "ListenAddress=0.0.0.0\nAllowUsers = agent\n" }] }), false);
  assert.equal(sshInUse({ unit: on, dropIns: [{ name: "05-x.conf", text: "ListenAddress 0.0.0.0\nMatch Address 10.0.0.0/8\n  AllowUsers bob\n" }] }), true);
});

test("LNX-R1: SELinux: enforcing, permissive, or disabled when /sys/fs/selinux/enforce is absent", () => {
  assert.equal(selinuxMode("1\n"), "enforcing");
  assert.equal(selinuxMode("0"), "permissive");
  assert.equal(selinuxMode(null), "disabled");
});

test("LNX-R1: the profile and its one line for the plan", () => {
  const profile = hostProfile({
    osRelease: { id: "fedora", idLike: [] },
    ostreeBooted: false,
    commands: { dnf: "/usr/bin/dnf", virtqemud: "/usr/sbin/virtqemud" },
    unit: units({ "virtqemud.socket": { enabled: true, active: true }, "sshd.service": { enabled: true, active: true } }),
    dropIns: [],
    selinuxEnforce: "1",
  });
  assert.deepEqual(profile, { family: "fedora", packageManager: "dnf", libvirt: "separate", sshService: "sshd.service", sshInUse: true, selinux: "enforcing" });
  assert.equal(hostProfileLine(profile), "This host: fedora family, packages with dnf, libvirt as separate daemons, SSH by sshd.service (in use), SELinux enforcing");
  assert.equal(
    hostProfileLine({ family: "debian", packageManager: "apt-get", libvirt: "libvirtd", sshService: "ssh.socket", sshInUse: false, selinux: "disabled" }),
    "This host: debian family, packages with apt-get, libvirt as libvirtd, SSH by ssh.socket, SELinux disabled",
  );
  assert.equal(
    hostProfileLine({ family: "other", packageManager: null, libvirt: null, sshService: "none", sshInUse: false, selinux: "disabled" }),
    "This host: other family, no known package manager, libvirt not installed, no SSH server, SELinux disabled",
  );
});

// Added after the S3 review (new tests; the approved ones are unchanged).
test("LNX-S3 review: an ostree-booted system without the rpm-ostree command has no known manager, never dnf", () => {
  assert.equal(packageManager({ ostreeBooted: true, commands: { dnf: "/usr/bin/dnf" } }), null);
});

// Added after the LNX-S5 risk review (new tests; the approved ones are unchanged).
import { sshShared } from "./host-facts.mjs";

test("LNX-S5 review: the vsock socket counts as in use, the local root-only one doesn't; sharing on purpose is its own fact", () => {
  assert.equal(sshInUse({ unit: units({ "sshd-vsock.socket": { enabled: false, active: true } }), dropIns: [] }), true);
  assert.equal(sshInUse({ unit: units({ "sshd-unix-local.socket": { enabled: false, active: true } }), dropIns: [] }), false, "Fedora 41+ makes it wherever sshd is installed");
  assert.equal(sshService(units({ "sshd-unix-local.socket": { enabled: false, active: true } })), "none");
  const shared = [{ name: "05-me.conf", text: "AllowUsers alice\nListenAddress 10.0.0.5\n" }];
  assert.equal(sshShared(shared), true);
  assert.equal(sshShared([{ name: "10-nbs.conf", text: "ListenAddress 192.168.122.1\nAllowUsers factory\n" }]), false, "the factory's own file isn't sharing");
  assert.equal(sshShared([{ name: "05-me.conf", text: "Match User alice\n  AllowUsers alice\n  ListenAddress 10.0.0.5\n" }]), false);
  assert.equal(sshShared([{ name: "05-me.conf", text: undefined }]), false);
  assert.equal(sshShared(undefined), "unknown");
});

import { sshSharedOnAll } from "./host-facts.mjs";

test("LNX-S5 Fedora run: sharing on purpose on 0.0.0.0 is told apart (it covers the bridge)", () => {
  assert.equal(sshSharedOnAll([{ name: "05-nbs-test.conf", text: "AllowUsers nbstest\nListenAddress 0.0.0.0\n" }]), true);
  assert.equal(sshSharedOnAll([{ name: "05-me.conf", text: "AllowUsers alice\nListenAddress=0.0.0.0:22\n" }]), true);
  assert.equal(sshSharedOnAll([{ name: "05-me.conf", text: "AllowUsers alice\nListenAddress 10.0.0.5\n" }]), false);
  assert.equal(sshSharedOnAll([{ name: "05-me.conf", text: "AllowUsers alice\nListenAddress 0.0.0.0:2222\n" }]), false, "another port doesn't serve the VMs");
  assert.equal(sshSharedOnAll([{ name: "05-me.conf", text: "AllowUsers alice\nMatch User bob\n  ListenAddress 0.0.0.0\n" }]), false);
  assert.equal(sshSharedOnAll([{ name: "10-nbs.conf", text: "AllowUsers factory\nListenAddress 0.0.0.0\n" }]), false);
  assert.equal(sshSharedOnAll(undefined), false);
});
