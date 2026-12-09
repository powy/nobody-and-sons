// The director's default goals.md (spec docs/specs/VM-project-vm.md, VM-R12): written by provision-vm in the VM
// when there is none, never over the user's. The director reads it (skills/director/SKILL.md, VM-D8).
import { AGENT } from "./layout.mjs";

/** VM-D8, VM-R14: the director's folder of one project in the VM, a git repo of its own. */
export const directorFolder = (project) => `/home/${AGENT}/director/${project}`;

/** VM-R12: the goals file the director reads. */
export const goalsPath = (project) => `${directorFolder(project)}/goals.md`;

/**
 * VM-R12: the default: the two sections the director reads, and no goal, so it has nothing to start until the user
 * writes one. Examples are HTML comments (never read as goals).
 */
export const defaultGoals = (project) => `# Goals: ${project}

Yours: written once by the factory when the project was set up (provision-vm); edit it freely, it is never
rewritten. The director (\`nbs-director\`) reads it at every start and never changes it. Its report is
\`progress.md\`, next to this file. This folder is a git repo: the director commits it at every loop (a change you make
here too, saying so), so \`git log\` in this folder (in the VM) is its timeline.

## Goals, in priority order

No goal yet: replace this line with your goals. Until then, the director has nothing to do and stops.

<!-- Write your goals here as a numbered list, the most important first: for each, a short title, what done
looks like, and how to check it. -->

## This project's rules

<!-- Added to the director's default rules (never push, one branch per piece of work, test keys only), for example:
- Off-limits: folders or files the director must not touch.
- Local services: the Docker services the tests may use.
-->
`;

/**
 * VM-R12: the shell script that writes the default as agent, private (umask 077: folders 700, file 600, like
 * nbs-log-serve's, HRLY-D7). Written whole in a temporary file first, then linked into place: `ln -T` (link(2))
 * refuses any name already there, a link to nothing or a folder included, and never follows a link, so a cut-off
 * write leaves no partial goals.md for later runs to skip. `folder` is for tests only.
 */
export const writeDefaultGoalsScript = (project, folder = directorFolder(project)) =>
  [
    `umask 077; mkdir -p ${folder} && t=$(mktemp ${folder}/.goals.XXXXXX) || exit 1`,
    `printf %s ${Buffer.from(defaultGoals(project)).toString("base64")} | base64 -d > "$t" && ln -T "$t" ${folder}/goals.md; s=$?; rm -f "$t"; exit $s`,
  ].join("; ");

const NEW_GIT = ".git.nbs-new";

/**
 * VM-R14: the shell script that makes the director's folder a git repo, as agent, once: an existing `.git` (made
 * here or the user's own) is left as it is. Made whole or not at all: init, its own identity (never the user's, set
 * globally by the dotfiles) and the first commit of what the folder holds go into a temporary git folder, renamed to
 * `.git` last; a cut-off run's leftover is removed first. No remote.
 * `folder` is for tests only.
 */
export const initDirectorRepoScript = (project, folder = directorFolder(project)) => {
  const git = `GIT_DIR=${NEW_GIT} GIT_WORK_TREE=. git`;
  const steps = [
    `rm -rf ${NEW_GIT}`,
    `${git} init -q`,
    // Never committed: the temporary git folder, a cut-off goals.md write's temporary file (VM-R12), and nbs's own
    // files of the clean stop (CMD-R12).
    `mkdir -p ${NEW_GIT}/info`,
    `printf '%s\\n' '/${NEW_GIT}' '/.goals.*' '/.nbs-*' >> ${NEW_GIT}/info/exclude`,
    `${git} config user.name 'director (nbs-${project})'`,
    `${git} config user.email 'director@nbs-${project}.invalid'`,
    // The director commits at every loop: the dotfiles' global settings must not sign (no key here), nor run
    // maintenance that packs refs (an older loose ref would win in a copy that never deletes), nor keep a reflog.
    `${git} config commit.gpgsign false`,
    `${git} config gc.auto 0`,
    `${git} config maintenance.auto false`,
    `${git} config core.logAllRefUpdates false`,
    // git init records the work tree's absolute path when GIT_WORK_TREE is set: not wanted in a folder copied elsewhere.
    `{ ${git} config --unset core.worktree || true; }`,
    `${git} add -A`,
    // No hook of the dotfiles' (a Conventional-Commit check would refuse this message).
    `${git} -c core.hooksPath=/dev/null commit -q --no-verify --allow-empty -m 'The director'"'"'s folder becomes a git repo: what it held, as provision-vm found it (VM-R14)'`,
    `mv -T ${NEW_GIT} .git`,
  ];
  // A .git already there, a link to nothing included (as VM-R12 counts goals.md), is never touched.
  return `cd ${folder} || exit 1; { [ -e .git ] || [ -L .git ]; } && exit 0; ${steps.join(" && ")}`;
};
