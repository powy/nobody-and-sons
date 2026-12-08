# Configuration

JSON files read by the scripts in `ops/` ([ADR-0002](../docs/adr/0002-node-built-in-modules-only.md)). JSON has no comments: every key is explained here. No secret ever goes in these files.

- `defaults.json`: values for every host.
- `hosts/<host>.json`: one file per machine, merged over the defaults key by key. `<host>` is the machine's hostname in lowercase, or the `--host` option of the scripts. A missing host file stops the scripts: create it (even as `{}`) to declare a machine.

Unknown keys are refused, so a typo is never silently ignored.

`hosts/nbs-nobody-and-sons.json` is not a real machine: it is the host copy inside the factory's own dev VM, where the test-host tests run ([DEV-R5](../docs/specs/DEV-test-host-profile.md)). Its project's GitHub repo is a placeholder, never fetched (the copy has no token), under an owner GitHub can't register (two dashes in a row).

## Keys

| Key | Type | Default | Meaning |
|---|---|---|---|
| `paths.root` | absolute path | `/srv/nbs` | The factory's root folder: bare repos, archive, review index ([HOST-Q4](../docs/specs/HOST-host-install.md)). Owned by `factory`, readable by group `factory`. Not the VM disks: those go to a libvirt pool. |
| `node.version` | `"major.minor.patch"` | current Node 24 LTS | Release of the factory's own Node, installed by `install-host` in `/opt/nbs` ([ADR-0004](../docs/adr/0004-factory-node-runtime.md)). |
| `node.sha256` | object | one entry per platform | SHA-256 of `node-v<version>-<platform>.tar.xz`, by platform (`linux-x64`, `linux-arm64`), from the release's `SHASUMS256.txt`. The download is refused if it does not match. |
| `projects` | object | `{}` | Projects on this host, by name (lowercase letters, digits, dashes, starting with a letter). Usually set in the host file. |
| `projects.<name>.github` | `"owner/repo"` | — | The project's GitHub repo. Its backup repo is `<owner>/<name>-nbs-backup`. |
| `projects.<name>.vm` | object | `{}` | Sizes of this project's VM, overriding `vm.*` key by key ([VM](../docs/specs/VM-project-vm.md)). |
| `projects.<name>.testHost` | `true` / `false` | `false` | Test-host profile for this project's VM: `provision-vm` gives it libvirt, an inner network on `192.168.123.0/24`, an SSH drop-in that keeps `agent`'s access, and the marker `/etc/nbs/test-host` (DEV-R4); later, a host copy to run the factory's scripts against ([DEV](../docs/specs/DEV-test-host-profile.md), [ADR-0008](../docs/adr/0008-nbs-dev-vm-test-host-profile.md)). Only for the factory's own repo. |
| `vm.vcpus` | whole number | `4` | Virtual CPUs of a project VM. |
| `vm.memoryGiB` | whole number | `4` | Memory of a project VM, in GiB. |
| `vm.diskGiB` | whole number | `40` | Disk cap of a project VM, in GiB (the disk grows up to it). |
| `baseImage.ubuntuRelease` | `"YY.MM"` | `24.04` | Ubuntu LTS release of the base image ([IMG](../docs/specs/IMG-base-image.md)). |
| `baseImage.ubuntuBuild` | `"YYYYMMDD"` | a dated build | The dated cloud-image build (`releases/<release>/release-<build>/`), never the moving `release/` link. |
| `baseImage.sha256` | object | per architecture | SHA-256 of the cloud image by Ubuntu architecture (`amd64`, `arm64`), from that build's `SHA256SUMS`. |
| `claudeCode.version` | `"x.y.z"` | pinned | Claude Code installed in the base image. |
| `claudeCode.sha256` | object | per platform | SHA-256 of the `claude` binary by platform (`linux-x64`, `linux-arm64`), from `https://downloads.claude.ai/claude-code-releases/<version>/manifest.json`. |
| `ccusage.version` | `"x.y.z"` | pinned | ccusage installed for the agent in the base image. |
| `chezmoi.version` | `"x.y.z"` | pinned | Unused since AGC-S3: the image no longer applies dotfiles (AGC-R7). Kept until the user decides to remove it (AGC-Q7). |
| `chezmoi.sha256` | object | per architecture | Unused since AGC-S3 (see `chezmoi.version`). |
| `dotfiles.source` | absolute path | none | Unused since AGC-S3 (AGC-R7, AGC-Q7). Optional. |
| `mise.version` | `"x.y.z"` | pinned | mise installed in the base image, root-owned in `/usr/local/bin` (AGC-R7). |
| `mise.sha256` | object | per platform | SHA-256 of `mise-v<version>-<platform>.tar.gz` by platform (`linux-x64`, `linux-arm64`), as GitHub publishes it for the release asset (AGC-Q9). |
| `codex.version` | `"x.y.z"` | pinned | Codex installed for the agent in `~/.local/bin` in the base image (release tag `rust-v<version>`, AGC-R7). |
| `codex.sha256` | object | per platform | SHA-256 of `codex-<x86_64|aarch64>-unknown-linux-musl.tar.gz` by platform (`linux-x64`, `linux-arm64`), as GitHub publishes it (AGC-Q9). |
| `git.name`, `git.email` | strings | none | The agents' git identity in the base image (AGC-D10, IMG-Q9): your name and your noreply address, so agent commits carry your name. Optional: without it agents commit as `nbs agent <agent@nbs.invalid>`, and the build says so. |
| `uv.version` | `"x.y.z"` | pinned | uv installed for the agent through mise (`mise use --global uv@<version>`); mise checks its checksum (AGC-R7). |
| `libvirt.pool` | name | `default` | libvirt storage pool holding the images and VM disks. Set per host (`scald` here). |
| `prune.baseImages.keepNewest` | whole number, 1–100 | `1` | Published base images `prune` keeps by age, on top of every image a VM disk uses ([PRN-R1](../docs/specs/PRN-pruning.md), PRN-D5). |
| `prune.baseImages.buildFreeGiB` | whole number, 1–10000 | `14` | Free space a base-image build needs in the pool; short of it, the build prunes first, then stops if still short (IMG-R16). |

## Updating the factory's Node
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
