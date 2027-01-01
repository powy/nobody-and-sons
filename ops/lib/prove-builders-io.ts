// DIR-R16: nbs director prove-builders' edges (spec docs/specs/DIR-director.md), run as the user: the VM's state from
// libvirt, and the one SSH command that asks its director for the proof.
import { observeDomain, runInVm, vmAccess } from "./nbs-vm.mjs";
import { printable } from "./pr-plan.mjs";
import { proveBuildersReport, proveBuildersScript } from "./prove-builders-plan.ts";
import type { ProveBuildersAnswer } from "./prove-builders-plan.ts";
import { vmName } from "./vm-content.mjs";

type Project = { name: string };
type VmAccess = { address?: string; knownHostsFile?: string; error?: string };
/** The VM's reads and its script's run (nbs-vm.mjs). */
type Vm = {
  observeDomain: (name: string) => { domainState: string | null; domainError?: string };
  vmAccess: (config: object, project: Project) => VmAccess;
  runInVm: (access: VmAccess, script: string) => ProveBuildersAnswer;
};
type Options = { dryRun: boolean; say: (line: string) => void; complain: (line: string) => void; vm?: Vm };

/**
 * DIR-R16: nbs director prove-builders. `vm`: for tests only. Starts no director and stops none. Returns the exit status:
 * 0 asked (or planned, in a dry run); 1 refused or failed (said).
 */
export const runProveBuilders = (config: object, project: Project, builders: number, { dryRun, say, complain, vm = { observeDomain, vmAccess, runInVm } }: Options): number => {
  const name = vmName(project.name);
  const refuse = (why: string) => {
    complain(printable(`nbs director prove-builders: ${why}: nothing asked`));
    return 1;
  };
  const domain = vm.observeDomain(name);
  if (domain.domainError) return refuse(`${name}'s state can't be read (${domain.domainError})`);
  if (domain.domainState !== "running") return refuse(`${name} is not running: start it first (nbs start ${project.name})`);
  const access = vm.vmAccess(config, project);
  if (access.error) return refuse(`cannot reach ${name}: ${access.error}`);
  const answer = vm.runInVm(access, proveBuildersScript(project.name, builders, { dryRun }));
  const report = proveBuildersReport(answer, { vm: name, project: project.name, builders, dryRun });
  for (const line of report.lines) (report.ok ? say : complain)(line);
  return report.ok ? 0 : 1;
};
