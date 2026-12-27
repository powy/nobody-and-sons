# ADR-NNNN: The general review runs Codex unattended, read-only, through one script

- **Status:** proposed (its number is the user's to give)
- **Date:** 2026-12-26
- **Related:** spec `docs/specs/CUT-cut-and-review-once.md` (CUT-R7, CUT-Q17, CUT-D35); makes one exception to [ADR-0019](0019-vm-agent-config-from-the-kit.md) and to AGC-Q8 (`docs/specs/AGC-vm-agent-config.md`)

## Context
- ADR-0019 installs Codex in every VM with the kit's rules, "but not run unattended": no guard of ours watches it there. Its hooks (env-guard) are skipped until someone trusts them, and its configuration is the interactive one (`workspace-write`, `on-request`).
- The general review (CUT-D6, CUT-D8) runs Codex in a director's session, where nobody watches.
- Asking Codex for a read-only sandbox and no question isn't enough. Seen with the pinned version, 0.174.0, a stand-in playing the model:
  - a command that a rule allows runs outside the sandbox, even a read-only one: with the kit's rules, `npm install` ran a package's script, which wrote in the checkout;
  - the MCP servers of a project trusted in Codex's configuration are started outside the sandbox.

## Decision
- `general-review.sh` of the kit may run Codex unattended. Nothing else may: ADR-0019 stands for every other use.
- It runs `codex exec … review` with `sandbox_mode="read-only"`, `approval_policy="never"`, `--ignore-rules` and `--ignore-user-config`. The guard is Codex's own sandbox, with nothing left that lets a command out of it.
- It runs by itself only where Codex is signed in in the VM, and a project's settings can turn it off (CUT-R6, CUT-D31). Until CUT-Q17 is answered and CUT-S6 turns that default on, nothing runs it unless a project's setting asks for it.

## Alternatives considered
- **`codex review`, as in the trial, with the two settings:** it has no option to leave the rules out, so `npm install` escapes.
- **A guard of ours for Codex first** (trusted hooks, an unattended profile): more to build and keep right, for a tool that only has to read. It stays the way to go if Codex is ever to write code unattended.
- **Taking the `allow` rules out of the kit's Codex rules:** it changes the interactive use on every machine, and a project's own rules could bring them back.

## Consequences
- **Easier:** a second model reads every change without being able to change anything, or to reach the network from its commands.
- **Harder:** the options belong to a version of Codex. A change of `codex.version` calls for the same check again: a command that a rule allows must fail to write, and a command that ends well must still show as the event the script looks for.
- **To watch:** read-only isn't private. Codex can read what the agent can read in the VM, and what it reads goes to its vendor. A VM holds no production secret (AGENTS.md, Invariants), but it holds its Claude login and its Codex login: a text in the reviewed branch that steers Codex could make it read them. Accepting this decision accepts that risk, which the Claude sessions of the VM already carry, with the network besides.
