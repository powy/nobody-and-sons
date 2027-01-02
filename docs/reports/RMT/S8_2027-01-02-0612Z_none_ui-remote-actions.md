# feat(remote): run the interface's actions from a device paired to act

- **Task ID:** 2027-01-02-0612Z_none_ui-remote-actions
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S8
- **Ticket:** none
- **PR:** none yet · Stack: 10 of 49 on docs/remote-spec, base feat/ui-devices
- **Feature flag:** none

## Context
A device paired with `nbs ui pair --actions` now gets the interface's buttons on the tailnet name, and they run the same commands as on the host (RMT-R7): the dry run first, then the real run, once, and one command at a time. "Prepare review" runs at once, as it does locally.

A form is taken only from a device whose rights are `actions`, with the exact `Origin`, `Sec-Fetch-Site: same-origin`, and a token made for that device and that form. Anything else gets the same empty 403 as before. A real run offered to one device can't be started by another.

A device that only reads still gets pages without any form. The local address is unchanged, and without `ui.remote` nothing of this exists.

## Decisions made during the work
All are recorded in RMT-D24.

- To confirm: a form's token is computed from the device and what the form asks, with a key made at each start of the server, and nothing is stored. Alternative: a list of the tokens given, kept in memory. Also in the agent-log.
- To confirm: once a form has passed every check, the device gets the local page's answer with its reason: another command runs, none may start, the address is wrong, or the real run was used or is too old. Before that, always the empty 403 of RMT-D12. Alternative: the empty 403 for all of them, which leaves the user without a reason. Also in the agent-log.
- To confirm: the device is looked up again once its form has been read, so one removed while sending it changes nothing. A form that passes the checks counts as a visit of its device; a refused one doesn't. Alternative: one look-up, and no visit counted. Also in the agent-log.
- Two commits more than the three planned: the decision in the spec, and the review's corrections.
- Size: about 440 changed lines before this report, above the aim of 300. About 330 are tests.

## Open points
- After a restart of the service, a page still open on the phone has old tokens: its buttons get the empty 403 until the page is loaded again. The local page says to reload; on the tailnet name no refusal gives a reason (RMT-D12).
- Nothing logs these actions yet: that is RMT-S9 (RMT-R8).
- What Tailscale Serve really sends is still to be seen on a real host (RMT-Q1).

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-access.test.ts ops/lib/ui-device-forms.test.ts ops/lib/ui-remote-actions.integration.ts`
- To read first: `classifyRequest` in `ops/lib/ui-access.ts` against the spec's table of requests, then `runFromDevice` in `ops/lib/ui-server.mjs`.

## Verification
On the final code: typecheck clean; all unit tests, 2161 passed and 1 skipped; the integration tests of the interface's pages, actions, real runs and pairing, 68 passed. Those of its service, reports and workspaces, 18 passed, ran before the review's corrections, which change a comment, a type and the spec. No test-host test was run: nothing here changes a system. The full check, integration suites included, runs on the branch's last commit.

The new tests were also run on copies of the code broken on purpose: no token check, no check of the rights, a fixed key, no second look-up of the device, no visit counted. Each was caught.

Arbiter, on the red tests: approved, with five minor points, all applied before the code (a wrong address, a bad token while a command runs, refusals compared whole, a value too strict for a correct token, a server started again).

Review, one round, nothing blocking: `reviewer-correctness` one minor finding, `reviewer-design` two, one of them the same, `reviewer-risk` none. The arbiter accepted both, added one on the wording of RMT-D24, and found the spec and the diff covered. All three are fixed; no reviewer read the corrections.
