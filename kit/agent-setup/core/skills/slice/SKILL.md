---
name: slice
description: Builds one PR end to end — branch, contracts and red tests (gate), development, checks, review, PR — keeping a report of the thinking that isn't in the code or the spec. Works for a slice of a feature (planned with the feature skill) or for a standalone task. Use when the user asks for it by name, or starts any task that will end in a PR.
---

# Slice: one PR, end to end

Read `~/.agent-workflow/workflow-rules.md` first.

## 0. Start
- **Slice of a feature:** read the spec; take the next slice in its Slices table unless I name one.
- **Standalone task:** no spec. If there's real ambiguity, stop and ask before going on.
- **Base:** start from main after the previous slice's PR is merged (default). If waiting for review blocks progress, start from the previous slice's branch (stacked PR, targeting that branch); once the previous PR is merged, GitHub retargets this one to main and nothing else is needed. Never rebase a pushed branch: to bring in main, merge it.
- Generate the task ID and the branch name (`--branch <type>`), and create the branch.

## 1. Contracts and red tests → GATE
- Contracts this PR crosses (schema + reversible migration, API schema, types, stubs, error types, env vars, permissions). Follow existing patterns; everything typechecks.
- Tests at the lowest level where each behavior is observable: unit (domain, parsers), integration (adapters against real dependencies), e2e (the flow this PR changes). Test names start with the requirement ID when there is one.
- Run them; confirm they fail for the right reason.
- Stop for review. After approval, commit; these tests are locked.
- For a small standalone change, contracts may be empty; red tests still come first.

## 2. Develop
- Inside-out: domain, adapters, wiring. Fast checks while iterating; commit each green step.
- Never edit approved tests or contracts. If one looks wrong, stop and explain.
- Flag-protected code follows the flag convention in the project's `docs/conventions.md` (or `~/.agent-workflow/conventions.md`).
- Follow "When stuck" in my personal instructions.

### Keep the thinking as it happens
- **Report:** create it from `report-template.md` (this skill's folder) the first time something is worth recording that the code and the spec don't say: a decision, an abandoned approach, a finding. Then fill it as you go. Location: `docs/reports/<CODE>/S<n>_<task ID>.md` for a slice, `docs/reports/<task ID>.md` for a standalone task.
- **Decisions:** each one goes in the report with its context, is **promoted** to the spec (`<CODE>-D…`, noting "from S<n>") or an ADR if it matters beyond this PR, and is logged in the agent-log. Put the decision ID in a code comment where the code would otherwise look arbitrary.
- **Commits:** every commit stays in main's history: one coherent change each, a Conventional title, and a body saying what and why when the title isn't enough (rules in workflow-rules, "Branch commits"). Before the first push, tidy the branch's commits if needed; after it, never rewrite them.

## 3. Verify, review, PR
- Run the check skill in full mode, unless the project's AGENTS.md (or CLAUDE.md) says CI runs the full suite on PRs; then the check skill in affected mode locally. Raw outputs go to the personal archive.
- Run the review skill on this PR's diff. Review findings that changed something worth remembering go in the report.
- If there's a report: fill its Verification line, read it once more and cut anything that restates the spec or the code. Commit it.
- For a slice: update the spec's Slices table (PR, report link or "none", status).
- Propose the PR (see below). Give me a short summary: what changed, what you need from me, what's next.

## PR
It becomes the merge commit on main, so write it as the permanent record (rules in workflow-rules):
- **Title:** Conventional Commits, English: `<type>(<scope>): <what this PR does, imperative>`. Scope = the feature's scope from its spec, or the area touched for a small task. No task ID, no generic wording.
- **Description:** from `pr-template.md` (this skill's folder) or the project's PR template: a few lines on why, then the references: report (if any), ticket, requirement IDs, decisions and ADRs. No paraphrase of the diff, no file list.
