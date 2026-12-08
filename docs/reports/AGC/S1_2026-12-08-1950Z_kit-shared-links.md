# feat(kit): install the shared instructions and skills once, linked from each tool, with model and effort per agent

- **Task ID:** 2026-12-08-1950Z_kit-shared-links
- **Spec / slice:** `docs/specs/AGC-vm-agent-config.md`, slice AGC-S1
- **Ticket:** none
- **PR:** base: `docs/vm-agents-spec`
- **Feature flag:** none

## Decisions made during the work
- **Where moved-aside things go:** to `~/.agent-workflow/backups/<stamp>/<path from home>`, not to `<path>.bak-<stamp>` as AGC-R1 says.
  - **Why:** a skill folder kept as `~/.claude/skills/slice.bak-<stamp>/` still holds a `SKILL.md`, and Claude Code loads every folder there. The kept copy would come back as a second `slice` skill.
  - **Unchanged:** agent files and the other owned files keep the `.bak` rule. Those backups end in `.bak-…`, not `.md`, so no tool loads them.
  - **Recorded:** in the spec as AGC-D6.
- **The Antigravity note:** it is printed once per Antigravity install, whatever the agents declare. A per-agent note is added when an agent has an `antigravity-effort` line. The shipped agents have none, so without the general note the install would say nothing. The goal asks to say so plainly.

## Findings
**The kit and the dotfiles (AGC-Q4).** This compares the kit with the dotfiles copy this dev VM's test host uses (`~/.local/share/nbs-test-host/dotfiles`, commit "dotfiles of the nbs dev VM"). It isn't necessarily the user's current dotfiles, which the factory never reads.
- **Only in the dotfiles:** the `restack` skill. It serves stacks merged by squash; this factory merges with merge commits (ADR-0017), so the kit doesn't ship it.
- **Newer in the kit:**
  - `AGENTS.md` has the "Running git" section and the push rule after a PR is open;
  - `workflow-rules.md` has the same push rule;
  - the templates of the feature and slice skills say "Required" where the dotfiles say "Optional".
- **The same in both:** `conventions.md`, the `check`, `review` and `setup-project` skills, and the four agents' bodies.

Nothing in the dotfiles copy is newer than the kit, apart from `restack`.

## Open points
- The values in `core/agents/*.md` are to confirm (AGC-Q5).
- On Windows, junctions and the copied instructions file aren't tested: no Windows machine here. The choice is checked only through `linkAction`'s unit test.
