// prune's report on disk (PRN-R7): <state>/nbs/prune/last.json, the user's own state folder (PRN-Q5).
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** Writes the prune report whole into <state>/nbs/prune/last.json (PRN-R7): private, through a temporary file. */
export const writeReport = (state, report) => {
  const folder = join(state, "nbs", "prune");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, "last.json");
  const temporary = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};
