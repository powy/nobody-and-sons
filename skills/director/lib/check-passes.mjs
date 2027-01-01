// The full check's passes a session leaves for the loop (spec docs/specs/CHK-full-checks.md, CHK-D6): the helper
// `nbs-director full-check` (director-full-check.mjs) writes one per commit in the director's folder, the loop reads it at
// the delivery. Pure.
import { createHash } from "node:crypto";

/** The passes' folder, in the director's folder: scratch, never committed there. */
export const CHECK_PASSES = "check-passes";
/** A pass counts for less than this, then its file is removed. */
export const PASS_LIFETIME_MS = 24 * 3_600_000;

/** A check's command as the records keep it: a record stands only for the command it was made with. */
export const commandHash = (command) => createHash("sha256").update(command).digest("hex");

/** Where a commit's pass goes in the director's folder. */
export const checkPassPath = (commit) => `${CHECK_PASSES}/${commit}.json`;

/** Whether a file of the folder is a pass, by its name (a full commit id). */
export const isCheckPassName = (name) => /^[0-9a-f]{40,64}\.json$/.test(name);

/** The record of a pass as written. `at`: when the check ended. */
export const checkPassText = ({ commit, command, at, durationMs }) =>
  `${JSON.stringify({ commit, commandHash: commandHash(command), at: at.toISOString(), seconds: Math.round(durationMs / 1000) }, null, 2)}\n`;

const parsePass = (text) => {
  try {
    return JSON.parse(text ?? "null") ?? {};
  } catch {
    return {};
  }
};

/**
 * CHK-D6: when the pass in `text` (undefined: no file) was recorded, as an ISO time, if it stands for this commit and this
 * command now; else null, and the check runs.
 */
export const reusablePassTime = (text, { commit, command, now }) => {
  const pass = parsePass(text);
  if (pass.commit !== commit || pass.commandHash !== commandHash(command)) return null;
  const recorded = new Date(pass.at);
  const age = now.getTime() - recorded.getTime();
  // An unreadable time makes the age NaN, which no comparison accepts.
  return age >= 0 && age < PASS_LIFETIME_MS ? recorded.toISOString() : null;
};

/** What the log and the checks record say of a reused pass. */
export const reuseNote = (passTime) => `full check: reused the pass of ${passTime}`;
