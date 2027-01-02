// What nbs pr reads of the state copy, the director's files as the hourly pass last brought them (spec
// docs/specs/SND-send-without-typing.md, SND-R3, SND-R9), as the user, through the readers the review has. Missing or
// unreadable, it says less and never fails.
import { join } from "node:path";
import { isPlainFolder, readChecksRecord, readSuiteRecord } from "./checks-record-io.ts";
import { readPlainFile } from "./host.mjs";
import { workspacePaths } from "./layout.mjs";
import { branchChecks, secondsSince } from "./pr-checks-plan.ts";
import type { BranchRecordFacts } from "./pr-checks-plan.ts";
import { branchSuite, namesSuite } from "./pr-suite-plan.ts";
import { vmWorkOf } from "./pr-vm-work-plan.ts";
import type { VmWorkFacts } from "./pr-vm-work-plan.ts";
import { copyFacts, listCopyFiles, mergedTasks, readTasks } from "./review-io.mjs";
import { FILE_MAX } from "./review-plan.ts";
import type { TaskState } from "./review-plan.ts";

/** SND-D21: where the suite's records are, when the project names a suite and its loop knows it (it made the folder). */
const suitesFolder = (state: string): string | null => {
  const folder = join(state, "suites");
  return isPlainFolder(folder) && namesSuite(readPlainFile(join(state, "settings.json"), FILE_MAX)) ? folder : null;
};

/**
 * SND-R3: what the checks record, and the suite's when the project has one, prove of each branch for its tip in the
 * mailbox, and the copy's age, as of now.
 */
export const readBranchRecords = (config: object, project: string, branches: Array<{ name: string; tip: string }>): BranchRecordFacts => {
  const { logs, state } = workspacePaths(config, project);
  const now = new Date().toISOString();
  const copyAge = secondsSince(copyFacts(logs).copyAt, now);
  const suites = suitesFolder(state);
  return {
    // One file per branch, not the review's whole reading, which stops at 500 records.
    checks: new Map(branches.map(({ name, tip }) => [name, branchChecks(readChecksRecord(join(state, "checks"), name), tip, now)])),
    copyAge: copyAge === null ? null : Math.max(0, copyAge),
    ...(suites === null ? {} : { suites: new Map(branches.map(({ name, tip }) => [name, branchSuite(readSuiteRecord(suites, name), tip, now)])) }),
  };
};

/**
 * SND-R9: the work the VM still has on each of `branches`, those without any left out; tasksUnread: some task files
 * weren't read, so work may be missing. A task merged already, by the staging repo's main, has none: the loop runs its
 * corrections on a new task (FLW-Q6).
 */
export const readVmWork = (config: object, project: string, branches: string[]): VmWorkFacts => {
  const { staging, state } = workspacePaths(config, project);
  const read: { tasks: TaskState[]; notes: string[] } = readTasks(join(state, "tasks"));
  const tasks = read.tasks.filter(({ branch }) => branches.includes(branch));
  const merged = new Set(mergedTasks(staging, tasks));
  const corrections = join(state, "corrections");
  const vmWork = vmWorkOf(
    tasks.filter((task) => !merged.has(task)),
    { received: listCopyFiles(corrections), ended: ["done", "refused"].flatMap((folder) => listCopyFiles(join(corrections, folder))) },
  );
  return { vmWork, tasksUnread: read.notes.length > 0 };
};
