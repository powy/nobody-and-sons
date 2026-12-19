# fix(provision-vm): restart agent's user manager after adding it to group libvirt

- **Task ID:** 2026-12-19-0708Z_none_service-groups
- **Spec / slice:** docs/specs/DEV-test-host-profile.md, DEV-R4 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 9 of 9 on fix/director-survives-failed-commit, base build/base-image-size-limits
- **Feature flag:** none

## Context
provision-vm adds agent to group libvirt in a test-host VM, but agent lingers, so its systemd user manager keeps the groups it started with and the director's services cannot reach libvirt. A new step, testHostManager, now restarts user@<uid>.service after the group is added, or whenever the probe finds the manager without the group. It refuses with exit 3 and changes nothing while the director runs (its service or its tmux session). The probe's new th-manager line, and the step's final check, read the groups from a transient service (systemd-run --user id -nG) and not from the login shell, whose groups are its own. DEV-R4 in the spec says so.

## Decisions made during the work
- To confirm: the new step comes with the other test-host steps, so a running director stops the run at that step (as the agent kit and director files steps do), instead of the step being deferred to the end of the plan.
  Alternative: place it last so other steps finish first. The spec says the step stops, and a later rerun finishes the rest.
- To confirm: the step's own timeout is 3 minutes (the restart waits for the user units to stop, then up to 20 s for the manager and 30 s for the check).
- To confirm: the probe counts a VM with no running user manager as "nothing stale" (th-manager=yes), but the check after the restart requires a running manager and fails otherwise.

## Open points
- A VM without dbus-user-session cannot run systemd-run --user: the step then fails with "services still lack group libvirt" even though the cause is the missing session bus. The base image has it; not handled separately.
- The restart does not change SSH or tmux sessions opened before; the plan keeps the note saying so.
- Not applied to a real VM: the applied side is unit-tested as a plan and script only.

## How to check
`node --test ops/lib/provision-vm-plan.test.mjs`, then `node ops/provision-vm.mjs <project> --dry-run` on a testHost project whose agent lacks the group: the plan lists the restart step after the group step. In the nbs dev VM, the next provision-vm run with a stopped director leaves `systemd-run --user --pipe --wait id -nG` listing libvirt.

## Verification
Full checks (npm ci --ignore-scripts, typecheck, node --test, commit titles, integration suites, hourly-copy integration) passed. The provision-vm-plan unit tests: 89 pass. Test-host tests did not run: this change adds none, and the step's applied side needs a real systemd.
Arbiter on the tests: first verdict rejected them (no test that a failed or absent manager fails the step; the refusal test checked only the tmux half; the no-manager case and the notes were unpinned). I fixed the code (the post-restart check was passing when no manager came back) and added those tests; the arbiter was not run again on the revised tests.
Review (reviewer-correctness, one round): one blocking finding (the same check passing without a manager) fixed; the 3-minute timeout, the dropped SSH-login note and the stale type comment fixed; a running director stopping most of the run was kept as the spec says; no reviewer for design or risk was run.
