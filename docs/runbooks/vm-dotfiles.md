# Runbook: your dotfiles in a project VM, by hand

A project VM works without your dotfiles. The image brings the tools agents use, and `provision-vm` brings the agent configuration from this repo's `kit/agent-setup` (spec `docs/specs/AGC-vm-agent-config.md`, AGC-R7, R8; [ADR-0019](../adr/0019-vm-agent-config-from-the-kit.md), proposed). Your dotfiles are for you, when you work in a VM yourself: your shell, your editor, your aliases. This page says how to copy them, what the factory puts back, and how to check the result (AGC-R10).

## 1. Reach the VM
From the host, as you:

```sh
virsh domifaddr nbs-<project> --source lease   # the VM's address, from libvirt's DHCP leases
ssh agent@<address>                            # your own key, authorized when the VM was made (VM-R3)
```

## 2. Copy what you want
Copy files from the host with `rsync` or `scp`. Pick them one by one, for example:

```sh
rsync -av ~/.bashrc.d ~/.config/nvim ~/.tmux.conf agent@<address>:
```

With chezmoi on the host, `chezmoi archive --output /tmp/dotfiles.tar.gz` gives your files as rendered for the host. Copy that archive, check its contents with `tar tzf`, then unpack only what you need in the VM.

Never copy these, because a VM never holds a credential (AGENTS.md, invariants):
- `~/.ssh`;
- `gh`'s `hosts.yml`;
- `~/.git-credentials`;
- tokens and API keys;
- a password manager's files.

Leave `~/.gitconfig` alone too: the image writes the agents' commit identity there (AGC-D10). Put your additions in another file and include it from `~/.gitconfig` (`[include] path = ~/.gitconfig.mine`).

## 3. What `provision-vm` puts back
Every run of `provision-vm` brings the VM back to the kit (AGC-R8). If you changed one of these files by hand, the next run installs the kit's version again. Your version is kept next to it as `<file>.bak-<stamp>`.
- `~/.agent-workflow/`: the rules (`AGENTS.md`, `conventions.md`, `workflow-rules.md`), `bin/` (env-guard and the logs' scripts), `agents/`, `skills/`, `templates/`. The exception is `config.json`: if you keep your own, the kit's suggestion is written next to it instead.
- `~/.claude/`: `settings.json`, `agents/`, the links `CLAUDE.md` and `skills/<name>`.
- `~/.codex/`: `AGENTS.md`, `agents/`, `rules/agent-workflow.rules`, `hooks.json`, `config.toml`.

The run never changes anything while the director's tmux session runs; it says what it would change and stops.

Put your own things outside these files:
- your Claude Code preferences in `~/.claude/settings.local.json`;
- your own skills under a new name in `~/.claude/skills/`.

Never set `CLAUDE_CODE_EFFORT_LEVEL`, in any of these places: settings, your shell files, or `/etc/environment`. It would override every agent's own effort (AGC-R5).

## 4. Check
In the VM, as `agent`:

```sh
k=~/.local/share/nbs/agent-kit                       # the kit as provision-vm staged it
/opt/nbs/node/bin/node $k/install.mjs --tool claude --vm --dry-run   # must end with "Nothing to do."
/opt/nbs/node/bin/node $k/install.mjs --tool codex --vm --dry-run    # same
bash -lic 'echo "${CLAUDE_CODE_EFFORT_LEVEL-unset}"'                # must print: unset
grep -rs CLAUDE_CODE_EFFORT_LEVEL ~/.claude/settings*.json /etc/claude-code/ || echo none   # must print: none
```

If a dry run plans changes, the next `provision-vm` makes them. Run it from the host now (`node ops/provision-vm.mjs <project>`), or move your change out of the kit's files.
