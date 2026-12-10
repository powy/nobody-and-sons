// I/O side of the host scripts: observe the machine, apply plan actions (docs/architecture.md: thin shell).
// Everything here runs commands or touches the filesystem; the decisions are in the *-plan.mjs modules.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  appendFileSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  chmodSync,
  fchownSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  readSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { engineDigest, engineFolders } from "./engine.mjs";
import { FACTORY, FACTORY_HOME, LIBVIRT_URI, nodeReleaseFolder, nodeReleaseUrl } from "./layout.mjs";
import { fcontextSpec } from "./plan.mjs";
import { describeAction, octal } from "./plan.mjs";
import { LOG_SERVE_CHECK_ANSWER } from "./log-serve.mjs";
import { logKeySshArgs, publicKeyLine } from "./vm-log-key-plan.mjs";
import { sshdReadsFactory } from "./vm-access-plan.mjs";
import { printable } from "./vm-content.mjs";
import { parseGroup, parsePasswd } from "./system-files.mjs";

/** sudo's usual secure_path: commands are looked up and run with this PATH, never the caller's. */
export const SECURE_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin";

/** The value read(), or fallback when it throws: for observations that may fail (a missing file, a stopped VM). */
export const quietly = (read, fallback) => {
  try {
    return read();
  } catch {
    return fallback;
  }
};

/** True when this process runs as root. */
export const isRoot = () => process.getuid() === 0;

/** A file's text; null when it does not exist; undefined when this user may not read it (e.g. a --dry-run without root). */
export const readFileText = (path) => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    if (error.code === "EACCES") return undefined;
    throw error;
  }
};

/**
 * PRM-S6 review: a file in a folder factory can write (a mailbox's packed-refs), read without following a link, without
 * waiting on a FIFO, and at most max bytes: its text; null when missing or not a regular file; undefined when it can't
 * be read (access, or over max).
 */
export const readPlainFile = (path, max) => {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) return null;
    if (stat.size > max) return undefined;
    // Sized from the file (a file that grows past max while read is still caught): no max-sized buffer per read.
    const buffer = Buffer.alloc(Math.min(stat.size, max) + 1);
    let length = 0;
    for (let read = 1; read > 0 && length < buffer.length; length += read) read = readSync(descriptor, buffer, length, buffer.length - length, null);
    return length > max ? undefined : buffer.toString("utf8", 0, length);
  } catch (error) {
    if (["ENOENT", "ENOTDIR", "ELOOP"].includes(error.code)) return null;
    return undefined;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
};

/** Users and groups by name and by id, from /etc/passwd and /etc/group. */
export const readAccounts = () => {
  const passwd = parsePasswd(readFileSync("/etc/passwd", "utf8"));
  const groups = parseGroup(readFileSync("/etc/group", "utf8"));
  return {
    passwd,
    groups,
    userName: (uid) => passwd.find((entry) => entry.uid === uid)?.name ?? String(uid),
    groupName: (gid) => groups.find((entry) => entry.gid === gid)?.name ?? String(gid),
    uid: (name) => passwd.find((entry) => entry.name === name)?.uid,
    gid: (name) => groups.find((entry) => entry.name === name)?.gid,
  };
};

const kindOf = (stats) => (stats.isSymbolicLink() ? "symlink" : stats.isDirectory() ? "dir" : stats.isFile() ? "file" : "other");

/** What is at `path`: {exists: false}, {unreadable: true} (no permission), or its kind, owner, group and mode. */
export const observePath = (path, accounts) => {
  try {
    const stats = lstatSync(path);
    return { exists: true, kind: kindOf(stats), owner: accounts.userName(stats.uid), group: accounts.groupName(stats.gid), mode: stats.mode & 0o7777 };
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return { exists: false };
    if (error.code === "EACCES") return { unreadable: true };
    throw error;
  }
};

/** A symlink's state: {exists, isSymlink, target}. */
export const observeLink = (path) => {
  try {
    const stats = lstatSync(path);
    return stats.isSymbolicLink() ? { exists: true, isSymlink: true, target: readlinkSync(path) } : { exists: true, isSymlink: false };
  } catch (error) {
    if (error.code === "ENOENT") return { exists: false };
    throw error;
  }
};

