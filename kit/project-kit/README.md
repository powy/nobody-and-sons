# Project kit

What every project of mine shares, committed in each repo so it's visible to anyone (human or agent) and works even in sessions that don't have my personal setup, such as cloud sessions.

## Contents
| File | Purpose |
|---|---|
| `AGENTS.md` | Project facts for coding agents: checks, patterns, contracts, pointers to the docs below |
| `CLAUDE.md` | One line, `@AGENTS.md`, so Claude Code reads the same file |
| `CONTRIBUTING.md` | Rules for everyone: branches, PR titles and descriptions, code, and the documents required when they apply (spec, ADR, report) |
| `docs/conventions.md` | Coding conventions with their reasons |
| `docs/architecture.md` | Layers and dependency rules (to fill in) |
| `docs/glossary.md` | One concept, one name (to fill in) |
| `docs/specs/_template.md` | Spec template |
| `docs/adr/` | Architecture Decision Records: template and README |
| `.github/workflows/pr-title.yml` | CI check: PR titles follow Conventional Commits |
| `docs/reports/` | Report template and README |
| `.github/pull_request_template.md` | PR description |
| `.claude/settings.json` | Shared Claude Code permissions: npm scripts allowed, secrets unreadable (other tools: see `agent-setup`) |

For a new project, start with `SETUP-GUIDE.md`: what becomes the project's standard, the GitHub settings, and the checklist.

## Install into a repo
```
node install.mjs <path-to-repo> --dry-run   # see what would be copied
node install.mjs <path-to-repo>
```
Existing files are never overwritten; the script lists them so you can merge by hand. Then fill in the placeholders, or run the setup-project skill.

## Relationship with the personal setup
- **This kit:** what the project needs, shared with everyone.
- **Personal setup (`agent-setup`):** my working style, for each coding tool I use: personal instructions, the skills (feature, slice, check, review…), reviewer agents, logs and tool settings.

The kit only sets the project's **standard**: formats and rules required of everyone, including the specs, ADRs and reports a change calls for. My **method** (spec first as PR 0, slices, red tests before code, the review loop) and my personal logs (decision log, sessions, archive) stay in the personal setup and are optional for others. The skills follow the project's `CONTRIBUTING.md`, conventions and templates when they exist, so what I produce has the same format as everyone else's.

## Keeping projects in sync
Each repo has its own copy, which may evolve with the project. When this kit improves, re-run the install with `--dry-run` on a repo: new files are added, and changed files show up as "left untouched" for a manual merge.
