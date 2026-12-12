import { test } from "node:test";
import assert from "node:assert/strict";
import { parseRoadmap } from "./roadmap.mjs";

const ok = (text) => {
  const result = parseRoadmap(text);
  assert.equal(result.ok, true, result.error);
  return result.items;
};
const refused = (text, pattern) => {
  const result = parseRoadmap(text);
  assert.equal(result.ok, false, text);
  assert.match(result.error, pattern);
};

test("DIR-R4: items in the user's order, with their options; headings, prose and blank lines ignored", () => {
  const items = ok(`# Roadmap of shop

Some prose the user wrote.
- login: Log in with a magic link
  - branch: feat/magic-login
  - areas: src/auth, src/users
- users: The users' page
  - after: login

- fix-typo: Fix the footer's typo
  - branch: fix/footer-typo
`);
  assert.deepEqual(items, [
    { id: "login", title: "Log in with a magic link", branch: "feat/magic-login", after: [], areas: ["src/auth", "src/users"] },
    { id: "users", title: "The users' page", branch: "feat/users", after: ["login"], areas: [] },
    { id: "fix-typo", title: "Fix the footer's typo", branch: "fix/footer-typo", after: [], areas: [] },
  ]);
});

test("DIR-R15: a stop item, with or without a reason, keeps its place", () => {
  const items = ok("- a: First\n- stop: meeting on Monday\n- b: Second\n- stop\n");
  assert.deepEqual(items.map((item) => (item.stop ? `stop(${item.reason})` : item.id)), ["a", "stop(meeting on Monday)", "b", "stop()"]);
});

test("DIR-R4: an empty file, or one with no item, is an empty roadmap", () => {
  assert.deepEqual(ok(""), []);
  assert.deepEqual(ok("# Roadmap\n\nNothing yet.\n"), []);
});

test("DIR-R4: a typo stops the loop and names the line, never reorders the work", () => {
  refused("- a: First\n- a: Again\n", /line 2.*duplicate.*a/);
  refused("- a: First\n  - colour: red\n", /line 2.*unknown option.*colour/);
  refused("- a: First\n  - after: nowhere\n", /line 2.*after.*nowhere/);
  refused("- a: First\n  - branch: main\n", /line 2.*branch/);
  refused("- a: First\n  - branch: feat/Has Spaces\n", /line 2.*branch/);
  refused("- a: First\n  - branch: wip/thing\n", /line 2.*branch.*feat/);
  assert.equal(ok("- a: First\n  - branch: revert/x\n")[0].branch, "revert/x");
  refused("- Bad_Id: First\n", /line 1.*id/);
  refused("- a\n", /line 1/);
  refused("  - after: a\n", /line 1.*option.*no item/);
  refused(`- ${"x".repeat(64)}: Too long\n`, /line 1.*id/);
});

test("DIR-R4, DIR-D23: an id is a kit report's summary: single dashes between letters and digits, none at the ends", () => {
  for (const id of ["a--b", "fix-", "-a"]) refused(`- ${id}: First\n`, new RegExp(`line 1.*not an id: ${id}`));
  assert.deepEqual(ok(`- a-b: First\n- s2: Second\n- ${"x".repeat(63)}: Long\n`).map((item) => item.id.length), [3, 2, 63]);
});

test("DIR-R4: an item may wait for one further down (the order is the user's), never for itself", () => {
  assert.deepEqual(ok("- a: First\n  - after: b\n- b: Second\n")[0].after, ["b"]);
  refused("- a: First\n  - after: a\n", /line 2.*itself/);
});

test("DIR-S4: an item's goal option is kept with it, only when given; twice is an error", () => {
  const parsed = parseRoadmap("- a: First\n  - goal: Ship the shop\n- b: Second\n");
  assert.equal(parsed.ok, true);
  assert.equal(parsed.items[0].goal, "Ship the shop");
  assert.equal("goal" in parsed.items[1], false);
  const twice = parseRoadmap("- a: First\n  - goal: One\n  - goal: Two\n");
  assert.equal(twice.ok, false);
  assert.match(twice.error, /^line 3: .*goal/);
});
