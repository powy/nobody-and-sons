# INST: Instance repo

Scope: instance
Status: spec approved

## Goal
Keep the engine (this repo: code, defaults, kit) separate from what an installation actually runs. Everything specific to the user's installation lives in **one private repo, the instance repo, written only by the user**: the host settings (projects, VM sizes, libvirt pool) and, from step 6 on, the orchestration archive (director state, meeting reports, logs, review queue). One repo, so the discussions and the settings they lead to are read in the same place. The `factory` account has no access to it, so nothing a VM can influence ever reaches what root reads. Decision record: [ADR-0006](../adr/0006-instance-repo.md).

## Non-goals
- Building the hourly job that pushes the archive into the instance repo: step 6 (`docs/todo.md`). This feature only sets its rules (INST-R6) so step 6 follows them.
- Creating the instance repo on GitHub: done by the user, by hand, following the runbook (INST-R7).
- Several hosts writing to one instance repo at the same time: the layout allows it (`config/hosts/<host>.json`), but nothing is built or tested for it.
- Adding the first project (picaron-website): a separate task, once this feature is merged.

## Requirements
- INST-R1: The engine repo holds no host-specific file: `config/` keeps only `defaults.json` and `README.md`. `config/hosts/` is removed, and its content (`xtortank.json`) moves to the instance repo.
- INST-R2: The four host scripts (`install-host`, `add-project`, `build-base-image`, `create-vm`) read the engine's `config/defaults.json` merged with `<instance>/config/hosts/<host>.json`. Parsing, checks and error messages are unchanged (HOST-R2), except that the host file's path in messages is the full path in the instance checkout. Replaces the file location in HOST-R2.
- INST-R3: The scripts find the instance checkout (`<instance>`) in this order: the `--instance <path>` option, then the file `/etc/nbs/instance.json` (`{"path": "<absolute path>"}`). If neither gives a path, the script stops before any change and says how to give one.
- INST-R4: `install-host --instance <path>` writes `/etc/nbs/instance.json` (owner root, mode 644) as a plan action, shown by `--dry-run`. A later run without `--instance` keeps it; a run with a different path replaces it (shown in the plan). Other scripts never write it.
- INST-R5: Before reading it, every script checks the instance checkout: an absolute path of plain segments; neither the checkout nor any of its parent folders is owned by `factory`, or writable by group `factory` or by others. If the check fails, the script stops and names the folder and the reason. The `factory` account must never be able to change a file root reads.
- INST-R6 (rules for step 6): The archive reaches the instance repo through a job that runs as the user, never as `factory`. It copies `<root>/archive/` and `<root>/index/` into `<instance>/archive/` and `<instance>/index/` without deleting anything and without copying symbolic links or files named `.git*`. It commits only those two folders, never `config/`, and pushes. `factory` holds no credential for the instance repo. Note (WS-R12, from the workspaces, ADR-0010): on a host moved to the workspaces, the sources are the readable part of each workspace's `development-logs/` and the factory's state folder (`/var/lib/factory/state/`, ADR-0014: `index/`), no longer `<root>/archive/` and `<root>/index/`; step 6 follows the layout of `ops/lib/layout.mjs`.
- INST-R7: Documentation: `config/README.md` (where the host file lives now), `docs/architecture.md`, `AGENTS.md`, and a runbook `docs/runbooks/instance-repo.md` for creating the instance repo and pointing a host at it.

## Constraints
- Node built-in modules only (ADR-0002); pure plan and thin shell (`docs/architecture.md`).
- No personal name in the engine repo (HOST-D7): the runbook says `<owner>/nbs-instance`.
- The instance checkout is trusted the same way as the engine checkout: root already runs the engine from a folder the user can write to. INST-R5 guarantees that this trust never extends to `factory`.

## Open questions
Ordered by cost of being wrong.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| INST-Q1 | How do the scripts find the instance checkout? | `--instance <path>`, otherwise `/etc/nbs/instance.json`, written by `install-host` (INST-R3, R4). Root-owned, so `factory` can't redirect it. | Alternatives: a fixed path (e.g. `/srv/nbs-instance`), or always `--instance`. Changing later touches only the lookup function. | `--instance`, then `/etc/nbs/instance.json` | Default, approved by the user with the spec (2026-12-02). |
| INST-Q2 | What if `build-base-image` or `create-vm` runs before `install-host` (no `/etc/nbs/instance.json` yet)? | They stop and ask for `--instance <path>`. Today's base image was built before any install; that build doesn't need repeating. | Running them would need `--instance` every time until `install-host` runs. Minor. | They stop and ask for `--instance` | Default, approved by the user with the spec (2026-12-02). |
| INST-Q3 | One instance repo for all of the user's hosts, or one per host? | One repo: settings in `config/hosts/<host>.json`, archive in `archive/<project>/` (a project lives on one host). Fits "one repo to follow". | With several hosts, their hourly pushes could conflict: settled in step 6 (pull, then push; each host writes only its own projects' folders). | One repo for all hosts | Default, approved by the user with the spec (2026-12-02): one repo to follow (INST-D1). |
| INST-Q4 | How does the hourly job (step 6) push without the user present? | A deploy key with write access to the instance repo only, without a passphrase, readable only by the user. Plus `loginctl enable-linger` so the user's timer runs when nobody is logged in. | If the user prefers their own key with an agent: the job fails whenever the agent is locked. Settled in step 6. | Deploy key for this repo only, plus linger; confirmed in step 6 | Default, approved by the user with the spec (2026-12-02). |
| INST-Q5 | Repo name? | `nbs-instance` (private), cloned wherever the user likes, e.g. `/scald/projects/nbs-instance`. | Only the runbook and the user's `/etc/nbs/instance.json` name it: free to change. | `nbs-instance`, private | Default, approved by the user with the spec (2026-12-02). |
| INST-Q6 | ADR-0002 states the config location (`config/hosts/<host>.json`). An ADR is never rewritten. | ADR-0006 replaces that one statement; ADR-0002's status line points to it ("location of the host file superseded by ADR-0006"). The rest of ADR-0002 stands. | If the rule is "status only for a full supersede": ADR-0006 alone records it, ADR-0002 unchanged. | ADR-0006 replaces the statement; ADR-0002's status points to it | Default, approved by the user with the spec (2026-12-02). |

