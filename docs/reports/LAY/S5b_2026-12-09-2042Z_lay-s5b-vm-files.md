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
- **LAY-D15: SELinux.** A renamed file keeps its old label. `move-vm-files` runs `restorecon -R vms/` only when `vms/` already carries `virt_image_t`, that is when its rule is in place, and the run changes something or `restorecon -R -n -v vms/` would change a label (review, R-S1: a run stopped before its relabel re-plans it; re-review, S1: libvirt's own types, `virt_content_t` and `svirt_image_t`, are customizable and never listed, so they don't make every rerun relabel). A `vms/` made now is labelled by `install-host`, which runs right after in the same migration. A `restorecon` before the rule exists would label the files wrongly.
- **LAY-D16 (by: agent, the director; review, C-B1): the root may sit inside the old pool's folder** (pool `/mnt/scald`, root `/mnt/scald/nobody-and-sons`, plausible under LAY-Q6).
  - A path under `vms/` is never an old-folder path: in the scan of a definition, its relocation, and the drop step's check.
  - The root's own entry, and any ancestor of `vms/`, is left out of the note that lists what the user may remove.
  - Only the reverse stops: the old folder inside `vms/`, or equal to it.
- **A running VM's stop (review, B1):**
  - **Without `--from-pool`:** the message gives `nbs stop <p>`.
  - **With it:** the VM's files may have moved, and `nbs stop` reads the VM's `known_hosts` file in the pool the host file names, so the message gives `sudo virsh shutdown nbs-<p>`.
  - **Key gone:** the message names `install-host` as the step that brings `nbs stop` back.
  - **Run stopped at `move-vm-files`, the edit or `install-host`:** the report says to keep the VMs stopped until `install-host` has run.
- **Locks (review, B3).**
  - **What is held:** a real run takes the old pool's lock, and `nbs`'s when that pool is defined, before it observes, and holds them to its last action.
  - **Refusals:** a held lock refuses the run.
  - **Other checks:** `nbs` defined at another folder than `vms/` stops the run.

