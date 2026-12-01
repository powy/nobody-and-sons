---
name: check
description: Runs all project checks and tests by level, and reports code coverage and requirement coverage. Reports only, never fixes. Use when the user asks for it by name, before a review, or at the end of a feature.
---

# Check

Mechanical verification of the current branch. Report results; do not fix anything.

## Commands
Read the commands from the **Checks** section of the project's AGENTS.md (or CLAUDE.md). If a command is missing, say so, skip that item, and suggest the line to add. Never guess a command.

Start any prerequisite listed there (e.g. a test database) before integration or e2e tests.

## Scope
- `the check skill` or the check skill in full mode: everything below.
- the check skill in affected mode: fast checks plus unit and integration tests related to the files changed since the last check; no e2e. Used between review rounds.

## Keep output small
Run tests with a quiet or summary reporter and send full output to a file under `~/.agent-workflow/logs/<repo>/`. Read only the summary and the failures, never whole logs.

## Run, fastest first
1. Fast checks: format, lint, typecheck, architecture
2. Unit tests
3. Integration tests
4. E2E tests

Run every level even if an earlier one fails, so the report is complete.
If a test fails, rerun it once. If it then passes, report it as **flaky**, not as passing.

## Coverage
- **Diff coverage:** coverage of the lines changed on this branch versus the base branch. List changed lines that no test executes. This matters more than the global percentage.
- **Requirement coverage:** if a spec exists for this work (`docs/specs/<CODE>-*.md`), check every requirement in its Test plan against the tests (`git grep "<CODE>-R<n>"`). Report requirements with no test, and tests whose ID matches no requirement.
- **Suspicious tests:** report `.skip`, `.only`, `xit`, tests with no assertion, and tests changed since they were approved.

## Report
| Level | Result | Details |
|---|---|---|
| Fast checks | | |
| Unit | | |
| Integration | | |
| E2E | | |
| Diff coverage | | uncovered changed lines |
| Requirement coverage | | missing / orphan IDs |
| Suspicious tests | | |

End with one line: **green** (all pass, no missing requirement) or **not green**, with the blocking items.
