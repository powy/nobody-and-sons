import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction } from "./plan.mjs";
import { branchesToPush, parseNotPushed, parseVmProbe, planStartVm, planStopHost, planStopVm, shutdownTimeoutStop, stopLeftBehind, vmProbeScript } from "./nbs-vm-plan.mjs";

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const vm = (fields) => ({ repo: true, goals: true, director: false, branch: "main", clean: true, branches: [], ...fields });

test("CMD-R1: parses nbs stop <project>", () => {
  const parsed = parseCommandLine(["stop", "shop", "--dry-run"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "stop");
  assert.equal(parsed.target, "shop");
  assert.equal(parsed.dryRun, true);
  assert.equal(parseCommandLine(["stop"]).ok, false);
});

test("CMD-R8: a VM that is not running has nothing to stop", () => {
  const plan = planStopHost({ project: shop, domainState: "shut off" });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions, []);
  assert.match(plan.notes.join("\n"), /not running|nothing to stop/i);
});

test("CMD-R8: a VM that doesn't exist, or libvirt unreachable, stops with the reason", () => {
  assert.match(planStopHost({ project: shop, domainState: null }).stops.join("\n"), /doesn't exist/);
  assert.match(planStopHost({ project: shop, domainState: null, domainError: "no hypervisor" }).stops.join("\n"), /no hypervisor/);
});

test("CMD-R8: a running VM is reached over SSH first", () => {
  const plan = planStopHost({ project: shop, domainState: "running" });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["waitForSsh"]);
});

test("CMD-R8: the probe lists the local branches, and the answer is read into a list", () => {
  assert.match(vmProbeScript("shop"), /for-each-ref/);
  assert.match(vmProbeScript("shop"), /branches=/);
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes", "branches=refs/heads/main refs/heads/feat/a refs/heads/fix/b"].join("\n");
  assert.deepEqual(parseVmProbe(answer).value.branches, ["main", "feat/a", "fix/b"]);
  assert.deepEqual(parseVmProbe(answer.replace("branches=refs/heads/main refs/heads/feat/a refs/heads/fix/b", "branches=")).value.branches, []);
});

test("CMD-R8: an answer without the branches line (an S3 probe) still parses, and stop then pushes nothing", () => {
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes"].join("\n");
  const parsed = parseVmProbe(answer);
  assert.equal(parsed.ok, true);
  const plan = planStopVm(shop, parsed.value);
  assert.equal(plan.actions.some((action) => action.type === "pushBranches"), false);
});

test("CMD-R8, VM-D16: a branch with an unusual name is left out and only counted: it never blocks start or stop", () => {
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes", "branches=refs/heads/main refs/heads/feat/$(x) refs/heads/feat/a"].join("\n");
  const parsed = parseVmProbe(answer);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.value.branches, ["main", "feat/a"]);
  assert.equal(parsed.value.unreadableBranches, 1);
  const notes = planStopVm(shop, parsed.value).notes.join("\n");
  assert.match(notes, /1 more branch/);
  assert.doesNotMatch(notes, /\$\(x\)/);
  assert.notDeepEqual(planStartVm(shop, parsed.value).actions, []);
});

test("CMD-R8: only the pre-receive hook's branch types are pushed, never main", () => {
  const { push, kept } = branchesToPush(["main", "feat/a", "fix/b-2", "wip", "feat/UPPER", "docs/x.y", "refactor/", "feat/a/b"]);
  assert.deepEqual(push, ["feat/a", "fix/b-2", "docs/x.y"]);
  assert.deepEqual(kept, ["wip", "feat/UPPER", "refactor/", "feat/a/b"]);
});

test("CMD-R8, CMD-D5: after the wrap-up wait, a running director gets Ctrl-C twice, at most 60 s, then its session closed", () => {
  const plan = planStopVm(shop, vm({ director: true }));
  assert.equal(plan.actions[0].type, "stopDirector");
  const script = plan.actions[0].script;
  // After the wrap-up wait: two Ctrl-C at once (CMD-D5); a later pair only if Claude is still there after a few seconds.
  const ladder = script.slice(script.lastIndexOf("\n", script.indexOf("C-c")) + 1);
  const firstWait = ladder.indexOf("for ");
  assert.equal((ladder.slice(0, firstWait).match(/send-keys -t =?director-shop:? C-c/g) ?? []).length, 2, script);
  assert.match(ladder, /seq 60/);
  assert.match(script, /kill-session -t =?director-shop/);
});

test("CMD-R8: then each allowed branch is pushed on its own, never forced, and a refusal doesn't stop the others", () => {
  const plan = planStopVm(shop, vm({ branches: ["main", "feat/a", "fix/b"] }));
  const push = plan.actions.find((action) => action.type === "pushBranches");
  assert.ok(push);
  assert.match(push.script, /git push origin .*feat\/a/);
  assert.match(push.script, /git push origin .*fix\/b/);
  assert.doesNotMatch(push.script, /--force|\s-f\s|\+refs|--mirror|--all|\bmain:/);
  assert.doesNotMatch(push.script, /set -e/);
  // CMD-D6: no push chained after another, so a refusal can't skip the next ones.
  assert.doesNotMatch(push.script, /git push[^\n]*&&[^\n]*git push/);
  assert.equal((push.script.match(/git push/g) ?? []).length, 2);
  // A refusal is reported back.
  assert.match(push.script, /refused/);
});

test("CMD-R8: branches the hook would refuse stay in the VM, and a note lists them", () => {
  const plan = planStopVm(shop, vm({ branches: ["main", "wip"] }));
  assert.equal(plan.actions.some((action) => action.type === "pushBranches"), false);
  assert.match(plan.notes.join("\n"), /wip/);
});

