# Runbook: move a host to the workspaces (replaced)

The WS target layout this page described (`workspaces.root`, `<project>-ws/development-buffer.git`, `development-logs/`, `nobody-and-sons-instance/`) was replaced before any host used it ([ADR-0023](../adr/0023-one-root-split-by-owner.md), LAY-D3), and `ops/migrate-workspaces.mjs` with it.

To move a host from the old layout, follow [move-layout.md](move-layout.md): `ops/migrate-layout.mjs` moves it to one factory root split by owner (`projects/`, `nbs-instance/`, `exchange/`, `vms/`).
