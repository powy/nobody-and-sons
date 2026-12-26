# fix(disk): prune the unused build cache between tasks, down to 2 GB

- **Task ID:** 2026-12-26-1629Z_none_build-cache-cap
- **Spec / slice:** docs/specs/DSK-vm-disk-safety.md, DSK-R1, DSK-D5 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 11 of 59 on fix/retry-reruns-reviews, base feat/flaky-check-rerun
- **Feature flag:** none

## Context
On a managed project on 2026-12-25, the director's cleanup between tasks freed nothing all day and the director paused twice on the disk's floor. The same prune with `-a`, run by hand, freed gigabytes.

The cleanup now runs `docker builder prune -f -a` with the size flag the installed Docker has, and keeps the newest 2 GB instead of 5 (DSK-R1, DSK-D5). The image prune is unchanged: it never takes a tagged image. The loop's log still says what was freed, and the dry run prints the commands as they would run.

The cap counts the entries no image shares. The base image's own cap for the Docker daemon stays at 5 GB.

## Decisions made during the work
- To confirm: the base image's `daemon.json` keeps its 5 GB cap. It bounds the cache while a task runs, and it reaches only new images. Alternative: 2 GB there too (`BUILD_CACHE_CAP` in `ops/lib/base-image-content.mjs`). Recorded in DSK-D5.
- To confirm: "under the cap" is read as Docker counts it, without the entries an image shares. Alternative: also remove unused tagged images, which DSK-D3 forbids. Recorded in DSK-R1.
- To confirm: the check on a real, filled Docker is the trial below, not a test in the suite. A test would write gigabytes and prune the VM's own cache at each full check. Alternative: a test-host test.
- The 2 GB cap and `-a` are the owner's decision of 2026-12-25 (DSK-D5).

## Findings
Tried on Docker 29.1.3, with buildx 0.30.1 and with Docker's own older prune.

- The loop's own commands on a cache filled above the cap, with an unused tagged image beside it. `docker system df` before and after:

  ```
  before   Images        1   0   2.437GB   2.43GB (99%)
           Build Cache  11   0   4.853GB   4.846GB
  log      docker image prune: freed 0B
           docker builder prune: freed 3.646GB
  after    Images        1   0   606.9MB   600MB (98%)
           Build Cache   4   0   1.207GB   1.207GB
  ```

  The tagged image was still there and still ran. This shows the 2 GB cap at work. It does not show the effect of `-a`: the cache was already under the old 5 GB.
- What `-a` adds, seen in smaller trials: without it, Docker skips the images of Dockerfile frontends (45 MB for `docker/dockerfile:1`, kept even with a cap of 10 MB) and the entries an image shares (67 MB kept with no cap at all). With it, both went.
- On ordinary layers that no image shares, the prune with and without `-a` went under the cap alike.
- With `--keep-storage`, the flag of a Docker without buildx, `-a` and a cap of 200 MB took a cache of 327 MB to 167 MB.

## Open points
- The managed project's case was not reproduced. If most of its cache is shared with tagged images, the cleanup can still free little: with `-a` and a cap of 10 MB, 207 MB of shared entries stayed, since they don't count. The loop's log there will tell after its next `provision-vm`.
- The freed bytes in the log are Docker's total and can overstate the disk gained, because they include entries an image still holds. The disk hold (DSK-R2) is not affected: it measures the free space itself.
- A project whose active cache is above 2 GB rebuilds more between tasks.
- An intermittent test, not touched here: `DIR-D21: a clean worktree left off the task's branch, its commit on another branch…` failed once in three runs of its suite, at the stop, with `the session <pid> doesn't lead its process group: not signalled` (`interrupt` in `skills/director/director-loop.mjs`). It then passed four times alone. The cause was not looked for.

## How to check
- `node --test skills/director/lib/disk.test.mjs`
- `node --test --test-name-pattern="DSK-R1|dry run" skills/director/director-loop.integration.mjs`
- On a VM whose build cache is above 2 GB, with no task running: `docker system df`, then `docker builder prune -f -a --max-used-space 2GB` (`--keep-storage` without buildx), then `docker system df` again.

## Verification
- Typecheck and commit titles clean. Unit tests: 1839 passed, 1 skipped. Integration tests: 882 passed; the hourly copy's, run alone, 16 passed. A second full run had one failure, the intermittent test under Open points; its part of the suite passed when run again. The suites ran in parallel parts, not as the one command of the loop. No test-host test was run: none covers this cleanup.
- Red-test gate: two unit and two integration tests failed on the missing `-a` and the old cap; the arbiter approved them. The dry run's assertion was added after, on its suggestion.
- Review, one round: reviewer-correctness, no finding; reviewer-design and reviewer-risk, one minor finding each. The reason given for `-a` was incomplete: tried, then corrected. The overstated total in the log is an open point. The arbiter found nothing that blocks the delivery.
