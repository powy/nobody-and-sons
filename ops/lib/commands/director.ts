import type { CommandModule } from "./types.ts";

/** CMD-R13: what a scheduled stop's time may hold: systemd calendar syntax, nothing the shell reads. */
const STOP_TIME = /^[A-Za-z0-9*][A-Za-z0-9 :*,.\/~+-]{0,63}$/;

// CMD-R11, CMD-R12: the director alone, in a running VM.
export const director: CommandModule = {
  name: "director",
  usage: [
    "  director start|stop <project>            start the director in the running VM, or stop it cleanly (asked to wrap up first)",
    "  director stop <project> --at <time>      schedule that clean stop in the VM (a systemd calendar time); --cancel removes it",
  ],
  spec: { actions: ["start", "stop"], target: "a project name", schedule: "stop" },
  options: { at: { type: "string" }, cancel: { type: "boolean" } },
  checks: {
    // CMD-R13: --at and --cancel, only for nbs director stop, never both; the time checked here first, then in the VM.
    last: [
      ({ values, command, action }) =>
        (values.at !== undefined || values.cancel) && !(command === "director" && action === "stop") ? "--at and --cancel are only for nbs director stop" : null,
      ({ values }) => (values.at !== undefined && values.cancel ? "--at and --cancel can't go together" : null),
      ({ values }) =>
        values.at !== undefined && !STOP_TIME.test(String(values.at))
          ? `--at expects a systemd calendar time (starting with a letter, a digit or *, then letters, digits, spaces and : - * , . / ~ + only, at most 64): ${JSON.stringify(values.at)}`
          : null,
    ],
  },
};
