# Runbook: install the factory on a machine

The whole install, from an empty machine to a project's director running. Written from the installs of 2026-12-11 and 12: xtortank (Ubuntu) and xseviper (Fedora Atomic, SELinux enforcing). What differs per Linux family, and the stops met on the way, are in [host-any-linux.md](host-any-linux.md).

## 0. Choose the root
One folder holds the whole instance (ADR-0023, `docs/layout.md`): `<disk>/nobody-and-sons`, for example `/scald/nobody-and-sons`. `factory init` fills it with `projects/`, `exchange/` and `vms/`; `nbs-instance/sources/` is the engine checkout the host runs, `main` only. Every `nbs` command runs from there. After a merge: `git pull`, then `node ops/nbs.mjs factory update`.

- **A real path, with no link on it:** the engine never follows a link in the root's path (WS-R6). Check with `realpath <root>`. On image-based Fedora, `/home`, `/srv` and `/opt` are links into `/var`: use `/var/nobody-and-sons` (no link, your home stays closed, and VM disks stay away from the home's SELinux labels).
- **Yours, 755, and no parent writable by group or others.** `namei -l <root>` shows every level.
- **Moved a folder with `mv` on a host with SELinux enforcing?** `mv` keeps the labels it had: run `sudo restorecon -R <root>` ([host-any-linux.md](host-any-linux.md#fedora-dnf)).

## 1. The factory (once per machine)
Before: `gh auth status` is logged in, and the host's name is final (`hostnamectl hostname`): the host file is found by that name.

```
umask 022
mkdir -p <root>/nbs-instance
chmod 755 <root> <root>/nbs-instance
gh repo clone powy/nobody-and-sons <root>/nbs-instance/sources
cd <root>/nbs-instance/sources
```

Write `config/hosts/<hostname>.json` (local, ignored by git; keys in `config/README.md`):

```
{
  "layout": "split",
  "paths": { "root": "<root>" },
  "git": { "name": "...", "email": "..." }
}
```

Join the group `libvirt` (`install-host` doesn't add you; on image-based Fedora, see host-any-linux first), then:

```
node ops/nbs.mjs factory init --dry-run
node ops/nbs.mjs factory init             # asks for sudo; the base image takes about 8 minutes
```

In the dry run, two stops are expected: `vm-firewall` asks to be run with sudo, and on a new host `build-base-image` says "libvirt pool nbs: virsh failed (is your user in group libvirt?)" because the pool doesn't exist yet (`install-host` makes it). Anything else: fix it and run the dry run again.

During the build, after virt-install's "Domain creation completed", nothing is printed until the VM powers off: cloud-init is installing the image inside it (at most 45 minutes). Follow it with `sudo tail -f <root>/vms/nbs-base-*.console.log`.

Then:
1. Log out and in. `id` lists `factory` and `libvirt`.
2. Reboot once, and check that the VMs' SSH server and network come up alone: `ip -4 addr show virbr0` shows `192.168.122.1`, and `systemctl is-active sshd` (or `ssh.socket` on Ubuntu) says `active`.

## 2. A project
**Sizes.** Each project's VM takes its `memoryGiB` while it runs. Leave at least 4 GiB to the machine itself: on a 16 GB laptop, run one VM at a time. The factory's own dev VM (`"testHost": true`) runs VMs inside it: give it about 8 GiB, and check that nested virtualization is on (`cat /sys/module/kvm_intel/parameters/nested`, or `kvm_amd`: `Y` or `1`).

Add the project to the host file:

```
"projects": {
  "<name>": { "github": "powy/<repo>", "vm": { "memoryGiB": 4 } }
}
```

Before: `~/.ssh/id_ed25519` exists (it logs you in to the VMs). From `nbs-instance/sources`:

```
ssh-add ~/.ssh/id_ed25519
node ops/nbs.mjs project init <name> --dry-run
node ops/nbs.mjs project init <name>      # sudo; stops before create-vm: main isn't in the mailbox yet (ADR-0015)
gh repo clone powy/<repo> <root>/projects/<name>-ws/<name>
node ops/nbs.mjs pr <name> --sync         # brings main into the mailbox now (no password once install-host has run, ADR-0025)
node ops/nbs.mjs project init <name>      # again: VM, keys, provisioning
```

After that, the `nbs-sync-main` user timer (installed by `nbs factory init|update`) brings GitHub's `main` into every mailbox every 15 minutes (FLW-R1). Its log: `journalctl --user -u nbs-sync-main` (a failure is said once per commit, FLW-D23, so look back to its first run); a failed run shows in `systemctl --user --failed`. The timer runs with nobody logged in, so the checkout's remote needs a credential usable then:
- **SSH:** a key without a passphrase, or one given by `core.sshCommand` (kept by the timer); a key held only by your ssh-agent isn't there.
- **HTTPS with `gh`:** `gh auth status` must not say the token is in the keyring (locked without a session); `gh auth login --insecure-storage` stores it in a file.

Check it as the timer runs: `systemd-run --user --wait --pipe git -C <checkout> ls-remote origin refs/heads/main`. A sync you run yourself (`nbs pr`) while the timer's runs for the same project: one of them says "another sync … is running" and changes nothing; the timer's then counts as done.

Once the VM has pushed branches, `node ops/nbs.mjs pr <name> --check` lists the ones not in `main`, each with its base, title, pull request, problems and what its checks record proves for its tip, as the last hourly copy brought it (SND-R2, SND-R3). It sends nothing, asks nothing and needs no terminal, so a script can run it: it exits 0 when no branch has a problem, 1 otherwise. With `--json` the same facts are one JSON document on standard output, and every other line goes to standard error (SND-R4; its fields are under Contracts in `docs/specs/SND-send-without-typing.md`); when the whole run stops, standard output is empty. Its first run on a host is also the check that the wrapper runs without a password: the line `+ sudo -n -u factory /opt/nbs/bin/nbs-bundle-branches <name>` must not be followed by `a password is required`.

Each branch of that list is `ready`, or says why not. `node ops/nbs.mjs pr <name> --ready` sends the ready ones, bases first, after one approval on the terminal that also names those left out and why (SND-R5); with `--dry-run` it only says what it would do. It relies on the checks records of the last hourly copy, whose age it gives. A `vm:` line under a branch is work its VM still has on it, from the same copy: a correction sent since then isn't seen (SND-R9).

With `--prepare` (`node ops/nbs.mjs pr <name> <branch>... --prepare`, or `--ready --prepare`) the same checks end with a plan instead of a question: it syncs `main`, shows what the approval would show, writes the plan to `<root>/nbs-instance/state/pr/<name>/plans/<digest>.json` and prints that path, then the digest on its last line (SND-R6). It pushes nothing and needs no terminal. The file holds each description whole, where the list shows its first lines. With a problem, or nothing to send, no plan is written. The next `--prepare` removes the plans older than a day.

In the dry run, `authorize-vm` and `provision-vm` stop because the VM doesn't exist yet: expected.

The last run stops at the Claude login, which is done by hand once per VM (VM-R9):

```
ssh nbs-<name>
claude                                    # /login, approve in the browser, /exit, then exit
node ops/provision-vm.mjs <name>          # ends with "Claude answers in nbs-<name>"
```

### Optional: the general review by another model (CUT-R8)
It runs Codex, signed in by hand once per VM, like Claude: no image holds a credential.

1. In the host file (`config/hosts/<host>.json`), set `"vm": { "generalReview": true }`, then build an image: `node ops/build-base-image.mjs`. The build fails if Codex can't run a command in its sandbox. VMs created from that image have what the review needs.
2. Sign Codex in, in each VM:
   ```
   ssh nbs-<name>
   codex login --device-auth                 # open the address it gives, enter the code
   codex login status
   ```
3. Check that it reads code, still in the VM: from the checkout, `codex exec --sandbox read-only "Run git log -1 --format=%H and give me its output only"` must answer the checkout's last commit.
4. Name the review's command in the VM, in `~/director/<project>/settings.json`, key `generalReviewCommand` (CUT-R6): the loop gives it to each session with `origin/<base>` after it, so it must take the base as its last argument. Set it only once `provision-vm` has installed a loop that knows the key: an older one refuses an unknown setting and starts nothing. It applies from the next session.

**A VM created from an older image** keeps working without it; `provision-vm` doesn't add it. Create the VM again from the new image. Or, only if `codex --version` there gives the `codex.version` of `config/defaults.json` (the helper must be of the same release), add the three parts by hand, in the VM:
```
v=<codex.version>
sum=<codex.helperSha256 of the platform>
f=codex-code-mode-host-x86_64-unknown-linux-musl   # aarch64 on arm64
cd "$(mktemp -d)"
curl -fLO https://github.com/openai/codex/releases/download/rust-v$v/$f.tar.gz
# The program Codex runs commands through, installed only if its checksum is right:
echo "$sum  $f.tar.gz" | sha256sum --check --strict && tar -xzf $f.tar.gz && install -m 755 $f ~/.local/bin/codex-code-mode-host
sudo apt-get install -y bubblewrap           # makes the sandbox
sudo tee /etc/apparmor.d/bwrap <<'EOF'       # lets bubblewrap create a user namespace, which Ubuntu refuses by default
abi <abi/4.0>,
include <tunables/global>
profile bwrap /usr/bin/bwrap flags=(unconfined) {
  userns,
  include if exists <local/bwrap>
}
EOF
sudo apparmor_parser -r /etc/apparmor.d/bwrap   # loads it now; the next boots load it by themselves
```
Then prove it from the host, without a sign-in, as the build does (no output and exit 0 when it works):
```
ssh nbs-<name> '/opt/nbs/node/bin/node --input-type=module - ~/.local/bin/codex' < ops/lib/codex-sandbox-proof.mjs
```

## 3. Start
The director's folder is in the VM, `~/director/<name>/`, a git repository of its own. Two files, both committed there (DIR-Q4):
- `goals.md`: the goals, long-term goals and rules. The loop doesn't take work from it.
- `roadmap.md`: the work, in order, one item per line, which is what the loop runs (DIR-R4, format in `docs/specs/DIR-director.md`, contract "roadmap.md"):
  ```
  - spec-pages: Write the pages' spec
  - home-page: Build the home page
    - after: spec-pages
  ```
  An empty or finished roadmap starts nothing ("the roadmap is done"), unless `keepGoing` is true in `settings.json`: the loop then asks a session to append items serving `goals.md` (DIR-R5, DIR-D19).

Then `node ops/nbs.mjs start <name>`, and follow the loop: `ssh nbs-<name> tail -f '~/.agent-workflow/logs/<name>/director/loop.log'`.

### Limit the unmerged branches
To keep the director from building far ahead of your merges, set `"unmergedLimit": 6` (any whole number from 1) in `~/director/<name>/settings.json` in the VM (ROL-R20). Set it only once `provision-vm` has installed a loop that knows the key: an older one refuses an unknown setting and starts nothing.
- While that many delivered branches are unmerged, no new item starts. Running and interrupted tasks, retries, corrections and refreshes go on. `status.json` says `waiting`, with the count and the limit.
- A merge frees a place at the loop's next step. Without the key there is no limit.
- A delivered branch that you will never merge counts too: raise the limit for it.

### Pause the director
To merge or update branches with nothing moving under you, without ending a session (`nbs director stop` ends it):
```
node ops/nbs.mjs director pause <name>    # what runs ends and is delivered, then nothing starts
node ops/nbs.mjs director resume <name>   # work starts again at the next step
```
- The branches you merge on `main` are still recorded meanwhile. The others are not brought up to date before the resume.
- `status.json` in the director's folder says `paused` and since when; `nbs start` and `nbs director start` say it too. A stop, a start or a restart of the VM leaves the pause as it is.
- `older than this command` in the answer means that the VM's loop would ignore the pause: see "Update a VM's director" below.

### Send a roadmap from the host
Prepare a folder on the host with any of `roadmap.md`, `goals.md`, `settings.json`, `cuts/` and `briefs/` (text files, 256 KiB each and 2 MiB in all, no link, no name starting with a dot), then, with the VM running:
```
node ops/nbs.mjs director send <name> <folder> --dry-run   # the VM's check, and the files that would change
node ops/nbs.mjs director send <name> <folder>             # the same check, then the install
```
- The check is the loop's own parser, on the director's folder as it would be after the install. When it finds a problem, nothing is installed and each problem is listed. An item already started, unless it is merged, must keep its line and its options.
- A name the folder lacks stays as it is in the VM. A sent `cuts/` replaces the whole one; a sent `briefs/` only adds or replaces files. Items not started that the sent roadmap lacks are removed, and named: the ones the loop added by itself (`keepGoing`) too, so start from the VM's present roadmap.
- What is replaced or removed is copied to `sent/<stamp>/` in the director's folder, and nothing else is: that folder alone is not the state before the send. To go back, copy the present `roadmap.md`, `goals.md`, `settings.json`, `cuts/` and `briefs/` from the VM, put the files of `sent/<stamp>/` over them, delete from the copy the files the send had added (its output names every file it installed), and send the copy. A file or a brief the send had added is not removed by that: delete it by hand in the VM. The same check applies: an item started since then must keep its present line.
- The director may be running: it reads the new files at its next step. An item it chooses during the very step of the send can still start from the old roadmap's text: stop the director first when that matters. One that is stopped is not started.
- `usage: nbs-director check` or `No repo at …/check` in the answer means the VM's director is older than this command: see "Update a VM's director" below.

### Several builders at once
A project has one builder at a time until its VM has proved that it can run several full checks together (DIR-R16). Prove first, then set the number, with the VM running and its director started (a stopped one takes the request at its next start). When the full check builds Docker images, its command must also remove them, even when it fails, and keep the checks' exit status: `trap 'docker compose down -v --rmi local' EXIT; <the checks>`, never `<the checks>; docker compose down …`, which would pass whatever the checks said. With several builders each copy is a Compose project of its own, and the images and volumes it leaves stay on the VM's disk. With one builder that project isn't set: a Compose file with a fixed `name:` then makes the copy and the checkout one project, and `down -v` would delete the checkout's volumes, so remove the `name:` first. Whatever the project, a `container_name:`, a volume's or network's own `name:`, a fixed `image:` tag and a published port are shared by every copy. A check cut by its time limit or by a stop doesn't run the trap: remove by hand what it leaves.
```
node ops/nbs.mjs director prove-builders <name> 2 --dry-run   # what would run
node ops/nbs.mjs director prove-builders <name> 2             # asks the director for the proof, from 2 to 8
```
1. The director runs it once its sessions have ended, and starts nothing new before it: one full check alone, then as many at the same moment, on `main`.
2. Read the result in its log (`2 full checks at once passed: 610 s, 640 s; one alone: 420 s; …`): more builders are worth it only while each check doesn't slow down too much.
3. If it passed, set `"maxConcurrentTasks": 2` in the project's `settings.json`. Above the proven number, the setting waits: `status.json` says `2 builders: 3 asked, 2 proven`.

Changing `fullCheckCommand` voids the proof, and so does a full check that fails beside another and then passes alone: the log and `status.json` say it, and one builder runs until a new proof.

### The big tests, in their queue
A project whose GitHub runs more than its full check can have the director run that too, before its branches are sent (CHK-D10). Set in the project's `~/director/<project>/settings.json`:
- `"suiteCommand"`: the command of the big tests, those that need much memory, an emulator or fixed ports, and whatever else GitHub runs on a pull request. They never run two at a time, so they come out of `fullCheckCommand`. It exits 75 when the environment failed, and removes the images and volumes it makes, as above. It always runs as a Compose project of its own: remove a fixed `name:` from the Compose file first, here too.
- `"suiteWhen"`: `"stack"` (the default: once per stack, on its top), `"branch"` (every branch), `"idle"` (once per stack, only when no task can start) or `"asked"` (never by itself).
- `"suiteHours"`: the longest a run may take, its second run included (2 by default). Tasks wait for it, unless the proof below says otherwise.
- `"suiteCorrections"`: when they fail, the loop finds the lowest branch of the stack that fails and writes its own correction for it, in `corrections/`, at most this many times for a branch (2 by default; 0: none, CHK-D11). After them the branch is `failing`: correct it with `nbs correct`, or raise the number.

`status.json` says under `suite` what runs and since when, what waits, and the branches that failed, with the log and whether the loop corrects them. A tip that has a result is not run again by itself: after a failure that came from the setting (a wrong command, too few hours), fix it, then ask for the tests (below), a failed branch by its name. To let the big tests run while sessions work, prove the builders again once `suiteCommand` is set (`director prove-builders`, above): the proof then runs them beside the full checks. With one builder, a proof of 2 is enough.

To have them run before the next item, whatever `suiteWhen` says (CHK-D12), with the VM running:
```
node ops/nbs.mjs director suite <name> --dry-run      # the stacks that would be run
node ops/nbs.mjs director suite <name>                # every stack whose top lacks a pass
node ops/nbs.mjs director suite <name> feat/<slug>    # that branch's stack, up to it
```
`status.json` lists the request under `suiteRequests` until its results are there.

### Files of the kit left in a checkout
`provision-vm` never puts the project kit into the checkout (VM-R19): the agents' instructions are at the user level in the VM. A VM provisioned before 2026-12-15 may still hold the kit's files, uncommitted, in its checkout, and the loop starts nothing until they are dealt with ("uncommitted changes in … nothing starts"): delete them in the VM (`git status --porcelain` lists them as untracked), or adopt them in the project by its own PR.

## Update a VM's director
A change to `skills/director/` (its rules, the loop, its service) reaches a VM at its next `provision-vm` (VM-R18), never while the director runs. After the merge:
```
git pull
node ops/nbs.mjs factory update
node ops/nbs.mjs director stop <name>
node ops/provision-vm.mjs <name>
node ops/nbs.mjs start <name>
```
Before that `provision-vm`, set `fullCheckCommand` in the project's `~/director/<project>/settings.json` (CHK-R2): the shell command that runs the project's full checks, slow suites included. Until it is set, the director starts no task and says so (a `checks` hold in `status.json`, CHK-R3); `"true"` says the project has nothing to run. The command exits 0 when everything passes and 75 when the environment, not the code, failed (Docker unreachable, say): the task is then blocked with the log's tail. The loop reuses a pass that a session recorded for the same commit with `nbs-director full-check`; `"reuseFullCheck": false` makes it always run the command itself (CHK-D6). A command that fails is run once more, and a pass is then said flaky in the checks record and the review copy; `"fullCheckRuns": 1` turns that off (CHK-D7). A branch that changes only documents (`docs/`, `.md`, `.txt`) gets `checkCommand` alone, never the full check or the big tests (CHK-D13). If the project builds or tests its documents (pages generated from them, examples run as tests), leave those out with its own list, `"documentPaths": ["docs/specs/**", "*.md"]` say (`*.md`: the root's files only), or turn the rule off with `"documentPaths": []`. Update the host with the VM: an older host shows such a branch as not ready. A conflict of a few lines with `main` gets a short session and the light check, then the stack's full check; `"upkeepSmallFiles": 0` gives every conflict the long session (FLW-D25). `fullCheckCommand` runs everything the task's checks need: whatever `checkCommand` runs, and the slow suites too (a task's push no longer runs `checkCommand`). Until CHK-S3, keep `checkCommand` as it is: the refreshes and the upkeep and impact sessions' results are still checked with it alone, so don't trim the slow suites out of it yet. `nbs start` says when the VM's director files are not the factory's (CMD-R16). The commit installed is in `/etc/nbs/director-files` in the VM. A VM made before the loop service (DIR-S2b) moves from the tmux director to the service at this `provision-vm`: it gets the unit and `agent` lingers, so the service outlives the SSH session (VM-D26).

Also before that `provision-vm`, check that `checkCommand` works in a fresh worktree: a refresh, an upkeep session and an impact session run it in `~/<project>-corrector`, not in the checkout, and nothing is installed there the first time (ROL-R8, ROL-Q16). In the VM, from `~/<project>`:
```
git worktree add --detach /tmp/fresh-check origin/main   # a second working folder of the same repository
cd /tmp/fresh-check
sh -c '<your checkCommand>'; echo "exit $?"              # must say 0
git status --porcelain                                   # must say nothing: what it installs is ignored by git
cd ~/<project>
git worktree remove --force /tmp/fresh-check
```
If it fails for want of dependencies, start the command with their installation (`npm ci && …`). Otherwise every refresh fails its check, and each failure starts an upkeep session. A refresh's merge comes before that installation. It skips the commit hooks, except `prepare-commit-msg` and `post-checkout`: if the project has one of these two, it must work without the dependencies.

## Reinstall in another root
The engine moves neither a libvirt pool (HOST-D8) nor a split root to another one. With no VM to keep (xtortank, 2026-12-12, from `/scald/code` to `/scald/nobody-and-sons`):

1. Make the new root and its `sources` clone (section 1), with the new root in the host file.
2. Forget the old pool; its files stay where they are:
   ```
   virsh -c qemu:///system pool-destroy nbs      # stops the pool (deletes nothing)
   virsh -c qemu:///system pool-undefine nbs
   ```
3. `node ops/nbs.mjs factory init`: it makes the new `vms/`, the pool there, and a new base image. Then add each project again (section 2), with a new clone in the new `projects/`.
4. Remove the old root's `vms/` and `exchange/` (`sudo rm -rf`: root and `factory` own them), then its `nbs-instance/` and old checkouts. The projects' log keys in `/var/lib/factory/vm-keys/` stay valid.
