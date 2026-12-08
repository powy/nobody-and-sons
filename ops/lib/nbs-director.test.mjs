import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseCommandLine } from "./nbs-plan.mjs";
import { describeAction } from "./plan.mjs";
import { stopOutputShown, wrapUpReport } from "./nbs-vm-plan.mjs";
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

// Review round 1 (CMD-S5): new tests; the approved ones above are unchanged.
test("CMD-R12 (review): the report for each outcome; the last result line counts; the heartbeat and result are not shown", () => {
  assert.match(wrapUpReport("nbs-shop", true), /wrapped up/);
  assert.match(wrapUpReport("nbs-shop", false), /didn't answer within 15 min.*stays in the VM's tree/);
  assert.match(wrapUpReport("nbs-shop", "gone"), /not running/);
  assert.match(wrapUpReport("nbs-shop", null), /couldn't read/);
  assert.equal(parseWrappedUp("wrapped-up=yes\nwrapped-up=gone\n"), "gone");
  assert.equal(parseWrappedUp("wrapped-up=yes\nwrapped-up=no\n"), false);
  assert.equal(stopOutputShown("hello\nnbs-waiting\nnbs-waiting\nwrapped-up=no\n"), "hello\n");
});

test("CMD-R12 (review): a start removes a stop request or answer left behind, before the director starts", () => {
  const script = planDirectorStartVm(shop, vm({})).actions[0].script;
  assert.ok(script.indexOf(".nbs-stop-requested") < script.indexOf("new-session"), script);
  assert.ok(script.indexOf(".nbs-wrapped-up") < script.indexOf("new-session"), script);
  assert.match(script, /^rm -f /);
  assert.doesNotMatch(script, /send-keys -t =?director-shop(?!:)/, "CMD-D17");
});

test("CMD-D13 (review): a paused or crashed VM stops nbs director stop (its director may be inside), shut off doesn't", () => {
  for (const state of ["paused", "crashed"]) assert.match(planDirectorHost({ project: shop, domainState: state }, "stop").stops.join("\n"), new RegExp(`nbs-shop is ${state}`));
  assert.deepEqual(planDirectorHost({ project: shop, domainState: "shut off" }, "stop").stops, []);
});

test("CMD-R12 (review): the clean stop adds the .nbs-* exclude to an older director repo before writing the request, and traps a lost host", () => {
  const script = cleanStopScript("shop", 60);
  assert.ok(script.indexOf("info/exclude") >= 0 && script.indexOf("info/exclude") < script.indexOf("date -u"), script);
  assert.match(script, /! -L ~\/director\/shop\/\.git/, "never through a linked .git");
  assert.match(script.split("\n")[0], /^trap .*PIPE/);
});

test("AGC-R9: nbs start and nbs director start type claude with the director's flags from the VM's settings.json", () => {
  const { script } = planStartVm(shop, vm({})).actions.find((action) => action.type === "startDirector");
  const helper = script.indexOf("/opt/nbs/node/bin/node ~/.claude/skills/director/director-flags.mjs shop");
  assert.ok(helper >= 0, script);
  assert.ok(script.indexOf("tmux new-session") > helper, "invalid settings stop before the session is made");
  assert.ok(script.includes(`"claude $f '/loop /director'"`), script);
  // An older image without the helper: the account's defaults, said, never a stop.
  assert.match(script, /no director-flags\.mjs/);
});

test("AGC-R9: nbs-director (in the VM) types claude with the director's flags, and stops on invalid settings", () => {
  const text = readFileSync(new URL("../../skills/director/nbs-director", import.meta.url), "utf8");
  const helper = text.indexOf('flags=$(/opt/nbs/node/bin/node "$HOME/.claude/skills/director/director-flags.mjs" "$project")');
  assert.ok(helper >= 0);
  assert.ok(text.indexOf("tmux new-session") > helper, "checked before the session is made");
  assert.ok(text.includes(`"claude $flags '/loop /director'"`));
});
