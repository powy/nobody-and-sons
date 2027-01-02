// What nbs pr reads of the state copy, the director's files as the hourly pass last brought them (spec
// docs/specs/SND-send-without-typing.md, SND-R3, SND-R9), as the user, through the readers the review has. Missing or
// unreadable, it says less and never fails.
import { join } from "node:path";
import { readChecksRecord } from "./checks-record-io.ts";
import { workspacePaths } from "./layout.mjs";
import { branchChecks, secondsSince } from "./pr-checks-plan.ts";
import type { ChecksFacts } from "./pr-checks-plan.ts";
import { vmWorkOf } from "./pr-vm-work-plan.ts";
import type { VmWorkFacts } from "./pr-vm-work-plan.ts";
import { copyFacts, listCopyFiles, mergedTasks, readTasks } from "./review-io.mjs";
import type { TaskState } from "./review-plan.ts";

/** SND-R3: what the checks record of each branch proves for its tip in the mailbox, and the copy's age, as of now. */
export const readBranchChecks = (config: object, project: string, branches: Array<{ name: string; tip: string }>): ChecksFacts => {
  const { logs, state } = workspacePaths(config, project);
  const now = new Date().toISOString();
  const copyAge = secondsSince(copyFacts(logs).copyAt, now);
  return {
    // One file per branch, not the review's whole reading, which stops at 500 records.
    checks: new Map(branches.map(({ name, tip }) => [name, branchChecks(readChecksRecord(join(state, "checks"), name), tip, now)])),
    copyAge: copyAge === null ? null : Math.max(0, copyAge),
  };
};

/**
 * SND-R9: the work the VM still has on each of `branches`, those without any left out; tasksUnread: some task files, or
 * their delivered records (ROL-R4), weren't read, so work may be missing. A task merged already, by the staging repo's main, has none: the loop runs its
 * corrections on a new task (FLW-Q6).
 */
export const readVmWork = (config: object, project: string, branches: string[]): VmWorkFacts => {
  const { staging, state } = workspacePaths(config, project);
  const read: { tasks: TaskState[]; notes: string[] } = readTasks(state);
  const tasks = read.tasks.filter(({ branch }) => branches.includes(branch));
  const merged = new Set(mergedTasks(staging, tasks));
  const corrections = join(state, "corrections");
  const vmWork = vmWorkOf(
    tasks.filter((task) => !merged.has(task)),
    { received: listCopyFiles(corrections), ended: ["done", "refused"].flatMap((folder) => listCopyFiles(join(corrections, folder))) },
  );
  return { vmWork, tasksUnread: read.notes.length > 0 };
};
