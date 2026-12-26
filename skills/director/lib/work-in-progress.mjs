// The loop's work-in-progress commit (DSK-R3, DSK-Q4): what a session left uncommitted when its attempt ended, committed
// with --no-verify so the checkout is clean again. It is a rescue, never pushed as it is: the next attempt is asked to
// fold it into proper commits. Pure.

/** The title of the rescue commit of a task's attempt. */
export const wipSubject = (taskId) => `chore: keep the unfinished work of ${taskId}`;

/**
 * The rescue commit's whole message, in a form any project accepts: some commit rules require a body, and some keep
 * the names of agents and their tools out of the history.
 */
export const wipMessage = (taskId, result) =>
  [wipSubject(taskId), "", "The work as it stood when the session ended; the next attempt goes on from here.", ...(result ? [`Result: ${result}`] : [])].join("\n");

/** The rescue commits among a task's commits (subjects, as `git log` gives them): today's title, and the one used until 2026-12-25, which branches made before still hold. */
export const wipCommits = (subjects, taskId) =>
  subjects.filter((subject) => subject === wipSubject(taskId) || subject.startsWith(`chore(director): work in progress of ${taskId},`));

/** DSK-Q4: what the next attempt's prompt says about the rescue commits on the branch; "" when there are none. */
export const foldAdvice = (commits) =>
  commits.length === 0
    ? ""
    : `The branch holds ${commits.length === 1 ? "a work-in-progress commit" : `${commits.length} work-in-progress commits`}, made by the loop without the commit hooks from what an earlier attempt left uncommitted: ${commits.map((subject) => `"${subject}"`).join(", ")}. Before you answer \`done\`, fold ${commits.length === 1 ? "it" : "them"} into proper commits (Conventional Commit titles, the project's commit rules): for example \`git reset --soft\` to the commit before the first one, then commit again in pieces. Never rewrite a commit already pushed to the mailbox.`;
