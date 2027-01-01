// The user's small state files (the interface's secret and hashes, prune's report): readable by the user only, and never
// seen half-written.
import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Flushes a folder's own entries: a rename in it is then on disk. */
const flushFolder = (folder: string): void => {
  const descriptor = openSync(folder, "r");
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
};

/** Writes `folder`/`name`, mode 600, whole and flushed, then renamed, the rename flushed too; makes the folder, mode 700. Throws when it can't. */
export const writePrivateFile = (folder: string, name: string, text: string): void => {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, name);
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  try {
    const descriptor = openSync(temporary, "wx", 0o600);
    try {
      writeFileSync(descriptor, text);
      // On disk before the rename: a power loss could otherwise leave an empty file in the place of the old one.
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    renameSync(temporary, path);
    // RMT-R6: or a power loss could bring the old file back, with a device just removed in it.
    flushFolder(folder);
  } finally {
    rmSync(temporary, { force: true });
  }
};
