// Pure core of ops/hourly.mjs (spec docs/specs/HRLY-hourly-service.md): its command line, who may run it, its lock.
import { parseArgs } from "node:util";
import { FACTORY, NODE_BIN } from "./layout.mjs";

/** HRLY-R1: the command line. */
export const parseHourlyArgs = (args) => {
  try {
    const { values } = parseArgs({ args, options: { host: { type: "string" }, "dry-run": { type: "boolean" } } });
    return { ok: true, host: values.host, dryRun: Boolean(values["dry-run"]) };
  } catch (error) {
    return { ok: false, error: error.message };
  }
};

/**
 * HRLY-R1: why this user can't run a pass, or null; the command names the factory's Node (ADR-0004) and this script,
 * which must sit where factory can read it (not in a home folder).
 */
export const userRefusal = (user, scriptPath) =>
  user === FACTORY
    ? null
    : `a pass runs as ${FACTORY}, which owns the mailboxes and the index: sudo -u ${FACTORY} ${NODE_BIN} ${scriptPath} (from a checkout factory can read)`;

/**
 * HRLY-R2, HRLY-D3: the pass holding the lock, while it still runs as recorded (this boot, same start time); null for
 * a stale lock or a file that isn't one.
 * @param {string|null} text the lock's content
 * @param {{bootId: string, startTimeOf: (pid: number) => string|null}} probe
 */
export const lockHolder = (text, { bootId, startTimeOf }) => {
  let lock;
  try {
    lock = JSON.parse(text ?? "");
  } catch {
    return null;
  }
  const valid = Number.isInteger(lock?.pid) && lock.pid > 1 && typeof lock.start === "string" && typeof lock.bootId === "string" && typeof lock.started === "string";
  if (!valid || lock.bootId !== bootId || startTimeOf(lock.pid) !== lock.start) return null;
  return { pid: lock.pid, started: lock.started };
};

/**
 * WS-R5 (S3b review): why a project's logs folder or mailbox can't be used, or null. systemd follows links in BindPaths=
 * at each start, and the workspace above them is the user's: each must be a real folder of the account running the pass,
 * and none of the protected folders (factory's home, its .ssh, the state folder, the log keys) or another project's.
 * A missing folder is left to the pass's own messages.
 * @param {{logs: object, mailbox: object}} folders observed: path, exists, link, dir, uid, dev, ino
 * @param {{uid: number, guards: Array<{name, dev, ino}>, others: Array<{name, dev, ino}>}} context
 */
export const unsafeWorkspaceFolders = (folders, { uid, guards, others }) => {
  const named = (folder) => folder.path.split("/").at(-1);
  const sameAs = (folder, list) => list.find((guard) => guard.dev === folder.dev && guard.ino === folder.ino);
  // LAY-R5: with the split layout, exchange/<project>/ itself first (systemd binds all of exchange/): a link there
  // would take the pass elsewhere. Named with its parent (exchange/shop); checked against the protected folders.
  const project = folders.exchange;
  if (project?.exists) {
    const name = project.path.split("/").slice(-2).join("/");
    if (project.link) return `${name} is a link`;
    if (!project.dir) return `${name} is not a folder`;
    if (project.uid !== uid) return `${name} is not owned by the account running the pass`;
    const same = sameAs(project, guards);
    if (same) return `${name} is ${same.name}`;
  }
  const seen = [];
  for (const folder of [folders.logs, folders.mailbox]) {
    if (!folder.exists) continue;
    if (folder.link) return `${named(folder)} is a link`;
    if (!folder.dir) return `${named(folder)} is not a folder`;
    if (folder.uid !== uid) return `${named(folder)} is not owned by the account running the pass`;
    const same = sameAs(folder, [...guards, ...others, ...seen]);
    if (same) return `${named(folder)} is ${same.name}`;
    seen.push({ name: folder.path, dev: folder.dev, ino: folder.ino });
  }
  return null;
};
