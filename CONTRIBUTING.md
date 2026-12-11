# Contributing

The rules everyone follows in this repository, human or coding agent. They exist so the repository stays consistent: **formats are required, extra documents are not.** How you organize your own work is up to you.

## Branches
`<type>/<ticket>-<slug>`, or `<type>/<slug>` without a ticket. Types are the Conventional Commits types listed below.
```
feat/12-vm-provisioning
fix/pre-receive-deletion
```
Branches are short-lived and start from `main`.

### Where checkouts live
On a host with the split layout ([ADR-0023](docs/adr/0023-one-root-split-by-owner.md)), this repo is a project like the others, in its workspace under the factory root:
```
<root>/projects/nobody-and-sons-ws/
  nobody-and-sons/      this repo, main checkout
  worktrees/<name>/     one git worktree per branch worked on in parallel; <name> = the branch without its type (fix/x → x)
<root>/nbs-instance/    the running factory (sources/, data/: the instance repo), not a place to develop
```
Add a worktree from the checkout: `git worktree add ../worktrees/<name> <branch>`. Never put one inside the repo: `node --test` and searches would see every copy. A checkout kept elsewhere before the move goes there once with `ops/migrate-layout.mjs --checkout nobody-and-sons=<path>` ([runbook](docs/runbooks/move-layout.md)).

## Commits
Every commit of a branch stays in `main`'s history ([ADR-0017](docs/adr/0017-merge-commits.md)): a commit message is a permanent engineering record, not a draft.

- **One coherent change per commit.** Don't mix unrelated changes; don't split one change into meaningless steps.
- **Title:** the same format as PR titles (below): `<type>(<scope>): <what this commit does, imperative>`; `style` is also accepted for a commit. Aim for 72 characters at most. The format is checked by CI.
- **Body**, after a blank line, when the title alone doesn't say it: what changed and why; an important implementation choice; a behaviour change or side effect; a limitation or follow-up. Wrap at 72 characters. Plain text, no Markdown (see "Plain text, no Markdown" below).
- **References**, when they exist: requirement and decision IDs (`DIR-R2`, `DIR-D3`), ADRs and docs by their repository path, issues by number. Never invent one.
- **No empty titles:** `fix`, `wip`, `updates`, `changes`, `feedback`, `fix tests`, `address review` are refused. A commit that fixes a test or answers a review says what was wrong and what changed.

```
fix(hooks): refuse a branch deletion pushed with a zero new id

The pre-receive hook tested the old id only, so a deletion sent as
<old> 0000… <ref> was accepted. Test the new id as well.

Refs: HOST-R9
```

**Before the first push**, your branch is yours: reorder, squash or reword its commits freely. **After it is pushed**, never rebase it or force-push: to bring in `main`, merge `main` into it. That merge commit keeps git's default message (`Merge branch 'main' into …`): a mechanical merge needs no justification.

## Pull requests
**One PR = one merge commit on `main`**, on top of the branch's own commits. No squash, no rebase merge. The merge commit's title is the PR title with its number, its body the PR description: write both as the permanent record.

