# feat(checks): ask for a project's big tests now with nbs director suite

- **Task ID:** 2027-01-02-1043Z_none_suite-on-request
- **Spec / slice:** none (amends docs/specs/CHK-full-checks.md, CHK-R2)
- **Ticket:** none
- **PR:** none yet · Stack: 32 of 59 on fix/retry-reruns-reviews, base feat/suite-failure-located
- **Feature flag:** none (the command refuses a project without the setting `suiteCommand`)

## Context
A project's big tests (`suiteCommand`) ran only when the director's loop chose to, and never with `suiteWhen` at `asked`. `nbs director suite <project> [<branch>]` now asks for them: on a branch's stack up to it, or on every stack whose top lacks a pass.

The command runs `nbs-director suite` in the project's VM, which prints the stacks and writes a request in the director's folder. The loop runs what is asked once the running session ends and before any new item, whatever `suiteWhen` says, with the stack's full check first when that is missing. `--dry-run` prints the stacks and writes nothing. A project without a `suiteCommand` is refused with the line to set, and so is a branch the director doesn't know. The status file says which requests are open and what waits or runs for them.

A branch whose big tests failed is run again when asked for, so a repaired setting no longer means deleting records by hand.

Requirement CHK-R2, decision CHK-D12, command CMD-R23.

## Decisions made during the work
All are in CHK-D12.
- To confirm: a tip that failed before the request is run again. CHK-D10 never does it by itself; the alternative was to leave it out of "every stack that lacks a pass".
- To confirm: a top that passed speaks for its stack. A branch below it that had failed is run again only when asked for by name.
- To confirm: each request is a file of its own, removed once the results judged since answer it. The alternative, one file as for the builders' proof, would let a second request erase the first.
- To confirm: a branch never delivered is refused, since it has no pushed tip to test. A delivered one being corrected is accepted, and waits.
- To confirm: a request for a branch that is merged, or whose task is blocked, ends with its reason in the log. Kept, it could stay for days.
- To confirm: with several builders and no proof that had the big tests beside, nothing new starts until the running sessions end.
- To confirm: a correction, a refresh, an interrupted task that goes on and a builders' proof keep their place before a request.
- To confirm: a full check that can't be run or judged puts the request off for an hour, or until that check passes, so that no item waits for it.

## Findings
- A failed `git for-each-ref` looked like a mailbox without branches. That was harmless while the queue was rebuilt at each step; it would have removed a request as answered.

## Open points
- The check that a VM runs and can be reached is now written in five host commands (`approve-spec`, `correct`, `send`, `prove-builders`, `suite`). One shared helper is a change of its own.
- `director-gate.mjs`, `director-prove-builders.mjs` and `director-full-check.mjs` keep their own copy of `readIfPresent`, now in `lib/files.mjs`.
- When the first of two stacks asked for can't be started, an item may start before the second is tried.
- The glossary lacks a word for a request for the big tests.
- Size: about 1,130 added lines before this report, for an aim of 240. 636 are tests, and about 70 are code moved from the loop. The rest beyond the aim is the command on its two sides and the ways a request can wait or end.
- Commits: three more than planned: the move of the code that reads the stacks, which the VM's command needs too; the documents; the corrections of the review.

## How to check
1. `node --test skills/director/lib/suite-request.test.mjs ops/lib/director-suite-plan.test.ts`
2. `node --test skills/director/director-suite.integration.mjs ops/lib/director-suite.integration.mjs` runs the command on both sides, with a scratch home for the VM.
3. `node --test --test-name-pattern=CHK-D12 skills/director/director-loop.integration.mjs` runs the loop on scratch projects with stub sessions.
4. On the host, after `provision-vm` and with `suiteCommand` set: `node ops/nbs.mjs director suite <name> --dry-run`, then without `--dry-run`, and read `suiteRequests` and `suite` in `~/director/<name>/status.json` in the VM.

## Verification
- Red-test gate: the arbiter asked for four changes, then approved the tests.
- Review, one round: no blocking finding. Of nine minor ones, the arbiter accepted eight: seven fixed, one left as an open point. It rejected one as out of scope, and approved the tests of the fixes, seen failing first. No reviewer read the fixes.
- On the final code: 2186 unit tests passed, the typecheck passed, the loop's 414 integration tests passed, and so did the 25 of the commands.
- The command was not run against a real VM, and no test-host test was run: none covers it.
- The full check, integration suites included, runs on the branch's last commit.
