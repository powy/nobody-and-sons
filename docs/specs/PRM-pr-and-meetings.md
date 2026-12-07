# PRM: `nbs pr` and the meeting preparation job

Scope: pr
Status: draft (written unattended by the director, 2026-12-07; approved by the arbiter for the non-parked parts; the parked questions, PRM-Q2, Q8, Q9, Q10 and ADR-0015's mechanism, answered by the user on 2026-12-08: PRM-D4 to D8)

## Goal
The user sends a VM's finished branch to GitHub and opens its PR in one command, and brings the merged `main` back to the factory with another, without `factory` ever holding a GitHub credential ([ADR-0015](../adr/0015-factory-holds-no-github-credential.md), proposed). With no fixed meeting time ([ADR-0016](../adr/0016-continuous-review.md), proposed), a job run as the user after an hourly copy that brings a finished task, or whenever the user asks, gathers the VMs' work, prepares the branches that are ready and the backup, and writes a short report; the pushes stay the user's act (PRM-D4).

## Non-goals
- The PR queue (ADR-0011: merge `main`, wait for CI, squash-merge, next): it needs CI running the tests; its own spec.
- Merging on GitHub: always the user's act.
- The meeting itself and how its decisions reach the director (todo.md).
- The review interface's buttons for these commands (UI spec, later slices).
- A better backup than the push the user runs (design.md, later).

## Requirements
- PRM-R1: `nbs pr <project> <branch> [--dry-run]`, run as the user: asks `factory` for a fresh bundle of the mailbox (ADR-0015's wrapper, `branches.bundle`), fetches it into the user's staging bare repo (`transfer.fsckObjects=true`), takes `<branch>` from there into the user's checkout (fast-forward only: a local branch of that name that diverged stops it), pushes it to GitHub (`origin`, the user's credentials), and opens its PR against `main` with `gh pr create`. No git process of the user runs in the mailbox. Re-run: an up-to-date branch and an existing PR are said, nothing changes; new commits are pushed (fast-forward only), the PR keeps them.
- PRM-R2: The PR's title is the branch's Conventional-Commit title, read from the branch: the subject of its first commit whose subject has the form `<type>(<scope>): …` with the branch's type (CONTRIBUTING.md); none found stops `nbs pr` and prints the `gh pr create` line to finish by hand. The body is the branch's pre-PR report when the branch has one (`docs/reports/…` added by the branch), else a short list of its commits.
- PRM-R3: `nbs pr <project> --sync [--dry-run]` (the way back after a merge, and a new project's first `main`), run as the user: fetches GitHub into the checkout, checks `refs/remotes/origin/main` against `git ls-remote origin refs/heads/main`, writes `main.bundle` into the user's drop folder, and has `factory` take it into the mailbox through ADR-0015's wrapper (fast-forward only, printed first); then lists each branch (from a fresh `branches.bundle`) whose PR was merged or whose GitHub branch was deleted.
- PRM-R4 (rewritten 2026-12-08: PRM-Q8 dropped by the user, PRM-D5): PRs merge with merge commits ([ADR-0017](../adr/0017-merge-commits.md)), so a branch merged on GitHub is recognised by its tip being an ancestor of `main` once `nbs pr --sync` has brought that `main` in; the listing of PRM-R3 names it as merged. A branch the director kept pushing to after its merge (its merged PR's head SHA, from `gh`, is an ancestor of `main`, its tip is not) is listed as merged with its commits since. That work goes on **in the same branch**: the director merges the new `main` into it at its next task (DIR-R10, never a rebase) and pushes it through the gate as usual; `nbs pr <project> <branch>` then pushes it to GitHub (a fast-forward from the merged tip; the GitHub branch made again if it was deleted) and opens a new PR, which shows only the commits after the merge. There is no `<branch>-continued` branch, and the host's wrapper stays limited to `main`. A branch deleted on GitHub without being merged is listed as such, for the user.
- PRM-R5: How a branch records that its full checks passed (the test-host run for this repo; the project's slowest checks elsewhere): the director writes `~/director/<project>/checks/<branch>.json` (`{"sha": "<tip>", "result": "pass"|"fail", "kind": "test-host", "at": "<ISO time>", "log": "<path in the VM>"}`), which the host pulls with the director's state (HRLY). A branch is **ready** when its record says `pass` for its current tip in the mailbox. The record is the agent's own claim: it only decides which branches get a draft PR on the backup repo, never what reaches the project repo.
- PRM-R6 (rewritten 2026-12-08, PRM-D4, D6, D7): The meeting job: `nbs meeting prepare [--dry-run]`, run as the user, never at fixed hours (ADR-0016): by a systemd user timer that fires after each hourly copy (PRM-D7), it acts only when that copy brings a finished task not prepared yet (a branch carrying its review document, DIR-R8, at a tip not prepared before); and whenever the user runs it. It reads the last hourly copy as it is (the copy runs as `factory`), finds the ready branches (PRM-R5) and writes the report (PRM-R7) with the pushes they call for: each ready branch to the private `<project>-nbs-backup` repo with a **draft PR there** (ADR-0011), never to the project repo, and the backup push from the staging repo (`--all --tags`, never `--mirror`, to the URL in the user's own config, ADR-0015). **It never pushes** (PRM-Q2, Q10): the pushes run only when the user runs `nbs meeting push <project> [--dry-run]` (PRM-D8), which asks for a fresh `branches.bundle`, pushes only the branches whose tip in the mailbox still matches their passing record, and writes a push failure in the report.
- PRM-R7: The meeting report, one per run of the job that found something new or was run by the user (ADR-0016: no meeting times): `<state>/meetings/<project>/<date>T<time>Z.md` (state: the user's `~/.local/state/nbs/` until WS's layout, PRM-Q5): per project, the ready branches (link to their draft PR, title, checks record), the branches not ready and why (no record, failed, record for an older tip), branches merged on GitHub with work since (PRM-R4), the pushes prepared and the command that runs them (PRM-R6), the director's `progress.md` "Blocked" and "To confirm" items, quota if known. Short: one screen per project.
- PRM-R8: The host never writes into a VM (logs and state are pulled). What happened to the director's branches reaches it only through the mailbox's `main`, which the VM fetches (`nbs start` already updates `main`) and the director merges into its branch at each task (DIR-R10), and through the meeting report, which the user reads (PRM-Q6).
- PRM-R9: Every command has `--dry-run` (the plan: every git and gh command, nothing changed); idempotent; the GitHub side is reached only through `git` and `gh` as the user.
- PRM-R10: Tests: GitHub stood in for by local bare repos (`origin`, `<project>-nbs-backup`), `gh` stubbed by a script that records its calls and answers from a JSON file, ADR-0015's wrapper replaced by a stub (the command that runs it is a parameter: tests can't use sudo); unit tests on the plans (pure); integration tests on scratch repos; no network.

## Constraints
- AGENTS.md: only the user pushes to GitHub and opens PRs, under their own account; VMs never hold a credential; `factory` holds none (ADR-0015).
- Never a rebase or a force push (design.md).
- Node built-in modules only; `--dry-run`; idempotent.
- The user's checkout: from the config (`projects.<p>.checkout`, an absolute path) until WS's layout gives `<root>/<p>-ws/<p>` (PRM-Q1).

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| PRM-Q1 | Where is the user's checkout? | A per-project config key `checkout` (absolute path), required by `nbs pr`; with WS's `workspaces.root`, `<root>/<p>-ws/<p>` by default | One config key added, then defaulted | | |
| PRM-Q2 | May the meeting job push under the user's account by itself (goals.md: check it against "only the user pushes to GitHub")? | Yes, but only to the private backup repo (branches and draft PRs); the project repo only through `nbs pr`, which the user runs | If not allowed: the job only prepares the checkout and the report; the user runs the pushes | **No unattended push under the user's account: the meeting job prepares, the user pushes** (by: user, 2026-12-08; PRM-D4) | Only the user pushes to GitHub (AGENTS.md); no other reason given |
| PRM-Q3 | How does a branch record that its checks passed? | A JSON file per branch in the director's folder (PRM-R5), pulled with the state; no Git ref (the hook would need to accept a notes ref, a contract change) | A record format change; or git notes through the gate | | |
| PRM-Q4 | The PR title's source | The branch's first Conventional-Commit subject of its type (PRM-R2) | Titles edited by hand on GitHub | | |
| PRM-Q5 | Where do meeting reports go? | `~/.local/state/nbs/meetings/` now; the instance repo's archive later (INST-R6) | A move of small files | | |
| PRM-Q6 | How does the director learn of `<branch>-continued`? | Through the meeting report, by the user; the VM fetches the mailbox at its next start (`nbs start` already updates `main`) | A file in the VM written by the host would break "the host never writes into a VM" | Moot: no `<branch>-continued` (PRM-Q8 dropped, user, 2026-12-08); the director merges `main` into its branch at each task (DIR-R10) | by: agent, follows PRM-Q8's answer |
| PRM-Q8 | Who makes `<branch>-continued`? | Recommended: the director in the VM, told by the meeting report; the wrapper stays `main`-only | A wider wrapper (any `*-continued` ref) or a merge on the host in a temporary worktree | **Dropped** (by: user, 2026-12-08; PRM-D5): no continued branch; a branch merged on GitHub goes on in the same branch with `main` merged in (PRM-R4) | With merge commits a merged branch is detectable (its tip is an ancestor of `main`), and a new PR shows only the new commits |
| PRM-Q9 | Does the meeting job run the hourly copy first? | Recommended: no, it reads the last copy as it is (at most an hour old) | A factory-side system timer scheduled just before the user job | **The job runs right after an hourly copy, per finished task or on demand, not at fixed hours** (by: user, 2026-12-08; PRM-D6); the timing: a user timer after the factory's hourly timer, the job never starting the copy (by: agent, PRM-D7) | ADR-0016 replaces fixed meetings with a review document per finished task |
| PRM-Q10 | A GitHub credential usable by the job with nobody there (a standing credential of the user's on the host)? | Recommended: none until the user decides; the job prepares and reports, the user pushes at the meeting. Same question for the wrapper that bundles the mailbox: its sudoers rule asks a password, so a timed run with nobody there can only use it `NOPASSWD` (or read an older bundle) | | **None: no unattended push** (by: user, 2026-12-08; PRM-D4). The bundle wrapper is used only by the user's own commands (PRM-D8) | Only the user pushes to GitHub (AGENTS.md); no other reason given |
| PRM-Q7 | Lead time of the job before a meeting | 30 min, a setting next to the meeting times | One setting | Moot: no meeting times (ADR-0016, PRM-Q9's answer, 2026-12-08) | by: agent, follows PRM-Q9's answer |

## Decisions
- ~~PRM-D1 (by: agent, to confirm, PRM-Q2): the meeting job pushes only to the backup repo (branches, draft PRs, the backup push); the project repo only through `nbs pr`. Why: it keeps "only the user pushes to GitHub" true in its strict reading for the project repo, while the user reads diffs before the meeting (ADR-0011). ADR: none (ADR-0015 covers the backup push).~~ (removed: replaced by PRM-D4, the user's answer of 2026-12-08)
- PRM-D2 (by: agent, PRM-Q3): the checks record is a file in the director's folder, keyed by the tip SHA. Why: no change to the gate or the hook; a new commit makes the record stale by itself. ADR: none.
- PRM-D3 (by: agent): `main` enters the mailbox only as a bundle `factory` fetches fast-forward (ADR-0015); every other ref enters through the gate from a VM; the mailbox never loses a ref. Why: the hook stays as it is; history is never rewritten; no git of the user runs in the mailbox.
- PRM-D4 (by: user, 2026-12-08, PRM-Q2, Q10): no unattended push under the user's account. The meeting job prepares (the ready branches, the backup, the report); the user pushes. No standing GitHub credential is used by a job with nobody there. Why: only the user pushes to GitHub (AGENTS.md), the backup repo included. ADR: ADR-0015 (its backup-push bullet follows).
- PRM-D5 (by: user, 2026-12-08, PRM-Q8 dropped): no `<branch>-continued`. A branch merged on GitHub is recognised by its tip being an ancestor of `main`; work added after the merge goes on in the same branch with `main` merged in, and a new PR shows only the new commits (PRM-R4). Why: PRs merge with merge commits (ADR-0017), so the merge is detectable and the branch stays mergeable without a new name. ADR: ADR-0017.
- PRM-D6 (by: user, 2026-12-08, PRM-Q9): the meeting job runs right after an hourly copy, per finished task or on demand, not at fixed hours (no 9:00 and 18:00). Why: ADR-0016 replaces fixed meetings with a review document per finished task. ADR: ADR-0016 (proposed).
- PRM-D7 (by: agent, 2026-12-08, PRM-Q9, the cautious side the user asked for): the job's systemd user timer fires every hour at 20 minutes past, after the factory's hourly system timer (`OnCalendar=hourly`, a pass limited to 15 minutes, HRLY-R5), so it reads a finished copy; the job never starts the copy itself, and run by hand it reads the last copy and prints its age. Why: starting `nbs-hourly.service` from the user's unattended job would need a standing right (a sudoers or polkit rule) over a root-managed service; a timer after the existing one needs no new right. Alternative: the job triggers the copy (`systemctl start nbs-hourly.service` through such a rule). Known limit: a pass that ends late is read by the next run, an hour later. ADR: none.
- PRM-D8 (by: agent, 2026-12-08, from PRM-D4, to confirm): the pushes the job prepares run with `nbs meeting push <project> [--dry-run]`, which the user runs; only the user's own commands (`nbs pr`, `nbs meeting push`) call ADR-0015's bundle wrapper (its password asked then), so the unattended job reads the last bundle and the hourly copy and never needs the wrapper `NOPASSWD`. Why: one command for the user to run what was prepared; no sudo rule without a password. Alternative: `nbs meeting prepare --push`. ADR: none.
- PRM-D9 (by: user, 2026-12-08, ADR-0015 / PRM-S0): ADR-0015's mechanism, the bundles through two drop folders with one writer each, the staging repo and the two root-owned wrappers, as the agent recommended. Why: the user's choice of the recommended option. ADR: [ADR-0015](../adr/0015-factory-holds-no-github-credential.md).

## Rejected alternatives
- The meeting job opening the real PRs: the project repo written without the user's act.
- Git notes for the checks record: a ref type the hook refuses today; changing the hook is a contract change.
- Rebasing a branch on the new `main`: forbidden (design.md).
- A `<branch>-continued` branch for work after a merge (PRM-Q8, dropped by the user on 2026-12-08): with merge commits the same branch, with `main` merged in, carries on (PRM-D5).
- The meeting job pushing by itself under the user's account, to the backup repo only (former PRM-D1): no unattended push (PRM-D4).

## Slices
Feature flag: none (every command is run by hand until PRM-S5's timer, which `nbs factory init|update` installs; the timer's runs prepare and report, never push).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| PRM-S0 | ADR-0015's host side: the two drop folders, the staging repo, the two root-owned wrappers and their sudoers rule, paths in `layout.mjs` | ADR-0015 | Usable alone (unused until S1) | | | todo |
| PRM-S1 | `nbs pr <project> <branch>`: mailbox → checkout → GitHub → PR, with `--dry-run`, tested against local bare repos and a stubbed `gh` | PRM-R1, R2, R9, R10 | Usable alone | | | todo |
| PRM-S2 | `nbs pr --sync`: `main` back into the checkout and the mailbox (ADR-0015) | PRM-R3, R9 | Usable alone; needs ADR-0015 accepted | | | todo |
| PRM-S3 | Branches merged on GitHub: recognised (tip an ancestor of `main`), listed with the work since, and that work sent again by `nbs pr` on the same branch (no `<branch>-continued`) | PRM-R4 | Usable alone | | | todo |
| PRM-S4 | Checks records (the director skill writes them; the host reads them), `nbs meeting prepare` by hand (ready branches and the backup prepared, the report) and `nbs meeting push` (the user's pushes: ready branches to the backup repo with draft PRs, the backup push) | PRM-R5, R6, R7 | Usable alone | | | todo |
| PRM-S5 | The user timer after each hourly copy, acting when a finished task arrived (PRM-D6, D7) | PRM-R6 | Usable alone: prepares and reports, never pushes | | | todo |
| PRM-S6 | Removing the tokens (ADR-0015): revoked first by the user; `add-project` (no `fetchMain`, no remotes, no `safe.directory` note), `nbs project init` (stops for `nbs pr --sync`), the hourly backup push, design.md and specs | ADR-0015 | After S2 (else no way to bring `main` in); the backup gap until S4 is the user's call | | | todo |

### Slicing rationale
S1 is the command the user needs first and the smallest complete path to GitHub. S2 and S3 close the loop after a merge; S2 waits on ADR-0015. S0 builds ADR-0015's host side, which S1 to S4 use. S4 assembles the meeting from pieces that already exist (the hourly copy, S1's push, the records) and runs by hand first (ADR-0011: action first, automation second); S5 only schedules it, after each hourly copy (ADR-0016), and its runs never push (PRM-D4). S6 removes the tokens once S2 can bring `main` in; until S4, no backup push runs (the user's call).

## Contracts
- `nbs pr`, `nbs pr --sync`, `nbs meeting prepare`, `nbs meeting push` (flags); the config key `projects.<p>.checkout` (`config/README.md`); the user timer's schedule (PRM-D7).
- The checks record's format (PRM-R5), read by scripts (AGENTS.md "Formats read by scripts").
- The meeting report's place and sections.
- ADR-0015's paths (the two drop folders, the staging repo), the wrappers' interface and their sudoers line, the user config key for the backup URL; HOST-R10's two remotes removed from `add-project` (S6).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| PRM-R1, R2 | unit (plan from observed refs), integration (scratch mailbox, checkout, bare `origin`, stubbed `gh`) | |
| PRM-R3, R4 | unit, integration (a merged branch, a deleted branch, a merged branch with commits since, sent again on the same branch) | |
| PRM-R5 | unit (record parsing, readiness) | |
| PRM-R6, R7 | unit (plan, report text, nothing pushed by `prepare`), integration (scratch backup repo, stubbed `gh`) | |
| PRM-R9 | unit (`--dry-run` plans change nothing) | |

## Closing
