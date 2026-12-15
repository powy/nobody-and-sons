# feat(director): run an upkeep session when a refresh conflicts or fails its check

- **Task ID:** 2026-12-15-1300Z_upkeep-session
- **Spec / slice:** [docs/specs/FLW-follow-main-and-corrections.md](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S3
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
FLW-S3 (FLW-R5, R6): S2's refresh marked a branch as soon as its merge conflicted or its check failed. Now one small session on the upkeep role's model (sonnet, medium) tries to resolve it first; only what it can't resolve is marked, with its question.

## Decisions made during the work
- FLW-D18 (approved with the tests): one session per pair of tips; in the checkout, at the merge; the loop holds while it runs; the other refreshes go first; a closed gate leaves it due without repeating the merge or the check.
- The upkeep is recorded as due before it starts, so the gate's wait, a restart, or another branch's refresh never repeats a merge and a check: a pending session is a state of the task, like the mark.
- Its state is written before its session starts: a loop that dies in between finds the checkout held, never starts a second session in it.
- What the session leaves is pushed only as a finished merge holding both tips, checked again. A resolution carries content, so the pushed tip becomes the work tip (FLW-D12's known limit), and the host's open-PR follow holds it for `nbs pr` (FLW-D15).

## Findings
- The quota gate reads the newest session log and probes only without fresh data: the approved gate test first closed it through the probe alone, which never ran. Changed with the user's approval (its setup only).
- The first name of the answer file, `tasks/<id>.upkeep.json`, was read by every reader of the task files (the loop's and the host's): a model writing prose there stopped the loop at each start. Any `*.outcome.json` is skipped, so the answer is `tasks/<id>.upkeep.outcome.json`.
- A branch merged on GitHub while its session ran would have received the resolution as its work tip and never counted as merged: the mailbox is fetched before the push, and such a branch ends with nothing pushed.

## Open points
- A stricter check of the session's result (parents' order, no third branch, local branches untouched) is in the backlog.
- Tests not written: the loop restarting while a session runs; a dry run with an upkeep due.
- Reaching the VMs: `provision-vm` brings `lib/upkeep.mjs` and the new loop.

## Verification
Unit tests (1619), typecheck, and the director's integration tests (loop, gate, flags) with the host's review report pass. Review: two blocking findings accepted and fixed (the answer file read as a task; a branch merged meanwhile), twelve minor ones fixed or recorded.
