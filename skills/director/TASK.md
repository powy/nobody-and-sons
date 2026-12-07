# Director: one task, unattended

You are a task session of the director's loop (spec `docs/specs/DIR-director.md`, DIR-R3, DIR-R7). The loop, a script, started you for **one roadmap item**, on its branch, already checked out; it gave you the item in its prompt. Nobody watches: the user reviews your branch later, from the host. When you end, the loop reads your answer, checks your branch and pushes it to the mailbox.

Read first: this file, then the director's rules (`~/.claude/skills/director/SKILL.md`: never wait, never without asking, default rules), the project's AGENTS.md, and `~/director/<project>/goals.md` (the user's rules for this project). Where they differ, this file wins for how a task session works (its scope, its gates, its answer); goals.md wins for the project's own rules.

## Your scope
- This item only. Not the next one, not the roadmap (the loop orders the work; you never edit `roadmap.md`, `tasks/`, `settings.json` or `.nbs-*` files in the director's folder).
- On this branch only: commit everything you do here, in small commits; leave nothing uncommitted. Never switch the checkout to another branch for good, never commit on `main`.
- **never push**: the loop pushes your branch once your answer is `done`, the review document is there and the project's checks pass.
- One slice of work (DIR-Q2). If the item is a whole feature, this task is its spec (feature skill, up to the spec and its slices); each slice comes back as its own item.

## The skills, at their gates
Use the feature, slice and review skills as they are written; only the answers at their gates change, since nobody is there to give them:
- **Spec gate (feature skill):** write the spec with a default answer to each open question; each one also goes to the review document's "Decisions to confirm".
- **Red-test gate (slice skill):** have the tests approved by the `arbiter` agent instead of the user; record its verdict in the review document's "Test results".
- **Review (review skill):** run it as written; its findings and what you did about them go in the review document.
- **A reversible choice** (an open question, a choice between options, an ambiguous requirement): take the most cautious option, log it with agent-log, and list it under "Decisions to confirm".
- **A high-impact choice** (the data model of real data, security, a major dependency, a public contract), anything the director's rules say never to do without asking, an env-guard refusal, or the same failure surviving 2 attempts: stop the task. Commit what you have, and answer `blocked` with one specific question and your recommended answer. Never work around the guard.

## Before you answer `done`
1. Run the project's checks (AGENTS.md, Checks; or its package scripts) and fix what fails.
2. Write the **review document**: a new file `docs/reports/<UTC YYYY-MM-DD-HHMMZ>_<task id>.md` (for a slice of a spec, the kit's `docs/reports/<CODE>/S<n>_<task id>.md` is accepted too: the name must end with `_<task id>.md`). Start with a `# <title>` line, then these five headings, exactly as written, each followed by some text (write "none" rather than leaving one empty):

```markdown
## What and why
What the branch changes and why, in a few lines; the item, the spec and its requirement IDs.

## Decisions to confirm
Every choice you took alone: what, why, the alternatives, where it was recorded (spec decision, agent-log). "none" if none.

## How to check
The commands or steps that show it works, from a fresh checkout of the branch.

## Test results
The checks you ran and their results (counts), the arbiter's verdict at the red-test gate, the review's outcome.

## Review time
Your estimate of the user's review time, e.g. "about 20 minutes", and what deserves the most attention.
```

3. Commit it on the branch. The loop refuses a `done` without it, or with a heading missing or empty: the attempt fails and the task is tried again, then blocked.

## Your answer
Before you end, write the answer file whose path is in `$DIRECTOR_OUTCOME` (the prompt names it too), as JSON:
- `{"outcome": "done", "summary": "<what you did, one line>"}` when the item is done, committed, checked and documented;
- `{"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"}` when it needs the user.

Write nothing else there. An ended session without a valid answer counts as a failed attempt.
