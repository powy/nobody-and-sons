# DEV: Test-host profile of the nbs dev VM

Scope: devvm
Status: spec approved

## Goal
Let the agent in the nbs dev VM run the factory's scripts for real: a host copy inside the VM (its own `factory` user, root folder, bare repo, gate, firewall, libvirt) and test VMs under it, so the host install, `create-vm`, `provision-vm`, the gate and the VM firewall are exercised before the user runs them on the host. Decided in ADR-0008; this spec settles its open points (`docs/todo.md`).

## Non-goals
- Testing the GitHub side (`origin`/`backup` remotes, tokens): never in a VM (ADR-0008).
- Hiding VMX from other VMs (user, 2026-12-03, ADR-0008).
- The host CPU's side channels and `nosmt`: their own todo item.
- Any artifact built in the VM reaching the host (ADR-0008).
- A general list of system packages per project: only the profile's own set (DEV-Q3).

## Requirements
- DEV-R1: `projects.<name>.testHost` (boolean, default `false`) in the host config turns the profile on for that project's VM. Documented in `config/README.md`.
- DEV-R2: `create-vm` passes `--cpu host-passthrough` for every VM, so nested KVM no longer depends on virt-install's default (ADR-0008).
- DEV-R3: For an existing VM whose vCPUs or memory differ from the config, `create-vm` doesn't change it: it notes the difference and prints the `virsh` commands that apply it at the next boot (DEV-Q6).
- DEV-R4: With `testHost`, `provision-vm` also:
  - installs the profile's packages in the VM (libvirt daemon, QEMU, `virt-install`, `qemu-utils`, `xorriso`, `nftables`, `openssh-server`);
  - adds `agent` to group `libvirt`, then restarts `agent`'s systemd user manager (it lingers, so it keeps the groups it started with) unless the director runs or its unit is enabled (a restart would start it; then the step stops before restarting, and a later run finishes it), and checks the result from a transient service, not from the login;
  - defines libvirt's `default` network inside the VM on a subnet that doesn't overlap the VM's own (`192.168.123.0/24`, or stops if that overlaps too), before starting it;
  - writes an SSH drop-in that keeps `agent`'s access on the VM's own interface (`AllowUsers agent`, and a `ListenAddress` that covers the VM's own interface whatever DHCP gives it), so a later `install-host` in the copy (VM-D17: `AllowUsers factory` on the bridge) never locks out the user, `provision-vm` or `pull-vm-logs`;
  - writes the marker `/etc/nbs/test-host`.
  Each step is skipped when done, like the rest of `provision-vm` (VM-R7).
- DEV-R5: The copy's host config is `config/hosts/nbs-nobody-and-sons.json` (the VM's hostname, so the scripts find it with no option): libvirt pool `default`, small VM sizes (DEV-Q1), one test project with a placeholder GitHub repo that is never fetched (no token in the VM).
- DEV-R6: Integration tests that change the system (run `install-host`, `vm-firewall`, `add-project`, create VMs) are named `*.testhost.mjs`, outside `node --test`'s and `*.integration.mjs`'s patterns. Each refuses to run without `/etc/nbs/test-host`, so it can never run on the real host or a plain VM.
- DEV-R7: A test-host run, `node --test --test-concurrency=1 "ops/**/*.testhost.mjs"` in the VM, covers in order: host install in the copy, `agent`'s SSH still works, `add-project` with the bare repo seeded from the VM's own checkout (locally as `factory`, no GitHub: DEV-D6), the VM firewall, a base image, a test VM from `create-vm`, `authorize-vm`, `provision-vm` up to the clone, a push through the gate, and the firewall's allowed and refused destinations from the test VM (the VM-R5/R6 rows of the VM spec's test plan, except VM to VM: DEV-D11).
- DEV-R8: Test VMs and the copy use their own keys and the copy's bridge address; nothing in the copy reads the dev VM's push key or its `nbs-host` alias (ADR-0008).