/** Absolute path of an executable found on SECURE_PATH, or null. */
export const findCommand = (name) =>
  SECURE_PATH.split(":")
    .map((dir) => join(dir, name))
    .find((path) => {
      try {
        accessSync(path, constants.X_OK);
        return true;
      } catch {
        return false;
      }
    }) ?? null;

/** Runs a command with SECURE_PATH; its output goes to the console unless `capture` is set, its errors unless `quiet` is. */
export const run = (command, args, { env = {}, capture = false, input, timeoutMs, quiet = false } = {}) =>
  execFileSync(command, args, {
    ...(timeoutMs ? { timeout: timeoutMs } : {}),
    cwd: "/",
    env: { PATH: SECURE_PATH, LANG: "C.UTF-8", ...env },
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", quiet ? "pipe" : "inherit"],
  });

/**
 * Runs a command as `factory` (root only), with its own HOME so no other user's config is read.
 * Git never prompts (HOST-R13): anything that would ask fails instead (ADR-0015: no credential to give).
 */
export const runAsFactory = (command, args, options = {}) =>
  run("runuser", ["-u", FACTORY, "--", command, ...args], {
    ...options,
    env: { HOME: FACTORY_HOME, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: "/bin/false", ...options.env },
  });

// HOST-F4: opened with O_NOFOLLOW and changed through the descriptor, so root never follows a symlink
// that `factory` could have planted in a folder it owns.
const setOwnerMode = ({ path, kind, owner, group, mode }) => {
  const accounts = readAccounts();
  const descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | (kind === "dir" ? constants.O_DIRECTORY : 0));
  try {
    fchownSync(descriptor, accounts.uid(owner), accounts.gid(group));
    fchmodSync(descriptor, mode); // after chown, which clears setuid/setgid bits
  } finally {
    closeSync(descriptor);
  }
};

/**
 * Review of LAY-S3: a folder made, then opened without following a link and checked to be the one just made (this
 * process's, empty), then owned and moded through that descriptor: never reopened by name, so the owner of the folder
 * above can't swap it between the mkdir and the chown.
 */
const createDir = (action) => {
  mkdirSync(action.path, { mode: 0o700 });
  const accounts = readAccounts();
  const descriptor = openSync(action.path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    const stat = fstatSync(descriptor);
    if (stat.uid !== process.geteuid() || readdirSync(`/proc/self/fd/${descriptor}`).length > 0) throw new Error(`${action.path} was replaced right after it was made: refused (left as it is)`);
    fchownSync(descriptor, accounts.uid(action.owner), accounts.gid(action.group));
    fchmodSync(descriptor, action.mode); // after chown, which clears setuid/setgid bits
  } finally {
    closeSync(descriptor);
  }
};

/** Review of LAY-S3: a new file created, written, owned and moded through one descriptor (never reopened by name). */
const createFile = (action) => {
  const accounts = readAccounts();
  const descriptor = openSync(action.path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(descriptor, action.content);
    fchownSync(descriptor, accounts.uid(action.owner), accounts.gid(action.group));
    fchmodSync(descriptor, action.mode);
  } finally {
    closeSync(descriptor);
  }
};

const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

const installNode = async ({ version, platform, sha256, base, target }) => {
  const folder = nodeReleaseFolder(version, platform);
  const url = nodeReleaseUrl(version, platform);
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`download failed: ${url}: HTTP ${response.status}`);
  const tarball = Buffer.from(await response.arrayBuffer());
  const actual = createHash("sha256").update(tarball).digest("hex");
  if (actual !== sha256) throw new Error(`checksum mismatch for ${url}: expected ${sha256}, got ${actual}; nothing was installed`);
  const tarballPath = join(base, `.${folder}.tar.xz`);
  const extractDir = mkdtempSync(join(base, ".extract-"));
  try {
    writeFileSync(tarballPath, tarball, { mode: 0o600 });
    // --no-same-owner: as root, tar would otherwise keep the archive's uids instead of root.
    run("tar", ["-xJf", tarballPath, "-C", extractDir, "--no-same-owner"]);
    renameSync(join(extractDir, folder), target);
  } finally {
    // Only this run's temporary files: the download and its extraction folder.
    rmSync(tarballPath, { force: true });
    rmSync(extractDir, { recursive: true, force: true });
  }
};

const pointLink = ({ link, target }) => {
  const temporary = `${link}.nbs-new`;
  rmSync(temporary, { force: true }); // a leftover of an interrupted run of this same action
  symlinkSync(target, temporary);
  renameSync(temporary, link); // atomic: the link always points to a complete release
};

