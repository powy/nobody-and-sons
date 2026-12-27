#!/usr/bin/env node
// Started by nbs-ui.service (spec docs/specs/RMT-remote-interface.md, RMT-R1), from the installed engine, with the
// socket nbs-ui.socket holds. Checks that the checkout holds merged code (RMT-Q8) before loading any file of it, then
// serves the interface from it. While it refuses, it answers 503 to everything, says why in the service's record (nbs
// ui reads it), still stops a command left behind past its limit (UI-D10), and checks again every minute.
// Usage: node ops/ui-service-start.mjs --checkout <folder> --host <name>   (by systemd only)
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { loadConfig } from "./lib/config.mjs";
import { userStatePaths } from "./lib/layout.mjs";
import { SECURITY_HEADERS, securityHeaderLines } from "./lib/ui.mjs";
import { MARKER_CHECK_MS, sweepLeftBehind } from "./lib/ui-server.mjs";
import { observeCheckout, writeServiceRecord } from "./lib/ui-service-io.ts";
import { checkoutRefusal, START_AGAIN } from "./lib/ui-service-plan.ts";
import { userStateRefusal } from "./lib/user-state.mjs";

/** The first descriptor systemd passes (sd_listen_fds). */
const SOCKET_FD = 3;
const say = (line) => console.log(line);
const complain = (line) => console.error(line);
const { values } = parseArgs({ options: { checkout: { type: "string" }, host: { type: "string" } } });
const { checkout, host: hostName } = values;

/** Serves from the checkout; returns only when it refuses, with the reason. */
const serveUnlessRefused = async () => {
  const { facts, code } = observeCheckout(checkout);
  const refusal = checkoutRefusal(facts);
  if (refusal) return refusal;
  try {
    const { serveCheckout } = await import(pathToFileURL(join(checkout, "ops/lib/ui-service-run.ts")).href);
    const result = await serveCheckout({ checkout, hostName, fd: SOCKET_FD, code, say, complain });
    if (result.refusal === undefined) process.exit(result.exit);
    return result.refusal;
  } catch (error) {
    return `the checkout's interface can't be started: ${String(error?.message ?? error).split("\n")[0]}`;
  }
};

/** Holds the socket with bare 503s: no cookie, address or body is looked at. */
const answerUnavailable = () => {
  const server = createServer((_request, response) => {
    response.writeHead(503, { ...SECURITY_HEADERS, Connection: "close" });
    response.end();
  });
  server.on("clientError", (_error, socket) => {
    if (!socket.writable) return socket.destroy();
    return socket.end(["HTTP/1.1 503 Service Unavailable", ...securityHeaderLines(), "Content-Length: 0", "Connection: close", "", ""].join("\r\n"));
  });
  server.on("error", (error) => {
    complain(`nbs ui: cannot listen on the socket of nbs-ui.socket: ${error.message}`);
    process.exit(1);
  });
  server.listen({ fd: SOCKET_FD });
};

const refuse = (first) => {
  // The engine's own copy of the configuration: the checkout's may be what is refused.
  const loaded = loadConfig(fileURLToPath(new URL("../config/", import.meta.url)), hostName);
  const paths = loaded.ok ? userStatePaths(loaded.config, process.env, homedir()) : null;
  if (!paths) complain("nbs ui: the installed engine's configuration can't be read (run nbs factory update): nbs ui can't say why the service refuses, and a command left behind is not stopped");
  const tell = (refusal) => {
    complain(`nbs ui: refusing to run, answering 503: ${refusal}`);
    try {
      // LAY-R4: the instance folder is install-host's to make, never this record's.
      if (paths && !userStateRefusal(loaded.config)) writeServiceRecord(paths.ui, { pid: process.pid, secret: null, refusal, code: "", config: "" });
    } catch (error) {
      complain(`nbs ui: cannot write why in ${paths.ui}: ${error.message}`);
    }
  };
  const sweep = () => paths && sweepLeftBehind({ runs: paths.uiRuns, complain });
  answerUnavailable();
  tell(first);
  sweep();
  let told = first;
  setInterval(() => {
    sweep();
    const refusal = checkoutRefusal(observeCheckout(checkout).facts);
    // Loaded by a new process: what this one already imported can't be loaded again.
    if (!refusal) process.exit(START_AGAIN);
    if (refusal !== told) tell(refusal);
    told = refusal;
  }, MARKER_CHECK_MS);
};

if (!checkout || !hostName || process.env.LISTEN_PID !== String(process.pid) || process.env.LISTEN_FDS !== "1") {
  complain("nbs ui: this program is started by nbs-ui.service, with the socket of nbs-ui.socket: run nbs factory update, or nbs ui --foreground");
  process.exit(2);
}
// For this process only, never for the commands it starts.
for (const name of ["LISTEN_PID", "LISTEN_FDS", "LISTEN_FDNAMES"]) delete process.env[name];
refuse(await serveUnlessRefused());
