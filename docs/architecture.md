# Architecture

The factory is infrastructure code: Node scripts, systemd units, git hooks, configuration, and the skills and agents that run inside the VMs. Decisions and their reasons: `docs/design.md` and `docs/adr/`.

## Layers
| Part | Folder | May depend on |
|---|---|---|
| Host scripts, units and hooks | `ops/` | `config/`, `templates/` |
| Configuration (no secrets) | `config/` | nothing |
| Templates (reports, cards) | `templates/` | nothing |
| Agent skills, and the director's scripts in the VM (`skills/director/`: `nbs-director`, `director-gate.mjs` and its `lib/`) | `skills/` | `templates/`, `agents/` (by name) |
| Reviewer and arbiter agents | `agents/` | nothing |
| Distributed kit (payload) | `kit/` | nothing in this repo |

## Rules
- `skills/` and `agents/` run inside the VMs; `ops/` runs on the host. Neither imports the other's code: they meet only through files (state, logs, reports) and Git.
- Scripts in `ops/` follow `docs/conventions.md` rule 4: a pure core that computes a plan (what to create, change or skip) from config and the observed state, and a thin shell that reads the state and applies the plan. `--dry-run` prints the plan and stops. This is what makes them testable with `node --test` and safe to run twice.
- Config and state files are parsed once at the script's entry into checked values (`docs/conventions.md` rule 1).
- Secrets never live in the repo: scripts read them from paths outside it, given in `config/hosts/<host>.json`.
- Every host path of the layout (workspaces, mailbox, logs, the instance folder and pool, the factory's state) is built in one module, `ops/lib/layout.mjs`, from the config; no other file builds one by hand. A unit test (`ops/lib/layout.test.mjs`) fails on the layout's names in any other script of `ops/` ([WS-R2](specs/WS-workspaces.md)); test files are not scanned. The gate (`ops/gate/`) is the one exception and is not scanned: installed as a single file, it receives its mailbox's path in its arguments, and still builds the old layout's path from an old-form argument until WS-S6.
- A new `nbs` command goes in a module of its own, `ops/lib/commands/<name>.ts` (the name in lowercase letters and dashes):
  - it exports its declaration (`CommandModule`: usage lines, shape of the command line, options, checks) and is listed in `ops/lib/commands/index.ts`, whose order is the usage text's;
  - it exports `run` (`CommandRun`), which `ops/nbs.mjs` finds by the command's name (`ops/lib/command-run.ts`) and calls with one context; nothing is added to `nbs.mjs`. Example: `ops/lib/commands/correct.ts`;
  - a new option's value, or a new kind of argument, reaches `run` only once `parseCommandLine` (`ops/lib/nbs-plan.mjs`) returns it;
  - `run` imports its I/O modules and `nbs-plan.mjs` inside its body: the pure `nbs-plan.mjs` loads every command module for its declaration, so an import at the top would bring I/O into it, or a cycle.

  The commands without a `run` are still started by `main` in `ops/nbs.mjs`.
- `kit/` is copied as is by the factory. Nothing outside `kit/` imports from it; changes to it are product changes to the kit.

## TypeScript and JavaScript ([ADR-0018](adr/0018-typescript-dev-only-typecheck.md), `docs/specs/TS-typescript.md`)
- **TypeScript (`.ts`):** the modules of `ops/lib/`, converted one area per slice (TS-S2 to S4), with their tests. Node 24 runs them by stripping their types: nothing is installed or built on a host. `npm run typecheck` checks them (dev-only, CI's `typecheck`).
- **Stays `.mjs`:**
  - the entry scripts `ops/*.mjs`: their names are contracts (units, wrappers, docs, the user's commands);
  - the gate hook `ops/hooks/pre-receive.mjs` and the forced command `ops/gate/git-gate.mjs`: installed as standalone files, without the `.ts` extension Node needs to strip types;
  - `ops/lib/codex-sandbox-proof.mjs`: never imported, piped to the Node of a VM (CUT-R8);
  - `kit/` (a payload run by other tools) and, for now, `skills/`.
- A `.ts` module may import a `.mjs` one (`allowJs`, typed by inference, never checked).
- The root `package.json` says `"type": "module"` for the `.ts` files; it travels with the engine copy to `/opt/nbs/` (TS-D9).

## Enforcement
Types: `npm run typecheck` (CI's `typecheck`). The layout scan of `ops/lib/layout.test.mjs` (WS-R2). The rest by review only for now. Add more architecture checks when `ops/` has enough scripts for drift to matter.

## Reference modules
- Plan/apply split for a script that changes the system: `ops/install-host.mjs` (shell: arguments, config, observation, print, apply) with `ops/lib/install-host-plan.mjs` (pure plan, unit-tested) and `ops/lib/host.mjs` (observe and apply helpers shared by the host scripts).
- Config parsing at the edge (`docs/conventions.md` rule 1): `ops/lib/config.mjs`.
- Every path of the layout: `ops/lib/layout.mjs` (WS-R2); the folders and files it names, on the host and in a VM: [layout.md](layout.md).
