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
- **`move-workspace` keeps WS-R6's checks only.** It still stops under split, and LAY-S5 rewrites it with `--from`, so the new `exchange/` checks are add-project's.

## Open points
- **Root's writes in factory's folders.** Under split, root still makes `from-vm/`, `to-vm/`, `logs/` and the hook inside factory's `exchange/<project>/`. They have the old layout's protection: each folder observed, the last component never followed, owners set through a no-follow descriptor. There is no guard on every parent. Making factory's folders as factory (`runuser`) would close it, and LAY-S3 can take it. Logged as an assumption.
- **The `nbs pr --sync` write.** `to-vm/main.bundle` is left as built: the user's write, the drop opened no-follow. LAY-Q3 accepts the rest.
- **No end-to-end run yet.** No test-host step runs install-host and add-project under split; the run is LAY-S6's (LAY-R9).
- **For the docs branch:** none from this slice.

## Verification
- Typecheck clean; `node --check` on install-host and add-project.
- Unit 1285 pass, integration 554 pass (1 skip).
- Test host: the first run failed while building the base image inside its VM (`NBS-BUILD-FAILED exit 100`, apt's code: the image code is untouched by this slice), so the other steps were skipped. The run again: 51 pass, 0 fail, 22 skipped (steps run only when asked by name).
- Red check: 12 failures on S1's code (the new install-host, add-project and layout tests).
- Arbiter and reviewer agents not run: a fork can't start agents (see the PR's note to the coordinator).
