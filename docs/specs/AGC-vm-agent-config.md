# AGC: VMs get the factory's agent configuration, not the user's dotfiles

Scope: vm-agents
Status: draft

## Goal
A project VM's agents run under rules the factory owns and tests, never under whatever the user's personal dotfiles hold that day. The image and `provision-vm` install the agent configuration from this repo's `kit/agent-setup/`: the shared rules, the skills, the review agents, env-guard, and the VM's settings (no prompts, home trusted, no folder restriction, unattended instructions). The tools the agents need come from a list the factory owns. The user's dotfiles become optional: whoever wants them in a VM copies them by hand. Each agent role runs with a set model and effort, enforced by the files `install.mjs` writes and by the director loop's command line, never by the model's own choice.

Goal 5c of the director run (user, 2026-12-08 and 2026-12-09). It settles the `docs/todo.md` open point "the VM install should not depend on the user's personal dotfiles" and replaces the item "Factory overlay of the agent configuration: the dotfiles are the source of truth". It revisits IMG-R9, IMG-D4 and IMG-Q6 (ADR-0019, proposed).

## Non-goals
- **The user's own machines:** `install.mjs` is aligned with their layout (AGC-R1), but the factory never runs it there, and never reads or changes the user's dotfiles.
- **A per-project choice of agent rules or tools:** every VM gets the same configuration. A project's own tools still come from its `mise.toml` (VM-R9).
- **Model and effort for Antigravity's subagents beyond the model tier:** Antigravity has no per-subagent effort setting (AGC-R4).
- **Updating Claude Code or Codex in a running VM:** a new image (IMG-R14) or the tool's own updater, unchanged.
- **The director's own folder and goals:** unchanged (DIR spec).

## Requirements
- AGC-R1: **`install.mjs` installs once, links from each tool.** The shared instructions (`AGENTS.md`, `conventions.md`, `workflow-rules.md`), the skills and the agents' sources live once in `~/.agent-workflow/`. Each tool's folder links to them: `~/.claude/CLAUDE.md`, `~/.claude/skills/<skill>`, Codex's `AGENTS.md` and `~/.agents/skills/<skill>`, Antigravity's `AGENTS.md` and skills folder. The agents' files are generated per tool, because each tool has its own format. A link already pointing at the right place is left alone. A file or another link in the way is moved aside with the kit's existing `.bak-<stamp>` rule, never deleted. `--dry-run` lists every change.
- AGC-R2: **Model and effort per role, declared once.** Each `core/agents/<name>.md` declares `<tool>-model` and `<tool>-effort` lines (`claude-effort`, `codex-effort`). `install.mjs` writes them in each tool's format: Claude Code's `model:` and `effort:` frontmatter, Codex's `model` and `model_reasoning_effort`. An agent without a line for a tool inherits that tool's default, as today.
- AGC-R3: **The values (to confirm, AGC-Q5):**

  | Agent | Claude Code | Codex | Antigravity |
  |---|---|---|---|
  | `reviewer-correctness` | `opus`, high | `gpt-6.2-sol`, medium | `pro` |
  | `reviewer-risk` | `opus`, high | `gpt-6.2-sol`, high | `pro` |
  | `arbiter` | `opus`, high | `gpt-6.2-astra`, low | `pro` |
  | `reviewer-design` | `sonnet`, medium | `gpt-6.2-sol`, low | `flash` |

- AGC-R4: **Antigravity:** `install.mjs` writes its model tier and ignores any `antigravity-effort` line, saying so in its output, because Antigravity has no per-subagent effort.
- AGC-R5: **`CLAUDE_CODE_EFFORT_LEVEL` is never set** by the kit, the image, `provision-vm` or the director: it overrides every agent's own effort. The image's checks fail if it is set in the managed settings, the user settings or the agent's login environment.
- AGC-R6: **The VM profile: `install.mjs --vm`.** It installs the same shared files and agents, plus what only a VM has:
  - settings with no `permissions.ask` and no `blockReadsOutsideWorkingDirectories` (IMG-R13, IMG-R15), with the kit's hooks (env-guard, session-log);
  - unattended instructions: the shared `AGENTS.md`'s "When to stop" and "Commits and PRs" replaced by the autonomy rules of `docs/design.md` (never wait for the user; park instead; commit on branches, never push);
  - the director skill.

  The factory's root-owned layer is unchanged: managed settings (IMG-R12), the director launcher, and the home trust where IMG-R19 is merged.
