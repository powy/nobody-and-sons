import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction } from "./plan.mjs";
import { WRAP_UP_MINUTES, cleanStopScript, parseWrappedUp, planDirectorHost, planDirectorStartVm, planDirectorStopVm, planStartVm, planStopVm } from "./nbs-vm-plan.mjs";
import { initDirectorRepoScript } from "./director-goals.mjs";

const shop = { name: "shop", vm: { memoryGiB: 4 } };
const vm = (fields) => ({ repo: true, goals: true, director: false, branch: "main", clean: true, branches: [], ...fields });

test("CMD-R11, R12: parses nbs director start|stop <project>", () => {
  for (const action of ["start", "stop"]) {
    const parsed = parseCommandLine(["director", action, "shop", "--dry-run"]);
    assert.deepEqual([parsed.ok, parsed.command, parsed.action, parsed.target, parsed.dryRun], [true, "director", action, "shop", true]);
  }
  assert.equal(parseCommandLine(["director", "shop"]).ok, false, "an action is expected");
  assert.equal(parseCommandLine(["director", "start"]).ok, false, "a project is expected");
});

test("CMD-R11, R12: the VM must be running: otherwise start stops naming nbs start, and stop has nothing to do", () => {
  assert.deepEqual(planDirectorHost({ project: shop, domainState: "running" }, "start").actions.map((action) => action.type), ["waitForSsh"]);
  assert.match(planDirectorHost({ project: shop, domainState: "shut off" }, "start").stops.join("\n"), /nbs start shop/);
  const stop = planDirectorHost({ project: shop, domainState: "shut off" }, "stop");
  assert.deepEqual([stop.stops, stop.actions], [[], []]);
  assert.match(stop.notes.join("\n"), /not running: no director to stop/);
  assert.match(planDirectorHost({ project: shop, domainState: null }, "start").stops.join("\n"), /doesn't exist/);
  assert.match(planDirectorHost({ project: shop, domainError: "no hypervisor" }, "stop").stops.join("\n"), /no hypervisor/);
});

test("CMD-R11: the director starts in its tmux session as nbs start starts it, and never touches main", () => {
  const plan = planDirectorStartVm(shop, vm({}));
  assert.deepEqual(plan.actions.map((action) => action.type), ["startDirector"]);
  assert.equal(plan.actions[0].script, planStartVm(shop, vm({})).actions.find((action) => action.type === "startDirector").script);
  assert.match(plan.notes.join("\n"), /ssh -t nbs-shop nbs-director/);
});

test("CMD-R11: refused while one runs (with the way to join it), and without goals.md (with where to write it)", () => {
  const running = planDirectorStartVm(shop, vm({ director: true }));
  assert.deepEqual(running.actions, []);
  assert.match(running.stops.join("\n"), /already running in nbs-shop.*ssh -t nbs-shop nbs-director/);
  assert.match(planDirectorStartVm(shop, vm({ goals: false })).stops.join("\n"), /~\/director\/shop\/goals\.md/);
});

test("CMD-R12: with no director running, stop has nothing to do", () => {
  const plan = planDirectorStopVm(shop, vm({}));
  assert.deepEqual([plan.stops, plan.actions], [[], []]);
  assert.match(plan.notes.join("\n"), /no director running in nbs-shop/);
});

test("CMD-R12, CMD-D14, D15: the clean stop asks first (a request file and a typed message), waits for the answer file, then Ctrl-C, then removes both files", () => {
  const plan = planDirectorStopVm(shop, vm({ director: true }));
  assert.deepEqual(plan.actions.map((action) => action.type), ["stopDirector"]);
  assert.equal(WRAP_UP_MINUTES, 15);
  const script = plan.actions[0].script;
  assert.equal(script, cleanStopScript("shop", WRAP_UP_MINUTES * 60));
  const at = (text) => script.indexOf(text);
  assert.ok(at("~/director/shop/.nbs-stop-requested") >= 0, script);
  assert.match(script, /tmux send-keys -t =director-shop: -l /, "the message typed literally");
  assert.match(script, /wrap up/i);
  // The wait for the answer comes after the message, Ctrl-C after the wait (a leftover answer may be removed first).
  const wait = script.indexOf(".nbs-wrapped-up", at("send-keys -t =director-shop: -l"));
  assert.ok(wait > 0, "then it waits for the answer");
  assert.ok(at("C-c") > wait, "Ctrl-C only after the wait");
  assert.match(script, /kill-session -t =director-shop/);
  assert.ok(script.lastIndexOf(".nbs-stop-requested") > at("kill-session"), "the request removed at the end");
  assert.ok(script.lastIndexOf(".nbs-wrapped-up") > at("kill-session"), "the answer removed at the end");
  assert.match(script, /echo "wrapped-up=(yes|no|\$\w+)"/);
  assert.match(plan.notes.join("\n"), /15 min/);
});

test("CMD-R10, R12, R14: the dry run describes the clean stop: asked to wrap up, at most 15 min, then Ctrl-C", () => {
  for (const plan of [planDirectorStopVm(shop, vm({ director: true })), planStopVm(shop, vm({ director: true }))]) {
    const text = describeAction(plan.actions[0]);
    assert.match(text, /wrap up/i, text);
    assert.match(text, /15 min/, text);
    assert.match(text, /Ctrl-C/, text);
  }
});

test("CMD-R12: the answer read back: wrapped up, or stopped without it", () => {
  assert.equal(parseWrappedUp("…\nwrapped-up=yes\n"), true);
  assert.equal(parseWrappedUp("wrapped-up=no\n"), false);
  assert.equal(parseWrappedUp("nothing\n"), null);
});

test("CMD-R14: nbs stop stops the director with the same clean stop", () => {
  const plan = planStopVm(shop, vm({ director: true }));
  assert.equal(plan.actions[0].type, "stopDirector");
  assert.equal(plan.actions[0].script, cleanStopScript("shop", WRAP_UP_MINUTES * 60));
});

test("CMD-R12: the director skill knows the protocol: the request file, the message, and the answer file it writes", () => {
  const skill = readFileSync(new URL("../../skills/director/SKILL.md", import.meta.url), "utf8");
  const stopping = skill.split(/^## Stopping/m)[1] ?? "";
  assert.ok(stopping, "a Stopping section");
  assert.match(stopping, /\.nbs-stop-requested/);
  assert.match(stopping, /\.nbs-wrapped-up/);
  assert.match(stopping, /wrap up/i);
  assert.match(skill, /\.nbs-\*/, "nbs's files never committed");
});

test("CMD-R12, VM-R14: the director's repo never takes nbs's .nbs-* files", () => {
  assert.match(initDirectorRepoScript("shop"), /'\/\.nbs-\*'/);
});

test("CMD-R12: the clean stop's tmux command can be named, so a test's script uses its own socket (tmux in tests)", async () => {
  const { tmuxScriptRefusal } = await import("./test-tmux.mjs");
  const script = cleanStopScript("shop", 60, { tmux: "tmux -S /scratch/sock" });
  assert.equal(tmuxScriptRefusal(script), null, script);
  assert.match(script, /tmux -S \/scratch\/sock send-keys -t =director-shop: -l /);
  assert.match(script, /tmux -S \/scratch\/sock kill-session -t =director-shop/);
});

test("CMD-D17: every pane target of the clean stop ends with its colon (tmux finds no pane for =<session> alone)", () => {
  const script = cleanStopScript("shop", 60);
  assert.doesNotMatch(script, /(send-keys|display-message)[^\n]*-t =director-shop(?!:)/, script);
});
