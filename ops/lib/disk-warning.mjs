// HRLY-D12: the visible disk-space warning, from the hourly service's disks record (PRN-R8): pure functions, shared by
// the interface's home page, the nbs runs started by hand and the review report. The record is read elsewhere
// (ui-server's readDisksRecord).
import { isOtherProjectsLogs } from "./disks-plan.ts";

const BYTES_IN_GIB = 2 ** 30;
export const HOUR_MS = 60 * 60 * 1000;
/** PRN-R9: a disks record older than this means the hourly service may not be running (it writes one each hour). */
export const DISKS_STALE_HOURS = 3;
/** Clock drift tolerated before a record's date counts as in the future. */
export const FUTURE_HOURS = 0.1;
/** HRLY-D12: below this, an entry is low: twice HRLY-D9's 5 GiB floor, where the hourly copies stop. */
const LOW_FREE_BYTES = 10 * BYTES_IN_GIB;
/** HRLY-D12: below this share of its total, an entry is low too: a large disk is flagged before it nears the floor. */
const LOW_FREE_SHARE = 0.1;

export const gibOfBytes = (bytes) => `${(bytes / BYTES_IN_GIB).toFixed(1)} GiB`;
/** HRLY-D12 (review): a free figure in a warning is rounded down, like its share: 9.96 GiB is never shown as 10.0. */
const gibDown = (bytes) => `${(Math.floor((bytes / BYTES_IN_GIB) * 10) / 10).toFixed(1)} GiB`;

export const ago = (at, now) => {
  const hours = Math.floor((now.getTime() - Date.parse(at)) / HOUR_MS);
  if (Number.isNaN(hours)) return "at an unknown time";
  if (hours < 1) return "under an hour ago";
  if (hours < 48) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  return `${Math.floor(hours / 24)} days ago`;
};

const TIMER_HINT = "systemctl status nbs-hourly.timer";
const where = (disk) => disk.path ?? (disk.pool === undefined ? "?" : `libvirt pool ${disk.pool}`);
const isLow = ({ freeBytes, totalBytes }) => freeBytes < LOW_FREE_BYTES || freeBytes < totalBytes * LOW_FREE_SHARE;

const entryWarning = (disk) => {
  const name = `${disk.what} (${where(disk)})`;
  if (disk.error !== undefined) return `${name}: its use can't be read: ${disk.error}`;
  if (!isLow(disk)) return null;
  const share = disk.totalBytes > 0 ? `, ${Math.floor((disk.freeBytes / disk.totalBytes) * 100)} %` : "";
  return `low disk space: ${name} has ${gibDown(disk.freeBytes)} free of ${gibOfBytes(disk.totalBytes)}${share}; the hourly copy stops below 5 GiB: see what prune can free (nbs ui, or node ops/prune.mjs --dry-run)`;
};

const ageWarning = (at, now) => {
  const hours = (now.getTime() - Date.parse(at)) / HOUR_MS;
  if (hours < -FUTURE_HOURS) return `disk use is recorded in the future (${at}): check the clock`;
  if (hours > DISKS_STALE_HOURS) return `disk use was recorded ${ago(at, now)}: the hourly service may not be running (${TIMER_HINT})`;
  return null;
};

/**
 * HRLY-D12: the warnings a disks record gives (parseDisksRecord's result, null when there is none yet): its age, then
 * one per entry that is low or can't be read, never added up (PRN-D14: entries may share a filesystem).
 * @param {{at: string, disks: object[]} | {error: string} | null | undefined} record
 * @param {Date} now
 * @returns {string[]}
 */
export const diskWarnings = (record, now) => {
  if (!record) return [`disk use is not recorded yet: the hourly service writes it each hour (${TIMER_HINT})`];
  // readRecord's own errors already say "can't be read": not said twice.
  if (record.error !== undefined) return [record.error.includes("can't be read") ? `disk use: ${record.error}` : `disk use can't be read: ${record.error}`];
  return [ageWarning(record.at, now), ...record.disks.map(entryWarning)].filter(Boolean);
};

// HRLY-D12 (review): a read that throws is said like an unreadable record, never a failed command.
const readSafely = (read, config) => {
  try {
    return read(config);
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) };
  }
};

/**
 * HRLY-D12: the warnings a project's review report opens with: those of the record itself, of the disks every project
 * shares and of its own logs, never of another project's logs.
 * @param {object} config
 * @param {string} project
 * @param {{read: (config: object) => object|null, now: Date}} io
 * @returns {string[]}
 */
export const projectDiskWarnings = (config, project, { read, now }) => {
  const record = readSafely(read, config);
  if (!record?.disks) return diskWarnings(record, now);
  const disks = record.disks.filter((disk) => !isOtherProjectsLogs(disk.what, project));
  return diskWarnings({ ...record, disks }, now);
};

/**
 * HRLY-D12: prints the warnings of the record `read` gives, one line each; returns nothing, so a warning never
 * changes a command's exit status.
 * @param {object} config
 * @param {{read: (config: object) => object|null, now: Date, complain: (line: string) => void}} io
 */
export const warnAboutDisks = (config, { read, now, complain }) => {
  for (const warning of diskWarnings(readSafely(read, config), now)) complain(`Warning: ${warning}`);
};
