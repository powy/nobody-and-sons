// Disk safety of the loop (spec docs/specs/DSK-vm-disk-safety.md, DSK-R1, R2). Pure: the loop runs docker and statfs.

import { statfsSync } from "node:fs";
import { dirname } from "node:path";

const GIB = 2 ** 30;
/** DSK-Q1: below this much free space, no new task starts. */
export const DISK_FLOOR_BYTES = 5 * GIB;
/** DSK-D5: the build cache kept by the cleanup (the newest). */
export const BUILD_CACHE_KEEP = "2GB";
/** DSK-R1: a timeout for each docker command. */
export const DOCKER_TIMEOUT_MS = 300_000;

/**
 * DSK-R1: the cleanup commands (arguments of `docker`), only the safe ones: untagged images, the build cache above the
 * cap. `keepFlag`: the build cache's flag for the Docker version (DSK-Q2). Never a container, system or volume prune.
 * `-a` only for the build cache (DSK-D5: without it Docker skips the images of Dockerfile frontends and the entries an
 * image shares, whatever the cap): on images it would remove the tagged ones no container uses.
 */
export const cleanupCommands = (keepFlag = "--keep-storage") => [
  ["image", "prune", "-f"],
  ["builder", "prune", "-f", "-a", keepFlag, BUILD_CACHE_KEEP],
];

/** DSK-R1: the cleanup runs only when no task runs (a running build may use an image or the cache). */
export const cleanupDue = (running) => running.length === 0;

/** The build cache flag the installed Docker has, from `docker builder prune --help`'s text (DSK-Q2). */
export const buildCacheFlag = (helpText) => (/--max-used-space\b/.test(helpText) ? "--max-used-space" : "--keep-storage");

/** DSK-R1: the line the loop's log gets for one command: its freed bytes, or the error. */
export const cleanupLine = (args, result) => {
  const name = `docker ${args.slice(0, 2).join(" ")}`;
  if (result.error) return `${name} failed: ${result.error}`;
  if (result.status !== 0) return `${name} failed (exit ${result.status}): ${String(result.err ?? "").trim().split("\n").at(-1) ?? ""}`;
  const freed = /Total(?: reclaimed space)?:\s*(.+)/i.exec(String(result.out ?? ""));
  return `${name}: ${freed ? `freed ${freed[1].trim()}` : "done"}`;
};

/** A test's stand-in value: a plain count, else undefined (ignored: never a NaN or a 0 by accident). */
export const plainCount = (value) => (typeof value === "string" && /^\d+$/.test(value) ? Number(value) : undefined);
/** The test stand-in for the free bytes. */
export const freeBytesOverride = plainCount;

/**
 * DSK-R2: the free bytes of the filesystem holding `path`, measured at its nearest existing parent when the path itself
 * can't be reached (as /var/lib/docker on a VM without Docker); undefined when no place up to the root can be measured.
 * `statfs` is the system's, replaceable only to make a failure happen.
 */
export const freeBytesOf = (path, statfs = statfsSync) => {
  for (let place = path; ; place = dirname(place)) {
    try {
      const stat = statfs(place);
      return stat.bavail * stat.bsize;
    } catch {
      if (dirname(place) === place) return undefined;
    }
  }
};

const gib = (bytes) => `${(bytes / GIB).toFixed(1)} GiB`;

/**
 * DSK-R2: the gate's disk hold from the free bytes of each place measured ({ path, freeBytes }; none when it couldn't
 * be measured): null when all are at or above the floor, else { limit: "disk", path, freeBytes, floorBytes } for the
 * least free one. No `freesAt`: it is measured again at each step.
 */
export const diskHold = (measures, floorBytes = DISK_FLOOR_BYTES) => {
  const low = measures.filter((measure) => Number.isFinite(measure.freeBytes) && measure.freeBytes < floorBytes).sort((a, b) => a.freeBytes - b.freeBytes)[0];
  return low ? { limit: "disk", path: low.path, freeBytes: low.freeBytes, floorBytes, reason: `${low.path} has ${gib(low.freeBytes)} free, under the floor of ${gib(floorBytes)}` } : null;
};
