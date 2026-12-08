# LOGS: Log retrieval and saving

Scope: logs
Status: draft (PR 0; LOGS-Q1 and LOGS-Q2 parked for the user)

## Goal
The hourly copy (HRLY-R6, HRLY-D9) and `pull-vm-logs` (VM-R10, VM-D9) bring a VM's raw logs into the archive at a cost that grows with what the VM wrote, not with how often a file was copied. Raw logs stay never deleted and never rewritten, the host still pulls them, and the VM side does not change. Item "Log retrieval and saving" of `docs/todo.md` (user, 2026-12-07).

### The current mechanism and its cost
Each module is copied by rsync with `--backup --backup-dir=<archive>/history/<stamp>/<to>` (`copyArgs` in `ops/lib/hourly-copy.mjs`, `rsyncArgs` in `ops/lib/pull-logs-plan.mjs`). rsync's quick check (size and modification time) marks a file that grew as changed; the receiver builds a new copy and moves the previous one into the pass's history folder. Over the network rsync already sends only the differences: the cost is on the archive's disk.

- A file that grows to size S over n passes leaves about n × S / 2 in `history/`: quadratic in the length of a session, while the data written is only S.
- Claude Code's transcripts are the files that grow. Measured in the nbs dev VM (2026-12-08): one session's transcript grew from 11 MB to 69 MB in a day; copied every hour, that is about 1 GB of history in a day for that one file (HRLY-D9's "tens of MB" was measured on a shorter session).
- The kit's `session-log.mjs` copies each transcript into `~/.agent-workflow/logs/<repo>/sessions/<date>_<tool>_<session>.transcript.jsonl` at every turn end (`copyFileSync`: the file is rewritten whole), and starts a new copy each day for a session that spans days. Every transcript is therefore archived at least twice, each copy with its own hourly history.
- The same measurement shows the files only grow: the previous day's copy is a byte prefix of the next day's, and the kit's copy a prefix of Claude Code's live file.
- Files that really are rewritten exist too, and are small: the director's state files (`progress.md`, `roadmap.md`), and in its git folder (VM-R14) `index`, `HEAD` and refs. Their previous copies in `history/` are the record of their changes.

## Non-goals
- Rotating Claude Code's session files: they are not the factory's (Claude Code writes, names and expires them).
- Changing the kit's loggers (`session-log.mjs`, `agent-log.mjs`): the kit is the product, installed on the user's machines too; rotation or dropping the transcript copy is a kit change of its own (LOGS-Q5).
- Any change in the VM: `nbs-log-serve`, its modules and its rsync settings (HRLY-R9, HRLY-D7) stay as they are.
- Deleting, moving, compressing or compacting what `history/` already holds (LOGS-Q2).
- The encrypted online backup (ADR-0010), the archive's own filesystem (HRLY-Q7), the instance repo's copy (INST-R6), git's command-bearing files in the copied `.git` (VM-Q8).
- The 200 MB per-file cap (`MAX_FILE_SIZE`, `LimitFSIZE=210M`): unchanged (LOGS-Q6).

## Requirements
- LOGS-R1 (LOGS-Q1): A file whose archive copy is a byte-for-byte prefix of the VM's current file gets only the missing bytes, appended to the archive copy. Nothing goes to `history/` for it. An identical file changes nothing.
- LOGS-R2: Any other change (the VM's file is shorter, its first bytes differ, or the entry changed type) follows today's rule (HRLY-D9): the archive's copy moves to `<archive>/history/<stamp>/<to>/<path>` and the VM's copy takes its place. The choice rests on comparing the archive copy's bytes with the first bytes of the received copy, never on size, time or inode alone (size alone misses an in-place rewrite of equal or greater length; the VM's inode isn't sent by rsync, and `copyFileSync` keeps it anyway).
- LOGS-R3: The bytes already in the archive never change. An append opens the archive file for appending only, without following a link (`O_APPEND | O_NOFOLLOW`), writes the new bytes, flushes them to disk, then sets the file's modification time to the VM's (so the next quick check sees it unchanged).
- LOGS-R4: rsync writes only into a staging folder of the pass, `<archive>/incoming/<stamp>/<to>/`, made by the pass itself (exclusive create: one that exists already is an error, like the history folder today), with `--compare-dest=<archive>/<to>` (unchanged files are not copied again; a changed file's archive copy serves as the basis of the transfer), and without `--backup`. Every hardening of HRLY-D9 and HRLY-D10 stays: no links, the size cap, modes 750/640, `--no-inc-recursive`, the free-space watch (which counts the staging folder: it is on the archive's filesystem), the service's limits.
- LOGS-R5: After a module's rsync, the pass promotes each staged entry by LOGS-R1 or R2, then removes the staged copy only once its bytes are in the archive (identical, appended, or moved in). A staging folder left by an interrupted pass is promoted first by the next pass that copies this project, before its own rsync. A staged file is never removed unpromoted; a staging folder is removed only when empty.
- LOGS-R6: An interruption at any point (crash, kill, full disk, `LimitFSIZE`) leaves an archive that the next pass completes without loss: a partial append is still a prefix of the VM's file (completed by R1), a staged copy not yet promoted is promoted (R5), a move to history happens before the new copy is moved in.
- LOGS-R7: The VM is hostile (VM-D9). Promotion walks the staging folder with `lstat`, accepts only regular files and folders, never follows a link, builds every archive path from the walk's own names under `<archive>/<to>/` (never from text the VM sends), and makes names printable before they reach the journal (VM-D16).
- LOGS-R8: One rule for both copies: the hourly pass and `pull-vm-logs` use the same staging and promotion code, and the same lock per destination folder, held from the staging folder's creation to the end of promotion (today `pull-vm-logs` writes without the pass's lock, HRLY-D9 known limits).
- LOGS-R9: What already exists in `history/` is never deleted, moved or rewritten by this feature. New history folders keep being made for real rewrites (LOGS-R2), in the same layout.
- LOGS-R10: Each pass says, per project and module, how many files were new, appended (and the bytes), identical, and moved to history (and the bytes), in the journal; `pull-vm-logs` prints the same.
- LOGS-R11: `node ops/archive-report.mjs <project> [--host <name>] [--dest <folder>]`, read-only, run as the user (group `factory`): for the project's archive, the size of `history/`, and how much of it is a byte prefix of a later copy of the same file (in a later history folder or the current archive copy), per module, with the largest files. It writes nothing. Its numbers inform LOGS-Q2.
- LOGS-R12: Documentation, in the slice that switches the copy: `docs/design.md` "Archive and backup" (what `history/` holds), ADR-0018 accepted, HRLY-D9 and VM-D9 noted as changed by LOGS, `docs/glossary.md` (staging folder, promotion).

## Constraints
- AGENTS.md invariants: raw logs never deleted or rewritten; the host pulls, VMs never write to the archive; VMs hold no credential.
- Node built-in modules only (ADR-0002); the decision is a pure function, the file I/O a thin shell (`docs/architecture.md`); idempotent; `--dry-run` everywhere (the dry run says what would be copied, and promotes nothing).
- The hourly service's hardening (HRLY-D10) is unchanged: `factory` writes only under the archive and the index; no new right, no new access into the VM.
- rsync stays the receiver of what the VM sends: it carries the defences against a hostile sender (HRLY-D9: rsync 3.4.0 or a backport).

## Open questions
Ordered by cost of being wrong. "default" = taken, reversible; "parked" = high impact, the slices named wait for the user's answer.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| LOGS-Q1 | The archive's format on disk for a growing log, and what "never rewritten" means for it. (a) The file in place, grown by appending verified bytes (LOGS-R1, R3): existing bytes never change, the file's length and time do. (b) Immutable pieces: each pass writes the new bytes as a new file (`<path>.parts/<offset>-<stamp>`), never touched again; a reader joins them. (c) Today's whole copy plus history. | **Parked.** Recommended: (a). Readers stay as they are (the review interface, INST-R6's copy, the future backup, the workspaces' migration, WS-R3); the archive stays readable by today's code, so the switch reverts by a code revert; `history/` keeps its meaning for real rewrites. (b) is stronger (no file ever changes, so a kernel immutable flag could guard it) but every reader must join pieces and the layout changes for good. | The data model of real data: changing it later means converting the archive, which the invariant makes slow and careful (a copy, never an in-place change). | parked | Data model of real raw-log data: the user's to decide. LOGS-S2, S3 and S4 wait for it; S1 doesn't. |
| LOGS-Q2 | What happens to what `history/` already holds (whole copies, most of them prefixes of a later copy)? | **Parked.** Recommended: nothing. It stays as it is, never deleted, moved or recompressed (LOGS-R9); LOGS-S1's report measures how much of it is redundant, so a later decision rests on numbers. Alternatives, each a deletion or a rewrite of raw-log data: delete the copies proven to be prefixes of a later one; replace them by an index into the current file; compress them. | Any of the alternatives is irreversible: a mistake loses raw logs. Doing nothing costs only disk. | parked | Raw-log data, irreversible: the user's to decide. No slice is planned for it; any slice acting on it would wait for this answer. |
| LOGS-Q3 | Where does the staging folder live? | `<archive>/incoming/<stamp>/`: same filesystem as the archive (a move is a rename), outside every tree rsync writes the VM's files into, named by the pass. INST-R6's copy (not built) skips `incoming/`. | Another place on another filesystem: copies instead of renames. Small. | default | Same filesystem; the free-space watch already covers it. |
| LOGS-Q4 | Which lock do both copies share (LOGS-R8)? | One lock file per destination folder, `<dest>/incoming.lock` (created exclusively, holding PID, boot ID and start time; stale when that process is gone, as HRLY-R2), taken by the hourly pass per project and by `pull-vm-logs`. The pass's own lock (HRLY-R2) stays. | The hourly lock alone: `pull-vm-logs` runs as the user, who can't write `<root>`. Small. | default | The resource to protect is the destination folder; each writer can create a file there. |
| LOGS-Q5 | Should the kit stop copying each transcript into `sessions/` (or copy it once per session instead of once per day)? | Out of scope; noted for a kit task. With LOGS-R1 the copy costs its size once, not quadratically. | The archive keeps two copies of every transcript: twice the bytes, linear. | default | The kit is installed on the user's machines too, where the copy protects against Claude Code's 30-day expiry. |
| LOGS-Q6 | A transcript over 200 MB stops being copied (`MAX_FILE_SIZE`), and appending past 210 MB fails in the service (`LimitFSIZE`). Should the cap apply to new bytes instead of the whole file? | Unchanged: the file is skipped and named in the journal, as today. | A long session's end is not archived until the user copies it by hand. | default | No session has reached 200 MB yet (largest measured: 69 MB); changing the cap touches the service's hardening (HRLY-D10). |

## Decisions
- LOGS-D1 (by: agent): The promotion happens on the host, after rsync, from a staging folder: rsync receives (with the archive copy as its basis), Node decides and appends. Why: covers every file, Claude Code's included, without any change in the VM; rsync keeps its role as the hardened receiver; the decision is a pure function, testable on its own. ADR: [ADR-0018](../adr/0018-append-only-log-archive.md) (proposed).
- LOGS-D2 (by: agent): Rewrites are detected by comparing the archive copy's bytes with the received copy's first bytes, both on the host. Why: exact, and the only check that sees an in-place rewrite of equal or greater length; the cost is reading the changed files once (tens of MB an hour). A stored hash of the known prefix would save that read but adds a second record that can drift from the file; it can come later if the read shows up in the pass's time. ADR: none.
- LOGS-D3 (by: agent): The staged copy of a file is removed only after its bytes are in the archive; an unpromoted staging folder is promoted by the next pass. Why: the staging copy is raw-log data until promoted; removing it before would be a deletion. ADR: none.
- LOGS-D4 (by: agent): No feature flag. LOGS-S2 adds the promotion code unused; LOGS-S3 switches both copies at once. Why: the switch is one change in two callers, reverted by a code revert with format (a) (the archive stays readable by today's code); a config flag would add a contract (config keys) for a single switch. ADR: none.

## Rejected alternatives
- rsync's `--append-verify` on the archive itself: rsync writes into the archive file in place; when the final check fails it sends the file again in place, overwriting the archive's bytes (the history copy then depends on `--backup` with `--inplace`), and plain `--append` doesn't check the prefix at all. Too close to "never rewritten", and the decision is hidden inside rsync.
- A `tail <path> <offset> <prefix-hash>` command in `nbs-log-serve`: minimal transfer, but it brings back path handling in the VM's wrapper, which HRLY-D7 moved to rsync's daemon modules because a path check of a command line can be escaped (S6-F1); and the hash computed in the VM proves nothing the bytes don't.
- A log mechanism of the factory's own in the VM, which seals finished pieces in an outbox the host copies once (`--ignore-existing`): no history ever, but a new component in every VM reading Claude Code's files, every byte stored twice on a capped VM disk, the open piece late by up to a cut, and the same append detection needed, on the hostile side. Worth reconsidering only if the host-side promotion proves too slow.
- Rotation of the factory's own logs (a new file every few hours): bounds the cost only for the kit's files, not for Claude Code's transcripts (the largest), and changes the kit (LOGS-Q5). Not needed once LOGS-R1 exists.

## Slices
Feature flag: none (LOGS-D4).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| LOGS-S1 | `ops/archive-report.mjs`: what `history/` holds and how much of it is redundant | LOGS-R11 | usable alone: read-only, writes nothing | | | todo |
| LOGS-S2 | The staging and promotion code (pure decision, file I/O, lock), not yet called | LOGS-R1–R7, R8 (lock) | usable alone: nothing calls it | | | parked (LOGS-Q1) |
| LOGS-S3 | The hourly pass and `pull-vm-logs` copy through staging and promotion, and report per module | LOGS-R4, R5, R8, R9, R10 | the behaviour change; reverted by a code revert (format (a)) | | | parked (LOGS-Q1) |
| LOGS-S4 | Documentation: design.md, ADR-0018 accepted, HRLY-D9 and VM-D9 notes, glossary | LOGS-R12 | docs only | | | parked (LOGS-Q1) |

### Slicing rationale
S1 measures first: read-only, it needs no answer and gives the user the numbers behind LOGS-Q1 and LOGS-Q2 (how much `history/` holds, how much is redundant, which files really are rewritten). S2 is the code that decides and appends, tested alone in scratch folders, merged unused so `main` copies as before. S3 is the one behaviour change, made in both copies at once so they never follow two rules (LOGS-R8); with format (a) the archive stays readable by the previous code, so a revert of S3 restores today's behaviour. S4 updates the design records once the user has accepted the format. If the user picks format (b), S2 to S4 are rewritten for pieces before they start; S1 is unchanged.

## Contracts
- `ops/archive-report.mjs`: its flags and output (S1).
- The archive's layout under `/srv/nbs/` (`<root>/archive/<project>/`): `incoming/<stamp>/<to>/` and `incoming.lock` (S2, used from S3); the meaning of `history/` (only rewritten files, from S3).
- `ops/pull-vm-logs.mjs` and `ops/hourly.mjs`: flags unchanged; what they print and journal (S3).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| LOGS-R1, R2 | unit (the decision from two byte sequences and entry types: absent, identical, prefix, shorter, same length different, longer different prefix, file became folder); integration (scratch archive and staging folders) | `ops/lib/log-promote.test.mjs`, `ops/lib/log-promote.integration.mjs` |
| LOGS-R3 | integration (an append keeps the first bytes and the inode, sets the time; a link in place of the archive file is refused, not followed) | `ops/lib/log-promote.integration.mjs` |
| LOGS-R4 | unit (rsync arguments: staging destination, `--compare-dest`, no `--backup`, every HRLY-D9 option kept); integration (a local rsync daemon as in `log-serve.integration.mjs`: an unchanged file isn't staged, a grown one is) | `ops/lib/hourly-copy.test.mjs`, `ops/lib/pull-logs-plan.test.mjs`, `ops/lib/hourly-copy.integration.mjs` |
| LOGS-R5, R6 | integration (a staging folder left with files: promoted first, then removed; a partial append completed; a stop between the history move and the new copy's move recovered; nothing removed unpromoted) | `ops/lib/log-promote.integration.mjs` |
| LOGS-R7 | unit (names made printable); integration (a link and a device-like entry planted in staging: skipped, nothing outside the archive written) | `ops/lib/log-promote.test.mjs`, `ops/lib/log-promote.integration.mjs` |
| LOGS-R8 | unit (lock contents, stale rule); integration (two processes on one destination: the second waits or stops; a stale lock replaced) | `ops/lib/log-promote.test.mjs`, `ops/lib/log-promote.integration.mjs` |
| LOGS-R9 | integration (a pre-existing `history/` tree byte-for-byte unchanged after several passes); test host (the same on the host copy's archive) | `ops/lib/hourly-copy.integration.mjs`, `ops/lib/host-copy.testhost.mjs` |
| LOGS-R10 | unit (the counts' lines) | `ops/lib/hourly-copy.test.mjs` |
| LOGS-R1–R5, end to end | test host (the service copies from the test VM a file grown between two passes: one archive file holding the whole, no history; a file rewritten in the VM: its previous copy in history) | `ops/lib/host-copy.testhost.mjs` |
| LOGS-R11 | unit (prefix detection over a list of copies, totals); integration (a scratch archive with history folders; the report writes nothing) | `ops/lib/archive-report.test.mjs`, `ops/lib/archive-report.integration.mjs` |
| LOGS-R12 | review only | |

## Closing
