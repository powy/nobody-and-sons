// I/O of prune's ui-runs target (PRN-R5): reads the interface's run logs' folder and its marker, removes run logs.
import { lstatSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runInProgress } from "./prune-runs-plan.mjs";
import { RUNNING_MARKER } from "./ui-actions.mjs";
import { bootId, startTimeOf } from "./proc.mjs";

const messageOf = (error) => (error.code ? `${error.code}: ${error.message.replace(/^\w+: /, "")}` : error.message);

/** The marker's text, null when there is none, or {error} when it can't be read. */
const readMarker = (path) => {
  try {
    return { text: readFileSync(path, "utf8") };
  } catch (error) {
    return error.code === "ENOENT" ? { text: null } : { error: `cannot read ${path} (${messageOf(error)})` };
  }
};

/** planRunLogs' facts: the folder's regular files (links and folders are never run logs) and the run in progress. */
export const observeRunLogs = (dir, now = Date.now()) => {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return { dir, missing: true, files: [], running: null };
    return { dir, error: messageOf(error), files: [], running: null };
  }
  const files = entries.filter((entry) => entry.isFile()).map((entry) => ({ name: entry.name, bytes: lstatSync(join(dir, entry.name)).blocks * 512 }));
  const marker = readMarker(join(dir, RUNNING_MARKER));
  const running = marker.error ? { error: marker.error } : runInProgress(marker.text, { bootId: bootId(), startTimeOf, now, markerPath: join(dir, RUNNING_MARKER) });
  return { dir, files, running };
};

/** Removes a removeRunLogs action's files, one by one (never recursive: a folder in their place fails the run). */
export const applyRunLogsAction = (action) => {
  for (const path of action.paths) rmSync(path);
};
