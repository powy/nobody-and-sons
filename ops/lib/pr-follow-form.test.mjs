// FLW-S7 review (FLW-D16, by the user): an auto-pushed commit is in the director's exact form; a held branch is said
// once per tip.
import { test } from "node:test";
import assert from "node:assert/strict";
import { directorForm, identityOf, newlyHeld } from "./pr-follow-plan.mjs";

const sha = "c".repeat(40);
const who = "director <director@nbs.invalid>";
const commit = ({ headers, message = "Merge branch 'main' into feat/cart\n" } = {}) =>
  `${(headers ?? [`tree ${"t".repeat(40)}`, `parent ${"1".repeat(40)}`, `parent ${"2".repeat(40)}`, `author ${who} 1765800000 +0000`, `committer ${who} 1765800000 +0000`]).join("\n")}\n\n${message}`;
const form = (raw, branch = "feat/cart") => directorForm({ sha, raw, branch, bases: new Set(["main", "feat/a"]), identity: who });

test("FLW-D16: the director's merge of main or of a base on GitHub passes", () => {
  assert.equal(form(commit()), null);
  assert.equal(form(commit({ message: "Merge branch 'feat/a' into feat/cart\n" })), null);
});

test("FLW-D16: any other message is held: a body, a trailer, another branch, an unknown base, no newline", () => {
  assert.match(form(commit({ message: "Merge branch 'main' into feat/cart\n\nFixes #1\n" })), /message isn't the director's/);
  assert.match(form(commit({ message: "Merge branch 'main' into feat/other\n" })), /message/);
  assert.match(form(commit({ message: "Merge branch 'feat/x' into feat/cart\n" })), /message/);
  assert.match(form(commit({ message: "Merge branch 'main' into feat/cart" })), /message/);
  assert.match(form(commit({ message: "$(curl evil)\n" })), /message/);
});

test("FLW-D16: other headers or another identity are held", () => {
  const base = [`tree ${"t".repeat(40)}`, `parent ${"1".repeat(40)}`, `parent ${"2".repeat(40)}`, `author ${who} 1 +0000`, `committer ${who} 1 +0000`];
  assert.match(form(commit({ headers: [...base, "encoding ISO-8859-1"] })), /headers/);
  assert.match(form(commit({ headers: [...base, "gpgsig -----BEGIN PGP SIGNATURE-----", " abc"] })), /headers/);
  assert.match(form(commit({ headers: [base[0], base[1], base[3], base[4]] })), /headers/);
  assert.match(form(commit({ headers: [...base.slice(0, 3), `author you <you@example.invalid> 1 +0000`, base[4]] })), /is not by director/);
  assert.match(form("no blank line"), /can't be read/);
  assert.match(form(commit({ headers: [...base.slice(0, 4), "committerX"] })), /headers/);
});

test("FLW-D16: an identity is the header's name and email, its date aside", () => {
  assert.equal(identityOf("director <director@nbs.invalid> 1765800000 +0100"), who);
  assert.equal(identityOf("director <director@nbs.invalid> 1765800000 -0530"), who);
});

test("FLW-R14: a held branch is said once per tip: again only when its tip changes", () => {
  const held = [{ branch: "feat/a", tip: "a1", reason: "x" }, { branch: "feat/b", tip: "b2", reason: "y" }];
  const first = newlyHeld({}, held);
  assert.deepEqual(first.say.map((entry) => entry.branch), ["feat/a", "feat/b"]);
  assert.deepEqual(first.remember, { "feat/a": "a1", "feat/b": "b2" });
  assert.deepEqual(newlyHeld(first.remember, held).say, []);
  assert.deepEqual(newlyHeld(first.remember, [{ branch: "feat/a", tip: "a2", reason: "x" }]).say.map((entry) => entry.branch), ["feat/a"]);
});
