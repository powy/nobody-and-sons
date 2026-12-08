// create-vm's SSH entry for the user (VM-R16): what is in ~/.ssh, and the actions of ssh-entry-plan.mjs applied.
// Files are written whole (a temporary file, flushed, renamed) and never through a link: the plan stops on links,
// and each write here checks again just before it.
import { closeSync, copyFileSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, unlinkSync, writeSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { entryFileName } from "./ssh-entry-plan.mjs";

const kindOf = (stat) => (stat === undefined ? "missing" : stat.isSymbolicLink() ? "link" : stat.isFile() ? "file" : stat.isDirectory() ? "dir" : "other");
const statOf = (path) => lstatSync(path, { throwIfNoEntry: false });

// A regular file's text, only when it is plain UTF-8 (read and written back byte for byte) and has no other hard link
// (a rename would detach it): otherwise its kind says why it is left alone.
const observeFile = (path) => {
  const stat = statOf(path);
  const kind = kindOf(stat);
  if (kind !== "file") return { kind };
  if (stat.nlink > 1) return { kind: "hardlinked" };
  const bytes = readFileSync(path);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) return { kind: "not-utf8" };
  return { kind, text, mode: stat.mode & 0o777 };
};

// Whether a config.bak-* already holds exactly these bytes.
const backedUp = (sshDir, text) =>
  readdirSync(sshDir)
    .filter((name) => name.startsWith("config.bak-"))
    .some((name) => kindOf(statOf(join(sshDir, name))) === "file" && readFileSync(join(sshDir, name), "utf8") === text);

/**
 * What the SSH entry step needs from the user's SSH folder (sshDir: ~/.ssh, or NBS_SSH_DIR in tests). A read that
 * fails (a file root made unreadable) gives {error}: the step then writes nothing and says so, never a stack trace.
 */
export const observeSsh = (sshDir, project) => {
  try {
    const sshDirKind = kindOf(statOf(sshDir));
    const configDir = statOf(join(sshDir, "config.d"));
    const configDirKind = kindOf(configDir);
    const config = sshDirKind === "dir" ? observeFile(join(sshDir, "config")) : { kind: "missing" };
    return {
      sshDir: { kind: sshDirKind },
      config: config.kind === "file" ? { ...config, backedUp: backedUp(sshDir, config.text) } : config,
      configDir: configDirKind === "dir" ? { kind: configDirKind, mode: configDir.mode & 0o777 } : { kind: configDirKind },
      entry: configDirKind === "dir" ? observeFile(join(sshDir, "config.d", entryFileName(project))) : { kind: "missing" },
    };
  } catch (error) {
    return { error: error.code ?? error.message, sshDir: { kind: "other" }, config: { kind: "other" }, configDir: { kind: "other" }, entry: { kind: "other" } };
  }
};

// Written whole: a new temporary file (never an existing one: O_EXCL), flushed, then renamed over the target.
const writeWhole = (folder, name, temporary, text, mode) => {
  const target = join(folder, name);
  if (kindOf(statOf(target)) === "link") throw new Error(`${target} became a link: nothing written`);
  const temporaryPath = join(folder, temporary);
  // A temporary file left by an earlier run that stopped midway (a full disk): removed when it is a plain file, so a
  // rerun recovers; anything else there (a link) still stops the open below (O_EXCL, O_NOFOLLOW).
  if (kindOf(statOf(temporaryPath)) === "file") unlinkSync(temporaryPath);
  const fd = openSync(temporaryPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
  try {
    try {
      writeSync(fd, text);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    chmodSync(temporaryPath, mode);
    renameSync(temporaryPath, target);
  } catch (error) {
    try {
      unlinkSync(temporaryPath);
    } catch {
      // Already renamed, or gone: nothing to clean.
    }
    throw error;
  }
};

/** Applies one action of planSshEntry in sshDir. */
export const applySshAction = (sshDir, action) => {
  switch (action.type) {
    case "sshMakeDir":
      mkdirSync(join(sshDir, action.name), { mode: action.mode });
      chmodSync(join(sshDir, action.name), action.mode);
      return;
    case "sshWriteEntry":
      writeWhole(join(sshDir, "config.d"), action.name, action.temporary, action.text, 0o600);
      return;
    case "sshBackupConfig": {
      // COPYFILE_EXCL: never over an existing backup; the copy is made 600 whatever the config's mode.
      const target = join(sshDir, action.to);
      copyFileSync(join(sshDir, "config"), target, constants.COPYFILE_EXCL);
      chmodSync(target, 0o600);
      return;
    }
    case "sshWriteConfig":
      writeWhole(sshDir, "config", ".config.nbs.tmp", action.text, action.mode);
      return;
    default:
      throw new Error(`unknown action ${action.type}`);
  }
};
