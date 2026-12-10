# ADR-0020: The archive grows a raw log by appending its verified new bytes; `history/` keeps only rewritten files

- **Status:** accepted (user, 2026-12-09: LOGS-Q1 answered (a), with a check after each append)
- **Date:** 2026-12-08
- **Related:** spec [LOGS](../specs/LOGS-log-retrieval.md) (LOGS-D1, LOGS-D5, LOGS-D6, LOGS-Q1), HRLY-D9, VM-D9; changes `docs/design.md` ("Archive and backup") and, with format (a), AGENTS.md's invariant, in LOGS-S3

## Context
The archive receives every VM's raw logs each hour. Today a file that changed in the VM is copied again whole and the archive's previous copy moves to `history/<stamp>/`. Raw logs only grow, so almost every history copy is a prefix of the next one: a file that reaches size S over n passes leaves about n × S / 2 in `history/` (about 1 GB a day for one long Claude Code session, measured in the nbs dev VM, twice with the kit's own copy of the transcript). The invariant "raw logs are never deleted or rewritten" must hold, and the archive's layout is read by the review interface, the instance repo's copy (INST-R6), the future backup (ADR-0010) and the workspaces' migration (WS).

## Decision
- rsync receives into a staging folder of the pass; the host then compares each received file with its archive copy.
- When the archive copy is a byte prefix of the received file, the missing bytes are appended to the archive copy (append-only, no link followed, flushed); nothing goes to `history/`.
- After each append, the appended part is read back and compared with the staged copy; the staged copy is removed only when they match. On a difference it stays, and the next pass treats the archive copy as rewritten (LOGS-D5).
- Any other change keeps today's rule: the archive copy moves to the current pass's `history/<stamp>/`, the received copy takes its place.
- Only `factory` writes the factory's archive, through one mechanism, the hourly pass, run by its timer or on demand (`nbs stop`, `nbs project remove`); `pull-vm-logs` is retired (LOGS-D6, LOGS-Q7).
- "Never rewritten" means: a byte once in the archive never changes; a raw log's file may grow (user, 2026-12-09).
- What `history/` already holds stays as it is.

## Alternatives considered
- **Immutable pieces** (each pass's new bytes as a new file, never touched again): the strictest reading of the invariant, but every reader must join pieces and the layout changes for good.
- **rsync `--append-verify`**: writes into the archive file in place and, on a failed check, overwrites it in place.
- **Rename the archive file to a backup, then write the whole new file** (the user's first idea): keeping the backup brings the growth back, deleting it deletes a raw log. Writing `old + new` to a temporary file renamed over the old one is safe but rewrites the whole file every hour; the check after each append gives the same safety.
- **A tail command in the VM's `nbs-log-serve`**: brings path handling back into the VM's wrapper (HRLY-D7, S6-F1).
- **A piece-sealing service in the VM, or rotation of the factory's own logs**: new code in every VM, or a kit change that leaves Claude Code's transcripts, the largest files, as they are.

## Consequences
- The archive's size follows what the VMs write, not how often a file is copied.
- Archive files change length and time: a backup sees them as changed (append-friendly tools store only the new data).
- The layout stays the same, so today's code still reads the archive and the change reverts by a code revert.
- The pass reads each changed file's archive copy once to compare it: watch the pass's time as sessions grow.
- A staging folder is raw-log data until promoted: it is never removed before its bytes are in the archive.
