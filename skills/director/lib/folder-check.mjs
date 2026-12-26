// The checks of a roadmap folder before it reaches a director (spec docs/specs/CUT-cut-and-review-once.md, CUT-R11): its
// roadmap.md and settings.json read with the loop's own parsers, its chains as the loop builds them, and the sections of
// its cuts/. Pure: director-check.mjs reads the files.
import { parseRoadmap } from "./roadmap.mjs";
import { parseSettings } from "./settings.mjs";
import { chainsOf, parentOf } from "./turns.mjs";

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

/** CUT-Q5: the sections of a file of cuts/, its `## ` headings: { heading, place }. */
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
  const parsed = roadmap.text === undefined ? { ok: false, error: roadmap.error ?? "not in the folder" } : parseRoadmap(roadmap.text);
  const parsedSettings = parseSettings(settings.text);
  const work = parsed.ok ? parsed.items.filter((item) => !item.stop) : [];
  const order = new Map(work.map((item, index) => [item.id, index]));
  const chains = chainsOf(work);
  const problems = [
    ...(parsed.ok ? chainProblems(chains, order) : [`roadmap.md: ${parsed.error} (its chains and the sections of cuts/ are not checked)`]),
    ...(settings.error === undefined ? [] : [`settings.json: ${settings.error}`]),
    ...(parsedSettings.ok ? [] : parsedSettings.problems.map((problem) => `settings.json: ${problem}`)),
    ...cuts.filter(({ text }) => text === undefined).map(({ name, error }) => `${name}: ${error ?? "a link to nothing"}`),
    ...(parsed.ok ? sectionProblems(cuts.filter(({ text }) => text !== undefined).flatMap(sectionsOf), order) : []),
  ];
  return {
    // One line each: JSON's own message quotes the file, its line breaks included.
    problems: problems.map((problem) => problem.replace(/\s*[\r\n]\s*/g, " ")),
    counts: parsed.ok ? { items: work.length, chains: chains.length, stops: parsed.items.length - work.length } : null,
  };
};
