# <CODE>: <Feature name>

<!--
Optional document. If you write one, use this format (see CONTRIBUTING.md).
CODE: 2–5 uppercase letters, unique in this project (e.g. RFD for refund-limits).
File: docs/specs/<CODE>-<feature-slug>.md
IDs: <CODE>-R1 requirements · <CODE>-D1 decisions · <CODE>-Q1 open questions · <CODE>-S1 slices.
Never renumber or reuse an ID. A dropped requirement stays, marked ~~struck~~ with "(removed: <reason>)".
Tests reference requirement IDs in their name, e.g. it("RFD-R1: rejects over-refund").
-->

Scope: <short lowercase name used in PR titles, e.g. scheduler>
Status: draft | spec approved | slices in progress | done

## Goal

## Non-goals

## Requirements
- <CODE>-R1:

## Constraints

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| <CODE>-Q1 | | | | | |

## Decisions
<!-- By: me (the human) or agent -->
<!-- Decisions taken later, during a slice, are added here too, with their origin ("from S2 report"). -->
- <CODE>-D1 (by: <me|agent>): <decision>. Why: <reason>. ADR: <ADR-0007 / none>

## Rejected alternatives
- <option>: rejected because <reason>

## Slices
<!-- Thin end-to-end pieces of behavior, one PR each, in order.
     Safe on main: "usable alone" or "behind flag".
     Status: todo · tests approved · in review · merged -->
Feature flag: <name / none> — cleanup after validation in production: <ticket / pending>

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| <CODE>-S1 | | <CODE>-R1 | | | <link / none> | todo |

### Slicing rationale
Why the feature is cut this way, and how each slice keeps main working.

## Contracts
<!-- links to schema, migration, types, stubs; note which slice introduced each -->

## Test plan
<!-- Level: unit (domain logic, parsers) · integration (adapters vs real dependencies) · e2e (main user flows) -->
| Requirement | Level(s) | Tests |
|---|---|---|
| <CODE>-R1 | | |

## Closing
<!-- When the last slice is merged: date, flag removal status, lessons learned. -->
