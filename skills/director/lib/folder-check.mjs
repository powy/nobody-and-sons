// The checks of a roadmap folder before it reaches a director (spec docs/specs/CUT-cut-and-review-once.md, CUT-R11): its
// roadmap.md and settings.json read with the loop's own parsers, its chains as the loop builds them, and the sections of
// its cuts/. Pure: director-check.mjs reads the files.
import { OPTIONS, parseRoadmap } from "./roadmap.mjs";
import { parseSettings } from "./settings.mjs";
import { chainsOf, orderOf, parentOf } from "./turns.mjs";

/**
 * The items that don't stack on the item before them in their chain: the loop would start them from another branch than
 * the chain's last one. An item stacking on one further down, or in a cycle, has none before it.
 */
const chainProblems = (chains, order) =>
  chains.flatMap((chain) =>
    chain.flatMap((item, index) => {
      const parent = parentOf(item, order);
      const previous = chain[index - 1]?.id;
      if (parent === undefined || parent === previous) return [];
      const instead = previous === undefined ? "which doesn't come before it in a chain" : `but the item before it in its chain is ${previous}`;
      return [`roadmap.md: ${item.id} stacks on ${parent} (the last of its after items in the file), ${instead}`];
    }));

/** A problem as one line: JSON's own message quotes the file, its line breaks included. */
export const oneLine = (problem) => problem.replace(/\s*[\r\n]\s*/g, " ");

const BYTE_ORDER_MARK = "\uFEFF";
const MARK_PROBLEM = "starts with a byte order mark, which hides its first line: save it as UTF-8 without one";

/**
 * The roadmap as the loop's parser reads it, or { ok: false, error }. The parser takes for prose, silently, a line that
 * ends in \r or follows a byte order mark: refused here, never corrected, since the loop would read the file as it is.
 */
const readRoadmap = ({ text, error }) => {
  if (text === undefined) return { ok: false, error: error ?? "not in the folder" };
  if (text.startsWith(BYTE_ORDER_MARK)) return { ok: false, error: MARK_PROBLEM };
  if (text.includes("\r")) return { ok: false, error: "has Windows line endings, whose lines the loop does not read: save it with \\n alone" };
  return parseRoadmap(text);
};

const COMPARED = ["title", ...OPTIONS];

/** What differs between two parsed items. CUT-Q19: a merged id that left an `after`, or joined it, changes nothing. */
const changedParts = (before, now, merged) => {
  const comparable = (item) => ({ ...item, after: item.after.filter((id) => !merged.has(id)) });
  const [old, current] = [comparable(before), comparable(now)];
  return COMPARED.filter((key) => JSON.stringify(old[key]) !== JSON.stringify(current[key]));
};

/**
 * CUT-R11, CUT-D23: the sent roadmap beside the director's own (`live`), each { text } or { error }: a problem for each
 * item of `live` that is `started` (a set of ids), not `merged` (another), and changed or gone; `removed`, the other
 * items gone ({ id, title, merged }, CUT-Q10). A `live` that is absent holds no item; one that can't be read whole is a
 * problem, since nothing can be compared; a `sent` one is checkFolder's to refuse.
 */
export const compareRoadmaps = ({ sent, live, started, merged }) => {
  const before = live.text === undefined && live.error === undefined ? { ok: true, items: [] } : readRoadmap(live);
  if (!before.ok) return { problems: [`the director's roadmap.md: ${before.error} (its started items can't be compared)`], removed: [] };
  const now = readRoadmap(sent);
  if (!now.ok) return { problems: [], removed: [] };
  const sentItems = new Map(now.items.filter((item) => !item.stop).map((item) => [item.id, item]));
  const work = before.items.filter((item) => !item.stop);
  const isHeld = ({ id }) => started.has(id) && !merged.has(id);
  const problems = work.filter(isHeld).flatMap((item) => {
    if (!sentItems.has(item.id)) return [`roadmap.md: ${item.id} is already started and is not in the sent roadmap`];
    const changed = changedParts(item, sentItems.get(item.id), merged);
    return changed.length > 0 ? [`roadmap.md: ${item.id} is already started and differs from the director's roadmap (${changed.join(", ")})`] : [];
  });
  const removed = work.filter((item) => !sentItems.has(item.id) && !isHeld(item)).map(({ id, title }) => ({ id, title, merged: merged.has(id) }));
  return { problems, removed };
};

/** Why a file of cuts/ can't be read whole, or undefined. */
const cutProblem = ({ text, error }) => error ?? (text.startsWith(BYTE_ORDER_MARK) ? MARK_PROBLEM : undefined);

/**
 * CUT-Q5: the sections of a file of cuts/, its headings: { heading, place }. The contract's form is `## <item id>`
 * exactly, so the looser headings of a review document (headingOf, review.mjs) are not taken.
 */
const sectionsOf = ({ name, text }) =>
  text.split("\n").flatMap((line, index) => (line.startsWith("## ") ? [{ heading: line.slice(3).trim(), place: `${name} line ${index + 1}` }] : []));

/** The items with two sections or more, and the sections naming no item. `ids` has every item's id. */
const sectionProblems = (sections, ids) => {
  const placesOf = Map.groupBy(sections.filter(({ heading }) => ids.has(heading)), ({ heading }) => heading);
  return [
    ...[...placesOf].filter(([, found]) => found.length > 1).map(([id, found]) => `cuts/: ${id} has ${found.length} sections: ${found.map(({ place }) => place).join(", ")}`),
    ...sections.filter(({ heading }) => !ids.has(heading)).map(({ heading, place }) => `${place}: "${heading}" names no item of roadmap.md`),
  ];
};

/**
 * CUT-R11: every problem of a roadmap folder, one line each, and its counts ({ items, chains, stops }, null when the
 * roadmap can't be read). Each file is { text } (undefined: absent) or { error } (it could not be read); `cuts` lists
 * those of cuts/, each with its `name`. parseRoadmap stops at its first refusal, and the checks on chains and sections
 * need its items.
 */
export const checkFolder = ({ roadmap, settings, cuts }) => {
  const parsed = readRoadmap(roadmap);
  const parsedSettings = parseSettings(settings.text);
  const work = parsed.ok ? parsed.items.filter((item) => !item.stop) : [];
  const order = orderOf(work);
  const chains = chainsOf(work);
  const problems = [
    ...(parsed.ok ? chainProblems(chains, order) : [`roadmap.md: ${parsed.error} (its chains and the sections of cuts/ are not checked)`]),
    ...(settings.error === undefined ? [] : [`settings.json: ${settings.error}`]),
    ...(parsedSettings.ok ? [] : parsedSettings.problems.map((problem) => `settings.json: ${problem}`)),
    ...cuts.filter(cutProblem).map((file) => `${file.name}: ${cutProblem(file)}`),
    ...(parsed.ok ? sectionProblems(cuts.filter(({ text }) => text !== undefined).flatMap(sectionsOf), order) : []),
  ];
  return {
    problems: problems.map(oneLine),
    counts: parsed.ok ? { items: work.length, chains: chains.length, stops: parsed.items.length - work.length } : null,
  };
};
