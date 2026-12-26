# agent-setup

My personal way of working with coding agents, from one source, for several tools: Claude Code, Codex, Antigravity, Mistral Vibe, and any tool that reads `AGENTS.md` and Agent Skills. It replaces `claude-setup`.

The per-project standard (CONTRIBUTING, templates, PR check) is the separate **project-kit**.

## Install
```
node install.mjs --tool claude --dry-run     # see what would be written
node install.mjs --tool claude
node install.mjs --tool codex
node install.mjs --tool antigravity
node install.mjs --tool vibe
node install.mjs --tool generic              # any other tool reading AGENTS.md / Agent Skills
```
Run it once per tool you use. Re-run after changing anything in this folder.
- The instructions and skills are installed once in `~/.agent-workflow/`, and each tool's folder links to them (on Windows: junctions for the skill folders, a copy of the instructions file). Anything already in the way of a link is moved to `~/.agent-workflow/backups/<date>/` (a path outside home under `_abs/`), never deleted, and listed in `moved.txt` there; to restore, remove the link and move it back. A skill folder of another name (for example a `director` skill) is never touched; a skill the kit installed before (listed in `~/.agent-workflow/skills/.kit-skills`) and no longer ships is moved aside with every tool's link to it; your own skills, even in `~/.agent-workflow/skills/`, are never moved. Everything is planned first: if something would have to move to another filesystem, nothing changes and the install says what to move by hand. Your instructions file becomes a link to the shared `AGENTS.md`: an edit through it changes every tool's instructions until the next install puts the kit's version back.
- Other files owned by this package are replaced; if they differ on disk, the previous version is kept as `<file>.bak-<date>`.
- Your own config files (settings, config.toml, hooks, permissions) are never overwritten: if one exists, a `.agent-workflow-suggested` version is written next to it to merge by hand.
- Each install ends with the manual steps left for that tool.

## Structure
```
core/                 the single source, the same for every tool
  AGENTS.md           personal instructions: when to stop, decision log, when stuck, code style, commits
  conventions.md      coding conventions
  workflow-rules.md   my method: identifiers, what gets written where, archive, commits and PRs, ADRs
  skills/             feature, slice, check, review, setup-project (Agent Skills format)
  agents/             reviewer-correctness, reviewer-design, reviewer-risk, arbiter (neutral format)
  bin/                agent-log, task-id, session-log, archive-logs, env-guard (Node, Linux and Windows); general-review (Bash, Linux)
  config.json         machine settings (shared venv path)
adapters/             what differs per tool: hooks, permissions, settings
install.mjs           writes everything in each tool's format
```
Installed shared files go to `~/.agent-workflow/` (scripts, logs, archive, personal project notes); each tool links to the shared instructions and skills from the places it reads, and gets its own agents, written in its format.

## What each tool gets

| | Claude Code | Codex | Antigravity | Mistral Vibe | Generic |
|---|---|---|---|---|---|
| Personal instructions | `~/.claude/CLAUDE.md` | `~/.codex/AGENTS.md` | `~/.gemini/AGENTS.md` | `~/.vibe/AGENTS.md` | point your tool at `~/.agent-workflow/AGENTS.md` |
| Skills | `~/.claude/skills/` | `~/.agents/skills/` | `~/.gemini/config/skills/` | `~/.agents/skills/` | `~/.agents/skills/` |
| Review agents | read-only by tool list | read-only **by instruction only** (Codex agents inherit the session sandbox) | read-only by tool list | read-only by disabled tools | review skill plays the roles itself |
| Session log (hooks) | prompts, replies, questions, permissions | prompts, replies, permission requests | prompts; replies via transcript copy | tool calls; prompts and replies via transcript copy (experimental hooks) | none |
| Environment guard (global Python/Node) | yes | yes (+ command rules) | yes | yes (experimental hooks) | instructions only |
| Permissions | `settings.json` allow/ask | command rules (`~/.codex/rules/`) + approval policy | CLI `settings.json` allow/ask; App: same lists in Settings | shell asks for approval (no per-command rules) | none |
| Transcripts archived | yes | yes | via the copies | yes | — |
| Tested | yes (from earlier work) | rules validated with `codex execpolicy`; files generated and parsed | files generated and parsed | files generated and parsed | yes |

**Not tested in a live session:** the Codex, Antigravity and Vibe hooks and agents. They follow each tool's documentation as of 2026-12-01; formats move fast, so check the first session of each tool:
1. The session log in `~/.agent-workflow/logs/<repo>/sessions/` gets entries (the `.jsonl` keeps every raw payload: if the readable `.md` misses something, the field names are there).
2. The review skill can launch the reviewer agents.
3. A `git push` asks for confirmation.
4. A bare `pip install requests` is refused with a message pointing to the shared venv, and `~/.agent-workflow/venv/bin/pip install requests` runs without asking.

