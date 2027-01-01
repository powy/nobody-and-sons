# refactor(remote): serve the pages' style as one stylesheet

- **Task ID:** 2026-12-27-0951Z_none_ui-stylesheet
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S2
- **Ticket:** none
- **PR:** none yet · Stack: 4 of 49 on docs/remote-spec, base feat/ui-service
- **Feature flag:** none

## Context
The style of the interface's pages was written inside each page, which needed a content security policy that allows inline styles. It moves, with the same rules, to `ops/static/ui.css`, which the interface serves at `/static/<digest>/ui.css`; the policy becomes `style-src 'self'` (RMT-R9, UI-R12). This prepares the phone layout, which then only changes this file and the pages.

The address holds the digest of the file, so the browser keeps it for good, the one exception to `no-store` (RMT-D8). A request's path is only compared with the addresses of a fixed list, never used to find a file (RMT-R11). The stylesheet needs the launch cookie and the interface's own address like every request, so the 401 and 421 pages show unstyled.

## Decisions made during the work
- To confirm: the stylesheet is read once, at the first call, and the server makes that call before it listens. The page functions need its address, and the installed engine loads the same modules without `ops/static/`: a read at loading would stop its timers. The page functions are therefore pure but for that one read. Alternatives: the address passed to every page function, the digest written by hand in the code, `ops/static/` in the engine. Recorded as RMT-D18 and in the agent-log.
- To confirm: run files and reports keep the strict policy, though Chromium then stops wrapping their long lines (see Findings). Alternatives: `'unsafe-inline'` for these two plain-text answers only, or HTML pages with the text escaped. Recorded in RMT-Q11 and in the agent-log.
- To confirm: the stylesheet is sent with `Cache-Control: private, max-age=31536000, immutable`. RMT-D8 says "cached for good" without naming the directives; `private` because the file is behind the launch cookie. Logged in the agent-log.

## Findings
- Chromium shows a `text/plain` answer inside a `<pre>` it makes itself, whose inline style wraps long lines, and it applies the answer's own policy to that style (`TextDocumentParser::InsertFakePreElement`, `Element::IsStyleAttributeChangeAllowed`, read on 2026-12-27). With `style-src 'self'`, long lines of `/runs/…` and `/reports/…` are expected to scroll sideways. Read in the source, not seen on screen.
- The engine copy takes only `.mjs` and `.ts` files from `ops/`. A module that reads another kind of file when it loads works in every test run from a checkout and fails on the host; a test now loads the interface's server module from such a copy.

## Open points
- No browser was available: the pages' look, unchanged in the rules, was not compared on screen.

## How to check
- `node --test ops/lib/ui-static.test.ts ops/lib/ui.test.mjs`
- `node --test ops/lib/ui.integration.mjs`
- In a browser: `node ops/nbs.mjs ui --foreground --port 9000`, open the address printed. The home page looks as before, and the browser's console names no refused style. Then open a run file with a long line in Chromium, to see whether it still wraps.

## Verification
While working, on the final code: typecheck clean; unit tests 1954 passed, 1 skipped; the interface's integration tests, 45 passed. No test-host test was run. The full check, integration suites included, runs on the branch's last commit.
Arbiter, on the red tests: one blocking gap (nothing covered the installed engine, which has no stylesheet) and minor ones. The gap and the type errors were corrected before the code, on which condition the tests were approved. It also approved the new policy text in the existing UI-R12 test.
Review: `reviewer-correctness`, `reviewer-design` and `reviewer-risk` found nothing blocking and four distinct minor points; the arbiter accepted all four. Three are fixed: a test that a server without its stylesheet never listens (checked to fail without the call), the comments that called the page functions pure, and this report, which the spec already linked. The fourth is the wrapping above, recorded and left to confirm. The reviewers did not read the corrections.
