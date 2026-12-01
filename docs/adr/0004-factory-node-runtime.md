# ADR-0004: The factory runs on its own root-owned Node, outside any PATH

- **Status:** accepted
- **Date:** 2026-12-02
- **Related:** spec `docs/specs/HOST-host-install.md` (HOST-Q1, HOST-R13, HOST-D5), ADR-0002

## Context
The factory's code is Node (ADR-0002). On the host, it runs as root (`install-host`, `add-project`, through `sudo`) and as `factory` (the `pre-receive` hook on every push from a VM, later the hourly service). The user's own Node lives in their home folder through mise, which other accounts cannot enter, and root should not run a binary another account can change. The user's desktop setup (dotfiles with chezmoi, mise) must stay independent of the factory and still be able to run the install automatically.

## Decision
- `install-host` downloads the official Node release for the pinned version, checks it against the SHA-256 pinned per architecture in `config/defaults.json`, and unpacks it root-owned in `/opt/nbs/node-v<version>-linux-<arch>/`. `/opt/nbs/node` is a symlink to the current release.
- The factory's code calls `/opt/nbs/node/bin/node` by absolute path (hook shebang, later systemd units). It is never added to a `PATH`, a shell profile or `/usr/bin`, and the scripts never touch the user's Node setup.
- The first `install-host` runs with the user's own Node (`sudo "$(mise which node)" ops/install-host.mjs`); every run is non-interactive, so a dotfiles script can call it.

## Alternatives considered
- **Ubuntu's `nodejs` package:** kept up to date by apt, but Node 18, which no longer gets security fixes from the Node project.
- **NodeSource apt repo:** recent and updated by apt, but a third-party package source that root trusts on every upgrade.
- **mise for `factory`, and root running the user's mise Node:** mise to install and update for an account without a shell, and a new machine would need the user's mise setup before the factory can be installed.

## Consequences
- One runtime that root, `factory` and the user can run, and only root can change.
- Upgrading is a config change (version and checksums) and a new `install-host` run; the previous release stays on disk for rollback.
- Security updates of the factory's Node are not automatic: they wait for a version bump in the config.
