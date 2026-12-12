# Settings notes

Things to keep in mind about `~/.claude/settings.json` that the file itself can't show.

## 1. `.env` deny rules only cover the Read tool

`Read(./.env)` stops Claude from opening the file with its Read tool, and from commands Claude Code can read through, such as `cat .env` or `head .env`. It does not stop a command that reads files without naming them (`grep -r … .`) or a script that opens the file itself (Python, Node).

**Not in a factory VM:** a VM holds test keys only and its agent works free, so its settings have no deny rules, and its managed settings make Claude Code ignore a project's own (`allowManagedPermissionRulesOnly`, AGC-D12).

**If it matters on a project:** use Claude Code's sandboxing (OS-level filesystem restrictions), or a PreToolUse hook that blocks shell commands mentioning `.env` or `secrets/`. Better still, keep real secrets out of the working copy (secret manager, environment injected at runtime).

Side effect to know: `Read(./.env.*)` also blocks `.env.example`, which is usually harmless and useful to read.

## 2. `skipDangerousModePermissionPrompt: true`

This removes the warning shown when you enter bypass-permissions mode. In that mode, your `ask` rules (push, `rm`, `git reset --hard`, `gh`…) may not stop anything, so the safety net in this file is mostly off.

**Practice:** use bypass mode only in throwaway environments (a container, a fresh clone), never in a repo with unpushed work you care about.

## 3. The environment guard replaces the PowerShell Python hook

The old `PreToolUse` hook ran `block-global-python.ps1` through PowerShell 7, so it failed on machines without `pwsh`. It's replaced by `env-guard.mjs` (Node, Linux and Windows), installed for every tool: global Python and global Node installs are refused, the shared venv and `node_modules` are free, risky install sources ask first. Rules and reasons: the header of `core/bin/env-guard.mjs` and the "Python and Node environments" section of `AGENTS.md`.

If you still have `~/.claude/hooks/block-global-python.ps1`, it's no longer called; you can delete it.

## 4. Merge, don't overwrite

The `settings.json` in this setup is your settings from 2026-10-26 plus the additions. If you've changed your file since, merge the differences instead of replacing it. Claude Code merges permission lists across user, project and local settings files, so you can also keep project-specific rules in each project's `.claude/settings.local.json`.

## 5. Which sessions read this file

`~/.claude/settings.json` applies to Claude Code running **on your machine** (terminal, IDE extensions, desktop app). **Cloud sessions** run on another machine and don't read it: not your permissions, not your hooks, not `attribution`.

That explains "the attribution setting doesn't always work": in cloud sessions, your `attribution` setting isn't there. The fallback is the "Commits and PRs" rule in `CLAUDE.md`, which forbids attribution lines whatever the session's defaults. The same goes for the session-log hooks: they don't run in cloud sessions.

## 6. Transcript cleanup (`cleanupPeriodDays`)

Claude Code keeps session transcripts locally under `~/.claude/projects/` and deletes them after **30 days by default**. That's the default behavior, whether or not the key is set; the key only changes the number of days. The docs don't document a "never delete" value, so don't rely on `0` meaning "keep forever".

This setup sets **365 days** and the session logger also copies each transcript into `~/.agent-workflow/logs/` at session end, so you keep them anyway. The setting is the backup for sessions that crash before their end.

Transcripts of sessions started or last continued in the Claude desktop app are exempt from that limit by default.

## 7. Permission rule matching

Rules match the **start** of the command. That's why the `ask` list uses `rm *` rather than `rm -rf *` (which `rm -fr` or `rm -r` would slip past), and lists the PowerShell aliases (`rm`, `del`) next to `Remove-Item`. When adding a rule for something dangerous, think about the variants.

Branch creation (`git switch -c`, `git checkout -b`) is in `ask`, so you approve each new branch.
