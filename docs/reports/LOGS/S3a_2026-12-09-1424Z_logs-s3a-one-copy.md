# feat(logs): retire pull-vm-logs; nbs stop and nbs project remove start the hourly pass

- **Task ID:** 2026-12-09-1424Z_logs-s3a-one-copy
- **Spec / slice:** docs/specs/LOGS-log-retrieval.md, first half of LOGS-S3 (LOGS-D6)
- **Ticket:** none
- **PR:** to open · base: main
- **Feature flag:** none

## Context
LOGS-D6 asks for one copy mechanism with two triggers (the hourly timer, a manual call). S3 is split so the two copies never follow different rules: this half removes `pull-vm-logs`. Its two callers, `nbs stop` and `nbs project remove`, now start the hourly pass instead. S3b moves the hourly pass to staging and promotion (S2).

## Decisions made during the work
- **The "manual call" is a start of `nbs-hourly.service`, waited for (Type=oneshot).**
  - Why: it is the same engine, config and lock as the timer.
  - Rejected: running `ops/hourly.mjs --project` as factory through sudo, which would add a per-project mode and a second way to run the engine.
  - To confirm.
- **A second start when a pass is already running ("activating") or the state is unknown.** A start during a pass joins it, and that pass may have copied the project before the VM's last writes.
- **HRLY-R2 changed: a pass that finds a live lock exits 75, no longer 0.** A pass started on demand that copied nothing must never read as a copy, or `project remove` would destroy the disk. Since systemd never overlaps its own passes, only a hand run triggers it. A timer pass that meets one now shows as failed in the journal. Recorded in the HRLY spec's text.
- **The pass is refused, and never started, when:**
  - the installed engine's config doesn't declare the project. That pass would skip the project and still exit 0. The message says to run `nbs factory update`.
  - the hourly timer is held (a migration half done).
- **Without a terminal (a stop from `nbs ui`), `sudo -n` is used.** The stop reports the logs as not copied instead of waiting for a password.
  - Rejected: a sudoers rule for `systemctl start nbs-hourly.service`, which is a contract change and needs the user.
  - To confirm.
- **Cautious on failures.** `nbs project remove` stops on any failure of the pass, including another project's (PRN-D17). `nbs stop` reports the failure and goes on (CMD-F33).

## Findings
- The pass copies every declared project, so `nbs stop` now waits for all of them, possibly twice (`TimeoutStartSec=15min`). The dry run says so.
- The pass's own lines go to the journal, not to the terminal. A failure therefore points to `journalctl -u nbs-hourly.service --since <start>`.

## Open points
- A stronger check than "declared in the installed engine": the pass would write a per-project "last copied" stamp, and the caller would check it after the start. This needs a new file in the state folder.
- Unchanged from before this PR: files the receiver filters drop (`.git`, `HEAD`, …) are not listed by PRN-D17's check of what stays in the VM.
- Four test titles still say "pull-vm-logs". They are approved tests, so they are left as they are.

## Verification
Typecheck, unit (1258) and integration tests pass, and the test-host chain was run on the final code (see the PR). Review findings: the arbiter's G1 (the exit-75 change) and G2 at the red gate, then correctness review B1 and S1 to S4, all fixed.
