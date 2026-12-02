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
On the host, the factory's checkouts share one workspace folder instead of sitting side by side with other projects:
```
nobody-and-sons/
  factory/              this repo, main checkout
  instance/             the instance repo (nbs-instance)
  worktrees/<name>/     one git worktree per branch worked on in parallel; <name> = the branch without its type (fix/x → x)
```
Add a worktree from `factory/`: `git worktree add ../worktrees/<name> <branch>`. Never put one inside the repo: `node --test` and searches would see every copy.

## Commits on your branch
One clear line in English saying what the commit does. No required format: branch commits disappear when the PR is squash-merged.

## Pull requests
**One PR = one commit on `main`** (squash and merge). The PR title becomes that commit's first line and the PR description its body, so write both as the permanent record.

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
Short: a few lines on **why**, then the references that exist (ticket, requirement IDs, decisions, ADRs, report). No paraphrase of the diff, no list of files. Use the template (`.github/pull_request_template.md`): replace every `<…>` and delete the lines that don't apply.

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
`git blame` on a line → its commit on `main` → the commit body (the PR description) links the ticket, spec, ADRs or report. `git grep RFD-R1` finds a requirement's spec, tests and reports together.
