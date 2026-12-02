# fix(kit): name the log folder after the repo, the same from every checkout

- **Task ID:** 2026-12-02-1416Z_agent-log-repo-name-from-origin
- **Spec / slice:** none (standalone task)
- **Ticket:** none
- **PR:** https://github.com/powy/nobody-and-sons/pull/14 · base: main
- **Feature flag:** none

## Context
`agent-log.mjs` named the log folder after the checkout's folder. A worktree (`nbs-wt-image`) had already started its own `logs/nbs-wt-image/`, and the planned workspace layout (`factory/`, `worktrees/<name>/`, decided 2026-12-02) would have split the archive into `factory/`, `director-vm/` and so on.

## Decisions made during the work
- **Name = origin's last path segment, then the main checkout's folder, then the current folder.** Origin comes first because the folder name is now free (`factory/`), while origin always names the project. Inside a VM, origin is the project's bare repo on the host, so the name is still the project's. Rejected: main checkout folder only (gives `factory`); a per-repo config file (one more thing to set up). Documented in `kit/agent-setup/README.md` and `core/workflow-rules.md`, no ADR: it only concerns the personal archive.
- **Kit tests in `kit/agent-setup/tests/`**, not next to the scripts: `install.mjs` copies all of `core/bin` into `~/.agent-workflow/bin`.

## Findings
- `session-log.mjs` had its own copy of the same folder-name logic, so session transcripts were split the same way. Both now use `repo-name.mjs`.
- The skills write ledgers, commit detail files and raw test outputs to `logs/<repo>/` by hand, with `<repo>` never defined, so fixing the scripts alone would have left half the archive split (review F3). `repo-name.mjs` now also runs as a command that prints the name, and `workflow-rules.md` points to it.
- The base image packs the **committed** chezmoi source (IMG-R9): VMs get this fix only once the chezmoi copy is committed and an image is rebuilt.

## Open points
- Existing entries in `logs/nbs-wt-image/` stay where they are (the archive is append-only).

## Verification
176 unit and 39 integration tests pass (the ops ones included). Run by hand from a worktree with a scratch `AGENT_LOG_DIR`: both scripts write to `nobody-and-sons/`. One review round, no blocking finding, all 7 minor findings fixed. F4 (the integration test inherited the machine's git config) changed an approved test, with the user's OK: under a config with commit signing on, the old test failed in its setup, the new one passes. In the image built for IMG-S4 (nbs-base-20261202T1432Z), a worktree inside the VM logs to the project's name.
