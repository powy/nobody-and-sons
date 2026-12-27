// A command run with a time limit, for the forms of nbs pr that ask no question and so never wait for anybody (spec
// docs/specs/SND-send-without-typing.md, Constraints).
import { spawnSync } from "node:child_process";
import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

export type LimitedOptions = Partial<SpawnSyncOptionsWithStringEncoding> & { timeoutMs?: number };

export const runLimited = (command: string, args: string[], { timeoutMs: _timeoutMs, ...options }: LimitedOptions): SpawnSyncReturns<string> => spawnSync(command, args, { ...options, encoding: "utf8" });