## Constraints
- Host memory: about 11.7 GiB (ADR-0008). No other VM runs while the factory is worked on (DEV-Q1); nested VMs run one at a time.
- Same trust boundaries as every project; the copy holds no real credential (ADR-0008, AGENTS.md invariants).
- Node built-in modules only, idempotent, `--dry-run` (ADR-0002, AGENTS.md).
- Config keys are a contract: `config/README.md` changes with them.

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| DEV-Q1 | RAM: how does the profile fit the host? | nbs dev VM at 6 GiB; nested VMs at 2 GiB (the config minimum is 1, the build VM is 2), one at a time; picaron-website down to 3 GiB, or stopped during a test-host run. Alternative: more RAM (the host's X58 board takes up to 24 GiB of DDR3) | Host swaps or its out-of-memory killer kills a VM, possibly the running director | No other VM runs while the factory is worked on, so the nbs dev VM takes 6 GiB then (agent's reading). The project VM default stays 4 GiB for now | User, 2026-12-03. The right default (likely smaller, another computer may run several projects at once) is a todo item |
| DEV-Q2 | Host copy in the dev VM itself, or in a throwaway nested VM? | The dev VM itself, protected by DEV-R4's SSH drop-in and DEV-R6's marker. A throwaway copy means three levels of virtualization and ~2 GiB more | The copy's scripts damage the dev VM (SSH, logs): DEV-R4 is the guard | The dev VM itself | Default approved by the user at the spec gate (2026-12-03) |
| DEV-Q3 | System packages: a fixed set for the profile, or a general per-project list? | Fixed set, part of the profile (DEV-R4). No other project needs one yet; Docker covers their tests | A second project needs packages: add the general key then | Fixed set | Default approved at the spec gate (2026-12-03) |
| DEV-Q4 | **Since AGC-S3 the image takes no dotfiles: the copy's dotfiles are unused (AGC-Q7).** Base image in the copy: from what? | Built in the copy with `build-base-image`, its dotfiles from an archive of the host's committed dotfiles that `provision-vm` copies in (the same content the VM already received, IMG-R9) | If the dotfiles must not go there as a whole: build with no dotfiles (new option) or use the upstream cloud image for test VMs | Built in the copy from the committed dotfiles archive | Default approved at the spec gate (2026-12-03) |
| DEV-Q5 | GitHub steps in the copy | Skipped: no token, `add-project` prints its manual steps (HOST-R12); the bare repo is seeded from the dev VM's checkout by a local push as `factory` | None known | Skipped; bare repo seeded locally | Default approved at the spec gate (2026-12-03) |
| DEV-Q6 | Resizing the existing nbs dev VM | `create-vm` prints the `virsh setmaxmem`/`setmem`/`setvcpus --config` commands; the user runs them and reboots the VM (DEV-R3) | Recreating the VM loses its Claude login and work | Printed commands, run by the user | Default approved at the spec gate (2026-12-03) |
| DEV-Q7 | Base-image build time in the copy (nested, ~45 min limit on the host) | Accept a slower build; the test-host run reuses the newest image when the base-image code hasn't changed | Run too slow to be useful: split the run, image build on demand | Slower build accepted, newest image reused | Default approved at the spec gate (2026-12-03) |

## Decisions
- DEV-D1 (by: agent): Destructive tests need a marker that only `provision-vm` writes in a test-host VM (DEV-R6). Why: a test that runs `install-host` for real must fail closed on the real host, whatever the path or user. ADR: none.
- DEV-D2 (by: agent): The inner network keeps libvirt's name `default`, on another subnet (DEV-R4). Why: every script reads the bridge address from `virsh net-dumpxml default`; nothing hard-codes `192.168.122.1` outside tests, so the scripts run unchanged. ADR: none.
- DEV-D3 (by: user, from S2): On a test-host VM, a checkout `provision-vm` can't handle (an origin other than the bare repo, no host key to clone with, another key pinned for the host) skips the checkout steps with a note instead of stopping; the test-host steps still run. A plain VM still stops (VM-R7). Why: the dev VM's checkout comes from the user's interim push, not the bare repo, so the profile could otherwise never be applied there; skipping never touches the checkout nor trusts another key. The third case was added by the agent for one rule. ADR: none.
- DEV-D4 (by: agent, from S2): The test-host steps read and change the VM as root with `sudo -n` (passwordless in the base image, IMG-Q4), and the SSH drop-in is checked with `sshd -t` once in place and taken back if refused, before any restart. Why: the probe must never wait for a password; a refused drop-in must never lock `agent` out, since the VM has no console login. ADR: none.
- DEV-D5 (by: agent, from S2 review): The SSH step also gives `ssh.socket` `ReusePort=yes` (`/etc/systemd/system/ssh.socket.d/05-nbs-dev.conf`). Why: the drop-in's `0.0.0.0:22` and the copy's bridge address on port 22 (VM-D17) can only be bound together with SO_REUSEPORT (checked on loopback: refused with SO_REUSEADDR alone); otherwise the copy's `install-host` in DEV-S3 would fail the whole socket and lock `agent` out, with no console to recover. Alternatives: another port for `agent` (changes every SSH user of the VM), or changing the copy's `install-host` (S3 work plus a second SSH restart). ADR: none.

