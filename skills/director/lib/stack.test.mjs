import { test } from "node:test";
import assert from "node:assert/strict";
import { parseNameStatus, specStatus, specWaits } from "./stack.mjs";

const onMain = (statuses) => (path) => statuses[path];

test("REV-R6: a branch adding a spec is never a base", () => {
  assert.equal(specWaits([{ status: "A", path: "docs/specs/PAY-payments.md" }], onMain({})), true);
});

test("REV-R6: a branch changing a spec whose Status is draft on main is never a base", () => {
  assert.equal(specWaits([{ status: "M", path: "docs/specs/PAY-payments.md" }], onMain({ "docs/specs/PAY-payments.md": "draft" })), true);
  assert.equal(specWaits([{ status: "M", path: "docs/specs/PAY-payments.md" }], onMain({ "docs/specs/PAY-payments.md": "Draft (open questions)" })), true);
});

test("REV-R6: a slice branch that only edits an approved spec (its Slices table) can be a base; so can a branch touching no spec", () => {
  assert.equal(specWaits([{ status: "M", path: "docs/specs/PAY-payments.md" }, { status: "A", path: "src/pay.js" }], onMain({ "docs/specs/PAY-payments.md": "approved" })), false);
  assert.equal(specWaits([{ status: "A", path: "src/pay.js" }, { status: "A", path: "docs/reports/PAY/S1_x.md" }], onMain({})), false);
  assert.equal(specWaits([], onMain({})), false);
});

test("REV-R6: the spec template and files outside docs/specs/ don't count; a spec in a subfolder does", () => {
  assert.equal(specWaits([{ status: "A", path: "docs/specs/_template.md" }], onMain({})), false);
  assert.equal(specWaits([{ status: "A", path: "docs/specs-old/X.md" }], onMain({})), false);
  assert.equal(specWaits([{ status: "A", path: "docs/specs/pay/PAY-payments.md" }], onMain({})), true);
});

test("REV-R6: a spec's Status header, as docs/specs/_template.md writes it", () => {
  assert.equal(specStatus("# PAY: Payments\n\nScope: pay\nStatus: draft\n"), "draft");
  assert.equal(specStatus("# X\nStatus:   approved (S0 merged)  \n"), "approved (S0 merged)");
  assert.equal(specStatus("# X\nno header\n"), undefined);
});

test("REV-R6 (gate): a spec renamed into docs/specs/ counts as added; a spec the branch deletes doesn't make it wait", () => {
  assert.equal(specWaits([{ status: "R100", path: "docs/specs/PAY-payments.md" }], onMain({})), true);
  assert.equal(specWaits([{ status: "D", path: "docs/specs/OLD-old.md" }], onMain({ "docs/specs/OLD-old.md": "draft" })), false);
});

test("REV-R6 (review): git's name-status lines, a rename taking its new path", () => {
  assert.deepEqual(parseNameStatus("A\tdocs/specs/PAY-payments.md\nR100\tdocs/old.md\tdocs/specs/X.md\nM\tdocs/specs/Y.md\n"), [
    { status: "A", path: "docs/specs/PAY-payments.md" },
    { status: "R100", path: "docs/specs/X.md" },
    { status: "M", path: "docs/specs/Y.md" },
  ]);
  assert.deepEqual(parseNameStatus(""), []);
});
