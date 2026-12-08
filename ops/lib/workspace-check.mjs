// Pure check of the folders root acts in under the workspaces (spec docs/specs/WS-workspaces.md, WS-R6, like
// INST-R5): the factory account must never be able to change a folder that root reads or writes in.
import { FACTORY, INSTANCE_RECORD, instanceFolder, usesWorkspaces } from "./layout.mjs";

/** A folder and every parent, from / down to it. */
export const parentsOf = (path) => ["/", ...path.split("/").filter(Boolean).map((_, index, segments) => `/${segments.slice(0, index + 1).join("/")}`)];

const GROUP_WRITE = 0o020;
const OTHERS_WRITE = 0o002;

/** Why one observed folder can't be trusted, or null. */
const distrust = (observed) => {
  if (observed.unreadable) return "cannot be checked (run with sudo)";
  if (observed.kind === "symlink") return "is a link (never followed)";
  if (observed.kind !== "dir") return "is not a directory";
  if (observed.owner === FACTORY) return `is owned by ${FACTORY}`;
  if (observed.group === FACTORY && observed.mode & GROUP_WRITE) return `is writable by group ${FACTORY}`;
  if (observed.mode & OTHERS_WRITE) return "is writable by others";
  return null;
};

/**
 * WS-R6: the stops for a folder and its parents, from what the shell observed (path → observePath). The folder
 * itself may be missing (the script creates it); a missing parent stops.
 */
export const checkTrustedFolder = (path, observed) =>
  parentsOf(path).flatMap((folder) => {
    const facts = observed[folder] ?? { exists: false };
    if (!facts.exists && !facts.unreadable) return folder === path ? [] : [`${folder} does not exist: create it first`];
    const reason = distrust(facts);
    return reason ? [`${folder} ${reason}: fix it by hand (WS-R6)`] : [];
  });

const OTHERS_PASS = 0o001;

/**
 * WS-R3, R6: factory reaches its mailbox and logs, and libvirt its disks, only by passing through the folders above
 * them: every existing folder of the chain must let others pass (o+x).
 */
export const checkTraversable = (path, observed) =>
  parentsOf(path)
    .filter((folder) => observed[folder]?.exists && observed[folder].kind === "dir" && !(observed[folder].mode & OTHERS_PASS))
    .map((folder) => `${folder} does not let others pass (factory goes through it to the mailbox and the logs): chmod o+x ${folder}`);

/**
 * WS-R6: the instance record (INST-R3), when present, must name the instance folder's data/ checkout.
 * @param {string|null|undefined} recordText null when missing, undefined when unreadable
 */
export const checkInstanceRecord = (config, recordText) => {
  if (!usesWorkspaces(config) || recordText === null) return [];
  if (recordText === undefined) return [`${INSTANCE_RECORD} cannot be read (run with sudo)`];
  const expected = `${instanceFolder(config)}/data`;
  const named = (() => {
    try {
      return JSON.parse(recordText)?.path;
    } catch {
      return undefined;
    }
  })();
  if (typeof named !== "string") return [`${INSTANCE_RECORD}: not {"path": "<absolute path>"}: fix it by hand`];
  return named === expected ? [] : [`${INSTANCE_RECORD} names the instance checkout ${named}, the workspaces expect ${expected}: fix one of them by hand`];
};
