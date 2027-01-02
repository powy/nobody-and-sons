// What the project's suite (its big tests, `suiteCommand`) proved for a branch's tip, as nbs pr says it (spec
// docs/specs/SND-send-without-typing.md, SND-R3, SND-R5, SND-D21): its state, its words, and the command that asks for
// it. Pure: state-copy-io.ts reads the state copy.

/** What a suite's record says of a tip. correcting: the loop's own correction is under way; failing: it gave up. */
export type SuiteState = "passed" | "older-tip" | "failed" | "correcting" | "failing" | "none";

/** at, age: as a checks record's (pr-checks-plan.ts). corrections: how many were made; null: not said. missing: for none, its words. */
export type BranchSuite = { state: SuiteState; at: string | null; age: number | null; corrections: number | null; missing?: string };

/** SND-R4: the suite of a branch, as the document and a prepared plan give it. */
export type DocumentSuite = Pick<BranchSuite, "state" | "at" | "corrections">;

/** A suite's record, as the loop writes it (SND, Contracts). */
export type SuiteRecord = { sha: string; state: "passed" | "failed" | "correcting" | "failing"; at: string; corrections: number | null; error?: undefined };

export const namesSuite = (_settings: string | null | undefined): boolean => false;
export const parseSuiteRecord = (_text: string): SuiteRecord | { error: string } => ({ error: "stub" });
export const branchSuite = (_record: SuiteRecord | { error: string } | null, _tip: string, _now: string): BranchSuite => ({ state: "none", at: null, age: null, corrections: null });
export const suiteText = (_suite: BranchSuite): string => "";
