import { test } from "node:test";
import assert from "node:assert/strict";
import { olderApprovals, parseApprovedSpecs, parseNameStatus, sameSpecForASlice, specStatus, specWaits } from "./stack.mjs";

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

const BLOB = "0123456789abcdef0123456789abcdef01234567";
const LATER = "89abcdef0123456789abcdef0123456789abcdef";
const PAY = "docs/specs/PAY-payments.md";

test("REV-R6: approved-specs holds one `<blob id> <path>` a line; none without the file; blank lines don't count", () => {
  assert.deepEqual(parseApprovedSpecs(undefined), { approvals: [], malformed: [] });
  assert.deepEqual(parseApprovedSpecs(`${BLOB} ${PAY}\n\n${LATER}  docs/specs/pay/My spec.md \r\n`), {
    approvals: [
      { blob: BLOB, path: PAY },
      { blob: LATER, path: "docs/specs/pay/My spec.md" },
    ],
    malformed: [],
  });
  assert.equal(parseApprovedSpecs(`${BLOB}${BLOB.slice(0, 24)} ${PAY}`).approvals.length, 1, "a SHA-256 repository's id");
});

test("REV-R6: a malformed line of approved-specs is given with its number and approves nothing; the others count", () => {
  const lines = [PAY, `${BLOB} ${PAY}`, BLOB, `${BLOB.slice(0, 12)} ${PAY}`, `${BLOB} src/pay.js`, `${PAY} ${BLOB}`];
  const { approvals, malformed } = parseApprovedSpecs(lines.join("\n"));
  assert.deepEqual(approvals, [{ blob: BLOB, path: PAY }]);
  assert.deepEqual(malformed, [1, 3, 4, 5, 6].map((number) => ({ number, text: lines[number - 1] })));
});

test("REV-R6: an approved spec no longer waits, added or still draft on main; another spec of the branch still does", () => {
  const added = [{ status: "A", path: PAY }];
  const approved = (path) => path === PAY;
  assert.equal(specWaits(added, onMain({}), approved), false);
  assert.equal(specWaits([{ status: "M", path: PAY }], onMain({ [PAY]: "draft" }), approved), false);
  assert.equal(specWaits([...added, { status: "A", path: "docs/specs/REF-refunds.md" }], onMain({}), approved), true);
  assert.equal(specWaits(added, onMain({}), () => false), true);
});

test("REV-R6: the specs approved at an older version are those that wait although their path has an approval", () => {
  const changes = [{ status: "A", path: PAY }, { status: "A", path: "docs/specs/REF-refunds.md" }];
  const approvals = [{ blob: BLOB, path: PAY }];
  assert.deepEqual(olderApprovals(changes, onMain({}), () => false, approvals), [PAY], "the other one was never approved");
  assert.deepEqual(olderApprovals(changes, onMain({}), (path) => path === PAY, approvals), []);
  assert.deepEqual(olderApprovals([{ status: "M", path: PAY }], onMain({ [PAY]: "approved" }), () => false, approvals), [], "a spec that doesn't wait");
});

const spec = ({ status = "draft", rule = "Refunds stop at 100.", behavior = "Pay by card", pr = "", report = "", state = "todo", more = "" } = {}) =>
  `# PAY: Payments

Scope: pay
Status: ${status}

- PAY-R1: ${rule}

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| PAY-S1 | ${behavior} | PAY-R1 | yes | ${pr} | ${report} | ${state} |
${more}
| Requirement | Status |
|---|---|
| PAY-R1 | unit |
`;

test("REV-R6: a slice's own edit (the Status header, its row's PR, Report and Status) keeps the approved version", () => {
  assert.equal(sameSpecForASlice(spec(), spec()), true);
  assert.equal(sameSpecForASlice(spec(), spec({ status: "slices in progress", pr: "#12", report: "[report](../reports/PAY/S1.md)", state: "in review" })), true);
  const piped = "Rename `prepare\\|push`";
  assert.equal(sameSpecForASlice(spec({ behavior: piped }), spec({ behavior: piped, pr: "#12", state: "merged" })), true, "an escaped pipe is not a cell's end");
});

test("REV-R6: any other change is another version: a requirement, a slice's behavior, a slice added, another table's Status", () => {
  assert.equal(sameSpecForASlice(spec(), spec({ rule: "Refunds have no limit." })), false);
  assert.equal(sameSpecForASlice(spec(), spec({ behavior: "Pay by card or cash" })), false);
  assert.equal(sameSpecForASlice(spec(), spec({ more: "| PAY-S2 | Refunds | PAY-R1 | yes | | | todo |\n" })), false);
  assert.equal(sameSpecForASlice(spec(), spec().replace("| PAY-R1 | unit |", "| PAY-R1 | none |")), false);
  assert.equal(sameSpecForASlice(spec(), `${spec()}Status: refunds are free\n`), false, "only the header's Status line");
});
