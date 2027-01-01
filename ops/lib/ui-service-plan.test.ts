// RMT-R1: the units of the interface's service, the plan that installs them, and what nbs ui answers (pure).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkoutRefusal, formatServiceRecord, parseServiceRecord, parseUnitStates, planUiService, uiAnswer, uiUnitPaths, uiUnits } from "./ui-service-plan.ts";
import type { ServiceRecord, UiServiceFacts, UnitState } from "./ui-service-plan.ts";
import { STEPS, stepInvocation } from "./nbs-steps.mjs";
import { RUN_TIMEOUT_MINUTES } from "./ui-actions.mjs";

const paths = { service: "/home/me/.config/systemd/user/nbs-ui.service", socket: "/home/me/.config/systemd/user/nbs-ui.socket" };
const want = { hostName: "box", stateHome: null, checkout: "/home/me/nbs", paths, dryRun: false };
const units = uiUnits(want);
const up = (over: Partial<UnitState> = {}): UnitState => ({ load: "loaded", active: "active", sub: "running", mainPid: 42, enabled: true, needReload: false, ...over });
const absent = up({ load: "not-found", active: "inactive", sub: "dead", mainPid: 0, enabled: false });
const record: ServiceRecord = { pid: 42, secret: "s3cret", refusal: null, code: "tree1", config: "conf1" };
const facts = (over: Partial<UiServiceFacts> = {}): UiServiceFacts => ({
  uid: 1000,
  linger: true,
  engine: true,
  service: units.service,
  socket: units.socket,
  states: { service: up(), socket: up({ mainPid: 0 }) },
  record,
  code: "tree1",
  config: "conf1",
  checkoutRefusal: null,
  stateRefusal: null,
  portTaken: false,
  running: null,
  ...over,
});
const fresh = { service: null, socket: null, states: { service: absent, socket: absent }, record: null };
const types = (plan: { actions: Array<{ type: string }> }) => plan.actions.map((action) => action.type);
const setting = (unit: string, key: string) => unit.split("\n").filter((line) => line.startsWith(`${key}=`)).map((line) => line.slice(key.length + 1));

test("RMT-R1: the service restarts when it fails, waits between two starts, and never reaches a start limit (its socket would fail with it)", () => {
  assert.deepEqual(setting(units.service, "Restart"), ["on-failure"]);
  assert.ok(Number(setting(units.service, "RestartSec")[0]) >= 2);
  assert.deepEqual(setting(units.service, "StartLimitIntervalSec"), ["0"]);
  assert.deepEqual(setting(units.socket, "StartLimitIntervalSec"), ["0"]);
  assert.deepEqual(setting(units.socket, "TriggerLimitIntervalSec"), ["0"]);
});

test("RMT-R1: both units start with the user's manager; the socket holds the interface's own address and port", () => {
  assert.deepEqual(setting(units.socket, "ListenStream"), ["127.8.7.38:8738"]);
  assert.deepEqual(setting(units.socket, "WantedBy"), ["sockets.target"]);
  assert.deepEqual(setting(units.service, "WantedBy"), ["default.target"]);
  assert.deepEqual(setting(units.service, "Requires"), ["nbs-ui.socket"]);
  assert.deepEqual(setting(units.service, "After"), ["nbs-ui.socket"]);
});

test("RMT-R1, RMT-Q8: the installed engine starts the service with the factory's Node, for the checkout and the host given", () => {
  assert.deepEqual(setting(units.service, "ExecStart"), ["/opt/nbs/node/bin/node /opt/nbs/engine/ops/ui-service-start.mjs --checkout /home/me/nbs --host box"]);
});

test("RMT-D13: a stop signals the server alone, and waits longer than a command may run", () => {
  assert.deepEqual(setting(units.service, "KillMode"), ["process"]);
  assert.match(setting(units.service, "TimeoutStopSec")[0], /^\d+min$/);
  assert.ok(Number.parseInt(setting(units.service, "TimeoutStopSec")[0], 10) > RUN_TIMEOUT_MINUTES);
});

test("RMT-R1: the unit carries the installing session's state folder, and lets the commands use sudo -n", () => {
  assert.deepEqual(setting(uiUnits({ ...want, stateHome: "/x/state" }).service, "Environment"), ["XDG_STATE_HOME=/x/state"]);
  assert.deepEqual(setting(units.service, "UnsetEnvironment"), ["XDG_STATE_HOME"]);
  assert.doesNotMatch(units.service, /NoNewPrivileges/);
});

test("RMT-R1: the units live in the folder the user's manager reads", () => {
  assert.deepEqual(uiUnitPaths({}, "/home/me"), paths);
  assert.equal(uiUnitPaths({ XDG_CONFIG_HOME: "/x/config" }, "/home/me").socket, "/x/config/systemd/user/nbs-ui.socket");
});