- AGC-R7: **The image installs the factory's configuration, not the dotfiles.**
  - **Agent configuration:** the build runs `install.mjs --vm` for Claude Code and Codex, from the kit at the engine's commit, and no longer unpacks or applies a dotfiles archive (no chezmoi).
  - **Tools:** the agent's tools come from a factory-owned list, pinned, and checksum-checked where the vendor publishes a checksum:
    - apt: the CLI tools of the dotfiles' `common` profile that agents use (git, tmux, ripgrep, fd-find, jq, curl, wget, rsync, zip, unzip, 7zip, tree, shellcheck, shfmt, entr, lsof, dnsutils, openssh-client);
    - mise, with uv;
    - Claude Code and Codex.

    Left out: `gh` (VMs hold no GitHub credential) and the shell niceties (starship, atuin, zoxide, eza, yazi, lazygit, fastfetch, btop, dust, neovim). A user who wants them copies their dotfiles by hand.
  - **Manifest:** the image's manifest records the kit's digest instead of the dotfiles' commit. An image is reused only while the kit and the image sources are unchanged.
- AGC-R8: **`provision-vm` brings a VM to the kit** on every run, existing VMs included.
  - **How:** it copies the kit at the engine's commit into the VM and runs `install.mjs --vm`. A VM already on that kit digest is left alone. A second run plans nothing.
  - **What changes on an existing VM:** the agent files are replaced; a changed file is kept as `.bak-<stamp>`. The tools and shell setup that the dotfiles installed stay, unused by the factory.
  - **IMG-R14 changes:** a changed skill or rule reaches existing VMs at their next `provision-vm`, without a new image.
