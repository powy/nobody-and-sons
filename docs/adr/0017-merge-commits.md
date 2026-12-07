# ADR-0017: PRs are integrated with merge commits; published history is never rewritten

- **Status:** proposed
- **Date:** 2026-12-08
- **Related:** changes `design.md` ("Slices and continuous integration", "Git flow and security", "How the user runs the factory"), `CONTRIBUTING.md`; amends the PR queue of [ADR-0011](0011-user-commands-and-review-interface.md) (squash-merge becomes merge); director spec [DIR](../specs/DIR-director.md)

## Context
PRs were squash-merged. A squash puts a new commit on `main` whose content equals the branch, but not its ancestry. Every PR stacked on the merged one then shows false conflicts, fixed by hand by merging `main` and keeping the branch's side (a "restack"). With a director producing chains of slices, and several PRs reviewed at once, this became routine work with no engineering value. The VM also cannot tell which of its branches were merged, since the squash leaves no trace of them in `main`.

## Decision
- **PRs are merged with a merge commit**, one per PR: its title is the PR title with the PR number, its body the PR description. No squash merge, no rebase merge, no batching of several PRs into one commit.
- **Every commit of the branch is kept** in `main`'s history, so each commit is a permanent record: its message follows the commit rules of `CONTRIBUTING.md`.
- **A published branch is never rebased or force-pushed.** When it needs `main`, `main` is merged into it. Before a branch is first pushed, its own commits may be reordered, squashed or reworded.
- **Stacked PRs:** each PR targets its parent's branch; the parent merges first; GitHub retargets the child to `main` when the parent's branch is deleted, and the child's diff then shows only its own commits.
- **`git log --first-parent main`** gives the readable, one-line-per-PR history; the full graph keeps the details.
- **Merge queue (optional, Mergify):** `merge_method: merge`, one PR per integration commit, a PR admitted only on the user's queue request (their approval), merged once its checks pass.

## Alternatives considered
- **Keep squash, automate the restack:** removes the manual step but keeps a mechanism that fights the history; every tool down the line (the PR queue, the VM's view of what was merged) needs to know about it.
- **Rebase merge (linear history):** rewrites every commit of the branch; stacked PRs still need rebasing and force-pushes, which the design forbids.
- **Mergify Stacks with its CLI:** rebases and force-pushes the stack's branches to keep them in sync; same objection.

## Consequences
- No restack after a merge: a child PR stays mergeable; the restack skill and its `docs/todo.md` item are no longer needed for this repo.
- Commit messages matter: no more "fix" or "wip" commits on a branch meant for review; a mechanical merge of `main` into a branch keeps git's default message.
- `main`'s full history is busier: read it with `--first-parent`.
- Reverting a PR is `git revert -m 1 <merge commit>`.
- The VM can tell a branch was merged: its head is an ancestor of `main`.
- The repository setting changes on GitHub (merge commits only, title and description from the PR), and the kit payload and the personal setup follow in separate changes.
