# feat(kit): install the shared instructions and skills once, linked from each tool, with model and effort per agent

- **Task ID:** 2026-12-08-1950Z_kit-shared-links
- **Spec / slice:** `docs/specs/AGC-vm-agent-config.md`, slice AGC-S1
- **Ticket:** none
- **PR:** base: `docs/vm-agents-spec`
- **Feature flag:** none

## Decisions made during the work
- **Where moved-aside things go:** to `~/.agent-workflow/backups/<stamp>/<path from home>`; the draft AGC-R1 said `<path>.bak-<stamp>`, changed and recorded as AGC-D6.
  - **Why:** a skill folder kept as `~/.claude/skills/slice.bak-<stamp>/` still holds a `SKILL.md`, and Claude Code loads every folder there. The kept copy would come back as a second `slice` skill.
  - **Unchanged:** agent files and the other owned files keep the `.bak` rule. Those backups end in `.bak-…`, not `.md`, so no tool loads them.
  - **Recorded:** in the spec as AGC-D6.
- **The Antigravity note:** it is printed once per Antigravity install, whatever the agents declare. A per-agent note is added when an agent has an `antigravity-effort` line. The shipped agents have none, so without the general note the install would say nothing. The goal asks to say so plainly.

- **After the reviews:** removed skills are moved aside (AGC-D7); every link and move is planned first, a move across filesystems stops the run with nothing changed, each move is recorded in `moved.txt`, and the report is printed even on a failure (AGC-D8). Home is made absolute (a relative `--home` made every link dangle). A link counts as right when its target is the same place written another way (Windows prefix, trailing separator, case). A tool folder already linked into `~/.agent-workflow` is left alone (it would have become a self-link and moved the shared skills away). On Windows the instructions file is copied from the kit itself (a dry run read a file not yet written), and a link there is moved aside instead of written through. Descriptions are quoted in YAML; a BOM or CRLF reads as LF. Backup names never collide (`-1`, `-2`), stamps are UTC.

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
- `~/.claude/CLAUDE.md` is now a link: an edit through it (Claude Code's memory) changes the shared instructions of every tool, and the next install puts the kit's version back (the edit kept as `.bak`). The install's next steps say so. A dotfiles manager that writes that file will put a file back each time.
- The values in `core/agents/*.md` are to confirm (AGC-Q5).
- On Windows, junctions and the copied instructions file aren't tested: no Windows machine here. The choice is checked only through `linkAction`'s unit test.
