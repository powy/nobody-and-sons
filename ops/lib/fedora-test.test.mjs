// LNX-R7 (docs/specs/LNX-any-linux-host.md): the Fedora test environment's pure parts: the pinned image, the VM's
// seed, the checks before a run, the images left by an older pin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FEDORA_IMAGE, FEDORA_POOL, RUN_FREE_BYTES, RUN_MEMORY_BYTES, fedoraSeed, runRefusals, staleFedoraImages } from "./fedora-test.mjs";

test("LNX-R7, LNX-Q5: the Fedora Cloud image is pinned with its SHA-256; the test pool is nbs-test", () => {
  assert.match(FEDORA_IMAGE.release, /^\d+$/);
  assert.match(FEDORA_IMAGE.file, /^Fedora-Cloud-Base-Generic-\d+-[\d.]+\.x86_64\.qcow2$/);
  assert.ok(FEDORA_IMAGE.url.startsWith("https://"), FEDORA_IMAGE.url);
  assert.ok(FEDORA_IMAGE.url.endsWith(`/${FEDORA_IMAGE.release}/Cloud/x86_64/images/${FEDORA_IMAGE.file}`), FEDORA_IMAGE.url);
  assert.match(FEDORA_IMAGE.sha256, /^[0-9a-f]{64}$/);
  assert.equal(FEDORA_POOL, "nbs-test");
});

test("LNX-R7: the seed: the test user with its key and sudo, git, and a DEV-R4-style sharing drop-in sshd reloads", () => {
  const { userData, metaData } = fedoraSeed({ user: "nbstest", publicKey: "ssh-ed25519 AAAAC3Nza test@nbs", name: "nbs-fedora-test" });
  assert.ok(userData.startsWith("#cloud-config\n"), userData);
  assert.match(userData, /^ {2}- name: nbstest$/m);
  assert.match(userData, /^ {4}sudo: ALL=\(ALL\) NOPASSWD:ALL$/m);
  assert.match(userData, /^ {6}- ssh-ed25519 AAAAC3Nza test@nbs$/m);
  assert.match(userData, /^packages:\n {2}- git$/m);
  // LNX-R4: both settings in one drop-in: the test keeps its access and the server reads as shared on purpose.
  assert.match(userData, /path: \/etc\/ssh\/sshd_config\.d\/05-nbs-test\.conf/);
  assert.match(userData, /AllowUsers nbstest\n/);
  assert.match(userData, /ListenAddress 0\.0\.0\.0\n/);
  assert.match(userData, /systemctl reload-or-restart sshd/);
  assert.match(metaData, /^instance-id: nbs-fedora-test-/m);
  assert.match(metaData, /^local-hostname: nbs-fedora-test$/m);
});

const GiB = 1024 ** 3;

test("LNX-R7: a run starts only alone, with 10 GB + 4 GB free on / and on the test pool's filesystem", () => {
  assert.equal(RUN_FREE_BYTES, 14 * GiB);
  const roomy = [{ path: "/", bytes: 20 * GiB }, { path: "/var/lib/libvirt/images/nbs-nbs-test", bytes: 20 * GiB }];
  assert.deepEqual(runRefusals({ runningDomains: [], free: roomy }), []);
  assert.deepEqual(runRefusals({ runningDomains: ["nbs-sample"], free: roomy }), [
    "another nested VM runs (nbs-sample): the Fedora test runs alone (LNX-R7)",
  ]);
  assert.deepEqual(runRefusals({ runningDomains: [], free: [{ path: "/", bytes: 13 * GiB }, roomy[1]] }), [
    "/ has 13.0 GiB free, the Fedora test needs 14.0 GiB (10 to keep, 4 for the run)",
  ]);
  assert.equal(runRefusals({ runningDomains: ["a", "b"], free: roomy.map((entry) => ({ ...entry, bytes: GiB })) }).length, 3);
});

test("LNX-R7: only the pinned image is kept: older Fedora images in the pool are stale, nothing else is", () => {
  const names = [FEDORA_IMAGE.file, "Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2", "Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2.part", "nbs-fedora-test.qcow2", "nbs-base-20261201.qcow2"];
  assert.deepEqual(staleFedoraImages(names), ["Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2", "Fedora-Cloud-Base-Generic-44-1.7.x86_64.qcow2.part"]);
});

// Added after the review (new tests; the approved ones are unchanged).
test("LNX-S2 review: a run needs 2.5 GiB of memory available, when it is given", () => {
  const roomy = [{ path: "/", bytes: 20 * GiB }];
  assert.equal(RUN_MEMORY_BYTES, 2.5 * GiB);
  assert.deepEqual(runRefusals({ runningDomains: [], free: roomy, memoryBytes: 3 * GiB }), []);
  assert.deepEqual(runRefusals({ runningDomains: [], free: roomy, memoryBytes: 2 * GiB }), ["2.0 GiB of memory available, the Fedora test needs 2.5 GiB"]);
});

test("LNX-S2 review: an older pin under Fedora's earlier naming is stale too", () => {
  assert.deepEqual(staleFedoraImages(["Fedora-Cloud-Base-Generic.x86_64-40-1.14.qcow2", FEDORA_IMAGE.file]), ["Fedora-Cloud-Base-Generic.x86_64-40-1.14.qcow2"]);
});
