// The title and description nbs pr --retitle gives an open pull request (spec docs/specs/SND-send-without-typing.md,
// SND-R10): whether they change anything, how they are shown, and what moved since. Pure: pr-retitle-io.ts acts.
import { entryDifferences, mainDifferences, short, thenAndNow } from "./pr-approve-plan.ts";
import { DESCRIPTION_LINES, descriptionLines } from "./pr-batch-plan.mjs";
import { PLACES } from "./pr-check-plan.ts";
import type { HeadPlace } from "./pr-check-plan.ts";
import { titleTypeNote } from "./pr-plan.mjs";
import { shownValue } from "./pr-problems-plan.ts";
import type { GitHubPullRequest, PlanEntry, RetitledBranch, RetitlePlan } from "./pr-send-plan.ts";
import { oneLine } from "./review-report-plan.mjs";

// SND-D19: GitHub's editor writes CRLF, and a last blank line shows nowhere: neither is a change worth an edit.
const comparable = (description: string): string => description.replaceAll("\r\n", "\n").trimEnd();

/** SND-R10: whether the pull request already has the texts its branch gives. */
export const changesNothing = ({ title, description, replaces }: RetitledBranch): boolean =>
  title === replaces.title && comparable(description) === comparable(replaces.description);

const titleLines = ({ title, replaces }: RetitledBranch): string[] =>
  title === replaces.title ? [`  title, unchanged: ${oneLine(title)}`] : [`  title on GitHub: ${oneLine(replaces.title)}`, `  title from the branch: ${oneLine(title)}`];

/** One description under its name, its first lines only (PRM-D20). */
const namedDescription = (name: string, description: string): string[] => {
  const lines = descriptionLines(description);
  return lines.length ? [`  description ${name}:`, ...lines] : [`  description ${name}: none`];
};

/** The first lines of a description as they are shown, without the count of those left out, which is no text. */
const shownRows = (description: string): string[] => descriptionLines(description).slice(0, DESCRIPTION_LINES);

/** The line that says where two descriptions first differ past what is shown of them; none when all of it shows. */
const hiddenDifference = (then: string, now: string): string[] => {
  const [before, after] = [then.split("\n"), now.split("\n")];
  const [rowsBefore, rowsAfter] = [shownRows(then), shownRows(now)];
  const longer = after.length > before.length ? after : before;
  // Rows that are the same, or that neither text shows (undefined), of lines that aren't.
  const hidden = longer.findIndex((_, index) => before[index] !== after[index] && rowsBefore[index] === rowsAfter[index]);
  if (hidden === -1) return [];
  if (rowsBefore.join("\n") === rowsAfter.join("\n")) return [`  they differ only past what is shown, first on line ${hidden + 1}`];
  return [`  they also differ past what is shown, first on line ${hidden + 1}: the plan --prepare writes holds both whole`];
};

const bothDescriptions = ({ description, replaces }: RetitledBranch): string[] => {
  const [then, now] = [comparable(replaces.description), comparable(description)];
  if (then === now) return ["  description, unchanged"];
  return [...namedDescription("on GitHub", then), ...namedDescription("from the branch", now), ...hiddenDifference(then, now)];
};

/** SND-R10: the line of a pull request whose commits aren't those the texts were read at; none when they are. */
const placeLines = (number: number, place: HeadPlace): string[] => {
  if (place === "same") return [];
  if (place === "behind") return [`  #${number} is behind the mailbox's tip: the text from the branch may speak of commits GitHub doesn't have yet`];
  return [`  #${number} isn't at the mailbox's tip, where the text from the branch was read: ${PLACES[place]}`];
};

/**
 * SND-R10: what the one question is asked about, and what --prepare shows: both titles, both descriptions, and where the
 * pull request's head stands against the mailbox's tip (place).
 */
export const retitleLines = (project: string, planned: RetitledBranch, place: HeadPlace): string[] => {
  const { branch, base, title, pullRequest } = planned;
  const typeNote = titleTypeNote(branch, title);
  return [
    `nbs pr ${project}: the title and description of pull request #${pullRequest.number} (${branch} → ${base}), on GitHub and from the branch:`,
    ...titleLines(planned),
    ...(typeNote === null ? [] : [`  ${typeNote}`]),
    ...bothDescriptions(planned),
    ...placeLines(pullRequest.number, place),
  ];
};

/**
 * SND-R10: how the pull request GitHub holds now differs from the one shown, one line each; none: it may be edited. Exact,
 * the head included: an edit made on GitHub is never overwritten unseen. The base too: the texts were read against it.
 * now: null when none is open.
 */
export const shownDifferences = ({ branch, base, pullRequest: then, replaces }: RetitledBranch, now: GitHubPullRequest | null): string[] => {
  if (now === null) return [`${branch}'s pull request #${then.number} is no longer open`];
  if (now.number !== then.number) return [`${branch}'s open pull request changed ${thenAndNow(`#${then.number}`, `#${now.number}`)}`];
  return [
    ...(now.head === then.head ? [] : [`${branch}'s pull request #${now.number} moved ${thenAndNow(short(then.head), short(now.head))}`]),
    ...(now.base === base ? [] : [`${branch}'s pull request #${now.number} goes against another base ${thenAndNow(base, shownValue(now.base))}`]),
    ...(now.title === replaces.title ? [] : [`${branch}'s title on GitHub is now: ${shownValue(now.title)}`]),
    ...(now.description === replaces.description ? [] : [`${branch}'s description on GitHub changed`]),
  ];
};

/**
 * SND-R10, SND-R7: everything that differs from what a retitle's plan showed. The branch's checks and the work in its VM
 * aren't compared: they warn about sending commits, and a retitle sends none (SND-D19).
 */
export const retitleDifferences = (plan: RetitlePlan, { main, entry, github }: { main: string | null; entry: PlanEntry; github: GitHubPullRequest }): string[] => {
  const [planned] = plan.branches;
  // The entry's base is the pull request's own: entryDifferences says it, so it isn't said again.
  return [...mainDifferences(plan, main), ...entryDifferences(planned, entry), ...shownDifferences(planned, { ...github, base: planned.base })];
};