// HOST-F4: also used on factory's authorized_keys (VM-R4), in a folder factory owns: never follow a symlink
// (authorize-vm checks the folder itself). The file must exist: the plans create files with createFile.
const appendLine = ({ path, line }) => {
  const text = readFileText(path) ?? "";
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW);
  try {
    appendFileSync(descriptor, `${text && !text.endsWith("\n") ? "\n" : ""}${line}\n`);
  } finally {
    closeSync(descriptor);
  }
};

// HOST-F4, HRLY-F1, WS-R7: a file factory owns (its authorized_keys) is written by factory itself: root never creates
// or chowns anything in a folder factory could swap for a link between the plan and the write. Any other file: a
// leftover (or a planted link) at the temporary path is removed (unlink never follows a link), the new file is created
// (never opened through a link), given its owner and mode through that same descriptor, then renamed into place.
const replaceFile = (action) => {
  if (action.owner === FACTORY) return writeAsFactory(action);
  const temporary = `${action.path}.nbs-new`;
  const accounts = readAccounts();
  rmSync(temporary, { force: true });
  const descriptor = openSync(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
  try {
    writeFileSync(descriptor, action.content);
    fchownSync(descriptor, accounts.uid(action.owner), accounts.gid(action.group));
    fchmodSync(descriptor, action.mode); // after chown, which clears setuid/setgid bits
  } finally {
    closeSync(descriptor);
  }
  renameSync(temporary, action.path);
  return undefined;
};

// PRM-S0: a sudoers file is checked by visudo before sudo ever reads it: a broken rule would lock sudo out.
const installSudoers = ({ path, content }) => {
  const temporary = `${path}.nbs-new`;
  replaceFile({ path: temporary, content, kind: "file", owner: "root", group: "root", mode: 0o440 });
  try {
    run("visudo", ["-cqf", temporary]);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw new Error(`visudo refused ${temporary}: ${error.message}`);
  }
  renameSync(temporary, path);
};

// HOST-R14: one virsh command on libvirt's system connection, its output shown.
const virshCommand = (...args) => run("virsh", ["--connect", LIBVIRT_URI, ...args]);

// HRLY-D4: root reads the user's checkout: only regular files, never through a link, the file's own or a folder's
// on the way (a link could pull any file root can read into a folder readable by all). The copy must match the
// planned digest, or nothing is switched.
const readRegularFile = (source, path) => {
  const full = join(source, path);
  if (realpathSync(full) !== join(realpathSync(source), path)) throw new Error(`${full} goes through a link`);
  const descriptor = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error(`${full} is not a regular file`);
    return readFileSync(descriptor, "utf8");
  } finally {
    closeSync(descriptor);
  }
};

// Copied into the staging folder, then renamed into place: an interrupted copy never leaves a half-filled engine
// folder (the next run removes the staging leftover and copies again). Modes set explicitly, whatever the umask.
const installEngine = ({ source, target, staging, files, digest, dirMode, fileMode }) => {
  rmSync(staging, { recursive: true, force: true });
  const copied = files.map((path) => ({ path, content: readRegularFile(source, path) }));
  const found = engineDigest(copied);
  if (found !== digest) throw new Error(`the checkout changed while install-host ran (digest ${found}, planned ${digest}): run it again`);
  const folders = engineFolders(files);
  mkdirSync(staging);
  for (const folder of folders) mkdirSync(join(staging, folder));
  for (const { path, content } of copied) {
    writeFileSync(join(staging, path), content, { flag: "wx" });
    chmodSync(join(staging, path), fileMode);
  }
  for (const folder of ["", ...folders]) chmodSync(join(staging, folder), dirMode);
  renameSync(staging, target);
};

// HRLY-R8, HRLY-F1: what touches factory's key folder runs as factory, so root never writes, chmods or deletes through a
// link factory could have planted in its own home. Each call is limited in time: a FIFO must not hold install-host.
const FACTORY_STEP_TIMEOUT_MS = 30 * 1000;
const asFactory = (command, args, options = {}) => runAsFactory(command, args, { timeoutMs: FACTORY_STEP_TIMEOUT_MS, ...options });

const generateKey = ({ path, comment }) => asFactory("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", path]);

