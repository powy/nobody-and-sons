# ADR-0012: The number and times of the meetings are a setting

- **Status:** superseded by [ADR-0016](0016-continuous-review.md) (accepted by the user, 2026-12-09)
- **Date:** 2026-12-04
- **Related:** changes `design.md` ("Goal": twice a day; "Rhythm and quota": meetings at 9:00 and 19:00); ADR-0011 (the review interface, for visits between meetings)

## Context
The design fixed two meetings a day, at 9:00 and 19:00. These were an example of a rhythm, not a requirement: depending on the period and the projects, the user may want one meeting a day, or four.

## Decision
- The meetings are a list of times in the configuration, from one to several a day. Default: **9:00 and 18:00**.
- Everything that depends on the rhythm reads that list: the snapshot and report of each meeting, postponing, and the director's planning ("at least one day of work queued", the gap with `main`).
- Which config file holds it (host, or per project) is settled with the director's spec, the first code that reads it.

## Alternatives considered
- **Keep two fixed meetings:** simplest, but forces a rhythm the user doesn't always want.
- **No fixed times, meetings only on demand:** the director then has no moment to prepare its report and snapshot for.

## Consequences
- "Twice a day" in the docs becomes "at each meeting (twice a day by default)".
- The rules tied to half a day (the gap with `main`, `design.md` "Slices") follow the actual interval between meetings.
- The user can still come between meetings through the review interface (ADR-0011).
