// Unit tests of the nbs report command line.
import { test } from "node:test";
import assert from "node:assert/strict";
import { USAGE, parseCommandLine } from "./nbs-plan.mjs";

const refusal = (...args) => {
  const parsed = parseCommandLine(args);
  assert.equal(parsed.ok, false, `accepted: ${args.join(" ")}`);
  return parsed.error;
};

test("nbs report times takes a project, --since and --json", () => {
  assert.deepEqual(parseCommandLine(["report", "times", "shop"]), { ok: true, help: false, command: "report", action: "times", target: "shop", since: null, json: false, host: undefined, dryRun: false });
  const parsed = parseCommandLine(["report", "times", "shop", "--since", "2026-12-20", "--json", "--host", "box"]);
  assert.deepEqual([parsed.since, parsed.json, parsed.host], ["2026-12-20", true, "box"]);
  assert.match(USAGE, /^ {2}report times <project> \[--since <date>\] \[--json\] /m);
});

test("nbs report refuses a missing action or project, one argument too many, and a dry run", () => {
  assert.match(refusal("report"), /nbs report expects times/);
  assert.match(refusal("report", "shop"), /nbs report expects times/);
  assert.match(refusal("report", "times"), /expects a project name/);
  assert.match(refusal("report", "times", "shop", "cart"), /unexpected argument: cart/);
  assert.match(refusal("report", "times", "shop", "--dry-run"), /has no --dry-run: it changes nothing by itself/);
});

test("--since expects a day of the calendar", () => {
  for (const since of ["yesterday", "2026-02-30", "2026-13-01", "2026-12-20T08:00:00Z", ""]) assert.match(refusal("report", "times", "shop", "--since", since), /--since expects a day/, since);
});

test("--since is refused for every other command, --json for every other but nbs pr --check", () => {
  assert.match(refusal("start", "shop", "--since", "2026-12-20"), /--since is only for nbs report times/);
  assert.match(refusal("review", "prepare", "shop", "--json"), /--json is only for nbs report times/);
});
