# refactor(ts): convert the pruning plans to TypeScript

- **Task ID:** 2026-12-11-0040Z_ts-s3-pruning-plans
- **Spec / slice:** docs/specs/TS-typescript.md, slice TS-S3 (pruning area, part)
- **Ticket:** none
- **PR:** not opened yet · base: main
- **Feature flag:** none

## Context
TS-S2 (config and layout) comes first in the slicing, but TS-D5 holds it: open branches change `layout.mjs`, `nbs-steps.mjs` and `config.test.mjs`. A `.ts` plan can import `layout.mjs` (`allowJs`), so the pruning plans don't need TS-S2.

## Decisions made during the work
- **The pruning area without `prune-timer-plan`:** the open PRV-S4 branch changes it and the modules that import it. The five converted here are changed by no open branch, and neither are their importers. `prune-timer-plan` joins a later slice.
- **`TargetPlan`, `Action` and `Removal` are exported from `prune-plan.ts`:** it composes the targets' plans; the target modules import them as types only, so there is no import cycle at run time.
- **Casts where `layout.mjs` returns a union** (`factoryPaths(...).state`, `workspacePaths(...).workspace` on the split layout), as `checkout-move.ts` does, until TS-S2 types `layout`.

## Findings
- Two code changes were needed by the types, not by behaviour: a `stamp !== null` filter in `prune-images-plan.ts` (never removes anything; commented), and `"error" in facts.running` in `prune-runs-plan.ts` (the `error?: undefined` form doesn't narrow `started` later). The gate's arbiter checked both are the same on every reachable input.
- `diskFolders`' `factory` keeps an index signature: its tests pass `factoryPaths`' whole object.

## Open points
- `prune-timer-plan` (with `review-timer-plan`, after PRV-S4) and the other areas wait under TS-D5.

## Verification
Typecheck clean, unit 1491/0 (the same count as `main`); on the converted code (0160880; the review fixes after it are types and comments only): integration 638/0 (1 skipped, as on `main`), test host `prune-images` 3/0 and `host-copy` 40/0; raw outputs in the personal archive. Tests approved by the arbiter; review: one round, no blocking finding, minors applied or answered.
