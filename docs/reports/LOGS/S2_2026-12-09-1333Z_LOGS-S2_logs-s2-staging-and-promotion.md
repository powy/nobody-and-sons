# feat(logs): add the staging and promotion code of the log archive, not yet called

> **Corrected (2026-12-10):** this slice built LOGS-D5 backwards (the set-aside scheme the decision rejects). [The fix](S2-fix_2026-12-10-0638Z_LOGS-S2_logs-append-in-place.md) appends in place with a read-back check; the sections below on `.replaced/` no longer hold.

- **Task ID:** 2026-12-09-1333Z_LOGS-S2_logs-s2-staging-and-promotion
- **Spec / slice:** [docs/specs/LOGS-log-retrieval.md](../../specs/LOGS-log-retrieval.md), slice LOGS-S2
- **Ticket:** none
- **PR:** · base: main
- **Feature flag:** none (LOGS-D4: nothing calls this code until LOGS-S3)

## Context
The user answered LOGS-Q1 on 2026-12-09: "staged copy promoted by backup-rename then replace, with a check" (LOGS-D5, recorded in the spec by the user's own PR). It replaces the in-place append that the spec's LOGS-R1 and R3 describe for a grown file. This branch builds that answer and leaves the spec's text to that PR, so until both are merged, R1 and R3 describe the earlier proposal.

## Decisions made during the work
- **How LOGS-D5 is built.** The archive copy is checked to be a byte prefix of the staged copy and set aside to `<dest>/incoming/.replaced/<to>/<path>`. The staged copy takes its place, and the new file is checked to start with the set-aside bytes. Only then is the set-aside copy removed. A failed check puts both back and leaves the entry staged. On the next run, a leftover set-aside copy is put back if its place is empty, removed if the archive file there starts with its bytes, and otherwise kept and named.
  - Alternative: keep the set-aside copy in `history/`. That is today's cost, the one the feature removes.
  - A consequence: a grown file's inode changes and, between two moves, its name is briefly absent. A reader at that instant sees no file; a stop there is recovered at the next run.
- **Moves are a hard link, then an unlink, never a rename over a name** (red-test gate, B1). A link fails on an existing name, so a kept set-aside copy can never be overwritten by a later one, and nothing in the archive is ever replaced. It needs a filesystem with hard links. The only destination is the archive on the host (`pull-vm-logs` is retired, LOGS-D6), so this is a limit, not a fallback to build.
- **Durability order** (red-test gate, B2). rsync doesn't flush what it writes. Each file is flushed before it is linked into the archive, and each folder after a link or a folder creation. Nothing staged or set aside is removed before that.
- **New modules in TypeScript** (`log-promote.ts`, `log-promote-io.ts` and their tests), where the spec's test plan names `.mjs` files: `ops/lib` is converting (ADR-0018).
- **The pool lock's scheme made generic** (`takeLock`, `releaseLock` in `pool-lock.mjs`; `takePoolLock` delegates, unchanged). The destination's `incoming.lock` reuses it rather than repeating it.
- **Reasons through a `say` callback**, not in the counts (review). The red tests fix the shape of the counts. S3 passes the journal's writer.

## Findings
- `printable` (VM-D16) keeps newlines and tabs, which suits multi-line VM output but not one journal line: a VM's file name could forge a line. `printableLine`, which LOGS-S1 had defined for the same reason, moved to `vm-content.mjs` for both uses.
- A staged file with other names would let the archive be written through them. rsync can't create one here (no `-H`), but an interrupted move leaves the staged and archive names on one inode. So only that state (two names, the archive's) is accepted (review M3).

## Open points
- For LOGS-S3: a set-aside copy that can't be resolved stays under `incoming/.replaced/`, so `incoming/` doesn't empty. S3's revert note ("wait for a pass that leaves `incoming/` empty") has to name this case.
- Each new file costs two flushes (file, folder) under the lock. If a VM sends very many small files, a per-folder batch (link all, flush once, unlink) would cut that (review M4). The counts' list of leftovers is copied at each step; the journal should cap what it prints, as REV-R8 does.
- Not covered by a test: the check after a grow failing and both copies put back (no way to make the check fail without changing a file between two system calls).

## Verification
Unit 1269, integration 541 (1 skipped by design), typecheck clean. Red tests approved by the arbiter after 2 rounds. Correctness and risk reviews found no blocker; their should-fixes are fixed in the branch.
