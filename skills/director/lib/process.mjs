// A session's process, as /proc tells it (spec docs/specs/DIR-director.md, DIR-R11): pure reading of
// /proc/<pid>/stat, so the loop never takes a later process that reuses a pid for its session.

/**
 * The fields of /proc/<pid>/stat the loop needs: { state, pgrp, startTicks }, or null when the text isn't one.
 * The command name (field 2) is in parentheses and may hold spaces or parentheses: the fields after the last ")".
 */
export const parseProcStat = (text) => {
  const end = text.lastIndexOf(")");
  if (end < 0) return null;
  const fields = text.slice(end + 2).trim().split(/\s+/);
  // After the name: field 3 (state) is fields[0], field 5 (pgrp) fields[2], field 22 (starttime) fields[19].
  if (fields.length < 20) return null;
  return { state: fields[0], pgrp: Number(fields[2]), startTicks: fields[19] };
};

/** DIR-R11: whether a process read now is the attempt's session: same boot, same start, not a zombie. */
export const isSameProcess = (attempt, stat, bootId) =>
  stat !== null && stat.state !== "Z" && attempt.bootId !== undefined && attempt.bootId === bootId && attempt.startTicks === stat.startTicks;

// DIR-S2b red-test stub.
export const sessionRunning = () => false;
