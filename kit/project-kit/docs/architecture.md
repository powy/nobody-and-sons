# Architecture

<!-- Fill in for this project. Keep it short: the rules that matter, and where they're enforced. -->

## Layers
| Layer | Folder | May depend on |
|---|---|---|
| Domain (pure business logic) | `src/domain/` | nothing outside the domain |
| Adapters (database, external APIs, HTTP) | `src/infra/`, `src/api/` | domain |
| UI | `src/ui/` | domain, API client |

## Rules
- The domain never imports infrastructure. It defines interfaces (ports) that adapters implement.
- External input is parsed at the boundary into typed domain objects (`docs/conventions.md`, rule 1).
- Features import each other only through their public `index` file.

## Enforcement
<!-- e.g. dependency-cruiser config in .dependency-cruiser.cjs, run by `npm run check:arch` and in CI. -->

## Reference modules
<!-- The cleanest example of each pattern, to copy from. Same list as in AGENTS.md. -->
