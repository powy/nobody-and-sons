# TS: The code in TypeScript

Scope: ts
Status: draft (director run, 2026-12-08: written with the cautious default answers; TS-Q1 parked for the user)

## Goal
The factory's library code (`ops/lib/`) is TypeScript, type-checked on every PR, while a host still runs a plain clone with `node` and nothing installed (ADR-0002 on the host, amended by proposed [ADR-0018](../adr/0018-typescript-dev-only-typecheck.md)). Asked by the user on 2026-12-08, "if possible": it is possible with Node 24's type stripping (checked on 24.23.0, see ADR-0018).

## Non-goals
- A build step, or emitted JavaScript.
- TypeScript on hosts or in VMs: no `npm install`, no `node_modules`.
- Converting the entry scripts `ops/*.mjs`, the gate `ops/gate/git-gate.mjs`, the hook `ops/hooks/pre-receive.mjs`, or `kit/` (TS-D2 to TS-D4).
- A linter or formatter. They would be new dependencies, not asked for.
- Rewriting code while converting it. A slice adds types and changes only what the types need.

## Requirements
- TS-R1: `package.json` (private, `"type": "module"`) has `typescript` as its only dev dependency, pinned to an exact version, with the lockfile committed. TS-Q1 may add `@types/node`. Nothing reads `package.json` at run time, and `node_modules/` is ignored by git.
- TS-R2: `tsconfig.json` sets `strict`, `noEmit`, `erasableSyntaxOnly`, `verbatimModuleSyntax`, `allowImportingTsExtensions`, `module`/`moduleResolution` `nodenext`, and a `target` and `lib` Node 24 supports. It includes the converted folders only. `npx tsc` passes on `main` after each slice.
- TS-R3: a CI job `typecheck` runs `npm ci` and `npx tsc` on every PR and on `main`. Its actions are pinned by SHA, like the other jobs, and its Node is `config/defaults.json`'s `node.version`. `.mergify.yml` adds `check-success = typecheck` to the merge protection.
- TS-R4: a converted module is renamed with `git mv` (history kept), its imports name `.ts` files, and its JSDoc types become TypeScript types (the prose stays). Its test is converted in the same slice: `*.test.ts`, `*.integration.ts`, `*.testhost.ts`. `node --test` finds the unit tests with no pattern given.
- TS-R5: on a host or in a VM, every converted module runs with the factory's Node and nothing installed. The test host checks this from a clone with no `node_modules`: the host-copy chain imports a converted module through an entry script.
- TS-R6: the checks that scan file names keep working on `.ts`. These are WS-R2's lint (`layout.test`), the test-name rules in AGENTS.md, and the integration and test-host commands, which take `{mjs,ts}`.
- TS-R7: AGENTS.md's Checks (a typecheck: `npm ci` once, then `npx tsc`), `docs/conventions.md` (types instead of JSDoc types, erasable syntax only, `import type`) and `docs/architecture.md` (what is TypeScript and what stays `.mjs`, and why) are updated in the first slice.

