// Unit tests of the director's loop service as nbs drives it (spec docs/specs/DIR-director.md, Contracts, "The loop
// service"; docs/specs/CMD-user-commands.md, CMD-R15; DIR-S2b). The tmux director of older VMs keeps its own tests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { describeAction } from "./plan.mjs";
import {
  cleanStopServiceScript,
  parseServiceStopped,
  stopOutputShown,
  directorUnit,
  parseVmProbe,
  planDirectorStartVm,
  planDirectorStopAtVm,
  planDirectorStopVm,
  planStartVm,
  planStopVm,
  vmProbeScript,
  wrapUpReport,
} from "./nbs-vm-plan.mjs";

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const probe = (fields) =>
  parseVmProbe(Object.entries({ repo: "yes", goals: "yes", director: "no", branch: "main", clean: "yes", ...fields }).map(([key, value]) => `${key}=${value}`).join("\n")).value;

test("CMD-R15: the unit of a project's director is its instance of the image's template", () => {
  assert.equal(directorUnit("shop"), "nbs-director@shop.service");
});

test("CMD-R15: the probe says whether the VM has the loop service; an older answer without the line reads as no", () => {
  assert.equal(probe({ service: "yes" }).service, true);
  assert.equal(probe({ service: "no" }).service ?? false, false);
  assert.equal(probe({}).service ?? false, false);
});

test("CMD-R15: the probe reads the service's state where the image has it, tmux's session otherwise, and only reads", () => {
  const script = vmProbeScript("shop");
  execFileSync("bash", ["-n"], { input: script });
  assert.match(script, /service=.*\/etc\/systemd\/user\/nbs-director@\.service/);
  assert.match(script, /systemctl --user show nbs-director@shop\.service -p ActiveState --value/);
  assert.match(script, /tmux has-session -t =director-shop/, "older VMs: the tmux session");
  assert.doesNotMatch(script, /systemctl --user (start|stop|enable|disable|restart|kill)/);
});

const startScript = (plan) => plan.actions.find((action) => action.type === "startDirector").script;

