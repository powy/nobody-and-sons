// Pure core of one project's move into the split layout (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a; spec
// docs/specs/LAY-layout.md, LAY-R8, LAY-S5a): from what the shell observed, the plan that moves the old layout's bare
// repo and archive, under the old root given by --from, into exchange/<project>/. Run as root by
// ops/move-workspace.mjs, one project at a time (migrate-layout runs it through sudo).
import { factoryFolderStops, planDrops, planWorkspace, trustStops, walkedBelow } from "./add-project-plan.mjs";
import { FACTORY, movedFromRecord, projectPaths, splitFolders, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { fromStops, parseRecord, recordStops } from "./moved-record.ts";
import { combinePlans, emptyPlan, planFactoryDir, planPath } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

/** LAY-R7: what the move's pieces say on the old layout. */
export const NOT_SPLIT = 'layout is not split in the host file: set layout: "split" there, then run migrate-layout --from <old root>';

/** The suffix of a copy in progress across filesystems; a leftover one is an interrupted copy (WS-R10). */
export const IN_PROGRESS = ".nbs-new";

/**
 * WS-R10, LAY-R8: the moves of one project, from the old layout under --from's root to exchange/<project>/: the bare
 * repo to the mailbox, the archive to its logs folder (git: the folder is a repository, checked with git fsck when
 * copied; keep: what the old copy holds, named when the target has other content).
 */
export const projectMoves = (config, project, from) => {
  const old = projectPaths(from, project);
  const neu = workspacePaths(config, project);
  return [
    { what: "mailbox", from: old.bareRepo, to: neu.mailbox, git: true },
    { what: "logs", from: old.archive, to: neu.logs, git: false },
  ];
};

/** What each old copy holds, named when its target has other content (never to be moved aside). */
const KEEP = { mailbox: "the pushed branches", logs: "the raw logs" };

/**
 * WS-R10, LAY-D9, D10: one move's plan from its facts: source {exists, kind, dev, bytes}, target {exists, kind},
 * targetDev (the target's folder's device), targetFree (bytes free there), leftover (the staged copy is there),
 * stagingDev (its folder's device), matches (the target and the source pass the copy's check; null when not compared).
 * recorded: the targets the move's record lists as moved; walk: {target, source} the roots the actions walk from
 * (LAY-R3), none for the user's own folders; staging: where a copy is made and checked before its rename (default
 * <target>.nbs-new, the user's own folder; root's <root>/.nbs-move/<project>-<what> for a move into exchange/, LAY-D10);
 * asRoot: the folders are root's or factory's (the messages say sudo); without, the user's own move (review of LAY-S5c,
 *   S3): a folder it can't read is to fix (its owner) or remove, never to run with sudo; a copy stops on an entry not the
 *   user's (facts.source.foreign: cp -a as the user can't keep its owner).
 * @param {{from: string, to: string, git: boolean, keep: string|null}} move
 * @param {object} facts
 * @param {{recorded?: string[], walk?: {target?: string, source?: string}, staging?: string, asRoot?: boolean}} [options]
 */
export const planTreeMove = ({ from, to, git, keep }, facts, { recorded = [], walk = {}, staging = `${to}${IN_PROGRESS}`, asRoot = false } = {}) => {
  const sudo = asRoot ? "sudo " : "";
  const sourced = (action, sourceRoot) => ({ ...action, ...(sourceRoot ? { sourceWalkFrom: sourceRoot } : {}) });
  const walked = (action, sourceRoot) => ({ ...sourced(action, sourceRoot), ...(walk.target ? { walkFrom: walk.target } : {}) });
  // Re-review of LAY-S5a (3): a staged copy the user can't see is unknown, never a leftover (the real run is root's).
  const unreadByYou = (path) => `${path} can't be read by you: fix its owner (sudo chown -R "$(id -un)" ${path}) or remove it, then run again`;
  const unseen = facts.leftover !== "unreadable" ? [] : asRoot ? [`${staging} cannot be checked without root: the real run (sudo) stops if an interrupted copy is left there`] : [unreadByYou(staging)];
  if (!asRoot && unseen.length) return { ...emptyPlan(), stops: unseen };
  if (facts.leftover === true) return { ...emptyPlan(), stops: [`${staging} is left from an interrupted copy: remove it (${sudo}rm -rf ${staging}), then run again`] };
  const unread = [[from, facts.source], [to, facts.target]].filter(([, observed]) => observed.unreadable).map(([path]) => (asRoot ? `${path} cannot be checked without root: run with sudo` : unreadByYou(path)));
  if (unread.length) return { ...emptyPlan(), stops: unread };
  if (!facts.source.exists) return facts.target.exists ? emptyPlan() : { ...emptyPlan(), notes: [`${from} doesn't exist: nothing to move`] };
  if (facts.source.kind !== "dir") return { ...emptyPlan(), stops: [`${from} is not a folder (a link?): move it by hand`] };
  if (facts.target.exists && facts.target.kind !== "dir") return { ...emptyPlan(), stops: [`${to} is not a folder (a link?): move it away by hand, then run again`] };
  // LAY-D9: a finished move, recorded: the target may have changed since (pushes, the hourly pass, the interface).
  if (facts.target.exists && recorded.includes(to)) return { ...emptyPlan(), notes: [`${to}: already moved: the old copy left at ${from}`] };
  if (facts.target.exists && facts.matches === "unknown") return { ...emptyPlan(), stops: [asRoot ? `${to} can't be compared with ${from} without root: run with sudo` : `${to} can't be compared with ${from}: part of one can't be read by you: fix its owner (sudo chown -R "$(id -un)" …) or remove it, then run again`] };
  if (facts.target.exists) {
    return facts.matches
      ? { ...emptyPlan(), notes: [`${to} already matches ${from}: ${from} is left, remove it yourself once you no longer need it`] }
      : { ...emptyPlan(), stops: [`${to} exists with other content and is not recorded as moved: move its files aside (not ${from}${keep ? `: ${keep}` : ""}), then run again${asRoot ? " (factory's folder: with sudo)" : ""}`] };
  }
  if (facts.source.dev === facts.targetDev) return { ...emptyPlan(), actions: [walked({ type: "renamePath", from, to }, walk.source)] };
  if (!asRoot && facts.source.foreign) return { ...emptyPlan(), stops: [`${facts.source.foreign} is not yours: a copy made by you can't keep its owner (another filesystem: ${from} is copied, not renamed): fix its owner (sudo chown -R "$(id -un)" ${from}) or move ${from} by hand, then run again`] };
  // LAY-D10: the staged copy is renamed into place: on the target's filesystem.
  const stagingFolder = staging.slice(0, staging.lastIndexOf("/"));
  if (facts.stagingDev !== undefined && facts.stagingDev !== facts.targetDev) return { ...emptyPlan(), stops: [`${stagingFolder} is on another filesystem than ${to.slice(0, to.lastIndexOf("/"))}: the copy is staged there, then renamed into place; mount them together, then run again`] };
  return {
    ...emptyPlan(),
    actions: [
      // The staged copy is the user's own folder, or root's (LAY-D10): never walked; only the source and the final target are.
      sourced({ type: "copyTree", from, to: staging }, walk.source),
      sourced({ type: "checkCopy", from, to: staging, git }, walk.source),
      walked({ type: "renamePath", from: staging, to }, walk.target),
    ],
    notes: [...unseen, `${from} is left (another filesystem: copied, not moved): remove it yourself once you no longer need it`],
  };
};

/**
 * LAY-D9: whether a move is done: its target there and its source gone (renamed), matching it (copied), or recorded.
 * The rerun after an interruption between a move and its record records it then.
 */
/** @param {{to: string}} move @param {any} facts @param {string[]} [recorded] */
export const moveDone = ({ to }, facts, recorded = []) =>
  Boolean(facts.target?.exists && facts.target.kind === "dir" && (!facts.source?.exists || facts.matches === true || recorded.includes(to)));

/**
 * The spec's constraint: the copies to one filesystem need their files' size plus 10 % free there, counted together
 * (bytes: the blocks the files use; free: what non-root processes may use). Each entry: a move, its facts, its plan.
 * @param {Array<{move: {from: string, to: string}, facts: any, plan: {actions: object[]}}>} entries
 */
export const copySpaceStops = (entries) => {
  const copies = entries.filter((entry) => entry.plan.actions.some((action) => action.type === "copyTree"));
  const byDevice = Map.groupBy(copies, (entry) => entry.facts.targetDev);
  return [...byDevice.values()].flatMap((group) => {
    const needed = Math.ceil(group.reduce((sum, entry) => sum + entry.facts.source.bytes, 0) * 1.1);
    const free = Math.min(...group.map((entry) => entry.facts.targetFree));
    return free < needed ? [`${group.map((entry) => entry.move.to).join(" and ")}: ${free} bytes free on their filesystem, ${needed} needed to copy ${group.map((entry) => entry.move.from).join(" and ")} (their size plus 10 %): free some space, then run again`] : [];
  });
};

/** LAY-D10: root's staging folder for the copies into exchange/: <root>/.nbs-move/. */
export const stagingFolder = (config) => `${config.root}/.nbs-move`;

/** LAY-D10 (re-review of LAY-S5a, 2): root's lock for a real move, beside its staging folder. */
export const stagingLock = (config) => `${config.root}/.nbs-move.lock`;

/**
 * LAY-D10 (re-review 2): what a lock that wasn't taken (takeLock's result) stops with; nothing once taken.
 * @param {{ok: boolean, holder?: {pid: any, what: string, started: string}, stuck?: string}} taken
 */
export const stagingLockStops = (taken, path) => {
  if (taken.ok) return [];
  if (taken.stuck) return [`${taken.stuck} was left by a run that died while replacing a stale lock: remove it once no move-workspace runs, then run again`];
  return [`${path} is held by ${taken.holder?.what} (PID ${taken.holder?.pid}, since ${taken.holder?.started}): another move is running; wait for it to end, then run again`];
};

/** LAY-D10: one move's staged copy, <root>/.nbs-move/<project>-<what>. */
export const stagingPath = (config, project, what) => `${stagingFolder(config)}/${project}-${what}`;

/**
 * WS-R10, LAY-R8: the moves' plan, a stop in either stopping both (pure); each action walks to its target from the new
 * root and to its source from its own root (LAY-R3: the old root's folders are factory's too).
 * @param {string[]} [recorded] the targets the record lists as moved (LAY-D9)
 */
export const planMoves = (config, project, moves, from, recorded = []) => {
  const list = projectMoves(config, project, from);
  const plans = list.map((move) =>
    planTreeMove({ ...move, keep: KEEP[move.what] }, moves[move.what], { recorded, walk: { target: config.root, source: from }, staging: stagingPath(config, project, move.what), asRoot: true }),
  );
  const entries = list.map((move, index) => ({ move, facts: moves[move.what], plan: plans[index] }));
  const stops = [...plans.flatMap((plan) => plan.stops), ...(plans.some((plan) => plan.stops.length) ? [] : copySpaceStops(entries))];
  return stops.length ? { ...emptyPlan(), stops, notes: plans.flatMap((plan) => plan.notes) } : combinePlans(...plans);
};

/** Only a VM known to be shut off (or no VM at all: null) lets the move go on. */
const vmStops = (project, state) => {
  if (state === null || state === "shut off") return [];
  if (state === "unknown") return [`VM ${vmName(project)}'s state can't be read (virsh domstate ${vmName(project)}): check libvirt, then run again`];
  return [`VM ${vmName(project)} is ${state}: shut it down (nbs stop ${project}), then run again`];
};

/**
 * LAY-D10 (refined): root's staging folder: made (root's, 700) when missing; root's 700, or group factory 710 (a run's
 * own state after a copy), accepted; a link, not a folder, another's, or another group or mode stops.
 */
const planStaging = (path, observed) => {
  if (!observed?.exists && !observed?.unreadable) return planPath({ path, kind: "dir", owner: "root", group: "root", mode: 0o700 }, { exists: false });
  if (observed.unreadable) return { ...emptyPlan(), stops: [`${path} cannot be checked without root: run with sudo`] };
  if (observed.kind === "symlink") return { ...emptyPlan(), stops: [`${path} is a link (never followed): remove it by hand (sudo rm ${path}), then run again`] };
  if (observed.kind !== "dir") return { ...emptyPlan(), stops: [`${path} is not a folder: remove it by hand, then run again`] };
  if (observed.owner !== "root") return { ...emptyPlan(), stops: [`${path} belongs to ${observed.owner}, not to root: the copies are staged in root's own folder; remove it by hand, then run again`] };
  const mode = observed.mode & 0o7777;
  const ours = (observed.group === "root" && mode === 0o700) || (observed.group === FACTORY && mode === 0o710);
  if (!ours) return { ...emptyPlan(), stops: [`${path} must be root's, 700 (or group factory, 710): fix it by hand (sudo chown root:root ${path} && sudo chmod 700 ${path}), then run again`] };
  return emptyPlan();
};

/**
 * LAY-R3, R8: exchange/ (made by root as install-host makes it, the user's root its parent) and exchange/<project>/
 * (made by factory), when missing; factory's folders when there, never taken over.
 */
const planExchange = (config, paths, facts) => {
  const exchange = splitFolders(config.root).exchange;
  const stops = [...factoryFolderStops(exchange, facts.paths[exchange], null), ...factoryFolderStops(paths.exchange, facts.paths[paths.exchange], null)];
  if (stops.length) return { ...emptyPlan(), stops };
  return combinePlans(
    planPath({ path: exchange, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o2750 }, facts.paths[exchange]?.exists ? facts.paths[exchange] : { exists: false }),
    planFactoryDir(paths.exchange, facts.paths[paths.exchange] ?? { exists: false }, 0o2750),
  );
};

/**
 * LAY-D10 (refined, review of LAY-S5a): factory runs git fsck on the staged mailbox, so it must go through the staging
 * folder, but never while root's cp -a writes there (the subfolders already given to factory would be factory's to
 * change mid-copy): each staged copy runs with the folder closed (root's, 700); only once cp has exited is it opened
 * (group factory, 710: factory reaches a copy by name, never lists the folder or changes its entries), through the walk
 * from the root, for the check; then the rename. Once root has finished writing, factory touching its own data is no
 * new risk.
 */
const gateStaging = (config, actions) => {
  const folder = stagingFolder(config);
  const gate = (group, mode, from) => ({ type: "fixOwnerMode", path: folder, kind: "dir", owner: "root", group, mode, from, walkFrom: config.root });
  // Re-review of LAY-S5a (1): root's own check walks the staged copy while the folder is still closed; it is opened only
  // for factory's git fsck (the mailbox), then the rename.
  const staged = (action) => action.to?.startsWith(`${folder}/`);
  return actions.flatMap((action) => {
    if (action.type === "copyTree" && staged(action)) return [gate("root", 0o700, "closed for the copy"), action];
    if (action.type === "checkCopy" && staged(action) && action.git) return [{ ...action, git: false }, gate(FACTORY, 0o710, "opened for factory's git fsck, root's check done"), { type: "fsckCopy", path: action.to }];
    return [action];
  });
};

/**
 * WS-R10, LAY-R8: one project's move into the split layout, after the stops that must hold before any change: the
 * setting, --from (LAY-D7), the record (LAY-D9), the VM shut off, the hourly pass not running, the workspace's chain
 * (WS-R6), exchange/ and exchange/<project>/ (LAY-R3); the workspace made first (the user's, 755), then exchange/'s
 * folders and the drops (as add-project makes them), then the moves.
 * @param {object} config parsed config
 * @param {string} project
 * @param {object} facts from (--from), record (the record's text, null when missing), passwd, paths, instanceRecord (as
 *   add-project), vmState (virsh domstate, null without VM, or "unknown"), hourlyActive (true, false, or null when
 *   unread), moves ({mailbox, logs}: each move's facts)
 */
export const planMoveProject = (config, project, facts) => {
  if (!usesWorkspaces(config)) return { ...emptyPlan(), stops: [NOT_SPLIT] };
  const early = fromStops(config, facts.from);
  if (early.length) return { ...emptyPlan(), stops: early };
  const record = parseRecord(facts.record);
  const paths = workspacePaths(config, project);
  // LAY-R4: projects/ is install-host's, which runs after the moves: missing, it is made here as install-host makes it
  // (the root's owner's, 755), and the chain is checked as if it were.
  const { projects } = splitFolders(config.root);
  const rootOwner = facts.paths[config.root];
  const makeProjects = !facts.paths[projects]?.exists && !facts.paths[projects]?.unreadable && rootOwner?.exists;
  const projectsFolder = { path: projects, kind: "dir", owner: rootOwner?.owner, group: rootOwner?.group, mode: 0o755 };
  const trusted = makeProjects ? { ...facts, paths: { ...facts.paths, [projects]: { exists: true, ...projectsFolder } } } : facts;
  const stops = [
    ...recordStops(record, facts.from, movedFromRecord(config)),
    ...vmStops(project, facts.vmState),
    ...(facts.hourlyActive === true ? ["the hourly pass is running: wait for it to end (systemctl status nbs-hourly.service), then run again"] : []),
    ...(facts.hourlyActive === null ? ["the hourly pass's state can't be read (systemctl show nbs-hourly.service): check it, then run again"] : []),
    ...trustStops(config, paths, trusted),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  const workspace = combinePlans(makeProjects ? planPath(projectsFolder, { exists: false }) : emptyPlan(), planWorkspace(config, paths, facts));
  if (workspace.stops.length) return workspace;
  const exchange = planExchange(config, paths, facts);
  if (exchange.stops.length) return exchange;
  const recorded = record && record !== "unreadable" ? record.moved : [];
  const moves = planMoves(config, project, facts.moves, facts.from, recorded);
  if (moves.stops.length) return moves;
  // LAY-D10: root's staging folder, when a copy is planned: root's own (700, or 710 group factory), never another's or a link.
  const copying = moves.actions.some((action) => action.type === "copyTree");
  const staging = copying ? planStaging(stagingFolder(config), facts.paths[stagingFolder(config)]) : emptyPlan();
  if (staging.stops.length) return staging;
  const drops = planDrops(config, paths, { owner: facts.paths[config.root], paths: facts.paths });
  const plan = combinePlans(workspace, exchange, drops);
  return combinePlans({ ...plan, actions: plan.actions.map((action) => walkedBelow(action, paths.exchange, config.root)) }, staging, { ...moves, actions: gateStaging(config, moves.actions) });
};

/**
 * WS-R10: what differs between a source tree and its copy, each a lstat walk of {rel, kind, size, uid, gid, mode}
 * (never following links); empty when the copy passes.
 */
export const treeDifferences = (source, copy) => {
  const byPath = (entries) => new Map(entries.map((entry) => [entry.rel, entry]));
  const left = byPath(source);
  const right = byPath(copy);
  const octal = (mode) => (mode & 0o7777).toString(8); // setgid and sticky bits count (the mailbox is 2750)
  const compare = (rel, a, b) => {
    if (!b) return [`${rel}: missing in the copy`];
    if (a.kind !== b.kind) return [`${rel}: ${a.kind} → ${b.kind}`];
    return [
      ...(a.kind === "file" && a.size !== b.size ? [`${rel}: size ${a.size} → ${b.size}`] : []),
      ...(a.uid !== b.uid || a.gid !== b.gid ? [`${rel}: owner ${a.uid}:${a.gid} → ${b.uid}:${b.gid}`] : []),
      ...((a.mode & 0o7777) !== (b.mode & 0o7777) ? [`${rel}: mode ${octal(a.mode)} → ${octal(b.mode)}`] : []),
    ];
  };
  return [...[...left].flatMap(([rel, entry]) => compare(rel, entry, right.get(rel))), ...[...right.keys()].filter((rel) => !left.has(rel)).map((rel) => `${rel}: only in the copy`)];
};
