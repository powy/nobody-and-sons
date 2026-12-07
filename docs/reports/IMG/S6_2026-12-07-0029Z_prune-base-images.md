# feat(image): prune base images by the keep rule, check free space before a build, clean up a failed build

- **Task ID:** 2026-12-07-0029Z_prune-base-images
- **Spec / slice:** [docs/specs/IMG-base-image.md](../../specs/IMG-base-image.md), slice IMG-S6
- **Ticket:** none
- **PR:** not pushed yet · base: main
- **Feature flag:** none

## Context
On 2026-12-06 a base-image build ran out of space while flattening. It left a 5 GB failed build and four older test images in the host copy's pool, and every test-host run after it was blocked until the pool was freed by hand. This slice is the narrow, automatic fix the user asked for before any more test runs. The factory-wide pruning (keep rules in config, the hourly service, the interface) is a separate feature.

## Decisions made during the work
- **The keep rule covers base-image files only** (`nbs-base-<stamp>.*`). The goal's "nothing else" is read as "no other base image": VM disks, seeds, keys and the upstream Ubuntu image are never pruned. Promoted to IMG-R17.
- **A failed build keeps its console log.** It is small, root-only, and the one record of why the build failed. Its other files go. A successful build now also removes its seed, which holds a copy of the dotfiles. Promoted to IMG-R18.
- **The 14 GiB threshold is a constant**, not a config key. Promoted to IMG-D6; goal 3 decides where limits live.
- **Short of space: prune, measure again, then stop.** The plan measures again with a `checkFreeSpace` action rather than trusting the estimate. Space freed by deleting files the kernel still holds open, or blocks the estimate counted wrongly, then can't let a build start that would fail half-way.
- **A run owns its stamp once it has made its seed folder** (review IMG-F3). `mkdir` is atomic, so an EEXIST on that folder means another build of the same minute owns every file with that stamp, and this run's cleanup removes nothing. There is also a plan stop when the stamp is already taken. The two together cover both the common case and the race between the check and the action.

## What was tried
- **Keeping `.failed` copies for inspection (the old IMG-R5):** dropped. The goal asks a failed build to remove its own files, and a failed build's overlay is 5 GB.

## Findings
- **A disk that QEMU holds open** is read with `qemu-img info -U` (shared, no lock). The test host shows this works on a running VM's disk owned by `libvirt-qemu`. The live-XML fallback (`virsh dumpxml` backing stores) did not need to be used.
- **`mkdtemp` makes 700 folders**, so a VM whose disk lives in one can't start: QEMU runs as `libvirt-qemu`. The test-host test opens its scratch folders to 755.
- **Signals and synchronous steps:** `virt-install`, `qemu-img convert` and `xorriso` run through `execFileSync`. A Ctrl-C from the terminal reaches the child too, so the step fails, and the cleanup then runs. A SIGTERM sent to Node alone waits until the step ends (review IMG-F10, M4).

## Open points
- **IMG-F2, no lock between a build and a prune** (downgraded by the arbiter, a question for the user). A build counts as in progress only while its transient VM exists. That VM disappears before `qemu-img convert` flattens the image, so a prune in that window makes the build fail. In a window of microseconds, it could also remove a fresh manifest before the rename. Recommended: a pool lock file taken by build, prune and create-vm, in the factory-wide pruning.
- **Edge cases that stop the prune or heal themselves** (review IMG-F10):
  - backing names that `realpath` can't resolve;
  - qcow2 disks in the pool's subfolders, or named other than `*.qcow2`;
  - a running VM's disk recovered through its live XML, which still stops the prune;
  - the upstream image's `.part` left behind by a signal during its download.
- **Design follow-ups** (review IMG-F11): one shared wrapper for running tools and virsh, one `observePoolPath`, and `newestBaseImage` with the name patterns in `layout.mjs`.

## Verification
- **Tests:** unit 279, integration 20, test host 2/2.
- **Real runs in the host copy:** a build stopped by SIGINT removed its VM and files and exited 130. A real prune removed only the console log that test left.
- **Review:** round 1 had three reviewers and the arbiter: 3 blocking findings accepted or promoted and fixed (IMG-F1, F3, F4), 1 downgraded to a question (F2). Round 2: see the ledger.
