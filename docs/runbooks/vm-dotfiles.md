# Runbook: your dotfiles in a project VM, by hand

A project VM works without your dotfiles. The image brings the tools agents use, and `provision-vm` brings the agent configuration from this repo's `kit/agent-setup` (spec `docs/specs/AGC-vm-agent-config.md`, AGC-R7, R8; [ADR-0019](../adr/0019-vm-agent-config-from-the-kit.md), proposed). Your dotfiles are for when you work in a VM yourself: your shell, your editor, your aliases. This page says how to copy them, what the factory puts back, and how to check the result (AGC-R10).

The VM has one user, `agent`, and the agents run as that user too. Whatever you copy applies to them as well:
- your shell files;
- a global mise config (`~/.config/mise/config.toml` changes the agents' runtimes);
- your git settings.

Copy what you need to work there, and skip anything that changes the PATH, the runtimes or git's behaviour.

## 1. Reach the VM
From the host, as you:

```sh
virsh --connect qemu:///system domifaddr nbs-<project> --source lease   # the VM's address, from libvirt's DHCP leases
ssh agent@<address>                            # your own key, authorized when the VM was made (VM-R3)
```

## 2. Copy what you want
Copy files from the host with `rsync` or `scp`. Pick them one by one, for example:

```sh
rsync -av ~/.config/nvim ~/.tmux.conf agent@<address>:
```

With chezmoi on the host, `chezmoi archive --output /tmp/dotfiles.tar.gz` gives your files as rendered for the host. Copy that archive, check its contents with `tar tzf`, then unpack only what you need in the VM.

Never copy these, because a VM never holds a credential (AGENTS.md, invariants):
- `~/.ssh`;
- `gh`'s `hosts.yml`;
- `~/.git-credentials`;
- tokens and API keys;
- a password manager's files.

Leave `~/.gitconfig` alone too: the image writes the agents' commit identity there (AGC-D10). If you add git settings, put them in another file and include it from `~/.gitconfig` (`[include] path = ~/.gitconfig.mine`), keeping in mind that the agents get them too.

## 3. What `provision-vm` puts back
Every run of `provision-vm` brings the VM back to the kit (AGC-R8). If you changed one of the kit's files by hand, the next run installs the kit's version again, and your version is kept:
- a file replaced in place is kept next to it, as `<file>.bak-<stamp>`;
- anything that stood where the kit puts a link (a copied `~/.claude/CLAUDE.md`, a skill folder) is moved to `~/.agent-workflow/backups/<stamp>/`, at its path from home, listed in that folder's `moved.txt`.

What the kit owns:
- **`~/.agent-workflow/`:**
  - the rules: `AGENTS.md`, `conventions.md`, `workflow-rules.md`;
  - `bin/`: env-guard and the logs' scripts;
  - `agents/`, `skills/`, `templates/`;
  - `config.json`, except that if you keep your own, the kit's suggestion is written next to it instead.
- **`~/.claude/`:**
  - `settings.json`, owned whole (AGC-R6);
  - `agents/`;
  - the links `CLAUDE.md` and `skills/<name>`.
- **`~/.codex/`:**
  - `agents/`, `rules/agent-workflow.rules`, `hooks.json`;
  - the link `AGENTS.md`;
  - `config.toml`: kept, with your additions, as long as the kit's settings are in it.
- **`~/.agents/skills/<name>`:** the links Codex reads skills from.

While the director's tmux session runs, the run changes none of these files. It lists what it would change and stops with an error.

There is no user-level Claude Code settings file the kit leaves alone. A preference of yours can go in the checkout's `.claude/settings.local.json`, which applies to that project's agents too. Otherwise, set it again after each `provision-vm`.

Never set `CLAUDE_CODE_EFFORT_LEVEL`, in any of these places: settings, your shell files, or `/etc/environment`. It would override every agent's own effort (AGC-R5).

## 4. Check
In the VM, as `agent`:

```sh
k=~/.local/share/nbs/agent-kit                       # the kit as provision-vm staged it
/opt/nbs/node/bin/node $k/install.mjs --tool claude --vm --dry-run   # must print the line "Nothing to do."
/opt/nbs/node/bin/node $k/install.mjs --tool codex --vm --dry-run    # same
bash -lic 'echo "${CLAUDE_CODE_EFFORT_LEVEL-unset}"'                # must print: unset
grep -rs CLAUDE_CODE_EFFORT_LEVEL ~/.claude/settings*.json /etc/claude-code/ || echo none   # must print: none
```

If a dry run plans changes, the next `provision-vm` makes them. Run it from the host now (`node ops/provision-vm.mjs <project>`), or move your change out of the kit's files.
