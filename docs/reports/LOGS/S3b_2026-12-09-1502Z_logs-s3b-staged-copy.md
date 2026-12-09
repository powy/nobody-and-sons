# feat(logs): the hourly pass copies through a staging folder and promotes each file

- **Task ID:** 2026-12-09-1502Z_logs-s3b-staged-copy
- **Spec / slice:** docs/specs/LOGS-log-retrieval.md, second half of LOGS-S3 (R4, R5, R8, R9, R10, R12, R13)
- **Ticket:** none
- **PR:** to open · base: main, after `feat/logs-promote` (S2) and `feat/logs-one-copy` (S3a)
- **Feature flag:** none (LOGS-D4)

## Context
S2's promotion code is unused on `main`. S3a retired `pull-vm-logs`, so the hourly pass is the only copy. This PR switches that copy to staging and promotion. It also carries R12's documentation, so `main` never describes `history/` the old way.

## Decisions made during the work
- **A held `incoming.lock` is a project error (exit 1), not a note** (LOGS-R8, spec text changed). Only factory's passes write the archive now, and HRLY-R2's lock keeps them apart. A copy asked for on demand (`nbs stop`, `nbs project remove`) that copied nothing must never read as one.
- **Each module is promoted right after its rsync** (`promoteStaged`), even when the rsync failed or was stopped. Leftovers of earlier passes are promoted first (`promoteAll`). This is safe because rsync writes each file in `incoming/.partial/` and renames it into staging only once whole (`--temp-dir`). A part left there by a killed receiver is said, never promoted. `--fsync` was tried and dropped: it needs rsync 3.2.4, and HRLY-D9 allows an older rsync with the security fixes backported (RHEL 9 and Debian 11 ship 3.2.3).
- **Earlier staging folders that still hold a module are further `--compare-dest` bases** (newest first, up to rsync's 20).
  - Why: a copy that can't be promoted is then staged once, not again every hour. Risk review S1: about 330 MB a day for one stuck 14 MB session file.
  - Rejected: `--exclude` of the left-staged paths (it would need every name escaped), and skipping the module's copy (it would hold back the module's other files).
- **Promotion stops at the project's share of the pass's time.** What is left stays staged, said once per folder, and the next pass promotes it first.
- **Two approved tests changed**, with the arbiter's approval, because LOGS-R1 and R4 change the requirement they pinned: the rsync options unit test (HRLY-R6), and the integration test "raw logs are never deleted or rewritten".
- **S2's staging-folder name fixed on its own branch.** It was a minute stamp, but a pass's stamp is to the second, so every real staging folder would have been ignored as a leftover.

## Findings
- With `--compare-dest`, rsync still recreates every folder of a module in the staging folder each pass. The promotion walks them and removes the empty ones. That is metadata I/O every hour, cheap at today's sizes. `--prune-empty-dirs` would avoid it, but an empty VM folder would then never appear in the archive.
- A same-length rewrite within the same second as the archive copy's time is invisible to rsync's quick check (LOGS-R2's known limit). The integration test pins a distinct time for that reason.

## Open points
- A leftover staged copy older than the archive's newer copy is promoted as a rewrite. The newer copy then goes to history and comes back with the same pass's rsync (risk review, minor 5). No bytes are lost. To treat "an earlier staged copy that is a prefix of the archive copy" as already held needs a change to S2's decision.
- S3's revert note in the spec's Slices row should name kept `.replaced/` copies (`incoming/` never empties while one is kept). Slices rows are edited by the run's docs branch, not here.
- `docs/todo.md` (line 57) still describes the old history rule: for the docs branch.
- After a power loss, a staged file not yet flushed can be empty or zeroed, with the VM's time, and get promoted. This was the same before S3. `--fsync`, once the host's minimum rsync is 3.2.4 (an install-host check), would close it.
- A file that keeps changing in the VM while its staged copy can't be promoted is staged again at each change (known limit, in HRLY-D9's note). The pass ends with 1 each time.

## Verification
- Typecheck, unit (1270) and integration tests pass.
- Test-host suite: 51 passed, 22 skipped by design, including the new end-to-end step through the service and the test VM (new, grown, rewritten, unchanged).
- Arbiter: 3 rounds on the red tests.
- Correctness and risk reviews: nothing blocking. Their should-fixes are applied in a229891. A scoped re-review found nothing blocking, and its points are applied in the commit after.
