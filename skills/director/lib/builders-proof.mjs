// The proof that a project's VM runs several builders' full checks at once (spec docs/specs/DIR-director.md, DIR-R16,
// DIR-D24, DIR-D25): asked by `nbs director prove-builders`, run and recorded by the loop, which then counts
// maxConcurrentTasks up to the proven number. Pure.
import { commandHash } from "./check-passes.mjs";

/** The proofs, in the director's folder: { proofs: [proofRecord], withdrawn? }. The loop's own, committed there. */
export const BUILDERS_PROOF = "builders-proof.json";
/** The request, in the director's folder: the number of builders. An .nbs- name: never committed. */
export const PROOF_REQUEST = ".nbs-prove-builders";
export const PROOF_NUMBERS = "a whole number from 2 to 8";

/** The number of builders of a request's text; null when it isn't one. */
export const parseRequest = (text) => (/^[2-8]$/.test(text.trim()) ? Number(text) : null);

const isProof = (value) =>
  typeof value === "object" &&
  value !== null &&
  Number.isInteger(value.builders) &&
  parseRequest(String(value.builders)) !== null &&
  !Number.isNaN(Date.parse(value.at)) &&
  typeof value.commandHash === "string" &&
  typeof value.passed === "boolean" &&
  Array.isArray(value.runs);

/** The proofs file's text (undefined: no file) as { proofs, withdrawn? }: only sound entries, none when it can't be read. */
export const parseProofs = (text) => {
  try {
    const { proofs, withdrawn } = JSON.parse(text ?? "{}") ?? {};
    return { proofs: Array.isArray(proofs) ? proofs.filter(isProof) : [], ...(withdrawn ? { withdrawn } : {}) };
  } catch {
    return { proofs: [] };
  }
};

const isPass = (run) => run?.result === "pass";

/**
 * A proof as recorded. `single` and each of `runs` and `suite`: { result, exit, seconds, log }. `suite`: the big tests' run
 * beside the full checks, null when the project names none; its failure takes nothing from the full checks'.
 */
export const proofRecord = ({ at, commit, builders, command, suiteCommand, single, runs, suite, lowestFreeMemoryBytes, highestLoad }) => ({
  at: at.toISOString(),
  commit,
  builders,
  commandHash: commandHash(command),
  suiteCommandHash: suiteCommand === null ? null : commandHash(suiteCommand),
  passed: isPass(single) && runs.length === builders && runs.every(isPass),
  single,
  runs,
  suite,
  lowestFreeMemoryBytes,
  highestLoad,
});

/**
 * The proofs with a new one: it replaces the one of its number; failed, those above it too: the VM can't do more than what
 * it just failed. One whose single run failed tried nothing together: it takes back no proof that passed. Proofs of
 * another command are dropped. A withdrawal is over with a proof that passed.
 */
export const withProof = ({ proofs, withdrawn }, proof) => {
  const isUntried = proof.single !== null && !isPass(proof.single);
  const isReplaced = (other) => {
    if (proof.passed) return other.builders === proof.builders;
    return isUntried ? other.builders === proof.builders && !other.passed : other.builders >= proof.builders;
  };
  const kept = proofs.filter((other) => other.commandHash === proof.commandHash && !isReplaced(other));
  const isStillProven = kept.some((other) => other.builders === proof.builders);
  return { proofs: isStillProven ? kept : [...kept, proof], ...(withdrawn && !proof.passed ? { withdrawn } : {}) };
};

/** DIR-D25: from when (ms) a full check may contradict the proofs: the last one that passed. -Infinity with none. */
export const provenSince = ({ proofs }) => Math.max(...proofs.filter((proof) => proof.passed).map((proof) => Date.parse(proof.at)));

/** DIR-D25: no proof any more, and why. */
export const withdrawnProof = ({ at, commit, reason }) => ({ proofs: [], withdrawn: { at: at.toISOString(), commit, reason } });

/**
 * DIR-R16: how many builders may run: { builders, asked, proven, suiteBeside }. `proven`: the highest number whose full
 * checks all passed for the present command, 1 with none. `suiteBeside`: whether the present big tests passed beside at
 * least that many builders.
 */
export const buildersAllowed = ({ proofs }, { maxConcurrentTasks: asked, fullCheckCommand, suiteCommand }) => {
  const valid = fullCheckCommand === null ? [] : proofs.filter((proof) => proof.passed && proof.commandHash === commandHash(fullCheckCommand));
  const proven = Math.max(1, ...valid.map((proof) => proof.builders));
  const builders = Math.min(asked, proven);
  const suiteBeside = Boolean(suiteCommand) && valid.some((proof) => proof.builders >= builders && isPass(proof.suite) && proof.suiteCommandHash === commandHash(suiteCommand));
  return { builders, asked, proven, suiteBeside };
};

const countOf = (builders) => `${builders} builder${builders === 1 ? "" : "s"}`;

/** DIR-R16: what the status and the log say of the builders. */
export const buildersText = ({ builders, asked, proven, suiteBeside }, { suiteCommand, withdrawn } = {}) => {
  const why = withdrawn ? ` (the proof was withdrawn at ${withdrawn.at}: ${withdrawn.reason})` : "";
  const suite = suiteCommand && builders > 1 && !suiteBeside ? `; the big tests keep their turn between tasks: no proof of ${countOf(builders)} had them beside` : "";
  return `${countOf(builders)}: ${asked} asked, ${proven} proven${why}${suite}`;
};

const runText = (run) => `${run.seconds} s${isPass(run) ? "" : ` (failed, its log: ${run.log})`}`;

/** What is said of a finished proof: each run's time beside a single run's, so the owner sees what the pace costs. */
export const proofText = ({ builders, passed, single, runs, suite, lowestFreeMemoryBytes, highestLoad }) => {
  const name = `${builders} full checks at once`;
  if (!isPass(single)) return `${name} not tried: one alone fails (${single.seconds} s, its log: ${single.log})`;
  const parts = [
    `${name} ${passed ? "passed" : "failed"}: ${runs.map(runText).join(", ")}`,
    ...(suite === null ? [] : [`the big tests beside them: ${runText(suite)}`]),
    `one alone: ${runText(single)}`,
    `lowest free memory ${(lowestFreeMemoryBytes / 2 ** 30).toFixed(1)} GiB, highest load ${highestLoad.toFixed(1)}`,
  ];
  return parts.join("; ");
};
