# feat(director): several builders only once their full checks pass at once

- **Task ID:** 2026-12-27-0339Z_none_several-builders-proof
- **Spec / slice:** docs/specs/DIR-director.md, DIR-R16, DIR-D24, DIR-D25 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on feat/several-builders-proof, base main
- **Feature flag:** none (the setting maxConcurrentTasks stays 1 by default)

## Context
The setting `maxConcurrentTasks` let several sessions of a project work at once, although nothing said that its VM could run their full checks together: two checks that share a port, a container or the memory fail each other's work. Above 1, the setting now counts only up to the number of full checks the VM has really passed at the same moment. The others wait, and the status says, for example, `2 builders: 3 asked, 2 proven`. With one builder, the default, nothing changes.

`nbs director prove-builders <project> <n>`, n from 2 to 8, asks for that proof; `--dry-run` prints what would run. Once no session runs, the director's loop runs the full check once alone, then n times at the same moment, each in a clean copy of `main` with its own Compose project name. It writes the result in `builders-proof.json`: each run's result and time, the lowest free memory and the highest load. Its log sets each time beside the single run's. A proof stands only for the command it was made with, and never changes the setting: prove first, then set the number.

A full check that fails beside another one, and then passes alone on the same commit, shows that the VM doesn't hold what it proved. The proof is then withdrawn, the log and the status say so, and the project is back to one builder.

A proof can also hold one run of the project's big tests beside the full checks. The status then says whether their queue may run while sessions work. The setting that names those tests, `suiteCommand`, and its queue come with another change.

## Decisions made during the work
- To confirm: DIR-D24, what a proof is. One full check alone comes first, to tell a broken `main` from a collision. A later failure at n takes back the proofs of n and above; a check that fails alone takes back none that passed. Big tests that fail beside the full checks leave the builders proven. Recorded in the spec and the agent-log.
- To confirm: a proof is recorded as not passed before it runs, and its request is removed. A VM that dies under it proves nothing and doesn't try it again; it has to be asked again.
- To confirm: while a request waits for the running sessions to end, nothing new starts. Alternative: wait for a quiet moment, which may never come.
- To confirm: DIR-D25, what withdraws a proof. A full check that failed beside another waits for that one to end, 30 minutes at most, before its second run (CHK-D7). A flaky test that fails beside another also withdraws the proof: the cautious side.
- To confirm: a project already above 1 falls back to one builder until it proves its number. Alternative: accept its present number until a first failure.
- To confirm: with more than one builder asked, every full check of a clean copy gets its own `COMPOSE_PROJECT_NAME`. All copies' folders are named `tip`, which Compose takes for one project. The command must then remove its own images and volumes (`docker compose down -v --rmi local`), since the loop's cleanup never does.
- To confirm: the status says nothing of builders when one is asked, and writes "1 builder" in the singular.
- To confirm: the loop already reads `suiteCommand`, which the settings refuse until the change that adds it.
- The commits differ from the plan. The end of a check's process group moved to a shared place in a commit of its own. The loop's run of the proof is in the third commit, with the counting, since both change the same file. Four commits hold corrections: one found on rereading, three from the review.
- Size: about 690 lines of code and 1390 in all, this report apart, for 380 aimed at. The proof needs its own runner, its record, its withdrawal and a command on both sides of the VM, and the tests are nearly half of the total.

## Findings
- `docker image prune` without `-a` removes only untagged images. While every copy shared one Compose project, each build untagged the last one's images, so they were cleaned; with one project per task they no longer are.
- `COMPOSE_PROJECT_NAME` wins over a fixed `name:` in the Compose file (checked with `docker compose config`): each copy keeps its own project. With one builder the variable isn't set, and such a file makes the copy and the checkout one project.
- `spawnSync` reports exit status 0 with an `ETIMEDOUT` error when a command handles the time limit's signal and exits 0.

## Open points
- The change that adds `suiteCommand` must test the big tests' run through the loop, and its queue must read `suiteBeside` in the status.
- "n builders", "builders' proof" and "big tests" are not in the glossary, which is reserved to other items. The glossary's Builder is a role.
- The checks that a VM runs and can be reached are now written in four host commands (`prove-builders-io.ts`, `director-send-io.ts`, `approve-spec-io.ts`, `correct-io.mjs`): one helper could replace them.
- The 30-minute limit of the wait, and a stop during it, are not tested.
- A check cut by its time limit or by a stop doesn't run its command's own cleanup: its containers, images and volumes stay until removed by hand. The runbook says so.
- A check killed before its end leaves no note: a collision with it is missed. A session's failure counts only when it runs its check again on the same commit; `TASK.md` asks for it.
- In the loop, older than this change: a full check that ignores the time limit's signal and exits 0 still passes (`fullCheckVerdict`).
- The command needs a VM whose director has this change (its next `provision-vm`); on an older one, it says so.

## How to check
- `node --test skills/director/lib/builders-proof.test.mjs skills/director/lib/check-runs.test.mjs`: what a proof allows, what replaces or withdraws it, what the status says.
- `node --test --test-name-pattern="DIR-R16" skills/director/director-loop.integration.mjs`: the runs at the same moment, the waits, a stop, a crash, the withdrawal.
- `node --test ops/lib/prove-builders-plan.test.ts ops/lib/prove-builders.integration.mjs`: the host's command.
- In a VM, after `provision-vm`, from the host: `node ops/nbs.mjs director prove-builders <project> 2 --dry-run`, then without `--dry-run`, and read the director's log.

## Verification
- On the code, all green: typecheck, commit titles, unit tests (1948 passed, 1 skipped). The loop's 229 integration tests and those of the host's commands, the gate and the launcher passed before the review; after its last corrections, the integration tests of DIR-R16 passed. The full check runs on the branch's last commit. No test-host test was run, and no proof was run on a real project.
- Arbiter at the red-test gate: refused first, with four changes asked for and made, then approved. Two later edits of the tests, a duplicate helper removed and a type, were approved too. Until the first of them, the loop's test file could not be loaded, so its red run showed nothing of the missing code.
- Review (reviewer-correctness, reviewer-design, reviewer-risk, then the arbiter): 14 findings, none blocking, all accepted. Twelve were settled in this change, in code or documents; two are under "Open points".
- The three reviewers then read the corrections: 8 more findings, none blocking. The arbiter accepted them, except one claim about Compose's fixed `name:`, which a run of Compose refuted; it approved the tests added and asked for small edits, all made. No reviewer read the fixes of this second pass, the last commit of code: only the arbiter did, before its own small edits.
