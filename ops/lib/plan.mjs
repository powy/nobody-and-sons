// Shared pure pieces of the host scripts' plans (docs/architecture.md: pure core, thin shell).
// A plan is {stops, actions, notes}:
// - stops: reasons the script must not change anything (it prints them and exits 1);
// - actions: what the shell applies, in order; each has a `type` and its parameters (see describeAction);
// - notes: what the user should know or do by hand.

import { FACTORY } from "./layout.mjs";

/** SELinux's file-context rule for a folder and all below it: the path's regex characters escaped (WS-S4 review). */
export const fcontextSpec = (path) => `${path.replace(/[.\\+*?^$()[\]{}|]/g, "\\$&")}(/.*)?`;

/** UTC stamp to the second, naming one run's files (the hourly pass's history folder, provision-vm's log). */
export const runStamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

/** An empty plan. */
export const emptyPlan = () => ({ stops: [], actions: [], notes: [] });

/** Concatenates plans, keeping their order. */
export const combinePlans = (...plans) => ({
  stops: plans.flatMap((plan) => plan.stops ?? []),
  actions: plans.flatMap((plan) => plan.actions ?? []),
  notes: plans.flatMap((plan) => plan.notes ?? []),
});

/** A file mode as octal digits (`644`). */
export const octal = (mode) => mode.toString(8);

/** Bytes as GiB with one decimal for printed plans and messages; under 1 GiB, in MiB (a seed or a log). */
export const gib = (bytes) => (bytes < 2 ** 30 ? `${Math.ceil(bytes / 2 ** 20)} MiB` : `${(bytes / 2 ** 30).toFixed(1)} GiB`);
export const ownership = ({ owner, group, mode }) => `${owner}:${group} ${octal(mode)}`;

/**
 * Plans one directory or file the script manages (HOST-R6): create it when missing, fix its owner
 * and mode when they differ, never overwrite or delete it.
 * @param {{path: string, kind: "dir"|"file", owner: string, group: string, mode: number, content?: string}} desired
 * @param {{exists: boolean, unreadable?: boolean, kind?: string, owner?: string, group?: string, mode?: number}} observed
 */
export const planPath = (desired, observed) => {
  if (observed.unreadable) return { ...emptyPlan(), notes: [`${desired.path}: cannot be checked without root`] };
  if (!observed.exists) {
    const type = desired.kind === "dir" ? "createDir" : "createFile";
    return { ...emptyPlan(), actions: [{ type, ...desired }] };
  }
  if (observed.kind !== desired.kind) return { ...emptyPlan(), stops: [`${desired.path} exists but is not a ${desired.kind === "dir" ? "directory" : "file"}`] };
  const differs = observed.owner !== desired.owner || observed.group !== desired.group || observed.mode !== desired.mode;
  if (!differs) return emptyPlan();
  return { ...emptyPlan(), actions: [{ type: "fixOwnerMode", path: desired.path, kind: desired.kind, owner: desired.owner, group: desired.group, mode: desired.mode, from: ownership(observed) }] };
};

/**
 * LAY-R3 (review of LAY-S2): a folder of factory's own tree, made and chmod-ed by factory (root never acts inside
 * it): made when missing; not a folder (a link counts), or not factory:factory, it stops: never taken over.
 */
export const planFactoryDir = (path, observed, mode) => {
  if (observed.unreadable) return { ...emptyPlan(), notes: [`${path}: cannot be checked without root`] };
  if (!observed.exists) return { ...emptyPlan(), actions: [{ type: "makeDirAsFactory", path, mode }] };
  if (observed.kind !== "dir") return { ...emptyPlan(), stops: [`${path} exists but is not a folder${observed.kind === "symlink" ? " (a link, never followed)" : ""}: fix it by hand`] };
  if (observed.owner !== FACTORY || observed.group !== FACTORY) return { ...emptyPlan(), stops: [`${path} belongs to ${observed.owner}:${observed.group}, not ${FACTORY}:${FACTORY}: fix it by hand (never taken over)`] };
  return observed.mode === mode ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "chmodAsFactory", path, mode, from: observed.mode }] };
};

