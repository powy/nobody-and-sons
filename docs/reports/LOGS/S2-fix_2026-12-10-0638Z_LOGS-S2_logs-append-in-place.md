# fix(logs): append a grown archive file in place and check the appended bytes (LOGS-D5)

- **Task ID:** 2026-12-10-0638Z_LOGS-S2_logs-append-in-place
- **Spec / slice:** [docs/specs/LOGS-log-retrieval.md](../../specs/LOGS-log-retrieval.md), a fix of slice LOGS-S2
- **Ticket:** none
- **PR:** · base: main
- **Feature flag:** none (nothing calls the promotion until LOGS-S3)

## Context
LOGS-S2 (#199) built LOGS-D5 from a summary that had it backwards. It renamed the archive copy aside into `incoming/.replaced/`, moved the staged copy in, checked it, then deleted the set-aside copy. LOGS-D5 rejects exactly that scheme and asks for an append in place with a read-back check. Nothing called the code, so no archive was ever written that way, and no `.replaced/` exists to recover. The [S2 report](S2_2026-12-09-1333Z_LOGS-S2_logs-s2-staging-and-promotion.md)'s "How LOGS-D5 is built" and its `.replaced/` open point no longer hold.

## Decisions made during the work
- **The check reads back through the descriptor that wrote** (opened once, `O_RDWR | O_APPEND`, unfollowed), so the bytes checked are those of the very file appended to. It compares the file's length and its bytes from the old size to the new one with the staged copy's. The file's time is set only after the check, so a file that failed it is never marked current. On Linux the read comes from the page cache: the check proves what the kernel holds after `fsync`, not what the disk holds. That is what LOGS-D5 asks ("a silent write error").
- **An archive file with other names is never appended to** (risk review, test approved by the arbiter). An append changes every name of a file, and a rewrite cut between its link and its unlink leaves the archive file also named under `history/` (LOGS-R9: never rewritten). The entry is left staged and named, a new case under LOGS-R5. A retried rewrite clears it by itself; a file that only keeps growing in the VM is refused at every pass (exit 1 each hour) until the user removes the extra name. The `identical` case still sets the time of such a file: metadata only, no byte changes.
- **An identical file is flushed before its staged copy goes.** A run killed between an append's writes and its flush leaves an archive file that the next run finds identical, its new bytes possibly only in the page cache.
- **The archive file's size is checked again on the append's own descriptor** before anything is written. The prefix comparison happened just before, under the destination's lock. A size that moved in between means another writer, and nothing is appended.
- **A test seam:** `promoteAll`'s fourth parameter is the write used for appends (`writeSync` by default). It is the only way to make the read-back check, or a write, fail in a scratch folder. Alternatives: leave the failure branch untested (the S2 report listed it as untested), or a fault-injection environment variable, which production could reach.
- **Kept from S2:** moves by hard link then unlink (new files, rewrites to history), flushes before a file enters the archive, and the destination's lock. They still serve the cases other than a grown file.

## Verification
Arbiter approved the red tests (three minor items applied: short writes, `O_APPEND` for a positioned write, the reason named), and the risk review's test change. Correctness, design and risk reviews: nothing blocking; their minor items applied (a write that reports 0 bytes stops the entry, never loops).
