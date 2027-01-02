// The records the state copy holds one file a branch for, its checks' (PRM-R5, REV-R3) and its suite's (SND-R3), read as
// the user: written in the VM, so their path and their size are checked and no link is followed. Used by the review
// report, the open PRs' follow and nbs pr.
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
import { readPlainFile } from "./host.mjs";
import { branchRefusal } from "./pr-plan.mjs";
import { parseSuiteRecord } from "./pr-suite-plan.ts";
import type { SuiteRecord } from "./pr-suite-plan.ts";
import { RECORD_MAX, parseChecksRecord } from "./review-report-plan.mjs";

export type ChecksRecord = { sha: string; result: "pass" | "fail"; kind: string; level: "full" | "light"; at: string; log: string; error?: undefined };

const lstatOrNull = (path: string) => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) ?? null;
  } catch {
    return null;
  }
};

/** Whether a folder is there, a link to one aside. */
export const isPlainFolder = (path: string): boolean => lstatOrNull(path)?.isDirectory() ?? false;

/**
 * The text of a branch's record, `<folder>/<type>/<slug>.json`, or { error } when it can't be read; null when there is
 * none (or a link, a folder, a name that is no branch of the factory's).
 */
const readRecordText = (folder: string, branch: string): { text: string } | { error: string } | null => {
  if (branchRefusal(branch)) return null;
  const path = join(folder, `${branch}.json`);
  if (!isPlainFolder(dirname(path))) return null;
  const stat = lstatOrNull(path);
  if (!stat?.isFile()) return null;
  if (stat.size > RECORD_MAX) return { error: "record unreadable: too big" };
  const text = readPlainFile(path, RECORD_MAX);
  return typeof text === "string" ? { text } : { error: "record unreadable" };
};

/** PRM-R5: a branch's checks record, parsed; { error } and null as readRecordText gives them. */
export const readChecksRecord = (checksDir: string, branch: string): ChecksRecord | { error: string } | null => {
  const read = readRecordText(checksDir, branch);
  return read && "text" in read ? (parseChecksRecord(read.text) as ChecksRecord | { error: string }) : read;
};

/** SND-R3: a branch's suite record, read the same way. */
export const readSuiteRecord = (suitesDir: string, branch: string): SuiteRecord | { error: string } | null => {
  const read = readRecordText(suitesDir, branch);
  return read && "text" in read ? parseSuiteRecord(read.text) : read;
};
