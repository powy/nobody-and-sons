// RMT-R1 (RMT-D10, RMT-D13, RMT-Q15): the interface as the user's own service, pure part: its two units, the plan that
// installs them, the rule on the checkout it may run (RMT-Q8), its record, and what nbs ui answers. The reads are in
// ops/lib/ui-service-io.ts; the program the unit starts is ops/ui-service-start.mjs.
import { join, dirname } from "node:path";
import { ENGINE_LINK, NODE_BIN } from "./layout.mjs";
import { emptyPlan } from "./plan.mjs";
import { isRunning, lingerNotes, PLAIN_PATH, unitPaths, userUnitStops } from "./prune-timer-plan.mjs";
import { RUN_TIMEOUT_MINUTES } from "./ui-actions.mjs";
import { DEFAULT_UI_PORT, UI_ADDRESS } from "./ui.mjs";

export const UI_SERVICE = "nbs-ui.service";
export const UI_SOCKET = "nbs-ui.socket";
/** The program the unit starts, in the installed engine. */
export const START_SCRIPT = "ops/ui-service-start.mjs";
/** What START_SCRIPT exits with to be started again at once by its unit: the checkout it refused is accepted now. */
export const START_AGAIN = 75;

export type UnitPaths = { service: string; socket: string };
/** The two unit files' contents. */
type UnitTexts = { service: string; socket: string };
export type UiServiceWant = { hostName: string; stateHome: string | null; checkout: string; paths: UnitPaths; dryRun: boolean };
/** One unit as systemctl show says it. */
export type UnitState = { load: string; active: string; sub: string; mainPid: number; enabled: boolean; needReload: boolean };
export type UnitStates = { service: UnitState; socket: UnitState };
/**
 * What the running service says of itself in <state>/ui/service.json (mode 600): its process, and either the launch
 * secret of UI-R11 or why it refuses the checkout; code and config: what it loaded, so the step knows when to restart it.
 */
export type ServiceRecord = { pid: number; secret: string | null; refusal: string | null; code: string; config: string };
export type UiServiceFacts = {
  uid: number;
  unitFolderError?: string;
  busError?: string;
  linger: boolean | null;
  /** the installed engine has START_SCRIPT */
  engine: boolean;
  /** each unit file's text, null when missing */
  service: string | null;
  socket: string | null;
  states: UnitStates;
  record: ServiceRecord | null;
  /** the checkout's code and the host's configuration now */
  code: string;
  config: string;
  checkoutRefusal: string | null;
  stateRefusal: string | null;
  /** another program listens where the socket unit would */
  portTaken: boolean;
  /** the command running (UI-D10's marker) */
  running: { label: string } | null;
};
type Action = { type: string; [field: string]: unknown };
type Plan = { stops: string[]; actions: Action[]; notes: string[] };

/** Where the units live: the folder the user manager reads, as for the timers (PRN-D16). */
export const uiUnitPaths = (env: Record<string, string | undefined>, home: string): UnitPaths => {
  const { service } = unitPaths(env, home, "nbs-ui");
  return { service, socket: join(dirname(service), UI_SOCKET) };
};

/**
 * The units. The socket holds the port whatever happens to the service (RMT-Q15): neither has a start or trigger limit,
 * since reaching one makes systemd fail the socket and free the port. Without NoNewPrivileges: some commands of the page
 * use sudo -n. RMT-D13: a stop signals the server alone, which lets its command end.
 */
