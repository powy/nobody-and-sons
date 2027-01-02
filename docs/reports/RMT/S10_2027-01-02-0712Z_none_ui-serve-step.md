# feat(remote): set up Tailscale Serve for the interface with nbs ui serve

- **Task ID:** 2027-01-02-0712Z_none_ui-serve-step
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S10
- **Ticket:** none
- **PR:** none yet · Stack: 12 of 49 on docs/remote-spec, base feat/ui-audit
- **Feature flag:** none

## Context
`nbs ui serve` lets Tailscale Serve bring HTTPS from the tailnet to the interface's loopback address (RMT-R3). It asks Tailscale for its state, then runs one command, does nothing when the entry is already there, or stops and says why: Tailscale missing or not connected, no `ui.remote`, another tailnet name, Funnel on, port 443 already in use, or a user who isn't Tailscale's operator. What needs root is printed and never run. `--dry-run` prints the command, and `--off` removes the interface's entry alone.

The new runbook, `docs/runbooks/remote-interface.md`, goes from the tailnet's settings to a paired phone, then to cutting a phone off and turning remote access off (RMT-R13). It holds the first check that only a real host can make (RMT-Q1).

Until the command is run on a host, nothing changes there.

## Decisions made during the work
All are recorded in RMT-D26 and in the agent-log.

- To confirm: Tailscale's operator is read from `tailscale debug prefs`, since neither status text names it. When it can't be read, the command goes ahead and Tailscale itself refuses. Alternative: `tailscale get operator`, which no released version had when this was written.
- To confirm: Funnel on any port of the machine's name stops the command, not on 443 alone. Alternative: 443 only, which leaves another service's Funnel alone.
- To confirm: anything on port 443 of the name besides the interface at `/` stops it, another path included, because that path would share the interface's origin. Alternative: serve beside it.
- To confirm: `--off` works without `ui.remote` and with Funnel on, since it only closes.
- To confirm: the runbook advises taking the operator right back once Serve is set up. The right covers all of the machine's Tailscale settings, Tailscale SSH included, which may give root. RMT-Q4, still open, now says so.
- Three commits more than the four planned: the review's corrections of the code, those of the runbook and the spec, and a repair of the tests' stand-in `tailscale`.
- Size: about 620 changed lines before this report, above the aim of 340. About 270 are tests and 110 the runbook.

## Findings
- `tailscale funnel --https=<port> off` removes what was served on the port, not Funnel alone. Serving the same port, path and target again turns Funnel off and keeps the entry.
- While Serve holds a folder or a Unix socket on any port, Tailscale takes changes from root alone, its operator included. The dry run can't foresee it; the failure prints the line to run with `sudo`.
- These come from reading Tailscale's source (1.107), not from a running one.

## Open points
- Nothing here ran against a real Tailscale. The runbook's part 4 is the first real proof, and its answer goes in RMT-Q1.
- `tailscale debug` and the JSON of the two status commands aren't promised to stay the same. A change there stops the command, or leaves the refusal to Tailscale.
- After the machine is renamed in the tailnet, `--off` no longer finds an entry made under the old name. The runbook says to run it first.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-serve-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test ops/lib/ui-serve.integration.ts`
- On the host, which it doesn't change: `nbs ui serve --dry-run`
- To read first: `setUpPlan` and `offPlan` in `ops/lib/ui-serve-plan.ts`, then parts 1, 3 and 4 of the runbook.

## Verification
On the final code: typecheck clean; all unit tests, 2182 passed and 1 skipped; the integration tests of the command, 4 passed, with a stand-in `tailscale` and a stand-in `sudo` that must never be called. The integration tests of pairing and of the service passed before the review's corrections, which don't touch them. No test-host test was run: none covers this command. The full check, integration suites included, runs on the branch's last commit.

Arbiter, on the red tests: two changes asked (no operator ever set, `sudo` never called), both made, with its optional ones. The approved tests changed once more after the review, as the arbiter listed, and were seen failing first. The test of a large tailnet then failed on most runs: the stand-in `tailscale` ended before its long answer was fully written. The stand-in was repaired, no assertion changed, and twelve runs in a row passed; the arbiter approved it.

Review, one round, nothing blocking: `reviewer-correctness` seven minor findings, `reviewer-design` eleven, `reviewer-risk` five; twenty once merged. The arbiter accepted seventeen, and three in part, and added two of its own. All are fixed as it decided; no reviewer read the corrections. Not taken: printing the line that turns Funnel off and keeps the entry, detecting a folder in Serve beforehand, and the host scripts' plan shape for a command with one action.
