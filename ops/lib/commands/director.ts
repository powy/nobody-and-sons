import { branchRefusal } from "../pr-plan.mjs";
import type { CommandModule } from "./types.ts";

/** CMD-R13: what a scheduled stop's time may hold: systemd calendar syntax, nothing the shell reads. */
const STOP_TIME = /^[A-Za-z0-9*][A-Za-z0-9 :*,.\/~+-]{0,63}$/;

// CMD-R11, CMD-R12, CMD-R22: the director alone, in a running VM.
export const director: CommandModule = {
  name: "director",
  usage: [
    "  director start|stop <project>            start the director in the running VM, or stop it cleanly (asked to wrap up first)",
    "  director stop <project> --at <time>      schedule that clean stop in the VM (a systemd calendar time); --cancel removes it",
    "  director pause|resume <project>          start nothing new, letting what runs (sessions, checks) end, until resume; only merges on main are recorded meanwhile",
    "  director approve-spec <project> <branch> approve the specs of a mailbox branch before its merge, at the version it holds now: the items stacked on it may start",
    "  director send <project> <folder>         a prepared roadmap folder (roadmap.md, goals.md, settings.json, cuts/, briefs/) into the director's, once the VM's check accepts it",
    "  director prove-builders <project> <n>    have the director run the full check n times at once (2 to 8): the proof that lets maxConcurrentTasks count up to n",
    "  director suite <project> [<branch>]      have the director run the big tests (suiteCommand) before any new item: every stack that lacks a pass, or a branch's stack up to it",
  ],
  // REV-R6, CHK-D12: approve-spec and suite, the actions that take a branch (suite may go without); CUT-R11: send, the one that takes a folder; DIR-R16:
  // prove-builders, the one that takes a number.
  spec: {
    actions: ["start", "stop", "pause", "resume", "approve-spec", "send", "prove-builders", "suite"],
    target: "a project name",
    schedule: "stop",
    branch: "a branch (<type>/<slug>)",
    branchActions: ["approve-spec", "suite"],
    folderAction: "send",
    buildersAction: "prove-builders",
  },
  options: { at: { type: "string" }, cancel: { type: "boolean" } },
  checks: {
    arguments: [
      ({ command, action, branch, named }) =>
        command === "director" && action === "approve-spec" && !branch ? `nbs ${named} expects a branch (<type>/<slug>) after the project` : null,
      // Checked here: the VM's shell reads it.
      ({ command, action, branch }) => (command === "director" && action === "suite" && branch !== undefined ? branchRefusal(branch) : null),
      ({ command, action, folder, named }) => (command === "director" && action === "send" && !folder ? `nbs ${named} expects a folder after the project` : null),
      ({ command, action, builders, named }) =>
        command === "director" && action === "prove-builders" && !/^[2-8]$/.test(builders ?? "") ? `nbs ${named} expects a number of builders from 2 to 8 after the project` : null,
    ],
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
