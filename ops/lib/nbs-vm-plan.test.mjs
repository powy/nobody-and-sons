import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MEMORY_MARGIN_MIB,
  directorSession,
  memoryStop,
  parseMemAvailableKiB,
  parseVmProbe,
  planStartHost,
  planStartVm,
  vmProbeScript,
} from "./nbs-vm-plan.mjs";
import { parseCommandLine } from "./nbs-plan.mjs";

const GiB_KiB = 1024 * 1024;
const shop = { name: "shop", vm: { memoryGiB: 4 } };

test("CMD-R7: reads MemAvailable from /proc/meminfo, in KiB", () => {
  assert.equal(parseMemAvailableKiB("MemTotal:       16000000 kB\nMemFree:  100 kB\nMemAvailable:    8123456 kB\n"), 8123456);
  assert.equal(parseMemAvailableKiB("MemTotal: 1 kB\n"), null);
});

test("CMD-R7: the VM starts when the available memory covers its memory plus the margin", () => {
  assert.equal(MEMORY_MARGIN_MIB, 512);
  assert.equal(memoryStop({ project: shop, availableKiB: 4 * GiB_KiB + 512 * 1024, runningVms: [] }), null);
});

test("CMD-R7: short of memory, it stops with both numbers and the running VMs", () => {
  const stop = memoryStop({ project: shop, availableKiB: 4 * GiB_KiB, runningVms: ["nbs-blog"] });
  assert.match(stop, /4096 MiB/);
  assert.match(stop, /4608 MiB/);
  assert.match(stop, /nbs-blog/);
});

test("CMD-R7: unreadable memory stops rather than guessing", () => {
  assert.match(memoryStop({ project: shop, availableKiB: null, runningVms: [] }), /MemAvailable/);
});

test("CMD-R7: a VM that is shut off is started, then waited for", () => {
  const plan = planStartHost({ project: shop, domainState: "shut off", availableKiB: 16 * GiB_KiB, runningVms: [] });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["startVm", "waitForSsh"]);
  assert.equal(plan.actions[0].name, "nbs-shop");
  assert.equal(plan.actions[1].timeoutMinutes, 5);
});

test("CMD-R7: a shut-off VM short of memory, or with memory unreadable, is not started", () => {
  for (const availableKiB of [4 * GiB_KiB, null]) {
    const plan = planStartHost({ project: shop, domainState: "shut off", availableKiB, runningVms: [] });
    assert.notDeepEqual(plan.stops, []);
    assert.equal(plan.actions.some((action) => action.type === "startVm"), false);
  }
});

test("CMD-R7: a running VM is neither memory-checked nor started again", () => {
  const plan = planStartHost({ project: shop, domainState: "running", availableKiB: 0, runningVms: ["nbs-shop"] });
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(plan.actions.map((action) => action.type), ["waitForSsh"]);
});

test("CMD-R7: a project without a VM stops and says to run nbs project init", () => {
  const plan = planStartHost({ project: shop, domainState: null, availableKiB: 16 * GiB_KiB, runningVms: [] });
  assert.match(plan.stops.join("\n"), /nbs project init/);
});

test("CMD-R7: a VM in another state (paused, crashed) stops with its state", () => {
  const plan = planStartHost({ project: shop, domainState: "paused", availableKiB: 16 * GiB_KiB, runningVms: [] });
  assert.match(plan.stops.join("\n"), /paused/);
});

const probe = (fields) => parseVmProbe(Object.entries({ repo: "yes", goals: "yes", director: "no", branch: "main", clean: "yes", ...fields }).map(([key, value]) => `${key}=${value}`).join("\n"));

test("CMD-R7: the probe is read into named facts, and an incomplete answer is refused", () => {
  assert.deepEqual(probe({}), { ok: true, value: { repo: true, goals: true, director: false, branch: "main", clean: true } });
  assert.equal(parseVmProbe("repo=yes\n").ok, false);
  assert.equal(probe({ repo: "maybe" }).ok, false);
});

test("CMD-R7: on main with a clean tree, main is fast-forwarded in place; then the director starts", () => {
  const plan = planStartVm(shop, probe({}).value);
  assert.deepEqual(plan.actions.map((action) => action.type), ["updateMain", "startDirector"]);
  assert.match(plan.actions[0].script, /git fetch origin/);
  assert.match(plan.actions[0].script, /merge --ff-only origin\/main/);
  assert.doesNotMatch(plan.actions[0].script, /reset|rebase|--force|checkout/);
});

test("CMD-R7: on another branch, only the main ref is fast-forwarded, the tree is left alone", () => {
  const plan = planStartVm(shop, probe({ branch: "feat/x", clean: "no" }).value);
  assert.match(plan.actions[0].script, /git fetch origin main:main/);
  assert.doesNotMatch(plan.actions[0].script, /merge|\+main:main/);
});

test("CMD-R7: on main with changes in the tree, main is only fetched, and a note says why", () => {
  const plan = planStartVm(shop, probe({ clean: "no" }).value);
  assert.doesNotMatch(plan.actions[0].script, /merge|main:main/);
  assert.match(plan.actions[0].script, /git fetch origin/);
  assert.match(plan.notes.join("\n"), /uncommitted|changes/);
});

test("CMD-R7: the director starts in its tmux session, as nbs-director does, detached", () => {
  const plan = planStartVm(shop, probe({}).value);
  const start = plan.actions.at(-1);
  assert.equal(directorSession("shop"), "director-shop");
  assert.match(start.script, /tmux new-session -d -s director-shop/);
  // In the checkout, as nbs-director opens it (-c, or a cd before it).
  assert.match(start.script, /(-c|cd) ~\/shop\b/);
  assert.match(start.script, /claude '\/loop \/director'/);
});

test("CMD-R7: a director already running is left as it is", () => {
  const plan = planStartVm(shop, probe({ director: "yes" }).value);
  assert.deepEqual(plan.actions.map((action) => action.type), ["updateMain"]);
});

test("CMD-R7: without goals.md the director doesn't start, and the stop names the file to write", () => {
  const plan = planStartVm(shop, probe({ goals: "no" }).value);
  assert.match(plan.stops.join("\n"), /~\/director\/shop\/goals\.md/);
  assert.equal(plan.actions.some((action) => action.type === "startDirector"), false);
});

test("CMD-R7: without the checkout, it stops and says to run nbs project init", () => {
  const plan = planStartVm(shop, probe({ repo: "no" }).value);
  assert.match(plan.stops.join("\n"), /nbs project init/);
  assert.deepEqual(plan.actions, []);
});

test("CMD-R7: the plan ends with how to join the director", () => {
  assert.match(planStartVm(shop, probe({}).value).notes.join("\n"), /ssh -t nbs-shop nbs-director/);
});

test("CMD-R10: the probe script only reads", () => {
  const script = vmProbeScript("shop");
  assert.doesNotMatch(script, /\b(push|commit|merge|kill|send-keys|new-session|rm|fetch)\b/);
});

test("CMD-R1: parses nbs start <project>, with --dry-run and --host", () => {
  const parsed = parseCommandLine(["start", "shop", "--dry-run", "--host", "box"]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.command, "start");
  assert.equal(parsed.target, "shop");
  assert.equal(parsed.dryRun, true);
  assert.equal(parsed.host, "box");
});

test("CMD-R1: nbs start needs exactly one project, and takes no action word", () => {
  assert.equal(parseCommandLine(["start"]).ok, false);
  assert.equal(parseCommandLine(["start", "shop", "blog"]).ok, false);
});
