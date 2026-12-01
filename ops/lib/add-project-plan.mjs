// Pure core of ops/add-project.mjs: from the config and the observed state, the plan that adds one
// project to this host (HOST-R7, R8, R10–R12). The shell (add-project.mjs) observes and applies.
import { hookFileContent } from "../hooks/hook-file.mjs";
import { FACTORY, NODE_BIN, TOKENS_DIR, projectPaths } from "./layout.mjs";
import { combinePlans, emptyPlan, planPath } from "./plan.mjs";

/** Push URL of `origin`: an unknown scheme, so any push to it fails before reaching GitHub (HOST-R10). */
export const DISABLED_PUSH_URL = "nbs-push-disabled://origin-is-fetch-only";

/**
 * Git credential helper of the bare repo (HOST-D4): the remote's user name (`project` or `backup`)
 * picks the token file. Both names are fixed here, so the path built from them is safe.
 */
export const credentialHelper = (tokensDir, project) =>
  `!f() { test "$1" = get || exit 0; user=$(sed -n 's/^username=//p'); case "$user" in project|backup) printf 'password=%s\\n' "$(cat ${tokensDir}/${project}-$user)";; esac; }; f`;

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

const planGitConfig = (repo, current, project) =>
  desiredGitConfig(project)
    .filter(([key, value]) => {
      const values = current.get(key) ?? [];
      return !(values.length === 1 && values[0] === value);
    })
    .map(([key, value]) => ({ type: "setGitConfig", repo, key, value }));

const hookDir = (repo) => ({ path: `${repo}/hooks`, kind: "dir", owner: "root", group: "root", mode: 0o755 });

const planBareRepo = (project, root, facts) => {
  const { bareRepo } = projectPaths(root, project.name);
  const hook = { path: `${bareRepo}/hooks/pre-receive`, kind: "file", owner: "root", group: "root", mode: 0o755, content: hookFileContent(facts.hookSource, NODE_BIN) };
  const observed = facts.paths[bareRepo] ?? { exists: false };
  if (!observed.exists) {
    const { path, owner, group, mode } = hookDir(bareRepo);
    return {
      ...emptyPlan(),
      actions: [
        { type: "initBareRepo", path: bareRepo, owner: FACTORY },
        ...planGitConfig(bareRepo, new Map(), project),
        { type: "fixOwnerMode", path, owner, group, mode, from: `${FACTORY}:${FACTORY} (as created by git init)` },
        { type: "createFile", ...hook },
      ],
    };
  }
  if (observed.unreadable) return { ...emptyPlan(), notes: [`${bareRepo}: cannot be checked without root`] };
  if (observed.kind !== "dir" || !facts.paths[`${bareRepo}/config`]?.exists) return { ...emptyPlan(), stops: [`${bareRepo} exists but is not a bare Git repo`] };
  const gitConfig = facts.gitConfig ? { ...emptyPlan(), actions: planGitConfig(bareRepo, facts.gitConfig, project) } : { ...emptyPlan(), notes: [`${bareRepo}/config: cannot be checked without root`] };
  return combinePlans(gitConfig, planPath(hookDir(bareRepo), facts.paths[hookDir(bareRepo).path] ?? { exists: false }), planHook(hook, facts));
};

// HOST-R6: the hook is the one file the scripts overwrite: it is managed code.
const planHook = (hook, facts) => {
  if (facts.hookContent === undefined) return { ...emptyPlan(), notes: [`${hook.path}: cannot be checked without root`] };
  if (facts.hookContent === null) return { ...emptyPlan(), actions: [{ type: "createFile", ...hook }] };
  if (facts.hookContent !== hook.content) return { ...emptyPlan(), actions: [{ type: "replaceFile", ...hook }] };
  return planPath(hook, facts.paths[hook.path] ?? { exists: false });
};

const planArchive = (project, root, facts) => {
  const { archive, state } = projectPaths(root, project.name);
  return combinePlans(
    ...[archive, state].map((path) => planPath({ path, kind: "dir", owner: FACTORY, group: FACTORY, mode: 0o750 }, facts.paths[path] ?? { exists: false })),
  );
};

const tokenStatus = (observed) => (observed?.unreadable ? "unknown (check with sudo)" : observed?.exists ? "present" : "missing");

const manualTokenSteps = (project, paths) => [
  `Create the backup repo on GitHub, private and empty: ${project.owner}/${project.name}-nbs-backup`,
  `Create two fine-grained tokens (GitHub → Settings → Developer settings → Fine-grained tokens), resource owner ${project.owner}:` +
    ` one with access to ${project.owner}/${project.repo} only, permission Contents: Read-only;` +
    ` one with access to ${project.owner}/${project.name}-nbs-backup only, permission Contents: Read and write`,
  `Save each token alone in its file, owned by ${FACTORY}, mode 600 (paste, Enter, then Ctrl-D):` +
    ` sudo install -o ${FACTORY} -g ${FACTORY} -m 600 /dev/null ${paths.projectToken} && sudo sh -c 'cat > ${paths.projectToken}';` +
    ` same for ${paths.backupToken}`,
];

const planTokensAndFetch = (project, root, facts) => {
  const paths = projectPaths(root, project.name);
  const projectToken = facts.paths[paths.projectToken];
  const backupToken = facts.paths[paths.backupToken];
  const status = `Tokens: ${paths.projectToken} ${tokenStatus(projectToken)}, ${paths.backupToken} ${tokenStatus(backupToken)}`;
  const steps = projectToken?.exists && backupToken?.exists ? [] : manualTokenSteps(project, paths);
  const fetch = projectToken?.exists && !facts.mainFetched ? [{ type: "fetchMain", repo: paths.bareRepo }] : [];
  const fetchNote = projectToken?.exists ? [] : ["main is fetched from GitHub once the project token is present: run add-project again then"];
  return { ...emptyPlan(), actions: fetch, notes: [status, ...steps, ...fetchNote] };
};

const clientNote = (project, root) => {
  const { bareRepo } = projectPaths(root, project.name);
  return {
    ...emptyPlan(),
    notes: [
      `In your own clone of ${project.owner}/${project.repo}: git remote add factory ${bareRepo} (then git fetch factory to see the agents' branches).` +
        ` If Git reports "dubious ownership", add git config --global --add safe.directory ${bareRepo} to your own setup`,
    ],
  };
};

/**
 * The plan that adds `projectName` to this host (pure).
 * @param {{root: string, projects: Array<{name, owner, repo}>, hostName: string}} config parsed config
 * @param {string} projectName from the command line
 * @param {object} facts observed by the shell: passwd, paths (path → observed), gitConfig (Map, or null when
 *   unreadable), hookContent (string, null when missing, undefined when unreadable), hookSource, mainFetched
 */
export const planAddProject = (config, projectName, facts) => {
  const project = config.projects.find((candidate) => candidate.name === projectName);
  if (!project) {
    const declared = config.projects.map((candidate) => candidate.name).join(", ") || "none";
    return { ...emptyPlan(), stops: [`project "${projectName}" is not declared in config/hosts/${config.hostName}.json (declared: ${declared})`] };
  }
  const installed = facts.passwd.some((entry) => entry.name === FACTORY) && facts.paths[config.root]?.exists;
  if (!installed) return { ...emptyPlan(), stops: [`the factory is not installed on this host: run ops/install-host.mjs first`] };
  return combinePlans(
    planBareRepo(project, config.root, facts),
    planArchive(project, config.root, facts),
    planTokensAndFetch(project, config.root, facts),
    clientNote(project, config.root),
  );
};
