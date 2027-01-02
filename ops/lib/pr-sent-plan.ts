// The log of what nbs pr sent and how it was approved (spec docs/specs/SND-send-without-typing.md, SND-R11, SND-D6): one
// JSON line per act. Pure: pr-sent-io.ts writes the file.
import { UTC_TIME } from "./pr-checks-plan.ts";

/** A branch whose commit reached GitHub. pullRequest: null when it isn't known to have one. */
export type SentBranch = { branch: string; tip: string; base: string; pullRequest: number | null };

/** sent: all of them; partial: a failure half-way; failed: nothing is known to have reached GitHub. */
export type SendResult = "sent" | "partial" | "failed";

/** One line of sent.jsonl. at: ISO 8601, UTC; approved: "terminal", or the digest of the plan. */
export type SentRecord = { at: string; kind: "send"; project: string; approved: string; branches: readonly SentBranch[]; result: SendResult };

/** SND-R11: a send's record as its line of sent.jsonl, its newline included. */
export const sentLine = (record: SentRecord): string => `${JSON.stringify(record)}\n`;

/** SND-R11: the result of a send. ok: it went to its end; reached: the branches whose commit is on GitHub. */
export const sendResult = (ok: boolean, reached: readonly SentBranch[]): SendResult => (ok ? "sent" : reached.length ? "partial" : "failed");

/** When a line says this digest was approved; null for a line that isn't its record, or is broken (a run killed while it wrote). */
const timeIn = (line: string, digest: string): string | null => {
  try {
    const record: Partial<SentRecord> | null = JSON.parse(line);
    return record?.approved === digest && typeof record.at === "string" && UTC_TIME.test(record.at) ? record.at : null;
  } catch {
    return null;
  }
};

/** SND-R7: when the plan of this digest was used, from the log's text; null when no line says it. */
export const approvedAt = (log: string, digest: string): string | null =>
  log.split("\n").filter((line) => line.includes(digest)).map((line) => timeIn(line, digest)).findLast((at) => at !== null) ?? null;
