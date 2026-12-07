// The director's default goals.md (spec docs/specs/VM-project-vm.md, VM-R12): written by provision-vm in the VM
// when there is none, never over the user's. The director reads it (skills/director/SKILL.md, VM-D8).
import { AGENT } from "./layout.mjs";

/** VM-D8: the director's folder of one project in the VM. */
const directorFolder = (project) => `/home/${AGENT}/director/${project}`;

/** VM-R12: the goals file the director reads. */
export const goalsPath = (project) => `${directorFolder(project)}/goals.md`;

/**
 * VM-R12: the default: the two sections the director reads, and no goal, so it has nothing to start until the user
 * writes one. Examples are HTML comments (never read as goals).
 */
export const defaultGoals = (project) => `# Goals: ${project}

Yours: written once by the factory when the project was set up (provision-vm); edit it freely, it is never
rewritten. The director (\`nbs-director\`) reads it at every start and never changes it. Its report is
\`progress.md\`, next to this file.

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

export const directorFolderPath = () => {
  throw new Error("not implemented");
};
export const initDirectorRepoScript = () => {
  throw new Error("not implemented");
};
