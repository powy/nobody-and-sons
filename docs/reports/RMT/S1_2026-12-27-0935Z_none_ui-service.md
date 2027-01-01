# feat(remote): run the interface as a service, with nbs ui printing its link

- **Task ID:** 2026-12-27-0935Z_none_ui-service
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S1
- **Ticket:** none
- **PR:** none yet · Stack: 3 of 49 on docs/remote-spec, base feat/ui-prepare-one-click
- **Feature flag:** none

## Context
The interface was a command left running in a terminal. It becomes a user service, `nbs-ui.service`, installed by a last step `ui-service` of `nbs factory init` and `nbs factory update`, with `nbs-ui.socket` holding its port while the service is down (RMT-R1, RMT-Q15). `nbs ui` prints the link of the running service, or says in one line why there is none (RMT-Q9). The server in a terminal is now `nbs ui --foreground [--port <n>]`, and `nbs ui --port` alone is refused.

The service runs the checkout the step was run from, only while its HEAD is in `origin/main` and no tracked file is changed outside `config/hosts/` (RMT-Q8). Otherwise it answers 503 to everything and checks again every minute. Its launch secret is new at each start, in a file only its owner reads; the journal gets the address only. A stop or a restart lets the command running end (RMT-D13).

A command started from the page now also outlives a crash of the server, in both forms of the interface: it used to end at its next printed line (RMT-D17).

## Decisions made during the work
- To confirm: a command of the page runs through a relay, `ops/lib/ui-relay.ts`, which reads its output and passes it on. Without it, RMT-D13 held only for a command that prints nothing. Alternatives: the command writes straight into its run file, which a full disk would then end, `prune` included; or the limit is accepted. Recorded as RMT-D17 and in the agent-log.
- To confirm: `<state>/ui/service.json` holds the launch secret with the service's process, or why it refuses, and what it loaded (the id of the committed `ops/` folder, a digest of the configuration). `nbs ui` prints the secret only when the process is the running one; the step compares the rest to know when to restart. Alternative: separate files. Logged in the agent-log.
- To confirm: when a restart is due while a command runs, the step changes nothing, unit files included, ends with 0 and says to run it again. Units written then would hide the difference from the next run. Alternative: write the units and put off the restart only. Logged in the agent-log.
- To confirm: a command refused because the checkout changed gets a 409 page with the reason, like a missing state folder. Logged in the agent-log.
- The commits planned were the tests, the step and the link. Three more: the relay, its conversion to TypeScript, and the corrections of the review.
- Size: about 620 lines outside tests and documents, for an aim of 320. The spec's corrections added the socket unit, the check of the checkout before loading it, the 503 while it refuses, and the relay.

## What was tried
- The test host's stub command prints a line each second. With the command's output piped straight to the server, killing the service ended it, and the next service accepted a second command. A stub that prints nothing had hidden it.

## Findings
- After the first `nbs factory update` with this change, an `nbs ui` still open in a terminal holds the port: the step stops and says so. Stop it, then run again.
- The service has the user manager's environment: no `ssh-agent`. `start` and `stop` from the page need a key usable without one (`docs/runbooks/install-factory.md`).
- systemd 255 keeps the socket across a killed service, a refused checkout and seven crashes in a row under constant connections, with every limit at 0.

## Open points
- RMT-F8: the record doesn't name the checkout. A step run from another clone at the same commit, cut between the reload and the restart, leaves the old clone served, and the next run sees nothing to do. `systemctl --user restart nbs-ui.service` clears it.
- RMT-F10: the private write of `service.json` repeats that of prune's report. RMT-S5, which writes `devices.json`, is the place for one helper.
- RMT-F12: `code` and `config` in the record hold an id and a digest: clearer names would do.
- What a command prints after a crash of the server is lost, and its run file stays incomplete, as UI-D8 says.
- The migration of the layout doesn't check that the interface is stopped; its runbook now says to stop it.
- `docs/todo.md` and the glossary are unchanged.

## How to check
- `node --test ops/lib/ui-service-plan.test.ts ops/lib/ui.test.mjs ops/lib/nbs-usage.test.mjs`
- `node --test ops/lib/ui-service.integration.ts ops/lib/ui-relay.integration.mjs` (about a minute; needs `systemd-socket-activate`)
- On a test host: `node --test ops/lib/ui-service.testhost.ts` (about 3 minutes). It installs the two units for real and removes them.
- On a host, once merged: `node ops/nbs.mjs factory update --dry-run`, then for real, then `node ops/nbs.mjs ui` and open the link. `journalctl --user -u nbs-ui` shows the address and no key.

## Verification
While working, after the review's corrections: typecheck clean; unit tests 1948 passed, 1 skipped; the interface's, the commands' and the state folders' integration tests, 61 passed. Test-host tests: `ops/lib/ui-service.testhost.ts`, 7 passed, with this checkout as the installed engine; no other test-host test was run. Not tried on a real host, nor from a browser. The full check, integration suites included, runs on the branch's last commit.
Arbiter, on the red tests: six blocking gaps and seven minor ones, all added before the code, and approved on that condition. One change since, accepted by the arbiter: the test host's requests no longer reuse a connection to a server just restarted.
Review: `reviewer-correctness`, `reviewer-design` and `reviewer-risk` gave 13 findings. The arbiter accepted all; the one blocking (the relay was not TypeScript) and nine minor ones are fixed, three are under Open points. The reviewers did not read the fixes.
