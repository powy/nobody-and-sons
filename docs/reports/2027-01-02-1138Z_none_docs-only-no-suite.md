# feat(checks): give a branch of documents only the light check, never the full one or the big tests

- **Task ID:** 2027-01-02-1138Z_none_docs-only-no-suite
- **Spec / slice:** none (amends docs/specs/CHK-full-checks.md, CHK-R2 and CHK-R4)
- **Ticket:** none
- **PR:** none yet · Stack: 33 of 59 on fix/retry-reruns-reviews, base feat/suite-on-request
- **Feature flag:** none (the setting `documentPaths`, set to an empty list, turns the rule off)

## Context
Every delivered branch paid the project's full check at its delivery and again each time its base moved, even when it changed only documents. Such a branch now gets the light check (`checkCommand`) in its place, and its big tests (`suiteCommand`) are never run.

A branch is documents only when every path it changes against its base is a document: everything under `docs/`, every `.md` and every `.txt`, except the `.txt` files that are code, such as `requirements.txt`. Both names of a renamed file count, and what git can't tell counts as code. A project gives its own list in `documentPaths`.

The checks record of such a branch has a level of its own, `documents`, and says `full check: not needed, documents only`. The host reads it as ready: `nbs pr --check` shows the line and `--ready` takes it as a pass. In a stack, the full check and the big tests run on the highest branch that changes code. The reviews are the same as for any branch.

Requirements CHK-R2 and CHK-R4, decision CHK-D13.

## Decisions made during the work
All are in CHK-D13.
- To confirm: the record has a third level, `documents`, beside `full` and `light`. An older host reads it as light, so it never takes the branch for a fully checked one.
- To confirm: without a `checkCommand`, the rule is off. Such a branch would otherwise get no check at all.
- To confirm: the `.txt` files that are code stay code under `docs/` and whatever `documentPaths` says.
- To confirm: every `.txt` in a folder named `requirements` or `constraints` is code too. This goes beyond the three names first given, and covers pip's other usual layout (`requirements/dev.txt`).
- To confirm: a new item on top of documents waits for the code below them to have its full check.
- To confirm: `nbs-director full-check` follows the same rule in a session, so that the loop can reuse its pass.
- To confirm: the host's timer may send a resolved conflict of such a branch to its open pull request after the light check alone, since no full check will follow.
- To confirm: a tip on which no check is known to have run (a refresh whose end was lost, a clean merge made by hand) gets one full check, even on documents only.

## Findings
- The script that installs the director's files in a VM was one file away from its tested size limit. Its failure handling is now written once, in a commit of its own, which leaves room for about a dozen more files.

## Open points
- Update the host with the VM: an older host shows a branch of documents only as not ready.
- Documents cut from a base that is still open, but whose tip they no longer hold, count as a pass for a new item, though that base may have had no full check since its refresh. The item's own full check covers it.
- A change of `documentPaths` judges only the tips pushed after it, and a branch delivered before this change follows the rule from its next move.
- With `suiteWhen` at `branch`, code under two tops may wait for the big tests because of the top that waits. It did before this change too.
- The glossary lacks "documents-only branch".
- Size: about 770 added lines before this report, for an aim of 220. About 450 are tests. The rest beyond the aim is that every place that ran or read the full check had to know the rule: the loop, the session's helper, the stacks, the big tests' queue and the host.
- Commits: two more than planned, the install script's and the corrections of the review.

## How to check
1. `node --test skills/director/lib/documents.test.mjs ops/lib/pr-checks-plan.test.ts ops/lib/resolutions-sent.test.ts`
2. `node --test --test-name-pattern=CHK-D13 skills/director/director-loop.integration.mjs skills/director/director-full-check.integration.mjs ops/lib/pr-batch.integration.mjs` runs the loop, the session's helper and `nbs pr` on scratch projects.
3. After the host's update and `provision-vm`: let the director deliver a branch that changes only a spec, then `node ops/nbs.mjs pr <name> --check`. Its line says `full check: not needed, documents only`.

## Verification
- Red-test gate: the arbiter asked for four changes, which were made, and the tests were not shown to it again. It approved the changed test of the install script separately.
- Review, one round: one blocking finding, fixed: a tip that no check had run on could be recorded as passed. Of twelve minor ones, the arbiter rejected two (a glossary entry, and removing the kit's sentence on `documentPaths`) and accepted ten, two of them in part; what it accepted is fixed. It approved the expectations of the fixes' tests beforehand. No reviewer read the fixes.
- On the code as reviewed: the loop's 430 integration tests passed. On the final code: 2207 unit tests and the typecheck passed, and so did the integration tests of the checks, the stacks and the big tests.
- Nothing was run against a real VM or host, and no test-host test was run: none covers this.
- The full check, integration suites included, runs on the branch's last commit.
