// CHK-D12: nbs director suite (spec docs/specs/CHK-full-checks.md): the script run in the VM, whose launcher writes the
// request the director's loop takes, and what is said of its answer. Pure.
import { printable } from "./pr-plan.mjs";

/** The script run as agent in the VM. `project` and `branch` were checked with the command line. */
export const directorSuiteScript = (project: string, branch: string | undefined, { dryRun }: { dryRun: boolean }) =>
  ["/usr/local/bin/nbs-director suite", project, ...(branch === undefined ? [] : [branch]), ...(dryRun ? ["--dry-run"] : [])].join(" ");

/** The script's result as runInVm gives it. */
export type DirectorSuiteAnswer = { ok: boolean; stdout: string; stderr: string; error?: string };
type Context = { vm: string; project: string; dryRun: boolean };

const NOTHING_TO_RUN = "big tests: nothing to run";

/** What is said of the answer, printable. Only the launcher's own last words say that the tests are asked for: a shell may end early with success. */
export const directorSuiteReport = ({ ok, stdout, stderr, error }: DirectorSuiteAnswer, { vm, project, dryRun }: Context): { ok: boolean; lines: string[] } => {
  const lines = stdout.split("\n").filter(Boolean);
  const answered = [`big tests ${dryRun ? "planned" : "asked"}`, NOTHING_TO_RUN].find((marker) => lines.includes(marker));
  if (ok && answered !== undefined) {
    const nothing = `${dryRun ? "(dry run) " : ""}nothing asked of the director of ${project} in ${vm}`;
    const asked = `asked: the director of ${project} in ${vm} runs them once the running session ends, before any new item (a stopped or paused one, once it goes on); status.json in its folder says what waits and runs`;
    return { ok: true, lines: [...lines.filter((line) => line !== answered), answered === NOTHING_TO_RUN || dryRun ? nothing : asked].map(printable) };
  }
  // An older launcher takes suite for a project.
  const isOlder = stderr.includes("No repo at ") && stderr.includes("/suite");
  const why = isOlder ? `the director in ${vm} is older than this command: update the VM first (nbs project update ${project})` : stderr.trim() || error || "its launcher gave no answer";
  return { ok: false, lines: [`nbs director suite: nothing asked: ${why}`].map(printable) };
};
