# feat(remote): install the interface on the phone's home screen

- **Task ID:** 2027-01-02-0746Z_none_ui-home-screen
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S11
- **Ticket:** none
- **PR:** none yet · Stack: 13 of 49 on docs/remote-spec, base feat/ui-serve-step
- **Feature flag:** none

## Context
A phone can keep the interface on its home screen, where it opens full screen like an app (RMT-R10). The pages of the tailnet name link a web app manifest and its icon; the pages of the local address don't, since a browser asks for a manifest without the launch cookie. The app opens on `/pair`, which sends a paired device to the home page.

Every page also sets the browser's theme color, and the content security policy allows images and a manifest from the interface itself (UI-R12). The two icons are drawn in code by `ops/draw-icons.mjs` and committed. The runbook says how to install the app.

Without `ui.remote`, only the theme color and the policy change. There is no service worker.

## Decisions made during the work
All are recorded in RMT-D27 and in the agent-log.

- To confirm: the app is named "Nobody & Sons", "nbs" for short, the same for every factory, because the manifest is served before any pairing (RMT-Q12). Alternative: the host's name, which any allowed login could then read without a paired device.
- To confirm: the server adds the links as it sends a page on the tailnet name. Alternative: a parameter through every page function.
- To confirm: the same pages link the small icon. Otherwise a browser may ask for `/favicon.ico`, which the policy no longer stops and which counts towards the lock of RMT-R12 when the device is unknown. Alternative: leave that path out of the count, which changes the spec's table of requests.
- To confirm: the manifest is made in the code, because it holds the icons' addresses, which change with their content. Its `id` is `/`, so that changing the start address later keeps the same app.
- To confirm: one drawing, a white factory on blue, serves as the plain icon and as the one a phone cuts to its own shape. Alternative: two more files.
- To confirm: the theme color is the page's background, light or dark, on both addresses. A manifest takes one color, so the app's opening screen is light even on a dark phone.
- One commit more than the two planned: the review's corrections, in two specs and a comment.
- Size: about 340 added lines before this report, above the aim of 160. About 175 are tests, and 75 draw the icons.

## Open points
- No phone or browser has installed it: this needs the tailnet's HTTPS address. The runbook's part 5 says what to try, and whether the app shares the browser's pairing goes in RMT-Q14.
- The bare 403 has no page to link an icon from. A browser that holds an unknown device's cookie may ask for `/favicon.ico` after it, so one visit may count twice towards the lock. A paired device is never locked out.
- Two factories on one phone have the same name and icon until the user renames one.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-home-screen.test.ts ops/lib/ui-static.test.ts ops/lib/ui.test.mjs`
- `node --test ops/lib/ui-remote-actions.integration.ts`
- `node ops/draw-icons.mjs`, then `git status`: with the Node of `config/defaults.json`, nothing changed
- To look at: `ops/static/icon-512.png`
- To read first: `manifestText` in `ops/lib/ui-static.ts`, then `withHomeScreenLinks` in `ops/lib/ui.mjs` and `pageFor` in `ops/lib/ui-server.mjs`.

## Verification
Before the review's corrections, which change two specs and a comment: typecheck clean; unit tests, 2187 passed and 1 skipped; the interface's integration tests, 113 passed. No test-host test was run: none covers this change. The full check, integration suites included, runs on the branch's last commit.

Arbiter, on the red tests: two changes asked (each address holds its content's digest, the theme color on the streamed run page too), both made, with most of its optional ones. The tests then failed because the code didn't exist, and were not changed afterwards.

Review, one round, nothing blocking: `reviewer-correctness` two minor findings, `reviewer-design` two, `reviewer-risk` none; three once merged, all about texts that named the stylesheet alone. The arbiter accepted the three, and they are fixed; no reviewer read the corrections.
