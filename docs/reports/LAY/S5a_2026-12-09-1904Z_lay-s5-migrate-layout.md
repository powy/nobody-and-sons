# feat(layout): migrate-layout --from moves a host's projects and run logs to the split layout

- **Task ID:** 2026-12-09-1904Z_lay-s5-migrate-layout
- **Spec / slice:** docs/specs/LAY-layout.md, LAY-S5a (LAY-R8; LAY-R3, R6)
- **Ticket:** none
- **PR:** to open · base: feat/layout-hourly (LAY-S3), with feat/layout-runlogs (LAY-S4) merged in
- **Feature flag:** the host-file key `layout: "split"` (LAY-Q1)

## Context
WS-S5 built the move's pieces (`move-workspace`, `rewrite-gate-keys`, `migrate-workspaces`), but they read the old root from `paths.root`, which under split is the new root. Since LAY-S1 they refused to run with the split layout. This slice gives them the old root on the command line, `--from <old root>`, and adds the user's run logs to the move.

## Decisions made during the work
- **LAY-D5: LAY-S5 split in three.** S5a (this one): the per-project moves into `exchange/<project>/`, the forced commands, the user's run logs, and the record of the old root. S5b: the VM files and base images into `vms/`, and `libvirt.pool` removed from the host file. S5c: the checkouts into `projects/`, followed by `git worktree repair`. One slice for all of LAY-R8 was too big to review. S5a is usable alone on a host whose host file names its pool; without one, `migrate-layout` stops and names LAY-S5b.
- **LAY-D6: `ops/migrate-workspaces.mjs` became `ops/migrate-layout.mjs`**, the name LAY-R8 gives, and its test-host file was renamed with it. No host ran the WS name. The user's run logs move with a new user script, `ops/move-user-state.mjs` (a `STEPS` entry, not root), because `runSteps` runs only commands and a script gets its own `--dry-run`.
- **LAY-D7: `--from` is a plain absolute path, apart from the new root** (not equal to it, not inside it, not containing it). Without it, every piece stops. One function, `fromStops` in `moved-record.ts`, serves all four pieces.
- **LAY-D8: the move's record, `nbs-instance/state/moved-from.json`.** It names the old root, so that prune never removes anything there: after the switch no config key names the old root, which still holds the left copies of the raw logs. Prune stops when the record exists but can't be read; it never fails open.
- **LAY-D9 (by: agent, the director): a later run never needs raw logs or left copies deleted.**
  - The record is `{from, moved: [targets]}`. Only the user's `migrate-layout` writes it:
    - `move-user-state` records its own moves;
    - a step `record the moves of <project>` (`move-user-state --record-moved`) appends a project's targets after its sudo `move-workspace` step exits 0.
  - "Already moved: the old copy left at <path>" is a note only for a target listed in `moved`.
  - A target with other content that isn't listed stops, with "move its files aside (not <old path>), then run again".
  - A record from another `--from` stops.
  - A record without `moved` has no move recorded. The plans, `recordMoved` and prune's `oldRootGuard` all follow this rule.
  - Why the list: a record plus a target plus an old copy proves nothing. Once `nbs-instance/` exists, the user's writers can fill `state/`; after an interruption, the hourly pass re-makes `exchange/<p>/logs/`. Without the list, a folder never moved would be called a left copy.
  - This decision was first logged by mistake as a `user-decision`. It is the director's; a correcting entry was added to the agent-log.
- **Step order** (LAY-D9, review m1 and n2):
  1. hold the hourly timer;
  2. the dry-run checks: `move-user-state`, then each project's `move-workspace`;
  3. `record the old root` (`--record-only`, which makes `nbs-instance/` 755 and `state/` 700 when missing);
  4. `move-user-state`;
  5. per project: `move-workspace`, then its record;
  6. `install-host`;
  7. `rewrite-gate-keys`.

  The record comes first so that a resume finds it. The run logs move right after it, because the record step opens LAY-S4's gate for the user's writers: they then write into folders already moved. `install-host` stays after the moves because it re-enables the timer.
