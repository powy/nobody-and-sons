// RMT-R6: managing the paired devices, the pure part: which ones are forgotten, the list nbs ui devices prints, and
// what nbs ui unpair removes. The store is read and written by ops/lib/ui-pairing-io.ts.
import type { Device, PairingStore } from "./ui-pairing.ts";

const notBuilt = (): never => {
  throw new Error("RMT-S7: not built yet");
};

/** The store without the devices not seen for 90 days: they are refused, and gone at the store's next write. */
export const withoutUnseen = (_store: PairingStore, _now: Date): PairingStore => notBuilt();

/** The store without the device of this name, or a refusal that lists the names there are. */
export const withoutDevice = (_store: PairingStore, _name: string): { ok: true; store: PairingStore } | { ok: false; why: string } => notBuilt();

/** The lines of nbs ui devices: one a device under a heading, times in UTC; never anything of a secret. */
export const deviceLines = (_devices: Device[]): string[] => notBuilt();
