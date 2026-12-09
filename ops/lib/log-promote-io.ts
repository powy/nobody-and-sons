// LOGS-S2: the file I/O of the promotion (spec docs/specs/LOGS-log-retrieval.md, LOGS-R1 to R8, R13, LOGS-D5): the
// destination's lock, the pass's staging folder, and the walk that promotes staged entries into the destination. Not
// called yet: LOGS-S3 switches the hourly pass to it. The decisions are log-promote.ts's.
import type { Counts } from "./log-promote.ts";

/** LOGS-R8: the destination's lock, never waited for: taken, held by a live run, or stuck (a `.break` left). */
export type LockResult = { ok: true } | { ok: false; holder: { pid: number | string; what: string; started: string } } | { ok: false; stuck: string };

export const takeIncomingLock = (dest: string, what: string, now: Date): LockResult => {
  throw new Error("not built");
};

export const releaseIncomingLock = (dest: string): void => {
  throw new Error("not built");
};

/** LOGS-R4: the pass's staging folder `<dest>/incoming/<stamp>`, created exclusively (one that exists is an error). */
export const makeStagingFolder = (dest: string, stamp: string): string => {
  throw new Error("not built");
};

/**
 * LOGS-R5, R6, R13: under the lock, promotes into `dest` what earlier interrupted runs left (LOGS-D5's set-aside copies,
 * then every staging folder, oldest first), every move to history going to `historyDir` (the current pass's, made by
 * the caller). A staging folder is removed once empty; anything that can't be promoted stays, named in the counts.
 * Durability (LOGS-R6, D5): a file is flushed to disk before it is renamed into the archive, and the archive folder
 * after; nothing staged or set aside is removed before that. A set-aside copy is never renamed over (a kept one blocks
 * the next replacement of the same path: both stay, named).
 */
export const promoteAll = (dest: string, historyDir: string): Counts => {
  throw new Error("not built");
};
