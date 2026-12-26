// REV-R6, REV-D16: nbs director approve-spec's edges, run as the user: the branch from factory's bundle into the
// staging repo as nbs pr reads it (PRM-D12: no git process of the user in the mailbox), the VM's state from libvirt,
// the one SSH script that appends the lines (as nbs correct, FLW-D20).
import { NO_FOLDER, approvalLine, approvalQuestion, approvalsWritten, parseRawDiff, specApprovals, writeApprovalsScript } from "./approve-spec-plan.ts";
import type { Approval } from "./approve-spec-plan.ts";
import { usesWorkspaces, workspacePaths } from "./layout.mjs";
import { observeDomain, runInVm, vmAccess } from "./nbs-vm.mjs";
import { freshStaging, stagingGit } from "./pr-io.mjs";
import { branchRefusal, isOid, printable } from "./pr-plan.mjs";
import { vmName } from "./vm-content.mjs";

/** What reading a branch takes, as for runPr. */
type Source = { bundle: () => { ok: boolean; error?: string }; factoryUid: number };
type Project = { name: string };
type VmAccess = { address?: string; knownHostsFile?: string; error?: string };
/** The VM's reads and its script's run (nbs-vm.mjs). */
type Vm = {
  observeDomain: (name: string) => { domainState: string | null; domainError?: string };
  vmAccess: (config: object, project: Project) => VmAccess;
  runInVm: (access: VmAccess, script: string) => { ok: boolean; stdout: string; error?: string; status?: number | null };
};
type Options = Source & { dryRun: boolean; confirm: (lines: string[]) => boolean; say: (line: string) => void; complain: (line: string) => void; vm?: Vm };

/** The branch's commit in the mailbox and the approvals it gives: {commit, approvals}, or {error}. */
const readApprovals = (config: object, project: Project, branch: string, { bundle, factoryUid }: Source): { commit: string; approvals: Approval[]; error?: undefined } | { error: string } => {
  const paths = workspacePaths(config, project.name);
  let refs: Map<string, string>;
  try {
    refs = freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return { error: (error as Error).message };
  }
  const commit = refs.get(`refs/heads/${branch}`);
  if (commit === undefined || !isOid(commit)) return { error: `the mailbox has no branch ${branch}` };
  if (!refs.has("refs/heads/main")) return { error: `the mailbox has no main to compare ${branch} with: run nbs pr ${project.name} --sync first` };
  // --no-renames: a file moved into or out of docs/ shows both its paths; a moved spec shows as added, with its blob.
  const changed = stagingGit(paths.staging, ["diff", "--raw", "-z", "--no-abbrev", "--no-renames", `refs/heads/main...${commit}`]);
  if (changed.status !== 0) return { error: `what ${branch} changes can't be read: ${changed.error?.message ?? changed.stderr.trim()}` };
  const found = specApprovals(branch, parseRawDiff(changed.stdout));
  return found.error !== undefined ? found : { commit, approvals: found.approvals };
};

/**
 * REV-R6: nbs director approve-spec. Options: dryRun (the branch and the VM's state read, nothing asked nor written);
 * bundle(), factoryUid as for runPr; confirm(lines) shows the lines and returns the user's answer (true: approved);
 * say and complain (one line each); vm: the VM's reads and its script's run, for tests only. Returns the exit status:
 * 0 written or already there, 1 refused or failed (said).
 */
export const runApproveSpec = (config: object, project: Project, branch: string, { dryRun, bundle, factoryUid, confirm, say, complain, vm = { observeDomain, vmAccess, runInVm } }: Options): number => {
  const name = vmName(project.name);
  const fail = (why: string) => {
    complain(printable(`nbs director approve-spec: ${why}`));
    return 1;
  };
  const refuse = (why: string) => fail(`${why}: nothing written`);
  if (!usesWorkspaces(config)) return refuse("it needs the split layout: the bundles live in exchange/<project>/ (ADR-0015, PRM-D12)");
  const notABranch = branchRefusal(branch);
  if (notABranch) return refuse(notABranch);
  // The VM first: no bundle and no question while it is down. Its director's folder is seen by the write only.
  const domain = vm.observeDomain(name);
  if (domain.domainError) return refuse(`${name}'s state can't be read (${domain.domainError})`);
  if (domain.domainState !== "running") return refuse(`${name} is not running: start it first (nbs start ${project.name})`);
  const access = vm.vmAccess(config, project);
  if (access.error) return refuse(`cannot reach ${name}: ${access.error}`);
  const read = readApprovals(config, project, branch, { bundle, factoryUid });
  if (read.error !== undefined) return refuse(read.error);
  const { commit, approvals } = read;
  if (dryRun) {
    say(printable(`(dry run) ${branch} at ${commit}: would add to approved-specs in ${name}, unless already there:`));
    for (const approval of approvals) say(printable(`  ${approvalLine(approval)}`));
    return 0;
  }
  if (!confirm(approvalQuestion(project.name, branch, commit, approvals).map(printable))) return refuse("not approved");
  const result = vm.runInVm(access, writeApprovalsScript(project.name, approvals));
  const written = result.ok ? approvalsWritten(result.stdout, approvals.length) : null;
  if (written !== null) {
    say(written);
    return 0;
  }
  if (result.status === NO_FOLDER) return refuse(`${name} has no director's folder for ${project.name} (nbs project update ${project.name} makes it)`);
  // The connection may have dropped after the write.
  return fail(`the write in ${name} failed (${result.error ?? "its script didn't reach its end"}); some lines may be there all the same: run it again, a line already there is not written twice`);
};
