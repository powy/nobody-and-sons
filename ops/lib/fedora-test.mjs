// The Fedora test environment's pure parts (LNX-R7, docs/specs/LNX-any-linux-host.md): test-only code, used by
// ops/lib/fedora-host.testhost.mjs. Hosts never read it: the pin lives here, not in config/ (LNX-Q5).

/**
 * LNX-Q5: the current Fedora release at slice time, pinned with its checksum: from the release's CHECKSUM file, its
 * signature checked against fedoraproject.org/fedora.gpg ("Fedora (45)", key F577861E).
 */
export const FEDORA_IMAGE = {
  release: "45",
  file: "Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2",
  url: "https://dl.fedoraproject.org/pub/fedora/linux/releases/45/Cloud/x86_64/images/Fedora-Cloud-Base-Generic-45-1.4.x86_64.qcow2",
  sha256: "50bdc5e70f6a24f540932d15411c1c6ae9fcfa40fb990d876d83c5cc823b2ad0",
};

/** LNX-R7: the test pool, defined like any factory pool (HOST-D8). */
export const FEDORA_POOL = "nbs-test";

const GiB = 1024 ** 3;

/** LNX-R7: free space a run needs on / and on the test pool's filesystem: the 10 GB kept, plus 4 for the run. */
export const RUN_FREE_BYTES = 14 * GiB;

/** LNX-R7: memory a run needs available: the VM's 2 GiB, plus room for QEMU and the dev VM. */
export const RUN_MEMORY_BYTES = 2.5 * GiB;

/**
 * LNX-R7: the VM's NoCloud seed: the test user (its key, sudo), git for the bundle, and a DEV-R4-style drop-in that
 * sets both AllowUsers and ListenAddress, so the test keeps its access and LNX-R4 reads the server as shared on purpose.
 * @param {{user: string, publicKey: string, name: string}} vm
 * @returns {{userData: string, metaData: string}}
 */
export const fedoraSeed = ({ user, publicKey, name }) => ({
  userData: [
    "#cloud-config",
    "users:",
    `  - name: ${user}`,
    "    sudo: ALL=(ALL) NOPASSWD:ALL",
    "    shell: /bin/bash",
    "    ssh_authorized_keys:",
    `      - ${publicKey}`,
    "packages:",
    "  - git",
    "write_files:",
    "  - path: /etc/ssh/sshd_config.d/05-nbs-test.conf",
    "    permissions: '0600'",
    "    content: |",
    "      # The Fedora test's own access (LNX-R7), shared on purpose like DEV-R4's.",
    `      AllowUsers ${user}`,
    "      ListenAddress 0.0.0.0",
    "runcmd:",
    "  - systemctl reload-or-restart sshd",
    "",
  ].join("\n"),
  // A new instance id per seed: cloud-init runs again on a VM rebuilt from the same image.
  metaData: `instance-id: ${name}-${Date.now()}\nlocal-hostname: ${name}\n`,
});

const gib = (bytes) => (bytes / GiB).toFixed(1);

/**
 * LNX-R7: why a run must not start: another nested VM running, too little free space on a filesystem, or too little
 * memory available (when given).
 * @param {{runningDomains: string[], free: {path: string, bytes: number}[], memoryBytes?: number}} facts
 * @returns {string[]}
 */
export const runRefusals = ({ runningDomains, free, memoryBytes }) => [
  ...(runningDomains.length ? [`another nested VM runs (${runningDomains.join(", ")}): the Fedora test runs alone (LNX-R7)`] : []),
  ...free
    .filter(({ bytes }) => bytes < RUN_FREE_BYTES)
    .map(({ path, bytes }) => `${path} has ${gib(bytes)} GiB free, the Fedora test needs ${gib(RUN_FREE_BYTES)} GiB (10 to keep, 4 for the run)`),
  ...(memoryBytes !== undefined && memoryBytes < RUN_MEMORY_BYTES
    ? [`${gib(memoryBytes)} GiB of memory available, the Fedora test needs ${gib(RUN_MEMORY_BYTES)} GiB`]
    : []),
];

// Any Fedora Cloud image: the names changed before (release 40: Fedora-Cloud-Base-Generic.x86_64-40-…).
const FEDORA_IMAGE_NAME = /^Fedora-Cloud-.+\.qcow2(\.part)?$/;

/** LNX-R7: the pool's files left by an older pin (and their partial downloads); the pinned image is kept. */
export const staleFedoraImages = (names) => names.filter((name) => FEDORA_IMAGE_NAME.test(name) && name !== FEDORA_IMAGE.file);
