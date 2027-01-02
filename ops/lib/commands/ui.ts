import { CODE_MINUTES, DEVICE_NAME_RULE, parseDeviceName } from "../ui-pairing.ts";
import type { Remote } from "../ui-pairing.ts";
import { DEFAULT_UI_PORT, UI_ADDRESS } from "../ui.mjs";
import type { CommandContext, CommandModule, CommandRun } from "./types.ts";

/** UI-R1: the port of nbs ui, the default when absent; undefined when not a port number. */
export const parsePort = (text: string | boolean | undefined): number | undefined => {
  if (text === undefined) return DEFAULT_UI_PORT;
  const port = typeof text === "string" && /^[0-9]{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65535 ? port : undefined;
};

// UI-R1, RMT-D10: the interface; it changes nothing by itself (its actions have their own dry run, UI-Q6).
export const ui: CommandModule = {
  name: "ui",
  usage: [
    "  ui                                       the link that opens the interface's service on this host: every project's state",
    "  ui --foreground [--port <n>]             the interface in this terminal, on http://127.8.7.38:<n> (default 8738)",
    "  ui pair [--actions] [--name <text>]      a one-time code that lets one device (a phone) into the interface from the tailnet, to read, or to act with --actions",
    "  ui devices                               the paired devices: name, login, rights, paired on, last seen",
    "  ui unpair <name>                         remove a paired device: the interface refuses it from its next request",
    "  ui serve [--off]                         let Tailscale Serve bring the tailnet to the interface (ui.remote), or stop it with --off",
  ],
  spec: { actions: ["pair", "devices", "unpair", "serve"], actionOptional: true, target: "a device's name", targetAction: "unpair", port: true },
  options: { port: { type: "string" }, foreground: { type: "boolean" }, actions: { type: "boolean" }, off: { type: "boolean" }, name: { type: "string" } },
  checks: {
    options: [
      ({ values, named }) => (values.actions && named !== "ui pair" ? "--actions is only for nbs ui pair" : null),
      ({ values, named }) => (values.off && named !== "ui serve" ? "--off is only for nbs ui serve" : null),
      ({ values, named }) => (values.name !== undefined && named !== "ui pair" ? "--name is only for nbs ui pair" : null),
    ],
    afterArguments: [
      ({ values, named }) => (values.port !== undefined && named !== "ui" ? `nbs ${named} has no --port` : null),
      ({ values, named }) => (values.foreground && named !== "ui" ? `nbs ${named} has no --foreground` : null),
      ({ values, command, action, named }) => (values["dry-run"] && command === "ui" && action && action !== "serve" ? `nbs ${named} has no --dry-run` : null),
      ({ values, named }) => (values["dry-run"] && named === "ui" ? "nbs ui has no --dry-run: it changes nothing by itself" : null),
    ],
    last: [
      ({ values }) => (values.name !== undefined && parseDeviceName(String(values.name)) === undefined ? `--name expects ${DEVICE_NAME_RULE}` : null),
      ({ values, command }) => (command === "ui" && parsePort(values.port) === undefined ? "--port expects a number from 1 to 65535" : null),
      // RMT-Q7, RMT-Q9: the service has one port.
      ({ values, command }) => (command === "ui" && values.port !== undefined && !values.foreground ? `--port goes with --foreground: the service listens on ${DEFAULT_UI_PORT}` : null),
    ],
  },
};

/** How long nbs ui waits for a service that is starting. */
const STARTING_TRIES = 20;
const STARTING_WAIT_MS = 500;

/** The folder of the store of devices, or null once the user is told why it can't be used (LAY-R6). */
const devicesFolder = async ({ config, commandLine, complain }: CommandContext): Promise<string | null> => {
  const { homedir } = await import("node:os");
  const { userStatePaths } = await import("../layout.mjs");
  const { userStateRefusal } = await import("../user-state.mjs");
  const refusal = userStateRefusal(config);
  if (refusal) complain(`nbs ui ${commandLine.action}: ${refusal}`);
  return refusal ? null : userStatePaths(config, process.env, homedir()).ui;
};

/** RMT-R5: makes a pairing code and prints it with the address to open; refused without ui.remote (exit 1). */
const runPair = async (context: CommandContext): Promise<number> => {
  const { config, commandLine, say, complain } = context;
  const { makeCode } = await import("../ui-pairing-io.ts");
  const remote = (config.ui as { remote: Remote } | undefined)?.remote;
  if (!remote) {
    complain("nbs ui pair: remote access is off: this host's file has no ui.remote (config/README.md)");
    return 1;
  }
  const folder = await devicesFolder(context);
  if (folder === null) return 1;
  const rights = commandLine.actions ? "actions" : "read";
  const made = await makeCode(folder, { name: commandLine.deviceName as string | null, rights }, () => new Date());
  if (!made.ok) {
    complain(`nbs ui pair: ${made.why}`);
    return 1;
  }
  say(`Code: ${made.code}`);
  say(`On the device, connected to the tailnet, open https://${remote.name}/pair and type it.`);
  say(`It works once, for ${CODE_MINUTES} minutes, in place of any earlier code. The device is named "${made.name}" and can ${rights === "actions" ? "read and act" : "only read (--actions lets it act)"}.`);
  return 0;
};

/** RMT-R6: prints the paired devices; it reads only. Like runUnpair, it works without ui.remote: devices outlive the key (RMT-D23). */
const runDevices = async (context: CommandContext): Promise<number> => {
  const { deviceLines, withoutUnseen } = await import("../ui-devices.ts");
  const { readStore } = await import("../ui-pairing-io.ts");
  const folder = await devicesFolder(context);
  if (folder === null) return 1;
  const read = readStore(folder);
  if (!read.ok) {
    context.complain(`nbs ui devices: ${read.why}`);
    return 1;
  }
  for (const line of deviceLines(withoutUnseen(read.store, new Date()).devices)) context.say(line);
  return 0;
};

/** RMT-R6: removes the device of the name given; an unknown name is refused (exit 1). */
const runUnpair = async (context: CommandContext): Promise<number> => {
  const { unpairDevice } = await import("../ui-pairing-io.ts");
  const folder = await devicesFolder(context);
  if (folder === null) return 1;
  const name = String(context.commandLine.target);
  const removed = await unpairDevice(folder, name, () => new Date());
  if (!removed.ok) {
    context.complain(`nbs ui unpair: ${removed.why}`);
    return 1;
  }
  context.say(`"${name}" is no longer paired: the interface refuses it from its next request.`);
  return 0;
};

/** RMT-R3: brings the tailnet to the interface through Tailscale Serve, or with --off stops it; a dry run prints what would run. A stop or a failure is exit 1. */
const runServe = async ({ config, commandLine, say, complain, dryRun }: CommandContext): Promise<number> => {
  const { offPlan, OPERATOR_LINE, setUpPlan } = await import("../ui-serve-plan.ts");
  const { askTailscale, runTailscale } = await import("../ui-serve-io.ts");
  const remoteName = (config.ui as { remote: Remote } | undefined)?.remote?.name ?? null;
  const target = `http://${UI_ADDRESS}:${DEFAULT_UI_PORT}`;
  const look = () => (commandLine.off ? offPlan({ target, tailscale: askTailscale() }) : setUpPlan({ remoteName, target, tailscale: askTailscale() }));
  const plan = look();
  if (plan.kind === "stop") {
    complain(`nbs ui serve: ${plan.why}`);
    return 1;
  }
  const done = commandLine.off
    ? "Tailscale Serve brings nothing to the interface on port 443 of this machine's current name."
    : `https://${remoteName}/ reaches the interface, for the devices paired with it (nbs ui pair).`;
  if (plan.kind === "nothing") {
    say(`Nothing to do. ${done}`);
    return 0;
  }
  for (const args of plan.commands) {
    say(`${dryRun ? "Would run" : "Running"}: tailscale ${args.join(" ")}`);
    const failure = dryRun ? null : runTailscale(args);
    if (failure) {
      // While Serve also holds a folder or a Unix socket, on any port, Tailscale takes a change from root alone.
      const next = plan.operatorKnown ? `If it asks for root, run this yourself, then this command again: sudo tailscale ${args.join(" ")}` : `If it was refused, run this once, then this command again: ${OPERATOR_LINE}`;
      complain(`nbs ui serve: tailscale failed: ${failure}. ${next}`);
      return 1;
    }
  }
  if (dryRun) return 0;
  // Read again: what is said below is what Tailscale says now, not what was asked of it.
  const after = look();
  if (after.kind !== "nothing") {
    complain(`nbs ui serve: tailscale reported no error, but tailscale serve status doesn't show the change${after.kind === "stop" ? `: ${after.why}` : ""}`);
    return 1;
  }
  say(done);
  return 0;
};

/** RMT-R1: prints the link of the running service, or why there is none (exit 1); with --foreground, serves in this terminal; with pair, devices, unpair or serve, see their own runs. */
export const run: CommandRun = async (context) => {
  const { config, commandLine, say, complain } = context;
  // Imported here, not at the top: see CommandRun.
  const { homedir } = await import("node:os");
  const { setTimeout: wait } = await import("node:timers/promises");
  const { oldLayoutNote, userStatePaths } = await import("../layout.mjs");
  const { observeUnits, readServiceRecord } = await import("../ui-service-io.ts");
  const { uiAnswer } = await import("../ui-service-plan.ts");
  const { busError } = await import("../user-timer-io.mjs");
  // WS-R9: a host that hasn't moved to the workspaces is told once.
  const note = oldLayoutNote(config);
  if (note) complain(`Note: ${note}`);
  if (commandLine.action === "pair") return runPair(context);
  if (commandLine.action === "devices") return runDevices(context);
  if (commandLine.action === "unpair") return runUnpair(context);
  if (commandLine.action === "serve") return runServe(context);
  if (commandLine.foreground) {
    const { serveUi } = await import("../ui-server.mjs");
    const port = Number(commandLine.port);
    return serveUi(config, { port, say, complain, portHeld: () => port === DEFAULT_UI_PORT && observeUnits().socket.active === "active" });
  }
  const folder = userStatePaths(config, process.env, homedir()).ui;
  const look = () => {
    const unreachable = busError();
    return uiAnswer(unreachable ? { busError: unreachable } : { states: observeUnits(), record: readServiceRecord(folder) });
  };
  let answer = look();
  for (let index = 1; index < STARTING_TRIES && answer.kind === "wait"; index += 1) {
    await wait(STARTING_WAIT_MS);
    answer = look();
  }
  if (answer.kind !== "link") {
    complain(`nbs ui: ${answer.why}`);
    return 1;
  }
  say(`nbs ui for ${config.hostName}: open http://${UI_ADDRESS}:${DEFAULT_UI_PORT}/?key=${answer.secret}`);
  say("Only this machine can reach it, and only with that address, until the interface starts again.");
  return 0;
};
