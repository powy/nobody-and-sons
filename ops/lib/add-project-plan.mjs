// Pure core of ops/add-project.mjs: from the config and the observed state, the plan that adds one
// project to this host (HOST-R7, R8, R10–R12). The shell (add-project.mjs) observes and applies.
import { hookFileContent } from "../hooks/hook-file.mjs";
import { FACTORY, NODE_BIN, TOKENS_DIR, factoryPaths, instanceFolder, projectPaths, usesWorkspaces, workspacePaths } from "./layout.mjs";
import { combinePlans, emptyPlan, planPath } from "./plan.mjs";
import { checkInstanceRecord, checkTraversable, checkTrustedFolder, parentsOf } from "./workspace-check.mjs";

/** Push URL of `origin`: an unknown scheme, so any push to it fails before reaching GitHub (HOST-R10). */
export const DISABLED_PUSH_URL = "nbs-push-disabled://origin-is-fetch-only";

// HOST-D4: the remote's user name (`project` or `backup`) picks the token file. Both names are fixed
// here, so the path built from them is safe. An unreadable token fails the helper instead of sending
// an empty password.
const credentialHelper = (tokensDir, project) =>
  `!f() { test "$1" = get || exit 0; user=$(sed -n 's/^username=//p'); case "$user" in project|backup) token=$(cat ${tokensDir}/${project}-$user) || exit 1; printf 'password=%s\\n' "$token";; esac; }; f`;

/**
 * Git settings of a project's bare repo, as `git config --list` prints them (lowercase names).
 * @param {{name: string, owner: string, repo: string}} project from the parsed config
 * @param {string} tokensDir where the token files are (TOKENS_DIR; a scratch folder in tests)
 * @returns {Array<[string, string]>}
 */
export const desiredGitConfig = (project, tokensDir = TOKENS_DIR) => [
  ["core.sharedrepository", "0640"],
  ["receive.denydeletes", "true"],
  ["receive.denynonfastforwards", "true"],
  ["remote.origin.url", `https://project@github.com/${project.owner}/${project.repo}.git`],
  ["remote.origin.pushurl", DISABLED_PUSH_URL],
  // No leading +: if GitHub's main were ever rewritten, the fetch fails loudly instead of following it.
  ["remote.origin.fetch", "refs/heads/main:refs/heads/main"],
  ["remote.backup.url", `https://backup@github.com/${project.owner}/${project.name}-nbs-backup.git`],
  ["credential.https://github.com.helper", credentialHelper(tokensDir, project.name)],
];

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
    .map(([key, value]) => ({ type: "setGitConfig", repo, key, value }));

// HOST-R6: the hook is the one file the scripts overwrite: it is managed code.
const planHook = (hook, facts) => {
  if (facts.hookContent === undefined) return { ...emptyPlan(), notes: [`${hook.path}: cannot be checked without root`] };
  if (facts.hookContent === null) return { ...emptyPlan(), actions: [{ type: "createFile", ...hook }] };
  if (facts.hookContent !== hook.content) return { ...emptyPlan(), actions: [{ type: "replaceFile", ...hook }] };
  return planPath(hook, facts.paths[hook.path] ?? { exists: false });
};

// WS-S2b: in a workspace (the user's), factory can't create the mailbox: root makes the empty folder first.
const planNewBareRepo = (repo, hooks, hook, project, rootMakesFolder) => ({
  ...emptyPlan(),
  actions: [
    ...(rootMakesFolder ? [{ type: "createDir", ...repoDesired(repo) }] : []),
    { type: "initBareRepo", path: repo, owner: FACTORY },
    ...planGitConfig(repo, new Map(), project),
    { type: "fixOwnerMode", path: hooks.path, kind: hooks.kind, owner: hooks.owner, group: hooks.group, mode: hooks.mode, from: `${FACTORY}:${FACTORY} (as created by git init)` },
    { type: "createFile", ...hook },
  ],
});

