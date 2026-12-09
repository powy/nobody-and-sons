# feat(ts): the TypeScript tooling, and commit-title as its first module

- **Task ID:** TS-S1
- **Spec / slice:** docs/specs/TS-typescript.md, slice TS-S1
- **Ticket:** none
- **PR:** base: `docs/ts-spec` (PR 0)
- **Feature flag:** none

## Decisions made during the work
- **TypeScript 6.0.3, not 7.0.2.** On 2026-12-08, npm's `latest` was 7.0.2. That version is the native rewrite, released that day, and it installs about 20 platform binary packages as optional dependencies. 6.0.3 is one plain-JS package with no dependencies, and it has `erasableSyntaxOnly`. A later bump is one line in `package.json` plus the lockfile.
- **`@types/node` 24.19.4 brings `undici-types`:** declarations only, accepted as part of the approved package.
- **`"types": ["node"]` in `tsconfig.json`:** TypeScript 6 no longer includes every `@types` package by default.
- **`tsconfig.json` has no comments:** a test reads it with `JSON.parse`. Its explanations are in `docs/conventions.md` and `docs/architecture.md`.
- **The typecheck runs as `npm run typecheck`, never `npx tsc` (TS-D11, from the risk review).** The arbiter approved changing the TS-R3 test accordingly.
- **A missing root `package.json` stops `install-host`'s plan,** like a link in its place (both reviews).
- **The converted test's matches go through `problemOf`** (`titleProblem(...) ?? ""`): strict `tsc` refuses a possibly-null string in `assert.match`. A title that wrongly passes still fails the match. Arbiter-approved.

## Spec items mapped differently
- **TS-R5's "the hourly service runs from the engine copy with no warning":** checked by loading the engine's converted module as `factory`, with the factory's Node, from `/opt/nbs/engine` (test host). In TS-S1, `hourly.mjs` imports no `.ts` file, so running the service wouldn't touch type stripping. When TS-S4 converts modules the hourly service imports, run `hourly.mjs` under the real unit too (risk review).
- **TS-R6's "WS-R2's lint (`layout.test`)":** it isn't on `main` yet; it lives on the unmerged WS branches, and is adapted when they merge.

## Not done
- **For open PRs after this merges:** the new required check `typecheck` clears when the PR is queued or pushed to. Re-running old jobs won't add it, because they reuse the old workflow file.
