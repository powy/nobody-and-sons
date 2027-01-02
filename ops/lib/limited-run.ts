// A command run with a time limit, for the forms of nbs pr that ask no question and so never wait for anybody (spec
// docs/specs/SND-send-without-typing.md, Constraints).
import { spawnSync } from "node:child_process";
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

/** SND, Constraints: what each network or wrapper command gets, as the timer's service. */
export const COMMAND_LIMIT_MS = 10 * 60 * 1000;

/** A time limit as a message gives it. */
export const inWords = (milliseconds: number): string => (milliseconds % 60_000 === 0 ? `${milliseconds / 60_000} min` : `${milliseconds / 1000} s`);

/**
 * spawnSync, ended after timeoutMs (none: never), its error then saying so in words. SIGKILL by default, which no
 * command can ignore; a command run through sudo needs SIGTERM, the signal sudo passes on to what it runs (tried on the
 * test host, sudo 1.9.15: limited-run.testhost.ts). One that ignored SIGTERM would still be waited for. Only the
 * command is ended: what it started itself (git's ssh, the wrapper's git) may run on until it ends, and isn't waited for.
 */
export const runLimited = (
  command: string,
  args: string[],
  { timeoutMs, killSignal = "SIGKILL", ...options }: Partial<SpawnSyncOptionsWithStringEncoding> & { timeoutMs?: number },
): SpawnSyncReturns<string> => {
  const result = spawnSync(command, args, { ...options, encoding: "utf8", ...(timeoutMs === undefined ? {} : { timeout: timeoutMs, killSignal }) });
  const timedOut = timeoutMs !== undefined && result.error !== undefined && "code" in result.error && result.error.code === "ETIMEDOUT";
  return timedOut ? { ...result, error: new Error(`no answer in ${inWords(timeoutMs)}`) } : result;
};
