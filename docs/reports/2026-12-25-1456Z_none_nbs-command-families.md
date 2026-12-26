# refactor(nbs): one module per command for usage, options and checks

- **Task ID:** 2026-12-25-1456Z_none_nbs-command-families
- **Spec / slice:** none
- **Ticket:** none
- **PR:** none yet · base: main · stack: 1 of 2 on refactor/nbs-command-families
- **Feature flag:** none

## Context
Each nbs command now declares its usage lines, its command-line shape, the options only it owns and its checks in a module of its own under ops/lib/commands/ (TypeScript, as ADR-0018 asks). ops/lib/nbs-plan.mjs keeps parseCommandLine, which composes the modules, and what is not a command line (steps, decisions). A chain that adds a command or an option now adds a module instead of editing a shared table. Nothing changes for the user: the usage text is the same byte for byte, and every command line is accepted or refused with the same result and the same words as before.

## Decisions made during the work
- To confirm: the checks are grouped in stages (options, arguments, afterArguments, last), and the modules run in the order of the usage text. Why: it reproduces the order in which a command line with two faults was refused before, which a test pins. Alternative: one list of checks per module, run in module order, which would change which refusal wins in rare cases of two faults.
- To confirm: every check runs for every command line and tests the command name itself, since an option given to the wrong command is refused by the module that owns the option. Alternative: only the command's own checks, with a shared table of option owners, which is what this change removes.
- To confirm: `parsePort` lives in the ui module and the composer imports it for the result's `port` field, the one command-specific import left in nbs-plan.mjs. Alternative: let a module add its own output fields.
- The `meeting` old name stays in nbs-plan.mjs (it is a rename of a command, not a command), and its usage line is the last line of the review module.

## Open points
- The spec fields `schedule`, `onlyNew` and `noCopy` are strings that the composer only tests for truthiness, while the checks hard-code the action (`stop`, `prepare`) they stand for. The same fact is written twice; left as it was, to keep this diff a move.
- The Node message of an unknown option is pinned as Node words it today; a Node upgrade may need that line of ops/lib/nbs-usage.test.mjs updated.

## How to check
From a fresh checkout of the branch: `npm ci --ignore-scripts && npm run typecheck && node --test`, then `node ops/nbs.mjs --help` (same text as on main), then `node --test ops/lib/nbs-usage.test.mjs`, which can also be run against main's ops/ to see it pass there.

## Verification
- Pin test written first (commit 1) and run against the code before the move and after: all rows pass on both, including the added rows for two faults at once.
- Arbiter at the red-test gate: approved the pin test on the condition of added rows (the missing "expects" wordings of project, director, stop, pr and correct, and eleven command lines with two faults); added, and run against the pre-refactor code and the final code, both pass. Further command lines of two faults were compared between the old and new code with identical output.
- Unit tests: `node --test` 1709 tests, 1708 pass, 0 fail (one skipped). Typecheck clean.
- Review: reviewer-design found only minor points; the dead spec fields (`file`, `noDryRun`), the history-worded comment and the name `module` were fixed, the rest is under Open points or Decisions. reviewer-correctness found nothing blocking; it could not read main's file, so equivalence was checked by running the pin test and a comparison of command lines against main's code.
- Full project checks (typecheck, unit, commit titles, integration suites): the whole command passed (exit 0) before the final tidy commit; after it, the unit tests (1708 pass) and the typecheck were run again and pass. Test-host tests did not run.
