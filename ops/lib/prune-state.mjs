// prune's report on disk (PRN-R7): <state>/nbs/prune/last.json, the user's own state folder (PRN-Q5).
import { join } from "node:path";
import { writePrivateFile } from "./private-file.ts";

/** Writes the prune report whole into <state>/nbs/prune/last.json (PRN-R7): private, through a temporary file. */
export const writeReport = (state, report) => writeReportIn(join(state, "nbs", "prune"), report);

/** LAY-R6: the prune report written whole into the folder given (userStatePaths' prune): last.json, private. */
export const writeReportIn = (folder, report) => writePrivateFile(folder, "last.json", `${JSON.stringify(report, null, 2)}\n`);
