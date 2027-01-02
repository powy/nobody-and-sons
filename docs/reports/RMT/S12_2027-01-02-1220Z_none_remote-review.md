# fix(remote): correct what the review of the whole interface found

- **Task ID:** 2027-01-02-1220Z_none_remote-review
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S12
- **Ticket:** none
- **PR:** none yet · Stack: 14 of 49 on docs/remote-spec, base feat/ui-home-screen
- **Feature flag:** none

## Context
The interface reached from the phone was built in eleven slices, each reviewed alone. This one reads the whole against RMT-R1 to RMT-R13 and fixes what it found. Nothing was blocking: the code meets RMT-R1 to R12, and the runbook of RMT-R13 is complete but still has to be followed once on a real host.

Two behaviors are corrected. A real run refused as it would start keeps its offer and no longer ends the others (UI-R7); one whose line can't be written in the log of remote acts uses up its own offer alone (RMT-D25). The reason of a refused pairing is logged once a minute at most, so an unpaired caller can't fill the service's log (RMT-R5).

The rest is one comparison of secrets in place of two, two tests that the test plan asked for, and documents that still described the interface of before. One limit is written down and not closed: a leaked launch secret may work from the tailnet (RMT-Q16).

## Decisions made during the work
- To confirm: RMT-Q16, a leaked launch secret (the link of `nbs ui`) may open the interface from any device of the tailnet that reaches the host, without pairing or a line in the log of remote acts. The rules of the local address are chosen by the `Host` header alone, and Serve is believed to pass on the one its caller sends; neither was checked against Tailscale. It is stated in the spec, in ADR-0027 and as a check in the runbook, and not fixed, because the fix changes the table of requests. Recommended: refuse on the local address any request that carries a header Serve always adds. Alternative: accept the limit.
  - Roadmap line to add: `- ui-local-not-through-serve: The interface's local address refuses a request that came through Tailscale Serve (RMT-Q16)`
- To confirm: a refused pairing's reason is logged once a minute at most, by reason, so each wrong try of one code still has its line. A second code made within the same minute may lose the lines of its first tries. Alternative: no limit. Recorded in RMT-R5's correction on the store.
- A real run's offers go in two steps: its own once the run is admitted, the others once its line is written. Emptying them all at the first step, as first done here, still ended the others for a run that never started; emptying them all at the second would have kept its own offer, against RMT-D25 (2).
- One commit a finding, so eleven commits where two were planned.

## Findings
What the review says of each requirement, from reading the code and its tests:

| Requirement | Code | What it found |
|---|---|---|
| RMT-R1 | met | no test showed that `nbs ui --foreground` has no guard on the checkout: added |
| RMT-R2, R3 | met | none |
| RMT-R4, R11 | met, as the table of requests says | the limit of RMT-Q16 |
| RMT-R5, R12 | met | a refused pairing logged without a limit: fixed |
| RMT-R6 | met | none |
| RMT-R7 | met | offers of real runs lost by a refusal: fixed; two copies of the constant-time comparison: one left |
| RMT-R8 | met | other offers ended when an act's line can't be written: fixed |
| RMT-R9 | met, as far as tests show | `/devices` was not among the pages tested: added |
| RMT-R10 | met | none |
| RMT-R13 | the runbook is complete | not yet followed on a real host |

## Open points
- The runbook has to be followed once on a real host (RMT-R13): it answers RMT-Q1, Q14 and now Q16. No browser or phone has shown the pages either (RMT-R9, "nothing scrolls sideways").
- The glossary lacks four terms the feature uses: act, log of remote acts, local address, remote name (also written "tailnet name"). This slice may not change it. For "act", the report of S9 proposes a definition.
- `docs/specs/PRN-pruning.md` still calls `prune-timer` the last step of `nbs factory init|update`; three steps follow it. It comes from before this feature.
- ADR-0027 is still marked proposed.
- The spec's status stays "slices in progress": RMT-S13 (RMT-R14) is not built, and this review doesn't cover it.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test "ops/lib/ui*.test.*"`
- `node --test ops/lib/ui-reports.integration.mjs ops/lib/ui-audit.integration.ts ops/lib/ui-pairing.integration.ts ops/lib/ui-service.integration.ts`
- To read first: `run` and `runForm` in `ops/lib/ui-server.mjs`, then RMT-Q16 in the spec and part 4 of `docs/runbooks/remote-interface.md`.

## Verification
On the final code: typecheck clean; unit tests, 2189 passed and 1 skipped; the interface's integration tests, 116 passed; on the test host, `ops/lib/ui-service.testhost.ts`, 7 passed. The full check, integration suites included, runs on the branch's last commit.

Review of the whole feature: `reviewer-correctness`, `reviewer-design` and `reviewer-risk` on RMT-R1 to R13, eleven findings once merged, all minor. The arbiter accepted them all: nine are fixed, two are listed above for a decision (RMT-Q16, the glossary).

Arbiter, on the tests: approved, those of the offers and of the log limit having failed for the right reason before the code changed; the two that fill gaps of the test plan passed at once. One more refusal was added to a test at its request.

Review of this change, one round by the same three reviewers: nothing blocking, four minor findings once merged, all accepted by the arbiter and fixed (the offers ended by an act's unwritten line, with a test it approved first; the wording around RMT-Q16; a stale line of the FLW spec). No reviewer read these last corrections.