const writeAsFactory = ({ path, content, mode }) =>
  asFactory("sh", ["-c", 'umask 077 && cat > "$1.nbs-new" && chmod "$2" "$1.nbs-new" && mv -f "$1.nbs-new" "$1"', "sh", path, octal(mode)], { input: content });

// The private key first: an interrupted promotion leaves a state the next run recognises and finishes (finishPromote).
const promoteKey = ({ from, to }) => asFactory("sh", ["-c", 'mv -f "$1" "$2" && mv -f "$1.pub" "$2.pub"', "sh", from, to]);

/** Most bytes read from a file of factory's key folder: a key or a known_hosts copy is far smaller. */
const FACTORY_READ_MAX_BYTES = 16 * 1024;

/**
 * A file of factory's key folder, read as factory (HRLY-F1): its text, or null when it can't be read (missing, not a
 * file, too slow). Only for a path observed as a plain file just before.
 */
export const readAsFactory = (path) => quietly(() => asFactory("head", ["-c", String(FACTORY_READ_MAX_BYTES), "--", path], { capture: true, quiet: true }), null);

/** ssh-keygen as factory on a file of its key folder: its output, or null when it fails. */
export const sshKeygenAsFactory = (args) => quietly(() => asFactory("ssh-keygen", args, { capture: true, quiet: true }), null);

// HRLY-D5: the public half is read as factory, checked to be one ed25519 key, and only that line (with the project's
// comment) is written by root into its own folder.
const publishKey = ({ source, target, project }) => {
  const text = readAsFactory(source);
  const line = text === null ? null : publicKeyLine(text, project);
  if (!line) throw new Error(`${source} is not one ed25519 public key`);
  replaceFile({ path: target, content: line, kind: "file", owner: "root", group: "root", mode: 0o644 });
};

const TEST_LOGIN_TIMEOUT_MS = 60 * 1000;

// HRLY-D6: the new key must log in, alone, with the pinned host key; the VM's wrapper answers the check (HRLY-D7).
// What the VM sends is never shown as is (VM-D16).
const testLogin = ({ name, key, knownHostsFile, address }) => {
  const hint = `${name} did not answer the check with the new key: has provision-vm authorized it (run provision-vm, then --rotate again)?`;
  const result = spawnSync("runuser", ["-u", FACTORY, "--", "ssh", ...logKeySshArgs({ key, knownHostsFile }), `agent@${address}`, "check"], {
    cwd: "/",
    env: { PATH: SECURE_PATH, LANG: "C.UTF-8", HOME: FACTORY_HOME },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: TEST_LOGIN_TIMEOUT_MS,
  });
  if (result.status === 0 && result.stdout.trim() === LOG_SERVE_CHECK_ANSWER) return;
  const said = printable(String(result.stderr ?? "").trim().split("\n").at(-1) ?? "").slice(0, 300);
  throw new Error(`${hint}${result.error ? ` (${result.error.message})` : said ? ` (ssh: ${said})` : ""}`);
};

// LNX-R2: apt-get (also for an action naming no manager: vm-access-plan's openssh-server) or dnf; any other manager is
// refused, never run as apt-get.
const installPackages = ({ manager = "apt-get", packages }) => {
  if (manager === "dnf") return run("dnf", ["install", "-y", ...packages]);
  if (manager !== "apt-get") throw new Error(`unknown package manager: ${manager}`);
  run("apt-get", ["update"], { env: { DEBIAN_FRONTEND: "noninteractive" } });
  return run("apt-get", ["install", "-y", ...packages], { env: { DEBIAN_FRONTEND: "noninteractive" } });
};

