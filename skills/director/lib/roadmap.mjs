// The director's roadmap (spec docs/specs/DIR-director.md, DIR-R4, DIR-R15, contract "roadmap.md"): the user's
// ordered list of items in ~/director/<project>/roadmap.md, parsed by the loop. A typo stops the loop with its line:
// it must never reorder the work silently.

const ITEM = /^- (.*)$/;
const OPTION = /^ {2}- ([a-z]+): (.*)$/;
const ITEM_HEAD = /^([^:\s]+)(?::\s*(.*))?$/;
// DIR-D23: an id is also the summary of its kit report's task ID, so it follows the kit's rule: lowercase letters and
// digits, single dashes between them, at most 63 characters (checked apart: no lookahead in the pattern).
const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_MAX = 63;
// The types the mailbox's gate accepts (ops/hooks/pre-receive.mjs, BRANCH_TYPES): copied, since this runs in the VM.
const BRANCH_TYPES = ["feat", "fix", "refactor", "perf", "test", "docs", "build", "ci", "chore", "revert"];
const BRANCH = new RegExp(`^(${BRANCH_TYPES.join("|")})/[a-z0-9][a-z0-9.-]*$`);
/** DIR-R4: the options an item may have, each a field of the parsed item. */
export const OPTIONS = ["branch", "goal", "after", "areas"];

const list = (value) => value.split(",").map((part) => part.trim()).filter(Boolean);

/** One line's meaning: an item, an option of the item above, or nothing (prose); a problem as { error }. */
const readLine = (line) => {
  const option = line.match(OPTION);
  if (option) return { option: option[1], value: option[2].trim() };
  if (/^ {2}- /.test(line)) return { error: "not an option: write `  - <key>: <value>`" };
  const item = line.match(ITEM);
  if (!item) return {};
  const head = item[1].trim().match(ITEM_HEAD);
  if (head?.[1] === "stop") return { stop: true, reason: (head[2] ?? "").trim() };
  if (!head || head[2] === undefined || head[2].trim() === "") return { error: "an item is `- <id>: <title>`" };
  if (head[1].length > ID_MAX || !ID.test(head[1])) return { error: `not an id: ${head[1]} (lowercase letters and digits, single dashes between them, at most ${ID_MAX})` };
  return { item: { id: head[1], title: head[2].trim(), branch: `feat/${head[1]}`, after: [], areas: [] } };
};

/** The item with one more option, or { error }. */
const withOption = (item, key, value) => {
  if (!OPTIONS.includes(key)) return { error: `unknown option ${key} (${OPTIONS.join(", ")})` };
  // S4: the goal the item serves, any text, once.
  if (key === "goal") return "goal" in item ? { error: "goal given twice" } : { item: { ...item, goal: value } };
  if (key === "branch") {
    return BRANCH.test(value)
      ? { item: { ...item, branch: value } }
      : { error: `branch must be <type>/<slug> (type: ${BRANCH_TYPES.join(", ")}; slug: lowercase letters, digits, dots and dashes), not ${value}` };
  }
  return { item: { ...item, [key]: [...item[key], ...list(value)] } };
};

/**
 * DIR-R4: the items of roadmap.md in order: { id, title, branch, after, areas } or { stop: true, reason }.
 * Returns { ok: true, items } or { ok: false, error } naming the line at fault.
 */
export const parseRoadmap = (text) => {
  const items = [];
  const lineOf = new Map();
  for (const [index, line] of text.split("\n").entries()) {
    const at = `line ${index + 1}`;
    const read = readLine(line);
    if (read.error) return { ok: false, error: `${at}: ${read.error}` };
    if (read.option) {
      const last = items.at(-1);
      if (!last || last.stop) return { ok: false, error: `${at}: an option under no item` };
      const changed = withOption(last, read.option, read.value);
      if (changed.error) return { ok: false, error: `${at}: ${changed.error}` };
      items[items.length - 1] = changed.item;
      if (read.option === "after") lineOf.set(`${last.id}/after`, index + 1);
    } else if (read.stop) {
      items.push({ stop: true, reason: read.reason });
    } else if (read.item) {
      if (lineOf.has(read.item.id)) return { ok: false, error: `${at}: duplicate id ${read.item.id} (line ${lineOf.get(read.item.id)})` };
      lineOf.set(read.item.id, index + 1);
      items.push(read.item);
    }
  }
  for (const item of items.filter((candidate) => !candidate.stop)) {
    const at = `line ${lineOf.get(`${item.id}/after`)}`;
    if (item.after.includes(item.id)) return { ok: false, error: `${at}: ${item.id} can't wait for itself` };
    const unknown = item.after.find((id) => !lineOf.has(id));
    if (unknown) return { ok: false, error: `${at}: after names ${unknown}, which is no item` };
  }
  return { ok: true, items };
};
