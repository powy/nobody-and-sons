// PRN-R11, PRN-D17: nbs project remove: what to ask the VM, how to read its answer, the plan, and the run's order
// (pure). The VM's files go only once every branch of its checkout is in the mailbox and nothing else in it holds work;
// any check not made refuses. The reads and actions (SSH, libvirt, the bundle, the files) are in
// ops/lib/project-remove.mjs.
import { vmFiles } from "./layout.mjs";
import { branchesToPush } from "./nbs-vm-plan.mjs";
import { emptyPlan } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

const BEGIN = "nbs-remove-begin";
const END = "end";

/**
 * PRN-R11, PRN-D17: the read-only script run in the VM as agent (bash): each branch of ~/<project> with its tip, each
 * of its worktrees holding uncommitted work (untracked files included), each detached HEAD and whether a branch
 * contains it, whether a stash exists. git's stderr goes into the answer (a warning is an unexpected line), any failed
 * read ends the script, and the end marker is printed last: a partial answer never reads as complete.
 */
export const vmBranchesScript = (project) =>
  [
    "cd ~ || exit 1",
    // The login shell's own output (dotfiles) comes before this line and is never read.
    `echo ${BEGIN}`,
    `if [ ! -d ${project}/.git ]; then echo no-checkout; echo ${END}; exit 0; fi`,
    `git -C ${project} for-each-ref --format='branch %(objectname) %(refname)' refs/heads/ 2>&1 || exit 1`,
    `trees=$(git -C ${project} worktree list --porcelain 2>&1) || exit 1`,
    `while IFS= read -r line; do`,
    `  case "$line" in "worktree "*) tree=\${line#worktree } ;; *) continue ;; esac`,
    `  changes=$(git -C "$tree" status --porcelain 2>&1) || exit 1`,
    `  if [ -n "$changes" ]; then printf 'dirty %s\\n' "$tree"; fi`,
    `  git -C "$tree" symbolic-ref -q HEAD >/dev/null 2>&1; attached=$?`,
    `  if [ "$attached" -eq 1 ]; then`,
    `    sha=$(git -C "$tree" rev-parse --verify -q HEAD 2>&1) || exit 1`,
    `    on=$(git -C "$tree" for-each-ref --contains "$sha" --count=1 --format=x refs/heads/ 2>&1) || exit 1`,
    `    if [ "$on" = x ]; then where=on-branch; elif [ -z "$on" ]; then where=off-branch; else exit 1; fi`,
    `    printf 'detached %s %s %s\\n' "$tree" "$sha" "$where"`,
    `  elif [ "$attached" -ne 0 ]; then exit 1; fi`,
    `done <<< "$trees"`,
    `stashed=$(git -C ${project} stash list 2>&1) || exit 1`,
    `if [ -n "$stashed" ]; then echo stash; fi`,
    `echo ${END}`,
  ].join("\n");

const SHA = /^[0-9a-f]{40}([0-9a-f]{24})?$/;
// A branch name passed to git on the host: plain characters; no `..`, `//`, `/.`; no leading `-`, `/` or `.`; no
// trailing `/`, `.` or `.lock`.
const BRANCH = /^(?![-/.])(?!.*\.\.)(?!.*\/\/)(?!.*\/\.)(?!.*[/.]$)(?!.*\.lock$)[A-Za-z0-9._/-]+$/;
const PRINTABLE = /^[\x20-\x7e]+$/;
const DETACHED = /^detached (.+) ([0-9a-f]{40}(?:[0-9a-f]{24})?) (on-branch|off-branch)$/;

/**
 * PRN-R11: the VM's answer, read; a cut answer (no end marker) or an odd line is an error, never a guess.
 * @returns {{ok: true, checkout: boolean, branches: Array<{name: string, sha: string}>, dirty: string[],
 *   detached: Array<{tree: string, sha: string, onBranch: boolean}>, stash: boolean} | {ok: false, error: string}}
 */
