// PRN-R11, PRN-D17: nbs project remove, its reads and its actions (the plan is ops/lib/project-remove-plan.mjs). Runs as
// the user: libvirt (group libvirt); the VM over SSH, read-only; the mailbox only through factory's branches.bundle,
// read into the user's staging repo (ADR-0015: no git of the user's ever runs in the mailbox).
import { lstatSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { parsePoolPath } from "./base-image-plan.mjs";
import { KEPT_SEED_FILE, usesWorkspaces, vmFiles, workspacePaths } from "./layout.mjs";
import { LIBVIRT_URI, tool } from "./libvirt.mjs";
import { observeDomain, probeVm, runInVm, vmAccess } from "./nbs-vm.mjs";
import { freshStaging, stagingGit } from "./pr-io.mjs";
import { parseUnpulled, parseVmBranches, unpulledScript, vmBranchesScript } from "./project-remove-plan.mjs";
import { vmName } from "./vm-content.mjs";

const VIRSH_TIMEOUT_MS = 120_000;
const virsh = (...args) => tool("virsh", ["--connect", LIBVIRT_URI, ...args], { quiet: true, timeoutMs: VIRSH_TIMEOUT_MS });
const firstLine = (error) => String(error.stderr ?? "").trim().split("\n")[0] || error.message;
const gitError = (result) => (result.error ? result.error.message : String(result.stderr ?? "").trim().split("\n")[0] || `git exited with ${result.status}`);

/**
 * PRN-R11: whether the staging repo's branch of the same name contains the VM's tip: {contained: true|false}, or
 * {contained: null, error} when git can't tell (a check not made, never a yes or a no).
 */
export const branchContained = (staging, name, sha) => {
  const ref = `refs/heads/${name}`;
  const head = stagingGit(staging, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  if (head.error || head.status > 1) return { contained: null, error: gitError(head) };
  if (head.status === 1) return { contained: false }; // no such branch
  // A tip staging doesn't have is not contained (exit 1 with --quiet; merge-base would fail on it); 128 is git failing.
  const known = stagingGit(staging, ["rev-parse", "--verify", "--quiet", `${sha}^{commit}`]);
  if (known.error || known.status > 1) return { contained: null, error: gitError(known) }; // review m3: a fatal error is a check not made
  if (known.status === 1) return { contained: false };
  const ancestor = stagingGit(staging, ["merge-base", "--is-ancestor", sha, ref]);
  if (ancestor.error || ancestor.status > 1) return { contained: null, error: gitError(ancestor) };
  return { contained: ancestor.status === 0 };
};

/**
 * PRN-R11, ADR-0015: factory's fresh bundle into the staging repo, then each VM branch checked there.
 * @returns {{staging: {ok: true} | {ok: false, error: string}, checks: Array<{name, sha, contained, error?}>}}
 */
export const mailboxChecks = (paths, branches, { bundle, factoryUid }) => {
  try {
    freshStaging(paths, { bundle, factoryUid });
  } catch (error) {
    return { staging: { ok: false, error: error.message }, checks: [] };
  }
  return { staging: { ok: true }, checks: branches.map((branch) => ({ ...branch, ...branchContained(paths.staging, branch.name, branch.sha) })) };
};

const kindOf = (path) => {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (stat.isDirectory()) return "dir";
  return stat.isFile() ? "file" : "other";
};

/**
 * The VM's five files that exist in the pool, and the seeds a re-seed kept aside (VM-R17); a link or anything else is
 * listed as found but never as a file.
 */
const poolFiles = (pool, project) => {
  const paths = vmFiles(pool, project);
  // An unreadable folder lists none: a kept seed left behind is then listed by prune's removed VMs (PRN-R6).
  const names = (() => {
    try {
      return readdirSync(pool);
    } catch {
      return [];
    }
  })();
  const kept = names.filter((name) => KEPT_SEED_FILE.exec(name)?.[1] === paths.name).sort().map((name) => join(pool, name));
  return [paths.disk, paths.seedDir, paths.seedIso, paths.pushKey, paths.knownHosts, ...kept]
    .map((path) => ({ path, kind: kindOf(path) }))
    .filter((file) => file.kind !== null)
    .map((file) => (file.kind === "other" ? { path: `${file.path} (not a plain file)`, kind: "other" } : file));
};

/**
 * PRN-R11, PRN-D17: every fact the plan needs, read now (called again for the second check, right before the destroy).
 * The old layout is answered at once: no SSH, no sudo.
 */
export const observeRemove = (config, project, { bundle, factoryUid }) => {
  const workspaces = usesWorkspaces(config);
  const paths = workspacePaths(config, project);
  const base = { workspaces, domainState: null, probe: null, vm: null, staging: null, checks: [], pool: null, files: [], mailbox: paths.mailbox };
  if (!workspaces) return base;
  const domain = observeDomain(vmName(project));
  let pool;
  try {
    pool = parsePoolPath(virsh("pool-dumpxml", config.libvirtPool));
  } catch (error) {
    return { ...base, ...domain, domainError: domain.domainError ?? `the pool ${config.libvirtPool} can't be read: ${firstLine(error)}` };
  }
  if (!pool) return { ...base, ...domain, domainError: domain.domainError ?? `the pool ${config.libvirtPool} has no folder` };
  const located = { ...base, ...domain, pool, files: poolFiles(pool, project) };
  if (domain.domainError || domain.domainState !== "running") return located;
  const access = vmAccess(config, { name: project });
  if (access.error) return { ...located, probe: { ok: false, error: access.error } };
  const probe = probeVm(access, project);
  if (!probe.ok) return { ...located, probe };
  // PRN-D17: read first, and kept on every path below: the plan checks it only when it is there.
  const left = runInVm(access, unpulledScript(project));
  const unpulled = left.ok ? parseUnpulled(left.stdout) : { ok: false, error: left.error };
  const answer = runInVm(access, vmBranchesScript(project));
  const vm = answer.ok ? parseVmBranches(answer.stdout) : { ok: false, error: answer.error };
  if (!vm.ok || !vm.checkout) return { ...located, probe, vm, unpulled };
  return { ...located, probe, vm, unpulled, ...mailboxChecks(paths, vm.branches, { bundle, factoryUid }) };
};

/** PRN-R11: one action on libvirt or the pool; {ok: true} or {ok: false, error}. */
export const applyRemoveAction = (action) => {
  try {
    if (action.type === "destroyDomain") virsh("destroy", action.name);
    else if (action.type === "undefineDomain") virsh("undefine", action.name);
    else if (action.type === "removeVmFile") rmSync(action.path, { recursive: action.recursive });
    else return { ok: false, error: `unknown action type: ${action.type}` };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: `${action.type} ${action.name ?? action.path}: ${firstLine(error)}` };
  }
};
