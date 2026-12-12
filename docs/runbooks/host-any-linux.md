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
   - **At boot, the network may not come up** (seen on Fedora Atomic, 2026-12-12): `virtnetworkd` starts only when something connects to its socket, and nothing does at boot, so the `default` network (autostart or not) and its bridge `virbr0` are missing. `sshd` then keeps retrying (`systemctl is-active sshd` says `activating`; its journal: `Bind to port 22 on 192.168.122.1 failed: Cannot assign requested address`). Fix, once:
     ```
     sudo virsh -c qemu:///system net-autostart default
     sudo systemctl enable --now virtnetworkd.service
     ip -4 addr show virbr0                # 192.168.122.1
     sudo systemctl restart sshd
     ```
     Then reboot and check both again. To read `sshd`'s own error without systemd's explanations: `journalctl -u sshd -b --no-pager -o cat | grep -v '^░' | tail -15`.
3. **SSH:** `install-host` sets `sshd.service` up for the VMs (LNX-R5): the factory's `/etc/ssh/sshd_config.d/10-nbs.conf`, and a drop-in that starts `sshd` after libvirt's network and keeps retrying (every 5 s, slowing to every 5 minutes) until the bridge exists. Before `sshd` restarts, `sshd -t` checks the config and `sshd -T` must show the factory's address on port 22 and `AllowUsers factory` (on a shared sshd, `factory@<the VMs' subnet>`, LNX-D15).
4. **SELinux** (enforcing by default; a permissive or disabled host gets no label, so after `setenforce 1` or switching `/etc/selinux/config` to enforcing, run `install-host` again): `install-host` labels `factory`'s `.ssh` `ssh_home_t` with a local rule (`semanage fcontext`, then `restorecon`), and installs `policycoreutils-python-utils` (for `semanage`) if missing (LNX-R6). Check it: `sudo ls -Zd /var/lib/factory/.ssh` shows `ssh_home_t`; `sudo semanage fcontext -l -C` lists the rule.
   When a VM won't start, virt-install's last message (`Unable to open file …console.log: Permission denied`, or `Unable to delete file …`) is often only its cleanup after the real failure. Read what SELinux refused: `sudo ausearch -m avc -ts recent | tail -20` (`permissive=0` lines are real refusals; `permissive=1` ones only log). Met on Fedora Atomic (2026-12-11), each with its fix:
   - **libvirt's own folders mislabelled:** `virsh net-start default` fails even as root with `cannot create directory /var/lib/libvirt/dnsmasq: Permission denied`, and `ls -Zd /var/lib/libvirt` shows `var_t` instead of `virt_var_lib_t` (no AVC may be logged). Preview, then put Fedora's own labels back (nothing is loosened):
     ```
     sudo restorecon -n -v -R /var/lib/libvirt /var/cache/libvirt /var/log/libvirt
     sudo restorecon -R /var/lib/libvirt /var/cache/libvirt /var/log/libvirt
     ```
   - **The root carries the home's label:** a root moved out of the home with `mv` keeps `user_home_t`, which `virtlogd` may not enter (AVC: `virtlogd` denied `search` on the root). `sudo restorecon -R <root>` gives it `var_t`; `vms/` keeps `virt_image_t` through `install-host`'s rule. Preview with `-n -v` first: no line for `vms/` should appear.
   - **The base image build's console log:** `build-base-image` gives its build VM a console file in `vms/`, and Fedora's policy doesn't let `virtlogd` create files in a `virt_image_t` folder (AVC: `virtlogd_t` denied `write` on the folder `vms`). Until the engine puts that log elsewhere, make only `virtlogd` permissive for the build, then put it back, success or not:
     ```
     sudo semanage permissive -a virtlogd_t
     node ops/nbs.mjs factory init                  # or ops/build-base-image.mjs
     sudo semanage permissive -d virtlogd_t
     sudo semanage permissive -l                    # virtlogd_t no longer under "Customized"
     ```
     Every base image rebuild on such a host needs it. The project VMs have no console file: not concerned.

## Bazzite and other image-based Fedora (`rpm-ostree`)
`install-host` never layers packages nor reboots (LNX-D2).
1. The dry run stops with the exact line, for example: ``sudo rpm-ostree install virt-install xorriso …``. Run it, then reboot (layered packages apply at the next boot). To skip the reboot, add `--apply-live`: the packages work at once and stay after the next boot.
2. Run `install-host` again. Repeat if it gives another line (for example `semanage`'s package).
3. **Group `libvirt`:** system groups live in `/usr/lib/group` there, which `usermod` doesn't change. Copy the group into `/etc/group` first, then join it and log out and in:
   ```
   grep -q '^libvirt:' /etc/group || grep '^libvirt:' /usr/lib/group | sudo tee -a /etc/group
   sudo usermod -aG libvirt "$USER"
   ```
4. **The factory's root:** `/home` is a link to `/var/home`, and the engine never follows a link in the root's path. Put the root at `/var/nobody-and-sons` ([install-factory.md](install-factory.md#0-choose-the-root)).
5. Everything under "Fedora" above applies too: separate libvirt daemons, `sshd.service`, SELinux enforcing.
6. **Paths under `/var`:** on these systems `/opt`, `/srv` and `/home` are links into `/var`. Check that the factory's folders resolve there and survive an update:
   ```
   readlink -f /opt/nbs /srv/nbs      # /var/opt/nbs and /var/srv/nbs
   ```
7. **firewalld** runs on Bazzite. After `vm-firewall` installed the factory's tables, check they survive a firewalld reload:
   ```
   sudo firewall-cmd --reload
   sudo nft list tables | grep nbs_vm   # the factory's tables are still there
   ```
   If they are gone, run `sudo node ops/vm-firewall.mjs` again and report it: the factory's unit must then reload after firewalld.

## An SSH server already in use (every family)
If you reach the host by SSH, `install-host` stops instead of taking that server over (LNX-R4). It says what it would write. Choose one:
- **Share it on purpose** (`sshd.service` only, e.g. Fedora), only if your sshd listens on every address today (no `ListenAddress` set anywhere): it then serves SSH on every interface; the factory's file allows `factory` from the VMs' subnet only (`AllowUsers factory@192.168.122.0/24` with libvirt's default network, LNX-D15; its keys run only the gate). Add a drop-in numbered below 10, for example `/etc/ssh/sshd_config.d/05-me.conf`:
  ```
  AllowUsers you another-account   # every account that logs in today
  ListenAddress 0.0.0.0            # reaches libvirt's bridge too, also at boot
  ListenAddress ::                 # keep IPv6: with any ListenAddress set, sshd no longer adds it by itself
  ```
  Before restarting, check what sshd will listen on: `sudo sshd -t && sudo sshd -T | grep -i '^listenaddress'` must show only `0.0.0.0:22` and `[::]:22`. A specific address beside `0.0.0.0` (already set in another file) is bound first and makes `0.0.0.0` fail: everyone off that address is locked out. Then `sudo systemctl restart sshd`, check from a second terminal (over IPv6 too if you use it) that you can still log in, and run `install-host` again. Your login settings (passwords, root login) stay yours; the factory adds only `AllowUsers factory` (LNX-D13).
- **Your sshd is limited on purpose** (to a LAN or VPN address): don't share it this way. Set the VMs' SSH server up by hand.
- **Ubuntu's `ssh.socket`:** sharing isn't set up by `install-host` (a wildcard address beside the bridge's makes the socket fail). Set the VMs' SSH server up by hand.

## Downloads on a slow network (every family)
`build-base-image` fails three times in about a second each with `download failed: … ETIMEDOUT`, while `curl` fetches the same address. Node's `fetch()` tries each of the server's addresses with a connect limit of 250 ms (its address-family selection), and a connection that takes longer fails on every address. Measure it: `curl -4 -o /dev/null -sS -w 'connect %{time_connect}s\n' https://cloud-images.ubuntu.com/` (0.6 s on the network of 2026-12-11, met on both hosts). Raise the limit for the run:

