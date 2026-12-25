import { DEFAULT_UI_PORT } from "../ui.mjs";
import type { CommandModule } from "./types.ts";

/** UI-R1: the port of nbs ui, the default when absent; undefined when not a port number. */
export const parsePort = (text: string | boolean | undefined): number | undefined => {
  if (text === undefined) return DEFAULT_UI_PORT;
  const port = typeof text === "string" && /^[0-9]{1,5}$/.test(text) ? Number(text) : 0;
  return port >= 1 && port <= 65535 ? port : undefined;
};

// UI-R1: the interface; it changes nothing by itself (its actions have their own dry run, UI-Q6).
export const ui: CommandModule = {
  name: "ui",
  usage: ["  ui [--port <n>]                          the interface on http://127.8.7.38:<n> (default 8738): every project's state"],
  spec: { port: true, noDryRun: true },
  options: { port: { type: "string" } },
  checks: {
    afterArguments: [
      ({ values, command, named }) => (values.port !== undefined && command !== "ui" ? `nbs ${named} has no --port` : null),
      ({ values, command, named }) => (values["dry-run"] && command === "ui" ? `nbs ${named} has no --dry-run: it changes nothing by itself` : null),
    ],
    last: [({ values, command }) => (command === "ui" && parsePort(values.port) === undefined ? "--port expects a number from 1 to 65535" : null)],
  },
};
