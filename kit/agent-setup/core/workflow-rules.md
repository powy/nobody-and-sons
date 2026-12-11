# Workflow rules

Shared by the feature and slice skills. Read this file when either skill starts.

This file is my **method**. The project's **standard** (its `CONTRIBUTING.md`: branches, PR titles and descriptions, document formats) applies to everyone and takes precedence over this file where they differ. Same for templates: use `docs/specs/_template.md`, `docs/reports/_report-template.md`, `docs/adr/_template.md` and `.github/pull_request_template.md` when they exist, and the copies in the skill folders otherwise.

## Identifiers
- Generate every task ID with `node "$HOME/.agent-workflow/bin/task-id.mjs" "<short summary>" [ticket]` → `2026-11-02-0442Z_RFD-12_full-refund` (UTC date-time, ticket, slug).
- **Tickets:** optional. If I give a ticket number or GitHub issue, include it in the ID and reference it in the PR description and the report.
- The task ID names the **report** (if any) and the task's **personal archive folder**. It appears neither in the branch name nor in the PR title.
- **Branch:** `<type>/<ticket>-<slug>`, or `<type>/<slug>` without ticket, generated with `node "$HOME/.agent-workflow/bin/task-id.mjs" --branch <type> "<short summary>" [ticket]` → `feat/12-full-refund`, `fix/session-expiry`. Types are the Conventional Commits types below.
- **Scope** (features): a short lowercase name for the feature, set in the spec (e.g. `scheduler`). It's the scope of every PR title of the feature. Keep it short and stable.
- **Spec code** (features only): 2–5 uppercase letters, unique in the repo. Spec IDs: `<CODE>-R1` requirements, `<CODE>-D1` decisions, `<CODE>-Q1` questions, `<CODE>-S1` slices. Never renumber or reuse an ID.

## What gets written where
Goal: keep what the code can't say (decisions, reasons, the thinking behind them) so it can be found fast when the feature is revisited. **Each piece of information has one home; others link to it, never repeat it.**

### Committed in the repo
| Home | Holds | Lifetime |
|---|---|---|
| **Spec** `docs/specs/<CODE>-<slug>.md` | The feature: requirements, questions and answers with reasons, decisions with reasons, rejected alternatives, slicing and its rationale | Updated as the feature evolves: always the current truth |
| **ADR** `docs/adr/<NNNN>-<slug>.md` | Decisions that matter beyond one feature | Permanent; superseded, never rewritten |
| **Report** (one per PR, only if it adds something) | The thinking that happened *after* the spec: decisions taken during the work, what was tried and abandoned, what debugging revealed, surprises, open points | Frozen at merge |

- A report never restates the spec. If a PR has nothing to add beyond its description, it has no report.
- A decision taken during a PR is written in the report (with its context) **and promoted** to the spec (`<CODE>-D…`) or an ADR, so the spec stays the current truth.
- In code, non-obvious spots reference their decision: `// RFD-D3: refunds stored as rows for audit trail`.

### Retrieval path
`git blame` on a line → its squash commit on main → the commit body (the PR description) links the report → the report links the spec and its decisions → the spec links ADRs. `git grep <CODE>-R1` finds the spec, tests and reports of a requirement.

## Vocabulary
- **Feature:** a whole piece of functionality, described by a spec, delivered in several slices.
- **Slice:** one PR. Merged as one squash commit on main.
- **Commit:** a step inside a slice's branch. Erased from main by the squash; its detail file in the personal archive keeps it.

## Layout
```
docs/specs/RFD-refund-limits.md     ← the feature
docs/adr/0007-store-refunds-as-rows.md
docs/reports/
  RFD/S1_<task ID>.md               ← slice report, if it adds something
  <task ID>.md                      ← standalone task report, if it adds something
```

