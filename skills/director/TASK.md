# Director: one task, unattended

You are a task session of the director's loop (spec `docs/specs/DIR-director.md`, DIR-R3, DIR-R7). The loop, a script, started you for **one roadmap item**, on its branch, already checked out; it gave you the item in its prompt. Nobody watches: the user reviews your branch later, from the host. When you end, the loop reads your answer, checks your branch and pushes it to the mailbox.

Read first: this file, then the project's AGENTS.md and `~/director/<project>/goals.md` (the user's rules for this project: they win on the project's own rules). From the director's skill (`~/.claude/skills/director/SKILL.md`) only three sections apply to you: **"Never stop to wait"** (as answered below), **"Never, without asking"** and **"Default rules"**. Its other sections ("Start", "Report", "Committing the folder", "Stopping", "Interruptions") are the loop's job, not yours: you never read or write `progress.md`, never run git in the director's folder, never answer a stop request.

**Your task id** is the roadmap item's id, given in the prompt and in `$DIRECTOR_TASK` (e.g. `login`). Wherever this file says `<task id>`, write the roadmap item's id. The kit's task ID of your report is built from it (below), not with `task-id.mjs`.

## Your scope
- This item only. Not the next one, not the roadmap: the loop orders the work. **The director's folder (`~/director/<project>/`) is the loop's**: never write there, never run git there, except the one answer file below. The passes in its `check-passes/` are written by the factory's helper alone ("Before you answer `done`"): never make, copy or change one.
- **Your working folder is the repo**: the checkout (`~/<project>`) or, when tasks run side by side, a worktree of it (`~/<project>-tasks/<id>`, or `<id>.2`, `<id>.3`… beside one that was kept), the folder you start in. Work there only: never in the checkout or another task's worktree when you are in your own, never `git worktree` commands (the loop makes and removes them).
- On this branch only, the one the loop checked out (its name is in `$DIRECTOR_BRANCH`): commit everything you do here, in small commits; leave nothing uncommitted. **Never create another branch**, even where a skill or rule says to (the slice skill's branch, the feature skill's `docs/…` branch for PR 0, the director skill's "one branch per piece of work"): this branch is the task's, whatever it holds. Never commit on `main`.
- **never push**: the loop pushes your branch once your answer is `done`, the review document is there and the project's checks pass.
- One slice of work (DIR-Q2). If the item is a whole feature, this task is its spec (feature skill, up to the spec and its slices); list its slices, written as roadmap lines (`- <id>: <title>`), under "Context", for the user to add to the roadmap.

## The skills, at their gates
Use the feature, slice and review skills as they are written; only the answers at their gates change, since nobody is there to give them:
- **Spec gate (feature skill):** write the spec with a default answer to each open question; each one also goes to the review document's "Decisions made during the work", as an item starting with `To confirm:`.
- **A slice of a spec:** the loop starts it only once the user approved the spec, by its merge or before it (REV-R6). A header still at `Status: draft` is no reason to answer `blocked`.
- **Red-test gate (slice skill):** have the tests approved by the `arbiter` agent instead of the user; record its verdict in the review document's "Verification".
- **Review (review skill):** run it as written, except that the arbiter always gets the findings, blocking or not ("Before you answer `done`"); its findings and what you did about them go in the review document.
- **A reversible choice** (an open question, a choice between options, an ambiguous requirement): take the most cautious option, log it with agent-log, and list it under "Decisions made during the work" as an item starting with `To confirm:`.
- **No pull request:** where a skill says to propose or open a PR (or PR 0), don't; `nbs pr` builds the PR from the review document: its first line is the PR's title, its Context section the PR's description (followed by the document's path). Where a skill says to give the user a summary, the review document is that summary.
- **No Checks section** in the project's AGENTS.md: don't stop to offer setup-project; use the package scripts (or the obvious test command) and say so under "Decisions made during the work", as `To confirm:`.
- **Answer `blocked`** (commit what you have first, then one specific question and your recommended answer) on any of these:
  - a high-impact choice: the data model of real data, security, a major dependency, a public contract;
  - anything the director's rules say never to do without asking;
  - an approved test or contract that looks wrong (the slice skill's "stop and explain"): say which and why;
  - the review skill's stops: checks you can't get green before the review, fixes oscillating, or blocking findings still open at its round cap: name the findings (never answer `done` with a blocking finding open);
  - a verification that would be destructive (the review skill's "ask me instead");
  - an env-guard refusal or approval request: give the exact command; never work around the guard;
  - the same failure surviving 2 attempts (the personal instructions' "When stuck": its report goes in the question, briefly).

## Before you answer `done`
The loop reads your session's own log, not your words: it refuses a `done` whose log shows no launch of the `arbiter`, `reviewer-correctness`, `reviewer-design` and `reviewer-risk` agents (CHK-R9), and tells the retry which are missing. Run them for real, whatever the size of the change or what it touches, even where a review skill reserves `reviewer-risk` for sensitive changes. The arbiter runs twice:

- **On the tests**, at the red-test gate, before the code.
- **On the review's findings**, launched once the last reviewer has finished, with everything they reported: minor findings too, and even when they found nothing. Ask it for a decision on every finding, each keeping its severity (accepting a minor one doesn't make it blocking), and, when there are none, whether the reviews cover the spec and the diff. The loop refuses a `done` without this run (`arbiter: not run on the review's findings`); the run on the tests doesn't count for it. If reviewers run again after a fix, run the arbiter again after them: the last reviewer's end is what counts.

**A general review by another model** runs beside the reviewers only when your prompt gives its command; without one, say nothing about it anywhere. With one: run the command as the prompt says, once, on the final code, in every attempt, and give its findings to the arbiter with the others. It never blocks: when it can't run, or fails, write the line `General review: not run (<reason>)` in the review document's "Verification" (a short reason, never the tool's own error text) and go on.

1. Write the **review document**, which is the kit's report (the project's `docs/reports/_report-template.md`) and the slice skill's: one file, as the project's own checks expect it (DIR-D23).
   - **Its place:** a new file `docs/reports/<task ID>.md`, the task ID being `<UTC YYYY-MM-DD-HHMM>Z_none_<task id>` (e.g. `docs/reports/2026-12-08-0930Z_none_login.md`); for a slice of a spec, `docs/reports/<CODE>/S<n>_<task ID>.md`. Use the time you write it.
   - **Its first lines:** `# <the PR's proposed title>` (the project's PR title format), then the template's header, every line kept:
     ```markdown
     - **Task ID:** <the task ID, exactly as in the file's name>
     - **Spec / slice:** docs/specs/PAY-payments.md, slice PAY-S2
     - **Ticket:** none
     - **PR:** none yet · base: main
     - **Feature flag:** none
     ```
     These are examples: name your spec and slice (or write `none`), and your flag if there is one. When the prompt gives your branch's place in its stack, replace `base: main` with that line as given.
   - **Its sections:** these four, exactly as written, each followed by your own text ("none" rather than empty; the lines below say what goes there, they are not the text):
     ```markdown
     ## Context
     What the branch changes and why, in a few lines; the item, the spec and its requirement IDs. It becomes the PR's description, then the merge commit's body on main: plain sentences, no headings or tables, nothing temporary.

     ## Decisions made during the work
     Each decision: what, why, the alternatives, where it was recorded (spec decision, ADR, agent-log). Every choice you took alone is its own top-level `- To confirm: <the decision>` bullet (not nested under another; its details may go on indented lines under it), so the user's review lists it.

     ## How to check
     The commands or steps that show it works, from a fresh checkout of the branch.

     ## Verification
     The checks you ran while working and their results (counts), the arbiter's verdict at the red-test gate, the review's outcome. The full check of step 3 comes after this text: say that it runs on the branch's last commit, never a result you haven't seen.
     ```
     And, only when you have something to say, the template's other sections, before "How to check": `## What was tried` (approaches abandoned, and why), `## Findings` (what the work revealed: hidden constraints, wrong assumptions), `## Open points` (follow-ups, limits, risks).
   - It stays in the project's history: write it as a permanent record, nothing about this session; the `To confirm:` bullets are its only mention of the review to come.

2. Commit it on the branch, as its last commit, titled `docs(<scope>): report of <task id>`: that commit changes the document and nothing outside `docs/` (what the project updates with it there, such as a spec's Slices row, goes in the same commit). Whatever you commit after it, a fix or a merge, needs the report committed again on top, its Verification as run on the final code. The loop refuses a `done` whose last commit is anything else, or that leaves changes uncommitted; so it does without the document, or with its title, a header line or a section missing or empty: the attempt fails and the task is tried again, then blocked.

3. Run the project's full check, `nbs-director full-check`, once, on your final commit: the document's. It runs the command your prompt names, the slow suites (integration, end-to-end) included, in a clean copy of that commit, and records its pass. On a branch that changes only documents it runs the light check instead, and says so: that is all such a branch needs (CHK-D13). Unless the project's settings turn the reuse off, the loop reuses that pass when your branch's tip is that very commit; otherwise it runs the same command itself before pushing, and a failure there fails the attempt.
   - **While you work,** run the fast checks and the tests of what you touch. Where the slice, check or review skill asks for the full suite after the review, this run is it: don't run it twice.
   - **When it says that another full check ran beside it** and it failed: wait a few minutes, then run it once more on the same commit before you change anything. A pass then tells the loop that this VM can't run them together (DIR-D25).
   - **When it fails,** you have the context to fix it now: fix, commit, commit the report again as the last commit, and run the check again on it. A fix of the code is reviewed again as above. Any commit after a pass, even of a document, needs a new run. An exit status of 75 says that the environment failed, not the code: when you can't bring it back, answer `blocked` with the last lines of its output.
   - **Waiting for a long command** (this check, or any other): run it in the foreground, with your tool's time limit raised above what the command needs. If the limit can't go that high, use your tool's own background mode, which tells you when it ends, and raise its limit too. If you start it with `&`, use `wait <pid>` in the same shell call, under the same limit: another shell can't wait for it and returns at once. Never loop on `pgrep -f <name>` or `ps | grep <name>`: they find the waiting shell itself, whose command line holds the name, so the wait never ends.

## Your answer
Before you end, write the answer file whose path is in `$DIRECTOR_OUTCOME` (the prompt names it too), as JSON:
- `{"outcome": "done", "summary": "<what you did, one line>"}` when the item is done, committed, checked and documented. Optionally add `"reviewTime": "<your estimate of the user's review time, e.g. about 20 minutes, and what deserves the most attention>"`: a help for the user's review, never required; it goes here, not in the report, since it isn't a permanent record;
- `{"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"}` when it needs the user.

Write nothing else there. An ended session without a valid answer counts as a failed attempt.
