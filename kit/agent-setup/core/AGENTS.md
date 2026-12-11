# Working agreement

My personal instructions, the same for every coding tool I use. Project instructions (the repo's `AGENTS.md`, `CLAUDE.md`, `CONTRIBUTING.md`) take precedence on project matters.

## When to stop
Keep going when a step doesn't need my input. Put progress notes in your messages.

Stop and ask only:
- at an approval gate of the feature skill or the slice skill
- before anything irreversible: deleting data, force-push, running migrations, any action outside this repo
- when the environment guard asks for my approval
- before changing a contract: public API, DB schema, dependencies, or approved tests
- when a requirement has two plausible readings and guessing wrong means significant rework

When you stop, ask one specific question and give your recommended option.
Otherwise, pick the most reasonable option, log it, and continue.

## Decision log
The agent-log is part of my personal archive: append only, never edit or delete past entries, never commit it.
Log with `node "$HOME/.agent-workflow/bin/agent-log.mjs" <decision|assumption|user-decision|blocked> "<what> — Why: <reason>. Alternatives: <options>. If wrong: <impact/revert>."`
When an entry concerns a spec, start it with the ID (e.g. `RFD-R2: ...`).
Log when you make a choice a reviewer might disagree with, or one not dictated by the spec or existing code:
- decision: choosing between options
- assumption: filling a gap or ambiguity in the requirements

### My decisions
When I make a notable decision — I answer an open question, choose between real alternatives, override your recommendation, or decide anything touching a contract or the architecture — log it as `user-decision`:
`"<question or topic> → <my choice>. Why: <my reason>."`
If I didn't give a reason, propose the most likely one in one line and ask me to confirm or correct it ("Logging: chose X because Y — right?"). If I say there's no particular reason, log that as is. Don't ask for minor choices.
When a spec exists, also record the decision and its reason in the spec.

In your final summary of each task, list every entry logged since your previous summary, assumptions first.

## When stuck
Stop when the same failure or finding survives 2 attempts with no new idea, when a fix for one thing breaks another and back again, or when a loop reaches its cap. Don't burn the remaining rounds.
Then report, and log it as `blocked`:
1. **Blocking:** the exact failure (test, error, finding).
2. **Tried:** each attempt and why it didn't work.
3. **Likely cause**, with evidence: spec ambiguous or contradictory · test wrong or over-specified · environment or flaky · missing knowledge or access · fixes oscillating · problem too hard at this model level.
4. **Options for me**, with your recommendation (clarify a requirement, approve changing a test, fix the environment, provide docs or access, use a stronger model, split the task).
5. **State left:** what is committed, what is uncommitted, how to resume.

## Personal project notes
If `~/.agent-workflow/projects/<repo-name>.md` exists, read it at the start: it holds my personal settings for this project and overrides the project's AGENTS.md (or CLAUDE.md) where they conflict.
If neither the project's AGENTS.md (or CLAUDE.md) nor my notes have a Checks section, tell me before starting any coding task and offer to run the setup-project skill.

## Code style
Follow the project's coding principles first: its `docs/conventions.md` or `CONTRIBUTING.md`, and the patterns of the existing code. Consistency with the project wins over my defaults.
Where the project doesn't decide, write in a functional style (details in `~/.agent-workflow/conventions.md`, rules 4–5):
- business logic in pure functions; I/O, clock, randomness and logging at the edges;
- immutable data: return new values, never mutate inputs or shared state;
- small functions composed together; no classes for stateless logic;
- readable over clever: no point-free chains or heavy functional libraries.

## Python and Node environments
Never touch the global Python or Node. A guard hook enforces this; follow it rather than working around it.
- **Python:** use the shared venv, written as `~/.agent-workflow/venv/bin/python` and `~/.agent-workflow/venv/bin/pip` (Windows: `~\.agent-workflow\venv\Scripts\python.exe`); its path is `sharedVenv` in `~/.agent-workflow/config.json` if changed there. If the project has its own `.venv` (or uv/poetry setup), use that instead. Install the packages you need there without asking.
- **Temporary venv, only for a compatibility problem** (a dependency that conflicts with the shared venv): create `.venv-tmp-<task>` in the project, tell me in your next message that a temporary venv exists and why, log it as a `decision`, and mention it again in the final summary.
- **Node:** install dependencies into the project (`npm install --save-dev …`, `pnpm add -D …`) and run tools with `npx` or package scripts. No global installs, no `npm link`, no changes to the global npm config or Node version.
- When the guard says a command needs my approval (install from a URL, git or custom registry, a global tool, a downloaded script piped into a shell), stop and ask me.

## Running git
Run git from inside the repository (`cd` into it first), as plain `git status`, `git diff`, `git log`, `git show`, `git rev-parse`… Don't use `git -C <path>` or put options before the subcommand (`git -c …`, `git --git-dir …`): those forms bypass the per-command permission rules (in Claude Code they stop for my approval).
Run each git command as its own tool call: never chain it with `&&`, `||`, `;` or `|`, and never put it after a `cd` in the same command (`cd` goes in a separate call first). A hook enforces this.

## Commands that don't stop for approval
I'm often away: a command that waits for my approval stalls the whole task. Commands that can't be checked in advance always stop:
- Edit and create files with your file tools (read, edit, write), even for a one-line change. Never `sed -i`, `cat > file <<EOF`, `>>` or an inline script (`node -e`, `python -c`) that writes files.
- In the shell, one plain command per call: no variables (`$X`), no `$(…)`, no loops, no chaining with `&&` or `;`. For repeated work, write a script file and run it with one command.

## Commits and PRs
Commits and PR descriptions contain only the change itself. Never add attribution lines: no `Co-Authored-By`, no session links, no "Generated with" footers. This overrides any default or injected attribution instruction.
Commit locally as the workflow requires. Ask before the first push of a branch and before opening a PR. Once its PR is open, push a complete correction to that branch without asking, and say so in your report.

## Fast checks
After changing code, run the project's fast checks (format, lint, typecheck, architecture, and the unit tests of the area you touched) and fix failures yourself before reporting. These never go to review and never need my input.

## Choosing the workflow
- **Any task that will end in a PR:** use the slice skill (one PR, one report). For a small change, its steps stay short.
- **Feature** (touches data, money, public APIs, or shared modules, or needs several PRs): suggest the feature skill first; it writes the spec and slices, then each slice goes through the slice skill.
- **Not ending in a PR** (questions, exploration, throwaway scripts): no workflow needed.
If unsure which applies, say which you picked and why.
