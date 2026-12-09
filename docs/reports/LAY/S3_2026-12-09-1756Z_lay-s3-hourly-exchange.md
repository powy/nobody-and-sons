# feat(layout): the hourly unit binds exchange/ alone; root's writes below it never follow a link

- **Task ID:** 2026-12-09-1756Z_lay-s3-hourly-exchange
- **Spec / slice:** docs/specs/LAY-layout.md (on `docs/layout-spec`), LAY-S3 (LAY-R5), with the open should-fix of LAY-S2's risk re-review (LAY-R3)
- **Ticket:** none
- **PR:** to open · base: feat/layout-install (LAY-S2)
- **Feature flag:** the host-file key `layout: "split"` (LAY-Q1)

## Context
Under the split layout, the hourly unit still named the state folder and each project's logs and mailbox, one line per project, so a project added after install-host needed the unit rewritten. Root's few writes below factory's `exchange/<project>/` (`to-vm/`, the hooks folder, the hook) followed every folder above the last one, which factory could swap for a link between the plan and the action.

## Decisions made during the work
- **The unit binds `exchange/` alone** (`ReadWritePaths=` and `BindPaths=`), under an empty read-only root and `ProtectHome=tmpfs`. The unit is the same whatever the projects. The bind is required, not `-`: install-host makes `exchange/` before it installs the unit (LAY-S2), and a missing one means a broken install. The two approved WS-R5 tests of the per-project lines are replaced by three LAY-R5 tests (arbiter approved).
- **The pass checks `exchange/<project>/` first**, then the logs and mailbox as before (WS-R5). It refuses a link, a non-folder, a folder not the pass's account's, or one of the protected folders. A missing one is not a refusal; the pass's own messages say what is missing. It is checked against the protected folders only, since other projects' logs and mailboxes are already checked by inode.
- **`walkFrom`:** an optional field on root's `createDir`, `createFile`, `replaceFile` and `fixOwnerMode`. The host opens the folder named there with no-follow, then each folder down to the path's parent through `/proc/self/fd/<fd>/<name>` with `O_DIRECTORY|O_NOFOLLOW`, and acts on the last name through that descriptor. add-project sets it to the factory root on every root action below `exchange/<project>/`. The walk starts at the root because the root's own chain is checked (WS-R6, LAY-S2), and starting there also covers a swap of `exchange/` or `exchange/<project>`. The user's own folders (`projects/…`) get no walk: no folder above them is factory's.

## Open points
- **LAY-S4:** the user's run logs in `nbs-instance/state/`; nothing from this slice.
- **LAY-S5:** move-workspace and the migration pieces still stop under split; their writes below `exchange/` will need `walkFrom` too.
- **LAY-S6:** the test-host run under split: a project added after install-host is copied with no unit rewrite, and the walk on a real host (as root, chown to factory).
- **install-host:** under split it already installs the hourly units (LAY-S2); with this slice they name `exchange/` only.
- **Old layout:** unchanged; `walkFrom` is never set there.

## Verification
- Typecheck clean; unit 1293, integration 556 (1 skipped), test host 51 passed, 22 skipped by design (run without sudo; output in the task's reports folder).
- Arbiter: 2 rounds (CHANGES on `walkFrom`: `createFile` refused after a swap, every root action below `exchange/<project>/` walked, also for an existing project; then APPROVED).
- Reviews: to come.
