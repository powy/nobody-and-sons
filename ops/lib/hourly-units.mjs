// The hourly service as install-host installs it (spec docs/specs/HRLY-hourly-service.md, HRLY-R5, HRLY-D4): its
// systemd units and the engine copy it runs. Pure.
import { engineDigest, engineFolder } from "./engine.mjs";
import { ENGINE_LINK, FACTORY, NODE_BIN, factoryPaths, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { combinePlans, emptyPlan, planRootTextFile } from "./plan.mjs";

export const HOURLY_SERVICE_PATH = "/etc/systemd/system/nbs-hourly.service";
export const HOURLY_TIMER_PATH = "/etc/systemd/system/nbs-hourly.timer";
export const HOURLY_TIMER = "nbs-hourly.timer";
export const HOURLY_SERVICE = "nbs-hourly.service";

/**
 * LOGS-D6: a copy on demand (nbs stop, nbs project remove) is the hourly pass, started now and waited for (Type=oneshot).
 * `activeState` is `systemctl is-active`'s answer: while a pass runs ("activating"), or when that is unknown (no
 * answer), a start would only join it, and it may have copied the project before now: a second start follows.
 */
export const hourlyNowCommands = (activeState, { interactive = true } = {}) => {
  // Without a terminal (a stop run by nbs ui), sudo must not wait for a password nobody can type (review S3).
  const start = interactive ? ["sudo", "systemctl", "start", HOURLY_SERVICE] : ["sudo", "-n", "systemctl", "start", HOURLY_SERVICE];
  const state = String(activeState).trim();
  return state === "activating" || state === "" ? [start, start] : [start];
};

/**
 * LOGS-D6 (review B1, M3): why the hourly pass can't copy this project now, or null. The service runs the installed
 * engine with its own config: a project it doesn't declare would be skipped by a pass that still ends with 0. A timer
 * held (a workspace migration half done) means the installed engine must not run.
 * @param {{projects: string[] | null, timerState: string}} engine the installed config's projects (null: unreadable)
 */
export const hourlyNowRefusal = (project, { projects, timerState }) => {
  if (projects === null) return `the installed engine's config can't be read: run nbs factory update, then again`;
  if (!projects.includes(project)) return `${project} isn't declared in the installed engine's config, so the hourly pass would skip it: run nbs factory update, then again`;
  if (String(timerState).trim() === "disabled") return `the hourly timer is held (${HOURLY_TIMER} disabled: a migration half done?): the installed engine must not run now`;
  return null;
};

/** LOGS-D6 (review S1, S2): why an on-demand pass failed, from systemctl's status, and where its own lines are. */
export const hourlyNowFailure = (words, status, since) => {
  const command = words.join(" ");
  if (status === 5) return `${command}: the hourly service isn't installed (run nbs factory update)`;
  if (status === null) return `${command} didn't run`;
  return `${command} ended with ${status}: the pass's lines say why (journalctl -u ${HOURLY_SERVICE} --since "${since}"; a project not copied, another pass run by hand holding the lock, or sudo refused)`;
};

/**
 * HRLY-R5: the service, oneshot as factory, limited in time, sandboxed: only the factory's root folder writable (with the split layout,
 * WS-R5: the state folder and each project's logs and mailbox),
 * nothing shared with the host (devices, IPC). HRLY-D10: its network reaches only the VMs' subnet (the copy) and local
 * sockets (libvirt's, for their state); with no VM network known, no network at all. A VM sends what the copy writes:
 * one file is capped by the kernel, memory and processes too, and new files are 640/750.
 * @param {{hostName: string, root: string}} config
 * @param {string|null} vmNetwork the addresses the service may reach (the VMs' subnet without the host's own address,
 *   hourly-copy.mjs excludeAddress, space-separated), or null
 */
export const hourlyServiceUnit = (config, vmNetwork) =>
  [
    "# Written by ops/install-host.mjs (docs/specs/HRLY-hourly-service.md): changes are replaced at its next run.",
    "[Unit]",
    "Description=nbs hourly pass: the review queue (to-review.md) and the copy of the VMs' logs",
    "",
    "[Service]",
    "Type=oneshot",
    `User=${FACTORY}`,
    `Group=${FACTORY}`,
    `ExecStart=${NODE_BIN} ${ENGINE_LINK}/ops/hourly.mjs --host ${config.hostName}`,
    "TimeoutStartSec=15min",
    "NoNewPrivileges=yes",
    "ProtectSystem=strict",
    ...(usesWorkspaces(config) ? ["ProtectHome=tmpfs"] : ["ProtectHome=yes"]),
    "PrivateTmp=yes",
    "PrivateDevices=yes",
    "PrivateIPC=yes",
    ...(vmNetwork ? ["IPAddressDeny=any", `IPAddressAllow=${vmNetwork}`, "RestrictAddressFamilies=AF_UNIX AF_INET"] : ["PrivateNetwork=yes"]),
    "ProtectKernelTunables=yes",
    "ProtectKernelModules=yes",
    "ProtectControlGroups=yes",
    "RestrictSUIDSGID=yes",
    "CapabilityBoundingSet=",
    "RestrictNamespaces=yes",
    "LockPersonality=yes",
    "SystemCallArchitectures=native",
    "UMask=0027",
    "MemoryMax=1G",
    // Out of memory, the kernel kills the largest process (rsync and its file list), not the pass: the others go on.
    "OOMPolicy=continue",
    "TasksMax=64",
    // Above the copy's 200 MB per file (HRLY-D9), checked by the kernel, rsync's temporary files included.
    "LimitFSIZE=210M",
    ...writablePaths(config),
    "",
  ].join("\n");

/**
 * WS-R5: what the pass may write. With the split layout: the state folder, and each project's logs and mailbox, optional
 * (`-`: a missing workspace never fails the unit), bound into an empty /home (ProtectHome=tmpfs) so no other file of a
 * home is visible. Never /var/lib/factory itself (authorized_keys).
 */
const writablePaths = (config) => {
  if (!usesWorkspaces(config)) return [`ReadWritePaths=${config.root}`];
  const projects = (config.projects ?? []).map((project) => workspacePaths(config, project.name)).map(({ logs, mailbox }) => `-${logs} -${mailbox}`);
  // An empty read-only tmpfs over the factory root, in or outside /home: the folders above the bound ones are then
  // systemd's, so none can be swapped for a link during the pass (S3b review).
  // LAY-R2: the state folder is under the root too (exchange/state/), so it is bound like the projects' folders.
  return [
    `ReadWritePaths=${factoryPaths(config).state}`,
    ...projects.map((paths) => `ReadWritePaths=${paths}`),
    `TemporaryFileSystem=${config.root}:ro`,
    `BindPaths=${factoryPaths(config).state}`,
    ...projects.map((paths) => `BindPaths=${paths}`),
  ];
};

/** HRLY-R5: every hour; a pass missed while the host was off runs at the next boot. */
export const hourlyTimerUnit = () =>
  [
    "# Written by ops/install-host.mjs (docs/specs/HRLY-hourly-service.md): changes are replaced at its next run.",
    "[Unit]",
    "Description=Runs nbs-hourly.service every hour",
    "",
    "[Timer]",
    "OnCalendar=hourly",
    "Persistent=true",
    "",
    "[Install]",
    "WantedBy=timers.target",
    "",
  ].join("\n");

// HRLY-D4: copied when its folder is missing, pointed to when the link points elsewhere. A link replaced by a
// folder or file stops the script, like the Node link (planNode), and so does a checkout folder that isn't one.
const planEngine = (repoDir, engine) => {
  const notFolders = engine.notFolders.map((name) => `${repoDir}/${name} is not a folder (a link?): install-host copies only real files of the checkout (HRLY-D4)`);
  const notRegular = engine.notRegular.map((path) => `${repoDir}/${path} is not a regular file or folder (a link?): install-host copies only real files of the checkout (HRLY-D4); remove it or replace it with the file`);
  const notLink = engine.link.exists && !engine.link.isSymlink ? [`${ENGINE_LINK} exists and is not a symlink`] : [];
  // TS-D9: package.json's "type" makes Node load the engine's .ts modules as ES modules, without a warning.
  const missing = (engine.missing ?? []).map((path) => `${repoDir}/${path} is missing: the engine copy needs it (TS-D9: its "type" for the .ts modules); restore it from git`);
  const stops = [...notFolders, ...notRegular, ...missing, ...notLink];
  if (stops.length) return { ...emptyPlan(), stops };
  const digest = engineDigest(engine.files);
  const folder = engineFolder(digest);
  const folderName = folder.split("/").pop();
  const install = engine.folderExists
    ? []
    : [{ type: "installEngine", source: repoDir, target: folder, staging: `${folder}.nbs-new`, files: engine.files.map((file) => file.path).sort(), digest, dirMode: 0o755, fileMode: 0o644 }];
  const point = engine.link.exists && engine.link.target === folderName ? [] : [{ type: "pointLink", link: ENGINE_LINK, target: folderName }];
  return { ...emptyPlan(), actions: [...install, ...point] };
};

/**
 * HRLY-R5, HRLY-D4: the engine copy, the units and the timer.
 * @param {{hostName: string, root: string}} config
 * @param {string} repoDir the checkout install-host runs from
 * @param {{engine: {files: Array<{path: string, content: string}>, notFolders: string[], link: {exists: boolean,
 *   isSymlink?: boolean, target?: string}, folderExists: boolean, notRegular: string[], missing?: string[]}, units: {service: string|null, timer: string|null},
 *   timer: {enabled: boolean, active: boolean}, vmNetwork: string|null}} facts vmNetwork: the VMs' subnet (HRLY-D10); files: the checkout's engine files; notFolders: `ops` or
 *   `config` when not a real folder; notRegular: entries under them, or root files (ENGINE_ROOT_FILES), that are neither file nor folder (links); missing: root files absent; link: /opt/nbs/engine as observed; folderExists: the folder of this digest
 */
export const planHourlyService = (config, repoDir, facts) => {
  const units = combinePlans(planRootTextFile(HOURLY_SERVICE_PATH, hourlyServiceUnit(config, facts.vmNetwork), facts.units.service), planRootTextFile(HOURLY_TIMER_PATH, hourlyTimerUnit(), facts.units.timer));
  const reload = units.actions.length ? { ...emptyPlan(), actions: [{ type: "daemonReload" }] } : emptyPlan();
  const timer = facts.timer.enabled && facts.timer.active ? emptyPlan() : { ...emptyPlan(), actions: [{ type: "enableTimer", unit: HOURLY_TIMER }] };
  const waits = facts.vmNetwork ? emptyPlan() : { ...emptyPlan(), notes: ["libvirt network default has no IPv4 subnet (virsh net-dumpxml default): the hourly pass keeps no network, so its copy of the VMs' logs waits for it (run install-host again once it exists)"] };
  return combinePlans(planEngine(repoDir, facts.engine), units, reload, timer, waits);
};
