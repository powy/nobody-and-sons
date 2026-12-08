// create-vm's SSH entry for the user (VM-R16): what is in ~/.ssh, and the actions of ssh-entry-plan.mjs applied.
// Files are written whole (a temporary file, flushed, renamed) and never through a link: the plan stops on links,
// and each write here checks again just before it.
import { closeSync, copyFileSync, constants, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeSync, chmodSync } from "node:fs";
import { join } from "node:path";
import { entryFileName } from "./ssh-entry-plan.mjs";

const kindOf = (stat) => (stat === undefined ? "missing" : stat.isSymbolicLink() ? "link" : stat.isFile() ? "file" : stat.isDirectory() ? "dir" : "other");
const statOf = (path) => lstatSync(path, { throwIfNoEntry: false });

const observeFile = (path) => {
  const stat = statOf(path);
  const kind = kindOf(stat);
  return kind === "file" ? { kind, text: readFileSync(path, "utf8"), mode: stat.mode & 0o777 } : { kind };
};

/** What the SSH entry step needs from the user's SSH folder (sshDir: ~/.ssh, or NBS_SSH_DIR in tests). */
export const observeSsh = (sshDir, project) => {
  const configDir = statOf(join(sshDir, "config.d"));
  const configDirKind = kindOf(configDir);
  return {
    sshDir: { kind: kindOf(statOf(sshDir)) },
    config: observeFile(join(sshDir, "config")),
    configDir: configDirKind === "dir" ? { kind: configDirKind, mode: configDir.mode & 0o777 } : { kind: configDirKind },
    entry: configDirKind === "dir" ? observeFile(join(sshDir, "config.d", entryFileName(project))) : { kind: "missing" },
  };
};

// Written whole: a new temporary file (never an existing one: O_EXCL), flushed, then renamed over the target.
const writeWhole = (folder, name, temporary, text, mode) => {
  const target = join(folder, name);
  if (kindOf(statOf(target)) === "link") throw new Error(`${target} became a link: nothing written`);
  const temporaryPath = join(folder, temporary);
  const fd = openSync(temporaryPath, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, mode);
  try {
    writeSync(fd, text);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  chmodSync(temporaryPath, mode);
  renameSync(temporaryPath, target);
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
