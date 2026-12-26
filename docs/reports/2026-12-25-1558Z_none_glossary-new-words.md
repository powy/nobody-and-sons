# docs(glossary): name the words of the six new specs

- **Task ID:** 2026-12-25-1558Z_none_glossary-new-words
- **Spec / slice:** none
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on docs/glossary-new-words, base main
- **Feature flag:** none

## Context
The glossary gains one row for each of sixteen words of the specs being prepared: the builder and the corrector (ROL), sending without typing (SND), the interface from the phone (RMT), the board (BRD) and notifications (NTF). Each row gives the code name the spec uses and the words to avoid. These features are built side by side; naming their words first gives each concept one name and keeps the branches from all adding to the same table. Director now names the pair of roles of a project, and Feature agent points to Builder. The sixth spec, the cut (CUT), changes the words for a slice and a feature itself, so none of its words are here.

## Decisions made during the work
- To confirm: a note above the table says that a meaning ending with a spec code (ROL, SND, RMT, BRD, NTF) names a word before its code exists, and that a refused spec removes its words.
  Why: neither the specs nor the code are on `main`, and a reader would look for them. Alternative: no mark. Recorded in the agent-log.
- To confirm: the Director row no longer says "It never codes".
  Why: the pair includes the roles whose sessions change code. Alternative: keep the sentence for the loop alone. Recorded in the agent-log.
- To confirm: Stack walk has the code name "to set in its spec", as Host copy has.
  Why: ROL-R6 describes the walk without naming it in code. Alternative: choose a name here. Recorded in the agent-log.
- To confirm: Feature agent's code name `featureAgent` is replaced by "see Builder".
  Why: no code uses it. Alternative: keep it beside the pointer.

## Findings
- Two of the new words already have another use in the code, which their rows now set apart: `holds` in `status.json` (the limits that stop new work) and the branches held by the pull request follow (`follow-held.json`), against Hold; `deliverUpkeep` and `deliverImpact` (later pushes of a branch), against Delivery.
- "Delivered" has two senses in the specs: a delivered branch stays one until its merge (ROL), while the stage `delivered` ends when the branch is ready to send (BRD). Both rows say so.

## Open points
- `docs/design.md` still describes a director that launches feature agents; it changes with the decision record of the two roles (ADR-0026).
- The Token file row, older than this change, has two cells instead of four.

## How to check
Read `git diff main...docs/glossary-new-words -- docs/glossary.md`: the note above the table, the changed rows Director and Feature agent, and the sixteen new rows.

## Verification
- Full checks passed: typecheck; unit 1705 pass, 1 skipped, 0 fail; commit titles; integration 745 pass; `hourly-copy` alone 16 pass. No test-host test ran: nothing here changes a system.
- Arbiter at the red-test gate: approved with no test; no code reads the glossary, so a test would only repeat its wording.
- Review, two rounds (reviewer-correctness and reviewer-design): two findings reported as blocking, the two senses of "delivered" and the missing exclusion in Hold, both downgraded to minor by the arbiter and fixed. The other minor findings on the new rows were fixed too; the two left are under Open points. The second round found nothing blocking; its one remark, on the note above the table, was applied after it. No risk review: no permission, data or external input is touched.
