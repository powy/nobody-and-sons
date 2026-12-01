# ADR-0001: `docs/design.md` is the starting state; new decisions are ADRs

- **Status:** accepted
- **Date:** 2026-12-01
- **Related:** `docs/design.md`, `docs/todo.md`

## Context
The factory was designed in November 2026 before any code existed. Every decision of that phase, with its reason, is in `docs/design.md`, organised by topic. The project kit is now installed in this repo, and its standard records decisions that matter beyond one feature as ADRs, which are never rewritten. Two places for decisions would drift unless their roles are clear.

## Decision
- `docs/design.md` is the overview and the decisions taken before the build. It is the baseline this ADR series starts from.
- A new decision, or a change to one in `design.md`, is written as an ADR. When it changes `design.md`, the same PR updates `design.md` and links the ADR there, so the overview stays the current truth.
- `design.md` is not split into retroactive ADRs.

## Alternatives considered
- **Convert `design.md` into one ADR per decision:** a lot of rewriting for decisions nobody is questioning, and the overview, which is the useful view, would be lost.
- **Keep everything in `design.md`, no ADRs:** the reason for a change disappears when the text is edited; the kit's ADR format exists to keep it.

## Consequences
- `design.md` stays readable as one document; its history of changes is in the ADRs that it links.
- Each PR that changes a design decision carries two edits (ADR and `design.md`), which reviewers check together.
