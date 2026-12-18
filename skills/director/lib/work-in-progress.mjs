// The loop's work-in-progress commit (DSK-R3, DSK-Q4): what a session left uncommitted when its attempt ended, committed
// with --no-verify so the checkout is clean again. It is a rescue, never pushed as it is: the next attempt is asked to
// fold it into proper commits. Pure.

/** The subject of the rescue commit of a task's attempt. */
export const wipSubject = (taskId, result) => `chore(director): work in progress of ${taskId}, ${result}`;

/** The rescue commits among a task's commits (subjects, as `git log` gives them). */
export const wipCommits = (subjects, taskId) => subjects.filter((subject) => subject.startsWith(`chore(director): work in progress of ${taskId},`));

/** DSK-Q4: what the next attempt's prompt says about the rescue commits on the branch; "" when there are none. */
export const foldAdvice = (commits) =>
  commits.length === 0
    ? ""
    : `The branch holds ${commits.length === 1 ? "a work-in-progress commit" : `${commits.length} work-in-progress commits`}, made by the loop without the commit hooks from what an earlier attempt left uncommitted: ${commits.map((subject) => `"${subject}"`).join(", ")}. Before you answer \`done\`, fold ${commits.length === 1 ? "it" : "them"} into proper commits (Conventional Commit titles, the project's commit rules): for example \`git reset --soft\` to the commit before the first one, then commit again in pieces. Never rewrite a commit already pushed to the mailbox.`;
