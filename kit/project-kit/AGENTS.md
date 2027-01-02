# <Project name>

<!-- Shared, committed. Facts about this project for anyone, human or coding agent.
     Read by Codex, Antigravity, Mistral Vibe and most agents; Claude Code reads it through CLAUDE.md (@AGENTS.md). -->

## How we work
- Rules for everyone (branches, PRs, document formats): `CONTRIBUTING.md`
- Coding conventions: `docs/conventions.md` (takes precedence over any personal conventions file)
- Specs: `docs/specs/`, template `docs/specs/_template.md`
- Reports: `docs/reports/`, template `docs/reports/_report-template.md` (only when a PR adds thinking not in the code or the spec)
- Architecture decisions: `docs/adr/`, template `docs/adr/_template.md`

## Checks
### Fast: run after every change
- Format: `npm run format`
- Lint: `npm run lint`
- Typecheck: `npm run typecheck`
- Architecture: `npm run check:arch`
- Tests related to changed files: `<e.g. npx vitest related <files> --run>`

### Tests
- Unit: `npm run test:unit`
- Integration: `npm run test:int` (prerequisite: `<e.g. docker compose up -d db>`)
- E2E: `npm run test:e2e` (prerequisite: `<e.g. app running on :3000>`)
- Coverage: `npm run test:coverage`
- Base branch: `main`
- CI runs the full suite on PRs: `<yes / no>`
- Documents that are built or tested: `<none, or e.g. docs/api/** (generated pages), README.md (its examples run as tests)>`. The factory's director gives a branch that changes only documents (`docs/`, `.md`, `.txt`) the light check alone: when some are built or tested, leave them out of `documentPaths` in the director's settings, or set it to `[]`.

## Patterns
- Architecture rules: `docs/architecture.md`
- Glossary: `docs/glossary.md`
- Reference modules to copy patterns from:
  - New endpoint: `<path>`
  - New feature module: `<path>`

## Contracts
- DB schema / migrations: `<path>`
- API schema: `<path>`
