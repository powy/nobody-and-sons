# Workflow rules

Shared by the feature and slice skills. Read this file when either skill starts.

This file is my **method**. The project's **standard** (its `CONTRIBUTING.md`: branches, PR titles and descriptions, document formats) applies to everyone and takes precedence over this file where they differ. Same for templates: use `docs/specs/_template.md`, `docs/reports/_report-template.md`, `docs/adr/_template.md` and `.github/pull_request_template.md` when they exist, and the copies in the skill folders otherwise.

## Identifiers
- Generate every task ID with `node "$HOME/.agent-workflow/bin/task-id.mjs" "<short summary>" [ticket]` → `2026-11-02-0442Z_12_full-refund`, or `2026-11-02-0442Z_none_fix-rounding` without a ticket (UTC date-time, ticket number or `none`, slug).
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
`git blame` on a line → its commit, whose body says why → the PR's merge commit on main (the last line of `git log --first-parent --ancestry-path --merges --oneline <commit>..main`), whose body (the PR description) links the report → the report links the spec and its decisions → the spec links ADRs. `git grep <CODE>-R1` finds the spec, tests and reports of a requirement.

## Vocabulary
- **Feature:** a whole piece of functionality, described by a spec, delivered in several slices.
- **Slice:** one PR. Merged into main with one merge commit, on top of its own commits.
- **Commit:** one coherent change inside a slice's branch. It stays in main's history: its message is a permanent record.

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

### Merge commits
One PR = one merge commit on main, keeping every commit of the branch. No squash merge, no rebase merge. The merge commit's title is the PR title with its number, its body the PR description, so both are written as the permanent record on main. Read main with `git log --first-parent`. A project whose `CONTRIBUTING.md` still squash-merges keeps its own rule.

**A pushed branch is never rebased or force-pushed.** To bring in main, merge it (git's default message: a mechanical merge needs no justification). Before the first push, reorder, squash or reword the branch's commits freely. Stacked PRs target their parent's branch; the parent merges first and GitHub retargets the child, with no rebase.

### PR title = title of the merge commit on main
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

### PR description = body of the merge commit on main
Short and standing on its own: a few lines on **why** and what the PR brings, then the **references, all mandatory when they exist**:
- link to the report (`docs/reports/…`), if the PR has one,
- ticket,
- requirement IDs (`<CODE>-R…`),
- decisions concerned (`<CODE>-D…`, `ADR-0007`),
- how it was validated, known limits.

No paraphrase of the diff, no list of files. Impersonal, as a record read by anyone: "the notes", "what was decided", "as decided on <date>"; never "you", "your decision", "the user", "I want". Only what stays true in the history: nothing temporary or conversational (merge order, review time, "still waiting for #N", "tests not run yet", replies to the reviewer). Those go in the report to the user or a PR comment. Template: `pr-template.md` in the slice skill's folder (or the project's `.github/pull_request_template.md`).

### Plain text, no Markdown
Commit messages and PR descriptions are read in `git log`, where Markdown shows as raw symbols. Write them as plain text: no headings, bold or italics, tables, `[text](url)` links or code fences. Allowed: backticks around identifiers (files, commands, functions, keys), and lists with `- ` at the start of each line. Write URLs as they are.

### Branch commits
- **One coherent change per commit.** Don't mix unrelated changes; don't split one change into meaningless steps.
- **Title:** the PR title format, for this commit. No empty titles: `fix`, `wip`, `updates`, `changes`, `feedback`, `fix tests`, `address review`. A commit that fixes a test or answers a review says what was wrong and what changed.
- **Body**, when the title alone doesn't say it: what and why, an important choice, a behaviour change, a limit. Then the references that exist (`<CODE>-R…`, `<CODE>-D…`, ADRs, issues); never invent one.
- Raw material too long for a message (a debugging trace, a long investigation) can go to a **detail file** in the personal archive: `~/.agent-workflow/logs/<repo>/commits/<task ID>/<NN>-<summary>.md`, `NN` = the commit's position in the branch. Not committed: anything in it that matters for the future goes into the commit body, the report or the spec.

### Repository settings
The merge commit only follows the PR if the project is set up for it: GitHub allows merge commits only (squash and rebase off), with the merge commit message "Pull request title and description" (`merge_commit_title: PR_TITLE`, `merge_commit_message: PR_BODY`); if the project uses Mergify, `merge_method: merge` in `.mergify.yml`. A CI check validates PR titles against Conventional Commits (`.github/workflows/pr-title.yml` in the project kit). The setup-project skill checks these.

## Decisions and ADRs
- Every decision of a feature is recorded in its spec (`<CODE>-D1`…), with its reason.
- A decision that matters **beyond the feature** also gets an **Architecture Decision Record**: `docs/adr/<NNNN>-<slug>.md`, from `adr-template.md` (the feature skill's folder, or the project's `docs/adr/_template.md`). Typical cases: technology or library choice, data model shape, cross-cutting pattern, security approach, anything a future developer would ask "why is it like this?" about.
- `NNNN` is the next free number on main (`0001`, `0002`…). If two branches take the same number, the second to merge renumbers before merging.
- An ADR is never rewritten after merge: a change of mind is a new ADR that **supersedes** the old one, whose status is updated to point to it.
- Spec decision and ADR reference each other (`RFD-D3` ↔ `ADR-0007`).

Ask before the first push of a branch and before opening a PR. Once its PR is open, push a complete correction to that branch without asking.
