// What a branch's checks record proves for its tip, as nbs pr says it (spec docs/specs/SND-send-without-typing.md,
// SND-R3): its state, its age, the state copy's age, and the approval's lines for the branches without a full pass.
// Pure: state-copy-io.ts reads the state copy.
import type { ChecksRecord } from "./checks-record-io.ts";
import { shownValue } from "./pr-problems-plan.ts";
import type { BranchSuite } from "./pr-suite-plan.ts";
import { readiness } from "./review-report-plan.mjs";

/** What a record that can be read says; without one, the state is none. */
type RecordState = "full-pass" | "older-tip" | "light-only" | "failed";
export type ChecksState = RecordState | "none";

/**
 * What a record says of a tip. at: the record's own time (ISO 8601, UTC); null without a record, or when it holds no
 * such time. age: in seconds, negative when that time is ahead of this host's clock. missing: for none only, its words.
 */
export type BranchChecks =
  | { state: RecordState; at: string | null; age: number | null; missing?: undefined }
  | { state: "none"; at: null; age: null; missing: string };

/**
 * The checks of the branches to send, and the state copy's age in seconds (null: not known). suites: what the suite
 * proved for each of them; absent when the project names none, or its loop doesn't know it.
 */
export type BranchRecordFacts = { checks: Map<string, BranchChecks>; copyAge: number | null; suites?: Map<string, BranchSuite> };

/** SND-Q4: the age in seconds past which the state copy is stale: the hourly pass's period. */
const STALE_AFTER_SECONDS = 3600;

/** The form of a time nbs pr reads back: ISO 8601, UTC. */
export const UTC_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;

/** The whole seconds from `at` to `now`, negative when `at` is later; null when `at` is no ISO 8601 UTC time. */
export const secondsSince = (at: string | null, now: string): number | null => {
  if (at === null || !UTC_TIME.test(at)) return null;
  const seconds = Math.floor((Date.parse(now) - Date.parse(at)) / 1000);
  return Number.isFinite(seconds) ? seconds : null;
};

// SND-R3: judged by the review report's own rule (readiness), so the two never disagree.
const STATES: Record<string, RecordState> = { ready: "full-pass", older: "older-tip", light: "light-only", failed: "failed" };

/** SND-R3: what a branch's record (as readChecksRecord gives it) proves for the branch's tip in the mailbox. */
export const branchChecks = (record: ChecksRecord | { error: string } | null, tip: string, now: string): BranchChecks => {
  const none = (missing: string): BranchChecks => ({ state: "none", at: null, age: null, missing });
  if (record === null) return none("no record");
  if (record.error !== undefined) return none(`no record (${record.error})`);
  const [judged] = readiness({ records: new Map([["branch", record]]), tips: new Map([["branch", tip]]) });
  const state = STATES[judged?.state ?? ""];
  // The one state left is noChecks: a pass of a project that sets no check (REV-R3).
  if (state === undefined) return none("no check is set");
  const age = secondsSince(record.at, now);
  return { state, at: age === null ? null : record.at, age };
};

const amount = (count: number, unit: string, rest: number, restUnit: string): string => `${count} ${unit}${rest ? ` ${rest} ${restUnit}` : ""}`;

const duration = (seconds: number): string => {
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (hours >= 24) return amount(Math.floor(hours / 24), "d", hours % 24, "h");
  return hours ? amount(hours, "h", minutes % 60, "min") : `${minutes} min`;
};

/** SND-R3: a record's age in words; null: its time isn't known. */
export const recordAge = (age: number | null): string => {
  if (age === null) return "time unknown";
  return age < 0 ? "dated ahead of this host's clock" : `${duration(age)} ago`;
};

const PROVEN: Record<RecordState, string> = {
  "full-pass": "full check passed at this tip",
  "older-tip": "passed at an older tip",
  "light-only": "light check only",
  failed: "failed",
};

/** SND-R7: each state in words, where its record's age doesn't count. */
export const CHECKS_WORDS: Record<ChecksState, string> = { ...PROVEN, none: "no record" };

/** SND-R3: a branch's checks in words, with the record's age. */
export const checksText = (checks: BranchChecks): string => (checks.state === "none" ? checks.missing : `${PROVEN[checks.state]} (${recordAge(checks.age)})`);

/** SND-R3, SND-Q4: the state copy's age in words. */
export const copyAgeText = (copyAge: number | null): string =>
  copyAge === null ? "the state copy's age is not known" : `the state copy is ${duration(copyAge)} old${copyAge > STALE_AFTER_SECONDS ? ": stale" : ""}`;

/** SND-R3, SND-D2: the approval's lines naming each of `names` without a full pass at its tip; none when all have one. */
export const unprovenLines = (names: string[], { checks, copyAge }: BranchRecordFacts): string[] => {
  const unproven = names.flatMap((name) => {
    const found = checks.get(name);
    return found && found.state !== "full-pass" ? [`    ${shownValue(name)}: ${checksText(found)}`] : [];
  });
  return unproven.length ? [`  sent without a full check passed at its tip (${copyAgeText(copyAge)}):`, ...unproven] : [];
};
