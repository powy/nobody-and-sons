# feat(director): each role's model and effort on every claude it starts

- **Task ID:** AGC-S5
- **Spec / slice:** docs/specs/AGC-vm-agent-config.md (on the AGC stack, `feat/kit-shared-links` and after), slice AGC-S5
- **Ticket:** none
- **PR:** base: `feat/director-concurrent-tasks` (the director stack)
- **Feature flag:** none

## Context
The director's code lives on the unmerged director stack, the AGC spec on the AGC stack: this slice is built on the first and doesn't carry the second. Its row in the AGC spec's Slices table is updated by AGC-S6, on the AGC stack, once the checks below that need the AGC stack are done.

## Decisions made during the work
- Four flat keys in `settings.json`, next to the existing flat ones (DIR-R1), rather than a nested object.
- The tmux launchers can't read JSON: a small helper prints the director role's flags, shell-quoted (a model's `[1m]` would otherwise be a pattern for the shell that runs the typed line).
- A VM whose image predates the helper starts on the account's defaults and says so, rather than refusing to start.
- `nbs-director` asks tmux whether a director runs before it reads the flags: rejoining needs none, so a since-invalid `settings.json` never blocks it.

## Checks by hand (AGC-R13)
- **Done, 2026-12-08, in the factory's dev VM (logged in):** Claude Code 2.1.339; `claude --model sonnet --effort low -p "Reply with the single word OK." --output-format json` answered `OK`, its `modelUsage` naming `claude-sonnet-5-5`. Both flags are accepted; the model is seen to apply. The effort level itself is not visible in the output.
- **Moved to AGC-S6:** the agents' `effort:` field loading, a subagent's model and effort seen to apply, and the pinned Codex accepting the generated agent files. They need the kit's agent files from the AGC stack (AGC-S1, S2) installed in a logged-in VM; this branch has neither. AGC-S6 marks AGC-S5 done only once they are recorded.

## Not done
- The build check that the pinned Claude Code offers `--model` and `--effort` (AGC-R13's first bullet) is in AGC-S3 (`feat/image-kit-agents`), on the AGC stack: merge this slice after it, or a VM image without it could get a Claude Code that refuses `--effort`, and every task would fail on it.
