// CMD-S6: nbs director stop --at|--cancel, the scheduled clean stop (spec docs/specs/CMD-user-commands.md, CMD-R13,
// CMD-R14's cancel).
import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction } from "./plan.mjs";
import {
  cleanStopScript,
  WRAP_UP_MINUTES,
  parseVmProbe,
  planDirectorCancelVm,
  planDirectorStartVm,
  planDirectorStopAtVm,
  planDirectorStopVm,
  planStartVm,
  planStopVm,
  scheduledStopFile,
  scheduledStopUnit,
  vmProbeScript,
} from "./nbs-vm-plan.mjs";

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const vm = (fields) => ({ repo: true, goals: true, director: true, branch: "main", clean: true, branches: [], stopAt: "", ...fields });
const AT = "Mon 2026-12-07 10:00:00 UTC";

test("CMD-R13: parses --at <time> and --cancel, only for nbs director stop, never both", () => {
  const at = parseCommandLine(["director", "stop", "shop", "--at", "2026-12-07 10:00"]);
  assert.deepEqual([at.ok, at.stopAt, at.cancel], [true, "2026-12-07 10:00", false]);
  const cancel = parseCommandLine(["director", "stop", "shop", "--cancel", "--dry-run"]);
  assert.deepEqual([cancel.ok, cancel.cancel, cancel.dryRun], [true, true, true]);
  assert.equal(parseCommandLine(["director", "stop", "shop", "--at", "10:00", "--cancel"]).ok, false);
  assert.equal(parseCommandLine(["director", "start", "shop", "--at", "10:00"]).ok, false);
  assert.equal(parseCommandLine(["stop", "shop", "--cancel"]).ok, false);
  assert.equal(parseCommandLine(["director", "stop", "shop", "--at", ""]).ok, false);
});

test("CMD-R13: a time with a quote or a shell character is refused on the host, before the VM", () => {
  for (const bad of ["10:00'; rm -rf ~", "10:00 $(id)", "`id`", "10:00\nx", "a".repeat(80)]) {
    assert.equal(parseCommandLine(["director", "stop", "shop", "--at", bad]).ok, false, bad);
  }
  for (const good of ["10:00", "2026-12-07 19:00 Asia/Seoul", "*-*-* 10:00:00", "Mon..Fri 18:30", "tomorrow"]) {
    assert.equal(parseCommandLine(["director", "stop", "shop", "--at", good]).ok, true, good);
  }
});

test("CMD-R13: the probe reads the pending scheduled stop (its next time, empty when none); an old VM's answer without it reads as none", () => {
  assert.match(vmProbeScript("shop"), /stop-at=.*nbs-director-stop-shop\.timer/);
  const base = "repo=yes\ngoals=yes\ndirector=yes\nbranch=main\nclean=yes\n";
  assert.equal(parseVmProbe(`${base}stop-at=${AT}\n`).value.stopAt, AT);
  assert.equal(parseVmProbe(`${base}stop-at=\n`).value.stopAt, "");
  assert.equal(parseVmProbe(base).value.stopAt ?? "", "", "none");
});

test("CMD-R13: --at schedules the clean stop as a system timer run as agent, the time checked in the VM first", () => {
  assert.equal(scheduledStopUnit("shop"), "nbs-director-stop-shop");
  const plan = planDirectorStopAtVm(shop, vm({}), "2026-12-07 10:00");
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["scheduleStop"]);
  const { script } = plan.actions[0];
  const at = (text) => script.indexOf(text);
  assert.ok(at("systemd-analyze calendar") >= 0 && at("systemd-analyze calendar") < at(scheduledStopFile("shop")), "checked before anything is written");
  assert.match(script, /sudo -n systemd-run --uid=agent --unit=nbs-director-stop-shop --on-calendar='2026-12-07 10:00'/);
  assert.ok(at("systemctl stop nbs-director-stop-shop.timer") < at("systemd-run"), "one already scheduled is replaced");
  assert.match(plan.notes.join("\n"), /nbs director stop shop --cancel/);
  assert.match(describeAction(plan.actions[0]), /nbs-shop.*2026-12-07 10:00/);
  assert.match(script, /Next elapse: never/, "a time that never comes is refused in the VM");
  for (const tool of ["sudo", "systemctl", "systemd-run", "systemd-analyze"]) assert.doesNotMatch(script, new RegExp(`/${tool}\\b`), `${tool} by its bare name (the stubs)`);
});

