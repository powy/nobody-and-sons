#!/usr/bin/env node
// Installs the interface as your own systemd user service (spec docs/specs/RMT-remote-interface.md, RMT-R1):
// ~/.config/systemd/user/nbs-ui.service and nbs-ui.socket, which holds its port while the service is down (RMT-Q15).
// The service runs this checkout, only while it holds merged code (RMT-Q8): on a branch, this step refuses. Restarts
// the service when the code or the host's file changed, never while a command of the page runs. Idempotent. The last
// step of nbs factory init|update; nbs ui then prints the link.
// Usage: node ops/ui-service.mjs [--host <name>] [--dry-run]
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { userStatePaths } from "./lib/layout.mjs";
import { stateHomeOf } from "./lib/prune-timer-plan.mjs";
import { markedRun } from "./lib/ui-server.mjs";
import { configDigest, observeCheckout, observeUnits, portTaken, readServiceRecord } from "./lib/ui-service-io.ts";
import { checkoutRefusal, planUiService, START_SCRIPT, uiUnitPaths } from "./lib/ui-service-plan.ts";
import { userStateRefusal } from "./lib/user-state.mjs";
import { ran, readOrNull, runUserTimerStep, systemctlUser } from "./lib/user-timer-io.mjs";

const checkout = fileURLToPath(new URL("..", import.meta.url)).replace(/\/$/, "");

const observe = async (want, { config, busError }) => {
  const paths = userStatePaths(config, process.env, homedir());
  const { facts, code } = observeCheckout(checkout);
  const states = observeUnits();
  return {
    service: readOrNull(want.paths.service),
    socket: readOrNull(want.paths.socket),
    states,
    record: readServiceRecord(paths.ui),
    code,
    config: configDigest(config),
    checkoutRefusal: checkoutRefusal(facts),
    stateRefusal: userStateRefusal(config),
    portTaken: !busError && states.socket.active !== "active" && (await portTaken()),
    running: markedRun(paths.uiRuns),
  };
};

const applyMore = ({ type, units }) => {
  const words = { enableUserUnits: ["enable", "--now"], restartUserUnits: ["restart", "--no-block"] }[type];
  if (!words) throw new Error(`unknown action type: ${type}`);
  return ran(systemctlUser(...words, ...units), `systemctl --user ${[...words, ...units].join(" ")}`);
};

process.exitCode = await runUserTimerStep({
  step: "ui-service",
  engineFile: START_SCRIPT,
  pathsOf: uiUnitPaths,
  wantOf: ({ hostName, paths, dryRun }) => ({ hostName, stateHome: stateHomeOf(process.env), checkout, paths, dryRun }),
  observeMore: observe,
  applyMore,
  plan: planUiService,
});
