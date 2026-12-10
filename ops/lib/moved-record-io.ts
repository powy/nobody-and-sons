// The move's record read from disk (spec docs/specs/LAY-layout.md, LAY-D8, D9): the user's file in
// nbs-instance/state/, read by the move's pieces and by prune.
import { lstatSync, readFileSync } from "node:fs";

/** The record's text: null when missing; a link, not a plain file, or unreadable gives "" (no record: the reader stops). */
export const readRecordText = (path: string | null): string | null => {
  if (path === null) return null;
  try {
    if (!lstatSync(path).isFile()) return "";
    return readFileSync(path, "utf8");
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? null : "";
  }
};