- DEV-D6 (by: agent, from S3): In the copy, the test project's bare repo gets `main` by a fetch as `factory` from a `git bundle` of the dev VM's checkout, not by a push (DEV-R7). Why: the gate's `pre-receive` hook refuses every push to `main`, and `factory` can't read `agent`'s home; a fetch is what `add-project` itself does from GitHub. ADR: none.
- DEV-D7 (by: agent, from S3): The test-host chain is one file, `ops/lib/host-copy.testhost.mjs`, its steps as tests in order, a failed step skipping the rest; S4 extends it. The guard (`ops/lib/testhost-guard.mjs`, a name outside `node --test`'s patterns) accepts only a regular file owned by root as marker and fails the whole file before any test. Why: `node --test` runs files in parallel and each step needs the previous one; fail closed (DEV-D1). ADR: none. Amended by WS-D15 (2026-12-08): the migration's run is a second file, after this one, asked by name only (`NBS_TEST_MIGRATION=1`), which this file's steps skip.
- DEV-D8 (by: agent, from S4, to confirm): The copy's libvirt pool `default` (the copy's host file, DEV-R5) is defined by the chain when absent: a `dir` pool at `/var/lib/nbs-test-pool`, owned by `agent`, mode 755, started and autostarted. Why: no script defines a pool (on a host the user sets it up by hand, IMG-Q5), and `build-base-image` and `create-vm` run as the user and need it writable. Alternatives: `provision-vm`'s test-host steps (DEV-R4) define it (one more step the user runs by hand); libvirt's `/var/lib/libvirt/images` (root's, not writable by `agent`). ADR: none.
- DEV-D9 (by: agent, from S4, to confirm): The copy's base image takes its dotfiles from a local git repo, `/home/agent/.local/share/nbs-test-host/dotfiles` (the copy's `dotfiles.source`), committed by the chain from the files of the dev VM's chezmoi folder, which has no commit (DEV-Q4: the same content the VM received). The chezmoi folder itself is never changed. Why: `build-base-image` archives the source's last commit (IMG-R9). Alternatives: commit in the chezmoi folder (changes the user's dotfiles setup in the VM); a build option without dotfiles (test VMs without mise or claude on the PATH, unlike real ones). ADR: none.
- DEV-D10 (by: agent, from S4, to confirm): In the copy, `agent` plays the user: the chain gives it a test key `~/.ssh/id_ed25519` (no passphrase) when absent, never replacing one, and stops when the key there doesn't carry its comment (`nbs test-host copy (test key)`); `create-vm` and `provision-vm` use it as the user's key. Why: the dev VM holds only its push key, which nothing in the copy may read (DEV-R8); the scripts take the user's key from that path. Alternatives: a key option on both scripts (a contract change for a test). It also becomes a default identity of every SSH connection from the dev VM without an IdentityFile of its own (`nbs-host` names one); no machine authorizes it. If wrong: delete the two files. ADR: none.
- DEV-D11 (by: agent, from S4 gate, to confirm): The firewall checks from the test VM never aim outside the dev VM. Reached: the Internet and SSH to the copy's bridge. Refused, on the copy's host itself (input path): another port on the bridge, and the dev VM's outer address (port 22 and a test port). Refused, towards the LAN (forward path): a stand-in LAN machine at 10.254.0.2, in a network namespace of the dev VM joined by a veth pair, removed after the run; a control connection from the dev VM shows it listens. Not tested: VM to VM (one nested VM at a time fits in memory, DEV-Q1). Why: a refused destination on the real host or the LAN would be contacted if the copy's firewall failed (goals: never contact the host or LAN machines). ADR: none.
- DEV-D12 (by: agent, from S4 gate and review, to confirm): DEV-Q7's reuse, made exact: the chain reuses the newest base image while what it was built from is unchanged: the commit its manifest records against HEAD for `ops/build-base-image.mjs`, `ops/lib/base-image-content.mjs`, `ops/lib/base-image-plan.mjs`, `ops/lib/layout.mjs`, `ops/lib/libvirt.mjs`, `config/defaults.json`, the copy's host file and `skills/director/`, and its dotfiles commit against the copy's dotfiles repo (DEV-D9); otherwise it builds one. Commit to commit: uncommitted edits to the build scripts (which run from the working tree, unlike the director files, IMG-R14) don't trigger a build; run the chain from a clean checkout after changing them, or delete the copy's newest image. The test VM is removed and created again on every run (its files, and its push key from the copy's gate), so `create-vm` and the steps after it always run on the newest image; a build VM left by an interrupted run is destroyed first. Why: one nested VM at a time (DEV-Q1); a kept VM would test an old image and never run `create-vm` again. ADR: none.

