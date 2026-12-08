// Runs nbs's steps as child processes (spec docs/specs/CMD-user-commands.md, CMD-R2, CMD-R4): the shell side.
import { spawn } from "node:child_process";
import { formatCommand } from "./nbs-steps.mjs";

// The child shares the terminal: sudo asks for the password there, and the script's output streams as it comes.
const runChild = ({ command, args }) =>
  new Promise((resolve) => {
    const child = spawn(command, args, { stdio: "inherit" });
    child.on("error", (error) => resolve({ status: null, error: error.message }));
    child.on("close", (status, signal) => resolve({ status, error: signal ? `stopped by ${signal}` : null }));
  });

const closingLine = ({ dryRun, failed, skipped, rerun }) => {
  const skippedNote = skipped.length ? ` Not run (skipped): ${skipped.join(", ")}, see above.` : "";
  if (failed === null) return `${dryRun ? "Dry run done." : "Done."}${skippedNote}`;
  if (dryRun) return `Dry run done; ${failed} could not plan (see above).${skippedNote}`;
  return `Stopped at ${failed}. Fix the cause shown above, then run again: ${rerun}`;
};

// What one step does, as printed and run. A step is not run when it carries `skip` (why) or `stop` (why the
// command can't go on: a failure).
const runOne = async (step, say) => {
  if (step.skip) {
    say(`= ${step.name}: skipped, ${step.skip}`);
    return "skipped";
  }
  if (step.stop) {
    say(`! ${step.name}: ${step.stop}`);
    return "failed";
  }
  say(formatCommand(step));
  const result = await runChild(step);
  if (result.status === 0) return "ok";
  say(`! ${step.name} ${result.error ? `could not run: ${result.error}` : `stopped (exit ${result.status})`}`);
  return "failed";
};

/**
 * Runs the steps in order, printing each command first.
 * CMD-R2: a real run stops at the first step that fails. CMD-R4: a dry run goes through all of them.
 * A step given as a function is prepared only when its turn comes, so it can observe what the steps before it did.
 * @param {Array<Step | (() => Step)>} steps Step: {name, command, args} | {name, skip} | {name, stop}
 * @param {{dryRun: boolean, say: (line: string) => void, rerun: string}} options rerun: the nbs command to type again
 * @returns {Promise<{ok: boolean, failed: string|null}>} failed: the first step that failed
 */
export const runSteps = async (steps, { dryRun, say, rerun }) => {
  if (dryRun) say("Dry run: each step's own --dry-run, as you; nothing is changed. A later step may stop only because an earlier one hasn't run yet.");
  let failed = null;
  const skipped = [];
  for (const entry of steps) {
    const step = typeof entry === "function" ? entry() : entry;
    say("");
    const outcome = await runOne(step, say);
    if (outcome === "skipped") skipped.push(step.name);
    if (outcome !== "failed") continue;
    failed ??= step.name;
    if (!dryRun) break;
  }
  say("");
  say(closingLine({ dryRun, failed, skipped, rerun }));
  return { ok: failed === null, failed };
};