/**
 * Plans a root-owned text file (644) the script writes whole: created when missing, replaced when its text
 * differs. Only read as text, so its owner and mode are not observed.
 * @param {string|null|undefined} observedText null when missing, undefined when unreadable
 */
export const planRootTextFile = (path, content, observedText) => {
  const desired = { path, kind: "file", owner: "root", group: "root", mode: 0o644, content };
  if (observedText === null || observedText === undefined) return { ...emptyPlan(), actions: [{ type: "createFile", ...desired }] };
  return observedText === content ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "replaceFile", ...desired }] };
};

/** One line describing an action, for the printed plan. */
// A long list (the first prune of months of run logs) shows its first names and its last; the report has them all.
const namesShown = (names) => (names.length <= 6 ? names.join(", ") : `${names.slice(0, 3).join(", ")}, … ${names.length - 4} more …, ${names.at(-1)}`);

// What each SELinux label is for, in labelFolder's line.
const LABEL_PURPOSE = { virt_image_t: "for VM disks ", ssh_home_t: "for sshd (factory's keys) " };

export const describeAction = (action) => {
  switch (action.type) {
    case "installPackages":
      return action.manager === "dnf" ? `install with dnf: ${action.packages.join(" ")}` : `install with apt-get (after apt-get update): ${action.packages.join(" ")}`;
    case "enableUnits":
      return `enable and start ${action.units.join(" ")}`;
    case "tryRestartUnits":
      return `restart ${action.units.join(" ")} if running (they read the new configuration)`;
    case "startNetwork":
      return `start libvirt's network ${action.name} (libvirt autostarts it only at the daemon's first start of a boot)`;
    case "installNode":
      return `download Node ${action.version} (${action.platform}) from nodejs.org, check its SHA-256, unpack into ${action.target}`;
    case "pointLink":
      return `point ${action.link} to ${action.target}`;
    case "createAccount":
      return `create system user ${action.name} (own group, no password, home ${action.home}, login shell ${action.shell})`;
    case "setShell":
      return `set the login shell of ${action.name} to ${action.shell}`;
    case "appendLine":
      return `add ${action.line} to ${action.path}`;
    case "renamePath":
      return `move ${action.from} to ${action.to} (a rename: same filesystem)`;
    case "copyTree":
      return `copy ${action.from} into ${action.to}, keeping owners and modes (cp -a)`;
    case "checkCopy":
      return `check ${action.to} against ${action.from} (kinds, sizes, owners, modes${action.git ? `; git fsck as ${action.fsckAs ?? "factory"}` : ""})`;
    case "fsckCopy":
      return `run git fsck on ${action.path} as factory (the staging folder opened to factory for it)`;
    case "relinkWorktrees":
      return `point ${action.worktrees.map((worktree) => worktree.path).join(", ")} and ${action.checkout}'s records of ${action.worktrees.length > 1 ? "them" : "it"} at each other (worktrees inside the moved checkout; git worktree repair, run from a copy, would rewrite the old copy's)`;
    case "repairWorktrees":
      return `git worktree repair in ${action.checkout}: the worktrees it records${action.paths.length ? ` (${action.paths.join(", ")})` : ""} find it at its new place`;
    case "makeUserDir":
      return `create folder ${action.path} (yours, ${action.mode.toString(8)})`;
    case "writeUserFile":
      return `write ${action.path}${action.description ? ` (${action.description})` : ""}`;
    case "labelFolder":
      return `label ${action.path} ${LABEL_PURPOSE[action.seType] ?? ""}(SELinux): semanage fcontext -a -t ${action.seType} '${fcontextSpec(action.path)}'; restorecon -R ${action.path}`;
    case "definePool":
      return `define libvirt pool ${action.name}: virsh pool-define-as ${action.name} dir --target ${action.target}`;
    case "startPool":
      return `start libvirt pool ${action.name}: virsh pool-start ${action.name}`;
    case "autostartPool":
      return `start libvirt pool ${action.name} at boot: virsh pool-autostart ${action.name}`;
    case "createDir":
      return `create directory ${action.path} (${ownership(action)})`;
    case "createFile":
      return `create file ${action.path} (${ownership(action)})`;
    case "replaceFile":
      return `update ${action.path} to the current version (${ownership(action)})`;
    case "installSudoers":
      return `install the sudoers rule ${action.path} (root, 440), checked by visudo -c before it is put in place: ${action.content.split("\n").filter((line) => line && !line.startsWith("#")).join("; ")}`;
    case "fixOwnerMode":
      return `fix ${action.path}: ${action.from} → ${ownership(action)}`;
    case "addToGroup":
      return `add user ${action.user} to group ${action.group} (effective at their next login)`;
    case "recheckRemove":
      return `read ${action.name} and the mailbox again, and stop if anything changed the verdict (nbs project remove's check, right before the destroy)`;
    case "destroyDomain":
      return `stop ${action.name} at once (its check passed): virsh destroy ${action.name}`;
    case "undefineDomain":
      return `remove the VM ${action.name} from libvirt (its disks are removed below, by name): virsh undefine ${action.name}`;
    case "removeVmFile":
      return action.recursive ? `remove the folder ${action.path} and its contents` : `remove ${action.path}`;
    case "enableLinger":
      return `let ${action.user}'s user timers run while logged out (PRN-R12): loginctl enable-linger ${action.user}`;
    case "writeUserUnit":
      return `write ${action.path} (yours, 644)`;
    case "userDaemonReload":
      return "make your systemd read the new units: systemctl --user daemon-reload";
    case "enableUserTimer":
      return `start ${action.unit} now and with your user manager: systemctl --user enable --now ${action.unit}`;
    case "restartUserTimer":
      return `restart ${action.unit} so its new schedule applies: systemctl --user restart ${action.unit}`;
    case "enableUserUnits":
      return `start ${action.units.join(" and ")} now and with your user manager: systemctl --user enable --now ${action.units.join(" ")}`;
    case "restartUserUnits":
      return `restart ${action.units.join(" and ")} so the new code, settings or units apply, without waiting: systemctl --user restart --no-block ${action.units.join(" ")}`;
    case "disableUserTimer":
      return `stop ${action.unit} and keep it from starting again: systemctl --user disable --now ${action.unit}`;
    case "resetFailedUserUnit":
      return `clear ${action.unit}'s failed mark: systemctl --user reset-failed ${action.unit}`;
    case "removeUserUnit":
      return `remove the unit file ${action.path}`;
    case "initBareRepo":
      return `create bare repo ${action.path} as ${action.owner} (group-readable)`;
    case "setGitConfig":
      return `set ${action.key} in ${action.repo}`;
    case "unsetGitConfig":
      return `remove ${action.key} from ${action.repo} (ADR-0015: the mailbox has no remote and no credential)`;
    case "verifyImage":
      return `check the SHA-256 of ${action.path} (already downloaded)`;
    case "downloadImage":
      return `download ${action.url}, check its SHA-256, save as ${action.target}`;
    case "writeSeed":
      return `write the cloud-init seed (user-data, meta-data) to ${action.dir} and ${action.iso}`;
    case "createOverlay":
      return `create ${action.path} (${action.sizeGiB} GiB qcow2 overlay on ${action.backing})`;
    case "runBuildVm":
      return `boot transient VM ${action.name} (${action.vcpus} vCPU, ${action.memoryMiB} MiB) on it, wait until it powers off (at most ${action.timeoutMinutes} min); result on ${action.statusDisk}, console in ${action.consoleLog} (readable with sudo)`;
    case "writeFile":
      return `write ${action.path} (root, mode ${action.mode.toString(8)})`;
    case "checkRules":
      return `check the new rules without loading them (nft --check --file ${action.path}.new), then put them in place`;
    case "daemonReload":
      return "make systemd read the new unit: systemctl daemon-reload";
    case "installEngine":
      return `copy the engine (${action.files.length} files of ops/ and config/, regular files only, never through a link) from ${action.source} into ${action.staging}, check its digest, set folders ${octal(action.dirMode)} and files ${octal(action.fileMode)}, rename it to ${action.target}`;
    case "enableTimer":
      return `start ${action.unit} now and at every boot: systemctl enable --now ${action.unit}`;
    case "enableUnit":
      return `start ${action.unit} at every boot, required by libvirtd: systemctl reenable ${action.unit}`;
    case "restartUnit":
      return `load the rules now, in one transaction: systemctl reload-or-restart ${action.unit}`;
    case "checkSshdConfig":
      return action.expect
        ? `make sshd's missing host keys (ssh-keygen -A), check the SSH server's whole config before applying it (sshd -t), and that sshd reads ListenAddress ${action.expect.listenAddress} and AllowUsers ${action.expect.user} (sshd -T)`
        : "check the SSH server's whole config before applying it: sshd -t";
    case "restartService":
      return `apply the new SSH settings: systemctl enable ${action.unit}, then systemctl restart ${action.unit}`;
    case "restartSocket":
      return `apply the new SSH settings: systemctl stop ${action.service} (a running sshd keeps its old ones), then systemctl restart ${action.unit}`;
    case "stopUnit":
      return `delete the factory's tables, leaving libvirt running: systemctl stop --job-mode=ignore-dependencies ${action.unit}`;
    case "disableUnit":
      return `no longer at boot: systemctl disable ${action.unit}`;
    case "makeDir":
      return `create folder ${action.path}`;
    case "pullFromVm":
      return `copy from ${action.name}: rsync ${action.args.map((arg) => (/[\s"]/.test(arg) ? `"${arg}"` : arg)).join(" ")}`;
    case "defineVm":
      return `define VM ${action.name} (${action.vcpus} vCPU, ${action.memoryMiB} MiB, host CPU (${action.cpu}), interface filtered by ${action.filter} (address learned from DHCP), ${action.autostart ? "starts with the host" : "doesn't start with the host"}) on ${action.disk} with seed ${action.seedIso}, and boot it`;
    case "keepOldSeed":
      return `keep the old seed aside: ${action.moves.map(({ from, to }) => `${from} → ${to}`).join(", ")}`;
    case "startVm":
      return `start ${action.name} (it is left running)`;
    case "waitForReseed":
      return `wait until ${action.name} answers over SSH with your key ${action.userKeyFile} alone, and holds that key alone (at most ${action.timeoutMinutes} min); its host key checked against the one recorded in ${action.knownHostsFile} (kept, VM-Q13), its push key against ${action.pushKeyFile} (kept, VM-D6)`;
    case "waitForVm":
      return `wait until ${action.name} answers over SSH (at most ${action.timeoutMinutes} min), record its host key in ${action.knownHostsFile}, save its push key's public half to ${action.pushKeyFile}`;
    case "setOrigin":
      return `set ${action.dir}'s origin in ${action.name} from ${action.from} to ${action.url} (the host moved to the workspaces, WS-R10)`;
    case "trustHost":
      return `pin the host's SSH key in ${action.name} (${action.line})`;
    case "cloneRepo":
      return `clone ${action.url} into ${action.dir} in ${action.name}`;
    case "installRuntimes":
      return `install the project's runtimes in ${action.name}: ${action.script}`;
    case "copyAgentKit":
      return `copy the factory's agent kit ${action.from} to ${action.name}:${action.to}`;
    case "bringAgentKit":
      return `bring ${action.name} to the agent kit in ${action.dir} (install.mjs --vm for Claude Code and Codex, old files kept as .bak-<stamp>), unless the director runs (its service, or tmux session ${action.session})`;
    case "copyDirectorFiles":
      return `copy the factory's director files (skills/director at its last commit) ${action.from} to ${action.name}:${action.to}`;
    case "installDirectorFiles":
      return `install the director's files from ${action.dir} in ${action.name} at the image's paths, root-owned, and record commit ${action.commit}, unless the director runs`;
    case "testHostPackages":
      return `install in ${action.name}, as root with apt-get (after apt-get update): ${action.packages.join(" ")}`;
    case "testHostGroup":
      return `add ${action.user} to group ${action.group} in ${action.name}, so it can run virsh`;
    case "testHostManager":
      return `restart ${action.user}'s systemd user manager in ${action.name} so its services have group ${action.group}, unless the director runs; then check it from a service`;
    case "testHostNetwork":
      return `(re)define libvirt's network default in ${action.name} on ${action.subnet}, start it now and at every boot`;
    case "testHostSshd":
      return `write ${action.path} in ${action.name} (keeps agent's SSH) and ${action.socketPath} (ReusePort), check the SSH settings with sshd -t, then restart its SSH server`;
    case "testHostMarker":
      return `mark ${action.name} as a test host: ${action.path}`;
    case "initDirectorRepo":
      return `make the director's folder ${action.path} in ${action.name} a git repo (its own identity, a first commit of what it holds; the director commits it from then on)`;
    case "writeDefaultGoals":
      return `write the director's default ${action.path} in ${action.name} (no goal yet; never over an existing file)`;
    case "writeManagedSettings":
      return `write Claude's managed settings ${action.path} in ${action.name} (root, 644): no permission prompts, unattended`;
    case "trustFolders":
      return `trust ${action.folders.join(" and ")} in advance in ${action.path} in ${action.name}, as agent (no folder-trust prompt, VM-R15)`;
    case "installLogServe":
      return `install the log copy's read-only command ${action.path} and its rsync settings ${action.configPath} in ${action.name} (root)`;
    case "authorizeLogKeys":
      return action.lines.length
        ? `authorize the factory's log key in ${action.name}: ${action.lines.length} line(s) marked ${action.comment}, forced to the read-only command (other authorized keys kept)`
        : `remove the factory's log-key lines marked ${action.comment} from ${action.name}: no key is published (other authorized keys kept)`;
    case "checkClaude":
      return `prove Claude works in ${action.name} with one tiny headless call (${action.script})`;
    case "startVm":
      return `start ${action.name} (virsh start)`;
    case "waitForSsh":
      return `wait until ${action.name} answers over SSH (at most ${action.timeoutMinutes} min)`;
    case "updateMain":
      return `update main in ${action.name}, ${/merge --ff-only|main:main/.test(action.script) ? "fast-forward only" : "fetch only"}: ${action.script}`;
    case "disableDirector":
      return `disable the director's service in ${action.name}, stopped but still enabled (it would start at the next boot): systemctl --user disable --now ${action.unit}`;
    case "stopDirector":
      if (action.service) return `stop the director in ${action.name}: ask its loop to wrap up (a stop request: it ends its task's session, commits, answers) and wait for its answer (at most ${action.wrapUpMinutes} min), then disable and stop its service ${action.unit}`;
      return `stop the director in ${action.name}: ask it to wrap up (finish its step, commit, update progress.md) and wait for its answer (at most ${action.wrapUpMinutes} min), then Ctrl-C twice to Claude, wait for it to exit (at most ${action.exitSeconds} s), close its tmux session`;
    case "scheduleStop":
      return `schedule the director's clean stop in ${action.name} at ${action.at}: a system timer ${action.unit}, run as agent, replacing one already there (the time checked by systemd-analyze first)`;
    case "cancelScheduledStop":
      return `cancel the director's scheduled stop in ${action.name} (${[action.running ? "running now" : "", action.stopAt ? `next at ${action.stopAt}` : ""].filter(Boolean).join(", ")})`;
    case "pushBranches":
      return `push to the host's bare repo, from ${action.name}, one branch at a time, never forced: ${action.branches.join(", ")}`;
    case "pullLogs":
      return `copy ${action.name}'s logs and director files to the host: the hourly pass, now (sudo systemctl start nbs-hourly.service; twice if a pass is running), which copies every running VM and may take minutes`;
    case "shutdownVm":
      return `shut ${action.name} down (virsh shutdown) and wait until it is off (at most ${action.timeoutMinutes} min)`;
    case "startDirector":
      return `start the director in ${action.name}, detached: ${action.script}`;
    case "generateKey":
      return `make a new SSH key as factory: ssh-keygen -t ed25519 -N '' -C ${action.comment} -f ${action.path}`;
    case "writeAsFactory":
      return `write ${action.path} as factory (mode ${octal(action.mode)}), a copy of ${action.from}`;
    case "publishKey":
      return `publish the public half ${action.source} as ${action.target} (root:root 644), for provision-vm`;
    case "testLogin":
      return `log into ${action.name} (${action.address}) as factory with ${action.key} alone, its host key from ${action.knownHostsFile}: the VM must answer the check`;
    case "promoteKey":
      return `make ${action.from} the current key, as factory: rename it to ${action.to}, then its .pub; the old key is gone`;
    case "finishPromote":
      return `finish an interrupted key rotation, as factory: rename ${action.from} to ${action.to}`;
    case "makeDirAsFactory":
      return `create directory ${action.path} as factory (mode ${octal(action.mode)})`;
    case "chmodAsFactory":
      return `fix ${action.path} as factory: mode ${octal(action.from)} → ${octal(action.mode)}`;
    case "removeFile":
      return `delete ${action.path}`;
    case "removeTreeAsFactory":
      return `delete the folder ${action.path} and everything in it, as factory`;
    case "publishImage":
      return `if the status disk says ${action.successMarker}: flatten into ${action.target} (read-only) with ${action.manifestPath}, remove the build's disk and seed, refresh pool ${action.pool}`;
    case "removeImageFiles":
      return `remove build ${action.stamp} (${gib(action.bytes)}): ${action.paths.join(", ")}`;
    case "removeRunLogs":
      return `remove ${action.paths.length} run logs of the interface (${gib(action.bytes)}) in ${action.dir}: ${namesShown(action.paths.map((path) => path.slice(action.dir.length + 1)))}`;
    case "refreshPool":
      return `refresh libvirt pool ${action.pool}`;
    // VM-R16: the SSH entry step describes its own actions (ssh-entry-plan.ts).
    case "sshMakeDir":
    case "sshWriteEntry":
    case "sshBackupConfig":
    case "sshWriteConfig":
      return action.description;
    case "checkFreeSpace":
      return `check that ${action.path} has ${gib(action.needBytes)} free, else stop before the build`;
    default:
      throw new Error(`unknown action type: ${action.type}`);
  }
};

/** The text printed for a plan: stops, numbered actions (or "Nothing to do."), notes. */
export const formatPlan = (title, plan) => {
  const stops = plan.stops.length ? ["Cannot continue:", ...plan.stops.map((stop) => `  - ${stop}`), ""] : [];
  const actions = plan.actions.length
    ? ["Plan:", ...plan.actions.map((action, index) => `  ${index + 1}. ${describeAction(action)}`)]
    : plan.stops.length
      ? []
      : ["Nothing to do."];
  const notes = plan.notes.length ? ["", "Notes:", ...plan.notes.map((note) => `  - ${note}`)] : [];
  return [title, "", ...stops, ...actions, ...notes].join("\n");
};
