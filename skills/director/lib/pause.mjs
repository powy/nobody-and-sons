// The user's pause (spec docs/specs/ROL-builder-and-corrector.md, ROL-R18): what is said of it, and of what waits for its end.
// Pure. The host knows by this file that the loop installed in a VM takes a pause (PAUSE_MODULE in ops/lib/nbs-vm-plan.mjs).

/** The request `nbs director pause` leaves in the director's folder; its date is the pause's. */
export const PAUSE_REQUEST = ".nbs-pause-requested";

/** A pause's date as the status and the log say it: UTC, to the second. */
export const pauseTime = (date) => date.toISOString().replace(/\.\d+Z$/, "Z");

/** Why something waits, in a pause. */
export const pausedReason = (since) => `the director is paused since ${since}`;

/**
 * What the log says at a step, or null: the pause once (`said`: the date this process said last, or null), then its end.
 * `since`: the pause's date, or null; `wasPaused`: whether the status file still says paused.
 */
export const pauseLine = ({ since, said, wasPaused }) => {
  if (since !== null) return since === said ? null : `paused since ${since}: what runs ends and settles, then nothing starts until nbs director resume`;
  return wasPaused ? "the pause is over: work starts again" : null;
};

/** ROL-R16: the oldest correction that waits for the resume: { file, reason }, or undefined. `taken`: the files running sessions work on. */
export const pausedCorrectionWait = ({ names, taken, since }) => {
  const [file] = names.filter((name) => !taken.includes(name)).sort();
  return file === undefined ? undefined : { file, reason: pausedReason(since) };
};
