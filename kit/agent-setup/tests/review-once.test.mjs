// Unit tests of the kit's review texts (spec docs/specs/CUT-cut-and-review-once.md, CUT-R5): the review skill, the
// arbiter and the risk reviewer as the kit ships them. They are instructions, so each rule is looked for as a sentence,
// in the section an agent reads it in; line breaks don't matter.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseAgent } from "../lib/install-plan.mjs";

const CORE = join(dirname(fileURLToPath(import.meta.url)), "..", "core");
const read = (...parts) => readFileSync(join(CORE, ...parts), "utf8").replace(/\r\n/g, "\n");
const flat = (text) => text.replace(/\s+/g, " ");
const section = (text, heading) => {
  const found = text.split(/^(?=## )/m).find((part) => part.startsWith(`## ${heading}\n`));
  assert.ok(found, `the section "${heading}"`);
  return flat(found);
};

const skill = read("skills", "review", "SKILL.md");
const arbiter = read("agents", "arbiter.md");
const risk = read("agents", "reviewer-risk.md");

test("CUT-R5: the review runs once per pull request, on its final code, whatever the diff's size", () => {
  assert.match(section(skill, "Before reviewing"), /once per pull request, on its final code/i);
  assert.match(parseAgent(skill).description, /once per pull request/i, "the description says it too");
  assert.doesNotMatch(skill, /if the diff is small/i);
});

test("CUT-R5: a retry, or a later correction, runs the reviews again on its final code", () => {
  const before = section(skill, "Before reviewing");
  assert.match(before, /a retry of the work, or a correction the user asks for after the review, runs the reviews again on its final code/i);
  assert.match(section(skill, "Review bundle"), /delete any `\.agent-review\/` left by an earlier run/i, "nothing of an earlier run is triaged");
});

test("CUT-R5: the three reviewers always run, in parallel, in fresh contexts, about the change only", () => {
  const reviewers = section(skill, "Parallel reviewers");
  assert.match(reviewers, /in parallel, each in a fresh context/i);
  assert.match(reviewers, /never the coder's reasoning/i);
  assert.match(reviewers, /each given the spec and diff only/i);
  assert.match(reviewers, /\*\*reviewer-risk:\*\* always, about the change only/i);
  for (const name of ["reviewer-correctness", "reviewer-design", "reviewer-risk"])
    assert.match(reviewers, new RegExp(`\\*\\*${name}:\\*\\* always[.,]`), name);
  assert.doesNotMatch(reviewers, /only if the diff/i);
});

test("CUT-R5, CUT-R6: the general review is spoken of only on condition that the prompt gives its command", () => {
  const reviewers = section(skill, "Parallel reviewers");
  assert.match(reviewers, /only when your prompt gives a command for it/i);
  assert.match(reviewers, /without one, nothing about it appears/i);
  assert.match(arbiter, /general review by another model, when there is one/i);
  assert.doesNotMatch(skill + arbiter, /general-review\.sh/);
});

test("CUT-R5, CUT-Q16: the arbiter gets every finding, minor ones included, once all the reviews have answered", () => {
  const triage = section(skill, "Triage");
  assert.match(triage, /once every review has answered/i);
  assert.match(triage, /every finding, minor ones included/i);
  assert.match(triage, /in one pass/i);
  assert.match(triage, /a rejection must cite evidence/i);
  assert.doesNotMatch(triage, /give the blocking findings/i);
});

test("CUT-R5: one round of corrections, a second only after a blocking fix in authentication, permissions or the database", () => {
  const corrections = section(skill, "Corrections");
  assert.match(corrections, /one round of corrections/i);
  assert.match(corrections, /second round only after a blocking fix in authentication, permissions or the database/i);
  assert.match(corrections.replace(/[`*]/g, ""), /give reviewer-risk, and any other reviewer that raised those findings/i);
  assert.match(corrections, /never a third/i);
  assert.match(corrections, /check skill in full mode once/i, "the full check after the last round stays");
  assert.doesNotMatch(skill, /3 rounds/i);
});

test("CUT-R5: the arbiter's own instructions triage every finding in one pass, a rejection with evidence", () => {
  const { body } = parseAgent(arbiter);
  const text = flat(body);
  assert.match(text, /for each finding, blocking or minor/i);
  assert.match(text, /in one pass/i);
  assert.match(text, /\*\*reject\*\* it only with evidence/i);
  assert.match(text, /neither touches nor affects[^.]*out of scope/i, "a finding outside the change is out of scope");
  assert.match(text, /table: ID, source, decision \(accept \/ downgrade \/ reject \/ verify\)/i);
  assert.doesNotMatch(text, /for each blocking finding/i);
});

test("CUT-R5: the risk reviewer reads every pull request, and its change only", () => {
  const { description, body } = parseAgent(risk);
  assert.match(description, /every pull request/i);
  assert.doesNotMatch(risk, /sensitive areas/i);
  const text = flat(body);
  assert.match(text, /what the diff adds or touches, and what reaches it/i);
  assert.match(text, /not an audit/i);
  assert.match(text, /neither touches nor affects[^.]*not a finding/i);
});
