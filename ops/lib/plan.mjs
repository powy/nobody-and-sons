// Shared pure pieces of the host scripts' plans (docs/architecture.md: pure core, thin shell).
// A plan is {stops, actions, notes}:
// - stops: reasons the script must not change anything (it prints them and exits 1);
// - actions: what the shell applies, in order; each has a `type` and its parameters (see describeAction);
// - notes: what the user should know or do by hand.

/** UTC stamp to the second, naming one run's files (pull-vm-logs' history folder VM-D9, provision-vm's log). */
export const runStamp = (date) => date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");

/** An empty plan. */
export const emptyPlan = () => ({ stops: [], actions: [], notes: [] });

/** Concatenates plans, keeping their order. */
export const combinePlans = (...plans) => ({
  stops: plans.flatMap((plan) => plan.stops ?? []),
  actions: plans.flatMap((plan) => plan.actions ?? []),
  notes: plans.flatMap((plan) => plan.notes ?? []),
});

const octal = (mode) => mode.toString(8);

/** Bytes as GiB with one decimal for printed plans and messages; under 1 GiB, in MiB (a seed or a log). */
export const gib = (bytes) => (bytes < 2 ** 30 ? `${Math.ceil(bytes / 2 ** 20)} MiB` : `${(bytes / 2 ** 30).toFixed(1)} GiB`);
const ownership = ({ owner, group, mode }) => `${owner}:${group} ${octal(mode)}`;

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

/** One line describing an action, for the printed plan. */
// A long list (the first prune of months of run logs) shows its first names and its last; the report has them all.
const namesShown = (names) => (names.length <= 6 ? names.join(", ") : `${names.slice(0, 3).join(", ")}, … ${names.length - 4} more …, ${names.at(-1)}`);

export const describeAction = (action) => {
  switch (action.type) {
    case "installPackages":
      return `install with apt-get (after apt-get update): ${action.packages.join(" ")}`;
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
    case "createDir":
      return `create directory ${action.path} (${ownership(action)})`;
    case "createFile":
      return `create file ${action.path} (${ownership(action)})`;
    case "replaceFile":
      return `update ${action.path} to the current version (${ownership(action)})`;
    case "fixOwnerMode":
      return `fix ${action.path}: ${action.from} → ${ownership(action)}`;
    case "addToGroup":
      return `add user ${action.user} to group ${action.group} (effective at their next login)`;
    case "initBareRepo":
      return `create bare repo ${action.path} as ${action.owner} (group-readable)`;
    case "setGitConfig":
      return `set ${action.key} in ${action.repo}`;
    case "fetchMain":
      return `fetch main from origin into ${action.repo}`;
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
    case "enableUnit":
      return `start ${action.unit} at every boot, required by libvirtd: systemctl reenable ${action.unit}`;
    case "restartUnit":
      return `load the rules now, in one transaction: systemctl reload-or-restart ${action.unit}`;
    case "checkSshdConfig":
      return "check the SSH server's whole config before applying it: sshd -t";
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
      return `define VM ${action.name} (${action.vcpus} vCPU, ${action.memoryMiB} MiB, host CPU (${action.cpu}), ${action.autostart ? "starts with the host" : "doesn't start with the host"}) on ${action.disk} with seed ${action.seedIso}, and boot it`;
    case "waitForVm":
      return `wait until ${action.name} answers over SSH (at most ${action.timeoutMinutes} min), record its host key in ${action.knownHostsFile}, save its push key's public half to ${action.pushKeyFile}`;
    case "trustHost":
      return `pin the host's SSH key in ${action.name} (${action.line})`;
    case "cloneRepo":
      return `clone ${action.url} into ${action.dir} in ${action.name}`;
    case "installRuntimes":
      return `install the project's runtimes in ${action.name}: ${action.script}`;
    case "copyKit":
      return `copy the project kit ${action.from} to ${action.name}:${action.to}`;
    case "installKit":
      return `install the project kit into ${action.dir} in ${action.name} (never overwrites a file)`;
    case "testHostPackages":
      return `install in ${action.name}, as root with apt-get (after apt-get update): ${action.packages.join(" ")}`;
    case "testHostGroup":
      return `add ${action.user} to group ${action.group} in ${action.name}, so it can run virsh`;
    case "testHostNetwork":
      return `(re)define libvirt's network default in ${action.name} on ${action.subnet}, start it now and at every boot`;
    case "testHostSshd":
      return `write ${action.path} in ${action.name} (keeps agent's SSH) and ${action.socketPath} (ReusePort), check the SSH settings with sshd -t, then restart its SSH server`;
    case "testHostMarker":
      return `mark ${action.name} as a test host: ${action.path}`;
    case "checkClaude":
      return `prove Claude works in ${action.name} with one tiny headless call (${action.script})`;
    case "startVm":
      return `start ${action.name} (virsh start)`;
    case "waitForSsh":
      return `wait until ${action.name} answers over SSH (at most ${action.timeoutMinutes} min)`;
    case "updateMain":
      return `update main in ${action.name}, ${/merge --ff-only|main:main/.test(action.script) ? "fast-forward only" : "fetch only"}: ${action.script}`;
    case "stopDirector":
      return `stop the director in ${action.name}: Ctrl-C twice to Claude, wait for it to exit (at most ${action.seconds} s), close its tmux session`;
    case "pushBranches":
      return `push to the host's bare repo, from ${action.name}, one branch at a time, never forced: ${action.branches.join(", ")}`;
    case "pullLogs":
      return `copy ${action.name}'s logs and director files to the host (ops/pull-vm-logs.mjs ${action.project})`;
    case "shutdownVm":
      return `shut ${action.name} down (virsh shutdown) and wait until it is off (at most ${action.timeoutMinutes} min)`;
    case "startDirector":
      return `start the director in ${action.name}, detached: ${action.script}`;
    case "publishImage":
      return `if the status disk says ${action.successMarker}: flatten into ${action.target} (read-only) with ${action.manifestPath}, remove the build's disk and seed, refresh pool ${action.pool}`;
    case "removeImageFiles":
      return `remove build ${action.stamp} (${gib(action.bytes)}): ${action.paths.join(", ")}`;
    case "removeRunLogs":
      return `remove ${action.paths.length} run logs of the interface (${gib(action.bytes)}) in ${action.dir}: ${namesShown(action.paths.map((path) => path.slice(action.dir.length + 1)))}`;
    case "refreshPool":
      return `refresh libvirt pool ${action.pool}`;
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
