// Pure core of ops/add-project.mjs: from the config and the observed state, the plan that adds one
// project to this host (HOST-R7, R8, R11; ADR-0015, PRM-D18: no remote, no token). The shell observes and applies.
import { hookFileContent } from "../hooks/hook-file.mjs";
import { FACTORY, NODE_BIN, TOKENS_DIR, checkoutPath, factoryPaths, instanceFolder, projectPaths, splitFolders, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { combinePlans, emptyPlan, planFactoryDir, planPath } from "./plan.mjs";
import { checkInstanceRecord, checkTraversable, checkTrustedFolder, parentsOf } from "./workspace-check.mjs";

/**
 * Git settings of a project's bare repo, as `git config --list` prints them (lowercase names). No remote and no
 * credential (ADR-0015): factory never reaches GitHub; main comes in through the user (nbs pr --sync).
 * @param {{name: string, owner: string, repo: string}} _project from the parsed config (the settings are the same for all)
 * @returns {Array<[string, string]>}
 */
export const desiredGitConfig = (_project) => [
  ["core.sharedrepository", "0640"],
  ["receive.denydeletes", "true"],
  ["receive.denynonfastforwards", "true"],
];

/** PRM-D18: the keys an existing mailbox loses: every remote and credential key (ADR-0003's origin, backup, helper). */
export const obsoleteGitKeys = (current) => [...current.keys()].filter((key) => /^(remote|credential)\./.test(key));

/** True when the bare repo has a main branch, loose or packed. */
export const hasMainRef = (looseMainExists, packedRefs) => looseMainExists || /^[0-9a-f]+ refs\/heads\/main$/m.test(packedRefs ?? "");

/**
 * The project of that name in the config (HOST-R7).
 * @returns {{ok: true, project: {name, owner, repo}} | {ok: false, plan: object}} a plan with one stop when undeclared
 */
export const findProject = (config, projectName) => {
  const project = config.projects.find((candidate) => candidate.name === projectName);
  if (project) return { ok: true, project };
  const declared = config.projects.map((candidate) => candidate.name).join(", ") || "none";
  return { ok: false, plan: { ...emptyPlan(), stops: [`project "${projectName}" is not declared in config/hosts/${config.hostName}.json (declared: ${declared})`] } };
};

/** What `git init --bare --shared=0640` creates, run as factory (HOST-R8). */
const repoDesired = (path) => ({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o2750 });
/** The hooks folder belongs to root, so `factory` cannot replace its own guard (HOST-R9). */
const hooksDesired = (repo) => ({ path: `${repo}/hooks`, kind: "dir", owner: "root", group: "root", mode: 0o755 });
const hookDesired = (repo, hookSource) => ({
  path: `${repo}/hooks/pre-receive`,
  kind: "file",
  owner: "root",
  group: "root",
  mode: 0o755,
  content: hookFileContent(hookSource, NODE_BIN),
});

const planGitConfig = (repo, current, project) =>
  desiredGitConfig(project)
    .filter(([key, value]) => {
      const values = current.get(key) ?? [];
      return !(values.length === 1 && values[0] === value);
    })
    .map(([key, value]) => ({ type: "setGitConfig", repo, key, value }))
    .concat(obsoleteGitKeys(current).map((key) => ({ type: "unsetGitConfig", repo, key })));

// HOST-R6: the hook is the one file the scripts overwrite: it is managed code.
const planHook = (hook, facts) => {
  if (facts.hookContent === undefined) return { ...emptyPlan(), notes: [`${hook.path}: cannot be checked without root`] };
  if (facts.hookContent === null) return { ...emptyPlan(), actions: [{ type: "createFile", ...hook }] };
  if (facts.hookContent !== hook.content) return { ...emptyPlan(), actions: [{ type: "replaceFile", ...hook }] };
  return planPath(hook, facts.paths[hook.path] ?? { exists: false });
};

// The mailbox is made by factory (git init), in its own folder in both layouts.
const planNewBareRepo = (repo, hooks, hook, project) => ({
  ...emptyPlan(),
  actions: [
    { type: "initBareRepo", path: repo, owner: FACTORY },
    ...planGitConfig(repo, new Map(), project),
    { type: "fixOwnerMode", path: hooks.path, kind: hooks.kind, owner: hooks.owner, group: hooks.group, mode: hooks.mode, from: `${FACTORY}:${FACTORY} (as created by git init)` },
    { type: "createFile", ...hook },
  ],
});

const planBareRepo = (project, bareRepo, facts) => {
  const hooks = hooksDesired(bareRepo);
  const hook = hookDesired(bareRepo, facts.hookSource);
  const observed = facts.paths[bareRepo] ?? { exists: false };
  if (!observed.exists && !observed.unreadable) return planNewBareRepo(bareRepo, hooks, hook, project);
  if (observed.unreadable) return { ...emptyPlan(), notes: [`${bareRepo}: cannot be checked without root`] };
  if (observed.kind !== "dir" || !facts.paths[`${bareRepo}/config`]?.exists) return { ...emptyPlan(), stops: [`${bareRepo} exists but is not a bare Git repo (a folder left by an interrupted git init? remove it, then run again)`] };
  const gitConfig = facts.gitConfig
    ? { ...emptyPlan(), actions: planGitConfig(bareRepo, facts.gitConfig, project) }
    : { ...emptyPlan(), notes: [`${bareRepo}/config: cannot be checked without root`] };
  return combinePlans(
    planPath(repoDesired(bareRepo), observed),
    gitConfig,
    planPath(hooks, facts.paths[hooks.path] ?? { exists: false }),
    planHook(hook, facts),
  );
};

const planArchive = ({ archive, state }, facts) =>
  combinePlans(
    ...[archive, state].map((path) => planPath({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 }, facts.paths[path] ?? { exists: false })),
  );

/**
 * PRM-D18: what the user does by hand now that factory holds no GitHub credential (ADR-0015): main through nbs pr
 * --sync, the old token folder removed once revoked, a remote to the mailbox in their clone removed.
 */
const credentialNotes = (config, project, bareRepo, facts) => [
  ...(facts.mainFetched
    ? []
    : usesWorkspaces(config)
      ? [`main is not in the mailbox yet: it comes in through you (ADR-0015): clone ${project.owner}/${project.repo} at ${checkoutPath(config, project.name)}, then run nbs pr ${project.name} --sync`]
      : [`main is not in ${bareRepo}, and only nbs pr brings it in, which needs the split layout: move this host to the split layout first (LAY-S5) (ADR-0015)`]),
  ...(facts.paths[TOKENS_DIR]?.exists || facts.paths[TOKENS_DIR]?.unreadable
    ? [`${TOKENS_DIR} is no longer used (ADR-0015): revoke its tokens on GitHub first (Settings → Developer settings → Fine-grained tokens), then: sudo rm -r ${TOKENS_DIR}`]
    : []),
  `If your own clone has a remote to the factory's repo (named factory, from an earlier add-project), remove it: git remote remove factory; and remove its trust from your global config: git config --global --fixed-value --unset-all safe.directory ${bareRepo} (it exits 5 when the entry was never added: nothing to do) (ADR-0015: your git should never read the factory's repo; nbs pr brings the branches)`,
];

// WS-R3, WS-D10: the workspace and worktrees/ are the user's, named by the workspaces' root they made.
export const planWorkspace = (config, paths, facts) => {
  const owner = facts.paths[config.root];
  if (!owner?.exists) return { ...emptyPlan(), stops: [`${config.root} cannot be checked: create it first, as your user`] };
  if (owner.owner === "root")
    return { ...emptyPlan(), stops: [`${config.root} is owned by root: it must be yours (the workspaces are created as its owner): chown it to your user`] };
  if (!facts.passwd.some((entry) => entry.name === owner.owner))
    return { ...emptyPlan(), stops: [`${config.root} is owned by ${owner.owner}, which is no account on this host: chown it to your user`] };
  const foreign = [paths.workspace, paths.worktrees].filter((path) => facts.paths[path]?.exists && facts.paths[path].kind === "dir" && facts.paths[path].owner !== owner.owner);
  if (foreign.length)
    return { ...emptyPlan(), stops: foreign.map((path) => `${path} belongs to ${facts.paths[path].owner}, not to ${owner.owner} who owns ${config.root}: fix it by hand`) };
  const desired = (path) => ({ path, kind: "dir", owner: owner.owner, group: owner.group, mode: 0o755 });
  return combinePlans(planPath(desired(paths.workspace), facts.paths[paths.workspace] ?? { exists: false }), planPath(desired(paths.worktrees), facts.paths[paths.worktrees] ?? { exists: false }));
};

// WS-R3, R6: with the split layout, the workspace, its folders and every parent root checks (WS-S2b); also move-workspace's (WS-S5a).
export const workspaceFolders = (config, projectName) => {
  if (!usesWorkspaces(config)) return [];
  const paths = workspacePaths(config, projectName);
  return [...parentsOf(paths.workspace), ...parentsOf(instanceFolder(config)), splitFolders(config.root).exchange, paths.exchange, paths.worktrees, paths.logs, paths.userDrop, paths.factoryDrop];
};

/**
 * ADR-0015, PRM-D11: the two drops, one writer each: factory's (factory, 750: branches.bundle) and the user's (the
 * factory root's owner, group factory, 750: main.bundle, read by factory). Nothing in the old layout (pure).
 * @param {{owner?: {owner: string}, paths: object}} facts owner: the factory root as observed
 */
export const planDrops = (config, paths, facts) => {
  if (!usesWorkspaces(config) || !facts.owner?.owner) return emptyPlan();
  return combinePlans(
    // Review of LAY-S2: factory's drop, made by factory in its exchange/<project>/ (2750, its setgid); root makes only the user's.
    planFactoryDir(paths.factoryDrop, facts.paths[paths.factoryDrop] ?? { exists: false }, 0o2750),
    planPath({ path: paths.userDrop, kind: "dir", owner: facts.owner.owner, group: FACTORY, mode: 0o2750 }, facts.paths[paths.userDrop] ?? { exists: false }),
  );
};

/**
 * LAY-R3, R4 (LAY-S2): exchange/ (made by install-host) and exchange/<project>/, when there: factory's folders, never
 * a link; root acts in them only then.
 */
export const factoryFolderStops = (path, observed, missing) => {
  if (!observed?.exists && !observed?.unreadable) return missing === null ? [] : [missing];
  if (observed.unreadable) return [`${path} cannot be checked (run with sudo)`];
  if (observed.kind === "symlink") return [`${path} is a link (never followed): fix it by hand`];
  if (observed.kind !== "dir") return [`${path} is not a folder: fix it by hand`];
  if (observed.owner !== FACTORY) return [`${path} belongs to ${observed.owner}, not to ${FACTORY}: fix it by hand`];
  // Review R3: only factory's group reads it, nobody else writes it.
  if (observed.group !== FACTORY) return [`${path} has group ${observed.group}, not ${FACTORY}: fix it by hand`];
  return observed.mode & 0o002 ? [`${path} is writable by others: fix it by hand (chmod 2750)`] : [];
};

const exchangeStops = (config, paths, facts) => {
  const exchange = splitFolders(config.root).exchange;
  return [
    ...factoryFolderStops(exchange, facts.paths[exchange], `${exchange} doesn't exist: run install-host first (it makes the split layout's folders)`),
    ...factoryFolderStops(paths.exchange, facts.paths[paths.exchange], null),
  ];
};

// WS-R6: before any change as root, the workspace's chain and the instance folder's are checked (also move-workspace's).
export const trustStops = (config, paths, facts) => [
  ...checkTrustedFolder(paths.workspace, facts.paths),
  ...checkTraversable(config.root, facts.paths), // the workspace itself is set to 755 below
  ...checkTrustedFolder(instanceFolder(config), facts.paths),
  ...checkInstanceRecord(config, facts.instanceRecord),
];

/**
 * The plan that adds a declared project to this host (pure).
 * @param {{root: string, hostName: string}} config parsed config
 * @param {{name, owner, repo}} project from findProject
 * @param {object} facts observed by the shell: passwd, paths (path → observed), gitConfig (Map, or null when
 *   unreadable), hookContent (string, null when missing, undefined when unreadable), hookSource, mainFetched
 */
export const planAddProject = (config, project, facts) => {
  // WS-D10, WS-R5: with the split layout, install-host makes the factory's state folder, no longer paths.root.
  const mark = usesWorkspaces(config) ? factoryPaths(config).state : config.root;
  const hasAccount = facts.passwd.some((entry) => entry.name === FACTORY);
  if (hasAccount && facts.paths[mark]?.unreadable) {
    return { ...emptyPlan(), stops: [`cannot check ${mark} (factory's, 750): run with sudo, or log in again if install-host has just added you to group factory`] };
  }
  const installed = hasAccount && facts.paths[mark]?.exists;
  if (!installed) return { ...emptyPlan(), stops: [`the factory is not installed on this host: run ops/install-host.mjs first`] };
  if (!usesWorkspaces(config)) {
    const paths = projectPaths(config.root, project.name);
    return combinePlans(planBareRepo(project, paths.bareRepo, facts), planArchive(paths, facts), { ...emptyPlan(), notes: credentialNotes(config, project, paths.bareRepo, facts) });
  }
  const paths = workspacePaths(config, project.name);
  // LAY-S2: add-project's own, exchange/ and exchange/<project>/ (move-workspace's turn comes with LAY-S5).
  const stops = [...exchangeStops(config, paths, facts), ...trustStops(config, paths, facts)];
  if (stops.length) return { ...emptyPlan(), stops };
  const workspace = planWorkspace(config, paths, facts);
  if (workspace.stops.length) return workspace;
  const plan = combinePlans(
    workspace,
    // LAY-R2, R4: exchange/<project>/, factory's (2750, made by factory: review of LAY-S2); the drops and the mailbox in it.
    planFactoryDir(paths.exchange, facts.paths[paths.exchange] ?? { exists: false }, 0o2750),
    planDrops(config, paths, { owner: facts.paths[config.root], paths: facts.paths }),
    // LAY-S2: in factory's exchange/<project>/, factory makes the mailbox itself (git init): root makes no folder there.
    planBareRepo(project, paths.mailbox, facts),
    // Review of LAY-S2: the logs, factory's folders in its exchange/<project>/, made by factory.
    ...[paths.logs, paths.state].map((path) => planFactoryDir(path, facts.paths[path] ?? { exists: false }, 0o2750)),
    { ...emptyPlan(), notes: credentialNotes(config, project, paths.mailbox, facts) },
  );
  return { ...plan, actions: plan.actions.map((action) => walkedBelow(action, paths.exchange, config.root)) };
};

// LAY-R3 (review of LAY-S2): root's actions below factory's exchange/<project>/ (to-vm/, the hooks folder, the hook,
// a mode fix of the mailbox) walk from the factory root, the user's and checked: factory could swap a folder on the way.
const ROOT_PATH_ACTIONS = new Set(["createDir", "createFile", "replaceFile", "fixOwnerMode"]);
export const walkedBelow = (action, exchange, root) => (ROOT_PATH_ACTIONS.has(action.type) && action.path.startsWith(`${exchange}/`) ? { ...action, walkFrom: root } : action);
