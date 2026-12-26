# CHK: Full checks before a branch leaves the VM

Scope: checks
Status: spec approved

Builds the `docs/todo.md` entry "A director task passes the project's full checks before its branch leaves the VM" (#249). Extends the director (`docs/specs/DIR-director.md`: DIR-R8, DIR-D13), the follow-up of `main` (`docs/specs/FLW-follow-main-and-corrections.md`: FLW-Q10) and the checks records (`docs/specs/PRM-pr-and-meetings.md`: PRM-R5); each requirement names what it amends.

## Goal

No branch leaves a project VM unless the project's full checks (every level its Checks section names: fast, unit, integration, end-to-end) pass on its exact tip, enforced by the loop for every project, so that what reaches the user's review can be trusted.

Why it is needed: a project may run its end-to-end suite on GitHub only in the merge queue (light checks on PRs, the full suite in the queue: a common two-step CI). The VM never reaches CI, so a director that skips the slow suites sends branches whose first full run happens when the user queues them, after review. Seen on 2026-12-15 to 12-18: a project's `checkCommand` (DIR-D13, set by hand) ran lint, typecheck and unit tests only; a rule in its `goals.md` asking sessions to run the end-to-end suite in every task was skipped on 33 of 43 items. A rule the model reads is not a gate.

Measured on that project (2026-12-12 to 12-17): one full end-to-end run takes 1.5 to 2.5 min (up to 4.5 with an image build); director sessions last 16 min (median). A check run by the loop is a shell command: it costs no Claude quota, only VM time.

## Non-goals

- A separate checker VM or worker pool, sharding across machines, running only the affected tests: later, if a suite reaches tens of minutes.
- A project's own CI or merge queue: the queue stays the gate on GitHub.
- The kit's rule for developers (`kit/agent-setup`): a developer keeps the merge queue as their gate.
- Docker cleanup and disk floors: `docs/specs/DSK-vm-disk-safety.md` (more image builds make it matter more).

## Requirements

- CHK-R1: **The full check before the push** (amends DIR-R8). When a task's session ends `done`, the loop runs the project's full check command (CHK-R2) on the task's tip before pushing it to the mailbox. The branch is pushed only when it passes; ~~a failure fails the attempt~~ a failed check is run once more, and a second failure fails the attempt (CHK-D7: a flaky test cost whole attempts) (DIR-R11), up to `maxAttempts`, then `blocked`. A pass the session recorded through the factory's helper for that very tip stands for the loop's run (CHK-D6).
- CHK-R2: **Where the full command comes from** (amends DIR-R1, DIR-D13). A settings key, `fullCheckCommand` (CHK-Q1): a shell command run in the checked copy. `checkCommand` stays, as the light check (CHK-R6).
- CHK-R3: **No silent pass.** A project whose `fullCheckCommand` is not set doesn't push unchecked work: the gate holds (a `checks` hold in the status file, said once in the loop's log, shown by `nbs start`) until it is set (CHK-Q2). A project that really has nothing to run says so explicitly (`"fullCheckCommand": "true"`), which the checks record shows.
- CHK-R4: **A clean copy of the exact tip.** The full check runs in a fresh worktree of the tip to push, not in the session's checkout, and the worktree is removed after, pass or fail. What is pushed is exactly what was checked, with nothing the session left (files ignored by git, built output, running containers).
- CHK-R5: **What a failure gives the next attempt** (amends DIR-R11's retry prompt). A failed check is run once more first (CHK-D7); what follows is about the last run. The retry's prompt names the failing command, the path of its log (of both logs after two runs) and a bounded tail of it (last lines, control characters escaped), so the next session fixes it instead of rediscovering it. A check that exits with 75 (`EX_TEMPFAIL`: the environment, not the code; e.g. Docker unreachable, a service that won't start) blocks the task with its tail in the question instead of retrying (CHK-Q5). A timeout fails the attempt.
- CHK-R6: **Refreshes use the light check; readiness needs the full one** (amends FLW-Q3, FLW-Q10, PRM-R5). A clean refresh of a done branch (no model involved) runs `checkCommand` only. The checks record gains the level that passed (`"level": "full"` or `"light"`). A branch is ready (PRM-R5) only when its record has a full pass for its current tip; the loop runs the full check on refreshed branches that lack one, one per step, before starting the next task, in review order (CHK-Q3).
- CHK-R7: **Model-made changes get the full check.** The result of an upkeep session (FLW-R5) or an impact session (FLW-S6) is checked with the full command before its push, as a task's.
- CHK-R8: **The session runs it first.** `TASK.md`, and the upkeep and impact prompts, say the project's full checks, slow suites included, before `done`, naming the command, and why: the session fixes failures with the context it has; the verdict is the loop's run, or the pass it reuses (CHK-D6). A task's and a correction's sessions run it through `nbs-director full-check`, once, on their final commit (CHK-D6).
- CHK-R9: **The review must have run, judged from the log** (amends DIR-R8; the rule "never answer `done` without having run the arbiter and the review skill", enforced by the loop instead of read by the model). When a task's session ends `done`, the loop reads the session's own log (`sessions/<session>`, stream-json) and requires a launch that finished, without error, of the `arbiter`, `reviewer-correctness` and `reviewer-design` agents by the session itself (a call of its `Agent` tool, never a subagent's, never text saying so). Agents run in the background: the acknowledgement of the launch proves only the start, so the log must hold the agent's `task_notification` with status `completed`; a call answered at once counts on its result without error. `reviewer-risk` stays the review skill's call (sensitive diffs only), so it isn't required. The arbiter must also have run on the review's findings: one of its finished runs starts after the last end of a finished `reviewer-correctness` or `reviewer-design` run, by their order in the log. Its run on the red tests, before the reviewers, doesn't count for that, and a review run again after a fix needs an arbiter run of its own. A finished agent continued with a message (`SendMessage`) counts as a run that starts at that message, for the reviewers and the arbiter alike; a run that failed or never ended counts for nothing. A log without that arbiter run is refused with the reason `arbiter: not run on the review's findings`. A session missing any of them fails the attempt (DIR-R11) before the full check and the push; the attempt's reason names the agents missing and what to run, and the retry's prompt lists it with the earlier attempts. The prompt of every attempt after the first, whatever ended the earlier one (a correction's attempts are counted apart: its retry included, its first attempt not), asks for the three agents again on the code as it ends, since only the new attempt's own log is judged; when the last attempt was refused for a missing review, it names the agents that were missing, or the arbiter's run on the findings. Pure judgment of the log, with unit tests; the read of the file is the loop's.

## Constraints

- The decisions are pure (which check, ready or not, retry or block, the prompt's text), with unit tests; the check runs, git and the worktree are at the boundary (`docs/conventions.md`).
- The check still runs with `spawnSync` (the loop waits, as today): CHK-D5 keeps a background check for later.
- `maxConcurrentTasks` is 1 by default (DIR-D3): no two full checks side by side today. When it goes above 1, two end-to-end stacks may collide on ports or per-copy values: CHK-D5's trigger.
- Reaches an existing VM at its next `provision-vm` (VM-R18). Its `settings.json` is the project's: setting `fullCheckCommand` (and trimming the slow suites out of `checkCommand`) is a step of the runbook "Update a VM's director".

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| CHK-Q1 | Where the full command comes from? | A `settings.json` key, `fullCheckCommand`, filled by the user when setting up the director (the runbook says how), per project. Not free text parsed from AGENTS.md, not the model's judgment. | A machine-readable line in the kit's Checks section would keep one source for people and the loop: the key could later be read from it. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q2 | A project without `fullCheckCommand`: hold, warn, or push as today? | Hold the gate (CHK-R3): nothing unchecked leaves the VM; `"true"` is the explicit opt-out. | Every running VM stops starting tasks at its next `provision-vm` until set: the runbook step is required, and `nbs start` says it. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q3 | When does a refreshed branch get its full check? | Between tasks, one branch per step, review order, before the next task starts: a few minutes per task until caught up after a move of `main`. | Too slow after many merges (24 branches x 3 min); then a background check (CHK-D5) or a check on demand before `nbs meeting prepare`. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q4 | The clean copy for every check, or only the full one? | Only the full one; the light check on refresh already runs on a detached checkout of the merged tip. | The light check sees leftovers: rare, and readiness still needs a full pass. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q5 | An environment failure (exit 75): `blocked` at once, or one retry? | `blocked` at once: a new session can't fix Docker or a service. | A transient failure blocks a task the user then unblocks by hand. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q6 | When to build the background check (CHK-D5)? | When a full check passes 10 to 15 min, or `maxConcurrentTasks` goes above 1. | Built too late: the loop waits long between tasks. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |
| CHK-Q7 | A new spec, or extend DIR? | This small spec: it touches DIR, FLW and PRM; each requirement names what it amends. | Two homes: DIR-R8 and FLW-Q10 link here. | The default (user, 2026-12-18) | Approved with the requirements and the slicing |

## Decisions
- CHK-D1 (by: me, 2026-12-15): a director task runs the project's full checks, end-to-end included, before its branch leaves the VM; the merge queue stays the gate on GitHub. Why: on GitHub the full suite may run only in the queue, and no person waits while the director runs it. ADR: none
- CHK-D2 (by: me, 2026-12-15): a factory rule for every project, enforced by the loop (a script), not by the model or a line in `goals.md`; the kit's rule for developers doesn't change. Why: a rule the model reads was skipped on 33 of 43 items; the quota rules follow the same principle (`AGENTS.md`, invariants). ADR: none
- CHK-D3 (by: me, 2026-12-18): the full suite on every run, the time cost accepted. Why: if what leaves the director can't be trusted, review becomes a mess; the time lost is worth the peace of mind, and the loop's run costs no quota. ADR: none
- CHK-D4 (by: agent, 2026-12-18, to confirm): two levels, light on refresh and full before a branch is ready. Why: with one command for everything, every done branch runs the slow suites at every move of `main` (24 branches x 3 min: over an hour of a waiting loop per merge), which buys nothing a full pass on the tip about to be reviewed doesn't. Settles FLW-Q10's open part. ADR: none
- CHK-D5 (by: agent, 2026-12-18, to confirm): the background check is designed for, not built: a check started detached, recorded with its pid and judged at a later step, as sessions are (`sessionAlive`, `judgeAttempt`), a task state `checking` between `done` and pushed. Built when CHK-Q6's trigger is met. Why: today's suites take minutes and one task runs at a time; detaching brings shared CPU and RAM with the running session and collisions between two stacks. ADR: none
- CHK-D6 (by: agent, 2026-12-26, to confirm): the loop reuses a full check the session passed on the same commit. It amends CHK-D3 (the full suite still runs on every delivered commit, but once, not in the session and again in the loop) and CHK-D2 in part (the loop still decides, on a run that a script made and recorded in the session). `nbs-director full-check`, run in the checkout or a worktree of it, runs `fullCheckCommand` in a clean copy of HEAD (CHK-R4's) and, on a pass, writes `check-passes/<commit>.json` in the director's folder. At the delivery of a task or a correction, the loop reuses a record of exactly the tip, with the same command, less than a day old; anything else runs the check. One run at a time in a checkout, by a lock: another is refused. A run that fails leaves no pass of its commit; a copy no longer at the commit when the command ends records nothing. The setting `reuseFullCheck` (default `true`) turns the reuse off. Refreshes, upkeep and impact results are checked as before (CHK-R6, R7). Why: on a managed project (2026-12-25) the same 20-minute check ran twice on the same commit for every item. What it rests on: the record is written by the factory's helper, in a folder a session is told never to write, not by a protection: the session runs as the same user as the loop. The checks a project runs on its pull request stay outside the VM's reach. ADR: none
- CHK-D7 (by: agent, 2026-12-26, to confirm): the loop runs a failed full check once more before the failure counts, whatever it checks (a task, a correction, an upkeep, an impact, a refreshed tip), and never a third time. A pass at the second run is a pass: the checks record's `note` and a line of the review copy, after the stack line, say `passed at its second run: flaky` and name the first run's log. A second failure is the failure of CHK-R5, with both logs named. Two failures get no second run: exit 75 (CHK-Q5), and the time limit, since a second run could hold the loop for another `taskHours`. The setting `fullCheckRuns` (1 or 2, default 2) turns it off with 1. Why: on a managed project (2026-12-22 to 25), four full checks failed, three on the same flaky test and one on a Docker race, none because of the work checked; each cost a new attempt of 33 to 74 minutes. The cost: a real failure takes twice the check's time to be told. What is checked stays the tip (CHK-R4): before the second run, the copy's HEAD and tracked files are put back at the tip and its untracked files removed, so a check that repairs the code, writes a snapshot or commits doesn't pass on its own change; when that can't be done, there is no second run and the first failure stands. The limits: files git ignores (dependencies, built output) and containers stay, and a second run may pass because of them; the note is what tells the reviewer to look. A stop requested during the first run doesn't prevent the second; a check killed by the stop costs no attempt and starts over at the next start. The helper `nbs-director full-check` runs the command once, as before: its session is there to read the failure. ADR: none

## Rejected alternatives
- A rule in the project's `goals.md` or the director's prompts only: skipped at the model's discretion (CHK-D2).
- One check command for everything, the slow suites included: right short term (2026-12-18, project side), too costly on refreshes (CHK-D4).
- The full suite only in a last slice of each feature (FLW-Q10's idea): every slice's branch reaches review unchecked meanwhile, against CHK-D1.
- A checker VM or worker pool now: strongest isolation and speed, heavy to build (provisioning, another push path) for suites of minutes.

## Context: practice elsewhere
Practitioner and vendor sources; no authoritative standard. They agree on gating in the agent's loop with a verdict the agent doesn't control; they differ on the full suite versus a subset before each PR.
- The agent checks itself while working, something else decides; the suite at the completion point, failures fed back, capped iterations: https://circleci.com/blog/test-hooks-ai-development, https://www.augmentcode.com/guides/how-agents-close-build-test-fix-loop, https://www.augmentcode.com/guides/ai-agent-pre-merge-verification, https://www.wwt.com/article/who-decides-when-your-ai-coding-agent-is-done
- Checks on the exact commit in a clean environment: https://thenewstack.io/merge-gate-coding-agents/
- Main always passes all tests ("Not Rocket Science Rule", bors, merge queues): https://graphite.com/blog/bors-google-tap-merge-queue, https://tylercipriani.com/blog/2022/02/17/its-still-not-rocket-science/, https://blog.janestreet.com/making-never-break-the-build-scale/
- Two-step CI, the human trade-off this replaces for unattended agents: https://mergify.com/learn/merge-queue/two-step-ci
- Tiers and sharding as suites grow: https://thenewstack.io/ai-agents-outpacing-testing/, https://playwright.dev/docs/test-sharding

## Slices
Feature flag: none

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| CHK-S1 | `fullCheckCommand`, run before the push, the gate's hold when unset, the failure's tail in the retry, the prompts | CHK-R1, R2, R3, R5, R8 | usable alone | branch `feat/full-check-before-push` | docs/reports/CHK/S1_2026-12-18-1633Z_none_chk-s1.md | in review |
| CHK-S2 | The full check in a clean worktree of the tip | CHK-R4 | usable alone | branch `feat/full-check-clean-copy` | docs/reports/CHK/S2_2026-12-18-2338Z_none_chk-s2.md | in review |
| CHK-S4 | The review required before the push, judged from the session's log | CHK-R9 | usable alone | branch `feat/review-required-before-push` | docs/reports/2026-12-18-2315Z_none_review-required.md | in review |
| CHK-S3 | Light check on refresh, full before ready (record's level, the host's readiness), upkeep and impact results fully checked | CHK-R6, R7 | usable alone | branch `feat/light-check-on-refresh` | docs/reports/CHK/S3_2026-12-19-0109Z_none_chk-s3.md | in review |

### Slicing rationale
S1 is the gate itself: after it, nothing a task delivers leaves the VM without the full suite, which is the user's rule; its refreshes still run `checkCommand` as today, so main stays as safe as before for them. S2 hardens what S1 checks (the exact tip, no leftovers) and is independent of S3. S3 brings the cost back down on refreshes and extends the full check to model-made changes; it touches the host's reading of checks records (PRM-R5), so it is the one slice with a contract on both sides. A project keeping the slow suites in `checkCommand` until S3 stays correct, only slower.

## Contracts
- `settings.json` (DIR-R1, `skills/director/lib/settings.mjs`): new key `fullCheckCommand` (S1).
- The status file (DIR-R13): a `checks` hold (S1).
- The checks record (PRM-R5, `skills/director/lib/checks-record.mjs`, read by `ops/lib/review-io.mjs` and `ops/lib/review-report-plan.mjs`): a `level` field; a record without it reads as `light` (S3).
- The full check command's exit 75 (S1), documented with the key.
- `settings.json`: `reuseFullCheck`, true or false, default `true` (CHK-D6).
- `nbs-director full-check` (CHK-D6): no argument. Exit: the command's own status; 1 when it was cut off, could not run, or left its copy at another commit; 2 when nothing ran (usage, settings, no project, another run in this checkout). A project can't be named `full-check` for the launcher `nbs-director <project>`.
- `~/director/<project>/check-passes/<commit>.json` (CHK-D6): `{"commit", "commandHash" (SHA-256 of the command's text), "at" (ISO time of the check's end), "seconds"}`, written by the helper, read by the loop, never committed, removed at a delivery once a day old.
- The checks record: an optional `note`, `full check: reused the pass of <time>` (CHK-D6); the host's reader ignores it.
- `settings.json`: `fullCheckRuns`, 1 or 2, default 2 (CHK-D7).
- After a second run (CHK-D7): its log is `<session>.check.2.log`, beside the first's `<session>.check.log`, and is the checks record's `log`; the record's `note` is `full check: passed at its second run: flaky (the first run's log: <path>)`, or `full check: failed at both its runs (logs: <path>, then <path>)` on a `fail`; the attempt's `check` in the task file gains `firstLog`. The review copy (`reviews/<id>.md`) holds the flaky note as a paragraph after its stack line, as long as the tip is the one checked.

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| CHK-R1 | integration | a done task with a failing full check isn't pushed and its attempt fails; passing, pushed (`director-loop.integration.mjs`, as DIR-R8's) |
| CHK-R2 | unit | the key's parsing, its default and refusals (`settings.test.mjs`) |
| CHK-R3 | unit, integration | the gate's `checks` hold when unset, none with `"true"`; nothing starts, said once |
| CHK-R4 | integration | the check sees a file only the session's checkout has: absent in the clean copy; the worktree removed after |
| CHK-R5 | unit | the retry prompt carries the command, the log path, the bounded escaped tail; exit 75 blocks with the tail |
| CHK-R6 | unit, integration | a clean refresh runs the light command; a tip without a full pass isn't ready; one full check per step in review order |
| CHK-R7 | integration | an upkeep result checked with the full command before its push |
| CHK-R8 | unit | the prompts name the full command |
| CHK-R9 | unit, integration | the log's launches found (answered, the session's own, not text); an arbiter run only before the last reviewer's end refused; a done session missing agents or that run fails before the check and the push, the retry prompt names them; every retry's prompt asks for the reviews again, the first attempt's doesn't (`review-ran.test.mjs`, `corrections.test.mjs`, `director-loop.integration.mjs`) |
| CHK-D6 | unit, integration | a pass counts for its commit and command, under a day; a commit after it, another command, an unreadable or old record, or the setting off runs the check; the helper's clean copy, record, lock and exit status (`check-passes.test.mjs`, `director-full-check.integration.mjs`, `director-loop.integration.mjs`) |
| CHK-D7 | unit, integration | a failed check runs again in the same copy, put back at the tip; a pass delivers in the same attempt, said flaky in the record and the review copy until the tip moves; a second failure names both logs; no second run on 75, a timeout, `fullCheckRuns` 1 or a copy that can't be put back; refreshed tips, upkeep and impact alike (`full-check.test.mjs`, `settings.test.mjs`, `director-loop.integration.mjs`) |

## Closing
