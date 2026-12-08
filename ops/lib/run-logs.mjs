// I/O of prune's ui-runs target (PRN-R5): reads the interface's run logs' folder and its marker, removes run logs.
import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runInProgress } from "./prune-runs-plan.mjs";
import { RUNNING_MARKER } from "./ui-actions.mjs";
import { bootId, startTimeOf } from "./proc.mjs";


/** The marker's text, null when there is none, or {error} when it can't be read. */
const readMarker = (path) => {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (error) {
    return error.code === "ENOENT" ? { text: null } : { error: `cannot read ${path} (${error.message})` };
  }
};

/** planRunLogs' facts: the folder's regular files (links and folders are never run logs) and the run in progress. */
export const observeRunLogs = (dir, now = Date.now()) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return { dir, missing: true, files: [], running: null };
    return { dir, error: error.message, files: [], running: null };
  }
  // A file gone between the listing and its stat (another prune, the user) is simply not there.
  const sized = (entry) => {
    try {
      return [{ name: entry.name, bytes: lstatSync(join(dir, entry.name)).blocks * 512 }];
    } catch (error) {
      if (error.code === "ENOENT") return [];
      throw error;
    }
  };
  const files = entries.filter((entry) => entry.isFile()).flatMap(sized);
  const marker = readMarker(join(dir, RUNNING_MARKER));
  const running = marker.error ? { error: marker.error } : runInProgress(marker.text, { bootId: bootId(), startTimeOf, now, markerPath: join(dir, RUNNING_MARKER) });
  return { dir, files, running };
};

/** Removes a removeRunLogs action's files, one by one: one already gone is fine; never recursive (a folder fails). */
export const applyRunLogsAction = (action) => {
  for (const path of action.paths) rmSync(path, { force: true });
};
