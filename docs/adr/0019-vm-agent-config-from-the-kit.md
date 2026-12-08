# ADR-0019: VMs get the factory's agent configuration from the kit, not the user's dotfiles

- **Status:** proposed
- **Date:** 2026-12-08
- **Related:** spec `docs/specs/AGC-vm-agent-config.md` (AGC-D1, AGC-D2); revisits IMG-R9, IMG-D4, IMG-D5, IMG-Q6, IMG-R14 and VM-R11; changes `design.md` ("Host and VMs", "Inside each VM"), marked proposed there

## Context
- **Where a VM's agent configuration comes from today:** the base image applies the user's dotfiles (chezmoi + mise, profile `common`). They hold the tools, the shell setup and the whole agent configuration: rules, skills, review agents, env-guard and hooks. The factory adds only a root-owned layer: managed settings with no permission prompts (IMG-R12), and the director skill and launcher.
- **Why that is a problem:** a change to a personal setting on one of the user's machines reaches every new VM unchecked.
  - On 2026-12-04, `blockReadsOutsideWorkingDirectories` in the dotfiles stopped the factory's unattended work.
  - The kit in this repo (`kit/agent-setup/`) and the dotfiles have drifted (IMG-Q6).
  - An existing VM keeps whatever it was built with: `provision-vm` never refreshes agent files.
- **What the user wants** (goals, 2026-12-08 and 2026-12-09): the factory's rules, tested here, in every VM; the dotfiles optional; and each agent role run with a set model and effort.

## Decision
- **The agent configuration:** the image and `provision-vm` install it from the kit tree (the committed `kit/agent-setup/` of the host's engine checkout), with `install.mjs --vm`. Codex is installed with the kit's rules but not run unattended; the director runs Claude Code. The image no longer applies the dotfiles.
- **The tools:** the agents' tools come from a list the factory owns, pinned.
- **The user's dotfiles:** optional, copied into a VM by hand by whoever wants them.
- **Existing VMs:** `provision-vm` brings them to the kit at each run, keeping replaced files as backups. A changed rule or skill reaches them without a new image. This supersedes IMG-R14 for the agent files, and IMG-D5 and VM-R11's env-guard note (env-guard now comes from the kit).
- **Model and effort per role:** declared once per agent in the kit (`<tool>-model`, `<tool>-effort`) and written by `install.mjs` in each tool's format. The director passes `--model` and `--effort` on each session it starts. `CLAUDE_CODE_EFFORT_LEVEL` is never set.

## Alternatives considered
- **The dotfiles as source of truth, with a factory overlay** (IMG-D4, the old `docs/todo.md` item): a personal change still reaches every VM unchecked, and the overlay must chase the dotfiles' layout.
- **A separate installer or a fork of the kit for VMs:** two copies drift, as the kit and the dotfiles did.
- **Effort through `CLAUDE_CODE_EFFORT_LEVEL`, or the model in managed settings:** each applies to every session and subagent alike, so roles can't differ.

## Consequences
- **Easier:**
  - the VMs' rules are reviewed and tested in this repo, like any other factory change;
  - a fix reaches every VM at its next `provision-vm`;
  - a personal setting can no longer stop the factory.
- **Harder:**
  - the factory now owns a tool list, and a missing tool means one line and a new image;
  - a human working inside a VM gets a plain shell unless they copy their dotfiles.
- **To watch:**
  - the kit must stay usable on the user's machines too (`install.mjs` without `--vm`);
  - `dotfilesSource` and DEV-D9's dotfiles copy become unused until the user decides to remove them (AGC-Q7).
- **`design.md`:** "Inside each VM" names the kit and the factory's tool list instead of the dotfiles, marked proposed until this ADR is accepted.
