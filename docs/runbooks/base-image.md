# Runbook: build the base image

The script `ops/build-base-image.mjs` does all of this in one command. This page is the same build step by step, by hand, with what each command does, so it can be understood and done without the script (spec IMG-Q1). Everything runs as you: being in group `libvirt` is enough, no `sudo`.

Values below are from `config/defaults.json`; `$POOL` is the folder of your libvirt pool (`virsh pool-dumpxml scald | grep path`).

## 1. Get the Ubuntu cloud image, checked
```
curl -fL -o $POOL/ubuntu-24.04-server-cloudimg-amd64-20261017.img \
  https://cloud-images.ubuntu.com/releases/24.04/release-20261017/ubuntu-24.04-server-cloudimg-amd64.img
sha256sum $POOL/ubuntu-24.04-server-cloudimg-amd64-20261017.img   # must equal baseImage.sha256.amd64
chmod 444 $POOL/ubuntu-24.04-server-cloudimg-amd64-20261017.img   # never modified afterwards
```
- A *cloud image* is a ready-installed Ubuntu Server disk (qcow2) that configures itself at first boot with **cloud-init**, from a small "seed" it finds attached.
- The dated folder (`release-20261017`) never changes, unlike `release/`, so the checksum stays valid.

## 2. Write the seed
The two files are generated from the config by `ops/lib/base-image-content.mjs`; after a build they stay in the pool for reference. The script writes `nbs-base-<stamp>.seed/user-data` and `meta-data`, then:
```
xorriso -as mkisofs -output nbs-base-<stamp>.seed.iso -volid cidata -joliet -rock user-data meta-data
```
- **NoCloud seed**: cloud-init looks for a CD labelled `cidata` holding `user-data` (what to do) and `meta-data` (the instance ID).
- Our `user-data` creates no user and holds no key: it only writes `build.sh` and the agent-setup archive, then runs `build.sh` (read it in `ops/lib/base-image-content.mjs`).

## 3. Create a throwaway disk on top of the cloud image
```
qemu-img create -f qcow2 -F qcow2 -b $POOL/ubuntu-…-20261017.img $POOL/nbs-base-<stamp>.build.qcow2 20G
```
- An **overlay** (qcow2 with a *backing file*) records only the changes; the cloud image underneath stays untouched.
- `20G` is the virtual size; cloud-init grows the root partition to it at first boot.

## 4. Boot the build VM and wait
```
virt-install --connect qemu:///system --name nbs-build-<stamp> --transient --import \
  --memory 2048 --vcpus 2 --os-variant ubuntu24.04 \
  --disk path=$POOL/nbs-base-<stamp>.build.qcow2,format=qcow2,bus=virtio \
  --disk path=$POOL/nbs-base-<stamp>.seed.iso,device=cdrom \
  --disk path=$POOL/nbs-base-<stamp>.status.raw,format=raw,bus=virtio,serial=nbs-status \
  --network network=default,model=virtio --graphics none \
  --serial file,path=$POOL/nbs-base-<stamp>.console.log --noautoconsole
virsh domstate nbs-build-<stamp>        # repeat until it errors: a --transient VM vanishes when it powers off
head -c 200 $POOL/nbs-base-<stamp>.status.raw
```
- `--import`: boot the existing disk, no installer. `--transient`: libvirt forgets the VM when it stops.
- `build.sh` writes `NBS-BUILD-OK …` or `NBS-BUILD-FAILED line N` on a 1 MiB raw status disk (created with `truncate -s 1M nbs-base-<stamp>.status.raw` and attached with `--disk path=…status.raw,format=raw,bus=virtio,serial=nbs-status`), and on the serial console. The console log is rewritten by libvirt as root: watch it with `sudo tail -f`. Read the result with `head -c 200 nbs-base-<stamp>.status.raw`.

## 5. Publish
Only if the status disk says `NBS-BUILD-OK`:
```
qemu-img convert -O qcow2 $POOL/nbs-base-<stamp>.build.qcow2 $POOL/nbs-base-<stamp>.qcow2
chmod 444 $POOL/nbs-base-<stamp>.qcow2
virsh pool-refresh scald
```
- `convert` **flattens** overlay + backing into one standalone file (IMG-D2): VMs will be overlays on it, and it must not depend on the cloud image.
- Read-only, never changed: a new build is a new file (`design.md`).

## If it fails
- The script keeps `nbs-base-<stamp>.build.failed.qcow2` and `.status.failed.raw` (the failing line of `build.sh`); the console log, readable with `sudo`, has the full output.
- To look inside the failed disk, boot it again with a console: `virt-install … --disk path=…build.failed.qcow2 … --console pty` and `virsh console`. There's no password on any account, by design: add a temporary one through a seed if needed, and never publish that disk.
