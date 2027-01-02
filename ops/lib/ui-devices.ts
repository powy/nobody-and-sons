// RMT-R6: managing the paired devices, the pure part: which ones went unseen too long, the list nbs ui devices
// prints, and what nbs ui unpair removes. The store is read and written by ops/lib/ui-pairing-io.ts.
import { DEVICE_DAYS } from "./ui-pairing.ts";
import type { Device, PairingStore } from "./ui-pairing.ts";

const DEVICE_MS = DEVICE_DAYS * 24 * 60 * 60 * 1000;

/** The store without the devices not seen for 90 days (RMT-Q3): they are refused, and gone at the store's next write. */
export const withoutUnseen = (store: PairingStore, now: Date): PairingStore => ({
  ...store,
  devices: store.devices.filter(({ lastSeen }) => now.getTime() - Date.parse(lastSeen) < DEVICE_MS),
});

/** The store without the device of this name, or a refusal that lists the names there are. */
export const withoutDevice = (store: PairingStore, typed: string): { ok: true; store: PairingStore } | { ok: false; why: string } => {
  // RMT-D21: names are kept in composed form.
  const name = typed.normalize("NFC");
  const devices = store.devices.filter((device) => device.name !== name);
  if (devices.length < store.devices.length) return { ok: true, store: { ...store, devices } };
  // Quoted as JSON: what was typed may hold a control character.
  const names = devices.map((device) => JSON.stringify(device.name)).join(", ");
  return { ok: false, why: names ? `no device is named ${JSON.stringify(name)}: the paired devices are ${names}` : "no device is paired" };
};

/** A stored time, in UTC, to the minute. */
export const minuteOf = (time: string): string => new Date(time).toISOString().slice(0, 16).replace("T", " ");

/** The lines of nbs ui devices: one a device under a heading, times in UTC; never anything of a secret. */
export const deviceLines = (devices: Device[]): string[] => {
  if (devices.length === 0) return ["No device is paired."];
  const rows = [
    ["Name", "Login", "Rights", "Paired on (UTC)", "Last seen (UTC)"],
    ...devices.map(({ name, login, rights, created, lastSeen }) => [name, login, rights, minuteOf(created), minuteOf(lastSeen)]),
  ];
  const widths = rows[0].map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column])).join("  ").trimEnd());
};
