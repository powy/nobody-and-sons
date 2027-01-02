// nbs pr with a batch of branches (spec docs/specs/PRM-pr-and-meetings.md, PRM-D15, by: user, 2026-12-08; PRM-D16):
// each branch's base and the order, and the lines shown before the one approval. Pure.
import { titleTypeNote } from "./pr-plan.mjs";

/**
 * PRM-D16: the base of each branch (the nearest branch of the batch its tip descends from, else main) and the order
 * (bases first, otherwise as given). A branch built on a mailbox branch left out of the batch is refused, unless that
 * branch is given as sent (PRM-D21: its PR is open): it is then a base like the batch's, and never in the order.
 * SND-R1: {order, refused}: every branch's own errors, never the first of the batch alone; the order holds the
 * branches whose base is known. A branch in neither (built on two at one commit) has no single base for now.
 * @param {Array<{name: string, ancestors: string[], outside?: string[], sent?: boolean}>} branches ancestors: the
 *   branches of the list its tip strictly descends from (none of them in main); outside: such branches of the mailbox
 *   not in the list (given for the batch's own branches only); sent: left out of the batch, its PR open
 */
export const batchOrder = (branches) => {
  const byName = new Map(branches.map((branch) => [branch.name, branch]));
  const leftOut = (branch) => Boolean(branch.outside?.length);
  // Two branches that each descend from the other are at the same commit.
  const twinsOf = (branch) => branch.ancestors.filter((name) => byName.get(name)?.ancestors.includes(branch.name));
  // The nearest ancestor is the one that itself descends from all the others: the one with the most ancestors.
  const nearestOf = (branch) => branch.ancestors.map((name) => byName.get(name)).sort((a, b) => b.ancestors.length - a.ancestors.length)[0];
  const sameCommit = (names) => `${names.slice(0, -1).join(", ")} and ${names.at(-1)} are at the same commit: send one of them`;

  const leftOutError = (branch) => {
    if (!leftOut(branch)) return null;
    const names = branch.outside.join(", ");
    return `${branch.name} is built on ${names}, not in the batch and with no open PR on GitHub: add ${names} to it (its PR goes first), then run again`;
  };
  const sameCommitError = (branch) => {
    const twins = twinsOf(branch);
    // PRM-D21: one of the two is a base already sent: the other has nothing of its own to send.
    const sent = twins.find((name) => byName.get(name).sent);
    if (sent) return `${branch.name} has no commit of its own over ${sent}, whose PR is open: nothing to send; leave ${branch.name} out`;
    if (twins.length) return sameCommit([branch.name, ...twins]);
    // Two sent bases at one commit: nobody named them, so it is said under the branch built on them.
    const nearest = nearestOf(branch);
    const bases = nearest ? [nearest.name, ...twinsOf(nearest)] : [];
    return bases.length > 1 && bases.every((name) => byName.get(name).sent) ? sameCommit(bases) : null;
  };
  // The ancestors must be one chain (each built on the next): else there is no single base. Not said of a branch built
  // on one left out: that one may join the two.
  const forkedError = (branch) => {
    const nearest = nearestOf(branch);
    const forked = !leftOut(branch) && nearest && branch.ancestors.some((name) => name !== nearest.name && !nearest.ancestors.includes(name));
    return forked ? `${branch.name} is built on ${branch.ancestors.join(" and ")}, neither built on the other: no single base for its PR; send them apart` : null;
  };

  const own = branches.filter((branch) => !branch.sent);
  const refused = own.flatMap((branch) => [leftOutError(branch), sameCommitError(branch) ?? forkedError(branch)].filter(Boolean).map((error) => ({ name: branch.name, error })));
  const based = own.filter((branch) => {
    const nearest = nearestOf(branch);
    return !refused.some(({ name }) => name === branch.name) && !(nearest && twinsOf(nearest).length);
  });
  const placed = new Set();
  const order = [];
  while (order.length < based.length) {
    // An ancestor without a base is in no order: nothing waits for it.
    const next = based.find((branch) => !placed.has(branch.name) && branch.ancestors.every((name) => placed.has(name) || !based.includes(byName.get(name))));
    placed.add(next.name);
    order.push({ name: next.name, base: nearestOf(next)?.name ?? "main" });
  }
  return { order, refused };
};

// PRM-D20: the description shown under each branch's title, cut so the list stays one screen: 12 lines, each at most
// 200 characters (review: one long line of the VM's must not fill the terminal).
export const DESCRIPTION_LINES = 12;
const DESCRIPTION_WIDTH = 200;

/** PRM-D20: a description as approval lines: indented, its first 12 lines, each cut, the rest counted; none without one. */
export const descriptionLines = (body) => {
  if (typeof body !== "string" || body.trim() === "") return [];
  const lines = body.replace(/\n+$/, "").split("\n");
  const rest = lines.length - DESCRIPTION_LINES;
  const shown = lines.slice(0, DESCRIPTION_LINES).map((line) => `     ${line.length > DESCRIPTION_WIDTH ? `${line.slice(0, DESCRIPTION_WIDTH)}…` : line}`);
  return [...shown, ...(rest > 0 ? [`     … ${rest} more line${rest === 1 ? "" : "s"}`] : [])];
};

/** SND-R8: the line under a branch whose title has another type; none when they are the same. */
const typeLines = ({ name, title }) => {
  const note = titleTypeNote(name, title);
  return note === null ? [] : [`     ${note}`];
};

/**
 * PRM-D15, PRM-D20: what the one question is asked about: every branch to send, numbered in order, with its base
 * and title, and under it the types when they differ (SND-R8) and the description its new PR gets (none for a PR
 * already open: nothing new is sent to it); those already in main. SND-R6: --prepare shows these lines, without a question.
 * PRM-D21: a base left out of the batch is named with its open PR (basePr). SND-R3, SND-R5: noteLines, what is said of
 * the branches' checks, or of the choice of --ready, last.
 * @param {Array<{name: string, base?: string, basePr?: number, title?: string, nothing?: boolean, openPr?: number, body?: string}>} entries in order
 */
export const sendLines = (project, entries, noteLines = []) => {
  const sending = entries.filter((entry) => !entry.nothing);
  return [
    `nbs pr ${project}: to GitHub, in this order (each pushed, then its PR opened against its base, or its open PR updated):`,
    ...sending.flatMap((entry, index) => [`  ${index + 1}. ${entry.name} → ${entry.base}${entry.basePr ? ` (PR #${entry.basePr} open)` : ""}: ${entry.title}${entry.openPr ? ` (PR #${entry.openPr} open: its new commits added)` : ""}`, ...typeLines(entry), ...(entry.openPr ? [] : descriptionLines(entry.body))]),
    ...entries.filter((entry) => entry.nothing).map((entry) => `  ${entry.name}: already in main, nothing to send`),
    ...noteLines,
  ];
};

/** PRM-D15: sendLines, then the one question (the only line ending with "?"). */
export const approvalLines = (project, entries, noteLines = []) => {
  const count = entries.filter((entry) => !entry.nothing).length;
  return [...sendLines(project, entries, noteLines), `Push these ${count} branch${count === 1 ? "" : "es"} to GitHub and open their PRs, yes or no?`];
};

/** PRM-D15: the user's answer: only y or yes approves (spaces and case ignored). */
export const approved = (answer) => typeof answer === "string" && /^(y|yes)$/i.test(answer.trim());

/** PRM-D15: no terminal to ask on: not approved, said so; null with one. */
export const terminalRefusal = (hasTerminal) => (hasTerminal ? null : "nbs pr asks its approval on a terminal: none here, so nothing was pushed");
