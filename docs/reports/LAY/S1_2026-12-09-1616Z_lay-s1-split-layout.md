# feat(layout): the split layout behind layout: "split", paths.root its one root; workspaces.root removed

- **Task ID:** 2026-12-09-1616Z_lay-s1-split-layout
- **Spec / slice:** docs/specs/LAY-layout.md, slice LAY-S1 (LAY-R1, R2, R7, LAY-D3)
- **Ticket:** none
- **PR:** not opened · base: feat/logs-staged-copy
- **Feature flag:** the host-file key `layout: "split"` (LAY-R7)

## Context
`layout.mjs` builds ADR-0023's tree once a host file sets `layout: "split"`; every caller keeps its functions and gets the new values. Without the key, nothing changes: same root, pool, paths and unit text as before. The WS target layout (`workspaces.root`, `<p>-ws/development-buffer.git`, `development-logs/`, `nobody-and-sons-instance/`, `/var/lib/factory/state`) is gone. A host file that still names `workspaces` is refused, with what to do instead.

## Decisions made during the work
- **`usesWorkspaces(config)` keeps its name** and now means `config.layout === "split"`. Why: the slice is "same functions, new values", and renaming it would touch about 30 callers for no behaviour change. LAY-S7, which removes the old layout, can drop it.
- **The split root's default applies only under split.** With `layout: "split"`, `paths.root` is the host file's value, or `/srv/nobody-and-sons` when unset. The defaults file's `/srv/nbs` belongs to the old layout. `layout` in `config/defaults.json` is refused (LAY-Q1: each host moves on its own). A `paths.root` that is set but isn't a path is refused, never replaced by the default.
- **The split root's own checks.** On top of `checkRoot`, the root must contain no dot folder (the gate's rule for mailbox paths). It also must not be factory's home, lie under it, or lie above it (LAY-R3: factory would own a parent of the user's folders; review).
- **LAY-D4 (proposed):** with the split layout, the project names `state` and `worktrees` are refused.
  - `state`'s folder would be `exchange/state/`, the factory's state folder.
  - `worktrees`'s checkout would be `projects/worktrees-ws/worktrees`, its own worktrees folder.
  - Alternative: rename the state folder. `exchange/.state` breaks the dot rule, and any other name changes the approved tree.
  - To be added to the spec on the docs branch.
- **Scripts whose split side is a later slice stop under split** (`splitNotBuilt` in `layout.mjs`, called by the entry scripts):
  - `install-host` and `add-project` until LAY-S2. Under split they would act as root in `exchange/` with no trust check, and nothing makes `exchange/` yet, so a real run would fail with ENOENT halfway.
  - `migrate-workspaces`, `move-workspace` and `rewrite-gate-keys` until LAY-S5. They read the old root from `paths.root`, which under split is the new root.
  - The plans themselves keep their split behaviour and its tests, ready for S2 and S5 to remove their entries.
- **The pool step's trust check covers `<root>`** (with `vms/` under it) instead of the instance folder: `vms/` is a direct child of the root.
- **The hourly unit binds `exchange/state/`** under the root's read-only tmpfs, because the state now sits under the root. LAY-S3 replaces the unit's folders with `exchange/` alone (LAY-R5).
- **Prune under split never removes in:**
  - `exchange/` (state, mailboxes, raw logs);
  - each workspace;
  - `nbs-instance/{sources,data}`;
  - `~/.agent-workflow`.

  The root itself is not forbidden, since it holds `vms/`, the pool prune works on.
- **The migration's tests** keep the old and new layouts under one root until S5's `--from`. `migrate-workspaces.testhost.mjs` skips its steps until then: an old root owned by factory fails the workspace trust chain, so a move under one root can't be run for real.

## Findings
- WS-R2's scan of hand-built paths now also forbids the new names (`/srv/nobody-and-sons`, `nbs-instance`, `/exchange/`, `/projects/${`, `mailbox.git`, `/from-vm`, `/to-vm`). `/projects/` alone matched a VM path (`.claude/projects/`), hence the interpolated form.
- `ops/gate/git-gate.test.mjs` keeps its WS-shaped sample paths: the gate takes any mailbox path, so they are test data, not layout.

## Open points
- **LAY-S2:**
  - install-host makes `<root>`'s four folders and `exchange/` (factory 2750) before `exchange/state/`, and stops on a missing root.
  - add-project observes `exchange/` and `exchange/<project>/` (no link, the expected owner) and makes `exchange/<project>/`.
  - Root's writes under factory's `exchange/` (the hook, the `to-vm/` chown) need parents that factory can't swap: no-follow on each parent, or a check of the parent's owner.
  - Then remove both scripts' entries from `SPLIT_LATER`.
- **LAY-S2/S3:** `nbs pr --sync` writes `to-vm/main.bundle` by path through factory's `exchange/<project>/`. Open `to-vm/` with no-follow and check its owner.
- **LAY-S3:** the hourly unit names `exchange/` only (LAY-R5), so the per-project `BindPaths` and the state bind go.
- **LAY-S5:**
  - `--from <old root>` for the migration pieces, then remove their `SPLIT_LATER` entries.
  - Rewrite `migrate-workspaces.testhost.mjs` (LAY-R9).
  - Prune must keep forbidding the old root, which still holds the raw logs' left copies.
- **Docs branch (LAY-R10):** `config/README.md` still documents `workspaces.root`; `layout`, and the split default of `paths.root`, to add. LAY-D4 to add to the spec.

## Verification
- Typecheck clean; `node --check` on every changed script.
- Unit: 1277 pass, 0 fail. Integration: 554 pass, 0 fail, 1 skip.
- Test host: 51 pass, 0 fail, 22 skipped (steps run only when asked by name, `migrate-workspaces`' among them), run on the code before the review fixes.
  - The fixes leave the old layout's path unchanged (`splitNotBuilt` returns null there).
  - The five entry scripts were run on a scratch copy with a split host file: each one stops with its message.
- Red check: the first test commit gave 81 failures on the base code. Arbiter: CHANGES (a test that checked nothing, regexes loosened to `/split/`, stale names), then APPROVE in round 2.
- Reviews (correctness, risk):
  - The same root issue was reported important by both: under split, install-host and add-project acting as root in `exchange/`. Also found: the `state`/`worktrees` name clash, and `paths.root` defaulting silently.
  - Fixed in the review commits. Re-review: resolved, with one nit (no test that the scripts call the guard), fixed by a scan test.
