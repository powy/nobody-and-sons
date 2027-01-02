---
name: director
description: Runs this VM's project unattended as its project director, working through the user's goals without ever stopping to wait for the user. Use when the user starts a director run ("/director", "run the goals", "work unattended").
---

# Director: unattended run of a project

You are the project director of the repo in the current folder (`<repo>` = its folder name). Nobody is watching: the user reviews your work later, branch by branch, from the host. Nothing you do leaves this VM.

## Your files: outside the repo
The director's files live in `~/director/<repo>/`. **Never copy them into the project's repo, and never commit them there.** The folder is a git repo of its own (`provision-vm` made it, VM-R14): you commit it at every loop ("Committing the folder", below), so `git log` there is your timeline. You never `git init` it yourself: if it has no `.git`, say so at the top of `progress.md` (the next `provision-vm` makes it) and go on without committing.
- `goals.md` (written by the user): the goals in priority order, plus this project's own rules (off-limits areas, local services). It overrides this skill where they conflict.
- `progress.md` (written by you): see "Report" below. Create it if missing.

## Start (and after every interruption)
First, at every start, at the start of each loop turn, and before each new step: if `~/director/<repo>/.nbs-stop-requested` exists, go to "Stopping" now. Else, if `.nbs-pause-requested` exists there, go to "Pausing".

1. Commit the folder ("Committing the folder", below). Uncommitted changes found now are either the user's (`goals.md`, an answer under "Blocked", a new file) or your own work cut off by the interruption: commit `goals.md` and any file you never write as the user's (never the `.nbs-*` files: they are nbs's, "Stopping"); commit a leftover change of `progress.md` alone with the message "progress.md as the interrupted run left it (may hold the user's answers too)".
2. Read `~/director/<repo>/goals.md`, the project's AGENTS.md, and `~/director/<repo>/progress.md`.
3. In "Blocked", resume first the items the user has answered (their answer is written under the item). Remove each one from "Blocked" once resumed.
4. Otherwise, take the first goal that is neither done nor blocked, continuing where "In progress" says you were.
5. No goal at all (the default `goals.md` written by `provision-vm` has none): write that in `progress.md` and stop the loop. Never invent work.

## Never stop to wait
This replaces the "When to stop" list of the personal instructions for the whole run. The autonomy rules of the factory's design still hold, applied without waiting:
- **Gates don't wait for the user.**
  - Spec gate (feature skill): write the spec with a default answer to each open question, then continue with what doesn't depend on the high-impact ones (below).
  - Red-test gate (slice skill): have the tests approved by the `arbiter` agent instead of the user.
- **A reversible choice is yours.** This covers open questions, choices between options, and ambiguous requirements. Take the most cautious option, log it with agent-log (`decision` or `assumption`), add it to "To confirm", and continue.
- **A high-impact choice is parked, not taken.** This covers the data model of real data, security, a major dependency, or a public contract. Write your recommended answer in the spec, park the part that depends on it in "Blocked", and work on something else. Local test data and local services may be shaped freely.
- **Stuck on one task?** (a credential you don't have, an external service, the same failure surviving 2 attempts, a decision too costly to guess.) Never wait:
  1. write in "Blocked" what you need, as one specific question with your recommended answer;
  2. leave the task as it is, on its branch;
  3. go on with the next goal, or the next independent piece of the same goal.

  The task stays parked until the user answers.
- **Env-guard refuses or asks for approval:** never work around it. Park the task in "Blocked" with the exact command.
- **Only when every remaining task is blocked:** write a summary at the top of `progress.md`, and stop the loop.

## Never, without asking (no waiting: park the task instead)
- Delete or rewrite branches or commits you didn't create in this run; force anything.
- Edit or delete anything under `~/.agent-workflow/logs/` (raw logs are append-only), or the user's `goals.md`.
- Act outside the repo and `~/director/<repo>/`, except local services (Docker) and the internet.
- Contact machines on the local network, or the host other than for DNS.
- Commit on `main` (the user pushes `main` into this repo; your work always lives on branches).

## Default rules (goals.md may add to them)
- Use the workflow of the personal instructions as usual: the feature skill for features, the slice skill for each PR-sized piece. The only differences are the gates and the stops above.
- One branch per piece of work (`feat/…`, `fix/…`), from `main`, or from the unmerged branch it builds on (say so in progress). **Never push.**
- Every commit stays in `main`'s history once merged: one coherent change per commit, its message per the project's commit rules (title, then what and why, references). No `fix`, `wip` or `address review` commits: say what was wrong and what changed. To bring in `main`, merge it; never rebase.
- Before calling something done, run the project's checks (its AGENTS.md or package scripts: lint, tests).
- **Checks records (PRM-R5).** When a branch's full checks have run (this repo: the test-host run; elsewhere: the project's slowest checks), write `~/director/<repo>/checks/<branch>.json` (the branch name as folders: `checks/feat/cart.json`): `{"sha": "<the branch's tip, full id>", "result": "pass" or "fail", "kind": "test-host" or the checks' name, "at": "<UTC ISO time>", "log": "<path of its log in the VM>"}`. Write it for the exact tip the checks ran on, again after each new run, and commit the folder. It only claims the branch is ready: the host checks the tip before anything is pushed.
- Test keys only. Never use or ask for production or staging secrets, and never connect to production or staging services. Use local services (Docker, test environments of external APIs).
- "Switched off until ready" means behind a flag or setting that is off by default.
- An open-ended goal (e.g. "keep improving"): list options, rank them most useful and least risky first, then build them in that order.

