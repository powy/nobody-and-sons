// DIR-R16: nbs director prove-builders (spec docs/specs/DIR-director.md): the script run in the VM, whose launcher writes
// the request the director's loop takes, and what is said of its answer. Pure.
import { printable } from "./pr-plan.mjs";

/** The script run as agent in the VM. `project` and `builders` were checked with the command line. */
export const proveBuildersScript = (project: string, builders: number, { dryRun }: { dryRun: boolean }) =>
  `/usr/local/bin/nbs-director prove-builders ${project} ${builders}${dryRun ? " --dry-run" : ""}`;

/** The script's result as runInVm gives it. */
export type ProveBuildersAnswer = { ok: boolean; stdout: string; stderr: string; error?: string };
type Context = { vm: string; project: string; builders: number; dryRun: boolean };

/** What is said of the answer, printable. Only the launcher's own last line says that the proof is asked: a shell may end early with success. */
export const proveBuildersReport = ({ ok, stdout, stderr, error }: ProveBuildersAnswer, { vm, project, builders, dryRun }: Context): { ok: boolean; lines: string[] } => {
  const lines = stdout.split("\n").filter(Boolean);
  const marker = `builders proof ${dryRun ? "planned" : "asked"}: ${builders}`;
  if (ok && lines.includes(marker)) {
    const end = dryRun ? `(dry run) nothing asked of the director of ${project} in ${vm}` : `asked: the director of ${project} in ${vm} runs it once no session runs, and starts nothing new before it (a stopped director takes it at its next start); its log says the result, and builders-proof.json in its folder keeps the proofs`;
    return { ok: true, lines: [...lines.filter((line) => line !== marker), end].map(printable) };
  }
  // An older launcher takes prove-builders for a project.
  const isOlder = stderr.includes("No repo at ") && stderr.includes("/prove-builders");
  const why = isOlder ? `the director in ${vm} is older than this command: update the VM first (nbs project update ${project})` : stderr.trim() || error || "its launcher gave no answer";
  return { ok: false, lines: [`nbs director prove-builders: nothing asked: ${why}`].map(printable) };
};
