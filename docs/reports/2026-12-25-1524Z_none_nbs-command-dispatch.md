# refactor(nbs): start a command through the run its module exports

- **Task ID:** 2026-12-25-1524Z_none_nbs-command-dispatch
- **Spec / slice:** none
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 2 on refactor/nbs-command-families, base refactor/nbs-command-families
- **Feature flag:** none

## Context
A command of nbs whose module in ops/lib/commands/ exports a `run` is now started without a line of its own in ops/nbs.mjs, so that chains built side by side don't meet in the if-chain of its `main`. `main` looks for the module by the command's name in a listing of that folder and calls its `run` with one context: config, command line, say, complain, host name, dry run. `nbs correct` is moved as the example, with the same behaviour; the other commands are still started by nbs.mjs and move when they are next worked on. One behaviour is new, for a mistake in the code only: a declared command that has nothing to run is refused, where it used to run the factory's steps. docs/architecture.md says where a new command goes.

## Decisions made during the work
- To confirm: a command that neither its module nor nbs.mjs starts is refused with exit 1. Why: `main` ended with the steps of `nbs factory` for any command it didn't know, so a new command whose module forgot its run would have started install-host through sudo. No existing command is concerned. Alternative: leave the fall-through.
- To confirm: `run` is an export of its own beside the declaration, not a field of `CommandModule`. Why: the lookup is by file name, and the declarations stay plain data for the pure nbs-plan.mjs. Alternative: a `run` field found through `COMMAND_MODULES`, with no folder listing.
- To confirm: a run imports its I/O modules and nbs-plan.mjs inside its body. Why: nbs-plan.mjs loads every command module for its declaration, so an import at the top would bring I/O into the pure core, and importing nbs-plan.mjs there makes a cycle that fails when a command module is loaded first. Alternative: move `declaredProject` to a module of its own, which removes the cycle but not the I/O.
- One commit more than planned: the review's corrections, which concern both refactor commits.

## Open points
- A new command still needs its line in ops/lib/commands/index.ts, whose order is the usage text's.
- `parseCommandLine` returns a fixed list of fields: a new option's value reaches a run only once it is added there. Two chains that each add an option would meet on those lines.
- `findCommandRun` is covered by integration tests, since it reads files; CI runs only the unit tests, so a break of the dispatch shows in the full checks, not in CI.

## How to check
From a fresh checkout of the branch:
- `npm ci --ignore-scripts && npm run typecheck && node --test`
- `node --test ops/lib/command-run.integration.ts ops/lib/nbs-command-run.integration.ts ops/lib/correct.integration.mjs ops/lib/correct-io.integration.mjs`
- `node ops/nbs.mjs correct shop login --host nbs-nobody-and-sons --dry-run`: refused, `shop` is not declared (`sample` is).

## Verification
- Red tests first: the tests of the new behaviour failed before the code; those of `nbs correct` and of the commands left in nbs.mjs passed before and after.
- Arbiter at the red-test gate: approved with four conditions, all added (the default folder finds `correct`; `dryRun: false` reaches a run; the refusals of the commands left in nbs.mjs pinned; `nbs factory init` still runs its steps). It approved the refusal of a command with nothing to run. A test that a module's load error is not hidden was added on its suggestion.
- Review, one round: reviewer-correctness and reviewer-design found nothing blocking; their four minor findings are fixed (the limit on new options said in the docs, `node:tty` loaded inside the run, one `complain` helper, a file header).
- Full checks on the final code, exit 0: typecheck clean; unit 1709 tests, 1708 pass, 1 skipped; integration 758 and 16 (hourly-copy) pass; commit titles valid. The existing tests of `nbs correct` are unchanged. Test-host tests did not run: nothing here changes a system step.
