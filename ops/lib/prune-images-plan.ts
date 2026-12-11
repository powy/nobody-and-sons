// Pure core of prune's base-images target (ops/prune.mjs) and of build-base-image's free-space check (IMG-R16, R17).
import { BASE_IMAGE } from "./create-vm-plan.mjs";
import { baseImageName, BUILD_FILE } from "./layout.mjs";
import { emptyPlan, gib } from "./plan.mjs";
import type { Removal, TargetPlan } from "./prune-plan.ts";

type ImagesFacts = {
  pool: string;
  poolPath: string;
  entries: Array<{ name: string; bytes: number }>;
  backing: Array<{ image: string; by: string }>;
  runningBuilds: string[];
  unreadable: Array<{ disk: string; error: string }>;
  domainsError?: string;
};
type Kept = { stamp: string | null; reason: string };
type ImageRemoval = Removal & { type: "removeImageFiles"; stamp: string };

const stampOfFile = (name: string): string | null => name.match(BUILD_FILE)?.[1] ?? null;
const sum = (entries: Array<{ bytes: number }>) => entries.reduce((total, entry) => total + entry.bytes, 0);

/** Published images (a .qcow2 with its .json), newest first. */
const publishedNewestFirst = (names: string[]) => {
  const all = new Set(names);
  return names.filter((name) => BASE_IMAGE.test(name) && all.has(name.replace(/\.qcow2$/, ".json"))).sort().reverse();
};

/** Why each stamp stays: among the newest, used by a disk, or a build in progress. PRN-D5: the N newest by age, whatever
 * their use; images in use are kept on top. */
const keptStamps = (facts: ImagesFacts, newest: string[]): Kept[] => {
  const prefix = `${facts.poolPath}/`;
  const used = facts.backing
    .filter(({ image }) => image.startsWith(prefix) && !image.slice(prefix.length).includes("/"))
    .map(({ image, by }) => ({ stamp: stampOfFile(image.slice(prefix.length)), reason: `used by ${by}` }))
    .filter(({ stamp }) => stamp !== null);
  return [
    ...newest.map((name) => ({ stamp: stampOfFile(name), reason: newest.length === 1 ? "newest" : `among the ${newest.length} newest` })),
    ...used,
    ...facts.runningBuilds.map((stamp) => ({ stamp, reason: "build in progress" })),
  ];
};

/**
 * The plan that prunes the base images of one pool by the keep rule (IMG-R17).
 */
export const planPrune = (facts: ImagesFacts, { keepNewest }: { keepNewest: number } = { keepNewest: 1 }): TargetPlan => {
  if (facts.domainsError)
    return { ...emptyPlan(), stops: [`cannot list libvirt's VMs (${facts.domainsError}): nothing is pruned on a guess`], freedBytes: 0 };
  if (facts.unreadable.length)
    return {
      ...emptyPlan(),
      stops: facts.unreadable.map(({ disk, error }) => `cannot read the backing file of ${disk} (${error}): nothing is pruned on a guess`),
      freedBytes: 0,
    };
  const newest = publishedNewestFirst(facts.entries.map((entry) => entry.name)).slice(0, keepNewest);
  const kept = keptStamps(facts, newest);
  const keptSet = new Set(kept.map(({ stamp }) => stamp));
  const candidates = facts.entries.filter((entry) => stampOfFile(entry.name) !== null && !keptSet.has(stampOfFile(entry.name)));
  // Never null here (the candidates have a stamp): the filter is for the type.
  const stamps = [...new Set(candidates.map((entry) => stampOfFile(entry.name)))].filter((stamp) => stamp !== null).sort();
  const removals = stamps.map((stamp): ImageRemoval => {
    const files = candidates.filter((entry) => stampOfFile(entry.name) === stamp);
    return { type: "removeImageFiles", stamp, paths: files.map((entry) => `${facts.poolPath}/${entry.name}`).sort(), bytes: sum(files) };
  });
  const freedBytes = sum(removals);
  // Never null either (newest images, used backing files and builds all have a stamp): for the type.
  const keptNotes = [...keptSet].filter((stamp) => stamp !== null).sort().map((stamp) => `kept ${baseImageName(stamp)}.qcow2: ${[...new Set(kept.filter((entry) => entry.stamp === stamp).map((entry) => entry.reason))].join("; ")}`);
  return {
    ...emptyPlan(),
    actions: removals.length ? [...removals, { type: "refreshPool", pool: facts.pool }] : [],
    notes: [...keptNotes, ...(removals.length ? [`pruning frees about ${gib(freedBytes)}`] : [])],
    freedBytes,
  };
};

const NOT_DISKS = new Set(["cdrom", "floppy"]);

/**
 * A domain's disks, from `virsh domblklist --details`: file disks, whose chain qemu-img reads, and any other kind
 * (block, volume, network), named so the prune stops rather than guess (IMG-R17). Cdroms are left out: a seed ISO has
 * no backing file.
 */
export const parseDomainDisks = (text: string) => {
  const rows = text
    .split("\n")
    .slice(2) // header and its rule
    .map((line) => line.trim().split(/\s+/))
    .filter((fields) => fields.length >= 4 && !NOT_DISKS.has(fields[1]))
    .map(([type, , target, ...source]) => ({ type, target, source: source.join(" ") }));
  return { files: rows.filter((row) => row.type === "file").map((row) => row.source), others: rows.filter((row) => row.type !== "file") };
};

/** Backing files of a running domain, from its live XML (`virsh dumpxml`): libvirt records the chain it opened. */
export const parseBackingStores = (xml: string) => [...xml.matchAll(/<backingStore\b[^>]*>\s*<format[^>]*\/>\s*<source file='([^']+)'/g)].map((match) => match[1]);
