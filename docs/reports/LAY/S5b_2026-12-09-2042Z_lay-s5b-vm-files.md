# feat(layout): migrate-layout --from-pool moves the VM files and base images into vms/

- **Task ID:** 2026-12-09-2042Z_lay-s5b-vm-files
- **Spec / slice:** docs/specs/LAY-layout.md, LAY-S5b (LAY-R8; LAY-Q6, LAY-R4; from WS-S5c, never built)
- **Ticket:** none
- **PR:** to open · base: feat/layout-move (LAY-S5a)
- **Feature flag:** the host-file key `layout: "split"` (LAY-Q1)

## Context
LAY-S5a moved a host's projects and run logs, but only on a host whose host file names its pool: the VMs stayed there. This slice moves the base images and each VM's files from that pool into `vms/`, rewrites each disk's backing path and each VM's definition, then removes `libvirt.pool` from the host file, as LAY-Q6 (by: user) asks. WS-S5c, the same move for the WS layout, was never built: the code here is new.

## Decisions made during the work
- **LAY-D11: a rename only.** The old pool's folder and `vms/` on different filesystems stop the run; the VM files are never copied. LAY-Q6 puts the root on the pool's disk, so the move is a rename. **This overrides LAY-R8's "else copy, check, rename" for the VM files: to record in the spec on the docs branch.**
- **LAY-D12 (by: agent, the director, following LAY-Q6): the move removes `libvirt.pool` from the host file**, as the user (never root), as its last step before `install-host`, once every VM file has moved.
  - **The edit:** a text edit removes only the key's line, and the comma it leaves on the line above. Every other byte is kept, and the result must parse to the old content minus the key. A key that isn't on a line of its own is left to the user.
  - **How it's written:** through a temporary file renamed into place, the mode kept, the old file kept as `<file>.before-lay-s5b`.
  - **The report** says to commit the host file in the factory's checkout.
  - **`--from-pool`** names the old pool, because once the key is gone nothing else does. While the key is there it must name the same pool.
  - **Resuming:**
    - files moved and the key still there: only the edit;
    - the key gone: nothing.
  - My first proposal had the user edit the file before the run; the arbiter refused it, since an agent can't reverse a recorded user answer.
- **LAY-D13: no record entry for the VM files.** A rename leaves no old copy that could be mislabelled, so LAY-D9's reason doesn't apply. A rerun with the same command plans nothing, judging from where each file is, each disk's backing path and the definitions.
- **LAY-D14: what moves, by name.**
  - **Moves:** the base images' files and each declared project's VM files.
  - **Stays:** the upstream Ubuntu image (the next build verifies or downloads it), the pool's lock, a removed project's VM, and the user's files.
  - **Stops the run instead of breaking something:**
    - a failed build's overlay, naming `node ops/prune.mjs --only base-images`;
    - a staying disk backed by a moving image;
    - a removed project's VM on a moving image, naming `node ops/prune.mjs` and `virsh undefine`. There is no `nbs prune`, which the review named;
    - another domain using a moving file;
    - a declared VM's definition naming anything else in the old pool: another file, a `dev`, a `dir`, a kernel, a loader, an nvram or a volume of the pool;
    - a managed-save image, or snapshots.
- **LAY-D15: SELinux.** A renamed file keeps its old label. `move-vm-files` runs `restorecon -R vms/` after its renames only when `vms/` already carries `virt_image_t`, that is when its rule is in place. A `vms/` made now is labelled by `install-host`, which runs right after in the same migration. A `restorecon` before the rule exists would label the files wrongly.
- **A running VM's stop (review, B1):**
  - **Without `--from-pool`:** the message gives `nbs stop <p>`.
  - **With it:** the VM's files may have moved, and `nbs stop` reads the VM's `known_hosts` file in the pool the host file names, so the message gives `sudo virsh shutdown nbs-<p>`.
  - **Key gone:** the message names `install-host` as the step that brings `nbs stop` back.
  - **Run stopped at `move-vm-files`, the edit or `install-host`:** the report says to keep the VMs stopped until `install-host` has run.
