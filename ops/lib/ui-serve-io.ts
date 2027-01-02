// RMT-R3: the edge of nbs ui serve: asks the host's tailscale command and runs what ops/lib/ui-serve-plan.ts decided.
import { spawnSync } from "node:child_process";
import { userInfo } from "node:os";
import type { TailscaleAnswers, Told } from "./ui-serve-plan.ts";

const ASK_TIMEOUT_MS = 30_000;

/** What a tailscale command that only reads says; null when there is no such command on this host. */
const ask = (...args: string[]): Told | null => {
  const ran = spawnSync("tailscale", args, { encoding: "utf8", timeout: ASK_TIMEOUT_MS });
  if (ran.error) return (ran.error as NodeJS.ErrnoException).code === "ENOENT" ? null : { ok: false, why: ran.error.message };
  return ran.status === 0 ? { ok: true, text: ran.stdout } : { ok: false, why: ran.stderr.trim().split("\n")[0] || `it ended with ${ran.status}` };
};

/** Tailscale's answers on this machine, or null when it isn't installed. Changes nothing. */
export const askTailscale = (): TailscaleAnswers | null => {
  const status = ask("status", "--json");
  const serve = ask("serve", "status", "--json");
  const prefs = ask("debug", "prefs");
  return status && serve && prefs ? { status, serve, prefs, user: userInfo().username } : null;
};

/**
 * Runs tailscale on the user's terminal, without a time limit: the first `serve` of a tailnet may print a link that
 * turns HTTPS on, and wait for it. Returns why it failed, or null.
 */
export const runTailscale = (args: string[]): string | null => {
  const ran = spawnSync("tailscale", args, { stdio: "inherit" });
  if (ran.error) return ran.error.message;
  return ran.status === 0 ? null : `it ended with ${ran.status ?? ran.signal}`;
};
