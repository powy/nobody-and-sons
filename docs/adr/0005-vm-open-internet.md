# ADR-0005: Project VMs have open internet access; the host firewall protects the host, the LAN and the other VMs

- **Status:** accepted
- **Date:** 2026-12-02
- **Related:** VM-Q1, VM-R5, `design.md` (Security)

## Context
`design.md` limited the VMs' outbound traffic to the Claude API, the package registries and SSH to the host. Domains behind CDNs can't be filtered by IP address, so that allowlist needs an HTTPS proxy on the host (VM-Q1). An allowlist also blocks documentation, other package sources and downloads, and every new need waits for the user. The secrets the factory protects (the user's credentials, GitHub, the host) are never in a VM.

## Decision
A VM may reach the internet freely. The host firewall blocks what the factory protects: the host itself (except SSH to the `factory` account), the LAN and the other VMs.

## Alternatives considered
- **Domain allowlist through a proxy on the host** (`design.md` until now): restricts the agent too much for current use. Kept as the option for a sensitive project, later.
- **Allowlist as nftables sets of resolved addresses:** same restriction, and CDN addresses drift.

## Consequences
- The network slice (VM-S3) needs no proxy: firewall rules only.
- What a VM holds can leave it: the project's code and the VM's Claude login. Acceptable for current projects; a sensitive project needs the allowlist first.
- Adding an allowlist later adds an outbound rule and a proxy; the rest of the firewall stays.
