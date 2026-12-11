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
node ops/nbs.mjs pr <name> --sync         # sudo; brings main into the mailbox
node ops/nbs.mjs project init <name>      # again: VM, keys, provisioning
```

In the dry run, `authorize-vm` and `provision-vm` stop because the VM doesn't exist yet: expected.

The last run stops at the Claude login, which is done by hand once per VM (VM-R9):

```
ssh nbs-<name>
claude                                    # /login, approve in the browser, /exit, then exit
node ops/provision-vm.mjs <name>          # ends with "Claude answers in nbs-<name>"
```

## 3. Start
The director's goals go in the VM: `~/director/<name>/goals.md`, committed there. Then `node ops/nbs.mjs start <name>`.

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
