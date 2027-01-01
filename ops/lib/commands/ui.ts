import { DEFAULT_UI_PORT, UI_ADDRESS } from "../ui.mjs";
import type { CommandModule, CommandRun } from "./types.ts";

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
  ],
  spec: { port: true },
  options: { port: { type: "string" }, foreground: { type: "boolean" } },
  checks: {
    afterArguments: [
      ({ values, command, named }) => (values.port !== undefined && command !== "ui" ? `nbs ${named} has no --port` : null),
      ({ values, command, named }) => (values.foreground && command !== "ui" ? `nbs ${named} has no --foreground` : null),
      ({ values, command, named }) => (values["dry-run"] && command === "ui" ? `nbs ${named} has no --dry-run: it changes nothing by itself` : null),
    ],
    last: [
      ({ values, command }) => (command === "ui" && parsePort(values.port) === undefined ? "--port expects a number from 1 to 65535" : null),
      // RMT-Q7, RMT-Q9: the service has one port.
      ({ values, command }) => (command === "ui" && values.port !== undefined && !values.foreground ? `--port goes with --foreground: the service listens on ${DEFAULT_UI_PORT}` : null),
    ],
  },
};

/** How long nbs ui waits for a service that is starting. */
const STARTING_TRIES = 20;
const STARTING_WAIT_MS = 500;

/** RMT-R1: prints the link of the running service, or why there is none (exit 1); with --foreground, serves in this terminal. */
export const run: CommandRun = async ({ config, commandLine, say, complain }) => {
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
