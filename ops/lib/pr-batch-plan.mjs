// nbs pr with a batch of branches (spec docs/specs/PRM-pr-and-meetings.md, PRM-D15, by: user, 2026-12-08; PRM-D16):
// each branch's base and the order, and the lines shown before the one approval. Pure.

/**
 * PRM-D16: the base of each branch (the nearest branch of the batch its tip descends from, else main) and the order
 * (bases first, otherwise as given). A branch built on a mailbox branch left out of the batch: {error}, unless that
 * branch is given as sent (PRM-D21: its PR is open): it is then a base like the batch's, and never in the order.
 * @param {Array<{name: string, ancestors: string[], outside?: string[], sent?: boolean}>} branches ancestors: the
 *   branches of the list its tip strictly descends from (none of them in main); outside: such branches of the mailbox
 *   not in the list (given for the batch's own branches only); sent: left out of the batch, its PR open
 */
export const batchOrder = (branches) => {
  const leftOut = branches.find((branch) => branch.outside?.length);
  if (leftOut) {
    const names = leftOut.outside.join(", ");
    return { error: `${leftOut.name} is built on ${names}, not in the batch and with no open PR on GitHub: add ${names} to it (its PR goes first), then run again` };
  }
  const same = branches.find((branch) => branch.ancestors.some((name) => branches.find((other) => other.name === name)?.ancestors.includes(branch.name)));
  if (same) {
    const other = same.ancestors.find((name) => branches.find((candidate) => candidate.name === name)?.ancestors.includes(same.name));
    // PRM-D21: one of the two is a base already sent: the other has nothing of its own to send.
    const pair = [same, branches.find((branch) => branch.name === other)];
    const base = pair.find((branch) => branch.sent);
    const own = pair.find((branch) => !branch.sent);
    if (base && own) return { error: `${own.name} has no commit of its own over ${base.name}, whose PR is open: nothing to send; leave ${own.name} out` };
    return { error: `${same.name} and ${other} are at the same commit: send one of them` };
  }
  const byName = new Map(branches.map((branch) => [branch.name, branch]));
  // The nearest ancestor is the one that itself descends from all the others: the one with the most ancestors.
  const baseOf = (branch) => branch.ancestors.map((name) => byName.get(name)).sort((a, b) => b.ancestors.length - a.ancestors.length)[0]?.name ?? "main";
  // The ancestors must be one chain (each built on the next): else there is no single base.
  const forked = branches.find((branch) => {
    const nearest = byName.get(baseOf(branch));
    return nearest && branch.ancestors.some((name) => name !== nearest.name && !nearest.ancestors.includes(name));
  });
  if (forked) return { error: `${forked.name} is built on ${forked.ancestors.join(" and ")}, neither built on the other: no single base for its PR; send them apart` };
  const placed = new Set();
  const order = [];
  while (placed.size < branches.length) {
    const next = branches.find((branch) => !placed.has(branch.name) && branch.ancestors.every((name) => placed.has(name)));
    placed.add(next.name);
    if (!next.sent) order.push({ name: next.name, base: baseOf(next) });
  }
  return { order };
};

// PRM-D20: the description shown under each branch's title, cut so the list stays one screen: 12 lines, each at most
// 200 characters (review: one long line of the VM's must not fill the terminal).
const DESCRIPTION_LINES = 12;
const DESCRIPTION_WIDTH = 200;

/** PRM-D20: a description as approval lines: indented, its first 12 lines, each cut, the rest counted; none without one. */
const descriptionLines = (body) => {
  if (typeof body !== "string" || body.trim() === "") return [];
  const lines = body.replace(/\n+$/, "").split("\n");
  const rest = lines.length - DESCRIPTION_LINES;
  const shown = lines.slice(0, DESCRIPTION_LINES).map((line) => `     ${line.length > DESCRIPTION_WIDTH ? `${line.slice(0, DESCRIPTION_WIDTH)}…` : line}`);
  return [...shown, ...(rest > 0 ? [`     … ${rest} more line${rest === 1 ? "" : "s"}`] : [])];
};

/**
 * PRM-D15, PRM-D20: the lines shown before the one question: every branch to send, numbered in order, with its base
 * and title, and under it the description its new PR gets (none for a PR already open: nothing new is sent to it);
 * those already in main; the question last (the only line ending with "?"). PRM-D21: a base left out of the batch is
 * named with its open PR (basePr).
 * @param {Array<{name: string, base?: string, basePr?: number, title?: string, nothing?: boolean, openPr?: number, body?: string}>} entries in order
 */
export const approvalLines = (project, entries) => {
  const sending = entries.filter((entry) => !entry.nothing);
  const count = `${sending.length} branch${sending.length === 1 ? "" : "es"}`;
  return [
    `nbs pr ${project}: to GitHub, in this order (each pushed, then its PR opened against its base, or its open PR updated):`,
    ...sending.flatMap((entry, index) => [`  ${index + 1}. ${entry.name} → ${entry.base}${entry.basePr ? ` (PR #${entry.basePr} open)` : ""}: ${entry.title}${entry.openPr ? ` (PR #${entry.openPr} open: its new commits added)` : ""}`, ...(entry.openPr ? [] : descriptionLines(entry.body))]),
    ...entries.filter((entry) => entry.nothing).map((entry) => `  ${entry.name}: already in main, nothing to send`),
    `Push these ${count} to GitHub and open their PRs, yes or no?`,
  ];
};

/** PRM-D15: the user's answer: only y or yes approves (spaces and case ignored). */
export const approved = (answer) => typeof answer === "string" && /^(y|yes)$/i.test(answer.trim());

/** PRM-D15: no terminal to ask on: not approved, said so; null with one. */
export const terminalRefusal = (hasTerminal) => (hasTerminal ? null : "nbs pr asks its approval on a terminal: none here, so nothing was pushed");
