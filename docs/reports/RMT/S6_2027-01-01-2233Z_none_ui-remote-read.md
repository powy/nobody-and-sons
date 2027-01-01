# feat(remote): let a paired device read the pages on the tailnet name

- **Task ID:** 2027-01-01-2233Z_none_ui-remote-read
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S6
- **Ticket:** none
- **PR:** none yet · Stack: 8 of 49 on docs/remote-spec, base feat/ui-pairing
- **Feature flag:** none

## Context
A device paired with `nbs ui pair` now reads the home page, the runs and the reports on the name given by `ui.remote` (RMT-R4, RMT-R11, RMT-R12, and the last-seen time of RMT-R6). Until now the redirect after pairing ended on a refusal.

One function classifies every request from its `Host`, its other headers, its cookie and the address it comes from. The local address keeps its own rules. On the remote name, a page needs a loopback peer, an allowed login and the cookie of a device that this same login paired; anything else gets the same empty 403. The launch secret opens nothing there, and a device's cookie opens nothing on the local address.

Ten unknown device cookies within a minute lock their login for ten minutes, the pair page included; paired devices still read. A device's last-seen time is written, and its cookie sent again for 90 days, at most once a minute. The log names the `Host` of a request refused with 421, once a minute at most.

A device only reads: it can change nothing, and its home page holds no form. Without `ui.remote` nothing of this exists.

## Decisions made during the work
- To confirm: a device's home page holds no form and no word about one, whatever its rights, until RMT-S8. The server's form token would otherwise leave the local address, for buttons that answer 403. Alternative: show them. Recorded in RMT-D22 and in the agent-log.
- To confirm: a store of devices that can't be read refuses every device but counts none as unknown, and a request refused during a lock doesn't make it longer. Alternative: count them, which would lock the login out of the pair page for a fault of the host. Recorded in RMT-D22 and in the agent-log.
- To confirm: a path that is no page gets the bare 403 even from a paired device; a run or a report that doesn't exist gets the usual 404. Alternative: 404 for both. Recorded in RMT-D22 and in the agent-log.
- To confirm: a page's 404 and the redirect of `/pair` renew a device as a page does, and a last-seen time ahead of the clock is written again. Alternative: pages that exist only. Recorded in RMT-D22 and in the agent-log.
- Three tests of the slice before are gone with the function they tested, `remoteAnswer`; their cases are in the table of `ops/lib/ui-access.test.ts`. The arbiter checked that none is lost.
- To confirm: the writer of the interface's private files now flushes a file to disk before renaming it. The store of devices is written again when a device is seen, and a power loss could have left it empty. The server's record and prune's report use the same writer. Alternative: leave it, and repair the store by hand after such a loss. Recorded in the agent-log.
- Four commits more than the three planned: the corrections of two reviews.
- Size: about 800 changed lines (700 added, 100 removed) in code and tests, above the aim of 340. About two thirds are tests.

## Findings
- The lock can't use the host's clock: set back during a lock, it would keep the login out for longer than ten minutes. It uses `performance.now()`, which never goes back.

## Open points
- For RMT-S7: a device unseen for 90 days is still accepted when its old cookie comes back. RMT-S7 must refuse it at the request, and not only remove it from the store.
- A caller that passes for an allowed login, a local process included, can keep that login locked. No new device can then be paired under it; those already paired are not affected (RMT-D12).
- For RMT-S7: a last-seen write is skipped when the folder of the user's state is not in its place, and no test covers that check. A test with the workspaces layout can cover it together with `nbs ui unpair`.
- For RMT-S7: the flush protects what the store holds, not the rename. After a power loss the older store could come back, with a device just removed; `nbs ui unpair` should flush the folder too.
- What Tailscale Serve really sends is still to be seen on a real host (RMT-Q1).

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-access.test.ts ops/lib/ui-pairing.test.ts ops/lib/ui.test.mjs ops/lib/ui-pairing.integration.ts`
- The table to compare with the spec's: `classifyRequest` in `ops/lib/ui-access.ts`.

## Verification
While working, on the final code: typecheck clean; all unit tests, 2121 passed and 1 skipped; the integration tests of the interface and of prune, 74 passed. The real commands were also run by hand, before the last corrections, with a trial host file and a scratch state folder: a device paired with `nbs ui pair` got the home page without a form, and an empty 403 without its cookie or for a POST. No test-host test was run: nothing here changes a system. The full check, integration suites included, runs on the branch's last commit.

Arbiter, on the red tests: approved on four blocking conditions (a POST without a device cookie, a store that can't be opened, a last-seen write that never waits, a full minute for the count), all applied before the code with its minor points. On the tests as they stood with the code: approved, with four missing cases, all minor; it found no case lost with `remoteAnswer`.

Review, in two passes, nothing blocking in either:
- First pass: seven minor points, all accepted and fixed, with two more tests (a clock moved during a lock, a clock set back for the log) that failed before the fix.
- Second pass, on the whole branch with those corrections: `reviewer-correctness` found nothing, `reviewer-design` two minor points (a constant's name, a sentence of `config/README.md`), `reviewer-risk` one (the flush before the rename). With the four missing tests, the arbiter accepted all seven. Six are fixed; the seventh, the test of the state folder's check, is left to RMT-S7.

No reviewer read the corrections of the second pass. Its three test corrections passed at once, the behavior being there already; each was seen to fail with the code broken on purpose. The flush has no test of its own: it would take a power loss.