## Rejected alternatives
- Host copy as a set of scratch folders only (no root, no libvirt): already what the integration tests do; it can't test accounts, sshd, nftables or VMs.
- Profile as a separate script (`make-test-host`): a second code path, against ADR-0008's "one code path".

## Slices
Feature flag: none (the profile is off unless `testHost` is set).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| DEV-S1 | Config key, pinned CPU mode, size drift reported by `create-vm` | DEV-R1, R2, R3 | usable alone: the key is off everywhere, the CPU mode is today's default | #22 | none | merged |
| DEV-S2 | `provision-vm` turns a `testHost` VM into a test host: packages, `libvirt` group, inner network, SSH drop-in, marker | DEV-R4 | usable alone: only acts with `testHost` | #24 | [S2](../reports/DEV/S2_2026-12-03-1621Z_provision-vm-test-host-steps.md) | merged |
| DEV-S3 | The copy's host config, the marker guard and the first test-host tests: host install, `agent` SSH kept, `add-project` seeded locally, VM firewall loaded | DEV-R5, R6, R7 (first half) | usable alone: tests outside the default patterns, guarded | #25 | [S3](../reports/DEV/S3_2026-12-03-2151Z_test-host-copy-guard-and-first-tests.md) | merged |
| DEV-S4 | Full chain in the copy: base image, test VM, authorize, provision, push through the gate, firewall from a test VM | DEV-R7 (second half), R8 | usable alone: test files only | #30 | [S4](../reports/DEV/S4_2026-12-04-1500Z_test-host-full-chain.md) | merged; reviewed (1 round + arbiter triage); chain 17/17 in the dev VM, test VM recreated each run |

### Slicing rationale
S1 is pure config and planning, testable with unit tests only, and settles the contract before anything uses it. S2 gives the dev VM what it needs without any test yet, and it is the one slice that changes the dev VM: the user runs it there by hand. S3 runs the host scripts in the copy without nested VMs, so it fits today's RAM and checks first that the copy can't lock the dev VM out. S4 needs the RAM answer (DEV-Q1) and a base image, so it comes last.

## Contracts
- `config/README.md`: `projects.<name>.testHost` (S1).
- `create-vm`: `--cpu host-passthrough`, drift notes (S1).
- `provision-vm`: the test-host steps (S2).
- `config/hosts/nbs-nobody-and-sons.json`; the `*.testhost.mjs` pattern and `/etc/nbs/test-host` marker (S3).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| DEV-R1 | unit | `ops/lib/config.test.mjs` |
| DEV-R2, R3 | unit | `ops/lib/create-vm-plan.test.mjs` |
| DEV-R4 | unit (plan), test host (applied, by hand in the dev VM) | `ops/lib/provision-vm-plan.test.mjs` |
| DEV-R5, R6 | unit (config parses, guard) | `ops/lib/config.test.mjs`, `ops/lib/testhost-guard.test.mjs` |
| DEV-R7, R8 | test host | `ops/lib/host-copy.testhost.mjs` |

## Closing