### Title
[Conventional Commits](https://www.conventionalcommits.org/), in English: `<type>(<scope>): <what this PR does, imperative>`. Checked by CI.
- **Type:** `feat`, `fix`, `refactor`, `perf`, `test`, `docs`, `build`, `ci`, `chore`, `revert`.
- **Scope:** the feature (its spec's scope, if it has a spec) or the area touched. May be omitted for repo-wide changes.
- **Breaking change:** `!` after the scope, and a `BREAKING CHANGE:` line in the description.
- Say what the change does: no generic wording (`fixes`, `updates`, `initialisation`).

```
feat(ops): provision a VM from the base image
fix(hooks): refuse branch deletion in pre-receive
docs(adr): record the config format
```

### Description
It becomes the body of the merge commit, so it must stand on its own: a few lines on **why** and what the PR brings, important decisions and behaviour changes, then the references that exist (ticket, requirement IDs, decisions, ADRs, report), the PR it depends on, how it was validated, known limits. No paraphrase of the diff, no list of files, no agent logs or chat. Write it impersonally, as a record read by anyone: "the notes", "what was decided", "as decided on <date>"; never "you", "your decision", "the user" or "I want". Only what stays true in the history: nothing temporary or conversational (merge order, review time, "still waiting for #N", "tests not run yet", replies to the reviewer). Those go in the review notes or a PR comment. Use the template (`.github/pull_request_template.md`): replace every `<…>` and delete the lines that don't apply.

### Plain text, no Markdown
Commit messages and PR descriptions end up in `git log`, where Markdown shows as raw symbols. Write both as plain text: no headings, bold or italics, tables, `[text](url)` links or code fences. Allowed: backticks around identifiers (files, commands, functions, keys), and lists with `- ` at the start of each line. Write URLs as they are.

### Stacked PRs
A PR built on another targets that PR's branch. Merge the parent first: GitHub retargets the child to `main` when the parent's branch is deleted, and the child then shows only its own commits. No rebase is needed.

### Before merging
- All checks pass: `main` must stay releasable at every commit.
- Unfinished features are merged behind a feature flag, marked as described in `docs/conventions.md` (rule 14).
- No tool attribution lines (`Co-Authored-By`, "Generated with…") in titles or descriptions.

## Code
- Follow `docs/conventions.md`, `docs/architecture.md`, and the names in `docs/glossary.md`.
- Every change comes with its tests: unit tests for domain logic, integration tests for adapters, end-to-end tests for the main user flows (`docs/conventions.md`, rule 13). Which levels exist in this repo, and how to run them: `AGENTS.md`, Checks.
- Where code would look arbitrary without its reason, reference the decision in a comment: `// RFD-D3: refunds stored as rows for audit trail`.

## Documents: required when they apply, in the standard format
Every contributor writes these when the case applies, using the template, so they look the same and can be found the same way. A change that matches none of the cases needs none of them.

| Document | Required when | Where | Template |
|---|---|---|---|
| **Spec** | A feature big enough to need its requirements and decisions written down (in this repo: the director, the hourly service, and pieces like them) | `docs/specs/<CODE>-<slug>.md` | `docs/specs/_template.md` |
| **ADR** | A decision that matters beyond one feature (technology, data model, cross-cutting pattern, security). In this repo: every new or changed design decision, with `docs/design.md` updated in the same PR ([ADR-0001](docs/adr/0001-design-md-as-starting-state.md)) | `docs/adr/<NNNN>-<slug>.md` | `docs/adr/_template.md` |
| **Report** | A PR whose reasoning isn't visible in the code or the spec: decisions taken during the work, approaches abandoned, debugging findings | `docs/reports/<CODE>/S<n>_<ID>.md` or `docs/reports/<ID>.md` | `docs/reports/_report-template.md` |

Personal working notes (decision logs, session transcripts, commit notes, review ledgers) are not part of this standard. Each contributor keeps their own, outside the repo, if they want them.

Format rules:
- **Spec IDs:** a spec code of 2–5 uppercase letters (`RFD`); requirements `RFD-R1`, decisions `RFD-D1`, questions `RFD-Q1`, slices `RFD-S1`. Never renumber or reuse an ID. Tests covering a requirement start with its ID: `it("RFD-R1: rejects over-refund")`.
- **ADRs:** numbered in order; if two branches take the same number, the second to merge renumbers. An accepted ADR is never rewritten: a change of mind is a new ADR that supersedes it.
- **Report IDs:** UTC date-time + ticket + short summary, e.g. `2026-11-02-0442Z_12_full-refund`, so reports sort chronologically.
- **One home per piece of information:** a report doesn't restate the spec, it links to it.

## Finding the why later
`git blame` on a line → its commit, whose body says why → the PR's merge commit (the last line of `git log --first-parent --ancestry-path --merges --oneline <commit>..main`), whose body links the ticket, spec, ADRs or report. `git grep RFD-R1` finds a requirement's spec, tests and reports together.

Reading the history:

| To see | Command |
|---|---|
| One line per merged PR | `git log --first-parent --oneline main` |
| The PRs with their descriptions | `git log --first-parent main` |
| Every commit, as a graph | `git log --graph --oneline --all` |
| Everything a PR brought | `git diff <merge-commit>^1 <merge-commit>` |
| Undo a whole PR | `git revert -m 1 <merge-commit>` |
