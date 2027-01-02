// What the project's suite (its big tests, `suiteCommand`) proved for a branch's tip, as nbs pr says it (spec
// docs/specs/SND-send-without-typing.md, SND-R3, SND-R5, SND-D21): its state, its words, and the approval's lines for
// the branches it hasn't passed. Pure: state-copy-io.ts reads the state copy.
import { copyAgeText, recordAge, secondsSince } from "./pr-checks-plan.ts";
import type { BranchRecordFacts } from "./pr-checks-plan.ts";
import { isOid } from "./pr-plan.mjs";
import { counted, shownValue } from "./pr-problems-plan.ts";
import { isObject } from "./review-plan.ts";

/** What the loop records. correcting: its own correction of the failure is under way; failing: it makes no more of them. */
type RecordedState = "passed" | "failed" | "correcting" | "failing";

/** What a suite's record says of a tip; none: without one that can be read. */
export type SuiteState = RecordedState | "older-tip" | "none";

/**
 * at, age: as a checks record's (pr-checks-plan.ts, BranchChecks). corrections: how many the loop made; null: not said.
 * missing: for none only, its words.
 */
export type BranchSuite =
  | { state: Exclude<SuiteState, "none">; at: string | null; age: number | null; corrections: number | null; missing?: undefined }
  | { state: "none"; at: null; age: null; corrections: null; missing: string };

/** SND-R4: the suite of a branch, as the document and a prepared plan give it. */
export type DocumentSuite = Pick<BranchSuite, "state" | "at" | "corrections">;

/** A suite's record, as the loop writes it (SND, Contracts). */
export type SuiteRecord = { sha: string; state: RecordedState; at: string; corrections: number | null; error?: undefined };

const WORDS: Record<SuiteState, string> = {
  passed: "passed",
  "older-tip": "passed at an older tip",
  failed: "failed",
  correcting: "being corrected",
  failing: "failing after its corrections",
  none: "not run",
};

const RECORDED: readonly unknown[] = ["passed", "failed", "correcting", "failing"] satisfies RecordedState[];
const isRecordedState = (value: unknown): value is RecordedState => RECORDED.includes(value);
const isCount = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0;

const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

/**
 * SND-D21: whether the director's settings name a suite, asked once the loop has made the suites' folder. settings: the
 * file's text; null or undefined: missing, or it can't be read. Only settings that are read, with no suiteCommand or a
 * null one, name none: --ready keeps out what it can't prove.
 */
export const namesSuite = (settings: string | null | undefined): boolean => {
  const value = parsed(settings ?? "");
  return !isObject(value) || (value.suiteCommand ?? null) !== null;
};

/** SND-R3: a suite's record from its text, or {error}: why it can't be read. */
export const parseSuiteRecord = (text: string): SuiteRecord | { error: string } => {
  const value = parsed(text);
  if (!isObject(value)) return { error: "record unreadable: not a JSON object" };
  const { sha, state, at, corrections } = value;
  if (typeof sha !== "string" || !isOid(sha)) return { error: "record unreadable: sha is not a full commit id" };
  if (!isRecordedState(state)) return { error: "record unreadable: its state is not known" };
  return { sha, state, at: typeof at === "string" ? at : "", corrections: isCount(corrections) ? corrections : null };
};

/**
 * SND-R3: what a branch's suite record proves for the branch's tip in the mailbox. A failure stands until a pass, even
 * when the tip has moved since, as a checks record's does.
 */
export const branchSuite = (record: SuiteRecord | { error: string } | null, tip: string, now: string): BranchSuite => {
  const none = (missing: string): BranchSuite => ({ state: "none", at: null, age: null, corrections: null, missing });
  if (record === null) return none(WORDS.none);
  if (record.error !== undefined) return none(`${WORDS.none} (${record.error})`);
  const age = secondsSince(record.at, now);
  const state = record.state === "passed" && record.sha !== tip ? "older-tip" : record.state;
  return { state, at: age === null ? null : record.at, age, corrections: record.corrections };
};

/** SND-R7: a suite in words, where its record's age doesn't count. */
export const suiteWords = ({ state, corrections }: DocumentSuite): string =>
  state === "failing" && corrections !== null ? `failing after ${counted(corrections, "correction", "corrections")}` : WORDS[state];

/** SND-R3: a branch's suite in words, with its record's age. */
export const suiteText = (suite: BranchSuite): string => (suite.state === "none" ? suite.missing : `${suiteWords(suite)} (${recordAge(suite.age)})`);

/** SND-R4, SND-R6: the field of a document's or a plan's branch; no field without a suite. */
export const documentSuite = (suite: BranchSuite | null | undefined): { suite?: DocumentSuite } =>
  suite ? { suite: { state: suite.state, at: suite.at, corrections: suite.corrections } } : {};

/** SND-R7: the suite of a plan's file; undefined when it isn't what --prepare writes. */
export const parseDocumentSuite = (value: unknown): DocumentSuite | undefined => {
  if (!isObject(value)) return undefined;
  const { state, at, corrections } = value;
  const known = typeof state === "string" && Object.hasOwn(WORDS, state);
  if (!known || (at !== null && typeof at !== "string") || (corrections !== null && !isCount(corrections))) return undefined;
  return { state: state as SuiteState, at, corrections };
};

/** SND-R5: whether a branch still needs the suite to pass at its tip; never without a suite. */
export const lacksSuitePass = (suite: BranchSuite | null | undefined): suite is BranchSuite => Boolean(suite && suite.state !== "passed");

/** SND-R5: the command that asks for the suite of every stack that lacks it; of one branch, with its name after it. */
export const askForSuite = (project: string): string => `nbs director suite ${project}`;

/** SND-R3, SND-D2: the approval's lines naming each of `names` that the suite hasn't passed at its tip; none without a suite. */
export const suiteNotPassedLines = (names: string[], { suites, copyAge }: BranchRecordFacts): string[] => {
  const suiteNotPassed = names.flatMap((name) => {
    const found = suites?.get(name);
    return lacksSuitePass(found) ? [`    ${shownValue(name)}: ${suiteText(found)}`] : [];
  });
  return suiteNotPassed.length ? [`  sent without the suite passed at its tip (${copyAgeText(copyAge)}):`, ...suiteNotPassed] : [];
};
