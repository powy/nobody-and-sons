import { test } from "node:test";
import assert from "node:assert/strict";
import { defaultGoals, goalsPath } from "./director-goals.mjs";

test("VM-R12: the director's goals live in the VM at ~/director/<project>/goals.md (VM-D8)", () => {
  assert.equal(goalsPath("shop"), "/home/agent/director/shop/goals.md");
});

test("VM-R12: the default names the project, says it is the user's, and holds no goal: the director has nothing to start", () => {
  const text = defaultGoals("shop");
  assert.match(text, /^# Goals: shop\n/);
  assert.match(text, /yours/i);
  assert.match(text, /^## Goals, in priority order$/m);
  assert.match(text, /^## This project's rules$/m);
  // The director reads the raw file, comments included: no goal and no example goal in the Goals section.
  const goalsSection = text.split(/^## This project's rules$/m)[0].split(/^## Goals, in priority order$/m)[1] ?? "";
  assert.ok(goalsSection.trim().length > 0, "the Goals section comes before the rules");
  assert.doesNotMatch(goalsSection, /^\s*(\d+[.)]|[-*+])\s/m, "no goal or example goal, comments included: the director reads the raw file");
  const visible = text.replace(/<!--[\s\S]*?-->/g, "");
  assert.match(visible, /no goal yet/i);
  assert.ok(text.endsWith("\n"));
});
