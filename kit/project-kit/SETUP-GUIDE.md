# Setting up a new project

What a new project needs so that its **standard** (the formats and rules everyone follows) is written in the repo and enforced where possible, while my **method** stays personal and optional for others.

## The dividing line

| Project standard: committed, required of everyone | My method: personal (`agent-setup`), optional for others |
|---|---|
| Branch names, PR titles (Conventional Commits), PR descriptions | Spec written first, as PR 0; slicing |
| Squash merge, `main` always green | Red tests approved before code |
| Coding conventions, tests with every change, feature flag marking | Review loop with reviewer agents and an arbiter |
| **Documents**, required when the case applies, in the standard formats: a spec for a feature, an ADR for a decision that matters beyond one feature, a report when a PR has reasoning the code and the spec don't show | **Personal logs**, kept locally: decision log, session logs, commit notes, review ledgers, archive |
| Checks: CI, PR title check, architecture checks; GitHub settings | Skills, review agents, my user settings |

Rule of thumb: **the documents are the standard; how I produce them, and my personal logs, are my method.** Anyone can contribute by following `CONTRIBUTING.md`. My personal logs stay on my machine and are never required of others.

## 1. Files: install the kit
```
node install.mjs <repo> --dry-run
node install.mjs <repo>
```
Then fill the placeholders: `AGENTS.md` (checks, reference modules, contracts), `docs/architecture.md`, `docs/glossary.md`.

| File | Standard it sets |
|---|---|
| `CONTRIBUTING.md` | The rules for everyone: branches, PRs, code, document formats (the reference) |
| `docs/conventions.md` | Coding conventions, flag convention |
| `.github/pull_request_template.md` | PR description: why + references |
| `.github/workflows/pr-title.yml` | Enforces Conventional Commits PR titles |
| `docs/specs/_template.md`, `docs/reports/_report-template.md`, `docs/adr/_template.md` | Formats of the required documents |
| `AGENTS.md` | Entry point for coding agents |
| `CLAUDE.md` | `@AGENTS.md`, so Claude Code reads the same file |
| `.claude/settings.json` | Shared agent permissions |

## 2. Git: the standard, and where each rule lives

| Rule | Written in | Enforced by |
|---|---|---|
| Trunk-based: short branches off `main`, `main` always releasable | `CONTRIBUTING.md` | Ruleset: PRs required, checks required |
| Branch names `<type>/<ticket>-<slug>` | `CONTRIBUTING.md` | Convention only |
| One PR = one squash commit on `main` | `CONTRIBUTING.md` | Repo settings: squash only |
| PR title = Conventional Commits `type(scope): …` | `CONTRIBUTING.md` | `pr-title.yml` CI check |
| PR title + description become the squash commit | `CONTRIBUTING.md` | Repo settings: squash message |
| PR description: why + references | `CONTRIBUTING.md`, PR template | PR template |
| Branch commits: one clear line, free format | `CONTRIBUTING.md` | Nothing needed: erased by the squash |
| No force-push to `main`, linear history | | Ruleset |
| Merged branches deleted | | Repo settings |

### Repository settings (GitHub)
One command for the merge settings:
```
gh api -X PATCH repos/<owner>/<repo> \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY
```
Then a **branch ruleset** on the default branch (Settings → Rules → Rulesets), in the UI:
- Require a pull request before merging (0 approvals if working alone).
- Require status checks to pass: the CI job(s) and the PR title check.
- Require linear history; block force pushes; restrict deletions.

If the project uses **Mergify**: `commit_message_format` with `title: pr-title` and `body: pr-body` in `.mergify.yml`.

The setup-project skill checks the merge settings and the PR title check, and reports what's missing.

### Optional, because of Conventional Commits
Automatic changelog and version numbers from PR titles (release-please, semantic-release). Worth it for versioned releases (mobile apps, libraries); not needed for a continuously deployed service.

## 3. Agent instructions: `AGENTS.md`
`AGENTS.md` is the project's single instructions file. Codex, Antigravity, Mistral Vibe and most other coding agents read it directly; the kit's `CLAUDE.md` contains only `@AGENTS.md` so Claude Code reads the same content. Keep it short: checks, reference modules, contracts, and pointers to `docs/`. The rules themselves live in `CONTRIBUTING.md` and `docs/conventions.md`, readable by humans too.

## 4. My method stays personal
The feature, slice, check and review skills, the decision log and the archive are how I work; they're not part of the project. They read the project's `CONTRIBUTING.md`, conventions and templates, so what they produce follows the same standard as anyone else's work.

Contributors without my setup, and cloud sessions, get everything they need from `CONTRIBUTING.md`, the templates and the CI checks.

## 5. Checklist for a new project
1. Install the kit; fill the placeholders.
2. Apply the GitHub merge settings and the ruleset.
3. Make sure CI runs the full test suite on PRs, and set "CI runs the full suite on PRs: yes" in `AGENTS.md`.
4. Run the setup-project skill to verify everything and fill the commands it can detect.
5. First feature: the feature skill writes the spec and opens PR 0. That's also the first test of the whole setup.
