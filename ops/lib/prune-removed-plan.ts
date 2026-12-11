// Pure core of prune's removed-vms target (spec docs/specs/PRN-pruning.md, PRN-R6): the VM files of projects gone from
// the host config, listed with their size and age. Reports only: prune never deletes a VM disk (PRN-Q1, PRN-R11).
import { isBaseImageFile } from "./layout.mjs";
import { emptyPlan, gib } from "./plan.mjs";
import type { TargetPlan } from "./prune-plan.ts";

type PoolEntry = { name: string; bytes: number; mtimeMs: number };
/** domainDisks: every libvirt domain's disk files (real paths). */
type RemovedFacts = { poolPath: string; entries: PoolEntry[]; domains?: string[]; domainDisks?: string[]; domainsError?: string };
type RemovedVm = { vm: string; files: string[]; bytes: number; ageDays: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/** A project VM's file in the pool (layout's vmFiles): the VM's name in group 1. PRN-D13: whatever the name, only
 * the base images' files (isBaseImageFile) are a build's (a project may be named build-x). */
// VM-R17: with the seeds a re-seed kept aside (.bak-<stamp>).
const VM_FILE = /^(nbs-[a-z][a-z0-9-]*)\.(qcow2|seed|seed\.iso|push\.pub|known_hosts|seed(?:\.iso)?\.bak-\d{8}T\d{4}Z)$/;

const vmOf = (name: string): string | null => (isBaseImageFile(name) ? null : (name.match(VM_FILE)?.[1] ?? null));

/** True when the name is a project VM's file (PRN-D13): what the observer measures. */
export const isVmFileName = (name: string) => vmOf(name) !== null;

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const ago = (days: number) => (days === 0 ? "today" : days === 1 ? "1 day ago" : `${days} days ago`);

/**
 * PRN-R6: the removed VMs of one pool, reported, never removed: a plan with no action, nothing freed, and the removed
 * VMs. projects: the host config's project names.
 */
export const planRemovedVms = (facts: RemovedFacts, { projects, now }: { projects: string[]; now: Date }): TargetPlan & { removed: RemovedVm[] } => {
  if (facts.domainsError)
    return { ...emptyPlan(), stops: [`cannot list libvirt's VMs (${facts.domainsError}): removed VMs are not reported on a guess`], freedBytes: 0, removed: [] };
  const declared = new Set(projects.map((project) => `nbs-${project}`));
  const defined = new Set(facts.domains ?? []);
  const inUse = new Set(facts.domainDisks ?? []);
  const byVm = new Map<string, PoolEntry[]>();
  for (const entry of facts.entries) {
    const vm = vmOf(entry.name);
    if (vm && !declared.has(vm)) byVm.set(vm, [...(byVm.get(vm) ?? []), entry]);
  }
  const vms = [...byVm.keys()].sort();
  const pathOf = (entry: PoolEntry) => `${facts.poolPath}/${entry.name}`;
  const stillDefined = vms.filter((vm) => defined.has(vm) || (byVm.get(vm) ?? []).some((entry) => inUse.has(pathOf(entry))));
  const removed = vms
    .filter((vm) => !stillDefined.includes(vm))
    .map((vm) => {
      const entries = byVm.get(vm) ?? [];
      const newest = Math.max(...entries.map((entry) => entry.mtimeMs));
      return {
        vm,
        files: entries.map(pathOf).sort(),
        bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0),
        ageDays: Math.max(0, Math.floor((now.getTime() - newest) / DAY_MS)),
      };
    });
  return {
    ...emptyPlan(),
    notes: [
      ...removed.map(
        (vm) =>
          `kept removed VM ${vm.vm}: ${count(vm.files.length, "file")}, ${gib(vm.bytes)}, last changed ${ago(vm.ageDays)}: kept until you remove it (prune never deletes a VM disk, PRN-R11; nbs project remove can't check a VM whose domain is gone: delete these files by hand once you are sure no work is left in them)`,
      ),
      ...stillDefined.map((vm) => `${vm}: its project is not in the host config, but libvirt still defines or uses it: not a removed VM`),
    ],
    freedBytes: 0,
    removed,
  };
};