- **After the review of LAY-S5b:**
  - **Pool names (C-B2):** `--from-pool` takes the host file's rule for `libvirt.pool` (`LIBVIRT_NAME`, now exported by `config.mjs`).
  - **Definitions written another way (R-S3, C-S1):** every old-folder path in a definition, as is, XML-escaped or in a `qemu:arg`, must be a rewritten `<source file=>`; and a declared VM whose disk moves must name `<vms>/nbs-<p>.qcow2` once relocated (an alias of the old folder doesn't). Else the run stops, naming it. Another domain using a moving image as a volume of the old pool stops too (m3).
  - **The drop step lists the pool through libvirt (R-S4):** as the user, `virsh vol-list <old>` (read against each volume's path), since the folder may be root's (Ubuntu's `/var/lib/libvirt/images` is 711). `move-vm-files` refreshes the old pool after its renames, and on a rerun that finds libvirt's list stale. Only a pool that isn't active is read from its folder; a folder you can't read then stops, naming `pool-start`. Picked over a marker file left by the root step: no new state.
  - **Disks through their walk (R-S2):** `qemu-img info` and `rebase -u` get the disk as the file its walk opened (`O_NOFOLLOW`, a regular file), as fd 3 (`/proc/self/fd/3`). The integration test runs the real `qemu-img` this way.
  - **A rerun after the advised `virsh pool-undefine` (C-S2):** the key gone and the old pool missing, `move-vm-files` plans nothing, with a note.
  - **Minor:**
    - a dry run as you that can't read the old folder stops, saying to run it through `sudo`;
    - the drop step's dry run (migrate-layout's, before anything has moved) gives a note, not a stop;
    - the pool's lock isn't listed as the user's;
    - the host file is synced to disk before its rename, and a temporary file of a dead writer is removed (a live one stops);
    - the old folder is observed through its walk (m1), `vms/` made through its walk from the root (m2);
    - the report names the exact file to commit and says to leave the backup out (m5);
    - comments on `dumpxml --inactive` without `--security-info` and on the rename's race (m4).

- **After the risk re-review of LAY-S5b:**
  - **S1:** the relabel is decided by `restorecon -R -n -v vms/` (its "Would relabel" lines; none, nothing), after the same walk check as the relabel. Comparing each entry's type with `virt_image_t` never settled: libvirt labels base images and seeds with its own customizable types.
  - **M1:** a path counts as under `vms/` only without a `.`, `..` or empty segment, as `walkTo` reads it. Such a path of the old folder stops the run, whatever the domain.
  - **M2:** observe stats each domain's `<source file=>` (all domains, following links, read-only; a missing file is no match) and each entry of the old folder and `vms/`. A source that is a moving file (same device and inode) under another path, such as a link or bind mount to the old folder, stops the run.
  - **M3:** a temporary host file of a live pid (another run, or a reused pid) is named in the stop, to remove by hand.

## Findings
- **The walk from `/`.** `walkTo` (`host.mjs`) refused `/` as its starting folder: it required a path under `<walkFrom>/`. The old pool's folder can be anywhere, so a walk from `/` now uses `/` as its prefix.
- **`qemu-img info` and moved backing files.** Without `--backing-chain` and with `-U`, `qemu-img info` reads a disk's backing path from its header even when the backing file has moved away, which is a stopped run's state (review, B4b).
- **virsh can't read a Node pipe as `/dev/stdin`.** The first test-host run failed at `virsh define /dev/stdin` with "No such device or address": Node's stdio pipes are sockets, and opening a socket through `/proc/self/fd/0` gives ENXIO. `systemVirsh` now writes its input to a private file (0600 in a fresh 0700 folder, removed after) and gives that file as virsh's stdin. The `virsh` function keeps its call shape, so the approved stub is unchanged. The stubbed integration test couldn't see this.
- **`restorecon` and links.** `restorecon` doesn't follow a final link, so a `/proc/self/fd` path would be skipped silently (review, R-S1). `labelTree` checks `vms/` through its walk, then gives `restorecon -R` its real path; members of libvirt can't replace `vms/` itself, whose parent is the user's.

## Approved tests changed
- **Review of LAY-S5b:** `rebaseDisk` and `createDir` actions carry `walkFrom`; the pool-name stop has new wording; the left-files note no longer lists the pool's lock; the host-file sample holds only `libvirt.pool` (the edit's generic cases use a made-up sibling key); the migration report's line names the file to commit. My first red commit of the review had three errors of its own (the stub listed the folder after it was closed to the test; a 711 folder is still its owner's to list; one migrate-plan regex kept the old wording), corrected in the next commit.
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
- **The relabel on real SELinux (R-S1) is untested.** The Fedora test-host cases (`fedora-host.testhost.mjs`, LNX-R7) never run `move-vm-files`: they check only `install-host`'s labelling (factory's `.ssh`, the pool's folder). `move-vm-files`' `restorecon -R vms/` after a rename, and the replan of a run stopped before it, are checked only by the unit tests. LAY-S6 should run the move on an enforcing Fedora host, then check that `restorecon -R -n -v vms/` lists nothing (libvirt's own types stay as libvirt set them) and that a second run plans no relabel. The Fedora cases weren't run for this review either: see Verification.
- **A test-host disk budget:** the Fedora run needs 14 GiB on `/`, and the dev VM had 23 GiB free after the prune. Growing the dev VM's disk, or a smaller Fedora disk, would let LAY-S6 run it.

## Verification
- **Arbiter:** 3 rounds before any code (B1–B5, B1', minors m1–m8).
- **Checks:**
  - Typecheck: clean.
  - Unit: 1358 pass, 0 fail; after the review, 1366 pass, 0 fail.
  - Integration, run alone: 583 pass, 0 fail, 1 skipped; after the review, 586 pass, 0 fail, 1 skipped (UI-R7, which needs a machine without `nbs-sample`).
  - Test host, after the director's go, one run at a time:
    - `prune --only base-images`: nothing to remove;
    - `vm-files-move.testhost.ts`: 5 pass after the `/dev/stdin` fix (the first run failed there and its cleanup left nothing);
    - `migrate-layout.testhost.mjs` with `NBS_TEST_MIGRATION=1`: 8 pass;
    - the full suite: 56 pass, 0 fail, 22 skipped (8 migration cases, asked by name only; 14 Fedora cases, without `NBS_TEST_FEDORA`).
  - Test host after the review, one run at a time, after the coordinator's go:
    - `vm-files-move.testhost.ts`: 5 pass;
    - `migrate-layout.testhost.mjs` with `NBS_TEST_MIGRATION=1`: 8 pass;
    - the full suite, after `prune --only base-images`: 56 pass, 0 fail, 22 skipped (the same 8 migration and 14 Fedora cases);
    - the Fedora cases (`NBS_TEST_FEDORA=1`): **not run.** `df` showed 23.03 GiB free on `/` before and after the prune; the run needs 14 GiB, which would leave 9.03 GiB, under the 10 GB floor.
  - After the risk re-review: typecheck clean; unit 1369 pass, 0 fail; integration, run alone, 588 pass, 0 fail, 1 skipped (UI-R7); `vm-files-move.testhost.ts` alone, after the coordinator's go: 5 pass, 0 fail (the change doesn't reach the migration, so its test-host file wasn't rerun).
