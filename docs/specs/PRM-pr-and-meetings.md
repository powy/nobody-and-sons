# PRM: `nbs pr` and the meeting preparation job

Scope: pr
Status: draft (written unattended by the director, 2026-12-07; approved by the arbiter for the non-parked parts; PRM-Q2, Q8, Q9, Q10 and ADR-0015's mechanism parked for the user)

## Goal
The user sends a VM's finished branch to GitHub and opens its PR in one command, and brings the merged `main` back to the factory with another, without `factory` ever holding a GitHub credential ([ADR-0015](../adr/0015-factory-holds-no-github-credential.md), proposed). Before each meeting a job run as the user gathers the VMs' work, prepares the branches that are ready, pushes the backup, and writes a short meeting report.

## Non-goals
- The PR queue (ADR-0011: merge `main`, wait for CI, squash-merge, next): it needs CI running the tests; its own spec.
- Merging on GitHub: always the user's act.
- The meeting itself and how its decisions reach the director (todo.md).
- The review interface's buttons for these commands (UI spec, later slices).
- A better backup than the twice-daily push (design.md, later).

## Requirements
- PRM-R1: `nbs pr <project> <branch> [--dry-run]`, run as the user: asks `factory` for a fresh bundle of the mailbox (ADR-0015's wrapper, `branches.bundle`), fetches it into the user's staging bare repo (`transfer.fsckObjects=true`), takes `<branch>` from there into the user's checkout (fast-forward only: a local branch of that name that diverged stops it), pushes it to GitHub (`origin`, the user's credentials), and opens its PR against `main` with `gh pr create`. No git process of the user runs in the mailbox. Re-run: an up-to-date branch and an existing PR are said, nothing changes; new commits are pushed (fast-forward only), the PR keeps them.
- PRM-R2: The PR's title is the branch's Conventional-Commit title, read from the branch: the subject of its first commit whose subject has the form `<type>(<scope>): …` with the branch's type (CONTRIBUTING.md); none found stops `nbs pr` and prints the `gh pr create` line to finish by hand. The body is the branch's pre-PR report when the branch has one (`docs/reports/…` added by the branch), else a short list of its commits.
- PRM-R3: `nbs pr <project> --sync [--dry-run]` (the way back after a merge, and a new project's first `main`), run as the user: fetches GitHub into the checkout, checks `refs/remotes/origin/main` against `git ls-remote origin refs/heads/main`, writes `main.bundle` into the user's drop folder, and has `factory` take it into the mailbox through ADR-0015's wrapper (fast-forward only, printed first); then lists each branch (from a fresh `branches.bundle`) whose PR was merged or whose GitHub branch was deleted.
- PRM-R4 (**parked**, PRM-Q8): A branch merged (squash: its tip is never an ancestor of `main`) or deleted on GitHub while the director kept pushing to it is listed with its commits after the PR's head SHA (from `gh`); recommended: the meeting report tells the director, who makes `<branch>-continued` itself in the VM (a new branch at its tip, the new `main` merged in, never a rebase) and pushes it through the gate as usual (the hook accepts it); the host's wrapper stays limited to `main`.
- PRM-R5: How a branch records that its full checks passed (the test-host run for this repo; the project's slowest checks elsewhere): the director writes `~/director/<project>/checks/<branch>.json` (`{"sha": "<tip>", "result": "pass"|"fail", "kind": "test-host", "at": "<ISO time>", "log": "<path in the VM>"}`), which the host pulls with the director's state (HRLY). A branch is **ready** when its record says `pass` for its current tip in the mailbox. The record is the agent's own claim: it only decides which branches get a draft PR on the backup repo, never what reaches the project repo.
- PRM-R6: The meeting job: `nbs meeting prepare [--dry-run]`, run as the user before each meeting time (ADR-0012's list; lead 30 min, a setting), by a systemd user timer (**blocked on PRM-Q2**): it reads the last hourly copy as it is (the copy runs as `factory`; PRM-Q9), asks for a fresh `branches.bundle`, and for each ready branch pushes it from the staging repo to the private `<project>-nbs-backup` repo with a **draft PR there** (ADR-0011), never to the project repo; then the backup push from the staging repo (`--all --tags`, never `--mirror`, to the URL in the user's own config, ADR-0015). A push failure (no usable credential) is written in the report.
- PRM-R7: The meeting report, one per meeting: `<state>/meetings/<project>/<date>T<time>Z.md` (state: the user's `~/.local/state/nbs/` until WS's layout, PRM-Q5): per project, the ready branches (link to their draft PR, title, checks record), the branches not ready and why (no record, failed, record for an older tip), branches continued (PRM-R4), the director's `progress.md` "Blocked" and "To confirm" items, quota if known. Short: one screen per project.
- PRM-R8: The host never writes into a VM (logs and state are pulled). What happened to the director's branches reaches it only through the mailbox (`main` and `<branch>-continued`, which the VM fetches; `nbs start` already updates `main`) and through the meeting report, which lists them for the user to tell the director (PRM-Q6).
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
| PRM-Q2 | May the meeting job push under the user's account by itself (goals.md: check it against "only the user pushes to GitHub")? **Parked.** | Yes, but only to the private backup repo (branches and draft PRs); the project repo only through `nbs pr`, which the user runs | If not allowed: the job only prepares the checkout and the report; the user runs the pushes | | |
| PRM-Q3 | How does a branch record that its checks passed? | A JSON file per branch in the director's folder (PRM-R5), pulled with the state; no Git ref (the hook would need to accept a notes ref, a contract change) | A record format change; or git notes through the gate | | |
| PRM-Q4 | The PR title's source | The branch's first Conventional-Commit subject of its type (PRM-R2) | Titles edited by hand on GitHub | | |
| PRM-Q5 | Where do meeting reports go? | `~/.local/state/nbs/meetings/` now; the instance repo's archive later (INST-R6) | A move of small files | | |
| PRM-Q6 | How does the director learn of `<branch>-continued`? | Through the meeting report, by the user; the VM fetches the mailbox at its next start (`nbs start` already updates `main`) | A file in the VM written by the host would break "the host never writes into a VM" | | |
| PRM-Q8 | Who makes `<branch>-continued`? **Parked: it decides whether the host's wrapper writes more than `main`.** | Recommended: the director in the VM, told by the meeting report; the wrapper stays `main`-only | A wider wrapper (any `*-continued` ref) or a merge on the host in a temporary worktree | | |
| PRM-Q9 | Does the meeting job run the hourly copy first? **Parked: a privilege choice.** | Recommended: no, it reads the last copy as it is (at most an hour old) | A factory-side system timer scheduled just before the user job | | |
| PRM-Q10 | A GitHub credential usable by the job with nobody there (a standing credential of the user's on the host)? **Parked (with PRM-Q2).** | Recommended: none until the user decides; the job prepares and reports, the user pushes at the meeting. Same question for the wrapper that bundles the mailbox: its sudoers rule asks a password, so a timed run with nobody there can only use it `NOPASSWD` (or read an older bundle) | | | |
| PRM-Q7 | Lead time of the job before a meeting | 30 min, a setting next to the meeting times | One setting | | |

## Decisions
- PRM-D1 (by: agent, to confirm, PRM-Q2): the meeting job pushes only to the backup repo (branches, draft PRs, the backup push); the project repo only through `nbs pr`. Why: it keeps "only the user pushes to GitHub" true in its strict reading for the project repo, while the user reads diffs before the meeting (ADR-0011). ADR: none (ADR-0015 covers the backup push).
- PRM-D2 (by: agent, PRM-Q3): the checks record is a file in the director's folder, keyed by the tip SHA. Why: no change to the gate or the hook; a new commit makes the record stale by itself. ADR: none.
- PRM-D3 (by: agent): `main` enters the mailbox only as a bundle `factory` fetches fast-forward (ADR-0015); every other ref enters through the gate from a VM; the mailbox never loses a ref. Why: the hook stays as it is; history is never rewritten; no git of the user runs in the mailbox.

## Rejected alternatives
- The meeting job opening the real PRs: the project repo written without the user's act.
- Git notes for the checks record: a ref type the hook refuses today; changing the hook is a contract change.
- Rebasing a continued branch on the new `main`: forbidden (design.md).

## Slices
Feature flag: none (every command is run by hand until PRM-S5's timer, which `nbs factory update` installs only with the meeting times set).

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| PRM-S0 | ADR-0015's host side: the two drop folders, the staging repo, the two root-owned wrappers and their sudoers rule, paths in `layout.mjs` | ADR-0015 | Usable alone (unused until S1) | | | todo |
| PRM-S1 | `nbs pr <project> <branch>`: mailbox → checkout → GitHub → PR, with `--dry-run`, tested against local bare repos and a stubbed `gh` | PRM-R1, R2, R9, R10 | Usable alone | | | todo |
| PRM-S2 | `nbs pr --sync`: `main` back into the checkout and the mailbox (ADR-0015) | PRM-R3, R9 | Usable alone; needs ADR-0015 accepted | | | todo |
| PRM-S3 | Continued branches | PRM-R4 | Usable alone | | | **waits on PRM-Q8** |
| PRM-S4 | Checks records (the director skill writes them; the host reads them) and `nbs meeting prepare` by hand: ready branches to the backup repo with draft PRs, the backup push, the report | PRM-R5, R6, R7 | Usable alone | | | todo |
| PRM-S5 | The timer before each meeting | PRM-R6 | Installed only when the meeting times are set | | | **waits on PRM-Q2, Q10** |
| PRM-S6 | Removing the tokens (ADR-0015): revoked first by the user; `add-project` (no `fetchMain`, no remotes, no `safe.directory` note), `nbs project init` (stops for `nbs pr --sync`), the hourly backup push, design.md and specs | ADR-0015 | After S2 (else no way to bring `main` in); the backup gap until S4 is the user's call | | | todo |

### Slicing rationale
S1 is the command the user needs first and the smallest complete path to GitHub. S2 and S3 close the loop after a merge; S2 waits on ADR-0015. S0 builds ADR-0015's host side, which S1 to S4 use. S4 assembles the meeting from pieces that already exist (the hourly copy, S1's push, the records) and runs by hand first (ADR-0011: action first, automation second); S5 only schedules it. S6 removes the tokens once S2 can bring `main` in; until S4, no backup push runs (the user's call).

## Contracts
- `nbs pr`, `nbs pr --sync`, `nbs meeting prepare` (flags); the config keys `projects.<p>.checkout` and the meeting lead time (`config/README.md`).
- The checks record's format (PRM-R5), read by scripts (AGENTS.md "Formats read by scripts").
- The meeting report's place and sections.
- ADR-0015's paths (the two drop folders, the staging repo), the wrappers' interface and their sudoers line, the user config key for the backup URL; HOST-R10's two remotes removed from `add-project` (S6).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| PRM-R1, R2 | unit (plan from observed refs), integration (scratch mailbox, checkout, bare `origin`, stubbed `gh`) | |
| PRM-R3, R4 | unit, integration (a merged branch, a deleted branch, a continued branch) | |
| PRM-R5 | unit (record parsing, readiness) | |
| PRM-R6, R7 | unit (plan, report text), integration (scratch backup repo, stubbed `gh`) | |
| PRM-R9 | unit (`--dry-run` plans change nothing) | |

## Closing
