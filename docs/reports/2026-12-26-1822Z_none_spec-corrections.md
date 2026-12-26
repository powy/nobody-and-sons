# docs(specs): correct the specs merged on 2026-12-26

- **Task ID:** 2026-12-26-1822Z_none_spec-corrections
- **Spec / slice:** docs/specs/ (RMT, BRD, NTF, CUT, ROL, SND, and CMD, LNX, PRM, TS, UI, VM), no slice
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on docs/spec-corrections, base main
- **Feature flag:** none

## Context
Six specs were merged on 2026-12-26 and their decisions reviewed afterwards. This change writes down what that review decided. It holds documents only.

The five specs still marked as drafts are approved, so work can be stacked on the branches that change them. The interface can lead to several factories: each host lists the others in its own file, every page switches between them, one section of the board brings together what needs the user everywhere, and a notification names its factory. The size of a pull request is measured by two figures, the code alone and the code with its tests, with an ideal (200 and 400 lines) and a ceiling (400 and 800) above which a justification is needed; a pull request is never refused for its size. The general review by another vendor's model runs by itself where its tool is signed in, unless a project turns it off. The cutting rules are kept, and the rule on business logic goes into the kit as a default. The board will open a wave of the roadmap and leave an item out; anything more is a later spec.

The defaults of six older specs (CMD, LNX, PRM, TS, UI, VM) are confirmed as built, except those the code no longer follows, which stay unconfirmed.

References: RMT-R14, BRD-R26, BRD-R27, NTF-R9, CUT-R3, CUT-R6, CUT-R10, CUT-R13, CUT-R14.

## Decisions made during the work
- To confirm: the opening between factories (BRD-Q22), a security choice. Recommended: the home page may ask the listed factories of its own tailnet, and the route `/needs` alone may be read by the pages of the factories its host lists. A page of one factory can then read what waits in another. BRD-S28 waits for the answer; without the opening, the section only shows the other factories' addresses.
- To confirm: the host only gives the list to the page, and the page asks each factory, so no factory reaches another (RMT-D15, BRD-D19). Asking doesn't count as using the factory, or an open page would keep a pairing alive for ever.
- To confirm: the key is `ui.factories`, and a factory's name is its host's name (RMT-D16).
- To confirm: from the local address, and towards a factory on another tailnet, the switch shows the address to copy, not a link: the browser would not send the device's cookie, and the click would be refused (RMT-R14).
- To confirm: the form of a notification, `<factory> · <project>: <what>`, and the ntfy text that names no factory when it only counts (NTF-D15, NTF-Q17).
- To confirm: the reading of the size rule (CUT-D30). The justification is the report's line `Size:`; without it a branch above the ceiling is said `over the ceiling, no justification` and is not ready to send. A plan aims at the ideal and holds nothing above the ceiling. The ceiling is a setting; the ideal is only a number of the planning rules.
- To confirm: a test is told from code by its path, with a setting for a project of another habit (CUT-Q21).
- To confirm: the loop asks the tool itself at each attempt, and `generalReviewCommand: false` is how a project says no (CUT-D32). A Codex signed in for another use therefore turns the review on, and its vendor reads that project's changes: the loop says so once, and the setup too.
- To confirm: the setup offers Codex alone at first (CUT-Q22). `nbs factory init` makes no VM, so its question only announces the command that each project's setup gives.
- To confirm: only the first stop line offers to open its wave, the plan of leaving an item out names those that wait for it, and its reason goes on standard input (BRD-D21).
- To confirm: seventeen defaults of the older specs stay unconfirmed because today's code differs; the list is under Findings.
- To confirm: the older specs' new statuses: `done` for CMD, LNX, PRM, UI and VM, `slices in progress` for TS.
- To confirm: two rows of CUT's slice table are left as they are (S5 and S11), since two unmerged branches edit them. S11's still says "nothing calls it without the setting", which CUT-R6 no longer says.

The other choices are the decisions of 2026-12-26 themselves: RMT-D14, BRD-D18, BRD-D20, NTF-D14, CUT-D29, CUT-D31, CUT-D33 and CUT-D34.

## Findings
What each part of the review changed, and what was already right:

