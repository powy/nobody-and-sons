# HOST: Reproducible host install

Scope: host
Status: slices in progress

## Goal
Set up the factory on a Linux machine with a few commands, without an agent: one script prepares the host (`factory` account, folders, prerequisites), one script adds a project (bare repo with its `pre-receive` hook and no remote since ADR-0015, archive folder). Running them again changes nothing. Step 2 of `docs/todo.md`; it implements "Install" and "Git flow and security" in `docs/design.md`.

## Non-goals
- VMs, base image, firewall, VM SSH keys (steps 3 and 4). `factory`'s `authorized_keys` is created empty here; keys come with the VM.
- systemd units and the hourly service (step 6). The archive is created as folders only: making it a Git repo and pushing it is step 6.
- Capacity numbers per host (VMs, RAM, CPU, disk): added to the host config by step 4, which uses them.
- One Git user per project (`design.md`: "from the second project on").
- Removing a host or a project: the scripts never delete.
- Distributions outside the Debian family: prerequisites are reported, not installed.

## Requirements
- HOST-R1: Both scripts accept `--dry-run`: they read the current state, print the plan (each action, or "nothing to do"), and change nothing. `--dry-run` works without root; a real run without root stops before any change.
- HOST-R2: Configuration is read from `config/defaults.json` merged with `config/hosts/<host>.json`, parsed once at startup into checked values. `<host>` is `--host <name>`, or the machine's hostname in lowercase. A missing or invalid file stops the script with the file, the key and the reason.
- HOST-R3: `install-host` checks the prerequisites before any change: Linux, `/dev/kvm`, Git with `git-shell`, rsync, libvirt (`virsh`), QEMU, and the factory's Node runtime (HOST-Q1). On the Debian family (`ID` or `ID_LIKE` contains `debian`), missing packages are installed with `apt-get`. Elsewhere, the script lists what is missing and stops.
- HOST-R4: `install-host` creates the system user `factory`: no password, its own group, login shell `git-shell` (added to `/etc/shells` if absent), no interactive login (its `git-shell-commands` folder is root's and holds exactly `git-gate` and `no-interactive-login`: VM-Q7, changed 2026-12-03 by the user's decision), an empty `~/.ssh/authorized_keys` with SSH's required permissions. It also creates the token folder `/etc/nbs/tokens` (owner root, group `factory`, mode 750). (The token folder: replaced by ADR-0015, PRM-D18: no longer created.)
- HOST-R5: `install-host` creates the root folder (default `/srv/nbs`, from config) with `archive/` and `index/`, owned by `factory`, readable by the user's group (HOST-Q2) and by no one else.
- HOST-R6: Idempotence: a second run of either script plans no action. Existing files are never overwritten or deleted, except managed files, which are the factory's code or settings and are put back to their current version: the `pre-receive` hook (HOST-R9), `git-gate` and `no-interactive-login` in `~factory/git-shell-commands/` (VM-Q7), and the two `10-nbs.conf` files of the VMs' SSH server (VM-D17). Your own settings go in other files. An existing item with the wrong owner or mode is reported and fixed.
- HOST-R7: `add-project <project>` accepts only a project declared in the host config (name: lowercase letters, digits and dashes, starting with a letter), with its GitHub `owner/repo`.
- HOST-R8: `add-project` creates the bare repo `<root>/<project>.git` owned by `factory`, with `receive.denyDeletes` and `receive.denyNonFastForwards`, and installs the `pre-receive` hook.
- HOST-R9: The `pre-receive` hook accepts only the creation or fast-forward of `refs/heads/<type>/<slug>`, where `<type>` is one of the types of `CONTRIBUTING.md` (feat, fix, refactor, perf, test, docs, build, ci, chore, revert) and `<slug>` is lowercase letters, digits, dots and dashes. It refuses everything else: `main`, any other branch, tags, deletions and history rewrites, with a message naming the ref and the rule. One refused ref refuses the whole push.
- HOST-R10 (replaced by ADR-0015, PRM-D18): the bare repo has no remote and no credential helper; `add-project` removes every `remote.*` and `credential.*` key that ADR-0003's version set. Was: two remotes, `origin` (the project's GitHub repo, fetch only) and `backup` (`<owner>/<project>-nbs-backup`).
- HOST-R11: `add-project` creates `archive/<project>/` and `archive/<project>/state/`.
- HOST-R12 (replaced by ADR-0015, PRM-D18): `add-project` ends with what is left to the user: while the mailbox has no `main`, bring it in with `nbs pr <project> --sync` (old layout: move to the workspaces first); while `/etc/nbs/tokens` exists, revoke the tokens on GitHub first, then remove it; remove a `factory` remote from their own clone. Nothing fetches from GitHub. Was: the token steps, then a fetch of `main` from `origin`.
- HOST-R13: The factory's Node (`/opt/nbs/node`, HOST-Q1) is never added to a `PATH`, a shell profile or `/usr/bin`; factory code calls it by absolute path. The scripts never read or change the user's own Node setup (mise, dotfiles). Both scripts run without any prompt, so the user's desktop setup (e.g. a chezmoi script) can call them with the user's own Node: `sudo "$(mise which node)" ops/install-host.mjs`.
- HOST-R14 (ADR-0013, from the 2026-12-06 goals): when the host config's libvirt pool (`libvirt.pool`) doesn't exist, `install-host` defines it as a `dir` pool in a folder of its own (HOST-D8), then starts it and sets it to start at boot; an existing pool is never redefined, only started or set to autostart. The same step runs alone as `sudo node ops/libvirt-pool.mjs [--host <name>] [--pool <name>] [--dry-run]` (`--pool`: another pool than the config's, e.g. a workspace's, ADR-0010). Before libvirt is installed, a note says the pool waits for the next run. A folder already there is used only when it is the one this step makes; what can't be read stops.

