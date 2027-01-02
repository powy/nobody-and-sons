// CHK-D12: nbs director suite's edges (spec docs/specs/CHK-full-checks.md), run as the user: the VM's state from libvirt,
// and the one SSH command that asks its director for the big tests.
import { directorSuiteReport, directorSuiteScript } from "./director-suite-plan.ts";
import type { DirectorSuiteAnswer } from "./director-suite-plan.ts";
import { observeDomain, runInVm, vmAccess } from "./nbs-vm.mjs";
import { printable } from "./pr-plan.mjs";
import { vmName } from "./vm-content.mjs";

type Project = { name: string };
type VmAccess = { address?: string; knownHostsFile?: string; error?: string };
/** The VM's reads and its script's run (nbs-vm.mjs). */
type Vm = {
  observeDomain: (name: string) => { domainState: string | null; domainError?: string };
  vmAccess: (config: object, project: Project) => VmAccess;
  runInVm: (access: VmAccess, script: string) => DirectorSuiteAnswer;
};
type Options = { dryRun: boolean; say: (line: string) => void; complain: (line: string) => void; vm?: Vm };

/**
 * CHK-D12: nbs director suite, for `branch` or every stack. `vm`: for tests only. Starts no director and stops none. Returns
 * the exit status: 0 asked, planned (a dry run) or nothing to run; 1 refused or failed (said).
 */
export const runDirectorSuite = (config: object, project: Project, branch: string | undefined, { dryRun, say, complain, vm = { observeDomain, vmAccess, runInVm } }: Options): number => {
  const name = vmName(project.name);
  const refuse = (why: string) => {
    complain(printable(`nbs director suite: ${why}: nothing asked`));
    return 1;
  };
  const domain = vm.observeDomain(name);
  if (domain.domainError) return refuse(`${name}'s state can't be read (${domain.domainError})`);
  if (domain.domainState !== "running") return refuse(`${name} is not running: start it first (nbs start ${project.name})`);
  const access = vm.vmAccess(config, project);
  if (access.error) return refuse(`cannot reach ${name}: ${access.error}`);
  const report = directorSuiteReport(vm.runInVm(access, directorSuiteScript(project.name, branch, { dryRun })), { vm: name, project: project.name, dryRun });
  for (const line of report.lines) (report.ok ? say : complain)(line);
  return report.ok ? 0 : 1;
};