```
NODE_OPTIONS=--network-family-autoselection-attempt-timeout=3000 node ops/nbs.mjs factory init
```

`--dns-result-order=ipv4first` doesn't help: it changes the order, not the limit. `sudo` drops `NODE_OPTIONS`: it reaches the steps that run as you, such as `build-base-image`.

## The VM firewall (every family)
- **After changing libvirt's layout** (for example enabling `libvirtd.service` on Fedora, as older guides say), run `sudo node ops/vm-firewall.mjs` again: the new daemon is tied to the firewall only then (LNX-D10).
- **If the rules ever fail to load,** libvirt's daemons refuse to start (fail-closed, VM-D10), and `vm-firewall` can't repair it alone (it reads the network through libvirt). There is no saved copy: `vm-firewall` replaces the file in place, and only after `nft --check` accepted the new one, so a broken file comes from an edit by hand. Fix `/etc/nbs/vm-firewall.nft` until `nft --check` accepts it (or write a minimal one with only the two `delete table` pairs at its top, which loads and filters nothing, then let `vm-firewall` write the real one), then:
  ```
  sudo nft --check -f /etc/nbs/vm-firewall.nft     # must print nothing
  sudo systemctl reset-failed nbs-vm-firewall.service
  sudo systemctl start nbs-vm-firewall.service
  # then libvirt, by layout:
  sudo systemctl reset-failed libvirtd.service && sudo systemctl start libvirtd.service                         # libvirtd
  sudo systemctl reset-failed virtqemud.service virtnetworkd.service virtqemud.socket virtnetworkd.socket \
    && sudo systemctl start virtqemud.socket virtnetworkd.socket                                                # separate daemons
  sudo node ops/vm-firewall.mjs                    # writes the real rules; then nothing left to fix
  ```
  With the minimal file, the VMs run unfiltered until `vm-firewall` has run: start no VM in between.
