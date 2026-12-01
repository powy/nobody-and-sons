---
name: feature
description: Analyses a feature, writes its spec (requirements, decisions with reasons, slicing), and opens the spec-only PR 0. Each slice is then built with the slice skill. Use when the user asks for it by name or starts a feature that touches data, money, public APIs or shared modules.
---

# Feature: analyse, specify, slice

Read `~/.agent-workflow/workflow-rules.md` first. This skill covers the feature level only; each slice is built with the slice skill. The spec is the single home for the feature's what and why.

## 1. Analyse → GATE
- Create `docs/specs/<CODE>-<slug>.md` from `spec-template.md` (this skill's folder, or the project's template). If it already exists, read it and resume.
- Read the relevant code first. Don't write code.
- List open questions grouped by: scope, errors/failures, data & migration, permissions, concurrency/idempotency, UI states, conflicts with existing code. For each: default assumption and what breaks if it's wrong, ordered by cost of being wrong.
- Draft the spec: scope name, requirements, non-goals, constraints, decisions with reasons, rejected alternatives.
- For each decision that matters beyond this feature, draft an ADR (`adr-template.md` in this skill's folder, or the project's `docs/adr/_template.md`) and link it from the spec decision.

## 2. Slice
In the spec's Slices table and Slicing rationale:
- Each slice is a thin end-to-end behavior, small enough to review comfortably, covering a few requirement IDs.
- The first slice is the simplest complete path; later slices build on earlier ones.
- For each slice, state **how main stays safe** after its merge: usable on its own, or hidden behind the feature flag. If a flag is needed, name it.
- Explain why the feature is cut this way.

Stop for my answers and my approval of requirements and slicing. Record answers and reasons in the spec's Open questions table; log notable ones as `user-decision` in the agent-log.

## 3. PR 0: the spec
After approval: create the branch (`--branch docs`, e.g. `docs/scheduler-spec`), commit the spec and any ADRs, and propose PR 0 (title and description per workflow-rules, e.g. `docs(scheduler): add spec and slicing plan`). It contains no code, so it can't break main.

The spec's scope name is the scope of every PR title of this feature: keep it short and stable.

Then tell me the first slice is ready to start with the slice skill.

## 4. Closing (when I ask, or when the last slice is merged)
- Fill the spec's Closing section and set its Status to done.
- If a flag was used: removing it is a separate task, after validation in production. Remind me, with the list from `git grep "FLAG-CLEANUP(<flag>)"`.