export const parseVmBranches = (text) => {
  const all = String(text).split("\n");
  const lines = all.slice(all.lastIndexOf(BEGIN) + 1).filter((line) => line !== "");
  if (lines.at(-1) !== END) return { ok: false, error: "the VM's answer was cut short (no end marker): a read failed there" };
  const body = lines.slice(0, -1);
  if (body.length === 1 && body[0] === "no-checkout") return { ok: true, checkout: false, branches: [], dirty: [], detached: [], stash: false };
  const branches = [];
  const dirty = [];
  const detached = [];
  let stash = false;
  for (const line of body) {
    if (!PRINTABLE.test(line)) return { ok: false, error: "the VM's answer has a line with unusual characters" };
    const branch = line.match(/^branch (\S+) refs\/heads\/(.+)$/);
    const head = line.match(DETACHED);
    if (branch) {
      if (!SHA.test(branch[1])) return { ok: false, error: `the VM gave a tip that is not a commit id: ${line}` };
      if (!BRANCH.test(branch[2])) return { ok: false, error: `the VM has a branch whose name is never passed to git here: ${line}` };
      branches.push({ name: branch[2], sha: branch[1] });
    } else if (head) detached.push({ tree: head[1], sha: head[2], onBranch: head[3] === "on-branch" });
    else if (line.startsWith("dirty ") && line.length > "dirty ".length) dirty.push(line.slice("dirty ".length));
    else if (line === "stash") stash = true;
    else return { ok: false, error: `the VM's answer has an unexpected line: ${line}` };
  }
  return { ok: true, checkout: true, branches, dirty, detached, stash };
};

const shortSha = (sha) => sha.slice(0, 7);
const list = (items) => items.join(", ");
const withTips = (branches) => list(branches.map((branch) => `${branch.name} (${shortSha(branch.sha)})`));

/** CMD-D13: a VM neither running nor gone. */
const stateStop = (name, project, state) =>
  state === "shut off"
    ? `${name} is shut off: its checkout is checked in the running VM: nbs start ${project}, then run again`
    : `${name} is ${state}: bring it back to running (virsh resume, or start), then run again`;

/** PRN-D17 (B1): anything in the VM that could commit after the check. */
const directorStops = (project, probe) => {
  if (!probe?.ok) return [`the VM's state can't be read over SSH (${probe?.error ?? "not asked"}): nothing is removed on an unverified check`];
  const vm = probe.value;
  const name = vmName(project);
  return [
    ...(vm.director ? [`the director is running in ${name}: it could commit after the check: stop it first (nbs director stop ${project}), then run again`] : []),
    ...(!vm.director && vm.service && vm.enabled ? [`the director's service in ${name} is enabled (it would start at the next boot): disable it first (nbs director stop ${project}), then run again`] : []),
    ...(vm.stopAt || vm.stopRunning ? [`a stop of the director is scheduled${vm.stopRunning ? " and running" : ""} in ${name}: cancel it first (nbs director stop ${project} --cancel), then run again`] : []),
  ];
};

/** PRN-R11 (m1): what to do with the branches the mailbox lacks; main and names the hook refuses can't be pushed. */
const missingStops = (missing) => {
  const { push } = branchesToPush(missing.map((branch) => branch.name));
  const pushable = missing.filter((branch) => push.includes(branch.name));
  const stuck = missing.filter((branch) => !push.includes(branch.name));
  return [
    ...(pushable.length ? [`the mailbox lacks these branches of the VM (or holds them behind): ${withTips(pushable)}: push them from the VM, then run again`] : []),
    ...(stuck.length
      ? [`the mailbox lacks these branches of the VM: ${withTips(stuck)}: they can't be pushed (the host's hook refuses main and names it doesn't accept): move their commits to a branch the hook accepts (feat/…, fix/…), push it, then run again`]
      : []),
  ];
};

/** Why the VM's work can't be shown safe, or [] (PRN-R11, PRN-D17). */
const workStops = (project, vm, staging, checks) => {
  if (!vm?.ok) return [`the VM's checkout can't be read (${vm?.error ?? "not asked"}): nothing is removed on an unverified check`];
  if (!vm.checkout) return [`the VM has no checkout ~/${project}: there is nothing to compare with the mailbox, so nothing is removed; if you are sure no work is left in it, remove the VM by hand`];
  if (!staging?.ok) return [`the mailbox can't be read through factory's bundle (ADR-0015): ${staging?.error ?? "not asked"}: nothing is removed on an unverified check`];
  // A check counts only for the tip the VM gave: another tip is a branch not checked.
  const checkOf = (branch) => checks.find((check) => check.name === branch.name && check.sha === branch.sha) ?? null;
  const missing = vm.branches.filter((branch) => checkOf(branch)?.contained === false);
  const unchecked = vm.branches.filter((branch) => ![true, false].includes(checkOf(branch)?.contained));
  const offBranch = vm.detached.filter((head) => !head.onBranch);
  return [
    ...missingStops(missing),
    ...unchecked.map((branch) => `branch ${branch.name} (${shortSha(branch.sha)}) could not be checked${checkOf(branch)?.error ? `: ${checkOf(branch).error}` : ""}: nothing is removed on an unverified check`),
    ...(vm.dirty.length ? [`uncommitted work in the VM (PRN-D17): ${list(vm.dirty)}: commit and push it, or discard it, then run again`] : []),
    ...(vm.stash ? ["the VM's checkout has a stash (PRN-D17): apply, commit and push it, or drop it, then run again"] : []),
    ...(offBranch.length ? [`a detached HEAD on no branch in the VM (PRN-D17): ${list(offBranch.map((head) => `${head.tree} (${shortSha(head.sha)})`))}: put a branch on it and push it, then run again`] : []),
  ];
};