test("RMT-R1: a first run writes both units, reloads, then enables and starts them; a second run changes nothing", () => {
  const plan = planUiService(want, facts(fresh));
  assert.deepEqual(plan.stops, []);
  assert.deepEqual(types(plan), ["writeUserUnit", "writeUserUnit", "userDaemonReload", "enableUserUnits"]);
  assert.deepEqual(plan.actions.at(-1), { type: "enableUserUnits", units: ["nbs-ui.socket", "nbs-ui.service"] });
  assert.deepEqual(planUiService(want, facts()).actions, []);
});

test("RMT-R1: a service found stopped or not enabled is started again", () => {
  for (const service of [up({ active: "inactive", mainPid: 0 }), up({ enabled: false })]) {
    assert.deepEqual(types(planUiService(want, facts({ states: { service, socket: up() } }))), ["enableUserUnits"]);
  }
});

test("RMT-R1: the service restarts when its code, its configuration or its unit changed, or while it refuses the checkout", () => {
  const cases: Array<Partial<UiServiceFacts>> = [
    { code: "tree2" },
    { config: "conf2" },
    { record: null },
    { record: { ...record, pid: 7 } },
    { record: { ...record, secret: null, refusal: "a branch" } },
    { states: { service: up({ needReload: true }), socket: up() } },
  ];
  for (const over of cases) assert.deepEqual(planUiService(want, facts(over)).actions.at(-1), { type: "restartUserUnits", units: ["nbs-ui.service"] }, JSON.stringify(over));
  assert.deepEqual(types(planUiService(want, facts({ service: "old" }))), ["writeUserUnit", "userDaemonReload", "restartUserUnits"]);
  assert.deepEqual(planUiService(want, facts({ socket: "old" })).actions.at(-1), { type: "restartUserUnits", units: ["nbs-ui.socket", "nbs-ui.service"] });
});

test("RMT-R1: never a restart while a command runs or the service is stopping: nothing is changed, and it says so", () => {
  const cases: Array<Partial<UiServiceFacts>> = [
    { code: "tree2", service: "old", running: { label: "nbs stop shop" } },
    { code: "tree2", states: { service: up({ active: "deactivating" }), socket: up() } },
  ];
  for (const over of cases) {
    const plan = planUiService(want, facts(over));
    assert.deepEqual([plan.stops, plan.actions], [[], []]);
    assert.match(plan.notes.join("\n"), /nbs factory update again/);
  }
  assert.match(planUiService(want, facts(cases[0])).notes.join("\n"), /nbs stop shop/);
  assert.deepEqual(planUiService(want, facts({ running: { label: "nbs stop shop" } })).notes, [], "nothing to restart: nothing to say");
});

test("RMT-R1: the dry run started from the page, itself the command running, still shows the restart", () => {
  const plan = planUiService({ ...want, dryRun: true }, facts({ code: "tree2", running: { label: "nbs factory update --dry-run" } }));
  assert.deepEqual(types(plan), ["restartUserUnits"]);
  assert.match(plan.notes.join("\n"), /nbs factory update --dry-run is running/);
});

test("RMT-R1: an outdated service that runs without being enabled is enabled, and restarted too", () => {
  const states = { service: up({ enabled: false }), socket: up() };
  assert.deepEqual(types(planUiService(want, facts({ code: "tree2", states }))), ["enableUserUnits", "restartUserUnits"]);
  assert.deepEqual(planUiService(want, facts({ code: "tree2", states, running: { label: "nbs stop shop" } })).actions, []);
});

test("RMT-R1, RMT-Q8, RMT-Q15: the step stops, changing nothing, on what would leave a broken service", () => {
  const cases: Array<[Partial<UiServiceFacts>, RegExp, object?]> = [
    [{ uid: 0 }, /not as root/],
    [{ busError: "no bus" }, /no bus/],
    [{ checkoutRefusal: "HEAD is not in origin/main" }, /HEAD is not in origin\/main/],
    [{ ...fresh, engine: false }, /nbs factory update/],
    [{ ...fresh, stateRefusal: "nbs-instance is missing" }, /nbs-instance is missing/],
    [{ ...fresh, portTaken: true }, /8738.*another program/],
    [{ states: { service: up({ active: "inactive", mainPid: 0 }), socket: up({ active: "failed" }) }, portTaken: true }, /8738.*another program/],
    [{}, /plain/, { checkout: "/home/me/my nbs" }],
    [{}, /plain/, { stateHome: "/x/%h" }],
  ];
  for (const [over, reason, wanted] of cases) {
    const plan = planUiService({ ...want, ...wanted }, facts(over));
    assert.match(plan.stops.join("\n"), reason);
    assert.deepEqual(plan.actions, []);
  }
});

