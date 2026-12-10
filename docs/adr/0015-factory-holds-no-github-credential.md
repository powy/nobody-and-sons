# ADR-0015: `factory` holds no GitHub credential; the user's own account brings `main` in and pushes the backup

- **Status:** accepted (user, 2026-12-09; the principle decided by the user on 2026-12-07; the mechanism below written unattended by the director and chosen by the user on 2026-12-08, as recommended; no unattended push, user, 2026-12-08: [PRM](../specs/PRM-pr-and-meetings.md) PRM-D4, D9)
- **Date:** 2026-12-07
- **Related:** supersedes [ADR-0003](0003-factory-reads-the-project-repo.md); `docs/design.md` ("Git flow and security"); goal 4 of the director's goals (`nbs pr` and the meeting job); specs HOST (HOST-D4), HRLY (the backup push), CMD (`nbs project init`)

## Context
ADR-0003 gave `factory`, the account the VMs log in as, two GitHub tokens per project: one to fetch `main` from the private project repo, one to push the backup repo. It accepted a trade-off: the invariant "VMs never hold a GitHub credential" then rests on `git-shell`, the per-key forced commands and Git. The user has decided (2026-12-07) that `factory` holds no GitHub credential at all.

Two jobs lose their credential:
- **Bringing `main` in after a merge**, so the agents start from the current `main`. ADR-0003 rejected the user doing it because the user would need a write path into the mailbox and the `pre-receive` hook an exception for `main`.
- **The backup push** of the mailbox to `<project>-nbs-backup` (hourly, by `factory`).

Moving refs between accounts must not move trust: ADR-0010 and ADR-0006 already say root never reads configuration from a folder `factory` can write. The same holds for the user: a git process run as the user inside the mailbox reads the mailbox's `config`, which `factory` owns (`core.hooksPath`, `remote.*.receivepack`, `core.sshCommand`, `credential.helper`, `include.path`, a remote repointed at the project repo), so it would run `factory`'s commands with the user's GitHub credentials. And `factory` must not read the user's checkout: its working tree may hold `.env` files or tokens, which a VM getting through `factory` would then reach.

`git bundle` carries refs and objects as one plain file, with no config and no hooks: checked with Git 2.43.0 on 2026-12-07, a bundle written from a repo whose config sets `core.hooksPath` is fetched into another repo as data only, and a fetch from a bundle into a bare repo runs no `pre-receive` hook (hooks run only for a push) and, without `+`, refuses a non-fast-forward.

