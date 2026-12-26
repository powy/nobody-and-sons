# AGC: VMs get the factory's agent configuration, not the user's dotfiles

Scope: vm-agents
Status: approved (2026-12-09: Q5, Q7, Q9 and AGC-D10 answered by the user; the agent's defaults confirmed as built)

## Goal
A project VM's agents run under rules the factory owns and tests, never under whatever the user's personal dotfiles hold that day.
- **The agent configuration:** the image and `provision-vm` install it from this repo's `kit/agent-setup/`: the shared rules, the skills, the review agents, env-guard, and the VM's settings (no prompts, home trusted, no folder restriction, unattended instructions).
- **The tools:** the agents' tools come from a list the factory owns.
- **The user's dotfiles:** optional; whoever wants them in a VM copies them by hand.
- **Model and effort:** each agent role runs with a set model and effort. They are enforced by the files `install.mjs` writes and by the director's command line, never by the model's own choice.

Goal 5c of the director run (user, 2026-12-08 and 2026-12-09). It settles the `docs/todo.md` open point "the VM install should not depend on the user's personal dotfiles", and replaces the item "Factory overlay of the agent configuration: the dotfiles are the source of truth". It revisits IMG-R9, IMG-R14, IMG-D4, IMG-D5, IMG-Q6 and VM-R11 (ADR-0019, proposed).

## Non-goals
- **The user's own machines:** `install.mjs` is aligned with their layout (AGC-R1), but the factory never runs it there, and never reads or changes the user's dotfiles.
- **A per-project choice of agent rules or tools:** every VM gets the same configuration. A project's own runtimes still come from its `mise.toml` (VM-R7).
- **Codex run unattended in a VM:** it is installed and configured with the kit's rules, but the director runs Claude Code only (AGC-Q8).
- **Model and effort for Antigravity's subagents beyond the model tier:** Antigravity has no per-subagent effort setting (AGC-R4).
- **Updating Claude Code or Codex in a running VM:** that still needs a new image, or the tool's own updater.
- **The director's own folder and goals:** unchanged (DIR spec).

## Definitions
- **The kit tree:** the committed state of `kit/agent-setup/` in the host's engine checkout (`git archive HEAD:kit/agent-setup`, as IMG-R9 does for the dotfiles today). Its **digest** is git's tree hash of that folder.
  - **Uncommitted changes** are never installed. `build-base-image` and `provision-vm` print a note when the folder has some.
  - **Version:** the tree may be newer than the one an existing VM's image was built with. AGC-R8 exists to bring such VMs up to date.

## Requirements
- AGC-R1: **`install.mjs` installs once, links from each tool.**
  - **What lives once:** the shared instructions (`AGENTS.md`, `conventions.md`, `workflow-rules.md`), the skills and the agents' sources, in `~/.agent-workflow/`.
  - **What links to them:**
    - Claude Code: `~/.claude/CLAUDE.md` and `~/.claude/skills/<skill>`;
    - Codex: its `AGENTS.md` and `~/.agents/skills/<skill>`;
    - Antigravity: its `AGENTS.md` and skills folder;
    - Vibe and the generic target follow the same rule.
  - **What is generated per tool:** the agents' files, because each tool has its own format.
  - **Existing files:**
    - a link already pointing at the right place is left alone;
    - a file, a folder or another link in the way of a link is moved to `~/.agent-workflow/backups/<stamp>/` (its path from home; `_abs/` for a path outside home), never deleted (AGC-D6). Files the kit replaces in place (agents, settings) keep the `.bak-<stamp>` rule;
    - a skill name the kit doesn't ship (for example the root-owned `~/.claude/skills/director`, AGC-R6) is never touched, unless it is a link into the shared skills for a skill on the kit's list that the kit no longer ships (AGC-D7).
  - **Windows:** folders are linked with junctions, which need no special right. Files are copied, owned by the kit, as today.
  - **`--dry-run`** lists every change.
- AGC-R2: **Model and effort per role, declared once.**
  - **Where:** each `core/agents/<name>.md` declares `<tool>-model` and `<tool>-effort` lines (`claude-effort`, `codex-effort`).
  - **What `install.mjs` writes:** Claude Code's `model:` and `effort:` frontmatter; Codex's `model` and `model_reasoning_effort`.
  - **No line for a tool:** the agent inherits that tool's default, as today.
- AGC-R3: **The values (AGC-Q5, by: user, 2026-12-09: the research's, with every reviewer on high effort in Claude Code):**

  | Agent | Claude Code | Codex | Antigravity |
  |---|---|---|---|
  | `reviewer-correctness` | `opus`, high | `gpt-6.2-sol`, medium | `pro` |
  | `reviewer-risk` | `opus`, high | `gpt-6.2-sol`, high | `pro` |
  | `arbiter` | `opus`, high | `gpt-6.2-astra`, low | `pro` |
  | `reviewer-design` | `sonnet`, high | `gpt-6.2-sol`, low | `flash` |

- AGC-R4: **Antigravity:** `install.mjs` writes its model tier and ignores any `antigravity-effort` line, saying so in its output, because Antigravity has no per-subagent effort.
- AGC-R5: **`CLAUDE_CODE_EFFORT_LEVEL` is never set** by the kit, the image, `provision-vm` or the director: it would override every agent's own effort. The image's checks fail if it is set in the managed settings, the user settings or the agent's login environment.
- AGC-R6: **The VM profile: `install.mjs --vm`.** It installs the same shared files and agents, plus what only a VM has.
  - **It owns the tools' settings files:** `~/.claude/settings.json`, and Codex's `config.toml` and `hooks.json`.
    - Without `--vm` they stay the user's (`.agent-workflow-suggested`).
    - With `--vm` they are replaced, the old file kept as `.bak-<stamp>`.
  - **Claude Code's VM settings:**
    - *kept from the kit's settings:* its hooks (env-guard, session-log), its `allow` rules, and its `model`;
    - *dropped:* `permissions.ask` (IMG-R13), `blockReadsOutsideWorkingDirectories` (IMG-R15), `permissions.deny` (AGC-D12), and `enabledPlugins`.
  - **Codex's VM settings:** the kit's hooks and rules, with its interactive defaults. It is not set up to run unattended (AGC-Q8).
  - **Unattended instructions:** the shared `AGENTS.md`'s "When to stop" and "Commits and PRs" are replaced by the autonomy rules of `docs/design.md` (`core/vm/unattended.md` in the kit): never wait for the user, park instead, commit on branches, never push. The new "When to stop" overrides every other section's instruction to ask the user, wait or stop (Decision log, When stuck, Personal project notes, Python and Node environments); spec approval stays the user's unless the running skill says otherwise (the director's). Codex's `config.toml` is left alone when it has the kit's settings and only what Codex itself writes (trusted projects, its model keys; exact rule in AGC-D9); Claude Code's `settings.json` is owned whole: a setting a session saves there is reset at the next install (kept as .bak). An owned file that is a link is moved aside, never written through (AGC-R1). A home with the VM profile refuses an install without `--vm` (AGC-D9).
  - **Unchanged:** the director skill and launcher, and the managed settings (IMG-R12), stay root-owned and are installed by the image and `provision-vm`, as today. `install.mjs` never touches them.
- AGC-R7: **The image installs the factory's configuration, not the dotfiles.**
  - **Agent configuration:** the build runs `install.mjs --vm` for Claude Code and Codex from the kit tree. It no longer unpacks or applies a dotfiles archive (no chezmoi).
  - **Tools:** the agents' tools come from a factory-owned list, pinned in `config/defaults.json` (AGC-Q9) and checksum-checked where the vendor publishes a checksum:
    - **apt:** the CLI tools of the dotfiles' `common` profile that agents use: git, tmux, ripgrep, fd-find, jq, curl, wget, rsync, zip, unzip, 7zip, tree, shellcheck, shfmt, entr, lsof, dnsutils, openssh-client;
    - **mise:** a pinned release binary, with uv through mise at a pinned version (uv's checksum is checked by mise when it downloads it, not by the factory);
    - **Claude Code:** as today;
    - **Codex:** a pinned release binary into `~/.local/bin`, never a global npm install.
    - **Left out:** `gh` (VMs hold no GitHub credential) and the shell niceties (starship, atuin, zoxide, eza, yazi, lazygit, fastfetch, btop, dust, neovim). A user who wants them copies their dotfiles by hand.
  - **Manifest:** it records the kit tree's digest instead of the dotfiles' commit. An image is reused only while the kit tree and the image sources are unchanged.
- AGC-R8: **`provision-vm` brings a VM to the kit** on every run, existing VMs included.
  - **What it checks:** the VM's actual files, never a stamp. It copies the kit tree into the VM and runs `install.mjs --vm --dry-run`.
    - If that plans nothing, nothing changes, even on a VM whose user copied their dotfiles by hand.
    - Otherwise it runs `install.mjs --vm`. A second run plans nothing.
  - **A running director:** while the director's loop service (`nbs-director@<project>`) or the tmux session of an older VM (`director-<project>`) runs, `provision-vm` changes no agent file. It stops with a message naming the files that would change (the service since VM-D25, 2026-12-15).
  - **What changes on an existing VM:**
    - the agent files and settings are replaced, the old ones kept as `.bak-<stamp>`;
    - the tools and shell setup that the dotfiles installed stay, unused by the factory.
  - **Superseded:**
    - VM-R11's env-guard check and its note ("bring the kit's env-guard into your dotfiles", `provision-vm-plan.mjs`): env-guard now comes from the kit;
    - IMG-D5;
    - IMG-R14: a changed rule or skill now reaches existing VMs at their next `provision-vm`, without a new image.
  - **Unchanged:** the managed settings and VM-R15's trust stay as they are.
  - **Retired with VM-R11's env-guard check:** its `removeBlockReads` step. `~/.claude/settings.json` is the kit's (AGC-R6), so only the kit step changes it, and never while the director runs.
  - **Where the kit is staged:** the agent's `~/.local/share/nbs/agent-kit`, a mirror of the host's `kit/agent-setup` (rsync with `--delete`); the image's root-owned `/opt/nbs/kit` stays as it was built. It is the kit tree as committed (`git archive HEAD:kit/agent-setup`, as for the image): local changes and ignored files in the host's folder are never copied, and a plan note says when there are some. A config file the user keeps (`~/.agent-workflow/config.json` differing from the kit's) stays theirs: once the kit's suggestion is next to it, an install counts it as unchanged, on every machine, so the runs settle.
- AGC-R9: **The director runs each role with its model and effort.**
  - **Where they are set:** the director loop and the interactive launcher (`nbs-director`) pass `--model` and `--effort` on every `claude` command they start.
  - **The values:** they come from the director's `settings.json` (DIR-D9: an unknown key is still refused).
  - **The defaults (AGC-Q5, by: user, 2026-12-09):**
    - director sessions (the loop's own, and the roadmap fill): Opus, high (the research's value; built as medium in AGC-S5, changed by a slice);
    - task (implementer) sessions: Sonnet, medium.
  - **The quota gate's probe** keeps its own fixed model (DIR-D10).
- AGC-R10: **Dotfiles by hand, documented.** A runbook section says how a user copies their dotfiles into a VM by hand. It also says what `provision-vm` will put back (AGC-R8) and how to check the result: `install.mjs --vm --dry-run` plans nothing, and no `CLAUDE_CODE_EFFORT_LEVEL` is set.
- AGC-R11: **The factory's login shell.** Without the dotfiles, the image itself puts the agents' tools on the login PATH, in `/etc/profile.d/nbs-agent.sh`: `~/.local/bin`, and mise's shims (`mise activate --shims`).
  - **Checked on the test host:** `bash -lic 'claude --version && codex --version && mise --version'` works, and a project's mise runtime (VM-R7) is found through the shims.
- AGC-R12: **The home is trusted.** The VM's whole home is trusted in Claude Code's per-user state, as IMG-R19 says on the unmerged branch `feat/image-trust-home` (IMG-S7, the user's VM-R15 decision of 2026-12-08). AGC-S3 builds on that branch, and `provision-vm` keeps VM-R15's marks.
- AGC-R13: **Enforced, checked at the pinned versions.**
  - **In the image build and on the test host:** the pinned Claude Code's help lists `--model` and `--effort`; a missing flag fails the build, so the director never starts sessions that fail. Without a Claude login nothing more can be run (AGC-S3's finding).
  - **In a VM with a Claude login (this nbs dev VM), once, by hand:** the agents' `effort:` field loads and a subagent's model and effort are seen to apply, and the pinned Codex accepts the generated agent files; recorded in the AGC-S5 report and below.
  - **Result (2026-12-08, Claude Code 2.1.339, Codex 0.173.0, done in AGC-S6 because it needs both stacks):** the four generated Claude agent files load (the session lists them, the debug log flags none, and flags an invalid `effort: bogus` in a probe file, so the field is read); a probe subagent with `model: haiku` ran on claude-haiku-5-5. The effort level itself is not visible from outside: its applying can't be seen, only that the field is read and valid. Codex starts with the generated files and its config parses, but checks agent files only in a session, and this VM has no Codex login: that check is open, asked of the user.

## Constraints
- Node built-in modules only (ADR-0002). `install.mjs` stays one tool for every machine: the VM profile is an option, not a fork.
- Idempotent, with `--dry-run` (AGENTS.md).
- No credential in the image (IMG-R7). The kit holds none.
- The factory never reads the user's dotfiles once AGC-S3 is merged. `dotfilesSource`, `chezmoi.*` and DEV-D9's dotfiles copy become unused. Removing them is a contract change, left to the user (AGC-Q7).
- Without `--vm`, files the user created stay theirs (the kit's `.agent-workflow-suggested` rule). With `--vm`, the files listed in AGC-R6 are the kit's.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| AGC-Q1 | Which tools does the image install once the dotfiles are gone? | The factory's list of AGC-R7: the `common` CLI tools agents use, mise + uv, Claude Code, Codex. No `gh`, no shell niceties, no Antigravity CLI. | An agent misses a tool it used: one line added to the list, and a new image. A human in the VM misses their shell: dotfiles by hand (AGC-R10). | default (agent) | Cautious: the smallest set that keeps today's agent work running, with no tool that touches GitHub. |
| AGC-Q2 | Existing VMs: changed at their next `provision-vm`, or only when re-created from a new image? | At their next `provision-vm` (AGC-R8), never while the director runs, with the old files kept as `.bak-<stamp>`. | A VM's agents change between two director runs. The user re-runs the director. | default (agent) | Today `nbs-picaron-website` still has old settings (`docs/todo.md`): waiting for re-creation leaves VMs drifting. |
| AGC-Q3 | Links or copies on the user's machines and in VMs? | Links from each tool's folder into `~/.agent-workflow/` (AGC-R1), as on the user's machines. On Windows: junctions for folders, copies for files. | A tool that doesn't follow links (none known) would see no skill. The integration test checks the links resolve. | default (agent) | The goal says so ("instructions and skills once in `~/.agent-workflow/`, linked from each tool's folder"). |
| AGC-Q4 | The kit and the user's dotfiles have drifted (IMG-Q6: three skill templates differ, and the dotfiles also hold `restack`). Which content goes into VMs? | The kit, as it is in this repo. The factory reads nothing from the dotfiles. The AGC-S1 report lists the differences for the user. | VMs lose a fix the user made only in their dotfiles. The user ports it into the kit at a meeting. | default (agent) | The factory can't judge personal content. `restack` serves squash-merged stacks, and this factory merges with merge commits (ADR-0017). |
| AGC-Q5 | The model and effort values (AGC-R3, AGC-R9). | For Claude Code, the goal's values: correctness, risk and arbiter Opus high; design Sonnet medium; director Opus medium; implementer Sonnet medium. For Codex and Antigravity, the values of the models research report (`docs/reports/2026-12-08-1500Z_models-per-role.md` in the workspace; branch `docs/models-research`). | A role runs on a weaker or costlier setting. Changing it is one line per agent, or one settings key. | **The research's values** (by: user, 2026-12-09): director, correctness and risk reviewers, arbiter on Opus high; implementer Sonnet medium; helpers Haiku; Fable only as an escalation; and **every reviewer on high effort**, `reviewer-design` included (Sonnet, high). Codex and Antigravity as the report | The research report's evidence; the user wants reviews at full effort. Whether Fable is used more depends on the user's plan (Max $100 or $200), not settled |
| AGC-Q6 | Does the interactive launcher (`nbs-director`) also take the director's model and effort? | Yes, from the same `settings.json`. | The user's interactive meetings run on Opus medium instead of the account default. Changing it is one flag to drop. | default (agent) | One rule for every director session, whoever starts it. |
| AGC-Q7 | Remove `dotfilesSource`, `chezmoi.*` and DEV-D9's dotfiles copy? | Not in this feature. They stay unused, marked "unused since AGC-S3" in `config/README.md`. | Stale keys stay until the user decides. | **Remove them** (by: user, 2026-12-09): `dotfiles.source`, `chezmoi.*` and DEV-D9's dotfiles copy, in a slice of their own | The image no longer applies dotfiles (AGC-R7); unused keys only mislead. A contract change the user made |
| AGC-Q8 | Is Codex set up to run unattended in a VM (approval policy, sandbox, hook trust, `AGENT_WORKFLOW_UNATTENDED`)? | No. It is installed with the kit's rules and its interactive defaults, and the director runs Claude Code only. | Codex can't replace Claude Code in a VM until a later feature sets it up. | default (agent) | Cautious: no unattended tool without its own guard check. Today the unattended variable comes only from Claude's managed settings. One exception since 2026-12-26: the kit's `general-review.sh`, read-only (CUT-Q17, CUT-D27). |
| AGC-Q9 | New keys in `config/defaults.json` for the pins: `mise` and `codex` (version and sha256 per platform, the shape of `claudeCode`), and `uv` (version). | Added; no key removed or renamed. | A key shape the user would rather not have. They are added by AGC-S3, so they can be renamed before it merges. | **As built** (by: user, 2026-12-09, with the run's other items to confirm) | Pins live there today (`node`, `claudeCode`, `chezmoi`). Adding keys is a contract change (AGENTS.md), flagged in AGC-S3's PR. |

## Decisions
- AGC-D1 (by: user, 2026-12-08): VMs install the agent rules from `kit/agent-setup/`; the image no longer applies the user's dotfiles; dotfiles become optional, copied by hand. Why: a change to a personal setting on one machine could stop the whole factory (as `blockReadsOutsideWorkingDirectories` did, 2026-12-04). ADR: ADR-0019 (proposed).
- AGC-D2 (by: user, 2026-12-09): model and effort per role are enforced, provider-agnostic: `<tool>-effort` lines next to `<tool>-model` in `core/agents/<name>.md`; the director loop passes `--model` and `--effort` from `settings.json`; `CLAUDE_CODE_EFFORT_LEVEL` is never set (it overrides every agent's effort). Why: the user's, given with the evidence of their research (Claude Code's docs, Artificial Analysis, Zapier); the values stay to confirm (AGC-Q5). ADR: none.
- AGC-D3 (by: agent): the VM profile is an option of `install.mjs` (`--vm`), not a second installer. Why: one tool to keep right on every machine; the VM differences are few (the settings files it owns, two sections of the instructions). ADR: none.
- AGC-D4 (by: agent): `provision-vm` installs the kit tree from the host's engine checkout, which may be newer than the VM's image, and never from the project's checkout. Why: the VM's agent rules must not be changeable from inside the VM's own repo. ADR: none.
- AGC-D5 (by: agent): the director skill and launcher stay root-owned, outside the kit. Why: the kit is the product installed on any machine (AGENTS.md, "Two copies of the project kit"), and the director is part of the factory's VM layer (IMG-R14). ADR: none.

- AGC-D6 (by: agent, from AGC-S1): what `install.mjs` moves out of a link's way goes to `~/.agent-workflow/backups/<stamp>/<path from home>`, not beside it as `.bak-<stamp>`. Why: a skill folder kept inside `~/.claude/skills/` would be loaded again as a second copy of the skill. Other owned files keep the `.bak` rule. ADR: none.

- AGC-D7 (by: agent, from AGC-S1's reviews): a skill the kit installed before (listed in `~/.agent-workflow/skills/.kit-skills`, written at each install) and no longer ships is moved aside at the next install: its shared copy, and every tool's link to it (all known skills folders). Why: otherwise a VM brought to the kit (AGC-R8) still runs a skill the kit dropped. A skill the kit never listed is the user's own and is never moved, even inside `~/.agent-workflow/skills/`; links elsewhere and the director's folder are never touched. ADR: none.
- AGC-D10 (by: agent, from AGC-S3's review; confirmed by the user, 2026-12-09, who sets `git.name` and `git.email`, their noreply address, in their host file, so agent commits carry their name as IMG-Q9 wants; a changed identity needs a new image): **the agents' git identity.** The dotfiles gave it (IMG-Q9: the user's name and noreply address); without them a VM has none and `git commit` fails. The image now writes `~/.gitconfig` from an optional config key `git: {name, email}` (the host file); without it, agents commit as `nbs agent <agent@nbs.invalid>` and the build says so. Why: commits must work, and the factory never reads the dotfiles (AGC-R7); a guess at the user's name would be wrong. Alternatives: per-project identity set by `provision-vm` (the director folder's way); a factory identity always (reverses IMG-Q9). ADR: none.
- AGC-D11 (by: agent, from AGC-S3's review): **the login PATH's order.** `/etc/profile.d/nbs-node.sh` appends the factory's Node instead of prepending it, so mise's shims (`nbs-agent.sh`) come first: a project's own Node wins in its folder, the factory's everywhere else. Checked on the test host with a pinned Node. Why: with the dotfiles, mise was activated last; the factory's Node first would silently run a project's tests on Node 24. Known risk, left to AGC-S4: the kit's hooks run `node` from the PATH, so in a folder that pins an old Node through mise, env-guard runs on that Node, and a crash there is a non-blocking hook error (the command goes ahead). It was the same with the dotfiles. AGC-S4 makes `install.mjs --vm` write the hooks with the factory's Node, `/opt/nbs/node/bin/node` (`FACTORY_NODE`), with a test-host check that env-guard still denies in such a folder. A fixed path, not `process.execPath`: that resolves the `/opt/nbs/node` link to a versioned folder, which a Node update moves (HOST-D5), and ADR-0004 already has factory code call the factory's Node by that path; the `--vm` profile is the factory's only. Not a new flag of `install.mjs`: one more thing for the image and `provision-vm` to keep equal. Alternatives: one profile file with a fixed order. ADR: none.
- AGC-D9 (by: agent, from AGC-S2's review): two exceptions to "with `--vm` the settings files are the kit's, replaced". (1) Codex's `config.toml` counts as current, and is left alone, when it sets each of the kit's keys once to the kit's value and otherwise has only what Codex itself writes: `[projects."…"]` tables (trusted projects) and the `model` and `model_reasoning_effort` keys; anything else (a dotfiles table, a hand change) makes it the kit's again, the old one kept as .bak. (2) A home whose shared `AGENTS.md` carries the VM profile's mark ("You work unattended in a factory VM") refuses an install without `--vm`, nothing changed, and says how to leave the profile. Why: (1) Codex records project trust in that file, and replacing it at every provision would reset it and never let a second run plan nothing; (2) a plain install would bring "stop and ask" back to an agent nobody answers. Alternatives: (1) replace the whole file and document the reset, or merge TOML keys (no parser in Node's built-ins); (2) a warning only. ADR: none.
- AGC-D8 (by: agent, from AGC-S1's review): `install.mjs` plans every link and move before changing anything, and stops with nothing changed when a move would cross filesystems (a rename can't do it). A link found in an owned file's place (AGC-S2) is moved too; if a rename can't (another filesystem), the same link is made in the backups folder and the original link removed, which loses nothing. Each move is recorded in `backups/<stamp>/moved.txt` as it happens, and the report is printed even when a step fails. Why: a run that stops halfway must say what it moved. ADR: none.

- AGC-D12 (by: user, 2026-12-12, from AGC-S7): **no deny rules in a VM.** The kit's `deny` list (`Read(./.env)`, `Read(./.env.*)`, `Read(./secrets/**)`) protects a personal machine's secrets; in a VM it only stopped the agent reading a project's `.env`, which a VM's project needs. The VM's user settings drop it, and, since a deny rule from any settings file wins (the project kit's `.claude/settings.json` has its own), the VM's managed settings (IMG-R12) set `allowManagedPermissionRulesOnly: true`: Claude Code there ignores every user, project and local allow, ask and deny rule; hooks are another key, so env-guard still runs. The user's own machines and the project kit keep their deny lists. Whatever a VM's `.env` holds can now reach the session logs, which are never deleted: one more reason it holds test keys only. Why: the VM is there so the agent works free; it never holds a real secret, only test keys (AGENTS.md invariants), and the walls that matter are outside it (the host's firewall, the gate's `pre-receive` hook, no GitHub credential). The kit's own settings keep the list for the user's machines. ADR: none.

## Rejected alternatives
- **Keep the dotfiles, with a factory overlay** (the old `docs/todo.md` item): rejected by the user (AGC-D1). A personal change still reaches every VM unchecked.
- **A fork of the kit for VMs:** two copies drift, as the kit and the dotfiles did (IMG-Q6).
- **Set the effort through `CLAUDE_CODE_EFFORT_LEVEL`:** it overrides every subagent's frontmatter, so the reviewers would all run at the director's effort.
- **The model in the managed settings:** it applies to every session and agent alike. Per-role values need the command line and the agents' frontmatter.
- **A kit stamp in the VM to decide whether to reinstall:** it hides a hand change (the 2026-12-04 failure). AGC-R8 reads the actual files.

## Slices
Feature flag: none. Each slice is usable alone. The image and `provision-vm` change only in AGC-S3 and AGC-S4, each checked on the test host before its PR.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| AGC-S1 | `install.mjs`: shared files once in `~/.agent-workflow/`, linked from each tool; `<tool>-effort` lines; the four agents' values; Antigravity's note | AGC-R1–R5 | Usable alone: nothing in the factory runs `install.mjs` yet; the user runs it by hand | | `docs/reports/AGC/S1_2026-12-08-1950Z_kit-shared-links.md` | done (`feat/kit-shared-links`) |
| AGC-S2 | `install.mjs --vm`: the settings files it owns, VM settings, unattended instructions | AGC-R6 | Usable alone: an option nothing calls yet | | — (decisions in AGC-D9) | done (`feat/kit-vm-profile`) |
| AGC-S3 | The image: the factory's tool list and login shell, `install.mjs --vm`, no dotfiles; the manifest keyed on the kit tree; the pins' new config keys; the enforcement check at the pinned versions. Built on `feat/image-trust-home` (AGC-R12) | AGC-R5, R7, R11, R12, R13 | Usable alone: a new image is a new file; VMs change only when re-created from it | | — (decisions in AGC-D10, AGC-D11) | done (`feat/image-kit-agents`) |
| AGC-S4 | `provision-vm` brings every VM to the kit, never while the director runs; VM-R11's env-guard note retired; the VM hooks run the factory's Node, not the PATH's (AGC-D11) | AGC-R8 | Usable alone: a VM changes at its next `provision-vm`, with backups | | — (decisions in AGC-R8, AGC-D11) | done (`feat/provision-kit`) |
| AGC-S5 | The director loop and launcher pass `--model` and `--effort` from `settings.json`; the check by hand in a logged-in VM | AGC-R9, R13 | Usable alone: the defaults are the values above | | [report](../reports/AGC/S5_AGC-S5.md), on its branch | done (`feat/director-model-effort`, on the director stack: merges after it and after AGC-S3), except, in AGC-R13's check by hand, Codex's agent files (needs a Codex login) and an effort seen to apply (not observable) |
| AGC-S6 | Runbook: dotfiles by hand. The project's `AGENTS.md` ("Host and VMs"), the IMG and VM specs, and `config/README.md` brought in line | AGC-R10 | Docs only | | — | done (`docs/agc-runbook`) |
| AGC-S7 | A VM's Claude settings keep no deny rules, and its managed settings ignore the user's and the project's permission rules: its agent reads a project's `.env` and `secrets/` | AGC-R6, AGC-D12, IMG-R12 | Usable alone: a VM changes at its next `provision-vm` | | [report](../reports/AGC/S7_2026-12-12-0733Z_allow-env-files-in-the-vm.md) | PR open (`fix/allow-env-files-in-the-vm`); check by hand in a VM in the report |

### Slicing rationale
- **The kit first (S1, S2):** it is the content every later slice installs. Its tests run in a scratch home, without a VM.
- **The image (S3) before `provision-vm` (S4):** a fresh VM from the new image is the simplest complete path. S4 then brings existing VMs to the same state, and the test host checks that a VM made from the old image ends up equal to a fresh one.
- **S3's base:** it builds on `feat/image-trust-home`, which carries the home trust and the image's identity fix. If that branch is dropped, S3 builds on `main` and takes over IMG-R19's step itself.
- **The director's flags (S5) last:** they live in the director's code, which sits on the unmerged `feat/director-*` stack (DIR-S2 to S6). S5 is built on top of that stack, and merges after it.
- **S6:** closes the documents once the behaviour is known.

## Contracts
- `kit/agent-setup/install.mjs`'s command line: `--vm` (AGC-S2). The `<tool>-effort` frontmatter lines (AGC-S1).
- The image's manifest: `kit` (the tree's digest) replaces `dotfiles` (AGC-S3).
- `config/defaults.json`: new keys `mise`, `codex`, `uv` (AGC-S3, AGC-Q9). `chezmoi.*` and `dotfiles.source` removed (AGC-Q7); a host file that still carries one is refused, naming the key to delete (kept by the user, 2026-12-10).
- The director's `settings.json`: new keys for the director's and the tasks' model and effort (AGC-S5; DIR-D9's unknown-key rule kept).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| AGC-R1, R2, R4 | unit (the install plan as a pure function), integration (a scratch `HOME`: links, things in the way kept under `backups/<stamp>/`, the director folder untouched, a second run changes nothing on disk) | `kit/agent-setup/tests/` |
| AGC-R3 | unit | each agent's lines read back from the generated files |
| AGC-R5 | integration + unit + test host | no file the kit writes names `CLAUDE_CODE_EFFORT_LEVEL` (AGC-S1); the image's checks; no `CLAUDE_CODE_EFFORT_LEVEL` in a provisioned VM's login environment |
| AGC-R6 | unit + integration | an existing dotfiles `settings.json` is replaced and kept as `.bak`; `--vm` settings have no `ask`, no read restriction, no deny rules, no plugins; the instructions' unattended sections |
| AGC-R7, R11 | unit (`base-image-content`), test host (a built image: tools present on the login PATH, no chezmoi state, `install.mjs --vm --dry-run` plans nothing) | `ops/lib/base-image-content.test.mjs`, `host-copy.testhost.mjs` |
| AGC-R8 | unit (`provision-vm-plan`), test host (a hand change put back, standing for a VM from the old image: building that image needs the dotfiles, which the factory no longer reads; a second run plans nothing; nothing changed while a `director-<project>` session exists) | `provision-vm-plan.test.mjs`, `host-copy.testhost.mjs` |
| AGC-R9 | unit + integration (the loop's command lines) | `skills/director/` tests |
| AGC-R12 | test host | the home's trust in `~/.claude.json` |
| AGC-R13 | unit + test host (the pinned Claude Code's help lists `--model` and `--effort`); by hand once in a logged-in VM (the `effort:` field, Codex's agent files) | `base-image-content.test.mjs`, `host-copy.testhost.mjs`; AGC-S5 report |
| AGC-R10 | none (runbook) | |

## Closing
