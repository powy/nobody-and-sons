# ADR-0014: The factory's own state lives in /var/lib/factory/state/

- **Status:** accepted (by the user, 2026-12-08: WS-Q3 decided, no longer provisional; the user may revisit it); its location superseded by [ADR-0023](0023-one-root-split-by-owner.md) (2026-12-09: the state moves into `exchange/state/`). Written unattended by the director, 2026-12-07.
- **Date:** 2026-12-07
- **Related:** spec WS (docs/specs/WS-workspaces.md, WS-R5, WS-D2), ADR-0010 (workspaces), ADR-0006 and INST-R5 (the instance folder), HRLY spec (the hourly service)

## Context
Today the hourly service (`factory`) writes its lock and the review index under the factory's root folder (`paths.root`, `/srv/nbs`: `hourly.lock`, `index/to-review.md`), and its sandbox allows writes there (`ReadWritePaths=<root>`). ADR-0010 removes that root: each project's mailbox and logs move into its workspace, and the running factory's folder (`nobody-and-sons-instance/`) must hold nothing `factory` can write (INST-R5). The lock and the index belong to no project, so they need a place of their own that `factory` owns and the user can read.

`factory`'s home, `/var/lib/factory/`, also holds `.ssh/authorized_keys`, whose forced commands are the gate's boundary, and `vm-keys/`. A sandbox that lets the hourly service write the whole home would let a compromised service (it handles data the VMs supplied) add a key line without the forced command.

## Decision
- The factory's state goes to `/var/lib/factory/state/` (owner `factory`, group `factory`, 750): `hourly.lock` and `index/to-review.md`. The user reads it through group `factory`.
- The hourly service's `ReadWritePaths=` lists that folder and each project's mailbox and logs folder only; never `/var/lib/factory` itself, `.ssh/` or `vm-keys/`.
- `install-host` creates it under the new layout, instead of `<paths.root>/{archive,index}`.

## Alternatives considered
- The top of `/var/lib/factory/`: simplest, but the sandbox would then reach `authorized_keys` (above).
- A folder under the workspaces root (e.g. `<root>/nobody-and-sons-state/`): next to everything else, but the root is the user's and must not be writable by `factory` (WS-R6); a `factory`-owned folder there is allowed, but it scatters `factory`'s files over two trees.
- Inside the instance folder: refused by INST-R5.

## Consequences
- design.md's "Archive and backup" names this folder once the ADR is accepted (WS-R12).
- The instance repo's copy job (INST-R6) reads the index from there.
- One more path in `layout.mjs`; the UI and `nbs` read the index from there.