export const uiUnits = ({ hostName, stateHome, checkout }: Pick<UiServiceWant, "hostName" | "stateHome" | "checkout">): UnitTexts => ({
  service: [
    "[Unit]",
    "Description=nbs ui: the interface of the factory (RMT-R1)",
    `Requires=${UI_SOCKET}`,
    `After=${UI_SOCKET}`,
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/${START_SCRIPT} --checkout ${checkout} --host ${hostName}`,
    // PRN-D16: the state folder of the session that installs, never one the user manager has of its own.
    ...(stateHome ? [`Environment=XDG_STATE_HOME=${stateHome}`] : ["UnsetEnvironment=XDG_STATE_HOME"]),
    "Restart=on-failure",
    "RestartSec=3",
    `SuccessExitStatus=${START_AGAIN}`,
    `RestartForceExitStatus=${START_AGAIN}`,
    "KillMode=process",
    `TimeoutStopSec=${RUN_TIMEOUT_MINUTES + 5}min`,
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n"),
  socket: [
    "[Unit]",
    "Description=The port of nbs ui, held while its service is down (RMT-Q15)",
    "StartLimitIntervalSec=0",
    "",
    "[Socket]",
    `ListenStream=${UI_ADDRESS}:${DEFAULT_UI_PORT}`,
    "TriggerLimitIntervalSec=0",
    "",
    "[Install]",
    "WantedBy=sockets.target",
    "",
  ].join("\n"),
});

/** What git says of the checkout: HEAD in origin/main, the tracked files changed outside config/hosts/; or why it can't. */
export type CheckoutFacts = { error: string } | { inMain: boolean; changed: string[] };

/** RMT-Q8: why the service must not run this checkout, in one line, or null. What can't be told is refused. */
export const checkoutRefusal = (facts: CheckoutFacts): string | null => {
  if ("error" in facts) return `git can't tell whether the checkout holds merged code (${facts.error.trim().split("\n")[0]})`;
  if (!facts.inMain) return "the checkout's HEAD is not in origin/main: the service runs merged code only";
  const [first, ...others] = facts.changed;
  return first ? `the checkout has changed files outside config/hosts/ (${first}${others.length ? ` and ${others.length} more` : ""}): the service runs merged code only` : null;
};

/** The record as service.json holds it: one JSON line, read back by parseServiceRecord. */
export const formatServiceRecord = (record: ServiceRecord): string => `${JSON.stringify(record)}\n`;

/** The record, or null when the text isn't one: exactly one of the secret and the refusal is there. */
export const parseServiceRecord = (text: string | null): ServiceRecord | null => {
  let value: unknown;
  try {
    value = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object") return null;
  const { pid, secret, refusal, code, config } = value as Record<string, unknown>;
  if (typeof pid !== "number" || !Number.isInteger(pid) || typeof code !== "string" || typeof config !== "string") return null;
  if (typeof secret === "string" && refusal === null) return { pid, secret, refusal, code, config };
  return secret === null && typeof refusal === "string" ? { pid, secret, refusal, code, config } : null;
};

/** The properties parseUnitStates reads, for systemctl show. */
export const UNIT_PROPERTIES = "Id,LoadState,ActiveState,SubState,MainPID,UnitFileState,NeedDaemonReload";

/** Both units' states, from `systemctl show`: a block of KEY=VALUE lines for each. A unit it doesn't name is absent. */
export const parseUnitStates = (text: string): UnitStates => {
  const blocks = text.split(/\n\s*\n/).map((block) => Object.fromEntries(block.split("\n").map((line) => [line.slice(0, line.indexOf("=")), line.slice(line.indexOf("=") + 1)])) as Record<string, string | undefined>);
  const stateOf = (unit: string): UnitState => {
    const shown = blocks.find((block) => block.Id === unit) ?? {};
    return {
      load: shown.LoadState ?? "not-found",
      active: shown.ActiveState ?? "inactive",
      sub: shown.SubState ?? "dead",
      mainPid: Number(shown.MainPID ?? 0),
      enabled: shown.UnitFileState === "enabled",
      needReload: shown.NeedDaemonReload === "yes",
    };
  };
  return { service: stateOf(UI_SERVICE), socket: stateOf(UI_SOCKET) };
};

const PORT_TAKEN = `port ${DEFAULT_UI_PORT} of ${UI_ADDRESS} is held by another program (an nbs ui left in a terminal? ss -ltnp shows it)`;

/** UI-R1, RMT-R1: why nbs ui --foreground can't have its port, in one line; held: by the service's socket. */
export const portInUse = (port: number, held: boolean): string =>
  held
    ? `nbs ui: the interface's service holds port ${port} (nbs ui prints its link): choose another with --port.`
    : `nbs ui: port ${port} is in use by another program: choose another with --port.`;

/** The record, when it is the running process's own; a dead process's says nothing. */
const ownRecord = (states: UnitStates, record: ServiceRecord | null) => (record && record.pid === states.service.mainPid ? record : null);

const stop = (reason: string): Plan => ({ ...emptyPlan(), stops: [reason] });

/**
 * RMT-R1: the plan of the step ui-service: the units written when they differ, enabled and started; the service
 * restarted, without waiting for it, when it runs something else than what is there now. Never under a command: then
 * nothing is changed, so the next run still sees the difference.
 */
export const planUiService = (want: UiServiceWant, facts: UiServiceFacts): Plan => {
  const guards = userUnitStops("ui-service", facts);
  if (guards.length) return { ...emptyPlan(), stops: guards };
  const quoted = [want.checkout, want.stateHome].find((path) => path !== null && !PLAIN_PATH.test(path));
  if (quoted) return stop(`${JSON.stringify(quoted)} has characters systemd would need quoted: use a plain absolute path for the checkout and XDG_STATE_HOME, then run again`);
  if (facts.checkoutRefusal) return stop(`${facts.checkoutRefusal}; put it right (git status), then run nbs factory update again`);
  const missing = [...(facts.engine ? [] : [`the installed engine has no ${START_SCRIPT} (none yet, or older than this code)`]), ...(facts.stateRefusal ? [facts.stateRefusal] : [])];
  if (missing.length && !want.dryRun) return { ...emptyPlan(), stops: missing.map((reason) => `${reason}: run nbs factory update (install-host puts it in place), then again`) };
  const { service, socket } = facts.states;
  if (facts.portTaken) return stop(`${PORT_TAKEN}: stop it, then run again`);
  const units = uiUnits(want);
  const socketChanged = facts.socket !== units.socket;
  const writes = [
    ...(socketChanged ? [{ type: "writeUserUnit", path: want.paths.socket, content: units.socket }] : []),
    ...(facts.service === units.service ? [] : [{ type: "writeUserUnit", path: want.paths.service, content: units.service }]),
  ];
  const serving = isRunning(service.active);
  const up = serving && isRunning(socket.active) && service.enabled && socket.enabled;
  const loaded = ownRecord(facts.states, facts.record);
  const needReload = service.needReload || socket.needReload;
  const current = loaded !== null && loaded.refusal === null && loaded.code === facts.code && loaded.config === facts.config && !writes.length && !needReload;
  const notes = [...missing.map((reason) => `${reason}: install-host, which runs first in nbs factory init|update, puts it in place`), ...lingerNotes(facts.linger, "the interface")];
  // Being stopped, it waits for its command; a start asked now would wait with it.
  const stopping = service.active === "deactivating";
  if (up && current && !stopping) return { ...emptyPlan(), notes };
  const busy = stopping ? "the service is stopping once the command it runs has ended" : serving && !current && facts.running ? `${facts.running.label} is running` : null;
  // The page's own dry run of factory update is the command running: it still shows what a real run would do.
  if (busy && !want.dryRun) return { ...emptyPlan(), notes: [...notes, `${busy}: nothing is changed; run nbs factory update again once it has ended`] };
  const reload = writes.length || needReload ? [{ type: "userDaemonReload" }] : [];
  const enable = up ? [] : [{ type: "enableUserUnits", units: [UI_SOCKET, UI_SERVICE] }];
  // Enabling starts what is stopped, and leaves a running service as it is.
  const restart = serving && !current ? [{ type: "restartUserUnits", units: socketChanged || socket.needReload ? [UI_SOCKET, UI_SERVICE] : [UI_SERVICE] }] : [];
  return { ...emptyPlan(), actions: [...writes, ...reload, ...enable, ...restart], notes: busy ? [...notes, `${busy}: a real run changes nothing until it has ended`] : notes };
};

/** What nbs ui does: print the link, look again (the service is starting), or say why there is none. */
export type UiAnswer = { kind: "link"; secret: string } | { kind: "wait" | "none"; why: string };

/** RMT-Q9: what nbs ui answers, each reason in one line with what to run. */
export const uiAnswer = (facts: { busError: string } | { busError?: undefined; states: UnitStates; record: ServiceRecord | null }): UiAnswer => {
  const elsewhere = "nbs ui --foreground --port <n>";
  if (facts.busError !== undefined) return { kind: "none", why: `systemctl --user can't reach your user manager (${facts.busError}): run this from your own login session, or ${elsewhere}` };
  const { service, socket } = facts.states;
  const record = ownRecord(facts.states, facts.record);
  if (service.load !== "loaded") return { kind: "none", why: "the interface's service is not installed: run nbs factory update, or nbs ui --foreground" };
  if (service.active === "active" && record?.secret) return { kind: "link", secret: record.secret };
  if (service.active === "active" && record?.refusal) return { kind: "none", why: `the interface's service refuses to run: ${record.refusal}; once put right it serves again within a minute, or run ${elsewhere}` };
  if (service.active === "deactivating") return { kind: "none", why: `the interface's service is stopping, once the command it runs has ended: try again then, or run ${elsewhere}` };
  if (isRunning(service.active)) return { kind: "wait", why: `the interface's service is starting, keeps failing, or refuses to run where it can't write why: journalctl --user -u nbs-ui says why; try again, or run ${elsewhere}` };
  if (!isRunning(socket.active)) return { kind: "none", why: socket.active === "failed" ? `the interface's service is stopped: ${PORT_TAKEN}: stop it, then run nbs factory update` : "the interface's service is stopped: run nbs factory update, or nbs ui --foreground" };
  return { kind: "none", why: `the interface's service is stopped: run nbs factory update, or ${elsewhere} (${UI_SOCKET} holds port ${DEFAULT_UI_PORT})` };
};