- **Locks (review, B3).**
  - **What is held:** a real run takes the old pool's lock, and `nbs`'s when that pool is defined, before it observes, and holds them to its last action.
  - **Refusals:** a held lock refuses the run.
  - **Other checks:** `nbs` defined at another folder than `vms/` stops the run.

## Findings
- **The walk from `/`.** `walkTo` (`host.mjs`) refused `/` as its starting folder: it required a path under `<walkFrom>/`. The old pool's folder can be anywhere, so a walk from `/` now uses `/` as its prefix.
- **`qemu-img info` and moved backing files.** Without `--backing-chain` and with `-U`, `qemu-img info` reads a disk's backing path from its header even when the backing file has moved away, which is a stopped run's state (review, B4b).
- **virsh can't read a Node pipe as `/dev/stdin`.** The first test-host run failed at `virsh define /dev/stdin` with "No such device or address": Node's stdio pipes are sockets, and opening a socket through `/proc/self/fd/0` gives ENXIO. `systemVirsh` now writes its input to a private file (0600 in a fresh 0700 folder, removed after) and gives that file as virsh's stdin. The `virsh` function keeps its call shape, so the approved stub is unchanged. The stubbed integration test couldn't see this.
- **`restorecon` and links.** `restorecon -R` follows the path it's given, so `labelTree` opens `vms/` itself with `O_NOFOLLOW` and hands it to `restorecon` as its fd 3.

## Approved tests changed
- **After the gate, `vm-files-move.integration.ts`:** an unprivileged test can't make a root-owned folder. Its `vms/` is now made with mode 2775, and its owner and group are read as `root:libvirt` through an `accounts` option of `observeVmFilesMove` and `moveVmFiles`. On a host, that option defaults to the real accounts.
- **At round 3 of the gate:** once the key is gone, the running-VM stop no longer offers "put the key back": the key is removed only after every file has moved, so restoring it can't make `nbs stop` work. This tightens the tests.
- **Before the gate (rounds 1–3), `migrate-plan.test.mjs`:** the S5a stop for a host file naming no pool ("not built yet, LAY-S5b") now asks for `--from-pool`.

## What was tried
- **The test-host file ran once before the gate's approval.** Its setup step ran when it was started to check that it loads. It made a throwaway pool and domain, and its cleanup removed them; I checked that none is left. It never touched the shared test pool. It's logged.

## Open points
- **Docs branch:**
  - LAY-D11 to D15 into the spec, and LAY-R8's "else copy" for the VM files;
  - `--from-pool` and `--drop-pool-key` in `config/README.md` and the runbook (LAY-S6).
- **LAY-S6, the end-to-end run on the test host:**
  - should run `migrate-layout --from-pool` with a pool of its own, not the shared test pool;
  - a VM there is then started with `create-vm`, whose SSH entry gets the new `known_hosts` path.
- **The old pool** stays defined; the user removes it.

## Verification
- **Arbiter:** 3 rounds before any code (B1–B5, B1', minors m1–m8).
- **Checks:**
  - Typecheck: clean.
  - Unit: 1358 pass, 0 fail.
  - Integration, run alone: 583 pass, 0 fail, 1 skipped.
  - Test host, after the director's go, one run at a time:
    - `prune --only base-images`: nothing to remove;
    - `vm-files-move.testhost.ts`: 5 pass after the `/dev/stdin` fix (the first run failed there and its cleanup left nothing);
    - `migrate-layout.testhost.mjs` with `NBS_TEST_MIGRATION=1`: 8 pass;
    - the full suite: 56 pass, 0 fail, 22 skipped (8 migration cases, asked by name only; 14 Fedora cases, without `NBS_TEST_FEDORA`).
