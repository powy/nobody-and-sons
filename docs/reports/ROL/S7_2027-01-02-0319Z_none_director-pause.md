# feat(roles): pause the director until resume, letting what runs end

- **Task ID:** 2027-01-02-0319Z_none_director-pause
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S7
- **Ticket:** none
- **PR:** none yet · Stack: 26 of 59 on fix/retry-reruns-reviews, base fix/impact-ends-with-reason
- **Feature flag:** none

## Context
Until now the only way to hold a director was to stop it, which ends its running session. `nbs director pause <project>` lets the running sessions and checks end and be delivered. After that the loop starts nothing new until `nbs director resume <project>`: no item, correction, upkeep, impact, refresh or re-check. Branches merged on `main` are still recorded meanwhile. The director's `status.json` says `paused` and since when, and the log says it once. `nbs start` and `nbs director start` on a paused project say so, and leave the pause as it is. Both new commands have `--dry-run`. This is slice ROL-S7 (ROL-R18, ROL-D28). Pausing a single role with `--only` comes with slice ROL-S25.

## Decisions made during the work
All are recorded in ROL-D28, except the last, which is in CMD-R22.

- To confirm: the pause also holds the roadmap's fill, the builders' proof, a stack's full check, the resume of an interrupted task, and the ending of an impact that can't become ready. Alternative: hold only the six kinds of start that ROL-R18 names.
- To confirm: a pause lasts until `resume`, through a stop, a start and a restart of the VM. A stop is still answered during a pause. Alternative: `nbs start` ends the pause.
- To confirm: a correction that arrives during a pause interrupts nothing. It waits, and `correctionWaits` in the status gives the pause as the reason. Alternative: interrupt the running session at once, and start the correction only after the resume.
- To confirm: the pause's date is its request file's modification time, and a second pause keeps the first date. Alternative: write the date in the file, which a file made by hand wouldn't have.
- To confirm: the pause has its own field in the status, `paused: {since}`, and `state` still describes the quota gate. Alternative: a new `state`, which the review report would count with the quota's holds.
- To confirm: `pause` is refused when the director's files in the VM are too old to know it, with the command that updates them. The host looks for `lib/pause.mjs` among those files. Alternative: accept with a warning, and have the pause ignored.
- To confirm: a director that isn't running can be paused, and is paused from its next start; a VM that isn't running can't. Alternative: refuse both.

## Findings
- Looking for the pause at the start of a step is not enough. A step's checks, the quota gate's probe and the disk's cleanup each take minutes, so the loop looks again just before each start.
- The gate judges how old the quota data is by the event's own date, not its file's. A test that needs a probe must age the event.

## Open points
- Size: about 900 changed lines, against an aim of 360. About two thirds are tests, because each kind of start has its own.
- One commit more than the slice's plan: the fixes for what the review found.
- After a resume, the status says `paused` until the loop's next step.
- The review report of `nbs review prepare` doesn't mention a pause.
- The builders' proof counts as one running check: a pause that arrives during it lets the whole proof end.
- The loop's older function `pause()`, its sleep between two steps, now has a misleading name. It can be renamed in a change of its own.
- The commands have not been run against a real VM.

## How to check
- `node --test skills/director/lib/pause.test.mjs ops/lib/nbs-director-pause.test.mjs`: what is said of a pause, and what the host plans and refuses.
- `node --test ops/lib/nbs-director-pause.integration.mjs`: the scripts the host runs in the VM, on a scratch home.
- `node --test --test-name-pattern="^ROL-R18" skills/director/director-loop.integration.mjs`: the loop, with a test for each kind of start.
- On the host, with a VM running: `node ops/nbs.mjs director pause <project> --dry-run`, then without `--dry-run`, then `resume`.
- Read `startsHold` and `interruptionOf` in `skills/director/director-loop.mjs`, then the pause's return in `step`. They deserve the most attention: a start that doesn't ask `startsHold` would escape the pause.

## Verification
- While working: `node --test` passed on the code before the review's fixes (2113 passed, 1 skipped). After the fixes, the director's 436 unit tests and the loop's 361 integration tests passed.
- `nbs director pause`, `resume` and the dry runs of both starts were run through `ops/nbs.mjs` in a scratch copy, with scripts standing in for `virsh` and `ssh`. They did what this report says, the refusal of an older loop included.
- Red tests: the arbiter asked for three more cases, all added, and approved the tests and the change to `ops/lib/nbs-usage.test.mjs`.
- Review: one blocking finding, fixed: an upkeep or impact session could start after a pause that arrived during the gate's probe. Of the six minor ones, four were fixed. The arbiter rejected the other two: the slice's row, updated with this report, and the older name `pause()`. It added a minor one, on the builders' proof, also fixed. It then approved the fixes and their five tests. The reviewers did not read those fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran.
