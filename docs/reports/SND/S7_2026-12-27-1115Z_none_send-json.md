# feat(send): print the check of the branches as one JSON document

- **Task ID:** 2026-12-27-1115Z_none_send-json
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S7
- **Ticket:** none
- **PR:** none yet · Stack: 8 of 14 on docs/send-spec, base feat/send-work-in-vm
- **Feature flag:** none

## Context
A script or an interface had to read the list of `nbs pr <project> --check` as text. With `--json` the same facts come as one JSON document, alone on standard output: for each branch its tip, base, title, problems, checks, work in its VM, whether it is ready or why not, and its open pull request (SND-R4).

The command's own line, the wrapper's output and the notes go to standard error. The exit code is the text form's: 0 when no branch has a problem, 1 otherwise. Both forms are made from the same value, so they can't disagree.

The document carries a version, 1. Under one version a field may be added, never removed or given another meaning.

## Decisions made during the work
- To confirm: branch names and titles are given whole and as they are, where the list cuts a name at 200 characters.
  A reader finds a branch by its name, and JSON escapes what must be. The alternative is the list's cut text. Recorded in SND-D16.
- To confirm: some task files that can't be read, and GitHub's `main` being another commit than the mailbox's, are notes on standard error, not fields.
  SND-R4 and the Contracts have no field for them, and one can be added later under the same version. A reader of the document alone can't tell that `vmWork` may lack some work. Recorded in SND-D16.
- To confirm: what stops the whole run (an unreadable bundle, `gh` failing) prints no document: standard output is empty, the exit is 1, the reason is on standard error.
  The alternative is a document with an error field, which the contract doesn't have. Names the gate refuses are problems of a branch, so they are in the document. Recorded in SND-D16.
- To confirm: three details stay in the text form only: why `checks.state` is `none`, where a pull request's head stands when its branch has a problem, and the commands to finish by hand.
  The contract gives them no field, and leaves the commands out itself. Recorded in SND-D16.
- To confirm: the refusal of `--json` elsewhere now reads `--json is only for nbs report times and nbs pr --check`.
  `nbs report times` had the option first. Both commands declare it; the refusal stays in one place, `report.ts`. Recorded in the agent-log.

## Open points
- `conflicts`, the last field of the Contracts, comes with SND-S12.
- Size: about 450 changed lines with this report, above the 200 aimed at. About 280 are tests, one of which runs `nbs.mjs` itself with stand-ins for `sudo`, `gh` and `git ls-remote`.
- Commits: two more than planned, for the review's corrections.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-check-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test --test-name-pattern="SND-R4" ops/lib/pr-batch.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host: `node ops/nbs.mjs pr <project> --check --json 2>/dev/null | node -e 'JSON.parse(require("fs").readFileSync(0, "utf8"))'` ends without an error, and `--check` without `--json` prints what it did before.

## Verification
- Red-test gate: the arbiter asked for two blocking changes (a title is carried as it is; work that doesn't move the tip is in the document too) and three minor additions. All five were made as it described, which it had approved in advance. It approved the edits of the two pinned texts, the usage line and the refusal.
- Review: correctness, design and risk reviewers. Nothing blocking; risk found nothing. The arbiter accepted all five minor findings, and all are fixed: where the option is declared, a name, a test title, a prerequisite in a header, and what SND-D16 left unsaid. No reviewer read the corrections.
- After the corrections: the typecheck, the unit tests (1,995 passed, 1 skipped) and the integration tests of the batch and of the `nbs` entry point (111 passed).
- The full check, slow suites included, runs on the branch's last commit.
