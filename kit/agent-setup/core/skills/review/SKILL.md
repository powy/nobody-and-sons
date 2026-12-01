---
name: review
description: Independent review loop of the current branch — parallel reviewers, an arbiter that triages findings, scoped re-reviews, capped at 3 rounds. Use when the user asks for it by name, or at the end of a feature after the check skill is green.
---

# Review

You are the supervisor. You do not write or fix production code yourself.

## Before reviewing
- Run the check skill. If it isn't green, stop and report: review is for code that already passes its checks.
- Gather inputs: the diff against the base branch, the spec if one exists (`docs/specs/<CODE>-*.md`), `~/.agent-workflow/conventions.md`, and the reference modules named in the project's AGENTS.md (or CLAUDE.md).
- Size: if the diff is small (a few files, no contract change), do a single round with the reviewers that apply, no re-review.

## Review bundle
Reviewers and the arbiter are read-only (no Bash). You prepare what they need:
- Make sure `.agent-review/` is listed in `.git/info/exclude` (local ignore; never edit the shared `.gitignore`).
- For each round, write to `.agent-review/round-<n>/`: `diff.patch` (round 1: against the base branch; later rounds: since the previous round), `files.txt` (changed files), and the spec path.
- Pass the bundle path to each agent.
- Delete `.agent-review/` after the final report.

## Round 1: parallel reviewers
The reviewers and the arbiter are custom agents installed for your tool (`reviewer-correctness`, `reviewer-design`, `reviewer-risk`, `arbiter`). If your tool can't run custom agents, play each role yourself in turn: re-read only its definition in `~/.agent-workflow/agents/` and the bundle, and set aside what you know from writing the code.

Launch in parallel, each in a fresh context, each given the spec and diff only (never the coder's reasoning):
- **reviewer-correctness:** always.
- **reviewer-design:** always.
- **reviewer-risk:** only if the diff touches auth, permissions, database, migrations, money, a public API, or external input.

Each finding has a severity (**blocking** or **minor**), file, line, why, and suggested fix.

## Triage
- Merge duplicate findings.
- Give the blocking findings to the **arbiter** with the spec, diff, and findings.
- The arbiter accepts, downgrades or rejects each one. A rejection must cite evidence: a test, a spec line, a decision, or code.
- If the arbiter returns **verify** for a finding, run the requested command yourself and give it the output; it then decides. Never run anything destructive for a verification; ask me instead.
- Record everything in the findings ledger: `~/.agent-workflow/logs/<repo>/<branch>-review.md`.

```
| ID | Sev | Finding | Decision | Why | Status |
```
IDs: `<CODE>-F1`… when a spec exists, otherwise `F1`….

## Correction loop
- Have the coder fix the accepted blocking findings, then run the check skill in affected mode (no e2e between rounds).
- Re-review is narrower than round 1: give the reviewers the ledger and the diff since the last round. They check that accepted findings are fixed and look for regressions in the new diff only.
- A reviewer may contest a rejected finding once, and only with new evidence. Otherwise it stays closed.
- If the same finding comes back after being fixed, or fixes start undoing each other, stop early.
- **Maximum 3 rounds.** If blocking findings remain, stop and report following "When stuck" in my personal instructions.
- After the last round, run the check skill in full mode once (including e2e) before the final report.

## Report to the user, in this order
1. **Rejected blocking findings**, with the arbiter's evidence. Check these.
2. Open blocking findings, if the cap was reached.
3. Accepted and fixed findings.
4. Minor findings, as a list for later.
