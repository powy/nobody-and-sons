---
name: review
description: Independent review of the current branch, once per pull request — three parallel reviewers, an arbiter that triages every finding in one pass, one round of corrections. Use when the user asks for it by name, or at the end of a pull request's work after the check skill is green.
---

# Review

You are the supervisor. You do not write or fix production code yourself.

## Before reviewing
- When: once per pull request, on its final code, whatever its size. Not at each commit or step of the work.
- A retry of the work, or a correction the user asks for after the review, runs the reviews again on its final code: earlier results don't count for it.
- Run the check skill. If it isn't green, stop and report: review is for code that already passes its checks.
- Gather inputs: the diff against the base branch, the spec if one exists (`docs/specs/<CODE>-*.md`), `~/.agent-workflow/conventions.md`, and the reference modules named in the project's AGENTS.md (or CLAUDE.md).

## Review bundle
Reviewers and the arbiter are read-only (no Bash). You prepare what they need:
- Make sure `.agent-review/` is listed in `.git/info/exclude` (local ignore; never edit the shared `.gitignore`).
- Before round 1, delete any `.agent-review/` left by an earlier run: its findings are about other code.
- For each round, write to `.agent-review/round-<n>/`: `diff.patch` (round 1: against the base branch; a second round: since the first), `files.txt` (changed files), and the spec path.
- Pass the bundle path to each agent.
- Delete `.agent-review/` after the final report.

## Parallel reviewers
The reviewers and the arbiter are custom agents installed for your tool (`reviewer-correctness`, `reviewer-design`, `reviewer-risk`, `arbiter`). If your tool can't run custom agents, play each role yourself in turn: re-read only its definition in `~/.agent-workflow/agents/` and the bundle, and set aside what you know from writing the code.

Launch in parallel, each in a fresh context, each given the spec and diff only (never the coder's reasoning):
- **reviewer-correctness:** always.
- **reviewer-design:** always.
- **reviewer-risk:** always, about the change only: what the diff adds or touches, and what reaches it. Never an audit of the rest of the software.

Each finding has a severity (**blocking** or **minor**), file, line, why, and suggested fix.

A general review by another model runs beside them only when your prompt gives a command for it; without one, nothing about it appears in your report. With one:
- Run the command once, as the prompt says, and put its findings in the bundle as `general-review.md`.
- It never blocks: when it can't run, go on without it, with no retry and no other model.
- Your report then holds the line `General review: not run (<reason>)`: the command's own, or yours when it printed none (a short reason, never the tool's error text).

## Triage
- Once every review has answered, give each finding its ledger ID and merge the obvious duplicates: a merged finding keeps every source and the highest severity.
- Then give the **arbiter**, in one pass, the spec, the diff and every finding, minor ones included, each with its source. Not before every review has answered: it would have nothing to triage.
- The arbiter accepts, downgrades or rejects each one. A rejection must cite evidence: a test, a spec line, a decision, or code.
- If the arbiter returns **verify** for a finding, run the requested command yourself and give it the output; it then decides. Never run anything destructive for a verification; ask me instead.
- Record everything in the findings ledger: `~/.agent-workflow/logs/<repo>/<branch>-review.md`.

```
| ID | Source | Sev | Finding | Decision | Why | Status |
```
IDs: `<CODE>-F1`… when a spec exists, otherwise `F1`….

## Corrections
- **One round of corrections:** have the coder fix the accepted blocking findings. The reviewers don't run again after it, except in the next case.
- **A second round only after a blocking fix in authentication, permissions or the database.** First run the check skill in affected mode (no e2e between rounds). Then give `reviewer-risk`, and any other reviewer that raised those findings, the ledger and the diff since the first round: they check that the findings are fixed and look for regressions in that diff only. A general review isn't run again. The arbiter triages what they report.
- In a second round, a reviewer may contest a rejected finding once, and only with new evidence. Otherwise it stays closed.
- **Never a third round.** A new blocking finding of the second round is fixed, and the report says that no reviewer read that fix. If a finding of the first round is still open after the second, or fixes start undoing each other, stop and report following "When stuck" in my personal instructions.
- After the last round, run the check skill in full mode once (including e2e) before the final report.

## Report to the user, in this order
1. **Rejected blocking findings**, with the arbiter's evidence. Check these.
2. Open blocking findings, if any remain after the last round.
3. Accepted and fixed findings.
4. Accepted minor findings and the arbiter's out-of-scope notes, as a list for later.
5. When your prompt gave a command for a general review: how it ended.
