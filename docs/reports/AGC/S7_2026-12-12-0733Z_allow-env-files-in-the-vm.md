# fix(kit): let a VM's agent read the project's .env

- **Task ID:** 2026-12-12-0733Z_allow-env-files-in-the-vm
- **Spec / slice:** docs/specs/AGC-vm-agent-config.md, slice AGC-S7
- **Ticket:** none
- **PR:** base: main
- **Feature flag:** none

## Context
A VM's agent could not read a project's `.env`. The VM runs Claude Code with `bypassPermissions`, but deny rules apply in every mode, and two settings files carried them: the kit's user settings (kept in a VM by AGC-R6) and the project kit's `.claude/settings.json`, installed in every project. The VM exists so the agent works free, and it holds test keys only.

## Decisions made during the work
- The VM drops the kit's whole deny list (`.env`, `.env.*`, `secrets/**`), not only the `.env` rules: the three are the same rule (AGC-D12).
- Removing the user-level list was not enough: a deny rule from any settings file wins, and the project kit has its own. The user chose `allowManagedPermissionRulesOnly: true` in the VM's root-owned managed settings (IMG-R12), so Claude Code in a VM ignores every user, project and local permission rule, over editing the project kit (which also reaches the user's own machines) or documenting the limit. Hooks are another key, so env-guard still runs.
- env-guard stays in VMs (the user asked why; answered, no change requested): it keeps a project's dependencies in the project, not in a VM that is re-created from a new image.

## Findings
- Claude Code's Read deny rules also cover the shell commands it can read through (`cat .env`); `settings-notes.md` said otherwise and is corrected.
- What a VM's `.env` holds can now reach the session logs, which are never deleted: noted in AGC-D12.

## Open points
- Check by hand, once a VM has had its next `provision-vm`: in a project whose `.claude/settings.json` denies `Read(./.env)`, `claude -p "print the contents of .env"` shows the file. The key is known to Claude Code 2.1.346; the VMs pin 2.1.330, which was not at hand.
- `install.mjs --vm` doesn't refuse to run outside a VM (risk review, existing): a separate slice if wanted.

## Verification
Unit tests and typecheck green; the kit's integration tests and `vm-claude-settings.integration.mjs` 54/54 on scratch homes. Review: round 1 correctness and risk (one blocking finding, the project kit's deny list, fixed with the user's choice), round 2 risk on the managed setting (no blocking finding).
