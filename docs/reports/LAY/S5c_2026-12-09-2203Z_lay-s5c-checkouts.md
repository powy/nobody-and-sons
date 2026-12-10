# feat(layout): migrate-layout --checkout moves the user's checkouts into their workspaces

- **Task ID:** 2026-12-09-2203Z_lay-s5c-checkouts
- **Spec / slice:** docs/specs/LAY-layout.md, LAY-S5c (LAY-R8; LAY-Q5, by: user)
- **Ticket:** none
- **PR:** to open · base: feat/layout-vms (LAY-S5b)
- **Feature flag:** the host-file key `layout: "split"` (LAY-Q1)

## Context
LAY-S5a and S5b moved the factory's data, the run logs and the VM files. LAY-Q5 (by: user) asks the move to move the user's checkouts too, followed by `git worktree repair`, and LAY-R8 asks it to refuse a checkout with uncommitted changes in a worktree it would break. This slice adds that last part of LAY-R8.

## Decisions made during the work
- **LAY-D17: the user names each checkout**, `--checkout <project>=<path>`, repeatable, passed on by `migrate-layout`. The old layout has no checkout path (`checkoutPath` is null there), and guessing from CONTRIBUTING's convention would move the wrong folder on a host that doesn't follow it. A project without the flag is left, with a note saying how to move it or where to clone it.
- **LAY-D18: a user script of its own, `ops/move-checkouts.mjs`.** `migrate-layout` runs it right after `move-user-state`, before the projects' data, and checks it (its dry run) with the other moves before any change. Never as root: the checkouts are the user's, and factory never reaches them, so no walk and no `sudo`. It records its own proven moves in the move's record, as `move-user-state` does.
- **LAY-D19: which worktree "would break".** `git worktree repair` can't fix a worktree that is missing (on an unmounted disk) or whose `.git` file the user can't rewrite. Either stops the move before any change, uncommitted changes or not, and the stop names them; a locked missing one names `git worktree unlock` (`git worktree prune` skips it). This is stricter than LAY-R8 ("with uncommitted changes"): a missing worktree's changes can't be seen, and a clean one would still lose its link.
- **LAY-D20: across filesystems, copy, check, rename; the old copy untouched.**
  - The copy is `cp -a` into `<target>.nbs-new` (the user's own folder), checked (the whole tree: kinds, sizes, owners, modes; then `git fsck` as the user), then renamed into place. What git doesn't track (untracked and ignored files, stashes, hooks, local config) is part of the tree, so the check covers it.
  - Every move is recorded right after its rename, before the worktrees' links change: a resume never relies on the copy still matching the old one.
  - The old copy is left as it was. A note says commits made there won't be in the target, that its records still name the user's worktrees (no `git worktree` command there), and gives `rm -rf` for once the target is checked.
- **The worktrees inside a checkout are relinked by the move, never by git's repair** (see the experiment below): the checkout's record of each (`.git/worktrees/<id>/gitdir`) is written first, then the worktree's own `.git` file; a nested worktree counts as done only when both name the target. The worktrees outside it are repaired by `git worktree repair` from the new place, with no arguments (review of LAY-S5c, S5: the case the experiment checked) and `-c worktree.useRelativePaths=false` (absolute links, as the relink writes; an unknown key before git 2.48); a note gives the `git worktree move` command to bring each into the workspace's `worktrees/`.
- **The workspace folder and its `worktrees/`** are made as add-project makes them (the user's, 755, WS-Q7) when missing.
- **A local config value naming a path under the old place** (`core.hooksPath`, `include.path`…), or a key naming it (`includeIf.gitdir:<old>/`), in `.git/config` or `.git/config.worktree`, gets a note; it isn't rewritten.

## After the correctness review (2 blocking, 5 should-fix, 5 minor)
Each point checked on this VM's git (2.43.0) by a scratch experiment where it rests on git's behaviour:
- **B1, a checkout reached through a link:** git records real paths (checked: a worktree added from a path through a linked parent records the real one), so a nested worktree wouldn't be seen as nested. The plan stops, naming the real path. Beyond the review, the target's real path is read as the target, so a root reached through a link still counts a repaired worktree as done.
- **B2, relative links (git >= 2.48):** a worktree's record is resolved against its own folder, its `.git` file against the worktree; the repair writes absolute links. Checked: 2.43 accepts the unknown key.
- **S1:** every git call drops the variables `git rev-parse --local-env-vars` lists (checked on 2.43), `GIT_CONFIG_PARAMETERS` and `GIT_CONFIG_KEY_n`/`VALUE_n`.
- **S2:** `git status` runs with `--no-optional-locks` and `GIT_OPTIONAL_LOCKS=0`. Checked: a plain `status` after a tracked file's time changed rewrites the worktree's index; with the option it doesn't.
- **S3:** for the user's own moves (the checkouts and the run logs), a folder the user can't read says to fix its owner (`sudo chown -R`) or remove it, never to run with sudo; a copy across filesystems stops on the first entry the user doesn't own, which `cp -a` as the user can't keep. A rename keeps every owner: no stop.
- **S4:** `--checkout` values that are the same folder, or one inside another, stop.
- **S5:** the repair runs with no arguments. Checked: after the nested relink in a copy, it fixed the worktree beside the checkout and left the old copy's records and nested `.git` as they were.
- **Minors:**
  - the relink replaces each link through a temporary file renamed over it, its mode kept; a worktree counts as writable only when both its folder and its `.git` file are (the relink renames, git's repair rewrites in place);
  - an empty worktree record stops, when the move or a repair runs;
  - a submodule's checkout and a `--separate-git-dir` checkout stop by name;
  - the unwritable-`.git` integration case is skipped as root;
  - **free space** is counted per script: the checkouts by `move-checkouts`, the projects' data by `move-workspace`, each against what is free when it runs. Known, LAY-S5a's decision; no change.

## The git experiment (round 1 of the gate, B1)
On this VM's git 2.43.0: a checkout with a worktree inside it (`.worktrees/try`) and one beside it, copied with `cp -a`, then `git worktree repair` run from the copy.
- **Without arguments:** git rewrote the *old* copy's nested `.git` to point at the new repository, while the new nested `.git` still pointed at the old one; the worktree beside was fixed correctly.
- **With the nested path as argument:** git followed the copy's nested `.git` (still naming the old repository) and rewrote the old repository's `gitdir` record.
- **With the copy's two links for the nested worktree written to the target first, then `git worktree repair` without arguments:** the old copy's three link files stayed byte-identical; the nested worktree worked from the copy with its untracked file; the worktree beside pointed at the copy; `git worktree list` showed nothing prunable.

The integration tests pin that last behaviour: the old checkout's links byte-identical after a copy, both worktrees working with their changes. Nothing beyond `git worktree repair` (git 2.30) is needed.

## Approved tests changed
- **`checkout-move.integration.ts`**: its scratch root now starts with the record `migrate-layout` writes first (its "record the old root" step runs before `move-checkouts`). A setup change, no assertion changed: the approved unit test pins a record written before the first move when none exists, while the approved cross-filesystem step list assumed it was already there.

## Verification
- **The gate:** two rounds of the arbiter. Round 1 (3 blocking, all in the cross-filesystem case): the nested worktree and the old copy never asserted (B1, which led to the experiment); resuming without relying on the copy still matching (B2); the copy's check covering what git doesn't track (B3). Round 2: approved, with one minor folded in as a new unit case (a nested worktree done only when both links name the target).
- **Checks:**
  - typecheck clean; unit 1384 pass, 0 fail;
  - `checkout-move.integration.ts` alone: 6 of 6 (same filesystem, its resume, across filesystems on `/dev/shm`, its resume, the check rejecting a copy missing an untracked file, the stops for a worktree it would break);
  - the full integration suite: 593 pass, 1 skipped, 1 fail: `hourly-copy.integration.mjs`'s HRLY-D9 (S3-B2) test, which fails only in the full parallel run (it measures free space while the copy runs, and the other files write at the same time). It did the same on LAY-S5a: a known flaky test, not this branch. Run alone, the file passes: 16 of 16;
  - after the correctness review: typecheck clean; unit 1391 pass, 0 fail; `checkout-move.integration.ts` alone 9 of 9 (the review's B1, S1, S2 added); the full integration suite 597 pass, 0 fail, 1 skipped (HRLY-D9's flaky test passed this time). The migration test-host file is not run again: the review's fixes leave the step list as it was;
  - the migration test-host file (`NBS_TEST_MIGRATION=1`, alone, after `prune --only base-images`: nothing to remove; no sudo): 8 pass, 0 fail. It exercises `migrationSteps` without `--checkout` (the checkouts' steps are added only when named).

## Open points
- **For the docs branch:** LAY-D17 to D20 into the spec; `--checkout` in the runbook and `config/README.md` (LAY-S6).
- **LAY-S6:** the end-to-end run covers a checkout with a worktree on the test host (the arbiter's m4).
- **Not covered:** submodules with an absolute `core.worktree` (relative since git 1.7.10, the default); the user's shell history and editor settings (a note only).
