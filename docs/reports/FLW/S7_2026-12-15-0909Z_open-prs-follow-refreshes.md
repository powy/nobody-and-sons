# feat(ops): bring open PRs up to the director's refreshes from the sync timer

- **Task ID:** 2026-12-15-0909Z_open-prs-follow-refreshes
- **Spec / slice:** [docs/specs/FLW-follow-main-and-corrections.md](../../specs/FLW-follow-main-and-corrections.md), slice FLW-S7
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
FLW-S7, host only: after each project's sync of main, the `nbs-sync-main` timer pushes a branch's mailbox tip to GitHub (its open PR) when every commit it adds is one of the director's refresh merges. S8 (retiring merged branches) was split off by the user (FLW-D14).

## Decisions made during the work
- A PR is followed through its branch on GitHub (`git ls-remote`), not `gh`: no token unattended (FLW-D15).
- "Only the director's merges" is checked on content: each added commit's tree must equal `git merge-tree`'s clean merge of its two parents (FLW-D15). The review then showed content isn't enough: the commit's message, identity and headers are text the VM wrote, which a project's CI could run with its secrets. The user chose the director's exact form on top (FLW-D16).
- A held branch is said once per mailbox tip, remembered in `<workspace>/follow-held.json` (user's choice, FLW-D16).
- The push goes from the staging repo, never the checkout; repeated passes let a stack follow in one run.
- Content is checked before form, so a resolved conflict or a merge with a change of its own reads as such rather than as a message mismatch; both hold.
- No bundle is asked of factory while the staging repo has every mailbox tip of a branch on GitHub: the tips are read from the mailbox's ref files as the user. A held branch then costs nothing every 15 minutes; commits are still read only from the staging repo, which only factory's checked bundles fill.

## Findings
- `git merge-tree --write-tree` exits 128 on unrelated histories: a VM could craft such a merge, and the first version let that throw end the whole timer run. Any git error now holds the branch, and `sync-main` catches each project's unexpected error.
- The host's own git config (`merge.directoryRenames`, merge drivers) changes merge-tree's result, so it runs without the user's and the system's config.
- Only `main` and branches also in the mailbox count as known to GitHub: another branch on GitHub (Dependabot, the web UI) never ran with the repo's secrets under review.

## Open points
- Duplication to fold later: the bundle wrapper's command is built in four places; GitHub's branch listing and the origin check also exist in `pr-merged-io` and `pr-sync-io`.
- A branch of a PR closed unmerged keeps receiving refreshes (accepted by FLW-D15).
- `nbs pr` fills the staging repo without the sync lock; a concurrent repack fails closed (an error, never a wrong push). Pre-existing.
- The push is checked against the host file's repo only when it names `owner` and `repo`.
- The director's git identity changing would hold every refresh until the next `nbs pr`: the safe failure.

## Verification
Unit tests (1596), typecheck, and 109 integration tests (pr-follow, pr-follow-review, sync-main, sync-main-lock, pr-sync, pr, pr-batch, pr-merged, review) pass. Review: two rounds; two blocking findings accepted and fixed (a crafted commit stopping the timer; commit metadata unchecked), the second by a contract change the user approved.
