# feat(remote): lay out every page of the interface for a phone

- **Task ID:** 2026-12-27-1012Z_none_ui-phone-layout
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S3
- **Ticket:** none
- **PR:** none yet · Stack: 5 of 49 on docs/remote-spec, base refactor/ui-stylesheet
- **Feature flag:** none

## Context
On a phone, the interface's pages showed as a shrunk desktop page with wide tables. Every HTML page now has the viewport line, and under 700 px each project, and each folder of the disks table, is a card: its name, then its other cells with their column's heading, then its buttons. Long names and paths break instead of widening the page (RMT-R9).

The pages follow the device's light or dark setting, with a contrast of at least 4.5 to 1 for every text color on every background, computed by a unit test from the stylesheet. Links, buttons and fields are at least 44 px high, at every width, so the list of runs is more spaced on a computer too (RMT-D19).

The pages hold the same information as before. Run files and reports stay plain text and can still scroll sideways (RMT-Q11).

## Decisions made during the work
- To confirm: links, buttons and fields are 44 px high on a computer too. RMT-R9 names no width. Alternative: on touch screens only (`pointer: coarse`), which keeps the lists dense on a computer. Recorded in RMT-D19 and in the agent-log.
- To confirm: the colors use `light-dark()` and the cards `(width < 700px)`, with no fallback for older browsers. On iOS before 17.5 the page keeps the browser's own colors, readable; before 16.4 the wide tables stay. Alternative: a `prefers-color-scheme` block repeating each color, and `max-width`. Recorded in RMT-D19 and in the agent-log.
- To confirm: a project's card keeps its GitHub address and VM memory, which RMT-R9 doesn't list for a card. Hiding them would make the phone show less than the computer. Logged in the agent-log.
- The headings of a card come from a `data-label` attribute on each cell, written by the one function that builds both tables, and not from the stylesheet: a column added later can't lose its heading.
- All the red tests are in the first commit, those of the colors and heights included, so that the arbiter approved them in one pass. Two commits after the review were not planned: the long words above 700 px, and clearer tests.

## Open points
- No browser was available: nothing was seen on a screen. The hand check below is the proof that nothing scrolls sideways.
- From 700 px to about 760 px (a phone held sideways, a narrow window), the projects table may still be too wide with long project or repository names. Long branch names, paths and output break there; the other cells keep whole words, since breaking every cell would cut short words. RMT-R9 promises no sideways scroll under 700 px only.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-style.test.ts ops/lib/ui-static.test.ts ops/lib/ui.test.mjs`
- `node --test ops/lib/ui.integration.mjs`
- By hand, on the host: `node ops/nbs.mjs ui --foreground --port 9000`, open the address printed, and use the browser's device mode at 360 px wide (a real phone reaches the interface only once the remote slices are merged). Look at:
  - the home page: one card per project and per disk folder, each with its headings; nothing scrolls sideways; the buttons wrap inside the card; the `owner/repo` field fits;
  - a dry run (start, then project update): the output and the `sudo` lines wrap, the "Run for real" button fits;
  - the "Another command is running" page, and an unknown address (404);
  - the same pages with the device set to dark, then light: text, links, errors in red, buttons, the field's placeholder;
  - at 700, 740 and 1000 px: the tables are back; note whether the projects table is wider than the page.

## Verification
While working, on the final code: typecheck clean; the interface's unit tests, 121 passed. Before the review's corrections (one stylesheet rule, and tests): all unit tests, 1961 passed, 1 skipped; six of the interface's integration files, 38 passed. No test-host test was run. The full check, integration suites included, runs on the branch's last commit.
Arbiter, on the red tests: approved on one blocking condition (a test that the light value is the lighter one, since swapped pairs have the same contrast) and three minor ones, all four applied before the code. It also approved the integration test's looser pattern for the VM cell, which now carries an attribute.
Review: `reviewer-correctness` found one minor point (long words from 700 px up), `reviewer-design` four minor ones (three on the clarity of the new tests, one file header), `reviewer-risk` none. The arbiter accepted all five, approved the three changes to the approved tests, and all five are applied. The reviewers did not read the corrections.
