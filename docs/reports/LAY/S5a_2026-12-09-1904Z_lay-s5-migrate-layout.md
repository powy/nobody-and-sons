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
- **LAY-D10 (by: agent, the director; review of LAY-S5a, R-B1): a copy into `exchange/` is staged in root's own folder.**
  - The copy, its check and `git fsck` run in `<new root>/.nbs-move/<project>-<what>`, on `exchange/`'s filesystem; only the final rename goes into `exchange/<project>/`, through the walk. Before, root's `cp -a` wrote `<target>.nbs-new` by name inside factory's `exchange/<project>/`, where factory could put a link.
  - `copyTree` refuses a walked target and a target that exists already (`cp -a` would merge into it, following its links). A leftover staged copy stops the run and says `sudo rm -rf` it.
  - **Refined after the test-host run (coordinator):** `git fsck` runs as factory (root never runs git on factory's repos), so factory must reach the staged mailbox, but never while `cp -a` writes there: the subfolders it already gave factory would be factory's to change mid-copy. `.nbs-move/` is made root's, 700; before each copy it is closed again (root's, 700); only once `cp` has exited is it opened (group factory, 710: factory reaches a copy by name, never lists the folder or changes its entries), through the walk from the root, for the check; then the rename. A folder found at root's 700 or root:factory 710 (a run's own state) is accepted; anything else stops with the `chown`/`chmod 700` fix. A first fix made it 710 from the start; the coordinator's review of it replaced that.
  - **Scoped risk re-review of the fixes (R-B1 closed), three minors applied:**
    - Root's own check (`treeDifferences`, a walk of the staged copy) ran while the folder was open to factory, who could swap a subfolder for a link between `lstat` and `readdir`. Now the order is: closed, copy, root's check (no git), and only for the mailbox: opened, factory's `git fsck` (its own step, `fsckCopy`), then the rename. The archive's copy is never opened to factory.
    - Two runs at once shared `.nbs-move/`. A real `move-workspace` run now holds root's lock `<root>/.nbs-move.lock` from before it observes until it ends; a held lock stops, naming its holder. It uses the pool lock's scheme (`takeLock`: written whole, linked to its name, never through a link, stale once its process is gone), since Node has no `flock`. It sits beside `.nbs-move/`, not in it, because it must exist before the plan makes or checks that folder; the pool lock itself guards other work in factory's pool (logged).
    - A staged copy the user can't see (a dry run, root's 700 folder) was reported as a leftover. It is now a note, "cannot be checked without root: the real run (sudo) stops if an interrupted copy is left there".
  - The user's own copies (`move-user-state`) keep `<target>.nbs-new`: the user's own folder.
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
- **Both sides of each move are walked (LAY-R3, review m4).** `walkFrom` is the target's root (the new root) and `sourceWalkFrom` the source's (the old root, whose folders are factory's too). A copy's final rename walks its source from the new root. `cp -a` gets the walked source folder as its file descriptor 3, since a child can't use the parent's `/proc/self/fd`; each path is mapped through its own descriptor (review risk-4). `git fsck` runs as factory on the real path. Without this, factory could swap a folder for a link and make root move or copy any folder into factory's `exchange/`.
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

- **Review of LAY-S5a (correctness and risk), tests first in 071e62c, ee2fecf, ee50bd9, 0227e8e:** written in that round and changed in it:
  - `move-workspace-plan.test.mjs`, `move-workspace.integration.mjs`: the cross-filesystem copy is staged in `.nbs-move/<project>-<what>` (no more `<target>.nbs-new` in `exchange/`); a `copyTree` with a walk is now a plan error; the leftover message names the staged copy.
  - `migrate-plan.test.mjs`: a dry run also skips the `record the moves of <project>` steps (S1).
  - `migrate-layout.testhost.mjs`: the leftover is `.nbs-move/<project>-mailbox`; the dry run must exit 0 (S1).
  - The `.nbs-move/` mode tests went 700 → 710 → 700 with a gate around each copy (LAY-D10 refined), each change its own red commit.
  - Re-review: the cross-filesystem test expects root's `checkCopy` without git, then `fsckCopy`; the walk test leaves `fsckCopy` aside (no source: factory's own process). Both tests were written earlier in this round.
  - `migrate-layout.testhost.mjs`, the `provision-vm` step: it first sets the test VM's origin back to the old root's URL. The test VM outlives a run, and a second run in a row found its origin already moved (a setup fix; no assertion changed).

## Findings
- **The test-host run of the move found two gaps, each fixed with its own new test.**
  - A new root that install-host hasn't touched yet has no `projects/`, and `move-workspace` stopped on the workspace's chain. Install-host runs after the moves, so the move now makes `projects/` as install-host would (the root's owner's, 755) and checks the chain as if it were there.
  - `provision-vm`'s origin exception (WS-D5) matched only `paths.root`'s old URL, which under the split layout is the new root's. It now also takes the old root from the move's record, so the VM's origin moves to the mailbox.
