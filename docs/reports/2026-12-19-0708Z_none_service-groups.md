# fix(provision-vm): restart agent's user manager after adding it to group libvirt

- **Task ID:** 2026-12-19-0708Z_none_service-groups
- **Spec / slice:** docs/specs/DEV-test-host-profile.md, DEV-R4 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 9 of 9 on fix/director-survives-failed-commit, base build/base-image-size-limits
- **Feature flag:** none

## Context
provision-vm adds agent to group libvirt in a test-host VM, but agent lingers, so its systemd user manager keeps the groups it started with and the director's services cannot reach libvirt. A new step, testHostManager, now restarts user@<uid>.service after the group is added, or whenever the probe finds the manager without the group. It refuses with exit 3, before restarting, while the director runs (its service or its tmux session) or its unit is enabled (the restart starts every enabled user unit again). The probe's new th-manager line (a failed manager counts as stale; its service has a 10-second limit), and the step's final check, read the groups from a transient service (systemd-run --user id -nG) and not from the login shell, whose groups are its own. DEV-R4 in the spec says so.

## Decisions made during the work
- To confirm: the new step comes with the other test-host steps, so a running director stops the run at that step (as the agent kit and director files steps do), instead of the step being deferred to the end of the plan.
  Alternative: place it last so other steps finish first. The spec says the step stops, and a later rerun finishes the rest.
- To confirm: the step's own timeout is 5 minutes (the restart waits for the user units to stop, up to 120 s, then up to 20 s for the manager and 30 s for the check).
- To confirm: the probe counts a VM with no running user manager as "nothing stale" (th-manager=yes), but the check after the restart requires a running manager and fails otherwise.
- Correction (2026-12-19): the review was incomplete (the arbiter not run again on the revised tests; no design or risk reviewer) → the four agents were run, the findings below handled. The restart also refuses when the director's unit is enabled (a stopped or failed-but-enabled director would be started again); the probe counts a failed manager as stale, limits its transient service to 10 s, and the step gets 5 minutes; the manager-stale condition is named once in the plan.
- To confirm: findings left as they are, listed under Open points.

## Open points
- What runs under agent's user manager and ends at the restart: the director's unit (guarded), but also any other user unit or scope: in the nbs dev VM the test-host tests' own units (a director test unit, prune service and timers), transient systemd-run units, and, if tmux is built with systemd scopes, the processes of tmux panes. SSH sessions, Docker and the host's log pull over SSH survive (the pull may wait while the manager restarts). Not guarded, not verified on a real VM; run the step with nothing of that kind going.
- If the restart fails halfway: the group is added and the manager may be down or old; a rerun probes again (a failed manager counts as stale, an old one lacks the group) and plans the step again, so it is safe to rerun. The restart refused for a director leaves everything as it was; the later steps of the run are skipped until it is stopped (the plan notes it).
- The guard reads the unit through the user bus: if the bus doesn't answer, a running director is not seen. A director started between the check and the restart is not guarded either.
- The probe starts a short transient service in agent's manager on every run, dry runs included.
- A VM without dbus-user-session cannot run systemd-run --user: the step then fails with "services still lack group libvirt" even though the cause is the missing session bus. The base image has it; not handled separately.
- The restart does not change the groups of SSH sessions opened before; the plan keeps the note saying so (tmux panes: see the first point).
- Not applied to a real VM: the applied side is unit-tested as a plan and script only.

## How to check
`node --test ops/lib/provision-vm-plan.test.mjs`, then `node ops/provision-vm.mjs <project> --dry-run` on a testHost project whose agent lacks the group: the plan lists the restart step after the group step. In the nbs dev VM, the next provision-vm run with a stopped director leaves `systemd-run --user --pipe --wait id -nG` listing libvirt.

## Verification
Full checks (npm ci --ignore-scripts, typecheck, node --test, commit titles, integration suites, hourly-copy integration) passed. The provision-vm-plan unit tests: 89 pass. Test-host tests did not run: this change adds none, and the step's applied side needs a real systemd.
Arbiter on the tests: first verdict rejected them (no test that a failed or absent manager fails the step; the refusal test checked only the tmux half; the no-manager case and the notes were unpinned). I fixed the code (the post-restart check was passing when no manager came back) and added those tests; the arbiter was not run again on the revised tests.
Review, first round (reviewer-correctness): one blocking finding (the same check passing without a manager) fixed; the dropped SSH-login note and the stale type comment fixed.
Arbiter, second run: rejected the revised tests once more (the probe's th-manager decision and the SSH note unpinned); both pinned; third run: sufficient, nothing blocking (minor gaps left: the exit-3 branch of provision-vm.mjs untested, as for its siblings).
Review, second round, on this branch's own changes: reviewer-correctness and reviewer-risk each found the same blocking problem (an enabled but stopped or failed director would be started by the restart): the step now refuses when the unit is enabled, with a test. Minor findings fixed: the probe's service limit (10 s), the step's timeout (5 min), a failed manager counted as stale, the duplicated stale condition. reviewer-design: no blocking finding; its minor findings (the duplicated exit-3 handling in provision-vm.mjs, long regex tests, the yes/no helper) were left. Left as open points: the other units under the manager, the bus-less guard, the race with a concurrent start, and the run stopping at this step while a director runs (kept as the spec says).
