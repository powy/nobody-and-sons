# ADR-0025: The bundle wrappers run without a password

- **Status:** proposed
- **Date:** 2026-12-15
- **Related:** amends [ADR-0015](0015-factory-holds-no-github-credential.md) (its sudoers rule only) and PRM-D8; spec [FLW](../specs/FLW-follow-main-and-corrections.md), FLW-D4, FLW-R1, FLW-R2, and (amendment of FLW-S8) FLW-D14, FLW-D17, FLW-R15; `docs/todo.md`, "No sudo password for every pull" (2026-12-14)

## Context
ADR-0015 moves refs between the user and `factory` only as bundles, through two root-owned wrappers the user runs as `factory` with sudo: `nbs-take-main` (the mailbox's `main` fast-forwarded to GitHub's, from the user's `main.bundle`) and `nbs-bundle-branches` (the mailbox's branches written as a bundle the user reads). Its rule asks the user's password, and PRM-D8 kept every unattended job off the wrappers for that reason.

In use, every `nbs pr` asks the password twice since PRM-D21, on a terminal, and nothing can bring `main` into a mailbox without the user. The agents then start from an old `main`, and no branch waiting for review can be kept up to date with it.

What the password protects: a process running as the user, without the password, can't call the wrappers. Such a process already holds the user's GitHub credentials (the checkout's remote, `gh`), which reach `main` itself, and already reads the mailboxes through group `factory`. The wrappers give it less than it has: one can only fast-forward a mailbox's `main` to a bundle whose objects are checked, the other only writes a bundle of what the group can read.

## Decision
The sudoers rule of the two wrappers gets `NOPASSWD:`. Nothing else changes: the rule still names the two wrappers and no other command, for the one user who owns the factory's root; the wrappers are still root-owned, take one argument checked against the gate's pattern and the declared projects, run from `/` with an empty environment, and build every path from the root-owned configuration.

A user job on a timer may now call `nbs-take-main` (FLW-R1). `factory` still holds no GitHub credential, and no git process of the user runs in the mailbox.

## Alternatives considered
- **Keep the password:** nothing unattended can bring `main` in; rejected by the user (2026-12-15).
- **`NOPASSWD` for `nbs-take-main` only:** `nbs pr` would still ask a password for the branches' bundle, which only reads what group `factory` already reads.
- **A `factory` service that writes the bundles on its own** (after each push, or on a path unit): it removes the sudo call for the branches, not for `main`, which only the user's account can fetch from GitHub.
- **Bundles kept fresh by the gate, readable by the group:** the same limit, and a bundle written at every push.

## Consequences
- `nbs pr`, `nbs pr --sync` and `nbs review push` ask no password; a timer brings `main` in.
- Any process running as the user can call the two wrappers. It gains nothing over the user's own credentials; a wrong `main.bundle` is refused unless it fast-forwards the mailbox's `main` with checked objects.
- The wrappers' own checks are now the only limit on their callers: a change to them is a security change and is reviewed as one.
- PRM-D8's reason for keeping the review job off the wrappers falls; whether that job uses them is decided there, not here.

## Amendment: a third wrapper, `nbs-retire-merged` (FLW-S8, 2026-12-15)
The rule names a third wrapper, `nbs-retire-merged`, with the same `NOPASSWD:` and the same guards (root-owned, one argument checked, from `/`, an empty environment, the mailbox opened as `factory`'s own, git with no config but the mailbox's and no hook). The user's `nbs-sync-main` timer runs it after each sync (FLW-R15, FLW-D17, decided by the user).

Unlike the two others, it gives a process running as the user something it can't do otherwise: deleting refs in a mailbox, which the `pre-receive` hook refuses to every push. Its limits are what make that acceptable:
- only branches, never `main`; nothing on GitHub;
- only a branch whose tip is in the mailbox's `main`, or whose commits beyond `main` (at most 200) are all two-parent merges whose tree is `git merge-tree`'s clean merge of their parents (FLW-D15's check): nothing deleted holds content `main` lacks, so no work is lost;
- a compare-and-swap on the tip it judged (`git update-ref -d <ref> <tip>`): a branch pushed meanwhile stays.

A caller can make it delete only what it would have deleted at its next run anyway. Its check is the one part of a wrapper whose change now loses data: it is reviewed as a security change, as above. That check is shared with FLW-S7's push to GitHub: `judgedCommit` in `ops/lib/merge-check-io.mjs` and `refreshOnly` in `ops/lib/pr-follow-plan.mjs`, with `keepReason` in `ops/lib/retire-io.mjs`; a change to any of them changes what this wrapper deletes.
