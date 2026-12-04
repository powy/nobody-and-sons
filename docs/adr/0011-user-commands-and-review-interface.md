# ADR-0011: The user runs the factory through a few idempotent commands and one review interface

- **Status:** proposed
- **Date:** 2026-12-04
- **Related:** `design.md` ("Git flow and security": `nbs pr`; "Archive and backup": deferred sync to the laptop and web view; "Rhythm and quota"); ADR-0009 (VMs started by hand), ADR-0010 (workspaces); `todo.md` (`nbs pr`, the `~/.ssh/config` entry)

## Context
Setting up a host or a project today takes several scripts in a row (`install-host`, `add-project`, `create-vm`, `authorize-vm`, `provision-vm`), with manual steps in between (tokens, Claude login) that the user has to remember. Starting the work on a VM is a `virsh` command, then an SSH session to start the director. Reviewing means connecting to the VM or fetching its branches by hand. A PR from a branch that `main` has moved past needs `main` merged in before it can be squash-merged.

The user comes to the factory at any time, not only at meetings, and wants to see every project's state and act on it from one place.

## Decision
**Principles, for every command:**
- **Action first, automation second.** Each automated step starts as a command a human can run on its own; it is automated only once it works. Never both at once.
- **As few manual steps as possible.** A command does everything it can; when only the user can do the next step (a token, the Claude login, a line in a file), it stops, prints exactly what to do (the lines to copy, the command to type), waits, and goes on.
- **Re-runnable and idempotent.** Running a command twice, or after a failure, finishes the job without breaking what exists. Every command that changes the system has `--dry-run`.

**The commands** (names to settle in their specs; `nbs` is the short command, `design.md` "Names"):
- **Factory init / update** on a machine: from the factory's checkout in its workspace (ADR-0010), install or update the host part (today `install-host`, the VM firewall, the base image).
- **Project init / update from a GitHub address:** creates what is missing (workspace, bare repo, backup repo, VM, access, provisioning), updates what exists. Today `add-project`, `create-vm`, `authorize-vm`, `provision-vm`.
- **Start the work on a project:** checks that the host has the VM's memory free, starts the VM, updates its files (dotfiles, factory layer, `main`), starts its director.
- **Stop the work on a project:** stops the director properly inside the VM, brings back the latest work (branches through the gate, logs and state through the host's copy), shuts the VM down.

**Transfers keep the existing paths:** branches go from the VM to the host's bare repo through `factory` and the gate; logs and director state are pulled by the host, never pushed by the VM; only the user pushes to GitHub (`design.md`, "Git flow and security"). A **local copy kept up to date** (branches, reports, logs) lets the user read and review without connecting to the VM; it is read-only from the VM's side.

**The review interface** (in the factory, technology to choose), for any visit, not only meetings:
- every project's state: VM running or not, feature in progress, features finished and waiting for review, next feature planned; quota (5-hour and weekly %), tokens, time used, PRs done;
- review of a finished slice: its main impacts stated clearly, the decisions taken ranked by impact;
- creating the real PR on GitHub;
- the to-do list, editable with the agent. (Later: the full interface is not V1. Until it exists, the meeting report and `to-review.md` carry the same information in the same order.)
- triggering the factory's actions (backup, init, update, status refresh, start and stop of a project's work): each button runs the same command as the terminal, shows its `--dry-run` plan first, and streams its output and log.

**Interface technology, discussed 2026-12-04 (user):**
- **Where:** V1 on the host only, the server bound to `localhost`. Later, from the laptop, phone or away from home, through Tailscale only and behind a login; never reachable from the VMs or the open Internet. Not settled: the choice must keep that option open, so a web app served by the host, not a desktop app.
- **Talking with the director:** V1 in the terminal, a Claude Code session in the VM, next to the interface.
- **Reading a slice's diff:** V1 as a draft PR on the project's private `-nbs-backup` repo, seen only by the user. Later, a real review tool (several documents and code side by side) is an important feature of the factory, maybe a dedicated tool. Meanwhile, VS Code with Remote-SSH on the VM's worktree already shows documents, diffs and code side by side.
- **npm dependencies:** ADR-0002 keeps them out of the factory's scripts, which run as root or `factory`. The interface runs as the user and nothing in `ops/` needs it, so a framework there (its own folder, `package.json` and lockfile, never imported by `ops/`) would not weaken ADR-0002; it would need its own ADR. Decided (user): **built-ins first** (Node's `http` and plain HTML for V1: project states, action buttons with their output, links to the draft PRs); a framework comes, with its own ADR, when the side-by-side review tool is built.
- **Actions needing root** (`install-host`, `add-project`): the interface never holds root; it shows the plan and the exact `sudo` command to run, or a narrow rule to be decided in its spec.

**PR queue:** when the user creates a PR for a branch that is ready, the factory first merges the current `main` into it (never a rebase, `design.md`), pushes it, lets CI run, and squash-merges it when CI passes; PRs queued this way merge one after the other, each with the `main` left by the previous one. The user starts it; it runs under the user's account (only the user pushes to GitHub and merges).

## Alternatives considered
- **Keep separate scripts, documented in order:** what exists; every new host or project means following a list by hand.
- **GitHub's merge queue or auto-merge:** needs branch protection, which GitHub Free doesn't offer on private repos (see the local `pre-push` guard); the factory's own queue works on any plan.
- **Review only in the meeting report:** stays as the fallback, but the user wants to act between meetings.

## Consequences
- The scripts that exist stay the building blocks: each command composes them, and each stays usable alone.
- CI must run the tests before a squash-merge can rely on it: today it checks only the PR title (AGENTS.md, Checks).
- A queued merge acts on GitHub on the user's behalf: it runs only when the user starts it, and stops on a conflict or a failed check.
- The interface needs a technology choice and its own spec; it reads the same files as the meeting report.
