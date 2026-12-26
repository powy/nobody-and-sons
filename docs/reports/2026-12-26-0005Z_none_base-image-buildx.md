# build(image): docker-buildx in the base image

- **Task ID:** 2026-12-26-0005Z_none_base-image-buildx
- **Spec / slice:** none (standalone task; it touches IMG-R6 and IMG-R13 of docs/specs/IMG-base-image.md)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 2 on build/base-image-buildx, base main
- **Feature flag:** none

## Context
The base image installs Ubuntu's `docker-buildx` with Docker's other packages. `docker.io` does not pull it in, and without it `docker build` falls back to Docker's deprecated legacy builder; on a managed project (2026-12-22) that builder raced with an install and made the first full check fail. With the package, `docker build` uses BuildKit.

The image build asks the agent's docker for buildx's version, fails with a plain reason when there is none, and names it in its proof line (`docker-buildx=<version>`), which the image's manifest keeps as `buildResult`. IMG-R6 and IMG-R13 name the package and the check. Only VMs made from a new image get it.

## Decisions made during the work
- To confirm: a missing buildx fails the image build, rather than only being left out of the proof line. Why: IMG-R13 wants the tools proved, and the fallback to the legacy builder is silent. If wrong: drop the check in `guestBuildScript`. Recorded in the agent-log.
- To confirm: the IMG spec's IMG-R6 (package list) and IMG-R13 (what the build proves) name buildx, since they would otherwise no longer match the image. If wrong: revert the two lines. Recorded in the agent-log.
- To confirm: the version is Ubuntu's, reported and not pinned, as for `docker.io` and `docker-compose-v2` (IMG-Q2: security upgrades, no third-party source). The alternative is a pinned release binary, like mise. Recorded in the agent-log.

## Findings
- With buildx installed, `docker builder prune` is buildx's own command. The director's cleanup between tasks (DSK-R1) keeps working: its help lists `--max-used-space`, the flag the loop looks for, and it ends with the `Total:` line the loop reads. Tried with the 0.30.1 package on Docker 29.1.3.
- Building an image with buildx writes a `buildx/` state folder in the user's Docker config folder; asking for the version writes nothing, so the check leaves nothing in the image's home.

## Open points
- No complete image build has run with this change. `ops/lib/host-copy.testhost.mjs`, the test that builds one, stops at its first install step in the dev VM: `install-host` refuses a host whose sshd is shared and started by `ssh.socket` (LNX-R4). This is the same stop as in the report of DSK-S3. The first real build settles it: its manifest's `buildResult` must hold `docker-buildx=` and a version.
- DSK-S3's report notes that the build cache cap could be read from the daemon once buildx is in the image. That is not done here.
- Existing VMs keep the legacy builder until they are rebuilt from a new image, or until `sudo apt-get install docker-buildx` is run in them.

## How to check
- `node --test ops/lib/base-image-content.test.mjs ops/lib/base-image-plan.test.mjs`
- After the next `node ops/build-base-image.mjs`: `grep docker-buildx= <pool>/nbs-base-<stamp>.json` shows the version.
- In a VM made from that image: `docker buildx version`, and `docker build` no longer prints the legacy builder's deprecation notice.

## Verification
- Full checks (typecheck, unit, commit titles, integration, hourly copy): all pass; 1709 unit tests pass and 1 is skipped, 745 and 16 integration tests pass.
- The generated script's own install line, account line and buildx line, run in an `ubuntu:24.04` container: every package installs, the check answers `docker-buildx=0.30.1`; with the package removed, the same line fails with `NBS-BUILD-FAILED the agent's docker has no buildx (package docker-buildx)`.
- Test host: `host-copy.testhost.mjs` ran: 1 pass, 1 fail (`install-host`'s refusal, see Open points), 38 skipped after it.
- Red-test gate: the four new tests failed for the missing package and check; the arbiter approved them with no required change. Its optional assertion (the version is read after the agent's account exists) was added.
- Review, one round (small diff): reviewer-correctness, no finding; reviewer-design, one minor finding (IMG-R13 did not name the new check), fixed. No blocking finding, none rejected.