- AGC-R9: **The director runs each role with its model and effort.**
  - **Where they are set:** the director loop and the interactive launcher (`nbs-director`) pass `--model` and `--effort` on every `claude` command they start.
  - **The values:** they come from the director's `settings.json` (DIR-D9: an unknown key is still refused).
  - **The defaults (to confirm, AGC-Q5):**
    - director sessions (the loop's own, and the roadmap fill): Opus, medium;
    - task (implementer) sessions: Sonnet, medium.
  - **The quota gate's probe** keeps its own fixed model (DIR-D10).
- AGC-R10: **Dotfiles by hand, documented.** A runbook section says how a user copies their dotfiles into a VM by hand, and what to check afterwards so the factory's files stay in charge: the agent files are the kit's links, `install.mjs --vm --dry-run` plans nothing, and no `CLAUDE_CODE_EFFORT_LEVEL` is set.

## Constraints
- Node built-in modules only (ADR-0002). `install.mjs` stays one tool for every machine: the VM profile is an option, not a fork.
- Idempotent, with `--dry-run` (AGENTS.md).
- No credential in the image (IMG-R7). The kit holds none.
- The factory never reads the user's dotfiles once AGC-S3 is merged. `config.dotfilesSource` and DEV-D9's copy become unused. Removing their keys is a contract change, left to the user (AGC-Q7).
- Every change to a VM's agent files goes through files `install.mjs` owns. Files the user created stay their own, with the kit's `.agent-workflow-suggested` rule.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| AGC-Q1 | Which tools does the image install once the dotfiles are gone? | The factory's list of AGC-R7: the `common` CLI tools agents use, mise + uv, Claude Code, Codex. No `gh`, no shell niceties, no Antigravity CLI. | An agent misses a tool it used (one line added to the list and a new image), or a human in the VM misses their shell (dotfiles by hand, AGC-R10). | default (agent) | Cautious: the smallest set that keeps today's agent work running, no tool that touches GitHub. |
| AGC-Q2 | Existing VMs: changed at their next `provision-vm`, or only when re-created from a new image? | At their next `provision-vm` (AGC-R8), with the old files kept as `.bak-<stamp>`. | A VM's agent files could change under a running director session. AGC-S4 therefore stops before changing them while the director's tmux session exists, and says so. | default (agent) | Today `nbs-picaron-website` still has old settings (`docs/todo.md`): waiting for re-creation leaves VMs drifting. |
| AGC-Q3 | Links or copies on the user's machines and in VMs? | Links from each tool's folder into `~/.agent-workflow/` (AGC-R1), as the user's machines do. | Tools that don't follow links (none known) would see no skill. The integration test checks Claude Code and Codex reading through the links. | default (agent) | The goal says so ("instructions and skills once in `~/.agent-workflow/`, linked from each tool's folder"). |
| AGC-Q4 | The kit and the user's dotfiles have drifted (IMG-Q6: three skill templates differ; the dotfiles also hold `restack`). Which content goes into VMs? | The kit, as it is in this repo. The factory reads nothing from the dotfiles. The differences are listed for the user in the AGC-S1 report. | VMs lose a fix the user made only in their dotfiles. The user ports it into the kit at a meeting. | default (agent) | The factory can't judge personal content. `restack` serves squash-merged stacks, while this factory merges with merge commits (ADR-0017). |
| AGC-Q5 | The model and effort values (AGC-R3, AGC-R9). | The goal's values for Claude Code: correctness, risk and arbiter Opus high; design Sonnet medium; director Opus medium; implementer Sonnet medium. The models research's values for Codex and Antigravity. | A role runs on a weaker or costlier setting. One line per agent, or one settings key, to change. | to confirm (user) | Given by the user "to confirm" (goals, 2026-12-09); the research report's evidence. |
| AGC-Q6 | Does the interactive launcher (`nbs-director`) also take the director's model and effort? | Yes, from the same `settings.json`. | The user's interactive meetings run on Opus medium instead of the account default. One flag to drop. | default (agent) | One rule for every director session, whoever starts it. |
| AGC-Q7 | Remove `dotfilesSource` from the config and DEV-D9's dotfiles copy? | Not in this feature. They stay unused, marked "unused since AGC-S3" in `config/README.md`. Removing them is a contract change for the user to decide. | Two stale keys stay until the user decides. | default (agent) | Config keys are a contract (AGENTS.md). |

## Decisions
- AGC-D1 (by: user, 2026-12-08): VMs install the agent rules from `kit/agent-setup/`; the image no longer applies the user's dotfiles; dotfiles become optional, copied by hand. Why: a change to a personal setting on one machine could stop the whole factory (as `blockReadsOutsideWorkingDirectories` did, 2026-12-04). ADR: ADR-0019 (proposed).
- AGC-D2 (by: user, 2026-12-09): model and effort per role are enforced, provider-agnostic: `<tool>-effort` lines next to `<tool>-model` in `core/agents/<name>.md`; the director loop passes `--model` and `--effort` from `settings.json`; `CLAUDE_CODE_EFFORT_LEVEL` is never set. Why: Claude Code's docs (medium for scoped work, high where correctness and edge cases matter); Artificial Analysis (Opus 5.5 high 52 vs medium 48 on its index, about 32 % more output tokens); Zapier (32.0 % vs 28.6 % pass). ADR: none.
- AGC-D3 (by: agent): the VM profile is an option of `install.mjs` (`--vm`), not a second installer. Why: one tool to keep right on every machine; the VM differences are few (settings, two sections of the instructions, the director skill). ADR: none.
- AGC-D4 (by: agent): `provision-vm` installs the kit at the engine's commit, the same tree the image used, never the project's checkout. Why: the VM's agent rules must not be changeable from inside the VM's own repo. ADR: none.

## Rejected alternatives
- **Keep the dotfiles, with a factory overlay** (the old `docs/todo.md` item): rejected by the user (AGC-D1). A personal change still reaches every VM unchecked.
- **A fork of the kit for VMs:** two copies drift, as the kit and the dotfiles did (IMG-Q6).
- **Set the effort through `CLAUDE_CODE_EFFORT_LEVEL`:** it overrides every subagent's frontmatter, so the reviewers would all run at the director's effort.
- **The model in the managed settings:** it applies to every session and agent alike. Per-role values need the command line and the agents' frontmatter.

## Slices
Feature flag: none. Each slice is usable alone. The image and `provision-vm` change only in AGC-S3 and AGC-S4, each checked on the test host before its PR.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| AGC-S1 | `install.mjs`: shared files once in `~/.agent-workflow/`, linked from each tool; `<tool>-effort` lines; the four agents' values; Antigravity's note | AGC-R1–R5 | Usable alone: nothing in the factory runs `install.mjs` yet; the user runs it by hand | | | todo |
| AGC-S2 | `install.mjs --vm`: VM settings, unattended instructions, the director skill | AGC-R6 | Usable alone: an option nothing calls yet | | | todo |
| AGC-S3 | The image: the factory's tool list and `install.mjs --vm`, no dotfiles; the manifest keyed on the kit's digest | AGC-R5, R7 | Usable alone: a new image is a new file; VMs change only when re-created from it | | | todo |
| AGC-S4 | `provision-vm` brings every VM to the kit | AGC-R8 | Usable alone: a VM changes at its next `provision-vm`, with backups | | | todo |
| AGC-S5 | The director loop and launcher pass `--model` and `--effort` from `settings.json` | AGC-R9 | Usable alone: the defaults are the values above | | | todo |
| AGC-S6 | Runbook: dotfiles by hand; `design.md`, IMG and VM specs, `config/README.md` brought in line | AGC-R10 | Docs only | | | todo |

### Slicing rationale
- **The kit first (S1, S2):** it is the content every later slice installs. Its tests run in a scratch home, without a VM.
- **The image (S3) before `provision-vm` (S4):** a fresh VM from the new image is the simplest complete path. S4 then brings existing VMs to the same state, and the test host checks that a VM made from the old image ends up equal to a fresh one.
- **The director's flags (S5) last:** they live in the director's code, which sits on the unmerged `feat/director-*` stack (DIR-S2 to S6). S5 is built on top of that stack, and merges after it.
- **S6:** closes the documents once the behaviour is known.

## Contracts
- `kit/agent-setup/install.mjs`'s command line: `--vm` (AGC-S2). The `<tool>-effort` frontmatter lines (AGC-S1).
- The image's manifest: `kit` (digest) replaces `dotfiles` (AGC-S3).
- The director's `settings.json`: new keys for the director's and the tasks' model and effort (AGC-S5; DIR-D9's unknown-key rule kept).
- `config/defaults.json`: none changed (AGC-Q7).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| AGC-R1, R2, R4 | unit (the install plan as a pure function), integration (a scratch `HOME`: links, `.bak` rule, second run plans nothing) | `kit/agent-setup/tests/` |
| AGC-R3 | unit | each agent's lines read back from the generated files |
| AGC-R5 | unit + test host | the image's checks; no `CLAUDE_CODE_EFFORT_LEVEL` in a provisioned VM's login environment |
| AGC-R6 | unit + integration | `--vm` settings have no `ask` and no read restriction; the instructions' unattended sections |
| AGC-R7 | unit (`base-image-content`), test host (a built image: tools present, no chezmoi state, `install.mjs --vm --dry-run` plans nothing) | `ops/lib/base-image-content.test.mjs`, `host-copy.testhost.mjs` |
| AGC-R8 | unit (`provision-vm-plan`), test host (a VM from the old image brought to the kit, then a second run plans nothing) | `provision-vm-plan.test.mjs`, `host-copy.testhost.mjs` |
| AGC-R9 | unit + integration (the loop's command lines) | `skills/director/` tests |
| AGC-R10 | none (runbook) | |

## Closing
