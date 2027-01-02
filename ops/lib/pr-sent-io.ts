// The log of sends, <state>/pr/<project>/sent.jsonl (spec docs/specs/SND-send-without-typing.md, SND-R11): only ever
// appended to, by the user's own commands.
import { closeSync, constants, fstatSync, mkdirSync, openSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname } from "node:path";
import { readPlainFile } from "./host.mjs";
import { userStatePaths } from "./layout.mjs";
import { sendFolders } from "./pr-send-folders.ts";
import { approvedAt, sentLine } from "./pr-sent-plan.ts";
import type { SentRecord } from "./pr-sent-plan.ts";
import { userStateRefusal } from "./user-state.mjs";

// The log is never cut: past this size a used plan is only said without its date.
const LOG_MAX = 64 * 1024 * 1024;

/** One line added to a regular file, private, made when missing; a link is never followed. */
const appendLine = (path: string, line: string): void => {
  const descriptor = openSync(path, constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error("not a regular file");
    writeFileSync(descriptor, line);
  } finally {
    closeSync(descriptor);
  }
};

/**
 * SND-R11: what was sent, added to the project's log, dated now. Returns why it couldn't be, in one line, or null: the
 * send has happened, so this never throws.
 */
export const logSend = (config: object, project: string, { approved, branches, result }: Pick<SentRecord, "approved" | "branches" | "result">): string | null => {
  const { log } = sendFolders(userStatePaths(config, process.env, homedir()).sent, project);
  const unwritten = (why: string): string => `this send's line in the log ${log} can't be written: ${why}`;
  const refusal = userStateRefusal(config);
  if (refusal) return unwritten(refusal);
  try {
    mkdirSync(dirname(log), { recursive: true, mode: 0o700 });
    appendLine(log, sentLine({ at: new Date().toISOString(), kind: "send", project, approved, branches, result }));
    return null;
  } catch (error) {
    return unwritten(error instanceof Error ? error.message : String(error));
  }
};

/** SND-R7: when the plan of this digest was sent, as the log at this path says; null when it doesn't, or can't be read. */
export const sentAt = (log: string, digest: string): string | null => approvedAt(readPlainFile(log, LOG_MAX) ?? "", digest);