## Decisions
- INST-D1 (by: me): Host settings and the orchestration archive live in one private instance repo, outside the engine repo. Why: the engine must stay separate from what an installation runs; one repo is easier to follow than several, and shows the discussions next to the settings they lead to. ADR: ADR-0006.
- INST-D2 (by: me, after the agent's security review): `factory` has no access to the instance repo. It writes the archive locally; a job running as the user copies it in and pushes it (INST-R6). Root reads only `config/`, from the user's checkout. Why: a file root acts on must never be changeable by `factory`, the account closest to the VMs. A push token restricted to an archive branch would need branch protection, which a private repo only gets with GitHub Pro. ADR: ADR-0006.
- INST-D3 (by: agent): The host file keeps its name and shape (`config/hosts/<host>.json`) in the instance repo. Why: the parser and its tests stay as they are; only where the file is read from changes. ADR: none.
- INST-D5 (by: me, 2026-12-04): The instance checkout sits in `<parent>/nobody-and-sons-instance/data/`, next to `sources/`, the engine checkout the host runs (only `main`); the plain folder `nobody-and-sons-instance/` sits next to the project workspaces (ADR-0010). The private repo is named `nobody-and-sons-data`, replacing `nbs-instance` (INST-Q5): it holds the settings and the readable archive, not the raw logs (ADR-0010). Why: running the factory stays apart from developing it, and no repo sits inside another. ADR: ADR-0010.
- INST-D4 (by: me, 2026-12-02): Requirements, slicing and the defaults of INST-Q1–Q6 approved. `docs/design.md` and ADR-0002's status change in PR 0, with ADR-0006 (ADR-0001: `design.md` changes in the same PR as its ADR). ADR: ADR-0006.

## Rejected alternatives
- Settings in `/etc/nbs` (root only): strictest, but outside Git, and the user wants the settings versioned next to the discussions.
- Settings next to the archive in `/srv/nbs`: `factory` can write there, so a compromised VM → `factory` → the settings → root.
- Two repos (settings written by the user, archive pushed by `factory`): safe, but two repos to follow (the user's choice: one).
- One repo with `factory` pushing to an `archive` branch: `factory`'s token could also push `main` (no branch protection on a private repo without GitHub Pro).

## Slices
Feature flag: none (the scripts run only by hand)

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| INST-S1 | The four scripts read the host file from the instance checkout (option, then `/etc/nbs/instance.json`), check the checkout's ownership, `install-host` records the path; `config/hosts/` removed; docs and runbook | INST-R1–R5, R7 | Usable alone: scripts run only by hand; the runbook comes in the same PR | | | todo |
| (step 6) | Hourly job as the user: archive into the instance repo | INST-R6 | Built with step 6 | | | todo |

### Slicing rationale
One slice: the lookup, the check and the file move only make sense together. A PR that removed `config/hosts/` without the new lookup would leave the scripts with no host file. It stays small: one new lookup function, one ownership check, one plan action, and the call sites. INST-R6 only records rules now; its code belongs to step 6, which builds the hourly service as a whole.

## Contracts
- CLI: the four host scripts accept `--instance <path>` (INST-S1).
- File `/etc/nbs/instance.json`: `{"path": "<absolute path>"}`, root, 644 (INST-S1).
- Instance repo layout: `config/hosts/<host>.json`; from step 6, `archive/<project>/` and `index/` (INST-S1 runbook).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| INST-R2 | unit (load from two roots; host file's path in error messages) | |
| INST-R3 | unit (lookup order: option, file, neither) | |
| INST-R4 | unit (install-host plan: write, keep, replace, dry-run) | |
| INST-R5 | unit (check on observed owners and modes: owned by `factory`, group-writable by `factory`, world-writable, clean) | |
| INST-R1, R7 | review | |

## Closing
