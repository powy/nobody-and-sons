// RMT-R8: the files of the log of remote acts, in <state>/ui/: audit.jsonl, only ever added to, and refusals.jsonl,
// started again at 1 MiB. What their lines mean is in ops/lib/ui-audit.ts. Nothing here throws: each answer says why not.
import { closeSync, constants, fstatSync, fsyncSync, mkdirSync, openSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseActs, parseRefusals } from "./ui-audit.ts";
import type { ActLine, Parsed, RefusalLine } from "./ui-audit.ts";

const ACTS_FILE = "audit.jsonl";
const REFUSALS_FILE = "refusals.jsonl";
const REFUSALS_BEFORE = "refusals.1.jsonl";
const REFUSALS_MAX_BYTES = 1024 * 1024;
/** Read from a file's end: several times the 400 lines of the acts shown. */
const TAIL_BYTES = 512 * 1024;

type Refused = { ok: false; why: string };

const attempt = <Done extends object>(path: string, what: string, act: () => Done): ({ ok: true } & Done) | Refused => {
  try {
    return { ok: true, ...act() };
  } catch (error) {
    return { ok: false, why: `${path} can't be ${what}: ${error instanceof Error ? error.message : String(error)}` };
  }
};

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && error.code === "ENOENT";

/** The `length` bytes of an open file from `position`, or fewer where it ends. */
const bytesAt = (descriptor: number, position: number, length: number): Buffer => {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  for (let read = 1; read > 0 && filled < length; filled += read) read = readSync(descriptor, buffer, filled, length - filled, position + filled);
  return buffer.subarray(0, filled);
};

/** Adds one line at a file's end and flushes it; makes the file, mode 600, and its folder, mode 700. */
const appendLine = (folder: string, name: string, line: object): { ok: true } | Refused => {
  const path = join(folder, name);
  return attempt(path, "written", () => {
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const descriptor = openSync(path, constants.O_RDWR | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW, 0o600);
    try {
      const { size } = fstatSync(descriptor);
      // A line cut short by a crash or a full disk stays alone: this one starts its own.
      const isCut = size > 0 && bytesAt(descriptor, size - 1, 1).toString() !== "\n";
      writeFileSync(descriptor, `${isCut ? "\n" : ""}${JSON.stringify(line)}\n`);
      fsyncSync(descriptor);
    } finally {
      closeSync(descriptor);
    }
    return {};
  });
};

/** The whole lines of a file's last TAIL_BYTES; none when there is no file. Throws when it can't be read. */
const tailOf = (path: string): string => {
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (isMissing(error)) return "";
    throw error;
  }
  try {
    const stat = fstatSync(descriptor);
    if (!stat.isFile()) throw new Error("it is not a regular file");
    const { size } = stat;
    const start = Math.max(0, size - TAIL_BYTES);
    const text = bytesAt(descriptor, start, size - start).toString("utf8");
    return start > 0 ? text.slice(text.indexOf("\n") + 1) : text;
  } finally {
    closeSync(descriptor);
  }
};

/** Writes one line of an act, or a pairing's. The caller checks first that the user's state has its place (userStateRefusal). */
export const appendAct = (folder: string, line: ActLine): { ok: true } | Refused => appendLine(folder, ACTS_FILE, line);

/** Writes a refusal's line, in a new file once the last has reached 1 MiB: that one is kept, the one before it goes. */
export const appendRefusal = (folder: string, line: RefusalLine): { ok: true } | Refused => {
  const path = join(folder, REFUSALS_FILE);
  const room = attempt(path, "started again", () => {
    if ((statSync(path, { throwIfNoEntry: false })?.size ?? 0) >= REFUSALS_MAX_BYTES) renameSync(path, join(folder, REFUSALS_BEFORE));
    return {};
  });
  return room.ok ? appendLine(folder, REFUSALS_FILE, line) : room;
};

/** The end of the log of remote acts. */
export const readActs = (folder: string): ({ ok: true } & Parsed<ActLine>) | Refused => {
  const path = join(folder, ACTS_FILE);
  return attempt(path, "read", () => parseActs(tailOf(path)));
};

/** The end of the refusals' file, after the end of the one before it. */
export const readRefusals = (folder: string): ({ ok: true } & Parsed<RefusalLine>) | Refused => {
  const [before, latest] = [REFUSALS_BEFORE, REFUSALS_FILE].map((name) => {
    const path = join(folder, name);
    return attempt(path, "read", () => ({ text: tailOf(path) }));
  });
  if (!before.ok) return before;
  return latest.ok ? { ok: true, ...parseRefusals(`${before.text}\n${latest.text}`) } : latest;
};
