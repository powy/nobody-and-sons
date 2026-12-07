# feat(prune): one prune command over targets, its config section and the pool lock

- **Task ID:** 2026-12-07-0056Z_prune-tool-base-images
- **Spec / slice:** [docs/specs/PRN-pruning.md](../../specs/PRN-pruning.md), slice PRN-S1
- **Ticket:** none
- **PR:** not opened yet · base: `docs/prune-spec` (stacked on `feat/prune-base-images`, IMG-S6)
- **Feature flag:** none

## Context
IMG-S6 left `prune-base-images` and a fixed 14 GiB limit. This slice replaces both with `ops/prune.mjs` and the `prune` config section, and builds the pool lock that IMG-S6's review left open (IMG-F2).

## Decisions made during the work
- PRN-D4 (dry runs don't take the lock), PRN-D5 (`keepNewest` counts by age; images in use are kept on top), PRN-D6 (a target that can't be pruned fails the run after the others ran): taken at the red-test gate, in the spec.
- The lock follows the hourly service's scheme (link a whole temp file to the name; stale when its process, checked by boot ID and start time, is gone), with one addition the review forced: a stale lock is replaced only under a second short lock, `nbs-pool.lock.break`, after reading it again there. A `.break` left by a run that died is never removed automatically; the message names it for the user.
- A run that can't read its own boot ID or start time refuses to lock instead of writing a lock nobody could check.
- A real prune refused at the lock still writes `last.json`, marked failed with the reason (PRN-R7: each run writes its result).

## What was tried
- Rename-then-verify for the stale takeover (proposed in review): considered, not built, because restoring a fresh lock moved aside by mistake opens the same window for a third run.

## Findings
- The first stale-takeover fix still let two runs hold the lock: under `.break`, an empty name (a lock just released) read as stale and the removal hit a lock linked right after. Only a lock actually read and judged stale is removed now (round 2).
- A six-way race starting on a stale lock passed on the broken code too: the window is microseconds. The takeover step is tested directly instead; the exact interleavings of rounds 1 and 2 can't be forced without a test-only hook, so their closure rests on the arbiter's reading of the code.
- The hourly service's lock (`feat/hourly-usage`, same scheme) has the round-1 race: to fix there when the branches meet.

## Open points
Minor review findings left for later (ledger in the personal archive): the build's own prune doesn't go through the PRN-R10 guard; the lock is taken before the build's and create-vm's own checks (worse messages when virsh is missing); `/proc` hidden by `hidepid` would make another user's live lock look stale; no test of the PRN-D6 exit code; some duplication (`firstLine`, the pool path, `stateFolder`, `applyTracked` vs `applyPlan`).

## Verification
Unit 302, integration 66 green; test host 3/3 before review (rerun after the fixes pending). Review: 3 rounds, 2 blocking findings (both lock races) fixed and confirmed, none rejected.
