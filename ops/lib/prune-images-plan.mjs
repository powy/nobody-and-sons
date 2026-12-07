// Pure core of ops/prune-base-images.mjs and of build-base-image's free-space check (IMG-R16, R17).
import { newestBaseImage } from "./create-vm-plan.mjs";
import { emptyPlan, gib } from "./plan.mjs";

/** Every file a build leaves in the pool is named nbs-base-<stamp>.<something> (IMG-R4, buildPaths). */
const BUILD_FILE = /^nbs-base-(\d{8}T\d{4}Z)\..+$/;

const stampOfFile = (name) => name.match(BUILD_FILE)?.[1] ?? null;
const sum = (entries) => entries.reduce((total, entry) => total + entry.bytes, 0);

/** Why each stamp stays: newest, used by a disk, or a build in progress. */
const keptStamps = (facts, newest) => {
  const prefix = `${facts.poolPath}/`;
  const used = facts.backing
    .filter(({ image }) => image.startsWith(prefix) && !image.slice(prefix.length).includes("/"))
    .map(({ image, by }) => ({ stamp: stampOfFile(image.slice(prefix.length)), reason: `used by ${by}` }))
    .filter(({ stamp }) => stamp !== null);
  return [
    ...(newest ? [{ stamp: stampOfFile(newest), reason: "newest" }] : []),
    ...used,
    ...facts.runningBuilds.map((stamp) => ({ stamp, reason: "build in progress" })),
  ];
};

/**
 * The plan that prunes the base images of one pool by the keep rule (IMG-R17).
 * @param {{pool: string, poolPath: string, entries: {name: string, bytes: number}[], backing: {image: string, by: string}[],
 *   runningBuilds: string[], unreadable: {disk: string, error: string}[]}} facts
 * @returns plan with freedBytes
 */
export const planPrune = (facts) => {
  if (facts.unreadable.length)
    return {
      ...emptyPlan(),
      stops: facts.unreadable.map(({ disk, error }) => `cannot read the backing file of ${disk} (${error}): nothing is pruned on a guess`),
      freedBytes: 0,
    };
  const newest = newestBaseImage(facts.entries.map((entry) => entry.name));
  const kept = keptStamps(facts, newest);
  const keptSet = new Set(kept.map(({ stamp }) => stamp));
  const candidates = facts.entries.filter((entry) => stampOfFile(entry.name) !== null && !keptSet.has(stampOfFile(entry.name)));
  const stamps = [...new Set(candidates.map((entry) => stampOfFile(entry.name)))].sort();
  const removals = stamps.map((stamp) => {
    const files = candidates.filter((entry) => stampOfFile(entry.name) === stamp);
    return { type: "removeImageFiles", stamp, paths: files.map((entry) => `${facts.poolPath}/${entry.name}`).sort(), bytes: sum(files) };
  });
  const freedBytes = sum(removals);
  const keptNotes = [...keptSet].sort().map((stamp) => `kept nbs-base-${stamp}.qcow2: ${[...new Set(kept.filter((entry) => entry.stamp === stamp).map((entry) => entry.reason))].join("; ")}`);
  return {
    ...emptyPlan(),
    actions: removals.length ? [...removals, { type: "refreshPool", pool: facts.pool }] : [],
    notes: [...keptNotes, ...(removals.length ? [`pruning frees about ${gib(freedBytes)}`] : [])],
    freedBytes,
  };
};

/** File disks of a domain, from `virsh domblklist --details` (cdroms left out: a seed ISO has no backing file). */
export const parseDomainDisks = (text) =>
  text
    .split("\n")
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length >= 4 && fields[0] === "file" && fields[1] === "disk")
    .map((fields) => fields.slice(3).join(" "));

/** Backing files of a running domain, from its live XML (`virsh dumpxml`): libvirt records the chain it opened. */
export const parseBackingStores = (xml) => [...xml.matchAll(/<backingStore\b[^>]*>\s*<format[^>]*\/>\s*<source file='([^']+)'/g)].map((match) => match[1]);
