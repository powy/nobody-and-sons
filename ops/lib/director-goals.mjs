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

No goal yet: until you write one, the director has nothing to do and stops.

<!-- Write your goals here as a numbered list, the most important first: for each, a short title, what done
looks like, and how to check it. -->

## This project's rules

<!-- Added to the director's default rules (never push, one branch per piece of work, test keys only), for example:
- Off-limits: folders or files the director must not touch.
- Local services: the Docker services the tests may use.
-->
`;

/**
 * VM-R12: the shell script that writes the default as agent: the folder made if missing, never over a file nor
 * through a link (`set -C`: the shell's noclobber opens with O_EXCL, so a file or a link there fails the step: the
 * probe saw none, so only a race does). `folder` is for tests only.
 */
export const writeDefaultGoalsScript = (project, folder = directorFolder(project)) =>
  `set -C; mkdir -p ${folder} && { printf %s ${Buffer.from(defaultGoals(project)).toString("base64")} | base64 -d > ${folder}/goals.md; }`;
