# Nobody & Sons: software factory

<!-- Shared, committed. Facts about this project for anyone, human or coding agent.
     Read by Codex, Antigravity, Mistral Vibe and most agents; Claude Code reads it through CLAUDE.md (@AGENTS.md). -->

This repo (`nobody-and-sons`, short command `nbs`) is the factory itself: the scripts, skills and configuration that let coding agents work around the clock on my projects, each in its own VM, while I review and decide at meetings (twice a day by default, configurable).

## Read first
- `docs/design.md`: every decision taken so far, with its reason. It is the reference: don't contradict it silently. If something in it looks wrong, say so and propose the change. New decisions become ADRs (`docs/adr/`); ADR-0001 explains how the two fit.
- `docs/todo.md`: the build order and what is still undecided.
- `kit/`: my existing method, to adapt (not rewrite). `kit/agent-setup/` is my multi-tool personal setup (core: AGENTS.md, the feature, slice, check, review skills, the reviewer agents, env-guard, scripts; adapters per tool); `kit/project-kit/` is installed in every project repo. Start with `kit/START-HERE.md`.

## Two copies of the project kit
- **Root files** (`CONTRIBUTING.md`, `docs/conventions.md`, templates, `.github/`): this repo's own standard. They follow this repo's needs.
- **`kit/project-kit/`**: the payload the factory installs into each project. It is the product, not this repo's rules.
- The two are expected to drift. Change each for its own reason; don't sync them by reflex.

## How we work
- Rules for everyone (branches, commits, PRs, document formats): `CONTRIBUTING.md`. PRs are merged with merge commits, so every commit stays in `main`'s history: write each commit message as a permanent record, and never rebase or force-push a pushed branch ([ADR-0017](docs/adr/0017-merge-commits.md)).
- Coding conventions: `docs/conventions.md` (takes precedence over any personal conventions file)
- Specs: `docs/specs/`, template `docs/specs/_template.md`
- Reports: `docs/reports/`, template `docs/reports/_report-template.md` (only when a PR adds thinking not in the code or the spec)
- Architecture decisions: `docs/adr/`, template `docs/adr/_template.md`

### How we build it
- **One step at a time**, in the order of `docs/todo.md`. Finish and verify a step before starting the next.
- **Teach while building.** I want to understand everything (libvirt, systemd, cloud-init, nftables, git hooks): before running a command I haven't seen, say in one line what it does and why. I must be able to rebuild a host without you.
- **Scripts in Node** (`node` is the same command on Linux and Windows), built-in modules only at run time, config in JSON ([ADR-0002](docs/adr/0002-node-built-in-modules-only.md)): no npm dependency without asking. `ops/lib/` is being converted to TypeScript, run by Node's type stripping with nothing installed; the entry scripts `ops/*.mjs` keep their names ([ADR-0018](docs/adr/0018-typescript-dev-only-typecheck.md), `docs/specs/TS-typescript.md`). Idempotent: safe to run twice. Every script that changes the system has `--dry-run`.
- **Functional style by default**, and the conventions in `docs/conventions.md`.
- **This repo is a project of the factory ([ADR-0007](docs/adr/0007-factory-developed-as-a-project.md)):** developed in its own VM, never by a Claude session without prompts on the host. Every change goes through a branch and a PR that I merge; nothing reaches the running factory until I merge it and run it on the host.
- Infrastructure steps of `docs/todo.md` go through the slice skill as standalone tasks; pieces with real requirements (director, hourly service) go through the feature skill first.

## Invariants: never break these
- Agents (VMs) never hold a GitHub credential, a personal key, or a production secret. Test keys only.
- VMs push only to the bare repo on the host, through the `factory` service account, limited to Git (`git-shell`). The `pre-receive` hook accepts only Conventional-Commit branch types and refuses `main`, history rewrites and deletions.
- Only I push to the real GitHub repo and open PRs, under my own account.
- The firewall is on the host, not in the VM (the agent is root in its VM through Docker).
- Raw logs are never deleted or rewritten. The host pulls them from the VMs; VMs never write to the archive.
- Quota rules are enforced by the loop script, never by the model: the model can't act once the quota is empty.

