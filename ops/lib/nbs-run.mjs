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

/**
 * Runs the steps in order, printing each command first.
 * CMD-R2: a real run stops at the first step that fails. CMD-R4: a dry run goes through all of them.
 * @param {Array<{name: string, command: string, args: string[], skip?: string}>} steps skip: why the step is not run
 * @param {{dryRun: boolean, say: (line: string) => void, rerun: string}} options rerun: the nbs command to type again
 * @returns {Promise<{ok: boolean, failed: string|null}>} failed: the first step that failed
 */
export const runSteps = async (steps, { dryRun, say, rerun }) => {
  if (dryRun) say("Dry run: each step's own --dry-run, as you; nothing is changed. A later step may stop only because an earlier one hasn't run yet.");
  let failed = null;
  for (const step of steps) {
    say("");
    if (step.skip) {
      say(`= ${step.name}: skipped, ${step.skip}`);
      continue;
    }
    say(formatCommand(step));
    const result = await runChild(step);
    if (result.status === 0) continue;
    say(`! ${step.name} ${result.error ? `could not run: ${result.error}` : `stopped (exit ${result.status})`}`);
    failed ??= step.name;
    if (!dryRun) break;
  }
  say("");
  if (failed === null) say(dryRun ? "Dry run done: every step planned." : "Done.");
  else if (dryRun) say(`Dry run done; ${failed} could not plan (see above).`);
  else say(`Stopped at ${failed}. Fix the cause shown above, then run again: ${rerun}`);
  return { ok: failed === null, failed };
};
