# ADR-0018: The factory's library code is TypeScript, type-checked in CI only; hosts run it with Node's type stripping

- **Status:** proposed
- **Date:** 2026-12-08
- **Related:** amends [ADR-0002](0002-node-built-in-modules-only.md) (its rule holds on hosts); ADR-0004 (the factory's own Node); spec [TS](../specs/TS-typescript.md); TS-D1 to TS-D10

## Context
The user wants the code in TypeScript (2026-12-08). ADR-0002 keeps npm off the host: no `npm install`, no supply-chain exposure in the most privileged part of the system, and a clone plus `node` is enough to run any script. Its consequence was no typecheck at all: types live in JSDoc comments that nothing checks.

Node 24, the version the factory pins and installs on hosts and in VMs (`config/defaults.json`, `node.version`, ADR-0004), runs `.ts` files itself by stripping the types. Checked on 24.23.0:
- no flag and no warning when `package.json` says `"type": "module"`;
- an `.mjs` file can import a `.ts` file;
- `node --test` finds `*.test.ts`;
- syntax that needs a transform, such as an `enum`, is refused;
- a `.ts` file under `node_modules` is refused.

Checking the types needs the TypeScript compiler, an npm package.

## Decision
- **TypeScript is a dev-only dependency**, approved by the user: it is in `package.json` and the lockfile, and is used by CI and developers only.
  - `tsc` checks and never emits (`noEmit`).
  - The code uses only syntax Node can strip (`erasableSyntaxOnly`, `verbatimModuleSyntax`).
  - Imports name the `.ts` file, the same as today's `.mjs` imports.
- **On a host, ADR-0002's rule still holds:**
  - no `npm install`, and no `node_modules`;
  - the scripts import only Node's built-in modules and the repo's own files;
  - `node` runs the `.ts` files directly.

  A runtime npm dependency still needs the user's approval and a new ADR.
  Node reads `package.json` only for its `"type": "module"`. So it sits wherever the converted code runs: the clone, and the hourly engine copy, which carries it (TS-D9).
  The minimum Node is one that strips types: the factory's pinned 24.x, and for the first `install-host`, the user's own Node (ADR-0004). The install steps state that minimum. An older Node stops with its own loader error before any code runs (TS-D10).
- **Not every file is converted:**
  - **The entry scripts keep their `.mjs` names.** These are `ops/*.mjs`, and those names are contracts: systemd units, sudoers wrappers, the docs, the user's commands. They import the converted library.
  - **The gate and the hook stay one standalone `.mjs` file each.** These are `ops/gate/git-gate.mjs` and `ops/hooks/pre-receive.mjs`. The hook is installed without an extension, and Node strips types only from a `.ts` file.
  - **`kit/` stays JavaScript.** It is a payload, installed into other tools and dotfiles.
- **A CI job `typecheck`** (`npm ci --ignore-scripts`, then `npm run typecheck`: the local `tsc`, never `npx tsc`, which without the install would fetch an unrelated package; TS-D11) is a merge protection, next to `unit-tests`.
  - `tsc` allows a `.ts` file to import a file that stays `.mjs`, without checking that file (`allowJs`, no `checkJs`).
  - Every CI job that runs the repo's code uses the pinned Node.

## Alternatives considered
- **JSDoc types checked by `tsc --checkJs`, no conversion:** no new syntax, and the same tooling cost (`typescript` in CI). Rejected because the user asked for TypeScript, and JSDoc types are wordier and weaker (casts, generics).
- **Compile to JavaScript and run the output on hosts:** any TypeScript syntax would be allowed, but there would be a build step before every host run, and the code that runs would not be the code that was reviewed. Rejected: the user must be able to run a clone as is.
- **Install TypeScript on hosts too:** that is the npm step ADR-0002 keeps off the host, for no runtime gain.
- **Convert the entry scripts too:** that would rename contracts (units, sudoers, docs). Left for a later decision (TS-Q2).

## Consequences
- Types are checked on every PR: errors in config parsing, plans and facts show up before review.
- The repo gains `package.json`, `package-lock.json` and `tsconfig.json`, and developers run `npm ci` once. A host clone never does, and `node_modules` stays out of git.
- A change to `package.json` changes the engine copy's digest, so the host gets a new engine folder.
- Node must keep type stripping. The factory pins its Node, so an upgrade is checked like any other.
- TypeScript features that need a transform (`enum`, `namespace`, parameter properties) are not available.
- The type check needs Node's type declarations (`@types/node`), a second dev-only package. It waits for the user's approval (TS-Q1).
- While branches of the open stacks change `ops/lib/*.mjs`, renaming those files would make every one of them conflict. The conversion follows the merges (TS-D5).
