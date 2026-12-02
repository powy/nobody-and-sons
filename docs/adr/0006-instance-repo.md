# ADR-0006: Installation data lives in one private instance repo, written only by the user

- **Status:** accepted
- **Date:** 2026-12-02
- **Related:** INST-D1, INST-D2 ([spec](../specs/INST-instance-repo.md)); supersedes the host file location in ADR-0002 and the archive push in `design.md` ("Archive and backup")

## Context
Until now, each host's settings (`config/hosts/<host>.json`: projects, VM sizes, libvirt pool) sat in this repo, next to the engine's code. The design also planned the orchestration archive (director state, meeting reports, logs, review queue) in a dedicated private repo, pushed every hour by the `factory` account.

This mixes the engine with what one installation runs: adding a project to the user's machine would be a PR on the engine. And a second repo, written by `factory`, is one more place to follow.

The host settings are read by root (`sudo install-host`, `sudo add-project`), which acts on them: it creates repos and sets the remotes the code is backed up to. Whoever can change them can steer root. `factory` is the account closest to the VMs: it runs the `pre-receive` hook on every push from a VM.

## Decision
- The installation's data lives in **one private repo, the instance repo**: `config/hosts/<host>.json` for the settings, and from step 6 on `archive/` and `index/` for the orchestration archive. The engine repo keeps only `config/defaults.json`.
- **Only the user writes to it.** `factory` has no credential for it. `factory` still writes the archive locally (`/srv/nbs/archive`, `/srv/nbs/index`); a job running as the user copies it into the instance repo, commits only those folders and pushes.
- Root reads only `config/`, from the user's checkout. The scripts find it with `--instance` or `/etc/nbs/instance.json` (root-owned), and refuse a checkout that `factory` owns or can write to.

## Alternatives considered
- **Settings in `/etc/nbs`, root only:** strictest, but not versioned, and away from the discussions that lead to them.
- **Settings in `/srv/nbs`, next to the archive:** `factory` can write there, so a compromised VM could reach root through them.
- **Two repos, settings written by the user and archive pushed by `factory`:** safe, but two repos to follow.
- **One repo, with `factory` pushing to an `archive` branch:** `factory`'s token could also push `main`; branch protection on a private repo needs GitHub Pro.

## Consequences
- Adding a project is a commit in the instance repo, not a PR on the engine.
- The discussions (meeting reports, proposals) and the settings they lead to are in the same repo.
- Root trusts the instance checkout as much as the engine checkout, which it already runs: both are writable by the user, neither by `factory`.
- The archive push runs as the user: it needs a credential that works without the user present (step 6, INST-Q4) and a user timer that runs when nobody is logged in.
- A new host needs the instance repo cloned before `install-host`.