// LNX-S4b: a network already active is fine (started meanwhile by its daemon's autostart). virsh runs in the C locale,
// so its message can be read; any other failure is shown.
const startNetwork = (name) => {
  const result = spawnSync("virsh", ["--connect", LIBVIRT_URI, "net-start", name], { cwd: "/", encoding: "utf8", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" }, stdio: ["ignore", "pipe", "pipe"], timeout: 120 * 1000 });
  if (result.status === 0 || /already active/i.test(result.stderr ?? "")) return undefined;
  throw new Error(`virsh net-start ${name} failed: ${(result.stderr || result.error?.message || "no answer").trim()}`);
};

/**
 * LAY-R3 (review of LAY-S2): the folder an action's path is in, opened from walkFrom one folder at a time, never
 * following a link (each through the descriptor of the one above: /proc/self/fd/<fd>/<name>, O_NOFOLLOW): a folder on
 * the way that factory swapped for a link is refused. Returns the descriptor and the path to act on through it.
 */
const WHY_NOT = { ENOENT: "missing", ELOOP: "a link or not a folder", ENOTDIR: "a link or not a folder" };
const why = (error) => WHY_NOT[error.code] ?? error.code ?? error.message;

export const walkTo = (walkFrom, path) => {
  // LAY-S5b: a walk may start at / (the old pool's folder is anywhere): its prefix is then "/" alone.
  const prefix = walkFrom === "/" ? "/" : `${walkFrom}/`;
  if (!path.startsWith(prefix)) throw new Error(`${path} is not under ${walkFrom}: refused (a plan error)`);
  const parts = path.slice(prefix.length).split("/");
  // Review of LAY-S3: only plain names, so the walk is exactly the folders the path names.
  if (parts.some((part) => part === "" || part === "." || part === "..")) throw new Error(`${path}: an empty, . or .. segment below ${walkFrom}: refused (a plan error)`);
  const name = parts.pop();
  const flags = constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW;
  let descriptor;
  try {
    descriptor = openSync(walkFrom, flags);
    for (const part of parts) {
      const next = openSync(`/proc/self/fd/${descriptor}/${part}`, flags);
      closeSync(descriptor);
      descriptor = next;
    }
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor);
    throw new Error(`${path}: a folder from ${walkFrom} down to it is ${why(error)} (never followed)`);
  }
  return { descriptor, path: `/proc/self/fd/${descriptor}/${name}` };
};

const WALKED = new Set(["createDir", "createFile", "replaceFile", "fixOwnerMode"]);

/** Applies one plan action. */
export const applyAction = async (action) => {
  if (action.walkFrom !== undefined && WALKED.has(action.type)) {
    // Review of LAY-S3: a write as factory runs in another process, which can't use this process's descriptors.
    if (action.owner === FACTORY && (action.type === "createFile" || action.type === "replaceFile")) throw new Error(`${action.path}: walkFrom with a file written as factory (another process): refused (a plan error)`);
    const walked = walkTo(action.walkFrom, action.path);
    try {
      return await applyAction({ ...action, path: walked.path, walkFrom: undefined });
    } catch (error) {
      // The real path, never the descriptor's.
      throw new Error(`${action.path}: ${String(error.message).split(walked.path).join(action.path)}`);
    } finally {
      closeSync(walked.descriptor);
    }
  }
  switch (action.type) {
    case "installPackages":
      return installPackages(action);
    case "enableUnits":
      return run("systemctl", ["enable", "--now", ...action.units]);
    case "tryRestartUnits":
      return run("systemctl", ["try-restart", ...action.units]);
    case "startNetwork":
      return startNetwork(action.name);
    case "installNode":
      return installNode(action);
    case "pointLink":
      return pointLink(action);
    case "createAccount":
      return run("useradd", ["--system", "--user-group", "--home-dir", action.home, "--no-create-home", "--shell", action.shell, action.name]);
    case "setShell":
      return run("usermod", ["--shell", action.shell, action.name]);
    case "appendLine":
      return appendLine(action);
    case "labelFolder":
      return labelFolder(action);
    case "definePool":
      return virshCommand("pool-define-as", action.name, "dir", "--target", action.target);
    case "startPool":
      return virshCommand("pool-start", action.name);
    case "autostartPool":
      return virshCommand("pool-autostart", action.name);
    case "createDir":
      return createDir(action);
    case "createFile":
      return createFile(action);
    case "replaceFile":
      return replaceFile(action);
    case "installSudoers":
      return installSudoers(action);
    case "fixOwnerMode":
      return setOwnerMode(action);
    case "addToGroup":
      return run("usermod", ["--append", "--groups", action.group, action.user]);
    // PRN-S7 review: the one optional action: a failure (logind masked, no such user) is said, and the rest goes on.
    case "enableLinger":
      try {
        return run("loginctl", ["enable-linger", "--", action.user], { timeoutMs: 30_000 });
      } catch (error) {
        console.error(`  warning: linger not enabled (${error.message.split("\n")[0]}): the prune timer runs only while ${action.user} is logged in`);
        return undefined;
      }
    case "generateKey":
      return generateKey(action);
    case "writeAsFactory":
      return writeAsFactory(action);
    case "publishKey":
      return publishKey(action);
    case "testLogin":
      return testLogin(action);
    case "promoteKey":
      return promoteKey(action);
    case "finishPromote":
      return asFactory("mv", ["-f", "--", action.from, action.to]);
    case "makeDirAsFactory":
      return asFactory("mkdir", ["-m", octal(action.mode), "--", action.path]);
    case "chmodAsFactory":
      return asFactory("chmod", [octal(action.mode), "--", action.path]);
    case "removeFile":
      return rmSync(action.path, { force: true });
    case "removeTreeAsFactory":
      return asFactory("rm", ["-rf", "--one-file-system", "--", action.path]);
    case "daemonReload":
      return run("systemctl", ["daemon-reload"]);
    case "installEngine":
      return installEngine(action);
    case "enableTimer":
      return run("systemctl", ["enable", "--now", action.unit]);
    // sshd -t needs its privilege separation folder, which ssh.service creates only at the first connection.
    case "checkSshdConfig": {
      mkdirSync("/run/sshd", { recursive: true, mode: 0o755 });
      // Fedora's own way when it has one (sshd-keygen.target: keys labelled and grouped as sshd expects), else ssh-keygen -A.
      if (action.makeHostKeys) existsSync("/usr/lib/systemd/system/sshd-keygen.target") ? run("systemctl", ["start", "sshd-keygen.target"]) : run("ssh-keygen", ["-A"]);
      run("sshd", ["-t"]);
      if (!action.expect) return undefined;
      const missing = sshdReadsFactory(run("sshd", ["-T"], { capture: true, quiet: true }), action.expect);
      if (missing.length) throw new Error(`sshd -T isn't safe to apply: ${missing.join("; ")}. Does sshd_config include sshd_config.d/*.conf, and does any other file set ListenAddress? Nothing was restarted`);
      return undefined;
    }
    case "restartService":
      run("systemctl", ["enable", action.unit]);
      return run("systemctl", ["restart", action.unit]);
    case "restartSocket":
      run("systemctl", ["stop", action.service]);
      return run("systemctl", ["restart", action.unit]);
    case "initBareRepo":
      return runAsFactory("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", action.path]);
    case "setGitConfig":
      return runAsFactory("git", ["config", "--file", `${action.repo}/config`, "--replace-all", action.key, action.value]);
    case "unsetGitConfig":
      return runAsFactory("git", ["config", "--file", `${action.repo}/config`, "--unset-all", action.key]);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

/**
 * WS-R8 (ADR-0013): SELinux's file-context rule for a folder and all below it, then applied. A rule already defined
 * for the same spec (an earlier run whose restorecon failed) is changed; any other failure stops with its own message.
 */
const labelFolder = ({ path, seType }) => {
  const spec = fcontextSpec(path);
  const added = spawnSync("semanage", ["fcontext", "-a", "-t", seType, spec], { encoding: "utf8", cwd: "/", env: { PATH: SECURE_PATH, LANG: "C.UTF-8" } });
  if (added.status !== 0) {
    const why = `${added.stderr ?? ""}${added.error?.message ?? ""}`.trim();
    if (!/already defined/i.test(why)) throw new Error(`semanage fcontext -a failed: ${why || `exit ${added.status}`}`);
    run("semanage", ["fcontext", "-m", "-t", seType, spec]);
  }
  return run("restorecon", ["-R", path]);
};

/**
 * Applies the actions in order, printing each. Stops at the first failure: what was applied stays,
 * and the next run plans only what is left (HOST-R6).
 * @param {(action: object) => Promise<void>} apply applies one action (default: the host actions)
 * @param {string} failureHint what to tell the user after a failure
 * @returns {Promise<boolean>} true when every action succeeded
 */
const RERUN_HINT = "Steps before this one are done. Fix the cause and run the script again: it plans only what is left.";

export const applyPlan = async (actions, apply = applyAction, failureHint = RERUN_HINT) => {
  for (const [index, action] of actions.entries()) {
    console.log(`[${index + 1}/${actions.length}] ${describeAction(action)}`);
    try {
      await apply(action);
    } catch (error) {
      console.error(`\nFailed: ${error.message}\n${typeof failureHint === "function" ? failureHint(action) : failureHint}`);
      return false;
    }
  }
  return true;
};