test("RMT-R1: ui-service is a user step that takes the host and has a dry run", () => {
  assert.equal(STEPS["ui-service"].root, false);
  const where = { repoDir: "/r", userNode: "/u/node", factoryNode: "/f/node", host: "box", dryRun: true };
  assert.deepEqual(stepInvocation({ step: "ui-service" }, where), { name: "ui-service", command: "/u/node", args: ["/r/ops/ui-service.mjs", "--host", "box", "--dry-run"] });
});

test("RMT-R1: the dry run on a new host shows the plan, with what install-host will have put there", () => {
  const plan = planUiService({ ...want, dryRun: true }, facts({ ...fresh, engine: false, stateRefusal: "nbs-instance is missing" }));
  assert.deepEqual(plan.stops, []);
  assert.equal(types(plan).length, 4);
  assert.match(plan.notes.join("\n"), /install-host/);
});

test("RMT-Q8: only merged code, unchanged outside config/hosts/, is accepted; what can't be told is refused", () => {
  assert.equal(checkoutRefusal({ inMain: true, changed: [] }), null);
  const branch = checkoutRefusal({ inMain: false, changed: [] }) ?? "";
  const changed = checkoutRefusal({ inMain: true, changed: ["ops/nbs.mjs", "ops/prune.mjs"] }) ?? "";
  const unknown = checkoutRefusal({ error: "not a git repository\nsecond line" }) ?? "";
  assert.match(branch, /origin\/main/);
  assert.match(changed, /ops\/nbs\.mjs/);
  assert.match(unknown, /not a git repository/);
  for (const refusal of [branch, changed, unknown]) assert.doesNotMatch(refusal, /\n/, "one line");
});

test("RMT-R1: the service's record is read back whole, and anything else is no record", () => {
  assert.deepEqual(parseServiceRecord(formatServiceRecord(record)), record);
  const refusing = { ...record, secret: null, refusal: "a branch" };
  assert.deepEqual(parseServiceRecord(formatServiceRecord(refusing)), refusing);
  const wrong = [null, "", "{", "[]", "{}", JSON.stringify({ ...record, pid: "42" }), JSON.stringify({ ...record, secret: 5 }), JSON.stringify({ ...record, secret: null })];
  for (const text of wrong) assert.equal(parseServiceRecord(text), null, String(text));
});

test("RMT-R1: the units' states, read from systemctl show", () => {
  const block = (id: string, active: string, pid: string) => `${pid}Id=${id}\nLoadState=loaded\nActiveState=${active}\nSubState=x\nUnitFileState=enabled\nNeedDaemonReload=no\n`;
  const states = parseUnitStates(`${block("nbs-ui.socket", "active", "")}\n${block("nbs-ui.service", "activating", "MainPID=42\n")}`);
  assert.deepEqual(states.service, { load: "loaded", active: "activating", sub: "x", mainPid: 42, enabled: true, needReload: false });
  assert.equal(states.socket.active, "active");
  assert.equal(parseUnitStates("").service.load, "not-found");
});

test("RMT-R1: nbs ui prints the link of the running service, only from the record of that very process", () => {
  const states = { service: up(), socket: up() };
  assert.deepEqual(uiAnswer({ states, record }), { kind: "link", secret: "s3cret" });
  for (const other of [null, { ...record, pid: 7 }]) assert.equal(uiAnswer({ states, record: other }).kind, "wait");
});

test("RMT-Q9: nbs ui says in one line why there is no link, and what to run", () => {
  const down = up({ active: "inactive", sub: "dead", mainPid: 0 });
  const refusing = { ...record, secret: null, refusal: "HEAD is not in origin/main" };
  const cases: Array<[Parameters<typeof uiAnswer>[0], string, RegExp]> = [
    [{ busError: "no bus" }, "none", /no bus/],
    [{ states: { service: absent, socket: absent }, record: null }, "none", /not installed.*nbs factory update.*nbs ui --foreground/],
    [{ states: { service: down, socket: up() }, record }, "none", /stopped.*nbs factory update.*nbs ui --foreground --port/],
    [{ states: { service: down, socket: up({ active: "failed" }) }, record }, "none", /8738.*another program/],
    [{ states: { service: up(), socket: up() }, record: refusing }, "none", /HEAD is not in origin\/main.*nbs ui --foreground --port/],
    [{ states: { service: up({ active: "deactivating" }), socket: up() }, record }, "none", /stopping/],
    [{ states: { service: up({ active: "activating", sub: "auto-restart", mainPid: 0 }), socket: up() }, record }, "wait", /journalctl --user -u nbs-ui/],
  ];
  for (const [given, kind, reason] of cases) {
    const answer = uiAnswer(given);
    assert.equal(answer.kind, kind, JSON.stringify(answer));
    assert.ok(answer.kind !== "link");
    assert.match(answer.why, reason);
    assert.doesNotMatch(answer.why, /\n|s3cret/);
  }
});
