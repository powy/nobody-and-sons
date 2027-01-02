# refactor(roles): read a delivered branch's record over its task file

- **Task ID:** 2027-01-02-0428Z_none_delivered-record-read
- **Spec / slice:** docs/specs/ROL-builder-and-corrector.md, slice ROL-S9
- **Ticket:** none
- **PR:** none yet · Stack: 28 of 59 on fix/retry-reruns-reviews, base feat/unmerged-limit
- **Feature flag:** none (nothing changes while no VM writes a record)

## Context
A delivered branch's life after delivery (its tip, base, corrections, merge) is to move from its task file to a record of its own, `delivered/<task id>.json`, which the corrector writes. The host learns to read that record first, because hosts and VMs are updated at different times. One module, `ops/lib/delivered-record.ts`, puts the record over the task file, field by field. The review report, `nbs report times`, the work in the VM that `nbs pr` names and `nbs correct` all read through it. No VM writes a record yet, and without one every output is unchanged. This is slice ROL-S9 (ROL-R4, ROL-D11, ROL-D30).

## Decisions made during the work
All are recorded in ROL-D30.

- To confirm: a field the record owns and lacks is gone, even when the task file still has it. Only the push time falls back, on the end of the task's last attempt. Alternative: take each missing field from the task file, which would bring back a `notFollowing` or an `upkeep` the loop had cleared.
- To confirm: a record that can't be read is named in the report's notes and its task file is read alone; `nbs correct` then says the state is unknown. Alternative: leave the branch out of the report.
- To confirm: a done task whose record's last correction is blocked, with a question, is shown as blocked with that question, as a blocked correction is today. `nbs report times` doesn't count it as delivered meanwhile. Alternative: a list of its own for the questions of corrections.

## Findings
- The follow of open pull requests, `index/to-review.md` and the interface read no task file, so nothing changed there. The only readers are the ones named under Context.
- The hourly copy's filters already let `delivered/` through. A test now holds it.
- `nbs correct` reads the director's folder in the VM, not the state copy. Its script now prints the record after the task file.
- Past 500 task files the report reads the newest. A task file no longer changes after its delivery, so a task now counts as new by its record's date too.
- `JSON.parse` reads a small file nested very deep that `JSON.stringify` can't write again. Such a file from a VM would have ended the report with an error; it is now noted as not read.

## Open points
- The slice that writes the record (ROL-S11) must give it `id`, `branch` and a full `tip`, or the host reads the task file alone. The slice that moves corrections into it (ROL-S12) must give a blocked one `result: "blocked"` and `question`.
- Once a branch is merged, a correction left blocked in its record would go on asking its question. ROL-S12 must tell it from a correction of the merged task itself (ROL-Q14), whose question is real.
- A record without a task file is ignored, without a note.
- Commits beyond the slice's plan: the specs' text, and what the review asked for, in code and in the specs.
- Size: about 570 changed lines for an aim of 300. More than half are tests, one for each reader and each way a record can be unreadable.

## How to check
- Install this on the host before ROL-S11 reaches a VM: a host without it would read only the task file, which then stops changing at delivery.
- `node --test ops/lib/delivered-record.test.ts`: the record over the task file, field by field.
- `node --test ops/lib/delivered-record.integration.mjs`: each reader with and without records, and `nbs correct`'s script.
- `node --test ops/lib/copy-filters.integration.mjs`: `delivered/` reaches the copy.
- Read `ops/lib/delivered-record.ts`, then `readTasks` in `ops/lib/review-io.mjs`.

## Verification
- While working, on the final code: the typecheck, the 2126 unit tests and the 169 integration tests of the readers, `nbs pr` and the copy filters passed.
- Red tests: the arbiter approved them, with one assertion to add (a question cut in the report names the task file when it comes from there), which was added before the code.
- A first full check failed on one of the new tests: two tasks that started together are listed by their files' dates, which its fixture left to chance. The fixture now sets them; the arbiter approved that change, which touches no assertion, and the file then passed 25 times in a row.
- Review: no blocking finding, twelve minor ones once duplicates were merged. The arbiter accepted eleven and part of the twelfth: it kept the name `viewSource`, which the approved tests use. Two of them are answered by a note in the specs, the others by a fix. The reviewers did not read those fixes.
- The project's full check runs on the branch's last commit, this report's.
- No test-host test ran.
