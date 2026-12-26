# feat(review): approve a spec before its merge with nbs director approve-spec

- **Task ID:** 2026-12-26-0236Z_none_spec-approved-command
- **Spec / slice:** none (adds a command to REV-R6 of docs/specs/REV-continuous-review.md)
- **Ticket:** none
- **PR:** none yet · Stack: 8 of 55 on fix/retry-reruns-reviews, base feat/spec-approved-in-loop
- **Feature flag:** none

## Context
REV-R6 lets a spec be approved before its merge by a line of `approved-specs` in the director's folder, but that line had to be written by hand in the VM, blob id included, and an id copied by hand is easily that of another version. `nbs director approve-spec <project> <branch>` writes it. It reads the branch from factory's bundle as `nbs pr` does, shows the branch's commit and each spec it adds or changes with its blob id, asks once on the terminal, and appends the lines the file doesn't hold yet, by one SSH script as `nbs correct` does. It refuses a branch that changes a path outside `docs/`, a branch with no spec, a spec that is a link, and a VM that is down. `--dry-run` prints the lines and writes nothing in the VM. The rule and the command's contract are in the REV spec (REV-R6, REV-D16), with a pointer in the CMD spec (CMD-R19).

## Decisions made during the work
- To confirm: the command approves the branch as the mailbox holds it when it runs, and all its specs together (REV-D16). The question shows the commit, which is what tells whether it is the version read. Alternatives: the version of the last review report, which may be older than the tip the loop compares with; the specs one by one, though the loop frees a branch only once all are approved.
- To confirm: the dry run checks the VM and reads the mailbox, so it refreshes factory's bundle and the staging repo (REV-D16), as the dry run of `nbs project remove` does. `nbs pr --dry-run` reads nothing, but this one would then have no line to print. It doesn't see a missing director's folder: only the write does.
- To confirm: a branch stacked on a code branch is refused even when its own commits touch only `docs/`, since it is compared with `main`. Alternative: compare with the branch below it, which the mailbox doesn't name.
- To confirm: the command is in modules of its own (`ops/lib/approve-spec-plan.ts`, `approve-spec-io.ts`), with its row in `nbs-plan.mjs` and its call in `nbs.mjs`. The folder `ops/lib/commands/` meant for new commands isn't in this stack. Recorded in the agent-log.
- CMD-R19 and not R18: the unmerged branch of `nbs report times` uses R18.
- Size: about 660 added lines for an aim of 240. The tests are 377 of them; the rest is the command (about 200), its contract and this report.

## Findings
- A script run in the VM's login shell can end with status 0 without having run: a dotfile that calls `exit 0` is enough. The script's last words say how many lines it added, and without them the command fails. `nbs correct` has no such check.

## Open points
- `nbs correct` says a correction is written when a dotfile ended the shell before its script. Likely fix: the same last words.
- A spec whose file name isn't plain ASCII can be approved here, but the loop never holds it in the first place: it reads git's quoted paths. Already an open point of the report of spec-approved-in-loop.
- When this stack meets the one that holds `ops/lib/commands/`, `nbs-plan.mjs` and `nbs.mjs` will conflict: the command's row and its call then move to that folder.
- Only the real host can show the whole path: sudo's wrapper, the question on the terminal, the SSH script in a VM. The tests stand in for all three.

## How to check
- `node --test ops/lib/approve-spec-plan.test.mjs`
- `node --test ops/lib/approve-spec.integration.mjs`
- On the host, with the VM running and a spec's branch in the mailbox: `node ops/nbs.mjs director approve-spec <project> <branch> --dry-run` prints the lines; compare an id with `git rev-parse <branch>:<path>`. Without `--dry-run`, answer `yes`, then read `~/director/<project>/approved-specs` in the VM. A second run says `already there`.

## Verification
- Full checks, all green: typecheck, commit titles, unit tests (1752 passed, 1 skipped), integration tests (791 passed) and the hourly copy's (16 passed). No test-host test was run: none covers this command.
- Arbiter at the red-test gate: approved on seven conditions (among them: the mailbox out of reach except while factory bundles it, a whole-line match, a failed write never said as done), all applied before the code.
- Review, two rounds (correctness, design, risk), then the arbiter: nothing blocking. Twelve minor findings: eleven fixed, one deferred (the non-ASCII names above). The arbiter approved each change the fixes made to the approved tests.
