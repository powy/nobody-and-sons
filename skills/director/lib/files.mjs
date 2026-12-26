// Files of the director's folder, written by the loop and by the full check's helper: I/O.
import { renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A file written whole: a temporary file renamed over it, so the hourly copy never takes half of it (PRM-D19). */
// Its temporary file is an .nbs- file at the folder's top: never committed, nor taken for a change from outside, if a
// crash leaves it (review).
export const writeWhole = (folder, path, data) => {
  const temporary = join(folder, `.nbs-write-${process.pid}.tmp`);
  writeFileSync(temporary, data);
  renameSync(temporary, path);
};