## Decision
- `factory` holds no GitHub credential. The tokens go: **revoked on GitHub first**, then `/etc/nbs/tokens/` and its files removed; `add-project` no longer prints the token steps nor stops on missing tokens, and removes from existing mailboxes the keys that used them (`remote.origin.*`, `remote.backup.*`, the `credential.https://github.com.helper`); `nbs project init` drops its manual stop; the hourly service drops its backup push. The mailbox has no remote.
- **Rule: no process of the user or of root runs git inside the mailbox, and `factory` never reads the user's checkout.** Refs cross between them only as bundles, through two folders per project with one writer each (paths in `layout.mjs`): `<workspace>/drop/`, the user's, readable by group `factory`, for `main.bundle` (user → `factory`); and `development-buffer-drop/`, `factory`'s, readable by group `factory`, for `branches.bundle` (`factory` → user). Neither account ever writes the other's folder.
- **`main` comes in from GitHub's `main`, through the user:** `nbs pr`'s way back (as the user) fetches GitHub into the user's checkout, checks `refs/remotes/origin/main` against `git ls-remote origin refs/heads/main`, writes `git bundle create <drop>/main.bundle refs/remotes/origin/main`, then has `factory` take it: `sudo -u factory` running a root-owned wrapper (`cd /`, then `git --git-dir=<mailbox> fetch <drop>/main.bundle refs/remotes/origin/main:refs/heads/main`, fast-forward only; as built, PRM-D11: git 2.43 does not check a bundle's objects on fetch, so the wrapper indexes the pack with `index-pack --strict`, then moves `main` with `update-ref` after an ancestry check), allowed by a narrow sudoers rule for the wrappers only, asking the user's password (they run only from `nbs pr` and `nbs meeting push`; never `(factory) NOPASSWD: git`; the meeting job's unattended runs don't use them, PRM-D8, by: agent, to confirm). The wrappers take only a project name, checked against the gate's pattern (`^[a-z][a-z0-9-]*$`) and the declared projects, and build every path from the root-owned configuration and `layout.mjs`, never from their arguments or the environment. Only `nbs pr` run by the user does this; the meeting job does not move `main`.
- **Branches reach the user on demand:** a second wrapper (same sudoers rule) has `factory` write `git --git-dir=<mailbox> bundle create <development-buffer-drop>/branches.bundle --all`, only when `nbs pr` or `nbs meeting push` asks for it (PRM-D8) (never hourly: a full bundle each hour would cost disk and time for nothing). The user's side fetches it into a staging bare repo the user owns, with `transfer.fsckObjects=true` (the user's git still parses pack data `factory` made: every object is checked); `nbs pr` takes a branch from there into the checkout.
- **The backup push, by the user, never from the mailbox:** the meeting job prepares it; the push runs when the user runs it (PRM-D4, D8), which refreshes the staging repo as above (`+refs/heads/*` and `+refs/tags/*`) and pushes from there to the backup repo's URL taken from the user's own config (never a remote read from the mailbox), `--all --tags`, never `--mirror`. The backup repo's own non-fast-forward refusal makes a history rewrite on the mailbox side fail loudly.
- No push runs without the user (user, 2026-12-08: "the meeting job prepares; the user pushes"): no credential usable without a person is needed; a push failure is written in the meeting report.

- **A new project's first `main`:** `add-project` no longer fetches it from GitHub; `nbs project init` stops before creating the VM and asks the user to run `nbs pr <project> --sync`, which brings `main` in as above.
- ADR-0010's ownership rule gains one exception: `factory` reads (never writes) the user's `<workspace>/drop/`.

## Alternatives considered
- **Keep ADR-0003's tokens:** rejected by the user.
- **The user pushes `main` into the mailbox** (the user's own wording on 2026-12-07: "pushes it on to the mailbox"; an SSH key of the user's with its own forced command, or a hook exception for `main`): a write path for the user into the most sensitive piece and an exception in the hook; replaced here by the bundle fetch, which keeps what the user decided (no credential in `factory`, `main` through the user's account); the user chose the bundle fetch on 2026-12-08.
- **`factory` fetching `main` straight from the user's checkout:** `factory` would read the checkout (its secrets), and the checkout's local `main` may hold unpushed commits; the bundle carries only GitHub's `main`.
- **The user pushing the backup from the mailbox** (`git --git-dir=<mailbox> push`): runs the user's git, with the user's credentials, on `factory`'s config (above).
- **A separate account (`nbs-sync`) holding the tokens** (ADR-0003's escape hatch): still a GitHub credential on the host outside the user's account.

## Consequences
- A compromised `factory` (or a VM escaping through it) can't read or write anything on GitHub.
- `main` reaches the VMs only when the user runs `nbs pr`'s way back: between a merge on GitHub and that run, the agents start from the older `main`.
- The backup is as old as the user's last push (no fixed meeting time, ADR-0016) instead of an hour.
- Two drop folders and one staging bare repo per project, two root-owned wrappers and one narrow sudoers rule.
- The existing note asking the user to add the mailbox to `safe.directory` (for `git fetch factory` in the checkout, `add-project`) is the same kind of trust: the bundle path replaces it (`nbs pr` reads branches from a bundle too).
- The meeting job never pushes the backup by itself (user, 2026-12-08, PRM-Q2): "only the user pushes to GitHub" holds for the backup repo too.
- The specs naming the tokens change with the slices that remove them (HOST-D4, the HRLY backup push, CMD's `nbs project init`).
