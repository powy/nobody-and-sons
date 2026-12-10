# feat(layout): install-host makes the split root's folders, add-project exchange/<project>/

- **Task ID:** 2026-12-09-1657Z_lay-s2-install-folders
- **Spec / slice:** docs/specs/LAY-layout.md (on `docs/layout-spec`), LAY-S2 (LAY-R3, R4; LAY-Q3)
- **Ticket:** none
- **PR:** to open · base: feat/layout-split (LAY-S1)
- **Feature flag:** the host-file key `layout: "split"`

## Context
LAY-S1 gave the split layout its paths but stopped install-host and add-project under it: nothing made the root's folders, and add-project would have written into an `exchange/` that didn't exist.

## Decisions made during the work
- **The root is the user's and must be there.** Under split, install-host stops when the factory root is missing, a link, not a folder, or not owned by the user running it through sudo (or when no user is behind sudo). The stop gives the `mkdir` and `chown` to run. This replaces S1's note, which left the pool for a later run (LAY-R4).
- **Never taken over.** An existing `exchange/` or `exchange/<project>/` that isn't factory's, is a link, or isn't a folder stops both scripts. Chowning a user's folder to factory would hand it the user's files.
- **The chain is checked as WS-R6 does.** Every parent of the root must be trusted, and the root itself passable by factory on its way to `exchange/`, with `chmod o+x` given when it isn't. `projects/` and `nbs-instance/` are checked when present.
- **The mailbox is factory's own.** In factory's `exchange/<project>/`, factory runs `git init` itself; root no longer makes the mailbox's folder. S1's approved test said root made it; it was changed.
- **Factory makes its own folders (review).** Under split, `exchange/state/`, its index, `exchange/<project>/`, `from-vm/`, `logs/` and `logs/state/` are made and chmod-ed by factory, 2750 as `exchange/`'s setgid gives them. One that isn't factory:factory stops. Root acts only on `exchange/` itself (in the user's root), on `to-vm/` (the user's) and on `hooks/` (root's). The mailbox is factory's `git init`.
- **Stricter checks (review, arbiter).** The root itself writable by group factory or others stops (WS-R6). `projects/` and `nbs-instance/` writable that way, or owned by another account, stop; they are never fixed or chowned. add-project stops on an `exchange/` or `exchange/<project>/` of another group or writable by others; install-host sets `exchange/` back to 2750. `SUDO_USER=root` counts as no user. A root that stops plans nothing inside it.
- **`move-workspace` keeps WS-R6's checks only.** It still stops under split, and LAY-S5 rewrites it with `--from`, so the new `exchange/` checks are add-project's.

## Open points
- **Root's two writes in factory's `exchange/<project>/`.** `to-vm/` (the user's) and the hook in `mailbox.git/hooks/` (root's) are still made by root, with the old layout's protection: the folder observed, the last component never followed, owners set through a no-follow descriptor. The earlier assumption covering every folder there is superseded by the review's change.
- **The hourly units under split.** install-host now runs under split, so it installs the hourly units before LAY-S3 makes them name `exchange/` only. They are as S1 left them (`exchange/state` bound).
- **The `nbs pr --sync` write.** `to-vm/main.bundle` is left as built: the user's write, the drop opened no-follow. LAY-Q3 accepts the rest.
- **No end-to-end run yet.** No test-host step runs install-host and add-project under split; the run is LAY-S6's (LAY-R9).
- **For the docs branch:** none from this slice.

## Verification
- Typecheck clean; `node --check` on install-host and add-project.
- Unit 1285 pass, integration 554 pass (1 skip).
- Test host: the first run failed while building the base image inside its VM (`NBS-BUILD-FAILED exit 100`, apt's code: the image code is untouched by this slice), so the other steps were skipped. The run again: 51 pass, 0 fail, 22 skipped (steps run only when asked by name).
- Red check: 12 failures on S1's code (the new install-host, add-project and layout tests).
- Arbiter (late, after the code): CHANGES (the root's own WS-R6 check, `projects/` and `nbs-instance/` modes, the checkout untouched, `exchange/` at a wrong mode, the dry run's line), all applied. It judged the five S1 tests changed by this slice to follow from the spec.
- Reviews: risk (no blocking: factory's folders made by factory, the group and mode checks, `SUDO_USER=root`, no half plan for a missing root) and correctness (no blocking: another account's `projects/` stops, the PR lists the changed tests, minors). All applied, tests first.
- After the review's fixes (c2fa8ea): typecheck clean; unit 1289 pass; integration 554 pass, 1 skipped; test host rerun (the fix changes code its steps load) 51 pass, 0 fail, 22 skipped.
- Approved tests changed by the review's findings: install-host's split state-folder test and its second-run fixture; add-project's split order test and second-run fixture; PRM-S0's drops test (`bundle-wrappers.test.mjs`); `add-project.integration.mjs`'s `git init` test, now inside `exchange/<project>/`.