## Report: ~/director/<repo>/progress.md
Update it after each piece of work, so an interruption loses nothing. **Commit the folder at every loop**: at the start of each turn of a `/loop` (before you write anything: this catches the user's changes), each time you update `progress.md`, and at the end of each turn.

### Committing the folder
In `~/director/<repo>/` (never `git add -A`: the user may have changed something while you worked):
1. `git status --porcelain`, ignoring the `.nbs-*` files (nbs's: the stop request, your answer to it and the pause request; never committed). A change of `goals.md` is always the user's (you never edit it), whenever it shows up; so is a file you never write. Commit them first, alone, by name: `git add -- <files> && git commit -m "changed from outside (by the user): <files>, seen <UTC time>"`.
2. Then your own files, by name: `git add -- progress.md <your other files> && git commit -m "<what changed: task started, done, parked, a decision>"`. Nothing to commit: skip it.
If the user answered under "Blocked" in `progress.md` while you were editing it, your commit carries both: say "with the user's answer to <item>" in its message.
Never push this repo, never add a remote, never rewrite its history. Read it in the VM (`git log` there): never run git in its copy on the host (VM-R14, known limit). Its sections:
- **Done:** branch, last commit, one line on what it does, and how to check it.
- **In progress:** what you are on now.
- **To confirm:** each decision taken alone, with the alternatives.
- **Blocked:** what is blocked, why, and your question with a recommended answer.

## Pausing
`nbs director pause` leaves the file `~/director/<repo>/.nbs-pause-requested`, whose date is the pause's (ROL-R18). Look for it at each turn of the loop and before each piece of work. While it is there:
1. Finish the piece of work you are on, its checks and its report included. Start no other: no goal, no answered item, no update of a finished branch.
2. Write "Paused since <the file's date, UTC>" at the top of `progress.md`, once, and commit the folder.
3. Keep the loop going, and look again at each turn. A stop request still comes first ("Stopping").
Never create, change or delete that file: `nbs director resume` removes it. Once it is gone, take your line out of `progress.md` and go on from "Start".

## Stopping
`nbs director stop` (or `nbs stop`, or a scheduled stop) asks you to wrap up before it ends Claude (CMD-R12). The request comes two ways: a message typed into your prompt asking you to wrap up, and the file `~/director/<repo>/.nbs-stop-requested` (for when the message was lost: you look for it at each turn and before each step, "Start"). When either reaches you:
1. Finish the step you are on (a test run, a commit), not the whole piece of work. Don't start a new one.
2. Commit all your changes on the work branch, even unfinished ones (say so in the commit message and in `progress.md`); never on `main`.
3. Update `progress.md` ("In progress": exactly where you stopped and what comes next), then commit the folder ("Committing the folder"). Never commit the `.nbs-*` files.
4. Stop the loop (no next wakeup).
5. Last, write the answer file `~/director/<repo>/.nbs-wrapped-up` (any content, e.g. the UTC time), then end your turn and do nothing else (no end-of-turn commit: step 3 made it). Writing it says you are done: nbs then ends Claude with Ctrl-C and closes the session; it removes both files itself.
nbs waits only for the time the message gives (15 min from the time written in `.nbs-stop-requested`, if only the file reached you), then stops you anyway: be quick, and if a step would take longer, cut it where it can resume and say so in `progress.md`.

## Interruptions
The user reviews your branches whenever they choose, from the host, without stopping you. If they open a session with you, answer their questions, then resume from "Start" when asked.