## Personal archive (never committed, never deleted)
Raw records, kept so I can always go back to what happened and who decided what. Under `~/.agent-workflow/logs/<repo>/`, where `<repo>` is what `node "$HOME/.agent-workflow/bin/repo-name.mjs"` prints (the same from every checkout, worktrees included: never the worktree's folder name):
```
<date>_<branch>.md                   agent-log: decisions, assumptions, my decisions, blocked points
sessions/                            every prompt, reply, question and permission; transcripts
commits/<task ID>/<NN>-<summary>.md  commit detail files
<branch>-review.md                   review ledgers
reports/<task ID>/                   raw test outputs
```
- Nothing here is ever deleted or rewritten; logs are append-only.
- `~/.agent-workflow/bin/archive-logs.mjs` snapshots it (plus the coding tools' own transcripts) into dated, checksummed, read-only archives.

## Main stays green
Every PR merges without breaking main: all checks pass, and nothing half-finished is visible to users. A slice is either usable on its own, or hidden behind the feature's flag (flag convention: `docs/conventions.md`, or `~/.agent-workflow/conventions.md`).

## Commits and PRs
**Messages are short; detail lives in versioned files.**

### Squash and merge
One PR = one commit on main. No "one commit = one PR" model for now. The squash commit's message is the PR title (first line) and the PR description (body), so both are written as the permanent record on main.

### PR title = first line of the commit on main
[Conventional Commits](https://www.conventionalcommits.org/), in English: `<type>(<scope>): <what this PR does, imperative>`.
- **Type:** `feat` (new behavior), `fix` (bug fix), `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`.
- **Scope:** the feature's scope from its spec, or for a small task the area touched. May be omitted for repo-wide changes.
- **Breaking change:** `!` after the scope (`feat(api)!: …`) and a `BREAKING CHANGE:` line in the description.
- **The rest says what this commit changes.** No generic wording (`initialisation`, `fixes`, `updates`). No task ID.

```
feat(scheduler): add schedule table and enqueue endpoint
feat(scheduler): send due messages from a periodic task
fix(auth): expire sessions on password change
chore(deps): update SQLAlchemy
docs(scheduler): add spec and slicing plan
```

### PR description = body of the commit on main
Short, no detail: a few lines on **why**, then the **references, all mandatory when they exist**:
- link to the report (`docs/reports/…`), if the PR has one,
- ticket,
- requirement IDs (`<CODE>-R…`),
- decisions concerned (`<CODE>-D…`, `ADR-0007`).

No paraphrase of the diff, no list of files. Template: `pr-template.md` in the slice skill folder (or the project's `.github/pull_request_template.md`).

### Plain text, no Markdown
Commit messages and PR descriptions are read in `git log`, where Markdown shows as raw symbols. Write them as plain text: no headings, bold or italics, tables, `[text](url)` links or code fences. Allowed: backticks around identifiers (files, commands, functions, keys), and lists with `- ` at the start of each line. Write URLs as they are.

### Branch commits
- One clear line in English saying what the commit does. No mandatory references and no required format: branch commits disappear with the squash.
- A **detail file** only when there is something to explain (a non-obvious choice, a tricky fix, a debugging result), in the personal archive: `~/.agent-workflow/logs/<repo>/commits/<task ID>/<NN>-<summary>.md`, where `NN` is the commit's position in the branch (01, 02…). Not committed. Anything in it that matters for the future goes into the report or the spec.

### Repository settings
The squash message only follows the PR if the project is set up for it: GitHub's squash setting "Pull request title and description", and, if the project uses Mergify, `commit_message_format` with `title: pr-title` and `body: pr-body` in `.mergify.yml`. A CI check validates PR titles against Conventional Commits (`.github/workflows/pr-title.yml` in the project kit). the setup-project skill checks all three.

## Decisions and ADRs
- Every decision of a feature is recorded in its spec (`<CODE>-D1`…), with its reason.
- A decision that matters **beyond the feature** also gets an **Architecture Decision Record**: `docs/adr/<NNNN>-<slug>.md`, from `adr-template.md` (the feature skill's folder, or the project's `docs/adr/_template.md`). Typical cases: technology or library choice, data model shape, cross-cutting pattern, security approach, anything a future developer would ask "why is it like this?" about.
- `NNNN` is the next free number on main (`0001`, `0002`…). If two branches take the same number, the second to merge renumbers before merging.
- An ADR is never rewritten after merge: a change of mind is a new ADR that **supersedes** the old one, whose status is updated to point to it.
- Spec decision and ADR reference each other (`RFD-D3` ↔ `ADR-0007`).

Ask before the first push of a branch and before opening a PR. Once its PR is open, push a complete correction to that branch without asking.
