// The host's facts (LNX-R1, docs/specs/LNX-any-linux-host.md): what kind of Linux host this is, read and shown in
// install-host's plan before anything acts on it (LNX-D1). Pure: install-host.mjs observes, these decide.
import { SSHD_CONFIG_PATH } from "./vm-access-plan.mjs";

/** LNX-R1: the family, from /etc/os-release's ID and ID_LIKE (parseOsRelease): debian, fedora, or other. */
export const distributionFamily = ({ id, idLike }) => {
  const names = [id, ...idLike];
  if (names.some((name) => name === "debian" || name === "ubuntu")) return "debian";
  if (names.includes("fedora")) return "fedora";
  return "other";
};

/**
 * LNX-R1: rpm-ostree on an ostree-booted system (it ships dnf too), else apt-get, else dnf; null when none. An
 * ostree-booted system never gets dnf, even without the rpm-ostree command (LNX-D2: never layered by the factory).
 */
export const packageManager = ({ ostreeBooted, commands }) => {
  if (ostreeBooted) return commands["rpm-ostree"] ? "rpm-ostree" : null;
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

// Sockets first: in socket mode the service shows active too. Fedora's sshd.socket counts (review of S1).
// systemd-ssh-generator's vsock socket (systemd 256+, inside a VM: root over vsock) counts as in use too (LNX-S5 review);
// its sshd-unix-local.socket doesn't: it is local and root-only, made wherever sshd is installed, never remote access.
const SSH_UNITS = ["ssh.socket", "sshd.socket", "ssh.service", "sshd.service", "sshd-vsock.socket"];

/** LNX-R1: the SSH service: a socket, else the service in use. */
export const sshService = (unit) => SSH_UNITS.find((name) => inUse(unit(name))) ?? "none";

/** The factory's own drop-in (VM-R6), by its name. */
const FACTORY_DROPIN = SSHD_CONFIG_PATH.slice(SSHD_CONFIG_PATH.lastIndexOf("/") + 1);

// A keyword set for every connection: `Keyword value` or `Keyword=value`, before the first Match block (a setting
// inside one covers only the connections it matches, never sharing set up on purpose).
const setsKeyword = (text, keyword) => {
  const lines = text.split("\n");
  const firstMatch = lines.findIndex((line) => /^\s*match(\s|=)/i.test(line));
  return (firstMatch === -1 ? lines : lines.slice(0, firstMatch)).some((line) => new RegExp(`^\\s*${keyword}(\\s*=\\s*|\\s+)\\S`, "i").test(line));
};

/**
 * LNX-R4: an SSH server in use for something else: enabled or active, without the factory's 10-nbs.conf, and without
 * a drop-in setting both its own AllowUsers and its own ListenAddress (sharing set up on purpose, as DEV-R4 does).
 * "unknown" when that can't be told: the drop-ins' folder, or one of them, unreadable (run without sudo).
 * @param {{unit: (name: string) => {enabled: boolean, active: boolean},
 *   dropIns: {name: string, text: string|undefined}[]|undefined}} facts dropIns undefined: the folder unreadable;
 *   a text undefined: that file unreadable
 * @returns {true|false|"unknown"}
 */
/** LNX-S5: a drop-in other than the factory's sets its own AllowUsers and ListenAddress (sharing on purpose); "unknown" unread. */
export const sshShared = (dropIns) => {
  if (dropIns === undefined) return "unknown";
  return dropIns.some(({ name, text }) => name !== FACTORY_DROPIN && text !== undefined && setsKeyword(text, "AllowUsers") && setsKeyword(text, "ListenAddress"));
};

// A keyword's values for every connection (before the first Match block), in either form.
const keywordValues = (text, keyword) => {
  const lines = text.split("\n");
  const firstMatch = lines.findIndex((line) => /^\s*match(\s|=)/i.test(line));
  return (firstMatch === -1 ? lines : lines.slice(0, firstMatch))
    .map((line) => new RegExp(`^\\s*${keyword}(?:\\s*=\\s*|\\s+)(\\S+)`, "i").exec(line)?.[1])
    .filter((value) => value !== undefined);
};

/**
 * LNX-S5 Fedora run: sharing on purpose that listens on every IPv4 address (0.0.0.0, port 22 or unset). That covers
 * libvirt's bridge; an address of the bridge's own beside it would make sshd bind the bridge first and lose 0.0.0.0.
 */
export const sshSharedOnAll = (dropIns) =>
  dropIns !== undefined &&
  dropIns.some(
    ({ name, text }) =>
      name !== FACTORY_DROPIN &&
      text !== undefined &&
      setsKeyword(text, "AllowUsers") &&
      keywordValues(text, "ListenAddress").some((value) => /^0\.0\.0\.0(:22)?$/.test(value)),
  );

export const sshInUse = ({ unit, dropIns }) => {
  if (!SSH_UNITS.some((name) => inUse(unit(name)))) return false;
  if (dropIns === undefined) return "unknown";
  if (dropIns.some(({ name }) => name === FACTORY_DROPIN)) return false;
  if (dropIns.some(({ text }) => text !== undefined && setsKeyword(text, "AllowUsers") && setsKeyword(text, "ListenAddress"))) return false;
  return dropIns.some(({ text }) => text === undefined) ? "unknown" : true;
};

/** LNX-R1: SELinux's mode from /sys/fs/selinux/enforce's content (null: absent; undefined: unreadable, "unknown"). */
export const selinuxMode = (enforceText) => {
  if (enforceText === null) return "disabled";
  if (enforceText === undefined) return "unknown";
  return enforceText.trim() === "1" ? "enforcing" : "permissive";
};

/** LNX-R1: the host's profile from what install-host observed. */
export const hostProfile = ({ osRelease, ostreeBooted, commands, unit, dropIns, selinuxEnforce }) => ({
  family: distributionFamily(osRelease),
  packageManager: packageManager({ ostreeBooted, commands }),
  libvirt: libvirtLayout({ unit, commands }),
  sshService: sshService(unit),
  sshInUse: sshInUse({ unit, dropIns }),
  selinux: selinuxMode(selinuxEnforce),
});

const IN_USE_WORDS = { true: " (in use)", false: "", unknown: " (in use: unknown, run with sudo)" };

const LIBVIRT_WORDS = { libvirtd: "libvirt as libvirtd", separate: "libvirt as separate daemons" };

/** LNX-R1: the profile's line under install-host's plan header. */
export const hostProfileLine = (profile) =>
  [
    `This host: ${profile.family} family`,
    profile.packageManager ? `packages with ${profile.packageManager}` : "no known package manager",
    LIBVIRT_WORDS[profile.libvirt] ?? "libvirt not installed",
    profile.sshService === "none" ? "no SSH server" : `SSH by ${profile.sshService}${IN_USE_WORDS[String(profile.sshInUse)]}`,
    `SELinux ${profile.selinux}`,
  ].join(", ");