test("CMD-R15: nbs start on a VM with the service starts the unit, enabled across reboots, never tmux", () => {
  const script = startScript(planStartVm(shop, probe({ service: "yes" })));
  assert.match(script, /rm -f ~\/director\/shop\/\.nbs-stop-requested ~\/director\/shop\/\.nbs-wrapped-up/);
  assert.match(script, /systemctl --user enable --now nbs-director@shop\.service/);
  assert.ok(script.indexOf("rm -f") < script.indexOf("enable --now"), "the stale stop files go first");
  assert.match(script, /XDG_RUNTIME_DIR="\$\{XDG_RUNTIME_DIR:-\/run\/user\/\$\(id -u\)\}"/);
  assert.doesNotMatch(script, /tmux|claude '/);
  execFileSync("bash", ["-n"], { input: script });
});

test("CMD-R15: nbs director start on a VM with the service starts the unit; the note says how to follow it, not tmux", () => {
  const plan = planDirectorStartVm(shop, probe({ service: "yes" }));
  assert.match(startScript(plan), /systemctl --user enable --now nbs-director@shop\.service/);
  assert.ok(plan.notes.some((note) => /journalctl --user -fu nbs-director@shop/.test(note)), plan.notes.join("\n"));
  assert.ok(!plan.notes.some((note) => /Ctrl-b d|tmux/.test(note)), plan.notes.join("\n"));
});

test("CMD-R15: a director already running on a VM with the service: the stop says how to follow it, not tmux", () => {
  const plan = planDirectorStartVm(shop, probe({ service: "yes", director: "yes" }));
  assert.equal(plan.actions.length, 0);
  assert.match(plan.stops.join("\n"), /journalctl --user -fu nbs-director@shop/);
  assert.doesNotMatch(plan.stops.join("\n"), /Ctrl-b d|tmux/);
});

test("CMD-R15: a VM without the service keeps the tmux director", () => {
  assert.match(startScript(planDirectorStartVm(shop, probe({}))), /tmux new-session -d -s director-shop/);
  const stop = planDirectorStopVm(shop, probe({ director: "yes" })).actions.at(-1);
  assert.match(stop.script, /tmux/);
  assert.notEqual(stop.service, true);
});

test("CMD-R15: the clean stop of the service: request, wait for the loop's answer or the unit's end, then disable and stop", () => {
  const plan = planDirectorStopVm(shop, probe({ director: "yes", service: "yes" }));
  const stop = plan.actions.at(-1);
  assert.equal(stop.type, "stopDirector");
  assert.equal(stop.service, true);
  assert.equal(stop.script, cleanStopServiceScript("shop", 15 * 60));
  assert.doesNotMatch(stop.script, /tmux|send-keys|C-c/);
  assert.ok(!plan.notes.some((note) => /Ctrl-C/.test(note)), plan.notes.join("\n"));
  assert.match(describeAction(stop), /nbs-director@shop\.service/);
  assert.doesNotMatch(describeAction(stop), /Ctrl-C|tmux/);
});

test("CMD-R15: the service's clean stop script, in order, valid bash", () => {
  const script = cleanStopServiceScript("shop", 900);
  execFileSync("bash", ["-n"], { input: script });
  const at = (text) => {
    const index = script.indexOf(text);
    assert.ok(index >= 0, `missing: ${text}`);
    return index;
  };
  assert.ok(at("rm -f ~/director/shop/.nbs-wrapped-up") < at("> ~/director/shop/.nbs-stop-requested"));
  assert.ok(at("> ~/director/shop/.nbs-stop-requested") < at("systemctl --user disable --now nbs-director@shop.service"));
  assert.ok(at("systemctl --user disable --now nbs-director@shop.service") < at('echo "wrapped-up=$wrapped"'));
  assert.match(script, /\/\.nbs-\*/, "the folder's exclude, as the tmux stop has it");
});

test("CMD-R15: nbs stop stops the service's director the same way, before the pushes", () => {
  const plan = planStopVm(shop, probe({ director: "yes", service: "yes", branches: "refs/heads/main refs/heads/feat/a" }));
  const types = plan.actions.map((action) => action.type);
  assert.ok(types.indexOf("stopDirector") < types.indexOf("pushBranches"));
  assert.equal(plan.actions.find((action) => action.type === "stopDirector").script, cleanStopServiceScript("shop", 15 * 60));
});

test("CMD-R15, CMD-R13: a scheduled stop on a VM with the service runs the service's clean stop and needs no tmux", () => {
  const plan = planDirectorStopAtVm(shop, probe({ director: "yes", service: "yes" }), "18:00");
  const action = plan.actions[0];
  assert.equal(action.stopScript, cleanStopServiceScript("shop", 15 * 60));
  assert.doesNotMatch(action.script, /command -v tmux/);
  assert.ok(!plan.notes.some((note) => /Ctrl-C/.test(note)), plan.notes.join("\n"));
});

test("CMD-R15: after the service's clean stop, nbs says it was stopped, never Ctrl-C", () => {
  for (const wrapped of [true, false, "gone", null]) {
    const said = wrapUpReport("nbs-shop", wrapped, { service: true });
    assert.doesNotMatch(said, /Ctrl-C|session was closed/, said);
  }
  assert.match(wrapUpReport("nbs-shop", false, { service: true }), /didn't answer within 15 min/);
  assert.match(wrapUpReport("nbs-shop", "gone", { service: true }), /wasn't running|ended by itself/);
});

test("CMD-R15 (review): the service's clean stop says whether the unit really ended and is disabled; nbs reads it, never shows it", () => {
  assert.equal(parseServiceStopped("nbs-waiting\nservice-stopped=yes\nwrapped-up=yes\n"), true);
  assert.equal(parseServiceStopped("service-stopped=no\nwrapped-up=no\n"), false);
  assert.equal(parseServiceStopped("wrapped-up=yes\n"), null);
  assert.equal(stopOutputShown("a line\nservice-stopped=yes\nwrapped-up=yes\n").trim(), "a line");
  const script = cleanStopServiceScript("shop", 900);
  assert.ok(script.indexOf("disable --now") < script.indexOf('echo "service-stopped=$stopped"'));
});

test("CMD-R15 (review): a service stopped but still enabled is disabled by nbs director stop and nbs stop, never left to start at the next boot", () => {
  const vm = probe({ service: "yes", enabled: "yes" });
  assert.equal(vm.enabled, true);
  assert.equal(probe({ enabled: "yes" }).enabled, undefined, "only with the service");
  const stop = planDirectorStopVm(shop, vm);
  assert.deepEqual(stop.actions.map((action) => action.type), ["disableDirector"]);
  assert.match(stop.actions[0].script, /systemctl --user disable --now nbs-director@shop\.service/);
  assert.match(stop.notes.join("\n"), /still enabled/);
  assert.match(describeAction(stop.actions[0]), /disable the director's service/);
  assert.ok(planStopVm(shop, vm).actions.some((action) => action.type === "disableDirector"));
  assert.ok(!planStopVm(shop, probe({ service: "yes" })).actions.some((action) => action.type === "disableDirector"), "nothing to disable");
  assert.ok(!planStopVm(shop, probe({ service: "yes", enabled: "yes", director: "yes" })).actions.some((action) => action.type === "disableDirector"), "the clean stop disables it");
});

// DSK-R4 (spec docs/specs/DSK-vm-disk-safety.md): a unit that hit its restart limit is cleared, then started, and said.
test("DSK-R4: nbs start and nbs director start clear a unit that hit its restart limit before enabling it", () => {
  for (const plan of [planStartVm(shop, probe({ service: "yes" })), planDirectorStartVm(shop, probe({ service: "yes" }))]) {
    const { script } = plan.actions.find((action) => action.type === "startDirector");
    const reset = script.indexOf("systemctl --user reset-failed nbs-director@shop.service");
    assert.ok(reset >= 0 && script.indexOf("systemctl --user enable --now nbs-director@shop.service") > reset, script);
    assert.ok(script.indexOf("director-flags.mjs") < reset, "an invalid settings.json still stops before anything is started");
  }
});

test("DSK-R4: the probe reports a failed unit and the start plans say so plainly", () => {
  assert.match(vmProbeScript("shop"), /unit-failed=.*ActiveState --value.* = failed/s);
  assert.equal(probe({ service: "yes", "unit-failed": "yes" }).unitFailed, true);
  assert.equal(probe({ service: "yes", "unit-failed": "no" }).unitFailed, undefined);
  for (const plan of [planStartVm(shop, probe({ service: "yes", "unit-failed": "yes" })), planDirectorStartVm(shop, probe({ service: "yes", "unit-failed": "yes" }))]) {
    assert.ok(plan.notes.some((note) => /restart limit/.test(note)), plan.notes.join("\n"));
  }
  assert.ok(!planStartVm(shop, probe({ service: "yes" })).notes.some((note) => /restart limit/.test(note)));
});
