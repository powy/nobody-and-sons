// ROL-R18: nbs director pause|resume: the command line, the plans from the VM's state, and what nbs start says of a pause
// (specs docs/specs/ROL-builder-and-corrector.md, docs/specs/CMD-user-commands.md CMD-R22). Pure.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { VM_LAYER } from "./base-image-content.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction } from "./plan.mjs";
import { PAUSE_MODULE, parseVmProbe, planDirectorHost, planDirectorPauseVm, planDirectorResumeVm, planDirectorStartVm, planStartVm } from "./nbs-vm-plan.mjs";

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const SINCE = "2027-01-02T09:00:00Z";
const probe = (fields) =>
  parseVmProbe(Object.entries({ repo: "yes", goals: "yes", director: "yes", branch: "main", clean: "yes", service: "yes", "pause-known": "yes", ...fields }).map(([key, value]) => `${key}=${value}`).join("\n")).value;
const notesOf = (plan) => plan.notes.join("\n");

test("ROL-R18: parses nbs director pause|resume <project>, with --dry-run; neither takes a schedule", () => {
  for (const action of ["pause", "resume"]) {
    const parsed = parseCommandLine(["director", action, "shop", "--dry-run"]);
    assert.deepEqual([parsed.ok, parsed.action, parsed.target, parsed.dryRun], [true, action, "shop", true]);
    assert.match(parseCommandLine(["director", action, "shop", "--at", "10:00"]).error, /only for nbs director stop/);
    assert.match(parseCommandLine(["director", action]).error, /expects a project name/);
  }
});

test("ROL-R18: a VM that isn't running is refused for both: the pause is a file in the VM", () => {
  for (const action of ["pause", "resume"]) {
    assert.deepEqual(planDirectorHost({ project: shop, domainState: "running" }, action).actions.map(({ type }) => type), ["waitForSsh"]);
    for (const domainState of ["shut off", "paused"]) {
      const plan = planDirectorHost({ project: shop, domainState }, action);
      assert.match(plan.stops.join("\n"), new RegExp(`nbs-shop is not running \\(${domainState}\\)`));
      assert.deepEqual(plan.actions, []);
    }
  }
});

test("ROL-R18: the probe says since when it is paused, and whether the VM's loop knows a pause; an older answer reads as neither", () => {
  assert.deepEqual([probe({ "paused-at": SINCE }).pausedAt, probe({}).pauseKnown], [SINCE, true]);
  for (const fields of [{ "paused-at": "" }, {}, { "paused-at": "$(rm x)" }]) assert.equal("pausedAt" in probe(fields), false);
  assert.equal("pauseKnown" in probe({ "pause-known": "no" }), false);
  assert.equal("pauseKnown" in parseVmProbe("repo=yes\ngoals=yes\ndirector=yes\nbranch=main\nclean=yes\n").value, false);
});

test("ROL-R18: the pause writes its request, and its plan says what goes on and how to resume", () => {
  const plan = planDirectorPauseVm(shop, probe({}));
  assert.deepEqual([plan.stops, plan.actions.map(({ type }) => type)], [[], ["pauseDirector"]]);
  assert.match(plan.actions[0].script, /~\/director\/shop\/\.nbs-pause-requested/);
  assert.match(describeAction(plan.actions[0]), /pause the director in nbs-shop/);
  assert.match(notesOf(plan), /what runs.*ends/);
  assert.match(notesOf(plan), /nbs director resume shop/);
});

test("ROL-R18: a director that isn't running can be paused: it is, from its next start", () => {
  const plan = planDirectorPauseVm(shop, probe({ director: "no" }));
  assert.deepEqual(plan.actions.map(({ type }) => type), ["pauseDirector"]);
  assert.match(notesOf(plan), /no director running in nbs-shop/);
});

test("ROL-R18: already paused, or not paused: nothing to do, said", () => {
  const paused = planDirectorPauseVm(shop, probe({ "paused-at": SINCE }));
  assert.deepEqual([paused.stops, paused.actions], [[], []]);
  assert.match(notesOf(paused), /already paused since 2027-01-02T09:00:00Z/);
  const resumed = planDirectorResumeVm(shop, probe({}));
  assert.deepEqual([resumed.stops, resumed.actions], [[], []]);
  assert.match(notesOf(resumed), /not paused/);
});

test("ROL-R18: a VM whose loop is too old to know a pause is refused, naming provision-vm; a pause left there can still be removed", () => {
  const old = probe({ "pause-known": "no" });
  const plan = planDirectorPauseVm(shop, old);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.stops.join("\n"), /older than this command.*node ops\/provision-vm\.mjs shop/);
  assert.deepEqual(planDirectorResumeVm(shop, { ...old, pausedAt: SINCE }).actions.map(({ type }) => type), ["resumeDirector"]);
});

test("ROL-R18: the file by which the host knows that the loop takes a pause is one that provision-vm installs", () => {
  const installed = VM_LAYER.find(({ target }) => target === PAUSE_MODULE.replace(/^~/, "/home/agent"));
  assert.ok(installed, PAUSE_MODULE);
  assert.ok(existsSync(new URL(`../../${installed.source}`, import.meta.url)));
});

test("ROL-R18: a project with no checkout is refused, as for a start", () => {
  assert.match(planDirectorPauseVm(shop, probe({ repo: "no" })).stops.join("\n"), /no checkout ~\/shop/);
});

test("ROL-R18: resume removes the request; with no director running, it says how to start one", () => {
  const plan = planDirectorResumeVm(shop, probe({ "paused-at": SINCE }));
  assert.deepEqual(plan.actions.map(({ type }) => type), ["resumeDirector"]);
  assert.match(describeAction(plan.actions[0]), /resume the director in nbs-shop.*paused since 2027-01-02T09:00:00Z/);
  assert.doesNotMatch(notesOf(plan), /no director running/);
  assert.match(notesOf(planDirectorResumeVm(shop, probe({ director: "no", "paused-at": SINCE }))), /no director running in nbs-shop.*nbs director start shop/);
});

test("ROL-R18: nbs start and nbs director start say a pause and how to resume, and leave it as it is", () => {
  const plans = (fields) => [planStartVm(shop, probe({ director: "no", ...fields })), planStartVm(shop, probe(fields)), planDirectorStartVm(shop, probe({ director: "no", ...fields }))];
  for (const plan of plans({ "paused-at": SINCE })) {
    assert.match(notesOf(plan), /paused since 2027-01-02T09:00:00Z.*nbs director resume shop/);
    for (const { script } of plan.actions) assert.doesNotMatch(script, /nbs-pause-requested/);
  }
  for (const plan of plans({})) assert.doesNotMatch(notesOf(plan), /paused/);
});
