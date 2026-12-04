# test(devvm): run the host install, add-project and the VM firewall in the host copy

- **Task ID:** 2026-12-03-2151Z_test-host-copy-guard-and-first-tests
- **Spec / slice:** [docs/specs/DEV-test-host-profile.md](../../specs/DEV-test-host-profile.md), slice DEV-S3
- **Ticket:** none
- **PR:** (to open) · base: feat/provision-vm-test-host-steps (stacked on DEV-S2, #24)
- **Feature flag:** none (tests outside every default pattern, guarded by the marker)

## Context
The copy's tests can't run anywhere but the dev VM after DEV-S2's real `provision-vm` run, which waits for #24's merge and the user. This slice was written and checked on the host, where the guard refuses them.

## Decisions made during the work
- `main` of the copy's bare repo comes from a fetch as `factory` out of a `git bundle`, not from a push: the gate refuses every push to `main`. Checked on the host: bundle of `HEAD`, then `fetch <bundle> HEAD:refs/heads/main` into a fresh bare repo gives `main` = `HEAD`. Promoted: DEV-D6.
- One file for the chain, a marker that must be a root-owned regular file. Promoted: DEV-D7.
- `agent`'s SSH counts as working when its own address answers with an SSH banner and `sshd -T -C user=agent,…` lists `allowusers agent`: a real login would need a key for `agent` to itself, written into its `authorized_keys` by the test.
- The scripts run under `sudo` with the test's own Node (`process.execPath`), as the user runs `install-host` before `/opt/nbs` exists.
- The marker's path moved to `layout.mjs`, read by both `provision-vm` and the guard.

## Findings
- `install-host` in the copy writes its own `10-nbs.conf` (`ListenAddress 192.168.123.1`, `AllowUsers factory`) next to DEV-S2's `05-nbs-dev.conf`: sshd adds up both `ListenAddress` and `AllowUsers`, so `agent` stays allowed on `0.0.0.0` and `factory` gets the bridge. Checked with the dev VM's own OpenSSH (`sudo sshd -T -f /dev/stdin -C user=agent,…` on the two files' lines, nothing written): `listenaddress 0.0.0.0:22`, `listenaddress 192.168.123.1:22`, `allowusers agent`, `allowusers factory`, one per line as the test reads them.

## Review

## Open points
- First real run of `host-copy.testhost.mjs`: after #24's merge and the user's real `provision-vm nobody-and-sons` run, in the dev VM. Until then the copy's tests are unrun.
- `install-host` in the copy downloads the factory's Node from nodejs.org: the dev VM needs Internet access during the run.

## Verification
