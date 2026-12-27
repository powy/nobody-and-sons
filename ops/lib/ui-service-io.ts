// RMT-R1: the reads and writes around the interface's service: its units' states (systemctl --user), the checkout it may
// run (git, RMT-Q8), its record, its port. The decisions are in ops/lib/ui-service-plan.ts.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { DEFAULT_UI_PORT, UI_ADDRESS } from "./ui.mjs";
import { formatServiceRecord, parseServiceRecord, parseUnitStates, UI_SERVICE, UI_SOCKET, UNIT_PROPERTIES } from "./ui-service-plan.ts";
import type { CheckoutFacts, ServiceRecord, UnitStates } from "./ui-service-plan.ts";
import { readOrNull, systemctlUser } from "./user-timer-io.mjs";

const RECORD_FILE = "service.json";
const GIT_TIMEOUT_MS = 30_000;

/** Both units' states as the user manager says them; absent ones when it can't be asked. */
export const observeUnits = (): UnitStates => parseUnitStates(systemctlUser("show", UI_SERVICE, UI_SOCKET, `--property=${UNIT_PROPERTIES}`).stdout ?? "");

/** The service's record in the interface's state folder, null when there is none. */
export const readServiceRecord = (folder: string): ServiceRecord | null => parseServiceRecord(readOrNull(join(folder, RECORD_FILE)));

/** Writes the record, mode 600, whole then renamed; makes the folder, mode 700. Throws when it can't. */
export const writeServiceRecord = (folder: string, record: ServiceRecord): void => {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const path = join(folder, RECORD_FILE);
  const temporary = `${path}.${process.pid}.tmp`;
  rmSync(temporary, { force: true });
  try {
    writeFileSync(temporary, formatServiceRecord(record), { flag: "wx", mode: 0o600 });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true });
  }
};

/** What a configuration is recognized by, to tell a changed host file from the one the service loaded. */
export const configDigest = (config: object): string => createHash("sha256").update(JSON.stringify(config)).digest("hex");

/**
 * RMT-Q8: what git says of the checkout, and the id of its ops/ folder's committed content (`code`, empty when it can't
 * be told). Never writes there (no refresh of the index).
 */
export const observeCheckout = (checkout: string): { facts: CheckoutFacts; code: string } => {
  // A git command of the caller's (a hook) may name another repository.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const git = (...args: string[]) => spawnSync("git", ["--no-optional-locks", ...args], { cwd: checkout, env, encoding: "utf8", timeout: GIT_TIMEOUT_MS });
  const failure = (result: ReturnType<typeof git>) => ({ facts: { error: result.error?.message ?? (result.stderr.trim() || `git ended with ${result.status}`) }, code: "" });
  const code = git("rev-parse", "--verify", "HEAD:ops");
  if (code.status !== 0) return failure(code);
  const inMain = git("merge-base", "--is-ancestor", "HEAD", "refs/remotes/origin/main");
  if (inMain.status !== 0 && inMain.status !== 1) return failure(inMain);
  const changed = git("status", "--porcelain", "-z", "--no-renames", "--untracked-files=no", "--", ".", ":(exclude)config/hosts");
  if (changed.status !== 0) return failure(changed);
  // Each entry: two status letters, a space, the path.
  return { facts: { inMain: inMain.status === 0, changed: changed.stdout.split("\0").filter(Boolean).map((entry) => entry.slice(3)) }, code: code.stdout.trim() };
};

/** RMT-Q15: whether another program listens where the socket unit would (asked only while that unit is down). */
export const portTaken = (): Promise<boolean> =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.on("error", (error: NodeJS.ErrnoException) => resolve(error.code === "EADDRINUSE"));
    probe.listen(DEFAULT_UI_PORT, UI_ADDRESS, () => probe.close(() => resolve(false)));
  });
