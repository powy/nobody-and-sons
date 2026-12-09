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


/**
 * DIR-S2b: whether the attempt's session still runs: its leader is the same process, or, the leader gone (or a
 * zombie), its process group lives on, on the same boot (a group's id is never reused while it lives). A later
 * process with the pid is never the session.
 * @param {{pid: number, startTicks?: string, bootId?: string}} attempt
 * @param {{leader: {state, pgrp, startTicks}|null, groupAlive: boolean, bootId: string}} now
 */
export const sessionRunning = (attempt, { leader, groupAlive, bootId }) => {
  if (attempt.bootId === undefined || attempt.bootId !== bootId) return false;
  if (isSameProcess(attempt, leader, bootId)) return true;
  const leaderGone = leader === null || leader.state === "Z";
  return leaderGone && groupAlive;
};
