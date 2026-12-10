# fix(logs): append a grown archive file in place and check the appended bytes (LOGS-D5)

- **Task ID:** 2026-12-10-0638Z_LOGS-S2_logs-append-in-place
- **Spec / slice:** [docs/specs/LOGS-log-retrieval.md](../../specs/LOGS-log-retrieval.md), a fix of slice LOGS-S2
- **Ticket:** none
- **PR:** · base: main
- **Feature flag:** none (nothing calls the promotion until LOGS-S3)

## Context
LOGS-S2 (#199) built LOGS-D5 from a summary that had it backwards. It renamed the archive copy aside into `incoming/.replaced/`, moved the staged copy in, checked it, then deleted the set-aside copy. LOGS-D5 rejects exactly that scheme and asks for an append in place with a read-back check. Nothing called the code, so no archive was ever written that way, and no `.replaced/` exists to recover. The [S2 report](S2_2026-12-09-1333Z_LOGS-S2_logs-s2-staging-and-promotion.md)'s "How LOGS-D5 is built" and its `.replaced/` open point no longer hold.

## Decisions made during the work
- **The check reads the archive file back through a new descriptor,** opened read-only and unfollowed after the append's descriptor is flushed and closed. It compares the archive's bytes with the staged copy's from the old size to the new one. On Linux the read comes from the page cache, so the check proves what the kernel holds after `fsync`, not what the disk platter holds: that is what LOGS-D5 asks ("a silent write error").
- **The archive file's size is checked again on the append's own descriptor** before anything is written. The prefix comparison happened just before, under the destination's lock. A size that moved in between means another writer, and nothing is appended.
- **A test seam:** `promoteAll`'s fourth parameter is the write used for appends (`writeSync` by default). It is the only way to make the read-back check, or a write, fail in a scratch folder. Alternatives: leave the failure branch untested (the S2 report listed it as untested), or a fault-injection environment variable, which production could reach.
- **Kept from S2:** moves by hard link then unlink (new files, rewrites to history), flushes before a file enters the archive, and the destination's lock. They still serve the cases other than a grown file.

## Verification
Arbiter approved the red tests (three minor items applied: short writes, `O_APPEND` for a positioned write, the reason named).
