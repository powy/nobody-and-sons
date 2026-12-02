# feat(image): apply the user's dotfiles in the base image

- **Task ID:** 2026-12-02-0900Z_image-dotfiles
- **Spec / slice:** [docs/specs/IMG-base-image.md](../../specs/IMG-base-image.md), slice IMG-S3
- **Ticket:** none
- **PR:** not opened yet · branches `feat/image-dotfiles`, with two fixes on `feat/create-vm` (stacked)
- **Feature flag:** none

## Context
The user's dotfiles (chezmoi + mise) were written with the VMs in mind; the first image didn't use them. The original manual plan (`gh auth login`, `chezmoi init <github url>`, interactive profiles) is replaced by a copy of the committed dotfiles from the host (IMG-D4).

## Decisions made during the work
- **Profiles are answered through chezmoi's config, not `--promptBool`**: `--promptBool` matches the question text, not the variable name. The build writes `~/.config/chezmoi/chezmoi.toml` with the answers first; the dotfiles' `promptBoolOnce` then finds them and asks nothing.
- **A failed dotfiles step reports the end of its output on the status disk**: the console log is root-only (IMG-D1), so without it a failure says only a line number.
- **No env-guard change** (IMG-Q7): Claude Code denies, instead of prompting, in headless runs.

## What was tried
- `chezmoi init --promptBool workstation=false,…`: fails at the first question (EOF). Reproduced on the host on a copy of the dotfiles, in a scratch home.

## Findings
- chezmoi refuses to start without `HOME`; systemd leaves it unset for root.
- The archive cloud-init writes is root-only (0600): root unpacks it, then gives it to `agent`.
- The dotfiles' install scripts exit 0 even when a tool fails; they print `STILL PENDING`, which the build now treats as a failure.
- Build time about 6 minutes; image 5.3 GiB on disk.

## Open points
- IMG-Q10: the dotfiles' `permissions.ask` list still applies in the VM (headless runs deny `git push`, `rm`…). The fix is a `factoryVm` switch in the dotfiles; the build already sets `factoryVm = true`.
- `.chezmoi.toml.tmpl.swp` is committed in the dotfiles repo, so it is in the image (harmless, chezmoi ignores it).
- Failed builds left in the pool, to delete by hand: `nbs-base-20261202T0052Z.*`, `nbs-base-20261202T0057Z.*`, `nbs-base-20261202T0101Z.*` (keep `nbs-base-20261202T0106Z.*`).

## Verification
Unit tests 145. Real build `nbs-base-20261202T0106Z.qcow2` from dotfiles commit `cb3b067`: `NBS-BUILD-OK node=24.23.0 claude-code=2.1.330 ccusage=20.1.2 chezmoi=2.74.2`, with the in-guest checks passed (`claude`, `codex` and `mise` run, no missing mise tool, `chezmoi diff` empty, no `STILL PENDING`); mise tools recorded in the manifest. Review: not yet.