/** PRN-R11 (m4): only the VM's own five names in the pool are ever removed. */
const fileStops = (project, pool, files) => {
  const own = new Set(pool ? Object.entries(vmFiles(pool, project)).filter(([key]) => key !== "name").map(([, path]) => path) : []);
  const others = files.filter((file) => !own.has(file.path));
  return others.length ? [`these paths aren't the VM's own files in the pool, and are never removed: ${list(others.map((file) => file.path))}`] : [];
};

/**
 * PRN-R11, PRN-D17: the plan of nbs project remove (pure).
 * @param {string} project
 * @param {{workspaces: boolean, domainState: string|null, domainError?: string, probe: object|null, vm: object|null,
 *   staging: {ok: boolean, error?: string}|null, checks: Array<{name: string, sha: string, contained: boolean|null, error?: string}>,
 *   pool: string|null, files: Array<{path: string, kind: "file"|"dir"}>, mailbox: string, hostFile: string}} facts
 */
export const planProjectRemove = (project, facts) => {
  const name = vmName(project);
  const refuse = (stops) => ({ ...emptyPlan(), stops });
  if (!facts.workspaces) return refuse(["nbs project remove needs workspaces.root: the mailbox is read through factory's bundle, which lives in the workspaces (ADR-0015); on the old layout, remove the VM by hand"]);
  if (facts.domainError) return refuse([`libvirt can't tell the state of ${name} (${facts.domainError}): nothing is removed`]);
  if (facts.domainState === null)
    return refuse([`${name} has no VM (its domain is gone), so its checkout can't be checked (PRN-R11, PRN-D13): if you are sure no work is left in its files, delete them by hand: ${list(facts.files.map((file) => file.path)) || "none found"}`]);
  if (facts.domainState !== "running") return refuse([stateStop(name, project, facts.domainState)]);
  const director = directorStops(project, facts.probe);
  const stops = [...director, ...(facts.probe?.ok ? workStops(project, facts.vm, facts.staging, facts.checks) : []), ...fileStops(project, facts.pool, facts.files)];
  if (stops.length) return refuse(stops);
  const count = facts.vm.branches.length;
  return {
    ...emptyPlan(),
    actions: [
      { type: "pullLogs", name, project },
      { type: "recheckRemove", name, project },
      { type: "destroyDomain", name },
      { type: "undefineDomain", name },
      ...facts.files.map((file) => ({ type: "removeVmFile", path: file.path, recursive: file.kind === "dir" })),
    ],
    notes: [
      `checked: ${count} branch${count === 1 ? "" : "es"} of the VM, each in the mailbox (through factory's bundle and the staging repo); no uncommitted work, no stash, no detached HEAD on no branch`,
      `kept (PRN-D10): the mailbox ${facts.mailbox} and the archive (the VM's logs and director files, copied first)`,
      `the gate still has ${name}'s push key in factory's authorized_keys (root's): remove its line (the one naming ${project}) by hand with sudo before this project gets a VM again: authorize-vm refuses a second key for it`,
      `the project stays declared in ${facts.hostFile}: remove its "${project}" entry by hand if it is gone for good`,
    ],
  };
};

/** PRN-D17 (B1): the second check's verdict, from facts observed again right before the destroy. */
export const recheckResult = (project, facts) => {
  const again = planProjectRemove(project, facts);
  return again.stops.length ? { ok: false, error: `the second check, right before the destroy, refuses (something changed since the first): ${again.stops.join("; ")}` } : { ok: true };
};

/**
 * PRN-D17 (B2): runs the actions in order, stopping at the first that fails (apply returns {ok, error?}).
 * @returns {{ok: true, done: string[]} | {ok: false, error: string, done: string[]}} done: the types applied
 */
export const runRemoveActions = (actions, apply) => {
  const done = [];
  for (const action of actions) {
    const result = apply(action);
    if (!result?.ok) return { ok: false, error: result?.error ?? `${action.type} failed`, done };
    done.push(action.type);
  }
  return { ok: true, done };
};
