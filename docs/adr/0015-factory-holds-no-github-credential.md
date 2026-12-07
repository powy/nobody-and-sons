# ADR-0015: `factory` holds no GitHub credential; the user's own account brings `main` in and pushes the backup

- **Status:** proposed (the principle decided by the user on 2026-12-07; the mechanism below written unattended by the director, to confirm)
- **Date:** 2026-12-07
- **Related:** supersedes [ADR-0003](0003-factory-reads-the-project-repo.md) once accepted; `docs/design.md` ("Git flow and security"); goal 4 of the director's goals (`nbs pr` and the meeting job); specs HOST (HOST-D4), HRLY (the backup push), CMD (`nbs project init`)

## Context
ADR-0003 gave `factory`, the account the VMs log in as, two GitHub tokens per project: one to fetch `main` from the private project repo, one to push the backup repo. It accepted a trade-off: the invariant "VMs never hold a GitHub credential" then rests on `git-shell`, the per-key forced commands and Git. The user has decided (2026-12-07) that `factory` holds no GitHub credential at all.

Two jobs lose their credential:
- **Bringing `main` in after a merge**, so the agents start from the current `main`. ADR-0003 rejected the user doing it because the user would need a write path into the mailbox and the `pre-receive` hook an exception for `main`.
- **The backup push** of the mailbox to `<project>-nbs-backup` (hourly, by `factory`).

Two facts make the first job simple, checked with Git 2.43 on 2026-12-07:
- A fetch *into* a bare repo writes its refs directly: the `pre-receive` hook does not run (it runs only for a push). A fetch whose refspec has no `+` refuses a non-fast-forward.
- A push *from* a repo the pushing user can only read works (`git push <url> --all` writes nothing in the source repo).

## Decision
- `factory` holds no GitHub credential. `/etc/nbs/tokens/` and the two token files per project go away: `add-project` no longer prints the token steps nor stops on missing tokens, `nbs project init` drops its manual stop, the hourly service drops its backup push.
- **`main` comes in through the user's checkout.** `nbs pr`'s way back after a merge (as the user): fetch `main` from GitHub into the user's checkout with the user's own credentials, then have `factory` take it into the mailbox with `sudo -u factory git --git-dir=<mailbox> fetch <user's checkout> main:main`: fast-forward only (no `+`), no hook involved, `factory` only reads the user's checkout. The VMs still can't push `main` (the hook is unchanged).
- **The backup push runs with the meeting job, under the user's account**: `git --git-dir=<mailbox> push <project>-nbs-backup --all --tags` (never `--mirror`), twice a day instead of hourly. A better backup system comes later (design.md, "Archive and backup").
- The bare repo's `origin` remote (GitHub) is removed from the mailbox: nothing on the host's `factory` side knows a GitHub URL.

## Alternatives considered
- **Keep ADR-0003's tokens:** rejected by the user.
- **The user pushes `main` into the mailbox** (an SSH key of the user's with its own forced command, or a hook exception for the user): a write path into the most sensitive piece and an exception in the hook; the fetch above needs neither.
- **A separate account (`nbs-sync`) holding the tokens** (ADR-0003's escape hatch): still a GitHub credential on the host outside the user's account.
- **`factory` fetching from the user's checkout on its own, hourly:** it would take whatever the user's checkout has on `main`, unreviewed by the user's intent; the fetch runs only when the user runs `nbs pr`'s way back (or the meeting job, as the user).

## Consequences
- A compromised `factory` (or a VM escaping through it) can't read or write anything on GitHub.
- `main` reaches the VMs only when the user runs the way back (or the meeting job does, as the user): between a merge on GitHub and that run, the agents start from the older `main`.
- The backup is at most half a day old instead of an hour (the meeting job's cadence, ADR-0012).
- `factory` needs read access to the user's checkout (the workspace is traversable, ADR-0010; the checkout readable by group `factory` or others).
- To confirm with the user: the meeting job pushing the backup under the user's account automatically, against the invariant "only the user pushes to GitHub" (the backup repo is not the project repo; the job runs as the user, on their schedule).
- The specs naming the tokens change with the slices that remove them (HOST-D4, the HRLY backup push, CMD's `nbs project init`).