test("CMD-R13: the scheduled script is the same clean stop as nbs director stop", () => {
  const plan = planDirectorStopAtVm(shop, vm({}), "10:00");
  assert.equal(plan.actions[0].stopScript, cleanStopScript("shop", WRAP_UP_MINUTES * 60));
});

test("CMD-R13: a stop already scheduled is named when it is replaced; a director not running yet is said, the stop still scheduled", () => {
  assert.match(planDirectorStopAtVm(shop, vm({ stopAt: AT }), "11:00").notes.join("\n"), new RegExp(`replaces the one at ${AT}`));
  const idle = planDirectorStopAtVm(shop, vm({ director: false }), "11:00");
  assert.deepEqual(idle.actions.map((action) => action.type), ["scheduleStop"]);
  assert.match(idle.notes.join("\n"), /no director running in nbs-shop now/);
});

test("CMD-R13: --cancel removes the scheduled stop, or says there is none", () => {
  const plan = planDirectorCancelVm(shop, vm({ stopAt: AT }));
  assert.deepEqual(plan.actions.map((action) => action.type), ["cancelScheduledStop"]);
  assert.match(plan.actions[0].script, /sudo -n systemctl stop nbs-director-stop-shop\.timer/);
  assert.match(describeAction(plan.actions[0]), new RegExp(AT));
  const none = planDirectorCancelVm(shop, vm({}));
  assert.deepEqual([none.stops, none.actions], [[], []]);
  assert.match(none.notes.join("\n"), /no scheduled stop in nbs-shop/);
});

test("CMD-R13: a pending scheduled stop is shown by nbs director start|stop and nbs start|stop", () => {
  const shown = new RegExp(`stop of the director is scheduled in nbs-shop at ${AT}`);
  assert.match(planDirectorStopVm(shop, vm({ stopAt: AT })).notes.join("\n"), shown);
  assert.match(planDirectorStartVm(shop, vm({ director: false, stopAt: AT })).notes.join("\n"), shown);
  assert.match(planStartVm(shop, vm({ director: false, stopAt: AT })).notes.join("\n"), shown);
  assert.match(planStopVm(shop, vm({ stopAt: AT })).notes.join("\n"), /scheduled/);
  assert.doesNotMatch(planDirectorStopVm(shop, vm({})).notes.join("\n"), /scheduled/);
});

test("CMD-R14: nbs stop cancels the scheduled stop of the VM it shuts down, before the shutdown", () => {
  const types = planStopVm(shop, vm({ stopAt: AT })).actions.map((action) => action.type);
  assert.ok(types.includes("cancelScheduledStop"), types.join(", "));
  assert.ok(types.indexOf("cancelScheduledStop") < types.indexOf("shutdownVm"));
  assert.ok(!planStopVm(shop, vm({})).actions.some((action) => action.type === "cancelScheduledStop"));
});

test("CMD-R13: --at needs a running VM; --cancel on a VM shut off has nothing to cancel", async () => {
  const { planDirectorHost } = await import("./nbs-vm-plan.mjs");
  assert.match(planDirectorHost({ project: shop, domainState: "shut off" }, "schedule").stops.join("\n"), /only be scheduled in a running VM/);
  const cancel = planDirectorHost({ project: shop, domainState: "shut off" }, "cancel");
  assert.deepEqual([cancel.stops, cancel.actions], [[], []]);
  assert.match(cancel.notes.join("\n"), /no scheduled stop/);
  assert.deepEqual(planDirectorHost({ project: shop, domainState: "running" }, "schedule").actions.map((action) => action.type), ["waitForSsh"]);
});

test("CMD-R13: an older VM's probe (no stop-at key at all) shows and cancels nothing", () => {
  const { stopAt: _none, ...old } = vm({});
  assert.ok(!planStopVm(shop, old).actions.some((action) => action.type === "cancelScheduledStop"));
  assert.doesNotMatch(planDirectorStopVm(shop, old).notes.join("\n"), /scheduled/);
  assert.match(planDirectorCancelVm(shop, old).notes.join("\n"), /no scheduled stop/);
});
