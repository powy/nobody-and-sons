// REV-R6, REV-D16: nbs director approve-spec's command line, what a branch gives to approve, what is shown and said.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseApprovedSpecs } from "../../skills/director/lib/stack.mjs";
import { approvalLine, approvalQuestion, approvalsWritten, parseRawDiff, specApprovals, writeApprovalsScript } from "./approve-spec-plan.ts";
import { USAGE, parseCommandLine } from "./nbs-plan.mjs";

const BLOB = "a".repeat(40);
const OTHER = "b".repeat(40);
const NONE = "0".repeat(40);
const PAY = "docs/specs/PAY-payments.md";

test("REV-R6: nbs director approve-spec <project> <branch>, dry run and host as every command", () => {
  const parsed = parseCommandLine(["director", "approve-spec", "shop", "docs/pay-spec", "--dry-run", "--host", "h"]);
  assert.equal(parsed.ok, true, parsed.error);
  assert.deepEqual([parsed.command, parsed.action, parsed.target, parsed.branch, parsed.dryRun, parsed.host], ["director", "approve-spec", "shop", "docs/pay-spec", true, "h"]);
  assert.match(USAGE, /^ {2}director approve-spec <project> <branch> /m);
});

test("REV-R6: approve-spec takes one project and one branch, and no schedule; start and stop still take no branch", () => {
  assert.match(parseCommandLine(["director", "approve-spec"]).error, /nbs director approve-spec expects a project name/);
  assert.match(parseCommandLine(["director", "approve-spec", "shop"]).error, /nbs director approve-spec expects a branch/);
  assert.match(parseCommandLine(["director", "approve-spec", "shop", "docs/a", "docs/b"]).error, /unexpected argument: docs\/b/);
  assert.match(parseCommandLine(["director", "approve-spec", "shop", "docs/a", "--cancel"]).error, /only for nbs director stop/);
  assert.match(parseCommandLine(["director", "start", "shop", "docs/a"]).error, /unexpected argument: docs\/a/);
  assert.match(parseCommandLine(["director", "stop", "shop", "docs/a"]).error, /unexpected argument: docs\/a/);
  assert.equal("branch" in parseCommandLine(["director", "start", "shop"]), false);
});

test("REV-R6: git's raw diff gives each path with its status and its blob at the tip, unusual names as they are", () => {
  const raw = `:000000 100644 ${NONE} ${BLOB} A\0${PAY}\0:100644 000000 ${OTHER} ${NONE} D\0docs/a b\té.md\0`;
  assert.deepEqual(parseRawDiff(raw), [
    { status: "A", mode: "100644", blob: BLOB, path: PAY },
    { status: "D", mode: "000000", blob: NONE, path: "docs/a b\té.md" },
  ]);
  assert.deepEqual(parseRawDiff(""), []);
});

test("REV-R6: the specs a branch adds or changes are approved at their blob; its other docs, the template and a deleted spec are not", () => {
  const changes = [
    { status: "A", blob: BLOB, path: PAY },
    { status: "M", blob: OTHER, path: "docs/specs/CART-cart.md" },
    { status: "D", blob: NONE, path: "docs/specs/OLD-old.md" },
    { status: "M", blob: OTHER, path: "docs/specs/_template.md" },
    { status: "A", blob: OTHER, path: "docs/specs/flow.png" },
    { status: "A", blob: OTHER, path: "docs/adr/0031-pay.md" },
  ];
  assert.deepEqual(specApprovals("docs/pay-spec", changes), { approvals: [{ blob: BLOB, path: PAY }, { blob: OTHER, path: "docs/specs/CART-cart.md" }] });
});

