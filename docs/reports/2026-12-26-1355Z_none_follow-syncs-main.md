# feat(follow): compare main first in the timer's run and judge branches anyway

- **Task ID:** 2026-12-26-1355Z_none_follow-syncs-main
- **Spec / slice:** docs/specs/FLW-follow-main-and-corrections.md, FLW-R1 and FLW-R14 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 2 on feat/follow-syncs-main, base main
- **Feature flag:** none

## Context
The nbs-sync-main timer already brought GitHub's main into each mailbox before the open pull requests followed their branches, but it fetched at every run, said only the new commit, repeated a failure every 15 minutes, and left out the branches of a project whose sync had failed. Its run now asks GitHub for its main and compares it before fetching, with the code and the lock of `nbs pr --sync`, and says both commits when main moved. A main that can't be brought is said once per pair of commits while the run still exits 1, and the branches are judged all the same. The dry run asks GitHub and says the main it would bring.

When the staging repository lacks GitHub's main, the mailbox's main counts as known only if the checkout shows it is an ancestor of GitHub's. Merged branches are still retired only where the sync went through. No sudo command and no prompt is added; the timer's period is unchanged.

References: FLW-R1, FLW-R14, FLW-R15, FLW-D15, FLW-D23, PRM-R3.

## Decisions made during the work
- To confirm: FLW-D23, a main that can't be brought is said once per pair of commits (GitHub's and the mailbox's), whatever the words, and the run still exits 1 each time so the unit shows as failed. A new cause with the same two commits is therefore not said by the timer; `nbs pr <project> --sync` says it. Alternatives: compare the words, which can change at each run; exit 0 after the first time. Recorded in the spec.
- To confirm: a failure before either commit is known (the checkout's origin, the lock's file) is still said at each run, as there is no commit to say it once for. Recorded in FLW-D23.
- To confirm: merged branches are not retired after a failed sync, although the branches are now judged: a deletion must not rest on a main GitHub may not have. Recorded in FLW-D23.
- To confirm: what was said is kept in a new file, `<workspace>/main-held.json`, next to `follow-held.json`, whose format (branch to commit) is left alone. Recorded in the sync's contract.
- `nbs pr --sync` gains the same comparison and says both commits, since it is the same code. It still fetches when only the checkout is behind. Its dry run stays offline: only the timer's asks GitHub.
- The run's order moved from `ops/sync-main.mjs` to `ops/lib/sync-main-run.ts`, in a commit of its own before the tests: in the entry script no test could reach it.

## Findings
- The sync by the timer was there since FLW-S1. A director that learned of merges only when `nbs pr --sync` was typed, as seen on 2026-12-26, is thus not explained by a missing step: on that host the timer was failing, not running, or not installed. This change doesn't claim to repair that cause, which can't be seen from a VM.
- Judging the branches after a failed sync wasn't only a matter of removing the skip. The staging repository then lacks GitHub's main, so every refresh looked like new work, and a branch already merged on GitHub looked unmerged and got a push. The checkout, which has fetched GitHub's main, settles both.

## Open points
- On the host, the cause of the missed syncs is still to be read: the last command of "How to check". A key that only a login session holds would fail every unattended fetch.
- The Hold row of `docs/glossary.md` sets `follow-held.json` apart; it should name `main-held.json` too. The glossary is left alone here.
- GitHub lost between the comparison and the fetch can give two lines for one cause in that run.
- Left on purpose, from the review: in `ops/lib/sync-main-run.ts`, the map `newFailures` also holds projects that succeeded in a dry run, without effect.

## How to check
- `node --test ops/lib/sync-main-run.integration.ts ops/lib/sync-main-plan.test.mjs`
- On the host: `node ops/sync-main.mjs --dry-run` says, per project, the main it would bring or that it is already there.
- On the host, whether the timer runs and why it failed: `systemctl --user list-timers nbs-sync-main.timer`, then `journalctl --user -u nbs-sync-main`.

## Verification
- Checks on the final code: typecheck clean; unit 1793 pass, 0 fail, 1 skipped; integration 830 pass, 0 fail; `hourly-copy.integration.mjs`, run alone, 16 pass, 0 fail; commit titles pass. No test-host test ran, and the real sudo wrappers and GitHub were not exercised: the tests stand in for both.
- Red-test gate: the arbiter asked for two more cases (no prompt in any call to GitHub; a failure of the branches' own still said while main is held), then approved.
- Review: two rounds with `reviewer-correctness`, `reviewer-design` and `reviewer-risk`. One blocking finding, found by all three: a follow that couldn't reach GitHub was dropped without a line when main was in sync. It is fixed, with six minor ones; three cases were added and one strengthened, each failing before the fix. The glossary remark is the open point above. The arbiter closed the review with nothing blocking.
- Commits: two more than the three planned, the move of the run and the fix from the review.
- Size: about 600 changed lines for an aim of 220. The tests are 338 of them; the move of the run out of the entry script and the branches judged without GitHub's main make most of the rest.
