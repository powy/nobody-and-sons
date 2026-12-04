import { test } from "node:test";
import assert from "node:assert/strict";
import { parseCommandLine } from "./nbs-plan.mjs";
import { branchesToPush, parseVmProbe, planStopHost, planStopVm, shutdownTimeoutStop, vmProbeScript } from "./nbs-vm-plan.mjs";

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
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes", "branches=main feat/a fix/b"].join("\n");
  assert.deepEqual(parseVmProbe(answer).value.branches, ["main", "feat/a", "fix/b"]);
  assert.deepEqual(parseVmProbe(answer.replace("branches=main feat/a fix/b", "branches=")).value.branches, []);
});

test("CMD-R8: an answer without the branches line (an S3 probe) still parses, and stop then pushes nothing", () => {
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes"].join("\n");
  const parsed = parseVmProbe(answer);
  assert.equal(parsed.ok, true);
  const plan = planStopVm(shop, parsed.value);
  assert.equal(plan.actions.some((action) => action.type === "pushBranches"), false);
});

test("CMD-R8, VM-D16: a branch list with a name that isn't a plain ref is refused", () => {
  const answer = ["repo=yes", "goals=yes", "director=no", "branch=main", "clean=yes", "branches=main feat/$(x)"].join("\n");
  assert.equal(parseVmProbe(answer).ok, false);
});

test("CMD-R8: only the pre-receive hook's branch types are pushed, never main", () => {
  const { push, kept } = branchesToPush(["main", "feat/a", "fix/b-2", "wip", "feat/UPPER", "docs/x.y", "refactor/", "feat/a/b"]);
  assert.deepEqual(push, ["feat/a", "fix/b-2", "docs/x.y"]);
  assert.deepEqual(kept, ["wip", "feat/UPPER", "refactor/", "feat/a/b"]);
});

test("CMD-R8: a running director is stopped first: Ctrl-C twice, at most 60 s, then its session closed", () => {
  const plan = planStopVm(shop, vm({ director: true }));
  assert.equal(plan.actions[0].type, "stopDirector");
  const script = plan.actions[0].script;
  assert.equal((script.match(/send-keys -t =?director-shop C-c/g) ?? []).length, 2, script);
  assert.match(script, /60/);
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
