# Nobody & Sons

A family business with nobody in it. Coding agents work on projects around the clock, each project in its own virtual machine. You hold meetings to review their branches when you choose, and control the actual merge.

Short command: `nbs`. Status: being built; the order and what is still open are in [docs/todo.md](docs/todo.md).

## What makes it different

- **Agents run free, safely.** Inside its VM an agent has no permission prompts and nobody to wait for: it works through a list of tasks on its own, day and night. Freedom is safe because of where it runs, not because of what it is told.
- **Strong isolation.** One VM per project, built from an image without any credential. A host firewall keeps each VM away from the host, the LAN and the other VMs. No GitHub credential, personal key or production secret ever enters a VM, and its only way out for code is a mailbox on the host that refuses `main`, history rewrites and deletions. The worst a runaway agent can do is waste its own VM.
- **Every task reviewed before it reaches you.** Each branch goes through independent read-only reviewers (correctness, design, risk) and an arbiter that settles their findings, and arrives with a review document: what and why, the decisions to confirm, how to check it, its test results.
- **You stay in charge.** Agents never publish. You read the reviewed branches when you choose, and only what you push and merge reaches GitHub. Choices the agents could not settle wait for you, each with a recommended answer.
- **Quota rules in a script**, not left to the model: a new task starts only while the 5-hour and weekly limits allow it.

## How it works

```
GitHub ◄── you: review, push, open and merge PRs (your account, your credentials)
   │
   ▼
Host (any Linux with KVM + libvirt)
  ├── factory      service account: holds each project's mailbox (a bare repo), the hourly service
  ├── firewall     VMs reach the internet, not the host (except SSH to the mailbox), the LAN or each other
  └── one VM per project (Ubuntu Server, from a base image without any credential)
        └── director: a loop that takes the next roadmap item, runs a Claude Code session on it,
            has it reviewed, and pushes the branch to the mailbox
```

Every design decision is written down with its reason: [docs/design.md](docs/design.md) and the ADRs in [docs/adr/](docs/adr/).

## Commands

Run from this checkout, on the host (`alias nbs="node <checkout>/ops/nbs.mjs"`). Every command prints the scripts it runs, takes `--dry-run`, and can be run again after fixing a stop. Steps that need root go through `sudo`.

| Command | What it does |
|---|---|
| `nbs factory init\|update` | Sets up or updates the factory on this machine: the `factory` account, the firewall, the base image |
| `nbs project init\|update <owner/repo>` | Sets up or updates a project: its mailbox, its VM, its keys |
| `nbs start <project>` | Starts the work: the VM (if memory allows), `main` brought up to date, the director |
| `nbs stop <project>` | Stops the work: the director wraps up, its branches and logs come back, the VM shuts down |
| `nbs director start\|stop <project>` | Starts or cleanly stops the director alone; `stop --at <time>` schedules it |
| `nbs director approve-spec <project> <branch>` | Approves the specs of a branch before its merge, at the version it holds now |
| `nbs director send <project> <folder>` | Installs a prepared roadmap folder in the director's folder, once the VM's check accepts it |
| `nbs director prove-builders <project> <n>` | Asks the director to run the full check n times at once: the proof that lets several builders run |
| `nbs ui` | Prints the link of the local web page with every project's state (a service of yours; `--foreground` serves it in the terminal) |
| `nbs ui pair [--actions] [--name <text>]` | Prints a one-time code that lets one device, such as a phone, into that page from the tailnet, to read, or to act with `--actions` (needs `ui.remote` in the host's file) |
| `nbs ui devices` | Lists the paired devices: name, login, rights, paired on, last seen. One not seen for 90 days is no longer paired |
| `nbs ui unpair <name>` | Removes a paired device: the page refuses it from its next request |
| `nbs ui serve [--off]` | Lets Tailscale Serve bring the tailnet to that page, or stops it with `--off`; `--dry-run` prints what it would run ([remote-interface.md](docs/runbooks/remote-interface.md)) |

The scripts behind them are in [ops/](ops/); each has its own `--dry-run`. Installing on a new machine: [docs/runbooks/install-factory.md](docs/runbooks/install-factory.md). Building the base image by hand: [docs/runbooks/base-image.md](docs/runbooks/base-image.md).

## Repository

| Folder | Contents |
|---|---|
| `ops/` | Host scripts, the gate, git hooks, systemd units |
| `skills/` | What runs inside the VMs: the director and its loop |
| `config/` | `defaults.json` and one file per host (no secrets): [config/README.md](config/README.md) |
| `kit/` | The agent setup and project kit the factory installs (the product, not this repo's rules) |
| `docs/` | Design, specs, ADRs, architecture, conventions, reports |

## Working on the factory

The factory is a project of its own: it is developed in its own VM, through branches and PRs, never by an agent running on the host ([ADR-0007](docs/adr/0007-factory-developed-as-a-project.md)).

- Rules for every change (branches, commits, PRs): [CONTRIBUTING.md](CONTRIBUTING.md)
- Instructions for coding agents: [AGENTS.md](AGENTS.md) (Claude Code reads it through `CLAUDE.md`)
- Architecture and conventions: [docs/architecture.md](docs/architecture.md), [docs/conventions.md](docs/conventions.md), [docs/glossary.md](docs/glossary.md)
- Tests: `node --test` (Node's built-in runner; scripts use Node's built-in modules only, [ADR-0002](docs/adr/0002-node-built-in-modules-only.md))