test("CMD-R8: the logs are pulled after the push, and the VM is shut down last, waiting at most 3 minutes", () => {
  const plan = planStopVm(shop, vm({ director: true, branches: ["feat/a"] }));
  assert.deepEqual(plan.actions.map((action) => action.type), ["stopDirector", "pushBranches", "pullLogs", "shutdownVm"]);
  assert.equal(plan.actions.at(-1).name, "nbs-shop");
  assert.equal(plan.actions.at(-1).timeoutMinutes, 3);
});

test("CMD-R8, CMD-D9: nothing the plan runs forces the VM off", () => {
  const plan = planStopVm(shop, vm({ director: true, branches: ["feat/a"] }));
  for (const action of plan.actions) {
    assert.doesNotMatch(action.type, /destroy/i);
    assert.doesNotMatch(action.script ?? "", /destroy/);
  }
});

test("CMD-R8, CMD-D9: a VM still running after the wait stops nbs with the command to force it, for the user", () => {
  const stop = shutdownTimeoutStop("nbs-shop", 3);
  assert.match(stop, /virsh --connect qemu:\/\/\/system destroy nbs-shop|virsh destroy nbs-shop/);
  assert.match(stop, /3 min/);
});

test("CMD-R8: a VM in another state (paused, crashed) stops with its state: work may still be inside", () => {
  const plan = planStopHost({ project: shop, domainState: "paused" });
  assert.match(plan.stops.join("\n"), /paused/);
  assert.deepEqual(plan.actions, []);
});

test("CMD-R8: without a director or branches to push, the logs are still pulled and the VM shut down", () => {
  const plan = planStopVm(shop, vm({}));
  assert.deepEqual(plan.actions.map((action) => action.type), ["pullLogs", "shutdownVm"]);
});

test("CMD-R8: full ref names are listed, so a tag named like a branch can't change how it reads", () => {
  assert.match(vmProbeScript("shop"), /%\(refname\)/);
  assert.doesNotMatch(vmProbeScript("shop"), /refname:short/);
});

test("CMD-R8, CMD-D6: the push script reports what it couldn't push on one line the host reads back", () => {
  assert.match(planStopVm(shop, vm({ branches: ["feat/a"] })).actions[0].script, /not-pushed=/);
  assert.deepEqual(parseNotPushed("To nbs-host:x\nnot-pushed= feat/a fix/b\n"), ["feat/a", "fix/b"]);
  assert.deepEqual(parseNotPushed("not-pushed=\n"), []);
  assert.equal(parseNotPushed("no marker\n"), null);
});

test("CMD-R8: the timeout stop says the work was saved only when it was", () => {
  assert.match(shutdownTimeoutStop("nbs-shop", 3, true), /pushed/);
  assert.match(shutdownTimeoutStop("nbs-shop", 3, false), /not brought back/);
});

test("CMD-R8: a VM already shutting down (a rerun after the timeout) stops with wait-or-force advice, not resume", () => {
  const stop = planStopHost({ project: shop, domainState: "in shutdown" }).stops.join("\n");
  assert.match(stop, /already shutting down/);
  assert.match(stop, /destroy nbs-shop/);
  assert.doesNotMatch(stop, /resume/);
});

test("CMD-R8: libvirt unreachable gives the same advice as nbs start", () => {
  assert.match(planStopHost({ project: shop, domainState: null, domainError: "x" }).stops.join("\n"), /log in again/);
});

test("CMD-R8: uncommitted changes are named in a note: they stay in the VM", () => {
  assert.match(planStopVm(shop, vm({ clean: false, branch: "feat/a" })).notes.join("\n"), /uncommitted changes .*feat\/a/);
});

test("CMD-R8: a VM without a checkout still has its logs pulled and is shut down", () => {
  const plan = planStopVm(shop, vm({ repo: false, branches: [] }));
  assert.deepEqual(plan.actions.map((action) => action.type), ["pullLogs", "shutdownVm"]);
});

test("CMD-R8, VM-D16: a checked-out branch with an unusual name is read as none, never printed, and blocks neither command", () => {
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=feat/$(x)", "clean=yes", "branches="].join("\n");
  const parsed = parseVmProbe(answer);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.value.branch, "");
  assert.doesNotMatch(JSON.stringify(planStartVm(shop, parsed.value)), /\$\(x\)/);
  assert.notDeepEqual(planStopVm(shop, parsed.value).actions, []);
});

test("LOGS-D6: nbs stop copies the logs by the hourly pass, started now, not by pull-vm-logs", () => {
  const text = describeAction({ type: "pullLogs", name: "nbs-shop", project: "shop" });
  assert.match(text, /sudo systemctl start nbs-hourly\.service/);
  assert.doesNotMatch(text, /pull-vm-logs/);
});

test("CMD-F32, LOGS-D6: what nbs stop couldn't bring back is named; logs not copied point to the hourly pass, not pull-vm-logs", () => {
  assert.deepEqual(stopLeftBehind({ notPushed: [], logsIncomplete: null }, "nbs-shop"), []);
  const lines = stopLeftBehind({ notPushed: ["feat/a", "fix/b"], logsIncomplete: "the hourly pass ended with 1" }, "nbs-shop");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /not pushed.*nbs-shop.*feat\/a, fix\/b/);
  assert.match(lines[1], /logs not fully copied \(the hourly pass ended with 1\).*nbs-shop.*sudo systemctl start nbs-hourly\.service/);
  assert.doesNotMatch(lines.join("\n"), /pull-vm-logs/);
});
