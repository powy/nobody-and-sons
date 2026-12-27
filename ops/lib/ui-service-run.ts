// RMT-R1: the interface served by its service, from the checkout: loaded by the installed engine's
// ops/ui-service-start.mjs only once it has accepted this checkout (RMT-Q8).
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatConfigErrors, loadConfig } from "./config.mjs";
import { userStatePaths } from "./layout.mjs";
import { serveUi } from "./ui-server.mjs";
import { configDigest, observeCheckout, writeServiceRecord } from "./ui-service-io.ts";
import { checkoutRefusal } from "./ui-service-plan.ts";
import { userStateRefusal } from "./user-state.mjs";

type Line = (line: string) => void;

/**
 * Serves on the socket `fd` until the service is stopped, with a new launch secret written in the service's record.
 * `code` is the checkout's as checked just before. Returns why it can't serve, or the exit status when it couldn't listen.
 */
export const serveCheckout = async ({ checkout, hostName, fd, code, say, complain }: { checkout: string; hostName: string; fd: number; code: string; say: Line; complain: Line }): Promise<{ refusal: string } | { exit: number }> => {
  const loaded = loadConfig(join(checkout, "config/"), hostName);
  if (!("config" in loaded)) return { refusal: `configuration error: ${formatConfigErrors(loaded.errors).trim().replace(/\s*\n\s*/g, "; ")}` };
  const { config } = loaded;
  const stateRefusal = userStateRefusal(config);
  if (stateRefusal) return { refusal: stateRefusal };
  const secret = randomBytes(24).toString("base64url");
  try {
    writeServiceRecord(userStatePaths(config, process.env, homedir()).ui, { pid: process.pid, secret, refusal: null, code, config: configDigest(config) });
  } catch (error) {
    return { refusal: `its launch secret can't be written: ${error instanceof Error ? error.message : error}` };
  }
  return { exit: await serveUi(config, { port: 0, say, complain, service: { fd, secret, refuseRun: () => checkoutRefusal(observeCheckout(checkout).facts) } }) };
};
