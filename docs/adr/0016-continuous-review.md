# ADR-0016: Review is continuous, with no fixed meeting time

- **Status:** proposed
- **Date:** 2026-12-08
- **Related:** supersedes [ADR-0012](0012-meeting-times-are-a-setting.md) once accepted; spec decision DIR-D5 ([DIR](../specs/DIR-director.md))

## Context
The design organised the user's work around meetings at set times (ADR-0012: a list of times, default 9:00 and 18:00). In practice the two daily meetings were a temporary rhythm: the director runs were stopped and restarted around them, and work waited for the next slot. The user wants to review whenever they choose.

The meetings also carried three things that must not be lost: the gap with `main` stayed short (half a day of work), specs were approved, and proposals were validated before any code.

## Decision
- No fixed meeting time. Every finished task leaves a review document ready on its branch (DIR-R8); the user reviews and merges whenever they choose.
- The gap with `main` is bounded by a limit on unreviewed work instead of by the meeting interval (DIR-R9).
- A spec waiting for approval blocks only its own slices (DIR-R14).
- Proposals and choices to settle wait in a list for the next review (DIR-R5); nothing is coded from a proposal before the user accepts it.
- The work that prepared a meeting runs after each finished task instead of before a set time.

## Alternatives considered
- **Keep the meeting times as a setting (ADR-0012):** the director keeps a moment to prepare a snapshot, but the work and the review wait for a clock for no reason.
- **Meetings on demand only, with a snapshot taken when asked:** the user waits for the snapshot; a document kept ready per task needs no snapshot.

## Consequences
- `design.md` ("Goal", "Rhythm and quota", "Slices") and ADR-0012 change when this is accepted: "at each meeting" becomes "at each review".
- The director needs the unreviewed-work limit (DIR-R9), or branches pile up while the user is away.
- The meeting preparation job of `docs/todo.md` and spec PRM run per finished task instead of on a schedule.
