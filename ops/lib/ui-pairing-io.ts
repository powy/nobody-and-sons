// RMT-R5: the store of pairing codes and devices, read and written under one lock: nbs ui pair makes a code, the
// interface's server tries one. The decisions are in ops/lib/ui-pairing.ts.
import type { Rights } from "./ui-pairing.ts";

export const DEVICES_FILE = "devices.json";

const notBuilt = (): never => {
  throw new Error("not built yet");
};

/** Makes a new code for the next device, in place of any other; the code itself is only in the answer. */
export const makeCode = async (_folder: string, _asked: { name: string | null; rights: Rights }, _clock: () => Date): Promise<{ ok: true; code: string; name: string } | { ok: false; why: string }> => notBuilt();

/** Tries a code as typed. The right one makes a device of this login; its secret is only in the answer. `why` is for the log, never for the device. */
export const pairDevice = async (_folder: string, _typed: { code: string; login: string }, _clock: () => Date): Promise<{ ok: true; secret: string } | { ok: false; why: string }> => notBuilt();