test("REV-R6: a branch that changes a path outside docs/ is refused, naming it, a deletion or a look-alike folder included", () => {
  const spec = { status: "A", blob: BLOB, path: PAY };
  for (const outside of [{ status: "M", blob: OTHER, path: "ops/nbs.mjs" }, { status: "D", blob: NONE, path: "README.md" }, { status: "A", blob: OTHER, path: "docs-old/x.md" }]) {
    const { error, approvals } = specApprovals("feat/pay", [spec, outside]);
    assert.equal(approvals, undefined);
    assert.match(error, /feat\/pay changes .* outside docs\//);
    assert.ok(error.includes(outside.path), error);
  }
});

test("REV-R6: a branch with no spec to approve is refused", () => {
  for (const changes of [[], [{ status: "M", blob: BLOB, path: "docs/todo.md" }], [{ status: "D", blob: NONE, path: PAY }]]) {
    assert.match(specApprovals("docs/x", changes).error, /docs\/x adds or changes no spec/);
  }
});

test("REV-R6: a spec whose name can't be one line of approved-specs is refused, never written as two", () => {
  for (const name of ["a\nb", "a\rb", "a\u2028b", "a\u2029b", "a\ufffdb"]) {
    assert.match(specApprovals("docs/x", [{ status: "A", blob: BLOB, path: `docs/specs/${name}.md` }]).error, /name/, JSON.stringify(name));
  }
});

test("REV-R6: a spec that is a link or a submodule is refused: its id names no text the user read", () => {
  for (const mode of ["120000", "160000"]) {
    assert.match(specApprovals("docs/x", [{ status: "A", mode, blob: BLOB, path: PAY }]).error, /PAY-payments\.md is not a regular file/, mode);
  }
  assert.equal(specApprovals("docs/x", [{ status: "A", mode: "100755", blob: BLOB, path: PAY }]).error, undefined);
});

test("REV-R6: a line written is one the loop reads back as the same approval", () => {
  for (const approval of [{ blob: BLOB, path: PAY }, { blob: "c".repeat(64), path: "docs/specs/sub/été à deux.md" }]) {
    assert.deepEqual(parseApprovedSpecs(`${approvalLine(approval)}\n`), { approvals: [approval], malformed: [] });
  }
  // What the loop doesn't take for a spec is never offered.
  const refused = ["docs/specs/_template.md", "docs/specs/flow.png", "docs/adr/0031-pay.md"];
  for (const path of [...refused, "docs/specs/sub/_template.md"]) {
    assert.equal(parseApprovedSpecs(`${BLOB} ${path}`).approvals.length, 0, path);
    assert.match(specApprovals("docs/x", [{ status: "A", blob: BLOB, path }]).error, /no spec/, path);
  }
});

test("REV-R6: the question shows the branch, its commit and every line, and is the only line ending with a question mark", () => {
  const lines = approvalQuestion("shop", "docs/pay-spec", "d".repeat(40), [{ blob: BLOB, path: PAY }]);
  const text = lines.join("\n");
  for (const part of ["shop", "docs/pay-spec", "d".repeat(40), `${BLOB} ${PAY}`]) assert.ok(text.includes(part), part);
  assert.deepEqual(lines.filter((line) => line.endsWith("?")), [lines.at(-1)]);
});

test("REV-R6: the script holds each line as base64 only, and names the director's folder of the project", () => {
  const script = writeApprovalsScript("shop", [{ blob: BLOB, path: "docs/specs/$(touch x)'.md" }]);
  assert.match(script, /\/home\/agent\/director\/shop\/approved-specs/);
  assert.doesNotMatch(script, /touch x/);
  assert.doesNotMatch(script, /\bgit\b/);
});

test("REV-R6: what is said once written counts the lines added and those already there; without the script's last words nothing is said as written", () => {
  assert.match(approvalsWritten("nbs-approved-specs 2\n", 2), /2 lines added/);
  assert.match(approvalsWritten("a dotfile's greeting\nnbs-approved-specs 1\n", 3), /1 line added.*2 already there/);
  assert.match(approvalsWritten("nbs-approved-specs 0\n", 1), /already there.*nothing written/);
  for (const cut of ["", "a dotfile's greeting\n"]) assert.equal(approvalsWritten(cut, 1), null);
});
