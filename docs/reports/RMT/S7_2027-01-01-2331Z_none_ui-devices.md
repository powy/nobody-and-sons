# feat(remote): list and remove the paired devices from the terminal

- **Task ID:** 2027-01-01-2331Z_none_ui-devices
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S7
- **Ticket:** none
- **PR:** none yet · Stack: 9 of 49 on docs/remote-spec, base feat/ui-remote-read
- **Feature flag:** none

## Context
The paired devices can now be managed from a terminal on the host (RMT-R6). `nbs ui devices` prints each one with its name, login, rights, pairing time and last-seen time. `nbs ui unpair <name>` removes one, and the running service refuses its cookie at the next request, without a restart. An unknown name is refused with the list of the names there are.

A device not seen for 90 days is no longer a device: its cookie is refused on every path, it is left out of the list, and its name is free. The service removes it from the store at the next request of the tailnet name; `nbs ui pair`, `nbs ui unpair` and every other write of the store remove it too.

Both commands also work when `ui.remote` is absent, so a device can be removed after remote access is turned off.

A removal is flushed to disk, rename included, so that a power loss doesn't bring the device back.

## Decisions made during the work
- To confirm: `nbs ui devices` and `nbs ui unpair` work without `ui.remote`. Why: a device left in the store would be accepted again when the key comes back. Alternative: refuse both, as `nbs ui pair` is. Recorded in RMT-D23 and in the agent-log.
- To confirm: a device last seen exactly 90 days ago is out, and its cookie then counts as an unknown one towards the lock of RMT-R12. Alternative: refuse it without counting. Recorded in RMT-D23.
- To confirm: the service removes such a device at the first request of the tailnet name that finds it, whoever asks, without waiting for the store's lock, and logs its name. Why: a lost phone never comes back to cause its own removal. Alternative: a timer. Recorded in RMT-D23 and in the agent-log.
- To confirm: `nbs ui devices` leaves these devices out and writes nothing; its times are in UTC. Alternative: show them as expired. Recorded in RMT-D23 and in the agent-log.
- To confirm: `nbs ui unpair` leaves a waiting pairing code as it is, even one made for the same name. Alternative: end the code too. Recorded in RMT-D23.
- To confirm: the folder is flushed after the rename for every file of the shared private-file writer: the store, the service's record and prune's report. Alternative: for the store only, with an option. Recorded in the agent-log.
- `targetAction` is a new field of a command's declaration: the one action that takes the target. It follows `branchAction` and `folderAction`, and `nbs-plan.mjs` reads it.
- Four commits more than the two planned: the flush, the decision in the spec, and two for the review's corrections.
- Size: about 590 changed lines, above the aim of 200. About 360 are tests.

## Findings
- Removing a device inside a request put a wait between the check of a login's lock and the count of its unknown cookie. With twelve requests sent together on one connection, a late count took the lock away. A locked login is no longer counted.

## Open points
- `nbs ui unpair` makes the store's folder when it isn't there, even when it then refuses the name. `docs/layout.md` says so.
- The format of a UTC time to the minute now exists in `ui-devices.ts`, `report-times.ts` and `to-review.mjs`, and the flush of a folder in `private-file.ts`, `log-promote-io.ts` and `vm-firewall.mjs`. Each could become one shared function. The flushes don't open the folder with the same flags, so sharing that one needs a choice about links.
- The flush after the rename has no test: it would take a power loss.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-devices.test.ts ops/lib/nbs-usage.test.mjs ops/lib/ui-pairing.integration.ts`
- `node ops/nbs.mjs ui devices`, then `node ops/nbs.mjs ui unpair nobody`: on a host without a paired device, both say that there is none, and the second exits with 1.

## Verification
On the final code: typecheck clean, and the integration tests of pairing, 34 passed. Just before the corrections were split into two commits, with the same behavior: all unit tests, 2154 passed and 1 skipped, and the other integration tests of the interface, prune's state and the commands' runs, 53 passed. Both commands were run for real on an empty state folder. No test-host test was run: nothing here changes a system. The full check, integration suites included, runs on the branch's last commit.

Arbiter, on the red tests: approved on one blocking condition, a device unseen for 90 days asking for `/pair`, applied before the code with its minor test cases. That case and the check of the state folder were seen to fail with the code broken on purpose, as was the removal by the service.

Review, one round: `reviewer-correctness` two findings, `reviewer-design` four, `reviewer-risk` one, all minor. The arbiter accepted them all, one in part, and found the spec and the diff covered. Five are fixed; the lost lock has a test that failed before its fix. The two about shared functions are under Open points, since they change modules outside this slice. No reviewer read the corrections.
