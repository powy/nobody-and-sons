# Runbook: set a host up, per Linux family

`ops/install-host.mjs` reads the host's facts and shows them on the second line of its plan: the family, the package manager, libvirt's layout, the SSH service and whether it is in use, and SELinux's mode (spec `docs/specs/LNX-any-linux-host.md`, LNX-R1). This page says what to expect per family and what to do by hand where the script stops. Always run the dry run first and read the plan:

```
sudo "$(command -v node)" ops/install-host.mjs --dry-run
```

- `sudo` with the full path to `node`: sudo's own `PATH` usually has no `node`.
- `install-host` changes nothing in a dry run, and stops (changing nothing) when something must be decided by you. Run it again after each fix: it only does what is still missing.

## Debian, Ubuntu (`apt-get`)
1. Run the dry run, then the real run (the same command without `--dry-run`).
2. Missing packages come with `apt-get install`. apt also installs their *Recommends*: on a headless host, `virtinst` may bring desktop packages (LNX-D8). To avoid them, install the listed packages yourself first with `sudo apt-get install --no-install-recommends <packages>`, then run `install-host` again.
3. The VMs' SSH server is Ubuntu's `ssh.socket` (VM-R6).

## Fedora (`dnf`)
1. Run the dry run, then the real run. It installs the missing packages under Fedora's names, in one `dnf install`.
2. **libvirt** runs as separate daemons there (`virtqemud`, `virtnetworkd`…). The first run enables their sockets; libvirt's `default` network and `clean-traffic` filter are read on the next run, which installs their config packages, restarts the daemons that read them and starts the network (LNX-S4b). Run `install-host` a second time, as it says.
3. **SSH:** `install-host` sets `sshd.service` up for the VMs (LNX-R5): the factory's `/etc/ssh/sshd_config.d/10-nbs.conf`, and a drop-in that starts `sshd` after libvirt's network and keeps retrying (every 5 s, slowing to every 5 minutes) until the bridge exists. Before `sshd` restarts, `sshd -t` checks the config and `sshd -T` must show the factory's address on port 22 and `AllowUsers factory`.
4. **SELinux** (enforcing by default): `install-host` labels `factory`'s `.ssh` `ssh_home_t` with a local rule (`semanage fcontext`, then `restorecon`), and installs `policycoreutils-python-utils` (for `semanage`) if missing (LNX-R6). Check it: `sudo ls -Zd /var/lib/factory/.ssh` shows `ssh_home_t`; `sudo semanage fcontext -l -C` lists the rule.

## Bazzite and other image-based Fedora (`rpm-ostree`)
`install-host` never layers packages nor reboots (LNX-D2).
1. The dry run stops with the exact line, for example: ``sudo rpm-ostree install virt-install xorriso …``. Run it, then reboot (layered packages apply at the next boot).
2. Run `install-host` again. Repeat if it gives another line (for example `semanage`'s package).
3. **Paths under `/var`:** on these systems `/opt`, `/srv` and `/home` are links into `/var`. Check that the factory's folders resolve there and survive an update:
   ```
   readlink -f /opt/nbs /srv/nbs      # /var/opt/nbs and /var/srv/nbs
   ```
4. **firewalld** runs on Bazzite. After `vm-firewall` installed the factory's tables, check they survive a firewalld reload:
   ```
   sudo firewall-cmd --reload
   sudo nft list tables | grep nbs_vm   # the factory's tables are still there
   ```
   If they are gone, run `sudo node ops/vm-firewall.mjs` again and report it: the factory's unit must then reload after firewalld.

## An SSH server already in use (every family)
If you reach the host by SSH, `install-host` stops instead of taking that server over (LNX-R4). It says what it would write. Choose one:
- **Share it on purpose** (`sshd.service` only, e.g. Fedora): add a drop-in numbered below 10, for example `/etc/ssh/sshd_config.d/05-me.conf`:
  ```
  AllowUsers you another-account   # every account that logs in today
  ListenAddress 0.0.0.0            # reaches libvirt's bridge too, also at boot
  ```
  Then `sudo sshd -t && sudo systemctl restart sshd`, check you can still log in from a second terminal, and run `install-host` again. Your login settings (passwords, root login) stay yours; the factory adds only `AllowUsers factory` (LNX-D13).
- **Ubuntu's `ssh.socket`:** sharing isn't set up by `install-host` (a wildcard address beside the bridge's makes the socket fail). Set the VMs' SSH server up by hand.

## The VM firewall (every family)
- **After changing libvirt's layout** (for example enabling `libvirtd.service` on Fedora, as older guides say), run `sudo node ops/vm-firewall.mjs` again: the new daemon is tied to the firewall only then (LNX-D10).
- **If the rules ever fail to load,** libvirt's daemons refuse to start (fail-closed, VM-D10), and `vm-firewall` can't repair it alone (it reads the network through libvirt). Put the last good file back (or fix `/etc/nbs/vm-firewall.nft`), then:
  ```
  sudo nft --check -f /etc/nbs/vm-firewall.nft     # must print nothing
  sudo systemctl reset-failed nbs-vm-firewall.service
  sudo systemctl start nbs-vm-firewall.service     # then libvirt: libvirtd, or the virtqemud and virtnetworkd sockets
  sudo node ops/vm-firewall.mjs                    # nothing left to fix
  ```
