// RMT-R5, RMT-R6: the store of pairing codes and devices, changed under one lock: nbs ui pair makes a code, nbs ui unpair
// removes a device, the interface's server tries a code, writes when a device was last seen and removes the ones
// unseen for 90 days. The decisions are in ops/lib/ui-pairing.ts and ops/lib/ui-devices.ts.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import type { LockResult } from "./log-promote-io.ts";
import { releaseLock, takeLock } from "./pool-lock.mjs";
import { writePrivateFile } from "./private-file.ts";
import { withoutDevice, withoutUnseen } from "./ui-devices.ts";
import { afterWrongCode, CODE_LENGTH, codeFrom, countTry, formatStore, hashOfSecret, newDeviceName, normalizeCode, parseStore, withCode, withDevice, withLastSeen } from "./ui-pairing.ts";
import type { PairingStore, Rights } from "./ui-pairing.ts";
import { readOrNull } from "./user-timer-io.mjs";

const DEVICES_FILE = "devices.json";
const LOCK_TRIES = 20;
const LOCK_WAIT_MS = 150;

type Refused = { ok: false; why: string };

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/**
 * The store as its file holds it now, or why it can't be used; never throws. Needs no lock to look at: the file is
 * always written whole, then renamed.
 */
export const readStore = (folder: string): { ok: true; store: PairingStore } | Refused => {
  const path = join(folder, DEVICES_FILE);
  try {
    const parsed = parseStore(readOrNull(path));
    return parsed.ok ? parsed : { ok: false, why: `${path} can't be used: ${parsed.why}` };
  } catch (error) {
    return { ok: false, why: `${path} can't be read: ${reasonOf(error)}` };
  }
};

/**
 * One change of the store, read, made and written under its lock, so that the command and the server never lose each
 * other's. Waits a few seconds for a live holder, or not at all with one lock try. A store that can't be locked, read or
 * written is a refusal, never thrown. Makes the folder: the caller checks first that the user's state has its place
 * (userStateRefusal). `change` is synchronous: nothing else of this process runs while the lock is held. It gets the
 * store without the devices not seen for 90 days (RMT-R6), so that any write removes them, and the time now.
 */
const changeStore = async <Done extends { ok: true }>(
  folder: string,
  what: string,
  clock: () => Date,
  change: (store: PairingStore, write: (store: PairingStore) => void, now: Date) => Done | Refused,
  lockTries = LOCK_TRIES,
): Promise<Done | Refused> => {
  const path = join(folder, DEVICES_FILE);
  const lockPath = `${path}.lock`;
  try {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    let lock = takeLock(lockPath, what, new Date()) as LockResult;
    for (let index = 1; index < lockTries && !lock.ok && !("stuck" in lock); index += 1) {
      await wait(LOCK_WAIT_MS);
      lock = takeLock(lockPath, what, new Date()) as LockResult;
    }
    if (!lock.ok) {
      const why = "stuck" in lock
        ? `${lock.stuck} was left by a run that died while replacing a stale lock: once no nbs ui pair or unpair runs and no device is being paired, remove it, then try again`
        : `${path} is held by ${lock.holder.what} (PID ${lock.holder.pid}, since ${lock.holder.started}): try again when it is done`;
      return { ok: false, why };
    }
    try {
      const parsed = readStore(folder);
      if (!parsed.ok) return parsed;
      const now = clock();
      return change(withoutUnseen(parsed.store, now), (store) => writePrivateFile(folder, DEVICES_FILE, formatStore(store)), now);
    } finally {
      releaseLock(lockPath);
    }
  } catch (error) {
    return { ok: false, why: `${path} can't be read or written: ${reasonOf(error)}` };
  }
};

/** RMT-D7: slow on purpose: a fast hash of a code this short could be searched within its ten minutes. */
const hashOfCode = (code: string, salt: string): Buffer => scryptSync(normalizeCode(code), Buffer.from(salt, "hex"), 32);

/** Makes a new code for the next device, in place of any other; the code itself is only in the answer. */
export const makeCode = (folder: string, { name: asked, rights }: { name: string | null; rights: Rights }, clock: () => Date): Promise<{ ok: true; code: string; name: string } | Refused> =>
  changeStore(folder, "nbs ui pair", clock, (store, write, now) => {
    const named = newDeviceName(store.devices, asked);
    if (!named.ok) return named;
    const code = codeFrom(randomBytes(CODE_LENGTH));
    const salt = randomBytes(16).toString("hex");
    write(withCode(store, { salt, hash: hashOfCode(code, salt).toString("hex"), name: named.name, rights }, now));
    return { ok: true, code, name: named.name };
  });

/**
 * Tries a code as typed. The right one makes a device of this login; its secret is only in the answer. `why` is for the
 * log, never for the device. RMT-R8: `record` writes the pairing in the log of acts before the device is made; when it
 * can't, there is no device and the code stays.
 */
export const pairDevice = (
  folder: string,
  { code: typed, login }: { code: string; login: string },
  clock: () => Date,
  record: (device: { name: string; rights: Rights }, now: Date) => { ok: true } | Refused = () => ({ ok: true }),
): Promise<{ ok: true; secret: string } | Refused> =>
  changeStore(folder, "a device being paired", clock, (store, write, now) => {
    const counted = countTry(store, now);
    if (!counted.ok) return counted;
    // Written before the check: a server stopped in between has still counted the try (RMT-R12).
    write(counted.store);
    if (!timingSafeEqual(hashOfCode(typed, counted.code.salt), Buffer.from(counted.code.hash, "hex"))) {
      const left = afterWrongCode(counted.store);
      if (left !== counted.store) write(left);
      return { ok: false, why: left.code ? `a wrong code (try ${counted.code.tries})` : "a wrong code, the last try: the code is ended" };
    }
    const recorded = record({ name: counted.code.name, rights: counted.code.rights }, now);
    if (!recorded.ok) return recorded;
    const secret = randomBytes(32).toString("base64url");
    write(withDevice(counted.store, counted.code, { id: randomBytes(8).toString("hex"), login, secretHash: hashOfSecret(secret) }, now));
    return { ok: true, secret };
  });

/** RMT-R6: removes the device of this name: the running server refuses it from its next request. */
export const unpairDevice = (folder: string, name: string, clock: () => Date): Promise<{ ok: true } | Refused> =>
  changeStore(folder, "nbs ui unpair", clock, (store, write) => {
    const removed = withoutDevice(store, name);
    if (!removed.ok) return removed;
    write(removed.store);
    return { ok: true };
  });

/** RMT-R6: removes the devices not seen for 90 days. Never waits for the lock: they are refused meanwhile. */
export const removeUnseen = (folder: string, clock: () => Date): Promise<{ ok: true } | Refused> =>
  changeStore(
    folder,
    "unseen devices being removed",
    clock,
    (store, write) => {
      write(store);
      return { ok: true };
    },
    1,
  );

/** RMT-R6: writes that a device was seen now. Never waits for the lock: a store held by another run skips it (RMT-R5). */
export const recordSeen = (folder: string, id: string, now: Date): Promise<{ ok: true } | Refused> =>
  changeStore(
    folder,
    "a device's last-seen time",
    () => now,
    (store, write) => {
      if (!store.devices.some((device) => device.id === id)) return { ok: false, why: "the device was removed meanwhile" };
      write(withLastSeen(store, id, now));
      return { ok: true };
    },
    1,
  );
