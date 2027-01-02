# Configuration

JSON files read by the scripts in `ops/` ([ADR-0002](../docs/adr/0002-node-built-in-modules-only.md)). JSON has no comments: every key is explained here. No secret ever goes in these files.

- `defaults.json`: values for every host.
- `hosts/<host>.json`: one file per machine, merged over the defaults key by key. `<host>` is the machine's hostname in lowercase, or the `--host` option of the scripts. A missing host file stops the scripts: create it (even as `{}`) to declare a machine. Host files are local: git ignores them, and none is committed (INST-R1, LAY-D12).

Unknown keys are refused, so a typo is never silently ignored. `workspaces.root` is gone (LAY-D3): a host file still naming it is refused with what to do.

`hosts/nbs-nobody-and-sons.json` is not a real machine: it is the host copy inside the factory's own dev VM, where the test-host tests run ([DEV-R5](../docs/specs/DEV-test-host-profile.md)). Its project's GitHub repo is a placeholder, never fetched (nothing on the host fetches from GitHub: ADR-0015), under an owner GitHub can't register (two dashes in a row).

## Keys

| Key | Type | Default | Meaning |
|---|---|---|---|
| `paths.root` | absolute path | `/srv/nbs` (old layout), `/srv/nobody-and-sons` (split layout) | The factory root ([LAY-R1](../docs/specs/LAY-layout.md), [ADR-0023](../docs/adr/0023-one-root-split-by-owner.md)): plain segments, at least two levels deep, no folder name starting with a dot. With `layout: "split"`, the user's folder (755, made by you: install-host stops with the `mkdir` and `chown` to run) holding `projects/`, `nbs-instance/`, `exchange/` and `vms/` ([layout](../docs/layout.md)). In the old layout, `factory`'s folder of bare repos, archive and review index ([HOST-Q4](../docs/specs/HOST-host-install.md)). A host relying on the default doesn't move by surprise: the default changes with the switch. |
| `layout` | `"split"` or absent | absent | The switch to the split layout (LAY-Q1, LAY-R7), in the host file only (each host moves on its own; set in the defaults it is refused). Absent: the old layout. Set it with `paths.root`, then run `ops/migrate-layout.mjs --from <old root>` before anything else, with `--from-pool <pool>` to move the VM files and base images into `vms/` (LAY-D11) and `--checkout <project>=<path>` once per checkout to move into its workspace (LAY-D17) (runbook [move-layout](../docs/runbooks/move-layout.md)). Removed with the old layout after the user's host has moved (LAY-S7). |
| `node.version` | `"major.minor.patch"` | current Node 24 LTS | Release of the factory's own Node, installed by `install-host` in `/opt/nbs` ([ADR-0004](../docs/adr/0004-factory-node-runtime.md)). |
| `node.sha256` | object | one entry per platform | SHA-256 of `node-v<version>-<platform>.tar.xz`, by platform (`linux-x64`, `linux-arm64`), from the release's `SHASUMS256.txt`. The download is refused if it does not match. |
| `projects` | object | `{}` | Projects on this host, by name (lowercase letters, digits, dashes, starting with a letter). Usually set in the host file. |
| `projects.<name>.github` | `"owner/repo"` | — | The project's GitHub repo. Its backup repo is `<owner>/<name>-nbs-backup`. |
| `projects.<name>.backupUrl` | git URL or absolute path | unset | Another address of the backup repo `<owner>/<name>-nbs-backup` for `nbs review push` (an SSH host alias, a local mirror): a `git@`, `ssh://` or `https://` URL, or an absolute path, whose last segment is `<name>-nbs-backup` (or `.git` after it), whatever the host (an alias of github.com could otherwise name the project repo); no password in it. Unset: built from the checkout's `origin` when it is the project's repo ([PRM-D17](../docs/specs/PRM-pr-and-meetings.md)). |
| `projects.<name>.vm` | object | `{}` | Sizes of this project's VM, overriding `vm.vcpus`, `vm.memoryGiB` and `vm.diskGiB` key by key ([VM](../docs/specs/VM-project-vm.md)). |
| `projects.<name>.testHost` | `true` / `false` | `false` | Test-host profile for this project's VM: `provision-vm` gives it libvirt, an inner network on `192.168.123.0/24`, an SSH drop-in that keeps `agent`'s access, and the marker `/etc/nbs/test-host` (DEV-R4); later, a host copy to run the factory's scripts against ([DEV](../docs/specs/DEV-test-host-profile.md), [ADR-0008](../docs/adr/0008-nbs-dev-vm-test-host-profile.md)). Only for the factory's own repo. |
| `vm.vcpus` | whole number | `4` | Virtual CPUs of a project VM. |
| `vm.memoryGiB` | whole number | `4` | Memory of a project VM, in GiB. |
| `vm.diskGiB` | whole number | `40` | Disk cap of a project VM, in GiB (the disk grows up to it). |
| `vm.generalReview` | `true` / `false` | `false` | Adds to the base image what the general review by another model needs ([CUT-R8](../docs/specs/CUT-cut-and-review-once.md)): Codex's helper program, bubblewrap and its AppArmor profile. Codex itself is in every image. Applies to the next image built and the VMs made from it; refused in `projects.<name>.vm`, since one image serves every project. Signing Codex in is done by hand in each VM ([install-factory](../docs/runbooks/install-factory.md)). |
| `baseImage.ubuntuRelease` | `"YY.MM"` | `24.04` | Ubuntu LTS release of the base image ([IMG](../docs/specs/IMG-base-image.md)). |
| `baseImage.ubuntuBuild` | `"YYYYMMDD"` | a dated build | The dated cloud-image build (`releases/<release>/release-<build>/`), never the moving `release/` link. |
| `baseImage.sha256` | object | per architecture | SHA-256 of the cloud image by Ubuntu architecture (`amd64`, `arm64`), from that build's `SHA256SUMS`. |
| `claudeCode.version` | `"x.y.z"` | pinned | Claude Code installed in the base image. |
| `claudeCode.sha256` | object | per platform | SHA-256 of the `claude` binary by platform (`linux-x64`, `linux-arm64`), from `https://downloads.claude.ai/claude-code-releases/<version>/manifest.json`. |
| `ccusage.version` | `"x.y.z"` | pinned | ccusage installed for the agent in the base image. |
| `mise.version` | `"x.y.z"` | pinned | mise installed in the base image, root-owned in `/usr/local/bin` (AGC-R7). |
| `mise.sha256` | object | per platform | SHA-256 of `mise-v<version>-<platform>.tar.gz` by platform (`linux-x64`, `linux-arm64`), as GitHub publishes it for the release asset (AGC-Q9). |
| `codex.version` | `"x.y.z"` | pinned | Codex installed for the agent in `~/.local/bin` in the base image (release tag `rust-v<version>`, AGC-R7). The general review counts on this version's sandbox options and events: a change calls for the check its decision record describes ([ADR](../docs/adr/NNNN-general-review-runs-codex-unattended.md), Consequences). |
| `codex.sha256` | object | per platform | SHA-256 of `codex-<x86_64|aarch64>-unknown-linux-musl.tar.gz` by platform (`linux-x64`, `linux-arm64`), as GitHub publishes it (AGC-Q9). |
| `codex.helperSha256` | object | per platform | SHA-256 of `codex-code-mode-host-<x86_64|aarch64>-unknown-linux-musl.tar.gz` by platform, from the same release as `codex.version`: change the three together. Asked only with `vm.generalReview` on (CUT-R8). |
| `git.name`, `git.email` | strings | none | The agents' git identity in the base image (AGC-D10, IMG-Q9): your name and your noreply address, so agent commits carry your name. Optional: without it agents commit as `nbs agent <agent@nbs.invalid>`, and the build says so. |
| `uv.version` | `"x.y.z"` | pinned | uv installed for the agent through mise (`mise use --global uv@<version>`); mise checks its checksum (AGC-R7). |
| `libvirt.pool` | name | `default` | libvirt storage pool holding the images and VM files. Old layout: set per host. Split layout: the instance pool `nbs` in `<paths.root>/vms/`, made by install-host, unless the host file names an existing pool here (the defaults' value no longer applies; nothing is made for a pool named here, [WS-D13](../docs/specs/WS-workspaces.md)). `ops/migrate-layout.mjs --from-pool <pool>` moves the VM files and base images from that pool into `vms/`, then removes this key from the host file (its `--drop-pool-key` step, `ops/move-vm-files.mjs`, LAY-Q6, LAY-D12); the host file then stays local and uncommitted, like the `.before-lay-s5b` copy kept beside it (LAY-D12). |
| `prune.baseImages.keepNewest` | whole number, 1–100 | `1` | Published base images `prune` keeps by age, on top of every image a VM disk uses ([PRN-R1](../docs/specs/PRN-pruning.md), PRN-D5). |
| `prune.baseImages.buildFreeGiB` | whole number, 1–10000 | `14` | Free space a base-image build needs in the pool; short of it, the build prunes first, then stops if still short (IMG-R16). |
| `prune.uiRuns.keepNewest` | whole number, 1–100000 | `200` | The interface's run logs `prune` keeps however old ([PRN-R5](../docs/specs/PRN-pruning.md)). |
| `prune.uiRuns.keepDays` | whole number, 1–3650 | `30` | Run logs younger than this many days stay however many. The run in progress always stays. |
| `prune.removedVms.mode` | `"report"` only | `"report"` | The VM files of projects gone from the host config are listed with their size and age, never deleted ([PRN-R6](../docs/specs/PRN-pruning.md)): `prune` never deletes a VM disk (PRN-R11). |
| `follow.sendResolutions` | `true` / `false` | `true` | Whether the sync timer pushes to its open pull request a merge whose conflict the director resolved, once the hourly copy holds a full check passed at the branch's tip ([FLW-D15](../docs/specs/FLW-follow-main-and-corrections.md)). The resolution then reaches GitHub, and the project's CI, before you read it: the timer's log and the next review report list it with its files. `false`: it waits for `nbs pr`. |
| `ui.remote` | object or absent | absent | The interface's address on the tailnet and who may use it ([RMT-R2](../docs/specs/RMT-remote-interface.md)), in the host file only (remote access is one host's choice; set in the defaults it is refused). Absent: no remote access. It holds the two keys below, both required. It says what a remote request must match. Set, the interface also answers that name, to these logins only. Any of their devices gets the page where a device is paired (`nbs ui pair`) and the static files. A paired device also gets the interface's pages, to read, and their buttons when it was paired with `--actions`. Everything else gets a bare 403. Nothing brings the tailnet to it until `nbs ui serve` has set Tailscale Serve up ([remote-interface.md](../docs/runbooks/remote-interface.md)). |
| `ui.remote.name` | DNS name | — | This host's full name on the tailnet, in lowercase, like `<machine>.<tailnet>.ts.net`: no `https://`, port or final dot, and no IP address. |
| `ui.remote.logins` | list of strings | — | The Tailscale logins allowed, at least one, each written whole as Tailscale shows it, like `<user>@<provider>`. Before the `@`: the characters of an unquoted email address, except `*`. After it: one or more labels separated by dots, without a final dot. |

## Updating the factory's Node
The factory's scripts include TypeScript modules that Node runs by stripping their types (ADR-0018): any new version must strip types without a flag (`node -p process.features.typescript` prints a value).
1. Take the new version's checksums from `https://nodejs.org/dist/v<version>/SHASUMS256.txt` (lines ending in `linux-x64.tar.xz` and `linux-arm64.tar.xz`).
2. Change `node.version` and `node.sha256` in `defaults.json`, through a PR.
3. Run `sudo /opt/nbs/node/bin/node ops/install-host.mjs` on each host: it unpacks the new release and switches `/opt/nbs/node`. The old release stays in `/opt/nbs` for rollback.

## Example host file
```json
{
  "projects": {
    "shop": { "github": "someone/shop" }
  }
}
```

For remote access to the interface, add this key, with your own values:
```json
{
  "ui": {
    "remote": { "name": "<machine>.<tailnet>.ts.net", "logins": ["<login>"] }
  }
}
```
