---
name: setup-project
description: Sets up a repository for the user's workflow — finds the check and test commands, reference modules and contract locations, verifies the fast commands work, and writes them to the project's AGENTS.md (or CLAUDE.md) or the user's personal project notes. Use when the user asks for it by name, or when a project has no Checks section and no personal notes.
---

# Project setup

## 0. Project kit
If the repo lacks `CONTRIBUTING.md`, `docs/conventions.md` or the templates, offer to install the project kit first: `node <kit folder>/install.mjs <repo>` (ask me where the kit is if you don't know). It never overwrites existing files.

## 0b. Merge commits
PRs are merged with a merge commit whose title and body are the PR title and description (workflow-rules, "Merge commits"), unless the project's `CONTRIBUTING.md` says otherwise. Check, report what's missing, and don't change settings yourself:
- **GitHub:** `gh api repos/<owner>/<repo>` (asks me first): `allow_merge_commit` true, `allow_squash_merge` and `allow_rebase_merge` false, `merge_commit_title` `PR_TITLE` and `merge_commit_message` `PR_BODY` (the "Pull request title and description" setting).
- **Mergify,** if `.mergify.yml` exists: its queue rules use `merge_method: merge`.
- **PR title check:** a CI workflow validates PR titles against Conventional Commits (the project kit's `.github/workflows/pr-title.yml`, or an equivalent).
- **CONTRIBUTING.md** still describing squash merges or throwaway branch commits: report it.

## 1. Detect, don't ask first
Read what the repo already says:
- package scripts (`package.json`, `Makefile`, `pyproject.toml`, `justfile`…),
- CI configuration (`.github/workflows/`, `.gitlab-ci.yml`…): the most reliable source for how tests really run and what they need,
- `docker-compose` files and test prerequisites,
- existing `CLAUDE.md` / `AGENTS.md`, `README`, `docs/`,
- test frameworks and folders (unit / integration / e2e),
- schema, migration and API definition files.

## 2. Propose
Fill the template sections (Checks: fast and tests with prerequisites; base branch; Patterns; Contracts). For each value, say where you found it. Mark what you couldn't find.
Suggest reference modules: the cleanest existing example of an endpoint and of a feature module.
Note missing docs (architecture rules, glossary) without creating them.

## 3. Ask, once, in one message
- Values you couldn't find.
- Where to write: **shared** (`AGENTS.md` in the repo, if I own it or the team agrees) or **personal** (`~/.agent-workflow/projects/<repo-name>.md`). If shared, which personal-only items go to the personal file.

## 4. Verify
Run each fast command once and confirm it works. Run test commands only if I agree (they may be slow or need prerequisites). Report anything that fails.

## 5. Write
Merge into existing files; never delete or overwrite content that's already there. Show me the diff.
