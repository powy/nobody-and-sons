# Reports

A report keeps the thinking behind a PR that isn't in the code or the spec: decisions taken during the work, approaches abandoned, what debugging revealed. A PR with such reasoning has a report; a PR with nothing to add has none. Format rules in `CONTRIBUTING.md`.

```
RFD/S1_<task ID>.md      ← report of slice S1 of the RFD feature (spec: docs/specs/RFD-….md)
<task ID>.md             ← report of a standalone task
```

Task IDs: UTC date-time + ticket number (or `none`) + short summary, e.g. `2026-11-02-0442Z_12_full-refund` or `2026-11-02-0442Z_none_fix-rounding`, so reports sort chronologically.

Find everything about a requirement: `git grep RFD-R1`. About a decision: `git grep RFD-D3`.
