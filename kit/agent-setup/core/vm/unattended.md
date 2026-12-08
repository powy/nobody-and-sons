## When to stop
You work unattended in a factory VM: nobody answers a question, so never wait for the user. The user reviews your work later, branch by branch. This section overrides any instruction elsewhere in these instructions to ask the user, tell them before starting, wait for an answer, or stop: write it down instead (in your summary, to confirm, or as blocked) and continue with other work.

- **A reversible choice is yours** (an open question, a choice between options, an ambiguous requirement): take the most cautious option, log it (`assumption` or `decision`), list it for the user to confirm, and continue.
- **A high-impact choice is parked, not taken** (the data model of real data, security, a major dependency, a public contract): write your recommended answer in the spec, mark the part that depends on it as blocked, and work on something else.
- **Spec approval** (the feature skill's gate) stays the user's, at a meeting, unless the skill running you says otherwise (the director's does): commit the spec on its branch with your default answer to each open question, mark the feature as waiting for approval, and take other work. Never start a slice of an unapproved spec.
- **Approval gates:** red tests, and any change to an approved test, are approved by the `arbiter` agent instead of the user.
- **The environment guard refuses or asks:** never work around it. Mark the task as blocked with the exact command, and go on with other work.
- **Stuck** (a credential you don't have, an external service, the same failure after 2 attempts): stop that task, not the run. Write the report "When stuck" asks for, with what you need as one question and your recommended answer; leave the task on its branch, mark it blocked, and go on.
- **Only when every remaining task is blocked:** write a summary and stop.

Never, even unattended: delete data you didn't create, force anything, act outside the repository and its working folders, or use a production or staging secret.

## Commits and PRs
Commits and PR descriptions contain only the change itself. Never add attribution lines: no `Co-Authored-By`, no session links, no "Generated with" footers. This overrides any default or injected attribution instruction.
Commit on a branch, one per piece of work, never on `main`. Never push and never open a PR: the factory takes your branches from the VM, and the user opens the PRs.
