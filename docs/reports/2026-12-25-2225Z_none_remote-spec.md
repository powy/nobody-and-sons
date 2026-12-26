# docs(remote): spec of the interface from the phone

- **Task ID:** 2026-12-25-2225Z_none_remote-spec
- **Spec / slice:** docs/specs/RMT-remote-interface.md, the spec itself (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 45 on docs/remote-spec, base main
- **Feature flag:** none

## Context
The interface is reached only from a browser on the host. The RMT spec (draft) says how a paired phone reaches it through the tailnet, how it becomes a user service, and how its pages fit a small screen: requirements RMT-R1 to R13, decisions RMT-D1 to D13, twelve slices RMT-S1 to S12. ADR-0027 (proposed) settles what ADR-0011 left for later on remote access: Tailscale Serve to the loopback address, and a device paired with a one-time code printed on the host. `docs/design.md` and the UI spec's non-goal point to them.

The first draft was checked against the interface's code at `main` 611ded8. A requirement that the code contradicts stays as drafted, with its correction beside it. There is no code in this change; merging the spec approves it, with the default of each open question.

## Decisions made during the work
The defaults of RMT-Q1 to Q7 and the decisions RMT-D1 to D12 come from the first draft. The rest was decided during the work.

- To confirm: RMT-Q1 to Q7, each with the draft's default.
- To confirm: RMT-Q8, the service runs the checkout, and refuses unless its `HEAD` is in `origin/main` with no tracked file changed outside `config/hosts/`. The timers' rule (the installed engine, PRN-D16) can't apply: the engine copy lacks what `project update` and `factory update` need. Alternative: a fuller engine copy.
- To confirm: RMT-Q9, `nbs ui` without a running service says why and what to run, exit 1. Alternative: start it.
- To confirm: RMT-Q10, one pairing code waiting at a time, and unique device names.
- To confirm: RMT-Q11, run files and review reports stay plain text, so they show small on a phone until the reports are rendered (PRV-D7, ADR-0024).
- To confirm: RMT-Q12, the static files need an allowed login but no paired device, or the pair page has no style.
- To confirm: RMT-Q13, `nbs ui serve` stops when port 443 already serves something else, and `--off` removes only the interface's entry.
- To confirm: RMT-Q14, the installed app starts on `/pair`, which sends a paired device to `/`, in case it doesn't share the browser's cookies.
- To confirm: RMT-Q15, a socket unit holds the port while the service is down, so no other local account can take it and receive a phone's cookie. Alternative: accept the risk.
- To confirm: RMT-D13, `KillMode=process`, so that stopping the service doesn't kill the command running.
- To confirm: the corrections beside the requirements, listed under Findings.
- To confirm: one line in `docs/design.md`, which `CONTRIBUTING.md` asks for with every design decision.

## Findings
Where the code differs from the draft:
- Steps: `init` and `update` share one list (`factorySteps`, `ops/lib/nbs-plan.mjs`), and `runUserTimerStep` (`ops/lib/user-timer-io.mjs`) with `planUserTimer` (`ops/lib/prune-timer-plan.mjs`) only handles a timer and its service (RMT-R1).
- The installed engine holds `ops/`, `config/` and `package.json` (`isEngineFile`, `ops/lib/engine.mjs`), and the director's files are read through Git (`readDirectorFiles`, `ops/lib/director-files-tree.mjs`): the service can't run it (RMT-R1).
- The host's file is read once at the start, and the link with its secret is printed on the output (`serveUi`, `ops/lib/ui-server.mjs`): a service needs a restart on a change, and an output without the secret (RMT-R1).
- `running.json` is looked at only when an action is asked (`currentRun` in `runRequest`, `claimMarker`, same file), and systemd's default stop would kill the command it names (RMT-R1, RMT-D13).
- `nbs stop` and `nbs review prepare` use `sudo -n`, and ssh gets the terminal's `SSH_AUTH_SOCK` (`toolEnvironment`, `ops/lib/libvirt.mjs`): the unit must allow the first and lacks the second (RMT-R1).
- `<state>/ui/` is not in the list of folders the layout's move takes (`WHAT`, `ops/lib/user-state-move.ts`) (RMT-R1).
- The launch secret is taken from `?key=` on any path, not only `/` (`authorizeRequest`, `ops/lib/ui.mjs`): the remote name must not read it (RMT-R11).
- One form token serves every form (`serveUi`), and the real run's token isn't tied to a browser (`issueRealToken`, `redeemRealToken`, `ops/lib/ui-actions.mjs`) (RMT-R7).
- A refused `Host` is not logged (`route`, `ops/lib/ui-server.mjs`), though the draft's first check read it from the log (RMT-R4, R13).
- Runs and reports are plain text (`showRun`, `showReport`, same file) (RMT-R9).
- The user timers' `writeWhole` makes files of mode 644 (`ops/lib/user-timer-io.mjs`): not usable for the store.
- The local rules do change in part: UI-R12's policy text and `no-store`, UI-R11's place for the secret (`SECURITY_HEADERS`, `ops/lib/ui.mjs`) (non-goals).

What was wrong in the draft itself:
- One log line can't be completed later in a log never rewritten; refusals logged without a limit could fill it (RMT-R8).
- A whole-file write without a lock can bring back a device just unpaired (RMT-R5).
- A 40-bit code can be found from a fast hash within its ten minutes: `scrypt` (RMT-D7).
- A device wasn't tied to the login that paired it (RMT-R4).
- A browser asks for a manifest without cookies, so it would have been refused; now linked on the remote name only (RMT-R4, R10).
- Machines of one tailnet are one site for a browser: the reason given in RMT-D5, and the threat of a forged request, now say so.
- The table counted requests without any device cookie towards the lock, against RMT-R12, and had no row for an outdated launch cookie.
- The lost phone's steps began with the one that needs a shell on the host (RMT-R13).
- "No package" rested on ADR-0002 alone, which ADR-0024 (proposed) amends: the choice is now the feature's own.

On RMT-Q1, Tailscale's source as read on 2026-12-25 accepts the target `127.8.7.38` and passes the browser's `Host` on, while its Serve page says only `http://127.0.0.1` is supported (https://tailscale.com/kb/1242/tailscale-serve). Only a real host settles it.

## Open points
- RMT-S1 has grown well past the draft's: the service, the socket unit, the check of the checkout and the restart rule. It may be worth two slices.
- RMT-Q1 is checked with RMT-S10, almost last. A hand check on the host before RMT-S5 would tell earlier whether RMT-S6 and S10 change.
- The ten-minute lock of RMT-R12 protects little: a device's secret can't be guessed, and the code has its own five tries. It is kept as drafted; dropping it would be simpler.
- `nbs ui serve` replaces one command typed once per host; the runbook alone could do (RMT-Q4). Fixed addresses for the static files would be simpler than digests (RMT-D8).
- The systemd behaviour behind RMT-Q15 and RMT-D13 was not tried: RMT-S1 proves it on the test host.
- The glossary has no entry yet for a device, a pairing code or the launch secret.
- ADR-0011's text still calls remote access "not settled"; ADR-0027 points to it, not the reverse.

## How to check
Read `docs/specs/RMT-remote-interface.md`, the open questions first (Q1, Q2, Q6, Q8 and Q15 weigh most), then the corrections of RMT-R1 and RMT-R8, then ADR-0027. `git diff origin/main --stat` lists documents only.

## Verification
- Full checks passed: the clean install, the typecheck, the unit tests, the commit titles, the integration suites and the hourly-copy suite. No test-host test ran: there is no code.
- No red tests: the arbiter judged the spec's test plan instead. Not sufficient at first; approved once the missing cases were added.
- Review, three rounds. The first (correctness, design, risk) gave six blocking findings: the arbiter accepted five and downgraded one, and all six were fixed. The second (correctness, risk) gave one more, caused by a fix: the check of the checkout could make systemd free the port. The arbiter accepted it, and the third round (risk) found it closed. No blocking finding is open; the minor ones not taken are under Open points.