## Python and Node: the environment guard
`env-guard.mjs` runs before every shell command, in every tool:
- **Python:** the global interpreter and pip are refused. Agents use the **shared venv** (`~/.agent-workflow/venv`, or `sharedVenv` in `~/.agent-workflow/config.json`), or the project's own `.venv`. Installing packages there needs no approval. For a real compatibility problem, an agent may create a temporary `.venv-tmp-<task>` in the project and must tell you.
- **Node:** global installs (`-g`, `yarn global`, `npm link`, `sudo npm`) are refused; local installs into `node_modules` are free. Changing the global npm config or the Node version (nvm, fnm, volta) asks first.
- **Always asks:** installs from a URL, git, a file or a custom index or registry; global tools (`pipx install`, `uv tool install`, `corepack enable`); a downloaded script piped into a shell.

The Node scripts of this setup only use its built-in modules: running them with the global Node changes nothing.

## Model and effort per review role
Each `core/agents/<name>.md` declares its model and effort per tool, then re-install: `claude-model`, `claude-effort` (low, medium, high, xhigh, max), `codex-model`, `codex-effort` (written as `model_reasoning_effort`), `antigravity-model` (flash or pro), `vibe-model`. Antigravity has no per-subagent effort: only its model tier is set, and the install says so. Without a line, the agent uses the session's value. Never set `CLAUDE_CODE_EFFORT_LEVEL`: it overrides every agent's effort. The shipped values: the arbiter and the correctness and risk reviewers on a strong model at high effort, the design reviewer on a cheaper one (Sonnet at high effort in Claude Code; Codex at low effort).

## A general review by another model (optional)
`bash ~/.agent-workflow/bin/general-review.sh <base branch> [<output file>]`, from the checkout, asks Codex once for a review of the current branch against its base. It needs Codex in `~/.local/bin`, signed in, and `timeout` (Linux). Codex reads only: its sandbox is read-only, and its rules and configuration are left out.

It always exits 0. Its last line says `General review: done, findings in <file>` or `General review: not run (<reason>)`. Settings, from the environment: `GENERAL_REVIEW_MODEL` (`gpt-6.2-sol`), `GENERAL_REVIEW_EFFORT` (high), `GENERAL_REVIEW_TIMEOUT` (25m). Nothing in the kit calls it by itself.

## In a factory VM: `--vm`
The factory installs the kit in its project VMs with `--vm` (Claude Code and Codex only). Differences from a personal install:
- the shared `AGENTS.md` is the unattended version: its "When to stop" and "Commits and PRs" sections are replaced by `core/vm/unattended.md` (never wait for the user, park instead, the arbiter approves tests, never push);
- the tool's settings files belong to the kit and are replaced (the old one kept as `.bak`): Claude Code's `settings.json` without the ask list, the read restriction, the deny rules or plugins (hooks, allow rules and the model kept: a VM holds test keys only, so its agent reads a project's `.env`; in a factory VM the managed settings also make Claude Code ignore every user and project permission rule, AGC-D12); Codex's `config.toml` (its interactive defaults: Codex isn't run unattended, except by the general review above) and `hooks.json`.

Never use `--vm` on your own machine: it replaces your settings.

## Personal archive
Everything raw stays outside the repos under `~/.agent-workflow/logs/<repo>/`: agent-log, session logs and transcript copies, commit detail files, review ledgers, raw test outputs. Nothing there is deleted. `<repo>` is the name of the `origin` remote (without `.git`), else the main checkout's folder: every checkout of a repo, worktrees included, logs to the same folder.

`node ~/.agent-workflow/bin/archive-logs.mjs` adds the files changed since the last run, plus the tools' own transcripts (`~/.claude/projects`, `~/.codex/sessions`, `~/.vibe/logs`), to a new archive in `~/.agent-workflow/archive/`: a read-only `.tar.gz` and a manifest with the SHA-256 of every file. Monthly; a session-start hook reminds you after 30 days. Set `AGENT_ARCHIVE_DIR` to a synced folder, or back up the archive folder. The logs contain everything you typed: keep the backup private.

## Moving from claude-setup
Nothing was installed from `claude-setup`, so there's nothing to remove. The content is the same; what changed: paths (`~/claude/` → `~/.agent-workflow/`), tool-neutral wording (skills are named, not slash commands), and the per-tool adapters.
