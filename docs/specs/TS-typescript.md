# TS: The code in TypeScript

Scope: ts
Status: slices in progress (written in a director run with the cautious default answers, 2026-12-08; TS-Q1 answered by the user the same day; the defaults confirmed as built by the user, 2026-12-27); TS-S1 done; TS-D12 done (TypeScript 7.0.2, #220)

## Goal
The factory's library code (`ops/lib/`) is TypeScript, type-checked on every PR, while a host still runs a plain clone with `node` and nothing installed (ADR-0002 on the host, amended by proposed [ADR-0018](../adr/0018-typescript-dev-only-typecheck.md)). Asked by the user on 2026-12-08, "if possible": it is possible with Node 24's type stripping (checked on 24.23.0, see ADR-0018).

## Non-goals
- A build step, or emitted JavaScript.
- TypeScript on hosts or in VMs: no `npm install`, no `node_modules`.
- Converting the entry scripts `ops/*.mjs`, the gate `ops/gate/git-gate.mjs`, the hook `ops/hooks/pre-receive.mjs`, or `kit/` (TS-D2 to TS-D4).
- A linter or formatter. They would be new dependencies, not asked for.
- Rewriting code while converting it. A slice adds types and changes only what the types need.

## Requirements
- TS-R1: `package.json` (private, `"type": "module"`) has `typescript` as its only dev dependency, pinned to an exact version of at least 5.8 (`erasableSyntaxOnly`), with the lockfile committed. TS-Q1 adds `@types/node` (answered: yes, pinned to 24.x). At run time Node reads only its `"type"` field (TS-D6): wherever converted code runs, a `package.json` saying `"type": "module"` is above it. That covers the clone, and the hourly service's engine copy under `/opt/nbs/`, which carries `package.json` (TS-R6). No code reads it, and `node_modules/` is ignored by git.
- TS-R2: `tsconfig.json` sets `strict`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `module`/`moduleResolution` `nodenext`, and a `target` and `lib` Node 24 supports. It sets `allowJs: true` and `checkJs: false`: a `.ts` file may import a file that stays `.mjs` (the hook, `hook-file.mjs`, the files not converted yet), typed by inference, never checked. Its `include` is exactly `["ops/**/*.ts"]`, so a half-converted `ops/lib/` is checked file by file. `npm run typecheck` passes on `main` after each slice.
- TS-R3: a CI job `typecheck` runs `npm ci --ignore-scripts` and `npm run typecheck` (the local `tsc`, TS-D11) on every PR and on `main`. Its actions are pinned by SHA, like the other jobs. Every CI job that runs the repo's code sets up `config/defaults.json`'s `node.version`, `commit-titles` included: today it has no `setup-node`, and it runs `ops/check-commit-titles.mjs`. `.mergify.yml` adds `check-success = typecheck` to the merge protection, and its description names it.
- TS-R4: a converted module is renamed with `git mv` (history kept), its imports name `.ts` files, and its JSDoc types become TypeScript types (the prose stays). Its test is converted in the same slice: `*.test.ts`, `*.integration.ts`, `*.testhost.ts`. `node --test` finds the unit tests with no pattern given.
- TS-R5: on a host or in a VM, every converted module runs with nothing installed. The minimum Node is one that strips types (`process.features.typescript` is set), with the factory's pinned 24.x as the reference. That covers the factory's Node and, for the first `install-host` (ADR-0004), the user's own Node. The install steps state that minimum. An older Node fails with its own loader error (`ERR_UNKNOWN_FILE_EXTENSION`) before any code runs (TS-D10). The test host checks this in `ops/lib/host-copy.testhost.mjs`, from a clone with no `node_modules`: an entry script that imports a converted module runs, and the hourly service runs from the engine copy with no warning about the module type.
- TS-R6: the code and checks that select files by name keep working on `.ts`, and this ships in TS-S1, before any module the engine imports is converted:
  - the engine copy (`ops/lib/engine.mjs`): `isEngineFile` takes `ops/**/*.ts` and the root `package.json`, and `TEST_FILE` leaves out `*.test.ts`, `*.integration.ts` and `*.testhost.ts` (its test, `engine.test.mjs`);
  - WS-R2's lint (`layout.test`);
  - the test-name rules in AGENTS.md;
  - the integration and test-host commands, which take `{mjs,ts}`.
- TS-R7: these docs are updated in the first slice, checked in review:
  - AGENTS.md's Checks: a typecheck, `npm ci` once, then `npm run typecheck`;
  - `docs/conventions.md`: types instead of JSDoc types, erasable syntax only, `import type`;
  - `docs/architecture.md`: what is TypeScript, what stays `.mjs`, and why;
  - ADR-0002's status line ("amended by ADR-0018") and its consequence "no typecheck tooling";
  - `docs/design.md`'s "This repo";
  - the install steps (the minimum Node, TS-R5).

## Constraints
- ADR-0002 on the host: built-in modules only at run time. ADR-0004: the factory's own pinned Node.
- Node's type stripping: no `enum`, no `namespace`, no parameter properties, no `.ts` under `node_modules`.
- ADR-0017: merge commits, so each rename stays in `main`'s history.
- The open stacks (WS, PRM, PRN, VM and others, around 30 branches) change many files in `ops/lib/`. A rename on `main` makes each of them conflict.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| TS-Q1 | **Parked, a dependency.** `tsc` in strict mode needs the declarations of Node's built-in modules (`node:fs`, `node:child_process`…), which come from `@types/node`, a second dev-only package. Approve it? | Recommended: yes, dev-only, pinned to Node 24's declarations (`@types/node@24.x`, exact). Alternative: hand-written declarations for the built-ins the code uses (a file to maintain and keep right, never checked against Node). | **Yes** (user, 2026-12-08): `@types/node` as a second dev-only package, pinned exactly to a 24.x version | `tsc` in strict mode needs Node's built-in declarations; hand-written ones would never be checked against Node. |
| TS-Q2 | Convert the entry scripts `ops/*.mjs` too? | No: their names are contracts (systemd units, sudoers wrappers, docs, the user's commands). They keep `.mjs` and import the `.ts` library. | Entry scripts stay unchecked, but they are thin. Converting them later is a contract change of its own. | **As the default** (by: user, 2026-12-09, with the run's other items to confirm); confirmed as built by the user, 2026-12-27 | |
| TS-Q3 | Convert `kit/` and `skills/`? | No for `kit/`: it is a payload, installed into the user's dotfiles and run by other tools. `skills/` is left for later: its scripts run in VMs, where the pinned Node also strips types. | The kit stays unchecked. | **As the default** (by: user, 2026-12-09, with the run's other items to confirm); confirmed as built by the user, 2026-12-27 | |
| TS-Q4 | When do the conversions start? | TS-S1 (the tooling and one module no open branch changes) now. Each conversion slice only once the open stacks that change its files are merged (TS-D5). | Started earlier, every open branch touching a renamed file conflicts. | **As the default** (by: user, 2026-12-09, with the run's other items to confirm); confirmed as built by the user, 2026-12-27 | |

## Decisions
- TS-D1 (by: user, 2026-12-08): TypeScript as a dev-only dependency, with `package.json` and the lockfile; CI and developers only, never on a host. ADR: [ADR-0018](../adr/0018-typescript-dev-only-typecheck.md) (proposed).
- TS-D2 (by: agent, confirmed as built by the user, 2026-12-27, TS-Q2): the entry scripts keep `.mjs`. Why: their paths are contracts. ADR: ADR-0018.
- TS-D3 (by: user, 2026-12-08): the gate hook stays one standalone file. By the agent: so does `ops/gate/git-gate.mjs`, the forced command. Both stay `.mjs`: the hook is installed without an extension, and Node strips types only from `.ts` files. ADR: ADR-0018.
- TS-D4 (by: agent, confirmed as built by the user, 2026-12-27, TS-Q3): `kit/` stays JavaScript, and `skills/` is left for later. ADR: none.
- TS-D5 (by: agent, confirmed as built by the user, 2026-12-27, TS-Q4): a conversion slice starts from `main` only once no open branch changes its files. Why: a rename plus added types conflicts with every such branch. Merge commits keep both sides, but each conflict is resolved by hand. ADR: none.
- TS-D6 (by: agent): `"type": "module"` in `package.json`. Why: without it, Node warns on every `.ts` file and parses each one twice (checked on 24.23.0). ADR: none.
- TS-D7 (by: agent): TS-S1 converts one small module that no open branch changes, so that `tsc` has an input and the whole path (CI, `node --test`, the engine copy, the test host) is proven on a real file. The candidate is `ops/lib/commit-title.mjs` and its test (no open branch changed them on 2026-12-08). It imports `../hooks/pre-receive.mjs`, so it also proves `allowJs`, and CI's `commit-titles` job runs it (hence TS-R3's pinned Node in every job). Rechecked when the slice starts. ADR: none.
- TS-D8 (by: agent, from the spec gate): `allowJs` without `checkJs` instead of `.d.mts` declarations for the files that stay `.mjs`. Why: no second file to keep in step, and those files are already reviewed as JavaScript. ADR: none.
- TS-D9 (by: agent, from the spec gate): the engine copy carries the root `package.json`. Why: Node reads its `"type"`, and nothing under `/opt/nbs/` would say it otherwise. Alternative: a minimal `{"type": "module"}` written by the copy, which would be a second source of truth. Consequence: a change to `package.json` (a TypeScript bump) changes the engine digest, and the host gets a new engine folder at its next update, which is harmless. ADR: ADR-0018.
- TS-D10 (by: agent, from the spec gate, confirmed as built by the user, 2026-12-27): no refusal of an older Node in the entry scripts; the minimum is in the install steps. Why: an ES module's static imports load before any of its code runs, so a check could only work if every entry script loaded its library with `await import()` after the check. That is a change to every entry script for one case: the first `install-host` on the user's own Node (the factory's Node is pinned and strips types). Alternative: that dynamic import, with a unit test forbidding static `.ts` imports in `ops/*.mjs`. ADR: ADR-0018.
- TS-D11 (by: agent, from TS-S1's risk review): the typecheck runs as `npm run typecheck` (the script is `tsc`), never `npx tsc`, and CI installs with `npm ci --ignore-scripts`. Why: `npx tsc` without the install fetches and runs an unrelated registry package named `tsc`, for example in an agent's fresh worktree; `npm run` uses only the installed one and fails cleanly. No locked package has an install script; the flag guards a future bump. ADR: ADR-0018.

- TS-D12 (by: user, 2026-12-09): TypeScript 7, not 6. TS-S1 pinned 6.0.3 because 7, the native rewrite released on 2026-12-08, ships as about twenty platform binary packages; the user wants the current major unless it is incompatible. A slice moves the pin to 7 (exact version, lockfile), checks that `npm run typecheck` gives the same result on the current code and that CI's `npm ci --ignore-scripts` still works with the binary packages, and stays on 6 only if one of those fails, saying why. Still dev-only (ADR-0018): nothing changes on a host. Done in #220: the pin is 7.0.2, the typecheck gives the same result, and `npm ci --ignore-scripts` installs a working `tsc` (7's native compiler comes as optional per-platform packages with no install script, pinned in the lockfile; [report](../reports/TS/2026-12-10-0035Z_ts-d12-typescript-7.md)). ADR: ADR-0018.

## Rejected alternatives
- JSDoc and `checkJs`, with no conversion: rejected because the user asked for TypeScript (ADR-0018).
- A build step that emits JavaScript: rejected because a host must run the reviewed files as cloned (ADR-0018).
- One big conversion PR: rejected because it can't be reviewed and conflicts with every open branch.

## Slices
| ID | What | Requirements | Safe on main | Status |
|---|---|---|---|---|
| TS-S1 | The tooling: `package.json`, the lockfile, `tsconfig.json`, `.gitignore`, the CI job `typecheck` and its merge protection, `setup-node` in every job, the engine copy and the name checks (TS-R6), the docs with the minimum Node (TS-R5, TS-R7), and one module converted (TS-D7) | TS-R1–R7 | Usable alone: one module changes extension, and the host runs it as before | done (`feat/ts-tooling`) |
| TS-S2 | The pure config and layout modules (`config`, `layout`, `paths`, the units and step tables), and their tests | TS-R4–R6 | Usable alone | todo (TS-D5) |
| TS-S3 | The pure plan modules (`*-plan.mjs`), one area per slice: VM and image; workspaces and migration; PR and meeting; pruning | TS-R4–R6 | Usable alone, each | todo (TS-D5) |
| TS-S4 | The I/O modules of `ops/lib/` (libvirt, git, ssh, the hourly copy…), one area per slice, with their integration and test-host files | TS-R4–R6 | Usable alone, each; the test host runs the chain | todo (TS-D5) |

## Tests
| Requirement | Checked by |
|---|---|
| TS-R1 | a unit test reading `package.json` (private, `type`, the only dev dependencies, exact pins) |
| TS-R2 | a unit test reading `tsconfig.json`'s options; CI's `typecheck` |
| TS-R3 | CI itself; a unit test reading `ci.yml` (every job that runs repo code has `setup-node` with `node.version`) and `.mergify.yml` |
| TS-R4 | `npm run typecheck`; `node --test` finds the converted test; review (`git mv`) |
| TS-R5 | `host-copy.testhost.mjs`, the two steps of TS-R5; review (the install steps) |
| TS-R6 | `engine.test.mjs` (`.ts` taken, `.ts` tests left out, `package.json` taken); `layout.test` |
| TS-R7 | review only |

## Slicing rationale
- **Tooling first, with one real module.** CI, the merge protection and the docs land together, and are proven on a file instead of an empty project.
- **Then from the leaves of the import graph up:** pure modules before the I/O modules that import them, so each slice types against what is already typed.
- **One area per slice,** so a review stays small and each slice waits only for the open stack that touches its own files.
- **Every slice is usable alone:** a host runs the renamed files the same way, and nothing is behind a flag.

## Closing
