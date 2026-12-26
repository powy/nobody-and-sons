# build(cut): what the general review needs in the base image, on the host's request

- **Task ID:** 2026-12-26-0420Z_none_base-image-general-review
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S12
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 2 on build/base-image-buildx, base build/base-image-buildx
- **Feature flag:** none (the host's key `vm.generalReview`, off by default, is a lasting setting)

## Context
The general review by another model runs Codex, which runs every command through a helper program and inside a bubblewrap sandbox. The base image held Codex alone, so a review there would have answered without reading any code (CUT-R8).

With the host's key `vm.generalReview`, false by default, the next image also gets the helper program (from Codex's own release, its checksum pinned in `codex.helperSha256`), `bubblewrap`, and an AppArmor profile that allows `/usr/bin/bwrap` a user namespace. The build then proves that Codex runs a command in its sandbox, and fails if it can't. Without the key, the build script is the same to the byte. No credential is in the image: Codex is signed in by hand in each VM, as the runbook `install-factory` says.

## Decisions made during the work
- To confirm: the build proves the sandbox with a script that plays the model on the loopback, rather than with `codex sandbox` and a check left to the runbook (CUT-D26). If wrong: run `codex sandbox` in `sandboxProofLines` instead.
- To confirm: the script without the key is compared with a recorded copy of 187 lines, `ops/lib/base-image-script.fixture.sh`, as the spec's test plan asks. Its cost: every wanted change of the image rewrites that file, by hand, from the test's own inputs (the review's CUT-F9, left as it is). The alternatives are a checksum, or deleting the file once this slice is merged. Recorded in the agent-log.
- To confirm: the dev VM's host copy (`config/hosts/nbs-nobody-and-sons.json`) turns the key on, so the test-host run builds and boots an image that has it. A second image would cost that run another build. Recorded in the agent-log.
- To confirm: `bubblewrap` is Ubuntu's, reported in the build's success line and not pinned, like `docker.io` and buildx. The alternative is the binary of Codex's release. Recorded in the agent-log.
- The key is parsed apart from the VM sizes (`config.generalReview`), so no project's `vm` carries it.

## What was tried
- `codex sandbox <command>` as the proof: it works without the helper program, so it would have passed on an image whose reviews see no code.
- Asking the helper its version, the spec's fallback: it has no such option.

## Findings
- Answer to the question CUT-R8 left open: `codex sandbox` doesn't go through the helper program; `codex exec` does. Without the helper, `codex exec` tells the model "host executable was not found" and still exits 0.
- With bubblewrap but no profile, Ubuntu 24.04 stops it with `bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted`.
- The profile serves any program started with `bwrap`, not Codex alone. The agent is already root in its VM (IMG-Q4), and the boundary is the VM and the host's firewall.

## Open points
- `host-copy.testhost.mjs` has a new step (the proof in a VM booted from the image), which has not run: in the dev VM the file still stops at its first install step, `install-host` refusing a shared sshd started by `ssh.socket` (LNX-R4). The same was checked by hand instead (Verification).
- A real review, signed in, was not run: the runbook's third step checks it.
- The arm64 helper was downloaded and its checksum and file name checked; no arm64 image was built.
- The proof names a model that uses the helper (`gpt-6.2-sol`). A later Codex that no longer knows it may fail the build: the constant is in `ops/lib/codex-sandbox-proof.mjs`.

Size: about 640 changed lines against an aim of 280. The recorded script is 187 of them, the other tests about 210, the runbook 37.

One commit more than planned: the corrections of the review, `fix(cut): the sandbox's proof ends at its limit, whatever codex leaves`.

## How to check
- `node --test ops/lib/base-image-content.test.mjs ops/lib/base-image-plan.test.mjs ops/lib/config.test.mjs ops/lib/codex-sandbox-proof.integration.mjs`
- With `"vm": { "generalReview": true }` in the host file: `node ops/build-base-image.mjs`, then `grep bubblewrap= <pool>/nbs-base-<stamp>.json`.
- In a VM made from that image, from the host: `ssh nbs-<name> '/opt/nbs/node/bin/node --input-type=module - ~/.local/bin/codex' < ops/lib/codex-sandbox-proof.mjs` prints nothing and exits 0.

## Verification
- Full checks: typecheck; 1723 unit tests pass, 1 skipped; 748 and 16 integration tests pass; commit titles.
- A real image was built with the key from the branch's code: `NBS-BUILD-OK … docker-buildx=0.30.1 bubblewrap=0.9.0`, the helper's checksum in its manifest. In a VM booted from it, the proof passes, Codex answers "Not logged in", and its home holds no installation id.
- In an Ubuntu 24.04 VM with the real Codex 0.174.0, the proof fails without the helper and without the profile, each with its reason.
- Test host: `host-copy.testhost.mjs` ran: 1 pass, 1 fail (the refusal above), 39 skipped after it.
- Red-test gate: the arbiter asked for one change (the exit status checked in two failure cases), applied, and approved the tests; it also approved the test changes made with the corrections.
- Review, one round: reviewer-correctness, reviewer-design and reviewer-risk, no blocking finding, 12 distinct minor ones. The arbiter upheld all twelve: 11 fixed, one left as it is (above). It found one more in the corrections, fixed with its test. None is open as blocking.
