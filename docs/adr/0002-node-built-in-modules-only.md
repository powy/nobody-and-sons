# ADR-0002: Factory scripts use Node built-in modules only; configuration is JSON

- **Status:** accepted; the location of the host file (`config/hosts/<host>.json`) is superseded by [ADR-0006](0006-instance-repo.md); amended by [ADR-0018](0018-typescript-dev-only-typecheck.md) (TypeScript as a dev-only typecheck, proposed) and by [ADR-0024](0024-interface-may-use-npm-packages.md) (npm packages for the review interface, proposed)
- **Date:** 2026-12-01
- **Related:** ADR-0001, `docs/design.md` ("This repo")

## Context
The factory's scripts run on the host as `factory` and set up VMs: they create accounts, install hooks, move logs and push backups. The user must be able to rebuild a host without an agent. Each npm dependency adds an install step on the host, a lockfile, updates to follow and supply-chain exposure in the most privileged part of the system. The planned configuration (`config/defaults.yaml`, `config/hosts/<host>.yaml`) needs a parser, and Node has none for YAML.

## Decision
- Scripts in this repo use Node's built-in modules only (`node:fs`, `node:child_process`, `node:test`…). Adding an npm dependency needs the user's approval and a new ADR.
- Configuration is JSON: `config/defaults.json` and `config/hosts/<host>.json`, parsed with `JSON.parse` and then into checked values (`docs/conventions.md` rule 1). Explanations of the keys live in `config/README.md`, since JSON has no comments.

## Alternatives considered
- **Built-in modules plus one YAML parser (`yaml`, pinned):** keeps commented config, but brings `package.json`, a lockfile and an `npm install` step on every host for one file format.
- **No rule, decide case by case:** the first convenient dependency sets the precedent without anyone weighing the cost on the host.
- **A hand-written YAML subset parser:** code to maintain and test for no gain over JSON.

## Consequences
- No `npm install` on the host: a clone and `node` are enough to run any script.
- No format, lint or typecheck tooling; those rules are checked in review (`docs/conventions.md`). Amended by ADR-0018: a dev-only typecheck (`package.json`, a lockfile, `tsc` in CI); still nothing installed on a host.
- Config files have no comments; `config/README.md` must be kept in step with the keys.
- Tasks that a library would make easier (YAML, HTTP clients, argument parsing) are written with built-ins or reconsidered in a new ADR.