## Constraints
- Node built-in modules only, configuration in JSON (ADR-0002).
- Each script is a pure core that computes the plan from the config and the observed state, and a thin shell that observes and applies (`docs/architecture.md`).
- No secret in the repo or in the config. Since ADR-0015 (PRM-D18), no GitHub token on the host at all.
- Never deletes data (invariant: raw logs are never deleted).
- Run as root through `sudo`; tested on Ubuntu 24.04.

## Open questions
Ordered by cost of being wrong.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| HOST-Q1 | Which Node runs the factory's root scripts and `factory` services? Today's Node is in the user's home (mise), writable by the user: a root script running it is a privilege-escalation path (anything that writes there gets root). | Official Node tarball, version and SHA-256 pinned in `config/defaults.json`, installed root-owned in `/opt/nbs/node` by `install-host`. The very first run uses the user's Node once, with the user present. | Alternatives: Ubuntu's `nodejs` package (v18, end of life, no guaranteed security updates) or the NodeSource apt repo (a third-party package source). Changing later means re-pointing scripts and units: small. | Default (A): official release in `/opt/nbs/node`, root-owned, called only by absolute path (HOST-R13) | One Node that root, `factory` and the user can all run safely, installed by `install-host` itself; the user's desktop setup (chezmoi + mise) stays independent and can call the scripts. Alternative B (mise for `factory`, root using the user's mise Node) rejected: mise for a shell-less account, and a new machine would need the user's mise setup first. |
| HOST-Q2 | How does the user read the bare repos and the archive, to review a branch and push it to GitHub under their own account? | The user is added to group `factory`; `<root>` is readable by the group, writable only by `factory`. The user fetches from `/srv/nbs/<project>.git` into their own clone and pushes to GitHub from there. | If the user should never be in that group: a separate read group (`nbs-readers`). Small change. | Default: the user joins group `factory` (read-only) and adds the bare repo as a remote of their own clone | The bare repo is only a mailbox written by `factory`; the user's clone is never writable by `factory` or the VMs, so nothing a VM pushes runs as the user. |
| HOST-Q3 | `design.md` limits `factory`'s token to the `*-nbs-backup` repos, but fetching `main` from the private project repo (Git flow, point 4) needs read access to it. | One fine-grained token per project: Contents read-only on the project repo, read and write on its backup repo. File `/etc/nbs/tokens/<project>`, owner `factory`, mode 600. Changes `design.md`: ADR-0003. | Alternative: the user's own `nbs` command pushes `main` into the bare repo after each merge, and `factory` keeps backup-only access. More moving parts; the hook would need a user-specific exception. | A: `factory` gets read-only access to the project repo and read/write access to its backup repo, with fine-grained tokens kept on the host (ADR-0003). GitHub gives one permission set per token, so this takes two tokens per project (HOST-D4). | The token stays on the host and never reaches a VM, and the hook rule stays absolute (no exception for the user). |
| HOST-Q4 | Root folder on the system disk (`/srv/nbs`, 34 GB free here) or the second disk? | `/srv/nbs`, as in `design.md`; `paths.root` in the host config can move it. | Disk fills up as the archive grows: move it with the config key and a copy. | `/srv/nbs`, on every host including this one (default in `config/defaults.json`, `paths.root` can override) | `/srv` is the FHS place for data a machine serves. On this machine `/scald` is kept for the project VMs (libvirt pool `scald`, set per host in step 3/4). |
| HOST-Q5 | Should the hook accept tags? | No: agents don't release; tags come from the user on GitHub. | An agent workflow that needs tags is refused: one line in the hook. | No: the hook refuses tags | Agents may suggest a tag in their report; the user tags on GitHub. |
| HOST-Q6 | Install missing packages automatically on the Debian family? | Yes, with `apt-get install`; other distributions get a list. | If the user prefers to install by hand: report only, same as other distributions. | Yes | Proposed by the agent, accepted by the user before the spec (2026-12-01). |

## Decisions
- HOST-D1 (by: agent): The hook is a Node script, with its rules in a pure function tested by `node --test`, and `receive.denyDeletes` / `receive.denyNonFastForwards` set as a second layer. Why: the rules are a security invariant; Git's own settings still hold if the hook is broken or removed. ADR: none.
- HOST-D2 (by: agent): Projects are declared in the host config, not only given on the command line. Why: rebuilding a host is then `install-host` plus `add-project` for each project listed in the config, with nothing to remember. ADR: none.
- HOST-D3 (by: agent): Capacity keys wait for step 4. Why: no premature abstraction (`docs/conventions.md` rule 11); step 4 is the first code that reads them. ADR: none.
- HOST-D4 (by: agent, from HOST-Q3): Two fine-grained tokens per project, in `/etc/nbs/tokens/<project>-project` (Contents: read-only, on the project repo only) and `/etc/nbs/tokens/<project>-backup` (Contents: read and write, on the backup repo only), each owned by `factory`, mode 600. The remotes carry a user name (`project@github.com`, `backup@github.com`) that the bare repo's credential helper uses to pick the file. Why: a fine-grained token has one permission set for all the repos it covers, so one token would give write access to the project repo, which HOST-Q3 excludes. ADR: ADR-0003. **Replaced by ADR-0015 (PRM-D18): no token; nothing makes or reads `/etc/nbs/tokens`.**
- HOST-D5 (by: me, from HOST-Q1): The factory's Node is the official release, version and SHA-256 per architecture pinned in `config/defaults.json`, unpacked root-owned in `/opt/nbs/node-v<version>-linux-<arch>/`, with `/opt/nbs/node` a symlink to the current one. Why: one runtime that root, `factory` and the user can run and only root can change; an upgrade is a new folder and a switched link, the old one stays for rollback. ADR: ADR-0004.
- HOST-D6 (by: agent, from the S1–S3 review, HOST-F1/F2): Every key in `factory`'s `authorized_keys` is written by the factory's scripts as `restrict,command="<gate> <project>" <key>`. The gate (step 4) runs `git-shell -c` only for `git-receive-pack` or `git-upload-pack` on that project's bare repo. `install-host` stops if a key lacks this prefix. Why: all VMs share the `factory` account and `git-shell` limits commands, not paths: without it a VM could read or push another project's repo, and open SSH port forwarding through the host, around the host firewall. ADR: none (step 4 may promote it).
- HOST-D7 (by: agent, from S2): `factory`'s home is `/var/lib/factory`, created without `/etc/skel`; the user added to group `factory` is the one running `sudo` (`SUDO_USER`), never written in the config; commands run with sudo's `secure_path`, never the caller's `PATH`. Why: a system account needs no dotfiles; no personal name in the repo; root must not run what a user's `PATH` points to. ADR: none.
- HOST-D8 (by: agent, from HOST-R14, to confirm): a pool's folder is `/var/lib/libvirt/images/nbs-<pool>`, `root:libvirt`, mode 2775. Why: `build-base-image` and `create-vm` run as the user and write there (member of group `libvirt`; setgid keeps the group on new files); inside libvirt's images folder, so SELinux hosts already label it for VM disks (ADR-0013); a folder of its own never clashes with libvirt's own `default` pool folder (the name can: with the defaults' `libvirt.pool: default`, this step defines a pool named `default` in `nbs-default`, the name tools like virt-manager look for; set another name in the host file to keep it apart). No config key: the folder follows from the pool's name. Alternatives: a `libvirt.poolPath` key (a new contract); libvirt's `/var/lib/libvirt/images` itself (root's, not writable by the user); `/var/lib/nbs-<pool>` (no SELinux label). ADR: none. An existing pool is never redefined: started when inactive, set to start at boot; one in another state or transient stops; one at another folder is kept and named in a note. libvirt counts as installed with `virsh` and its daemon; a pool "not found" is only libvirt's not-found error (an access refused or a missing storage driver stops, or is a note in a run without root).

## Rejected alternatives
- A single script for host and projects: adding a project to a running host would rerun the whole host plan, and the output would mix both.
- Shell scripts: the project's scripts are in Node (`AGENTS.md`), and the hook rules need unit tests.
- Git's `receive.*` settings alone: they can't restrict branch names or refuse `main`.

## Slices
Feature flag: none (nothing runs until the user runs a script by hand)

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| HOST-S1 | `pre-receive` hook: rules and hook entry point | HOST-R9 | Usable alone: not installed anywhere yet | #3 | [report](../reports/HOST/S1-S3_2026-12-01-1517Z_host-install.md) | merged |
| HOST-S2 | `install-host`: config, prerequisites, factory Node, `factory` account, root folders | HOST-R1–R6, R13 | Usable alone | #3, same PR | same report | merged |
| HOST-S3 | `add-project`: bare repo with hook, remotes, archive folders, manual steps, first fetch | HOST-R1, R2, R6–R8, R10–R13 | Usable alone | #3, same PR | same report | merged |
| HOST-S4 | `install-host` and `ops/libvirt-pool.mjs` define a missing libvirt pool | HOST-R14 | usable alone: one step more, only for a missing pool | #43 | none | merged; reviewed (2 rounds + arbiter); test-host chain 18/18 before the fixes, a run on HEAD before merge |

### Slicing rationale
The hook comes first: it is the security rule, has no dependency, and is fully testable in a scratch folder. `install-host` comes next because `add-project` needs the `factory` account and the root folder. Each slice is a script nobody runs automatically, so main is never at risk. Following the user's preference, the three slices can ship in one PR, as one commit series in this order.

## Contracts
- CLI: `node ops/install-host.mjs [--host <name>] [--dry-run]`, `node ops/add-project.mjs <project> [--host <name>] [--dry-run]` (HOST-S2, HOST-S3), `node ops/libvirt-pool.mjs [--host <name>] [--pool <name>] [--dry-run]` (HOST-S4)
- Config keys in `config/defaults.json` and `config/hosts/<host>.json`, documented in `config/README.md` (HOST-S2)
- Hook rules: HOST-R9 (HOST-S1)
- Filesystem layout under `<root>` and token file path (HOST-S2, HOST-S3)

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| HOST-R9 | unit (rules), integration (real `git push` to a bare repo in a scratch folder) | |
| HOST-R1, R6 | unit (plan from a given state: empty, complete, wrong mode) | |
| HOST-R2, R7 | unit (config parsing: valid, missing key, bad name, unknown project) | |
| HOST-R3 | unit (prerequisite plan for Debian family and others) | |
| HOST-R4, R5, R8, R10–R12 | unit (plan); real run on the host with `--dry-run` first, approved by the user | |
| HOST-R14 | unit (plan, pool-info, flags); test host (a throwaway pool defined, started, autostarted, writable by the user, second run plans nothing, removed) | `ops/lib/libvirt-pool-plan.test.mjs`, `ops/lib/host-copy.testhost.mjs` |

## Closing
