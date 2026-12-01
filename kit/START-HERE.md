# Start here

Two packages:

| Folder | What | Installed |
|---|---|---|
| `agent-setup/` | My personal way of working with coding agents (Claude Code, Codex, Antigravity, Mistral Vibe, others) | Once per machine, per tool |
| `project-kit/` | The standard every project shares: CONTRIBUTING, conventions, templates, PR check | Once per repository |

## Requirements
- **Node.js 18 or later**: the installers and all scripts.
- **git**.
- **tar**: built into Linux, macOS and Windows 10+ (used by the log archive).
- **gh** (GitHub CLI): optional, for the repository settings command and PR checks.
- The coding tools you use.

## Order
1. **Shared Python venv**, once per machine: `python3 -m venv ~/.agent-workflow/venv` (Windows: `py -m venv %USERPROFILE%\.agent-workflow\venv`). Every agent uses it instead of the global Python.
2. **Personal setup**, for each tool you use: `node agent-setup/install.mjs --tool <claude|codex|antigravity|vibe|generic> --dry-run`, then without `--dry-run`. Follow the "Next steps" it prints. Details: `agent-setup/README.md`.
3. **First session with each tool**: check the four points listed in `agent-setup/README.md` (session log, review agents, `git push` asks, global `pip` refused).
4. **Each new project** (start with your starter template if you have one): follow `project-kit/SETUP-GUIDE.md` — install the kit, fill the placeholders, apply the GitHub settings, then run the setup-project skill.
5. **Monthly**: `node ~/.agent-workflow/bin/archive-logs.mjs`, and back up `~/.agent-workflow/` (or set `AGENT_ARCHIVE_DIR` to a synced folder).

## Not included
- Your own existing tool settings: the installers never overwrite them; they write a suggested version next to them to merge.
