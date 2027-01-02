# feat(send): give an open pull request its report's title and description

- **Task ID:** 2027-01-02-0055Z_none_send-retitle
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S10
- **Ticket:** none
- **PR:** none yet · Stack: 11 of 14 on docs/send-spec, base feat/send-approve
- **Feature flag:** none

## Context
A pull request keeps the title and description it was opened with, even when its branch's report is corrected afterwards. `nbs pr <project> --retitle <branch>` brings them up to date. It shows both titles and both descriptions, GitHub's and the report's, asks once, then runs `gh pr edit` (SND-R10). It pushes no commit, and says so when the pull request is behind the branch in the mailbox, since the new text may then speak of commits GitHub doesn't have. With nothing to change, it says it in one line and asks nothing.

With `--prepare` it writes a plan instead of asking, and `--approve <digest>` applies that plan under the rules of a prepared send: once, within 30 minutes, and only if nothing it showed has moved.

Just before the edit, the pull request is read from GitHub again. If its title, description, head or base is no longer what was shown, nothing is edited. Each edit, and each one that failed, adds a line to the log of sends (SND-R11).

## Decisions made during the work
All are recorded in SND-D19.
- To confirm: two descriptions that differ only by their line endings or their last blank lines are the same.
  GitHub's editor changes line endings by itself, so an exact comparison would offer an edit that changes nothing a reader sees.
- To confirm: a pull request whose head moved since it was shown refuses the edit, even when the 15-minute timer moved it.
  A prepared send accepts that move. SND-R10 asks for the stricter rule here; the cost is to run the command again.
- To confirm: the plan holds the branch's checks and the work in its VM, but a retitle neither shows nor compares them.
  They warn about sending commits, and a retitle sends none.
- To confirm: an edit that fails uses the plan and is logged as `failed`; a refusal before the edit keeps the plan and logs nothing.
  A failed `gh pr edit` may still have gone through, so the message asks to look on GitHub.
- To confirm: a branch without a kit report takes its texts from its commits, as in a send (PRM-R2).
  The alternative is to refuse it.
- To confirm: the plan file holds the replaced texts in a field named `replaces`.

## Open points
- The real `gh pr edit` was never run: `gh` isn't installed in the VM, and the tests use a stand-in. From memory, some older releases of `gh` fail on this command with an error about "Projects (classic)". Try it once on the host before relying on it.
- `docs/glossary.md` has no row for a retitle, nor for a prepared plan of either kind. Left to the item that owns the glossary.
- As since SND-S9, `--prepare` ends with `digest: <64 characters>`, where BRD-R10 expects the digest alone.
- Six other files keep their own copy of the `stop` function that `ops/lib/pr-result.ts` now shares between three.
- Size: about 1,300 changed lines with this report, well above the 240 aimed at. About 640 are tests.
- Commits: beyond the two planned, one for the documents, one for the review's corrections and one for this report.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-retitle-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test ops/lib/pr-retitle.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host, for a branch with an open pull request: `node ops/nbs.mjs pr <project> --retitle <branch> --dry-run` shows both texts and edits nothing. Without `--dry-run` it asks, then edits. `tail -1 <root>/nbs-instance/state/pr/<project>/sent.jsonl` shows the line.

## Verification
- Red-test gate: the arbiter approved the tests with seven blocking changes and eight others; all were made.
- Review: correctness, design and risk reviewers, nothing blocking. Of their eleven minor findings, the arbiter accepted eight, now fixed, and rejected three. The two that changed behavior: a base changed during the question wasn't noticed, and text added by hand on GitHub below the lines shown could be replaced without a word. Their tests failed before the fix.
- After the corrections: the typecheck passed; unit tests, 2,107 passed and 1 skipped; integration tests of every `nbs pr` form, 207 passed.
- No test-host test was run: they need a host of their own.
- The full check, slow suites included, runs on the branch's last commit.
