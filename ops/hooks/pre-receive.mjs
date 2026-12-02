#!/usr/bin/env node
// pre-receive hook of the factory's bare repos (HOST-R9).
// Installed by ops/add-project.mjs as <root>/<project>.git/hooks/pre-receive, with its first line
// replaced by the factory's Node (ADR-0004). It must stay a single file with no imports outside node:.
//
// Git runs it once per push, as `factory`, before updating any ref. Stdin holds one line per ref:
// "<old sha> <new sha> <ref>". A non-zero exit refuses the whole push, and stderr reaches the pusher.
// receive.denyDeletes and receive.denyNonFastForwards are set on the repo as a second layer (HOST-D1).
import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Branch types accepted from the VMs: the Conventional-Commit types of CONTRIBUTING.md. */
export const BRANCH_TYPES = ["feat", "fix", "refactor", "perf", "test", "docs", "build", "ci", "chore", "revert"];

const ALLOWED_BRANCH = new RegExp(`^refs/heads/(${BRANCH_TYPES.join("|")})/[a-z0-9][a-z0-9.-]*$`);
const ALL_ZEROS = /^0+$/;

/**
 * Why Git must refuse one ref update, or null when it is allowed.
 * @param {{ref: string, oldSha: string, newSha: string}} update one line of the hook's input
 * @param {(older: string, newer: string) => boolean} isAncestor true when `older` is an ancestor of `newer`
 * @returns {string|null} a message naming the ref and the rule it breaks
 */
export const refusal = ({ ref, oldSha, newSha }, isAncestor) => {
  if (ref === "refs/heads/main") return `${ref}: main only changes through a merged PR on GitHub`;
  if (ref.startsWith("refs/tags/")) return `${ref}: tags are not accepted (suggest one in your report)`;
  if (!ALLOWED_BRANCH.test(ref))
    return `${ref}: only branches named refs/heads/<type>/<slug> are accepted (type: ${BRANCH_TYPES.join(", ")}; slug: lowercase letters, digits, dots and dashes)`;
  if (ALL_ZEROS.test(newSha)) return `${ref}: deleting a branch is not allowed`;
  if (!ALL_ZEROS.test(oldSha) && !isAncestor(oldSha, newSha))
    return `${ref}: rewriting history is not allowed (merge main into your branch instead of rebasing)`;
  return null;
};

/** The refusal messages for a whole push; empty when every update is allowed. */
export const refusals = (updates, isAncestor) => updates.map((update) => refusal(update, isAncestor)).filter(Boolean);

/** Parses the hook's stdin into updates. */
export const parseUpdates = (input) =>
  input
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => {
      const [oldSha, newSha, ref] = line.trim().split(/\s+/);
      return { oldSha, newSha, ref };
    });

const gitIsAncestor = (older, newer) => {
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", older, newer], { stdio: "ignore" });
    return true;
  } catch {
    return false; // exit 1: not an ancestor; any other failure also refuses, which is the safe side
  }
};

const runAsHook = () => {
  const reasons = refusals(parseUpdates(readFileSync(0, "utf8")), gitIsAncestor);
  reasons.forEach((reason) => process.stderr.write(`factory: refused: ${reason}\n`));
  process.exitCode = reasons.length ? 1 : 0;
};

const isRunDirectly = process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url);
if (isRunDirectly) runAsHook();
