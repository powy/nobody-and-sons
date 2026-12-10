# ADR-0003: `factory` reads the project repo and writes only to its backup repo

- **Status:** superseded by [ADR-0015](0015-factory-holds-no-github-credential.md) (accepted by the user, 2026-12-09)
- **Date:** 2026-12-02
- **Related:** spec `docs/specs/HOST-host-install.md` (HOST-Q3, HOST-D4), `docs/design.md` ("Git flow and security")

## Context
`design.md` has the host fetch `main` from GitHub after each merge (Git flow, point 4), so the agents start their next branch from the current `main`. The project repos are private: that fetch needs a credential. The same section limited `factory`'s token to the `*-nbs-backup` repos, which cannot read the project repo. The fetch had no owner.

GitHub's fine-grained tokens have one set of permissions for all the repos they cover: a single token cannot be read-only on one repo and read-write on another.

## Decision
- `factory` holds, per project, two fine-grained tokens on the host:
  - `/etc/nbs/tokens/<project>-project`: Contents read-only, on the project repo only. Used to fetch `main`.
  - `/etc/nbs/tokens/<project>-backup`: Contents read and write, on `<project>-nbs-backup` only. Used by the hourly backup push.
- Each file is owned by `factory`, mode 600, in `/etc/nbs/tokens` (owner root, group `factory`, mode 750). The user creates them by hand; `add-project` prints the steps.
- The bare repo's remote `origin` has its push URL disabled, so the project repo is never written from the host even by mistake.
- The tokens never leave the host. VMs only ever talk to the bare repo, as before.

## Alternatives considered
- **One token for both repos:** it would need write access on the project repo, which `factory` must never have.
- **The user brings `main` in** with their own credentials after each merge (an `nbs sync` run as the user): `factory` keeps backup-only access, but the user needs a write path into the bare repo and the `pre-receive` hook an exception for them, in the most security-sensitive piece.
- **Deploy keys** (an SSH key per repo, read-only or read-write): per-repo scope and no expiry, but two SSH keys and host aliases to manage per project. Worth reconsidering if token expiry becomes a chore.

## Consequences
- A leaked project token can read that project's code; it cannot write anywhere. A leaked backup token can write only to the backup repo.
- Two tokens per project to create and renew when they expire.
- `design.md` ("Git flow and security") now describes this access.
- Trade-off accepted: the tokens belong to `factory`, the account the VMs log in as. The invariant "VMs never hold a GitHub credential" then rests on `git-shell`, the per-key restrictions (HOST-D6) and Git itself. If that proves too thin, a separate account (e.g. `nbs-sync`) can own the tokens and do the fetch and backup push, leaving `factory` only the receive side.