- **`move-workspace` makes `exchange/` and `exchange/<project>/` when missing.** Root makes `exchange/` as install-host does: in the user's root, factory's, 2750. Factory makes `exchange/<project>/`. Both are factory's folders when present, never taken over. The move also makes the drops as add-project does (review m6): `from-vm/` by factory, and `to-vm/` by root, the user's, group factory, 2750, walked.
- **Both sides of each move are walked (LAY-R3, review m4).** `walkFrom` is the target's root (the new root) and `sourceWalkFrom` the source's (the old root, whose folders are factory's too). A copy's final rename walks its source from the new root. `cp -a` gets the walked folders as its file descriptors 3 and 4, since a child can't use the parent's `/proc/self/fd`. `git fsck` runs as factory on the real path. Without this, factory could swap a folder for a link and make root move or copy any folder into factory's `exchange/`.
- **The cross-filesystem case of the run logs (arbiter, round 3).** If a run is interrupted between the copy's rename and the final record, the target matches the old copy still there. The rerun records it as moved, so a later run (S5b's) never stops on the user's own run logs.

## Approved tests changed
- **Arbiter's three rounds:**
  - Round 1, CHANGES:
    - the test-host run reached this VM's own `~/.local/state/nbs/meetings`;
    - LAY-D9, then m1 to m8.
  - Round 2, CHANGES: LAY-D9 couldn't tell "moved" from "never moved". The record became a list, the steps were reordered, and the report stopped asking to remove a copy first.
  - Round 3: APPROVED, with two gaps to pin as new tests: the interrupted cross-filesystem copy above, and a record without `moved`.
- **Changed by the red tests, each judged justified by the arbiter:**
  - `gate-keys-plan.test.mjs`: `--from` added; the new root differs from the old one.
  - `layout.test.mjs`: the LAY-R7 `splitNotBuilt` tests.
  - `migrate-plan.test.mjs`, `move-workspace-plan.test.mjs` and `move-workspace.integration.mjs`: the old root now comes from `--from`. In the integration test, the new root itself is on a tmpfs, where before `exchange/` was a link to one: the walk would now refuse that link.
  - `migrate-workspaces.testhost.mjs`, renamed `migrate-layout.testhost.mjs` and brought back.
- **Changed while building, after approval:** in `move-workspace-plan.test.mjs`, the test "every step below `exchange/shop/` walks…" contradicted the approved m6 test, which wants `from-vm/`'s `makeDirAsFactory` without a walk: since LAY-S3, an action run by another process can't carry `walkFrom`. The walk test now leaves aside the actions run as factory (`…AsFactory`).

## Findings
- **The test-host run of the move found two gaps, each fixed with its own new test.**
  - A new root that install-host hasn't touched yet has no `projects/`, and `move-workspace` stopped on the workspace's chain. Install-host runs after the moves, so the move now makes `projects/` as install-host would (the root's owner's, 755) and checks the chain as if it were there.
  - `provision-vm`'s origin exception (WS-D5) matched only `paths.root`'s old URL, which under the split layout is the new root's. It now also takes the old root from the move's record, so the VM's origin moves to the mailbox.
- **The test-host file's scratch checkout is now a git repo.** `provision-vm` sends `kit/agent-setup` with `git archive` (AGC-R8), which a plain copy can't do. The file had been skipped since LAY-S1, so it never met that change.
- **`moved-record.ts` and the I/O modules are TypeScript, imported by `.mjs` modules.** The typecheck reads the `.mjs` modules' JSDoc types: `planTreeMove`'s options needed a JSDoc type, or `recorded` was inferred as `never[]`.
- **The old messages "the move to it comes with LAY-S5 (migrate-layout), not built yet" are gone.** The pieces now say: set `layout: "split"`, then run `migrate-layout --from <old root>`. `SPLIT_LATER` is empty.

## Open points
- **LAY-S5b:** the VM files and base images into `vms/`, then `libvirt.pool` removed from the host file.
- **LAY-S5c:** the checkouts into `projects/<project>-ws/<project>/`, then `git worktree repair`.
- **LAY-S6:** the runbook `docs/runbooks/move-to-workspaces.md` and `config/README.md` still name `migrate-workspaces` and `workspaces.root`: rewrite them for `migrate-layout --from`.
- **Docs branch:** the spec's LAY-D5 to D9, the Slices table (S5a, b, c), and the new flags of the `ops/` scripts, which are a contract: `--from` on four scripts, plus `--record-only` and `--record-moved` on `move-user-state`.

## Verification
- **Fast checks:** typecheck clean; `node --check` on every changed script.
- **Unit:** 1330 pass, 0 fail.
- **Integration:** 572 pass, 0 fail, 1 skipped.
- **Red check:** confirmed on the base in each round of the arbiter gate.
- **Test host:**
  - Full suite: 51 pass, 0 fail, 22 skipped by design, both before and after the two fixes.
  - `migrate-layout.testhost.mjs`, asked by name: 8 of 8 pass on its fourth run. The first three stopped on the two gaps above and on the checkout.
  - Output in the task's reports folder.