const planBareRepo = (project, bareRepo, facts, rootMakesFolder = false) => {
  const hooks = hooksDesired(bareRepo);
  const hook = hookDesired(bareRepo, facts.hookSource);
  const observed = facts.paths[bareRepo] ?? { exists: false };
  if (!observed.exists && !observed.unreadable) return planNewBareRepo(bareRepo, hooks, hook, project, rootMakesFolder);
  if (observed.unreadable) return { ...emptyPlan(), notes: [`${bareRepo}: cannot be checked without root`] };
  if (observed.kind !== "dir" || !facts.paths[`${bareRepo}/config`]?.exists) return { ...emptyPlan(), stops: [`${bareRepo} exists but is not a bare Git repo${rootMakesFolder ? " (an empty folder left by an interrupted run: remove it, then run again)" : ""}`] };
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

// HOST-F8: a token file only counts once it is factory's, mode 600 (ADR-0003); the script never touches its content.
const tokenState = (observed) => {
  if (observed?.unreadable) return { usable: false, text: "unknown (check with sudo)" };
  if (!observed?.exists) return { usable: false, text: "missing" };
  if (observed.owner !== FACTORY || observed.mode !== 0o600) return { usable: false, text: `present but ${observed.owner}:${observed.group} ${observed.mode.toString(8)}, expected ${FACTORY}:${FACTORY} 600` };
  return { usable: true, text: "present" };
};

const manualTokenSteps = (project, paths) => [
  `Create the backup repo on GitHub, private and empty: ${project.owner}/${project.name}-nbs-backup`,
  `Create two fine-grained tokens (GitHub → Settings → Developer settings → Fine-grained tokens), resource owner ${project.owner}:` +
    ` one with access to ${project.owner}/${project.repo} only, permission Contents: Read-only;` +
    ` one with access to ${project.owner}/${project.name}-nbs-backup only, permission Contents: Read and write`,
  `Save each token alone in its file, owned by ${FACTORY}, mode 600 (paste, Enter, then Ctrl-D):` +
    ` sudo install -o ${FACTORY} -g ${FACTORY} -m 600 /dev/null ${paths.projectToken} && sudo sh -c 'cat > ${paths.projectToken}';` +
    ` same for ${paths.backupToken}`,
];

const planTokensAndFetch = (project, root, bareRepo, facts) => {
  const paths = projectPaths(root, project.name); // the token files: the same in both layouts
  const projectToken = tokenState(facts.paths[paths.projectToken]);
  const backupToken = tokenState(facts.paths[paths.backupToken]);
  const status = `Tokens: ${paths.projectToken} ${projectToken.text}, ${paths.backupToken} ${backupToken.text}`;
  const steps = projectToken.usable && backupToken.usable ? [] : manualTokenSteps(project, paths);
  const fetch = projectToken.usable && !facts.mainFetched ? [{ type: "fetchMain", repo: bareRepo }] : [];
  const fetchNote = projectToken.usable ? [] : ["main is fetched from GitHub once the project token is in place: run add-project again then"];
  return { ...emptyPlan(), actions: fetch, notes: [status, ...steps, ...fetchNote] };
};

const clientNote = (project, bareRepo) => ({
    ...emptyPlan(),
    notes: [
      `In your own clone of ${project.owner}/${project.repo}: git remote add factory ${bareRepo} (then git fetch factory to see the agents' branches).` +
        ` If Git reports "dubious ownership", add git config --global --add safe.directory ${bareRepo} to your own setup`,
    ],
});

// WS-R3, WS-D10: the workspace and worktrees/ are the user's, named by the workspaces' root they made.
export const planWorkspace = (config, paths, facts) => {
  const owner = facts.paths[config.workspacesRoot];
  if (!owner?.exists) return { ...emptyPlan(), stops: [`${config.workspacesRoot} cannot be checked: create it first, as your user`] };
  if (owner.owner === "root")
    return { ...emptyPlan(), stops: [`${config.workspacesRoot} is owned by root: it must be yours (the workspaces are created as its owner): chown it to your user`] };
  if (!facts.passwd.some((entry) => entry.name === owner.owner))
    return { ...emptyPlan(), stops: [`${config.workspacesRoot} is owned by ${owner.owner}, which is no account on this host: chown it to your user`] };
  const foreign = [paths.workspace, paths.worktrees].filter((path) => facts.paths[path]?.exists && facts.paths[path].kind === "dir" && facts.paths[path].owner !== owner.owner);
  if (foreign.length)
    return { ...emptyPlan(), stops: foreign.map((path) => `${path} belongs to ${facts.paths[path].owner}, not to ${owner.owner} who owns ${config.workspacesRoot}: fix it by hand`) };
  const desired = (path) => ({ path, kind: "dir", owner: owner.owner, group: owner.group, mode: 0o755 });
  return combinePlans(planPath(desired(paths.workspace), facts.paths[paths.workspace] ?? { exists: false }), planPath(desired(paths.worktrees), facts.paths[paths.worktrees] ?? { exists: false }));
};

// WS-R3, R6: with workspaces.root, the workspace, its folders and every parent root checks (WS-S2b); also move-workspace's (WS-S5a).
export const workspaceFolders = (config, projectName) => {
  if (!usesWorkspaces(config)) return [];
  const paths = workspacePaths(config, projectName);
  return [...parentsOf(paths.workspace), ...parentsOf(instanceFolder(config)), paths.worktrees, paths.logs, paths.userDrop, paths.factoryDrop];
};

/**
 * ADR-0015, PRM-D11: the two drops, one writer each: factory's (factory, 750: branches.bundle) and the user's (the
 * workspaces root's owner, group factory, 750: main.bundle, read by factory). Nothing in the old layout (pure).
 * @param {{owner?: {owner: string}, paths: object}} facts owner: the workspaces root as observed
 */
export const planDrops = (config, paths, facts) => {
  if (!usesWorkspaces(config) || !facts.owner?.owner) return emptyPlan();
  return combinePlans(
    planPath({ path: paths.factoryDrop, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 }, facts.paths[paths.factoryDrop] ?? { exists: false }),
    planPath({ path: paths.userDrop, kind: "dir", owner: facts.owner.owner, group: FACTORY, mode: 0o2750 }, facts.paths[paths.userDrop] ?? { exists: false }),
  );
};

// WS-R6: before any change as root, the workspace's chain and the instance folder's are checked.
export const trustStops = (config, paths, facts) => [
  ...checkTrustedFolder(paths.workspace, facts.paths),
  ...checkTraversable(config.workspacesRoot, facts.paths), // the workspace itself is set to 755 below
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
  // WS-D10, WS-R5: with workspaces.root install-host makes the factory's state folder, no longer paths.root.
  const mark = usesWorkspaces(config) ? factoryPaths(config).state : config.root;
  const hasAccount = facts.passwd.some((entry) => entry.name === FACTORY);
  if (hasAccount && facts.paths[mark]?.unreadable) {
    return { ...emptyPlan(), stops: [`cannot check ${mark} (factory's, 750): run with sudo, or log in again if install-host has just added you to group factory`] };
  }
  const installed = hasAccount && facts.paths[mark]?.exists;
  if (!installed) return { ...emptyPlan(), stops: [`the factory is not installed on this host: run ops/install-host.mjs first`] };
  if (!usesWorkspaces(config)) {
    const paths = projectPaths(config.root, project.name);
    return combinePlans(planBareRepo(project, paths.bareRepo, facts), planArchive(paths, facts), planTokensAndFetch(project, config.root, paths.bareRepo, facts), clientNote(project, paths.bareRepo));
  }
  const paths = workspacePaths(config, project.name);
  const stops = trustStops(config, paths, facts);
  if (stops.length) return { ...emptyPlan(), stops };
  const workspace = planWorkspace(config, paths, facts);
  if (workspace.stops.length) return workspace;
  return combinePlans(
    workspace,
    planDrops(config, paths, { owner: facts.paths[config.workspacesRoot], paths: facts.paths }),
    planBareRepo(project, paths.mailbox, facts, true),
    planArchive({ archive: paths.logs, state: paths.state }, facts),
    planTokensAndFetch(project, config.root, paths.mailbox, facts),
    clientNote(project, paths.mailbox),
  );
};
