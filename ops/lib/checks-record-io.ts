// One checks record of the state copy (PRM-R5, REV-R3), read as the user: written in the VM, so its path and its size
// are checked and no link is followed. Used by the review report, the open PRs' follow and nbs pr.
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { readPlainFile } from "./host.mjs";
import { branchRefusal } from "./pr-plan.mjs";
import { RECORD_MAX, parseChecksRecord } from "./review-report-plan.mjs";

export type ChecksRecord = { sha: string; result: "pass" | "fail"; kind: string; level: "full" | "documents" | "light"; at: string; log: string; error?: undefined };

const lstatOrNull = (path: string) => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
};

/**
 * PRM-R5: a branch's record, `<checksDir>/<type>/<slug>.json`: parsed, or { error } when it can't be read; null when
 * there is none (or a link, a folder, a name that is no branch of the factory's).
 */
export const readChecksRecord = (checksDir: string, branch: string): ChecksRecord | { error: string } | null => {
  if (branchRefusal(branch)) return null;
  const path = join(checksDir, `${branch}.json`);
  if (!lstatOrNull(dirname(path))?.isDirectory()) return null;
  const stat = lstatOrNull(path);
  if (!stat?.isFile()) return null;
  if (stat.size > RECORD_MAX) return { error: "record unreadable: too big" };
  const text = readPlainFile(path, RECORD_MAX);
  return typeof text === "string" ? (parseChecksRecord(text) as ChecksRecord | { error: string }) : { error: "record unreadable" };
};
