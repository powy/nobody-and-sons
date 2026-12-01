import { test } from "node:test";
import assert from "node:assert/strict";
import { refusal, refusals, parseUpdates, BRANCH_TYPES } from "./pre-receive.mjs";

const ZERO = "0".repeat(40);
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const always = () => true;
const never = () => false;

const update = (ref, { oldSha = ZERO, newSha = NEW } = {}) => ({ ref, oldSha, newSha });

test("HOST-R9: accepts the creation of a branch of each Conventional-Commit type", () => {
  for (const type of BRANCH_TYPES) {
    assert.equal(refusal(update(`refs/heads/${type}/12-full-refund`), never), null, type);
  }
});

test("HOST-R9: accepts a fast-forward of an allowed branch", () => {
  assert.equal(refusal(update("refs/heads/feat/scheduler", { oldSha: OLD }), always), null);
});

test("HOST-R9: accepts slugs with digits, dots and dashes", () => {
  assert.equal(refusal(update("refs/heads/fix/node-24.1-update"), never), null);
});

test("HOST-R9: refuses main, with the ref and the rule in the message", () => {
  const reason = refusal(update("refs/heads/main", { oldSha: OLD }), always);
  assert.match(reason, /refs\/heads\/main/);
  assert.match(reason, /main/);
});

test("HOST-R9: refuses a branch outside the allowed types", () => {
  for (const ref of ["refs/heads/feature/x", "refs/heads/wip", "refs/heads/master", "refs/heads/release/1.0"]) {
    assert.match(refusal(update(ref), never), /<type>\/<slug>/, ref);
  }
});

test("HOST-R9: refuses slugs that are empty, nested, uppercase or start with a dot or dash", () => {
  for (const ref of ["refs/heads/feat/", "refs/heads/feat/a/b", "refs/heads/feat/Scheduler", "refs/heads/feat/.x", "refs/heads/feat/-x", "refs/heads/feat/a_b"]) {
    assert.match(refusal(update(ref), never), /<type>\/<slug>/, ref);
  }
});

test("HOST-R9: refuses tags (HOST-Q5)", () => {
  assert.match(refusal(update("refs/tags/v1.0"), never), /tag/);
});

test("HOST-R9: refuses other refs (notes, remotes)", () => {
  assert.match(refusal(update("refs/notes/commits"), never), /refs\/notes\/commits/);
});

test("HOST-R9: refuses a deletion, even of an allowed branch", () => {
  assert.match(refusal(update("refs/heads/feat/x", { oldSha: OLD, newSha: ZERO }), always), /delet/);
});

test("HOST-R9: refuses a history rewrite of an allowed branch", () => {
  assert.match(refusal(update("refs/heads/feat/x", { oldSha: OLD }), never), /history/);
});

test("HOST-R9: the ancestry check is asked old → new", () => {
  const asked = [];
  refusal(update("refs/heads/feat/x", { oldSha: OLD }), (older, newer) => asked.push([older, newer]) && true);
  assert.deepEqual(asked, [[OLD, NEW]]);
});

test("HOST-R9: one refused ref is reported among accepted ones", () => {
  const reasons = refusals([update("refs/heads/feat/ok"), update("refs/heads/main", { oldSha: OLD })], always);
  assert.equal(reasons.length, 1);
  assert.match(reasons[0], /refs\/heads\/main/);
});

test("HOST-R9: parses Git's pre-receive input, one update per line", () => {
  const input = `${OLD} ${NEW} refs/heads/feat/x\n${ZERO} ${NEW} refs/heads/fix/y\n`;
  assert.deepEqual(parseUpdates(input), [
    { oldSha: OLD, newSha: NEW, ref: "refs/heads/feat/x" },
    { oldSha: ZERO, newSha: NEW, ref: "refs/heads/fix/y" },
  ]);
});

test("HOST-R9: accepts SHA-256 object names (64 zeros for a creation)", () => {
  const zero64 = "0".repeat(64);
  assert.equal(refusal({ ref: "refs/heads/feat/x", oldSha: zero64, newSha: "c".repeat(64) }, never), null);
  assert.match(refusal({ ref: "refs/heads/feat/x", oldSha: "c".repeat(64), newSha: zero64 }, always), /delet/);
});
