# docs(board): spec of the board

- **Task ID:** 2026-12-25-2309Z_none_board-spec
- **Spec / slice:** docs/specs/BRD-board.md, the spec itself (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 2 on docs/board-spec, base main
- **Feature flag:** none

## Context
The user has no single page that shows every unmerged branch, where it stands and what to do next: the facts are spread over the mailbox, the director's files, the checks records, the review copies and GitHub. The BRD spec (draft) describes that page, the board, and the acts on it: send, fix, answer, merge, or merge a whole validated stack, from the host or a paired phone. It holds the requirements BRD-R1 to R25, the decisions BRD-D1 to D17, the questions BRD-Q1 to Q21 with a default each, and the slices BRD-S1 to S27.

ADR-0028 (proposed) says who may approve an act from the interface, what one approval covers, and under which policy the interface may serve one script of its own. ADR-0024, on npm packages for the interface, gains what the board needs of it: merging this change accepts it. The interface's spec had excluded reviewing, creating pull requests, the queue and a script; each now has a line that points to BRD.

The first draft was checked against the code of main at 611ded8. Where the code says otherwise, the requirement stays as drafted and the correction beside it is what gets built. There is no code in this change. Merging it approves the spec, with the default of each open question.

## Decisions made during the work
The answer to BRD-Q2 and the decision BRD-D15 are the user's. The defaults of the other questions up to BRD-Q14, and the decisions up to BRD-D16, come from the first draft. The rest was decided during the work.

- To confirm: BRD-Q1, Q3, Q5 to Q12 and Q14, each with the draft's default.
- To confirm: BRD-Q4, the state copy keeps one previous version of a file an hour, as now. LOGS-R2 changes for that copy only, never for a raw log.
- To confirm: BRD-Q13, a branch's changes are read in `<workspace>/staging.git`, which the 15-minute timer refreshes. Alternative: a clone of its own.
- To confirm: BRD-Q15, an hourly pass waits up to two minutes for a state-only pass, which may take 60 seconds in all and 20 for a VM. Alternative: a lock of its own for the state copy.
- To confirm: BRD-Q16, a pull request with no check may be merged: with a queue at once, directly after ten minutes and behind the warning. Alternative: refuse it.
- To confirm: BRD-Q17, a report's relative link is shown as text. Alternative: a link to GitHub, which exists only once the branch is sent.
- To confirm: BRD-Q18, the sync's timer writes its pushes in the sent log.
- To confirm: BRD-Q19, no train in a project without a queue: each pull request is merged by its own tap. Alternative: one approval for a series of direct merges.
- To confirm: BRD-Q20, a direct merge is refused where a queue is found, or where that can't be read, so a project whose key was forgotten isn't merged past its queue. This narrows the answer to BRD-Q2 ("without the key, direct") to projects that have no queue.
- To confirm: BRD-Q21, a branch the queue updated and then let go is sent anew by hand, once the user has deleted it on GitHub. Alternative: the sync brings the queue's merges into the mailbox.
- To confirm: BRD-D17, corrections are written beside the requirements, whose text and ids stay.
- To confirm: one rule for what an approval covers (BRD-R13), for a single request as for a train. New work is sent only once the merge request is withdrawn.
- To confirm: a branch counts as merged on GitHub's word only, not on a task file's (BRD-R2).
- To confirm: the stage table is rewritten with its corrections in it, and says what changed (BRD-R4).
- To confirm: ADR-0024's status is written as accepted by the merge of this spec, and its mentions in ADR-0002 and `docs/design.md` follow.
- To confirm: ADR-0028 excepts a project without a queue from "nbs never merges by itself", as the answer to BRD-Q2 asks, and calls the `autoFix` key a standing approval to write corrections.
- To confirm: BRD-D15 and D16 are dated 2026-12-25; the draft had the next day.
- To confirm: one line in `docs/design.md`, which `CONTRIBUTING.md` asks for with every design decision.

## Findings
Where the code differs from the draft:
- A held hourly lock ends a pass with 75, which `nbs stop`, `project remove` and `review prepare` read as a failure (`runPass`, `ops/lib/hourly-pass.mjs`) (BRD-R1).
- The state copy has no date of its own: its age is read from `usage.json` (`copyFacts`, `ops/lib/review-io.mjs`) (BRD-R1).
- Each rewritten state file leaves a copy in `history/` (`rewrite`, `ops/lib/log-promote-io.ts`) (BRD-R1, Q4).
- A migration and a workspace move hold the hourly timer only (`ops/lib/migrate-plan.mjs`, `ops/move-workspace.mjs`): a second timer would write into a folder being moved (BRD-R1).
- A task between two attempts is `waiting`, neither running nor blocked (`endAttempt`, `skills/director/lib/tasks.mjs`), and a task's place counts its whole chain (`nextTurn`, `skills/director/lib/turns.mjs`) (BRD-R2).
- `parseTaskState` (`ops/lib/review-plan.ts`) drops fields the board needs, and `status.json` doesn't say what runs (`gateStatus`, `skills/director/lib/status.mjs`) (BRD-R2, R20).
- The sync's timer pushes to GitHub without a log line, and accepts a merge of any branch the mailbox has (`followOpenPrs`, `judgeBranch`, `ops/lib/pr-follow-io.mjs`) (BRD-Q18, R13, R15).
- The staging repository drops what no branch of the mailbox reaches (`freshStaging`, `ops/lib/pr-io.mjs`), so a queue's merge has to be fetched (BRD-R15).
- A streamed page drops lines for a slow reader (`pageWriter`, `ops/lib/ui-server.mjs`): an approval must not rest on it (BRD-R10).
- An action always gets `--dry-run` and its offer lasts 10 minutes (`uiAction`, `REAL_TOKEN_MINUTES`, `ops/lib/ui-actions.mjs`); a command's standard input is closed (`runChild`), and a body is limited before its action is known (`runRequest`, `ops/lib/ui-server.mjs`) (BRD-R10, R12).
- Four of the eight commands of the home page belong to no project (`ACTIONS`, `ops/lib/ui-actions.mjs`) (BRD-R7).
- `ops/sync-main.mjs` can't be asked for one project (BRD-R18).
- `markdown-it` 15.2.1, tried with `html: false`: script elements and `javascript:` links stay text, but `mailto:` is a link and an aligned table's cells get a `style` attribute (BRD-R9).

What was wrong in the draft itself:
- The GitHub query read no closed pull request, so refused work would have read as ready to send (BRD-R3).
- An approval would have covered work pushed after it, and a stopped train left its request with the queue (BRD-R13, R15).
- GitHub's auto-merge without a merge queue merges a green pull request at once: it isn't a queue (BRD-R13).
- "In the merged base" let in commits added to a branch after its merge (BRD-R15).
- A reason held an age, which freezes in a stored snapshot (BRD-R4).
- The draft of ADR-0028 ruled out every merge made by nbs, against the answer to BRD-Q2.

## Open points
- What the spec says of `gh`, of GitHub's queue and auto-merge, and of Mergify's commands and check comes from what is known of them, not from a try: S3, S4 and S14 check it on the host first.
- S14 has grown: the methods, the queue's detection, the withdrawal and the rule on approvals. The slicing rationale says where to cut it.
- BRD-S3 waits for the log that SND-S9 writes, S6 for RMT-S2 and S8 for RMT-S1: the first part can't be built before those.
- BRD-S10 and S23 are reviews, not behaviors, which the spec template doesn't foresee. Kept as planned.
- BRD-Q21's default closes the pull requests above in the stack. If a queue's failed update turns out to be frequent, the alternative is worth its own change to FLW.
- This repository has `.mergify.yml` and no `merge` key: until its host file says `mergify`, `nbs merge` refuses it.
- The words board, snapshot, stage and train are defined by the glossary's own change, not here.

## How to check
Read `docs/specs/BRD-board.md`: the questions first (Q2 with Q20, then Q16, Q19 and Q21 weigh most), then the corrections of BRD-R13 and R15, which say what an approval covers, then the stage table. Then ADR-0028. `git diff origin/main --stat` lists documents only.

## Verification
- Full checks passed: the clean install, the typecheck, 1,706 unit tests (one skipped), the commit titles, 745 integration tests and the 16 of the hourly copy. No test-host test ran: there is no code.
- No red tests: the arbiter judged the spec's test plan instead. Not approved at first; approved once the missing cases were added.
- Review, three rounds (correctness, design, risk), each with blocking findings: 19 in the first, all accepted by the arbiter; ten in the second; six in the third, plus one found while fixing them. The arbiter's check of the final text found two more. All are fixed. The fixes made after the third round were checked by the arbiter, not by the reviewers again. No blocking finding is open. Two minor ones were rejected because drafts on other branches answer them (`unmergedLimit` in ROL, the glossary's words), and one is under Open points (the review slices).
