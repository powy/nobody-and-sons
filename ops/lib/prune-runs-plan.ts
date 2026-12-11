// Pure core of prune's ui-runs target (spec docs/specs/PRN-pruning.md, PRN-R5): which of the interface's run logs go.
import { RUN_FILE, runningFromMarker } from "./ui-actions.mjs";
import { emptyPlan, gib } from "./plan.mjs";
import type { TargetPlan } from "./prune-plan.ts";

type RunFile = { name: string; bytes: number };
type Running = { started: string } | { error: string } | null;
type RunLogsFacts = { dir: string; files: RunFile[]; running: Running; missing?: boolean; error?: string };
type Probe = Parameters<typeof runningFromMarker>[1];

const DAY = 24 * 3600 * 1000;

/** A run file's start, from its name (UI-R10: `2026-12-07T01-02-03-456Z_…`), to the second. */
const startOf = (name: string) => name.slice(0, 19);
const msOf = (name: string) => Date.parse(`${startOf(name).replace(/T(\d\d)-(\d\d)-(\d\d)$/, "T$1:$2:$3")}Z`);
// The marker's `started` (`2026-12-07T01:02:03Z`) written the way a run file's name starts.
const stampOfStarted = (started: string) => started.replace(/Z$/, "").replaceAll(":", "-");

/**
 * PRN-R5: the run in progress, from the interface's marker (UI-D10), as the interface itself judges it: its plain start
 * while it may still run (a command a killed server left behind included), null when none runs, {error} when the
 * marker can't be read as JSON (caught half-written: nothing is pruned on a guess).
 */
export const runInProgress = (text: string | null, probe: Probe): Running => {
  if (text === null) return null;
  // Without /proc, a live marker would look stale: the run it names would lose its protection (as the pool lock refuses).
  if (!probe.bootId || probe.bootId === "unknown") return { error: "cannot read /proc to tell whether running.json is live" };
  let marker: { started: string };
  try {
    marker = JSON.parse(text);
  } catch {
    return { error: "running.json is not valid JSON" };
  }
  // The raw `started`: runningFromMarker appends words to it for a command a killed server left behind.
  return runningFromMarker(text, probe) ? { started: marker.started } : null;
};

const stopped = (reason: string): TargetPlan => ({ ...emptyPlan(), stops: [`${reason}: nothing is pruned on a guess`], freedBytes: 0 });

/**
 * PRN-R5: a run log goes when it is neither among the `keepNewest` newest nor younger than `keepDays` days, nor the run
 * in progress. Only names of run files are considered (running.json and anything else stay).
 */
export const planRunLogs = (facts: RunLogsFacts, { keepNewest, keepDays }: { keepNewest: number; keepDays: number }, now: number): TargetPlan => {
  if (facts.error) return stopped(`cannot read the run logs' folder ${facts.dir} (${facts.error})`);
  if (facts.running && "error" in facts.running) return stopped(`cannot tell which run is in progress (${facts.running.error})`);
  if (facts.missing) return { ...emptyPlan(), notes: [`no run logs yet (${facts.dir})`], freedBytes: 0 };
  const runs = facts.files.filter((file) => RUN_FILE.test(file.name)).sort((a, b) => (a.name < b.name ? 1 : -1));
  const inProgress = facts.running ? stampOfStarted(facts.running.started) : null;
  const kept = (file: RunFile, index: number) => index < keepNewest || now - msOf(file.name) < keepDays * DAY;
  const beyondRule = runs.filter((file, index) => !kept(file, index));
  const isInProgress = (file: RunFile) => startOf(file.name) === inProgress;
  const going = beyondRule.filter((file) => !isInProgress(file)).reverse();
  const held = beyondRule.filter(isInProgress);
  const bytes = going.reduce((sum, file) => sum + file.bytes, 0);
  return {
    ...emptyPlan(),
    actions: going.length ? [{ type: "removeRunLogs", dir: facts.dir, paths: going.map((file) => `${facts.dir}/${file.name}`), bytes }] : [],
    notes: [
      `kept ${runs.length - beyondRule.length} run logs: the ${keepNewest} newest or younger than ${keepDays} days`,
      ...held.map((file) => `kept ${file.name}: in progress`),
      ...(going.length ? [`pruning frees about ${gib(bytes)}`] : []),
    ],
    freedBytes: bytes,
  };
};