1. **Status.** ROL, SND, RMT, BRD and NTF: `spec approved`, the plain form of the other specs, which holds no date. CUT was already right. Two sentences of NTF and one of SND that called other specs unwritten or drafts, and the glossary's introduction, follow.
2. **Several factories.** RMT: goal, non-goal, RMT-R14, D14 to D16, two rejected alternatives, slice S13, contract, test row. BRD: goal, BRD-R26, Q22, D18, D19, slice S28, contract, test row. NTF: NTF-R9 with a pointer from R4, Q17, D14, D15, slice S6, contracts, test row. `docs/design.md`: one sentence. Glossary: Factory.
3. **Size.** CUT: a non-goal, CUT-R3, R10, Q4, Q11, D3, D14, D29, D30, S4's row, contracts, test rows. Neither SND nor BRD quotes the 400 lines: nothing to align there.
4. **General review.** CUT: CUT-R6, R14, Q2, Q6, Q22, D31, D32, S6's row, new slice S15, contracts, test rows. CUT-R8 already says what is needed and is unchanged.
5. **Cutting rules and business logic.** CUT: Q1, Q12, R10, R13, D33, D34, the constraint on the verdicts, S14's row, the slicing rationale. The word that replaces "epic" is question Q20, still open; only S9 and S10 wait for it. CUT-R12 needed no change.
6. **Changing the roadmap.** BRD: the non-goal, BRD-R27, D20, D21, slices S29 to S31, S23's requirements, contracts, test row. Glossary: Wave, stop line.
7. **`docs/todo.md`.** Two lines in the backlog.
8. **Older specs.** Every default still to confirm has its mention, but for these, which the code no longer follows:
   - CMD-D5: the director is a service now; Ctrl-C twice is only for older VMs.
   - CMD-D19: PATH is given to the timer, not written as the script's first line.
   - LNX-Q2: the restarts slow down to one every 5 minutes. LNX-R5, a requirement, says 5 seconds too.
   - PRM-Q1 and D12: the checkout is under `projects/`, and the key `workspaces` is refused.
   - PRM-Q4: the title comes from the kit's report.
   - PRM-Q5, D11 and D17: folders and report sections renamed or moved since.
   - PRM-D8: the sync timer calls the bundle wrapper too.
   - PRM-D18: its note now names the split layout.
   - PRM-D19: the timer is `nbs-review.timer`, the step `review-timer`. PRM's contracts still give the old names.
   - TS-D10: no install step states the minimum version of Node.
   - UI-Q1: preparing a review from the page has one root step.
   - UI-Q2: the home page also reads the disks' record and the last prune.
   - UI-D10: the 409 page names the marker file only for a run left by a stopped server.
   - VM-D15: the folder is in the instance repository's state.

## Open points
- The branch of CUT-S11 edits the same table of CUT and adds an ADR saying that nothing runs the general review unless a setting asks for it: CUT-R6 now says the opposite. Whichever merges second must settle it. It also holds CUT-D27 and D28, which is why this change starts at D29.
- CUT-Q17 (may Codex run unattended?) is still unanswered. CUT-S6 and S11 wait for it.
- New slices with no roadmap item yet: RMT-S13, BRD-S28, NTF-S6, CUT-S15.
- The cut of CUT-S6 was written before CUT-R6 changed, and must be read with it.
- ADR-0028 must gain the acts of BRD-R27 and the opening of BRD-Q22, and ADR-0029 the host's name: BRD-S28, BRD-S31 and NTF-S6 do it.
- In CMD's slice table, the built slices still say "in review", and four rows hold a `|` that breaks them.

## How to check
- `git diff origin/main --stat` shows only files under `docs/`.
- `grep -n "^Status:" docs/specs/{ROL,SND,RMT,BRD,NTF,CUT,CMD,LNX,PRM,TS,UI,VM}-*.md` shows no draft.
- Read RMT-R14, BRD-R26 and BRD-Q22 together, then CUT-R3 and CUT-R6.

## Verification
- Typecheck, unit tests (1,822 passed, 1 skipped), commit titles, and the integration suites (854 and 16 passed): green.
- Red-test gate: the arbiter confirms that no test is expected, the change holding documents only.
- Review, round 1 (correctness, design, risk, then the arbiter): 20 findings, 3 blocking. All were accepted, one in part, and fixed: a switch link the browser would have broken, defaults of PRM confirmed though the code differs, a rule placed under the wrong requirement.
- Review, round 2, on the corrections and on every default confirmed: 10 findings, 2 blocking (CMD-D19 and LNX-Q2, confirmed though the code differs), both fixed. One was rejected by the arbiter: PRM-D8 and D10 share a command's name but make different claims, and only D8 is contradicted. No blocking finding is open. The corrections of this round were read by the arbiter only; its last remark, a file the loop never writes, is fixed.
