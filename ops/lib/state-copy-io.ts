// What nbs pr reads of the state copy, the director's files as the hourly pass last brought them (spec
// docs/specs/SND-send-without-typing.md, SND-R3), as the user, through the readers the review has. Missing or
// unreadable, it says less and never fails.
import { join } from "node:path";
import { readChecksRecord } from "./checks-record-io.ts";
import { workspacePaths } from "./layout.mjs";
import { branchChecks, secondsSince } from "./pr-checks-plan.ts";
import type { ChecksFacts } from "./pr-checks-plan.ts";
import { copyFacts } from "./review-io.mjs";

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