- **The test-host file's scratch checkout is now a git repo.** `provision-vm` sends `kit/agent-setup` with `git archive` (AGC-R8), which a plain copy can't do. The file had been skipped since LAY-S1, so it never met that change.
- **Review of LAY-S5a, applied (none skipped):**
  - R-B1: LAY-D10 above.
  - C-B1: `--from` must hold the old layout of a declared project, unless the record names it (`oldLayoutStops`: missing, not a folder, unreadable, nothing found); `--record-moved` records only the moves it can prove done (`moveDone`: renamed, matching, or recorded); `--record-moved` is documented as `migrate-layout`'s own step.
  - S1: a dry run skips the record steps and goes through.
  - S2: the record is read before the timer hold; `recordStops` is one of `migrationStops`.
  - S3: the user's copies get the free-space rule (their size plus 10 %). Partial by design: each script counts its own copies, step by step, not the whole migration at once (logged).
  - risk-4: `copyThrough` maps each path through its own descriptor. risk-5: `move-workspace` runs `fromStops` before observing. m1: `move-user-state` checks the layout before observing. m2: the leftover and aside messages say `sudo` when root must act. m3: `provision-vm` names an unreadable record. m5: a leftover `.nbs-write-<n>.tmp` of the record is removed before the write (logged). m6: a plan test for an interrupted cross-filesystem move.
- **The test-host run of the review found two more gaps, each fixed after its red test:**
  - Run as the user, `rewrite-gate-keys --dry-run` stopped, so `migrate-layout`'s dry run could never exit 0 (S1's assertion). It also said `authorized_keys` was missing when factory's `.ssh` only hid it. Now a file hidden from the user is unreadable, never missing; a dry run without root notes it (with the `sudo … --dry-run` command that shows the rewrite) and goes through; a real run still stops (logged).
  - Factory's `git fsck` couldn't reach the staged mailbox in root's 700 `.nbs-move/` (`not a git repository`): LAY-D10 refined above.
- **Residual risk:** `--record-moved` runs as the user; a move it can't prove (a tree unreadable as the user) is simply not recorded, and a later run then stops on it or notes it as matching, never moves over it.
- **`moved-record.ts` and the I/O modules are TypeScript, imported by `.mjs` modules.** The typecheck reads the `.mjs` modules' JSDoc types: `planTreeMove`'s options needed a JSDoc type, or `recorded` was inferred as `never[]`.
- **The old messages "the move to it comes with LAY-S5 (migrate-layout), not built yet" are gone.** The pieces now say: set `layout: "split"`, then run `migrate-layout --from <old root>`. `SPLIT_LATER` is empty.

## Open points
- **LAY-S5b:** the VM files and base images into `vms/`, then `libvirt.pool` removed from the host file.
- **LAY-S5c:** the checkouts into `projects/<project>-ws/<project>/`, then `git worktree repair`.
- **LAY-S6:** the runbook `docs/runbooks/move-to-workspaces.md` and `config/README.md` still name `migrate-workspaces` and `workspaces.root`: rewrite them for `migrate-layout --from`.
- **Docs branch:** the spec's LAY-D5 to D9, the Slices table (S5a, b, c), and the new flags of the `ops/` scripts, which are a contract: `--from` on four scripts, plus `--record-only` and `--record-moved` on `move-user-state`.

## Verification
- **Fast checks:** typecheck clean; `node --check` on every changed script.
- **Unit:** 1342 pass, 0 fail (1330 before the review).
- **Integration:** 575 pass, 1 fail on the full run: `HRLY-D9 (S3-B2)` in `hourly-copy.integration.mjs`, untouched by this branch, sets its floor from the disk's free space, which the base-image prune running beside it changed mid-pass. Run alone afterwards: 16 of 16 pass.
- **Red check:** each review fix has its own red test commit before it (071e62c, ee2fecf, ee50bd9, 0227e8e; re-review: cc8058e, ee6cd47, b8fc149 before 640c6d8).
- **After the re-review (640c6d8):** typecheck clean; unit 1344 pass, 0 fail; integration run alone 576 pass, 0 fail, 1 skipped; `migrate-layout.testhost.mjs` by name 8 of 8 (`.nbs-move/` left root's 700 after the last copy, the lock released). Output: `integration-rereview.tap`, `testhost-migration-rereview.tap`.
- **Test host, after the review:**
  - `migrate-layout.testhost.mjs`, asked by name: 8 of 8 pass on the final code. The runs before stopped on the dry run (`rewrite-gate-keys`), on factory's `git fsck` in `.nbs-move/`, and on the test VM's origin left moved by the previous run, each fixed above.
  - Full suite (pruned first, no sudo): 51 pass, 0 fail, 22 skipped by design.
  - Output in the task's reports folder (`testhost-migration-review-5.tap`, `testhost-review.tap`, `integration-review-2.tap`, `integration-hourly-copy-rerun.tap`).
