# feat(cut): check a roadmap folder with the loop's own parser

- **Task ID:** 2026-12-26-2154Z_none_director-check-folder
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S1
- **Ticket:** none
- **PR:** none yet · Stack: 16 of 59 on fix/retry-reruns-reviews, base feat/upkeep-small-conflicts-fast
- **Feature flag:** none

## Context
A mistake in a roadmap was seen only once the director's loop refused it, or not at all when it lay in the order of the items or in the sections of `cuts/`. In a VM, `nbs-director check <folder>` now lists every problem of a roadmap folder and exits 1, or prints its counts of items, chains and stop lines and exits 0 (CUT-R11, slice CUT-S1).

It reads `roadmap.md` and `settings.json` with the loop's own parsers and builds the chains as the loop does. It changes nothing and needs no running loop. `nbs-director check` alone is still the project of that name.

Sending a folder from the host, and comparing it with a project's live roadmap, are CUT-S2's.

## Decisions made during the work
- To confirm: a folder without `roadmap.md` is a problem, though the loop takes it as an empty roadmap (CUT-D27). Otherwise a mistyped folder would pass.
- To confirm: every `## ` heading of a file of `cuts/` is a section, so one that is no id is a section naming no item (CUT-D27). The alternative, passing over it, hides a mistyped id.
- To confirm: an item stacking on one further down the file, or in a cycle, is a problem, though the loop's parser accepts it (CUT-D27). It is the contract's sentence taken literally.
- To confirm: Windows line endings in the roadmap, a byte order mark, and a link to nothing are problems (CUT-D27). They are refused and not corrected, since the loop would still misread the file.
- To confirm: the problems go to stderr, and the success line `roadmap folder checked: items <n>, chains <n>, stop lines <n>` to stdout. The contract asked for a success line without giving its text; CUT-S2 looks for it.
- `parseSettings` also returns its problems one by one. Splitting its single text on semicolons would cut a JSON error that quotes one.
- Expected commits: three more than the three planned: a refactor, the review's corrections and the glossary's row.
- Size: about 380 changed lines before this report, above the aim of 260. More than half are tests; part of the rest is the review's corrections.

## Findings
- The loop's roadmap parser reads a line ending in a carriage return, or following a byte order mark, as prose: a roadmap of plain items saved that way is an empty one, without a word. The check refuses such a file; the parser is unchanged.

## Open points
- The check doesn't know what is merged: two items that both stack on one already merged item are refused, though the loop would start each from `main`. `--against` (CUT-S2) has the project's tasks at hand and could tell.
- CUT-S3 must find an item's section by the same rule, a line starting with exactly `## `. A heading written with a tab is no section, and the check says nothing of it.
- A roadmap that doesn't parse gives one refusal at a time, and its chains and sections are not checked until it does.
- The DIR spec says "stop item" where the CUT contract says "stop line".

## How to check
- `node --test skills/director/lib/folder-check.test.mjs skills/director/director-check.integration.mjs`
- `NBS_NODE=$(command -v node) NBS_DIRECTOR_CHECK=$PWD/skills/director/director-check.mjs bash skills/director/nbs-director check <folder>`, on a folder holding a `roadmap.md`. In a VM provisioned with this change, `nbs-director check <folder>` is enough.

## Verification
- The full check passed on the code before this report: typecheck clean; unit tests 1905 (1904 pass, 1 skipped); integration tests 926 of 926, then the hourly copy's 16 of 16. Test-host tests did not run: no behaviour they cover changed.
- The roadmap folder of this project's director passes the check: 164 items, 25 chains, 4 stop lines.
- Red-test gate: the arbiter asked for two cases, a JSON error kept on one line and an unknown option given alone; with them it approved the tests.
- Review: one round of reviewer-correctness, reviewer-design and reviewer-risk in parallel, then the arbiter. Nothing blocking. Five minor findings were accepted and corrected (files the loop would misread, links to nothing, the order built in three places, the heading rule's reason, the glossary's row); renaming "stop lines" was rejected, since it is the contract's word. No reviewer read the corrections.
