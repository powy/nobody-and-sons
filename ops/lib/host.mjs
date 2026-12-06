// I/O side of the host scripts: observe the machine, apply plan actions (docs/architecture.md: thin shell).
// Everything here runs commands or touches the filesystem; the decisions are in the *-plan.mjs modules.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  accessSync,
  appendFileSync,
  closeSync,
  constants,
  fchmodSync,
  chmodSync,
  fchownSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { engineDigest, engineFolders } from "./engine.mjs";
import { FACTORY, FACTORY_HOME, nodeReleaseFolder, nodeReleaseUrl } from "./layout.mjs";
import { describeAction } from "./plan.mjs";
import { LOG_SERVE_CHECK_ANSWER } from "./log-serve.mjs";
import { publicKeyLine } from "./vm-log-key-plan.mjs";
import { vmSshOptions } from "./vm-content.mjs";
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

/** Runs a command with SECURE_PATH; its output goes to the console unless `capture` is set. */
export const run = (command, args, { env = {}, capture = false, input } = {}) =>
  execFileSync(command, args, {
    cwd: "/",
    env: { PATH: SECURE_PATH, LANG: "C.UTF-8", ...env },
    encoding: "utf8",
    input,
    stdio: [input === undefined ? "ignore" : "pipe", capture ? "pipe" : "inherit", "inherit"],
  });

/**
 * Runs a command as `factory` (root only), with its own HOME so no other user's config is read.
 * Git never prompts (HOST-R13): a missing or wrong token fails instead of asking on the terminal.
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

const replaceFile = (action) => {
  const temporary = `${action.path}.nbs-new`;
  writeFileSync(temporary, action.content, { mode: action.mode });
  setOwnerMode({ ...action, path: temporary });
  renameSync(temporary, action.path);
};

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

// HRLY-R8: what touches factory's key folder runs as factory, so root never writes through a link factory planted.
const generateKey = ({ path, comment, owner }) => run("runuser", ["-u", owner, "--", "ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", comment, "-f", path]);

const writeAsFactory = ({ path, content, mode }) =>
  runAsFactory("sh", ["-c", 'umask 077 && cat > "$1.nbs-new" && chmod "$2" "$1.nbs-new" && mv -f "$1.nbs-new" "$1"', "sh", path, octalMode(mode)], { input: content });

const octalMode = (mode) => mode.toString(8);

// HRLY-D5: root reads the public half from factory's folder without following a link, checks it is one ed25519 key,
// and writes only that line (with the project's comment) into its own folder.
const publishKey = ({ source, target, project }) => {
  const descriptor = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
  let text;
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error(`${source} is not a regular file`);
    text = readFileSync(descriptor, "utf8");
  } finally {
    closeSync(descriptor);
  }
  const line = publicKeyLine(text, project);
  if (!line) throw new Error(`${source} is not one ed25519 public key`);
  replaceFile({ path: target, content: line, kind: "file", owner: "root", group: "root", mode: 0o644 });
};

// HRLY-D6: the new key must log in, alone, with the pinned host key; the VM's wrapper answers the check (HRLY-D7).
const testLogin = ({ name, key, knownHostsFile, address }) => {
  const output = runAsFactory("ssh", ["-F", "/dev/null", "-i", key, "-o", "IdentitiesOnly=yes", "-o", "IdentityAgent=none", ...vmSshOptions(knownHostsFile), `agent@${address}`, "check"], { capture: true });
  if (output.trim() !== LOG_SERVE_CHECK_ANSWER) throw new Error(`${name} did not answer the check with the new key: has provision-vm authorized it?`);
};

const promoteKey = ({ from, to, owner }) =>
  run("runuser", ["-u", owner, "--", "sh", "-c", 'mv -f "$1.pub" "$2.pub" && mv -f "$1" "$2"', "sh", from, to]);

// Only a plain folder: the plan stops on a link; rmSync never follows the links inside.
const removeTree = ({ path }) => {
  if (!lstatSync(path).isDirectory()) throw new Error(`${path} is not a folder`);
  rmSync(path, { recursive: true });
};

/** Applies one plan action. */
export const applyAction = async (action) => {
  switch (action.type) {
    case "installPackages":
      run("apt-get", ["update"], { env: { DEBIAN_FRONTEND: "noninteractive" } });
      return run("apt-get", ["install", "-y", ...action.packages], { env: { DEBIAN_FRONTEND: "noninteractive" } });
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
    case "createDir":
      mkdirSync(action.path, { mode: action.mode });
      return setOwnerMode(action);
    case "createFile":
      writeFileSync(action.path, action.content, { flag: "wx", mode: action.mode });
      return setOwnerMode(action);
    case "replaceFile":
      return replaceFile(action);
    case "fixOwnerMode":
      return setOwnerMode(action);
    case "addToGroup":
      return run("usermod", ["--append", "--groups", action.group, action.user]);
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
    case "removeFile":
      return rmSync(action.path, { force: true });
    case "removeTree":
      return removeTree(action);
    case "daemonReload":
      return run("systemctl", ["daemon-reload"]);
    case "installEngine":
      return installEngine(action);
    case "enableTimer":
      return run("systemctl", ["enable", "--now", action.unit]);
    // sshd -t needs its privilege separation folder, which ssh.service creates only at the first connection.
    case "checkSshdConfig":
      mkdirSync("/run/sshd", { recursive: true, mode: 0o755 });
      return run("sshd", ["-t"]);
    case "restartSocket":
      run("systemctl", ["stop", action.service]);
      return run("systemctl", ["restart", action.unit]);
    case "initBareRepo":
      return runAsFactory("git", ["init", "--quiet", "--bare", "--shared=0640", "--initial-branch=main", action.path]);
    case "setGitConfig":
      return runAsFactory("git", ["config", "--file", `${action.repo}/config`, "--replace-all", action.key, action.value]);
    case "fetchMain":
      return runAsFactory("git", ["--git-dir", action.repo, "fetch", "--quiet", "origin"]);
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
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
      console.error(`\nFailed: ${error.message}\n${failureHint}`);
      return false;
    }
  }
  return true;
};

