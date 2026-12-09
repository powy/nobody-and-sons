// Pure core of one project's move into its workspace (spec docs/specs/WS-workspaces.md, WS-R10, WS-S5a): from what the
// shell observed, the plan that moves the old layout's bare repo and archive into the project's workspace. Run as root
// by ops/move-workspace.mjs, one project at a time (migrate-workspaces runs it through sudo, WS-S5b).
import { planWorkspace, trustStops } from "./add-project-plan.mjs";
import { projectPaths, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { combinePlans, emptyPlan } from "./plan.mjs";
import { vmName } from "./vm-content.mjs";

/** The suffix of a copy in progress across filesystems; a leftover one is an interrupted copy (WS-R10). */
export const IN_PROGRESS = ".nbs-new";

/**
 * WS-R10: the moves of one project, from the old layout to its workspace: the bare repo to the mailbox, the archive
 * to its logs folder (git: the folder is a repository, checked with git fsck when copied).
 */
export const projectMoves = (config, project) => {
  const old = projectPaths(config.root, project);
  const neu = workspacePaths(config, project);
  return [
    { what: "mailbox", from: old.bareRepo, to: neu.mailbox, git: true },
    { what: "logs", from: old.archive, to: neu.logs, git: false },
  ];
};

/**
 * WS-R10: one move's plan from its facts: source {exists, kind, dev, bytes}, target {exists, kind}, targetDev (the
 * target's folder's device), targetFree (bytes free there), leftover (a <target>.nbs-new is there), matches (the target and the source pass the copy's check;
 * null when not compared).
 */
const planMove = ({ from, to, git }, facts) => {
  const copy = `${to}${IN_PROGRESS}`;
  if (facts.leftover) return { ...emptyPlan(), stops: [`${copy} is left from an interrupted copy: remove it (sudo rm -rf ${copy}), then run again`] };
  const unread = [[from, facts.source], [to, facts.target]].filter(([, observed]) => observed.unreadable).map(([path]) => `${path} cannot be checked without root: run with sudo`);
  if (unread.length) return { ...emptyPlan(), stops: unread };
  if (!facts.source.exists) return facts.target.exists ? emptyPlan() : { ...emptyPlan(), notes: [`${from} doesn't exist: nothing to move`] };
  if (facts.source.kind !== "dir") return { ...emptyPlan(), stops: [`${from} is not a folder (a link?): move it by hand`] };
  if (facts.target.exists && facts.target.kind !== "dir") return { ...emptyPlan(), stops: [`${to} is not a folder (a link?): move it away by hand, then run again`] };
  if (facts.target.exists && facts.matches === "unknown") return { ...emptyPlan(), stops: [`${to} can't be compared with ${from} without root: run with sudo`] };
  if (facts.target.exists) {
    return facts.matches
      ? { ...emptyPlan(), notes: [`${to} already matches ${from}: ${from} is left, remove it yourself once you no longer need it`] }
      : { ...emptyPlan(), stops: [`${to} exists with other content than ${from}: move one of them away by hand, then run again`] };
  }
  if (facts.source.dev === facts.targetDev) return { ...emptyPlan(), actions: [{ type: "renamePath", from, to }] };
  return {
    ...emptyPlan(),
    actions: [
      { type: "copyTree", from, to: copy },
      { type: "checkCopy", from, to: copy, git },
      { type: "renamePath", from: copy, to },
    ],
    notes: [`${from} is left (another filesystem: copied, not moved): remove it yourself once you no longer need it`],
  };
};

/**
 * The spec's constraint: the copies to one filesystem need their files' size plus 10 % free there, counted together
 * (bytes: the blocks the files use; free: what non-root processes may use).
 */
const spaceStops = (config, project, moves, plans) => {
  const copies = projectMoves(config, project).filter((move, index) => plans[index].actions.some((action) => action.type === "copyTree"));
  const byDevice = Map.groupBy(copies, (move) => moves[move.what].targetDev);
  return [...byDevice.values()].flatMap((group) => {
    const needed = Math.ceil(group.reduce((sum, move) => sum + moves[move.what].source.bytes, 0) * 1.1);
    const free = Math.min(...group.map((move) => moves[move.what].targetFree));
    return free < needed ? [`${group.map((move) => move.to).join(" and ")}: ${free} bytes free on their filesystem, ${needed} needed to copy ${group.map((move) => move.from).join(" and ")} (their size plus 10 %): free some space, then run again`] : [];
  });
};

/** WS-R10: the moves' plan, a stop in either stopping both (pure). */
export const planMoves = (config, project, moves) => {
  const plans = projectMoves(config, project).map((move) => planMove(move, moves[move.what]));
  const stops = [...plans.flatMap((plan) => plan.stops), ...(plans.some((plan) => plan.stops.length) ? [] : spaceStops(config, project, moves, plans))];
  return stops.length ? { ...emptyPlan(), stops, notes: plans.flatMap((plan) => plan.notes) } : combinePlans(...plans);
};

/** Only a VM known to be shut off (or no VM at all: null) lets the move go on. */
const vmStops = (project, state) => {
  if (state === null || state === "shut off") return [];
  if (state === "unknown") return [`VM ${vmName(project)}'s state can't be read (virsh domstate ${vmName(project)}): check libvirt, then run again`];
  return [`VM ${vmName(project)} is ${state}: shut it down (nbs stop ${project}), then run again`];
};

/**
 * WS-R10: one project's move into its workspace, after the stops that must hold before any change: the setting, the
 * VM shut off, the hourly pass not running, the workspace's chain (WS-R6); the workspace made first (the user's, 755).
 * @param {object} config parsed config
 * @param {string} project
 * @param {object} facts passwd, paths, instanceRecord (as add-project), vmState (virsh domstate, null without VM),
 *   or "unknown"), hourlyActive (true, false, or null when unread), moves ({mailbox, logs}: each move's facts)
 */
export const planMoveProject = (config, project, facts) => {
  if (!usesWorkspaces(config)) return { ...emptyPlan(), stops: ["layout is not split in the host file: the move to it comes with LAY-S5 (migrate-layout), not built yet; nothing to do on the old layout"] };
  const paths = workspacePaths(config, project);
  const stops = [
    ...vmStops(project, facts.vmState),
    ...(facts.hourlyActive === true ? ["the hourly pass is running: wait for it to end (systemctl status nbs-hourly.service), then run again"] : []),
    ...(facts.hourlyActive === null ? ["the hourly pass's state can't be read (systemctl show nbs-hourly.service): check it, then run again"] : []),
    ...trustStops(config, paths, facts),
  ];
  if (stops.length) return { ...emptyPlan(), stops };
  const workspace = planWorkspace(config, paths, facts);
  if (workspace.stops.length) return workspace;
  const moves = planMoves(config, project, facts.moves);
  return moves.stops.length ? moves : combinePlans(workspace, moves);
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
