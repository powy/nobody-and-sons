// The host's facts (LNX-R1, docs/specs/LNX-any-linux-host.md): what kind of Linux host this is, read and shown in
// install-host's plan before anything acts on it (LNX-D1). Pure: install-host.mjs observes, these decide.

/** LNX-R1: the family, from /etc/os-release's ID and ID_LIKE (parseOsRelease): debian, fedora, or other. */
export const distributionFamily = ({ id, idLike }) => {
  const names = [id, ...idLike];
  if (names.some((name) => name === "debian" || name === "ubuntu")) return "debian";
  if (names.includes("fedora")) return "fedora";
  return "other";
};

/** LNX-R1: rpm-ostree on an ostree-booted system (it ships dnf too), else apt-get, else dnf; null when none. */
export const packageManager = ({ ostreeBooted, commands }) => {
  if (ostreeBooted && commands["rpm-ostree"]) return "rpm-ostree";
  if (commands["apt-get"]) return "apt-get";
  if (commands.dnf) return "dnf";
  return null;
};

const inUse = (state) => state.enabled || state.active;

/**
 * LNX-R1: libvirt's daemon layout. A host may have both binaries: the enabled or active units decide, then what is
 * installed. "separate" for the per-driver daemons (virtqemud, virtnetworkd…), null when libvirt isn't installed.
 * @param {{unit: (name: string) => {enabled: boolean, active: boolean}, commands: object}} facts
 */
export const libvirtLayout = ({ unit, commands }) => {
  if (inUse(unit("virtqemud.socket")) || inUse(unit("virtqemud.service"))) return "separate";
  if (inUse(unit("libvirtd.service")) || inUse(unit("libvirtd.socket"))) return "libvirtd";
  if (commands.virtqemud) return "separate";
  if (commands.libvirtd) return "libvirtd";
  return null;
};

const SSH_UNITS = ["ssh.socket", "ssh.service", "sshd.service"];

/** LNX-R1: the SSH service: ssh.socket (in socket mode ssh.service shows active too), else the service in use. */
export const sshService = (unit) => SSH_UNITS.find((name) => inUse(unit(name))) ?? "none";

/** The factory's own drop-in (VM-R6). */
const FACTORY_DROPIN = "10-nbs.conf";

const setsKeyword = (text, keyword) => text.split("\n").some((line) => new RegExp(`^\\s*${keyword}\\s+\\S`, "i").test(line));

/**
 * LNX-R4: an SSH server in use for something else: enabled or active, without the factory's 10-nbs.conf, and without
 * a drop-in setting both its own AllowUsers and its own ListenAddress (sharing set up on purpose, as DEV-R4 does).
 * @param {{unit: (name: string) => {enabled: boolean, active: boolean}, dropIns: {name: string, text: string}[]}} facts
 */
export const sshInUse = ({ unit, dropIns }) =>
  SSH_UNITS.some((name) => inUse(unit(name))) &&
  !dropIns.some(({ name }) => name === FACTORY_DROPIN) &&
  !dropIns.some(({ text }) => setsKeyword(text, "AllowUsers") && setsKeyword(text, "ListenAddress"));

/** LNX-R1: SELinux's mode from /sys/fs/selinux/enforce's content (null: absent). */
export const selinuxMode = (enforceText) => (enforceText === null ? "disabled" : enforceText.trim() === "1" ? "enforcing" : "permissive");

/** LNX-R1: the host's profile from what install-host observed. */
export const hostProfile = ({ osRelease, ostreeBooted, commands, unit, dropIns, selinuxEnforce }) => ({
  family: distributionFamily(osRelease),
  packageManager: packageManager({ ostreeBooted, commands }),
  libvirt: libvirtLayout({ unit, commands }),
  sshService: sshService(unit),
  sshInUse: sshInUse({ unit, dropIns }),
  selinux: selinuxMode(selinuxEnforce),
});

const LIBVIRT_WORDS = { libvirtd: "libvirt as libvirtd", separate: "libvirt as separate daemons" };

/** LNX-R1: the profile's line under install-host's plan header. */
export const hostProfileLine = (profile) =>
  [
    `This host: ${profile.family} family`,
    profile.packageManager ? `packages with ${profile.packageManager}` : "no known package manager",
    LIBVIRT_WORDS[profile.libvirt] ?? "libvirt not installed",
    profile.sshService === "none" ? "no SSH server" : `SSH by ${profile.sshService}${profile.sshInUse ? " (in use)" : ""}`,
    `SELinux ${profile.selinux}`,
  ].join(", ");
