import { test } from "node:test";
import assert from "node:assert/strict";
import { checkFolder } from "./folder-check.mjs";

const ROADMAP = "- a: First\n- b: Second\n  - after: a\n- stop: meeting\n- c: Third\n";
const cut = (text, name = "cuts/one.md") => ({ name, text });
const check = ({ roadmap = ROADMAP, settings, cuts = [] } = {}) =>
  checkFolder({ roadmap: { text: roadmap }, settings: { text: settings }, cuts });
const problems = (folder) => check(folder).problems;

test("CUT-R11: a folder with two problems gets both listed", () => {
  const found = problems({ settings: '{"keepGoing": "yes"}', cuts: [cut("## z\n")] });
  assert.equal(found.length, 2, found.join("\n"));
  assert.match(found[0], /^settings\.json: keepGoing must be/);
  assert.match(found[1], /^cuts\/one\.md line 1: .*"z"/);
});

test("CUT-R11: a clean folder has no problem, and its items, chains and stop lines are counted", () => {
  const cuts = [cut("# The cut\n\n## a\n\n### a detail\n\n## b\n"), cut("## c\n", "cuts/two.md")];
  assert.deepEqual(check({ settings: '{"keepGoing": true}', cuts }), { problems: [], counts: { items: 3, chains: 2, stops: 1 } });
  assert.deepEqual(problems(), [], "settings.json and cuts/ may be absent, and an item may have no section");
});

test("CUT-R11: a roadmap that doesn't parse gives its one refusal beside every problem of settings.json", () => {
  const found = problems({ roadmap: "- a: First\n  - colour: red\n- Bad: Second\n", settings: '{"keepGoing": "yes", "nope": 1, "quota": {"weekPercent": 200}}', cuts: [cut("## z\n")] });
  assert.equal(found.length, 4, found.join("\n"));
  assert.match(found[0], /^roadmap\.md: line 2: unknown option colour/);
  assert.match(found[0], /cuts\/.*not checked/, "said: what could not be checked");
  assert.match(found[1], /^settings\.json: keepGoing/);
  assert.match(found[2], /^settings\.json: unknown key nope/);
  assert.match(found[3], /^settings\.json: quota\.weekPercent/);
});

test("CUT-R11: settings that are no JSON object, and an after naming no item, are refused as the loop refuses them", () => {
  assert.match(problems({ settings: "{" })[0], /^settings\.json: not valid JSON/);
  const broken = problems({ settings: '{\n  "keepGoing": yes; \n}\n' });
  assert.equal(broken.length, 1, broken.join("\n"));
  assert.doesNotMatch(broken[0], /\n/, "one line, though Node's message quotes the file");
  assert.match(problems({ settings: "[]" })[0], /^settings\.json: .*JSON object/);
  assert.match(problems({ settings: '{"quota": 3}' })[0], /^settings\.json: quota must be an object/);
  assert.match(problems({ roadmap: "- a: First\n  - after: nowhere\n" })[0], /^roadmap\.md: line 2: after names nowhere/);
});

test("CUT-R11: an item stacking on another chain's middle is a problem that names it, its base and the item before it", () => {
  const found = problems({ roadmap: "- a: A\n- b: B\n  - after: a\n- c: C\n  - after: a\n" });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^roadmap\.md: c stacks on a\b.*\bb\b/);
});

test("CUT-R11: the item stacked on is the last after in the file's order, whatever the order of the option", () => {
  const roadmap = (after) => `- a: A\n- x: X\n- b: B\n  - after: a\n- c: C\n  - after: ${after}\n`;
  assert.deepEqual(problems({ roadmap: roadmap("b, x") }), []);
  assert.deepEqual(problems({ roadmap: roadmap("x, b") }), []);
  assert.match(problems({ roadmap: roadmap("a, x") + "- d: D\n  - after: x\n" })[0], /d stacks on x\b.*\bc\b/);
});

test("CUT-R11: an item stacking on one further down, or on one that waits for it, has no item before it", () => {
  assert.match(problems({ roadmap: "- a: A\n  - after: b\n- b: B\n" })[0], /^roadmap\.md: a stacks on b\b/);
  assert.equal(problems({ roadmap: "- a: A\n  - after: b\n- b: B\n  - after: a\n" }).length, 2);
});

test("CUT-R11: an item with two sections, in one file or in two, is one problem that gives each place", () => {
  assert.deepEqual(problems({ cuts: [cut("## a\n\n## a\n")] }), ["cuts/: a has 2 sections: cuts/one.md line 1, cuts/one.md line 3"]);
  assert.deepEqual(problems({ cuts: [cut("## a\n"), cut("\n## a\n", "cuts/two.md")] }), ["cuts/: a has 2 sections: cuts/one.md line 1, cuts/two.md line 2"]);
});

test("CUT-R11: a section naming no item is a problem: an id that only starts like one, a stop line, a title", () => {
  for (const heading of ["ab", "a: First", "stop", "Notes", "A"]) {
    const found = problems({ cuts: [cut(`## ${heading}\n`)] });
    assert.equal(found.length, 1, heading);
    assert.ok(found[0].includes(`"${heading}"`), found[0]);
  }
  assert.deepEqual(problems({ cuts: [cut("## a  \r\n### z\n# z\n##z\n")] }), [], "spaces after the id; other levels are no section");
});

test("CUT-R11: Windows line endings or a byte order mark, which hide items from the loop, are the roadmap's one refusal", () => {
  for (const roadmap of ["- a: A\r\n- b: B\r\n", "- a: A\r\n  - areas: x\r\n"]) {
    const found = problems({ roadmap, cuts: [cut("## a\n")] });
    assert.equal(found.length, 1, found.join("\n"));
    assert.match(found[0], /^roadmap\.md: .*line endings/);
  }
  const found = problems({ roadmap: "\uFEFF- a: A\n- b: B\n", cuts: [cut("## a\n")] });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^roadmap\.md: .*byte order mark/);
});

test("CUT-R11: a byte order mark that hides a section on the first line of a file of cuts/ is a problem", () => {
  const found = problems({ cuts: [cut("\uFEFF## a\n")] });
  assert.equal(found.length, 1, found.join("\n"));
  assert.match(found[0], /^cuts\/one\.md: .*byte order mark/);
});

test("CUT-R11: a file that could not be read, or no roadmap.md, is a problem beside the others", () => {
  const found = checkFolder({ roadmap: {}, settings: { error: "EACCES" }, cuts: [{ name: "cuts/old", error: "EISDIR" }] }).problems;
  assert.equal(found.length, 3, found.join("\n"));
  assert.match(found[0], /^roadmap\.md: .*not in the folder/);
  assert.equal(found[1], "settings.json: EACCES");
  assert.equal(found[2], "cuts/old: EISDIR");
  assert.equal(checkFolder({ roadmap: { error: "EACCES" }, settings: {}, cuts: [] }).problems.length, 1);
});
