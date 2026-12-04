# Nobody & Sons

A family business with nobody in it: coding agents work on my projects around the clock, each project in its own VM, and I review and decide at meetings, twice a day by default.

- Design and decisions: `docs/design.md`
- Build order and open points: `docs/todo.md`
- Instructions for coding agents working on this repo: `AGENTS.md` (Claude Code reads it through `CLAUDE.md`)
- Rules for every change (branches, PRs, formats): `CONTRIBUTING.md`
- My existing method, to adapt: `kit/` (start with `kit/START-HERE.md`)

## Start
Develop in the factory's own VM ([ADR-0007](docs/adr/0007-factory-developed-as-a-project.md)): open Claude Code there, in this repo. On the host, run the scripts in `ops/` yourself, after their `--dry-run`.