## Constraints
- ADR-0002 on the host: built-in modules only at run time. ADR-0004: the factory's own pinned Node.
- Node's type stripping: no `enum`, no `namespace`, no parameter properties, no `.ts` under `node_modules`.
- ADR-0017: merge commits, so each rename stays in `main`'s history.
- The open stacks (WS, PRM, PRN, VM and others, around 30 branches) change many files in `ops/lib/`. A rename on `main` makes each of them conflict.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| TS-Q1 | **Parked, a dependency.** `tsc` in strict mode needs the declarations of Node's built-in modules (`node:fs`, `node:child_process`…), which come from `@types/node`, a second dev-only package. Approve it? | Recommended: yes, dev-only, pinned to Node 24's declarations (`@types/node@24.x`, exact). Alternative: hand-written declarations for the built-ins the code uses (a file to maintain and keep right, never checked against Node). | Without it, TS-S1 can't make `tsc` pass on any module that imports a built-in. Every slice waits. | | |
| TS-Q2 | Convert the entry scripts `ops/*.mjs` too? | No: their names are contracts (systemd units, sudoers wrappers, docs, the user's commands). They keep `.mjs` and import the `.ts` library. | Entry scripts stay unchecked, but they are thin. Converting them later is a contract change of its own. | | |
| TS-Q3 | Convert `kit/` and `skills/`? | No for `kit/`: it is a payload, installed into the user's dotfiles and run by other tools. `skills/` is left for later: its scripts run in VMs, where the pinned Node also strips types. | The kit stays unchecked. | | |
| TS-Q4 | When do the conversions start? | TS-S1 (the tooling and one module no open branch changes) now. Each conversion slice only once the open stacks that change its files are merged (TS-D5). | Started earlier, every open branch touching a renamed file conflicts. | | |

## Decisions
- TS-D1 (by: user, 2026-12-08): TypeScript as a dev-only dependency, with `package.json` and the lockfile; CI and developers only, never on a host. ADR: [ADR-0018](../adr/0018-typescript-dev-only-typecheck.md) (proposed).
- TS-D2 (by: agent, to confirm, TS-Q2): the entry scripts keep `.mjs`. Why: their paths are contracts. ADR: ADR-0018.
- TS-D3 (by: user, 2026-12-08): the gate hook stays one standalone file. By the agent: so does `ops/gate/git-gate.mjs`, the forced command. Both stay `.mjs`: the hook is installed without an extension, and Node strips types only from `.ts` files. ADR: ADR-0018.
- TS-D4 (by: agent, to confirm, TS-Q3): `kit/` stays JavaScript, and `skills/` is left for later. ADR: none.
- TS-D5 (by: agent, to confirm, TS-Q4): a conversion slice starts from `main` only once no open branch changes its files. Why: a rename plus added types conflicts with every such branch. Merge commits keep both sides, but each conflict is resolved by hand. ADR: none.
- TS-D6 (by: agent): `"type": "module"` in `package.json`. Why: without it, Node warns on every `.ts` file and parses each one twice (checked on 24.23.0). ADR: none.
- TS-D7 (by: agent): TS-S1 converts one small module that no open branch changes, so that `tsc` has an input and the whole path (CI, `node --test`, the test host) is proven on a real file. The candidate is `ops/lib/commit-title.mjs` and its test (no open branch changed them on 2026-12-08), rechecked when the slice starts. ADR: none.

## Rejected alternatives
- JSDoc and `checkJs`, with no conversion: rejected because the user asked for TypeScript (ADR-0018).
- A build step that emits JavaScript: rejected because a host must run the reviewed files as cloned (ADR-0018).
- One big conversion PR: rejected because it can't be reviewed and conflicts with every open branch.

## Slices
| ID | What | Requirements | Safe on main | Status |
|---|---|---|---|---|
| TS-S1 | The tooling: `package.json`, the lockfile, `tsconfig.json`, `.gitignore`, the CI job `typecheck` and its merge protection, the docs (TS-R7), and one module converted (TS-D7) | TS-R1–R7 | Usable alone: one module changes extension, and the host runs it as before | todo (**waits for TS-Q1**) |
| TS-S2 | The pure config and layout modules (`config`, `layout`, `paths`, the units and step tables), and their tests | TS-R4–R6 | Usable alone | todo (TS-D5) |
| TS-S3 | The pure plan modules (`*-plan.mjs`), one area per slice: VM and image; workspaces and migration; PR and meeting; pruning | TS-R4–R6 | Usable alone, each | todo (TS-D5) |
| TS-S4 | The I/O modules of `ops/lib/` (libvirt, git, ssh, the hourly copy…), one area per slice, with their integration and test-host files | TS-R4–R6 | Usable alone, each; the test host runs the chain | todo (TS-D5) |

## Slicing rationale
- **Tooling first, with one real module.** CI, the merge protection and the docs land together, and are proven on a file instead of an empty project.
- **Then from the leaves of the import graph up:** pure modules before the I/O modules that import them, so each slice types against what is already typed.
- **One area per slice,** so a review stays small and each slice waits only for the open stack that touches its own files.
- **Every slice is usable alone:** a host runs the renamed files the same way, and nothing is behind a flag.

## Closing