## Host and VMs
- Any Linux host with KVM + libvirt (ADR-0013): check what the system offers (package manager, SSH service, SELinux) instead of assuming Ubuntu.
- VMs: Ubuntu Server LTS, libvirt/KVM + cloud-init, from a base image without any credential. A rebuilt base image is a new file, never an in-place change.
- Inside each VM: the factory's tools (AGC-R7) and the agent configuration from `kit/agent-setup/` (`install.mjs --vm`, brought back by every `provision-vm`, AGC-R8), its env-guard active, Claude Code without permission prompts (IMG-R12); the user's dotfiles only if copied by hand (`docs/runbooks/vm-dotfiles.md`); one shared Python venv per VM (never the global Python, never global npm installs). Agent logs are written to `~/.agent-workflow/logs/<repo>/`: that is the folder the host pulls into the archive.

## Checks
### Fast: run after every change
- Typecheck ([ADR-0018](docs/adr/0018-typescript-dev-only-typecheck.md)): `npm ci` once (dev-only: `typescript` and `@types/node`, never on a host), then `npm run typecheck` (the local `tsc` only; `npx tsc` without the install would fetch an unrelated package). It checks `ops/**/*.ts`. Format and lint: none; keep the existing style by hand.
- Syntax of changed scripts: `node --check <file>`
- Unit tests: `node --test` (Node's built-in runner, default patterns: `*.test.mjs`, `*.test.ts` and the like). Never name an integration test that way.
- Scripts that change the system: run with `--dry-run` and read the plan before any real run.
- The `deny` rules in `.claude/settings.json` are a convenience, not a protection: they block only the Read tool, only inside the repo. Secrets are protected by file permissions on the host and by never being in a VM.

### Tests
- Unit: `node --test` (pure functions: plans, parsers, config)
- Integration: files named `*.integration.mjs` (or `.ts` once converted), outside the runner's default patterns, run explicitly with `node --test "ops/**/*.integration.{mjs,ts}" "skills/**/*.integration.mjs" "kit/**/*.integration.mjs"` on a throwaway test VM or a scratch directory, never on the live host state. Prerequisite noted in each file's header.
- Test host: files named `*.testhost.mjs` (or `.ts`) change the system (host install, firewall, VMs). They run only in the nbs dev VM after `provision-vm` with `testHost`, with `node --test --test-concurrency=1 "ops/**/*.testhost.{mjs,ts}"` (one file at a time: the files share the test pool and its lock), and refuse anywhere without `/etc/nbs/test-host` ([DEV](docs/specs/DEV-test-host-profile.md)). Never on the real host.
- E2E: none yet (the first run by hand, step 5 of `docs/todo.md`, plays that role)
- Coverage: `node --test --experimental-test-coverage`
- Base branch: `main`
- CI on PRs: the unit tests, the typecheck, the commit titles and the PR title, all required to merge. Integration and test-host tests: no (they need a VM).

## Patterns
- Architecture rules: `docs/architecture.md`
- Glossary: `docs/glossary.md`
- Reference modules: see `docs/architecture.md`.

## Contracts
- `ops/` script interfaces: command-line flags and the files they read or write under `/srv/nbs/`
- `config/defaults.json` and `config/hosts/<host>.json`: their keys (documented in `config/README.md`)
- The `pre-receive` hook rules (branch types, refusals)
- Formats read by scripts: feature card header, state files, `index/to-review.md`

## Target layout (fill as we go)
```
ops/        scripts and systemd units (host install, VM provisioning, hourly sync, hooks)
skills/     agent skills, adapted from kit/agent-setup for autonomous work
agents/     reviewer and arbiter agents
config/     defaults.json + hosts/<host>.json (no secrets)
templates/  pre-PR report, meeting report, proposal card, feature card
docs/       design.md, todo.md, adr/, architecture.md, glossary.md
kit/        the kit as distributed by the factory (payload, not this repo's rules)
```
