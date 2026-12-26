# feat(follow): send a resolved conflict to its pull request once checked

- **Task ID:** 2026-12-26-1424Z_none_follow-sends-resolutions
- **Spec / slice:** docs/specs/FLW-follow-main-and-corrections.md, FLW-R14 and FLW-D15 (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 2 of 2 on feat/follow-syncs-main, base feat/follow-syncs-main
- **Feature flag:** none (the host key `follow.sendResolutions`, on by default)

## Context
When the director resolved a conflict between a branch and its base, the sync timer held the merge until it was sent by hand, while the pull request went on showing a conflict already resolved. On 2026-12-26 five such merges waited on the host, one for nine hours. The timer now pushes one by itself when it is in the director's exact form, starts from the branch's tip on GitHub, merges main or its base, changes only the files in conflict, and has a full check passed at that very tip in the hourly copy. Everything else stays held, with its reason.

Each resolution sent is said with its files and listed once by the next review report. The host key `follow.sendResolutions`, true by default, gives the earlier rule back when set to false. The upkeep session's prompt now concludes a merge without git's list of conflicts, a message the timer refuses.

The text of a resolution therefore reaches a pull request's CI before it is read. The record that lets it go is written in the VM, so it guards against a broken resolution, not against a hostile VM.

References: FLW-R14, FLW-D15, FLW-D16, FLW-D24, PRM-R5.

## Decisions made during the work
- To confirm: a resolution that also changes a file without a conflict stays held, and so does a merge without a conflict that carries a change of its own. The timer names only the files in conflict, so a change elsewhere would go unsaid. Alternative: send whatever the merge changed and name every file. Recorded in FLW-D24.
- To confirm: a clean refresh made on top of a resolution goes with it when the record names the new tip. Main often moves again before the full check has run, and the branch would otherwise be held for good. Recorded in FLW-D24.
- To confirm: a resolution whose first parent isn't GitHub's tip (made on a refresh or a resolution not sent yet) is held, as the rule's words say. Alternative: accept a chain of unsent merges. Recorded in FLW-D24.
- To confirm: the resolutions sent are kept in `<workspace>/resolutions-sent.json` (the last 200) and don't make a report by themselves. The review timer still writes one only for a new checks record. Recorded in the contract.
- To confirm: the upkeep session's prompt, outside the areas planned for this change, now gives `git commit --no-edit --cleanup=strip`. Alternative: accept git's `# Conflicts:` lines on the host, which loosens FLW-D16. Recorded in FLW-D24.
- To confirm: "the branch's base" is recognised by commits GitHub already has: the branch and the base named must share a commit that main lacks. An unrelated branch is refused, but a branch built on the same base passes too, and a hostile VM can tie two branches together with clean merges first. The base in the task's file was not used, since the VM writes it. Stricter alternative: `nbs pr` records on the host the base each branch was sent with. Recorded in FLW-D24.

## Findings
- The feature would never have fired as first planned: all six resolutions this project's upkeep sessions had pushed carry git's `# Conflicts:` lines, which `git commit --no-edit` keeps. The tests first built their merges another way and passed all the same. The arbiter saw it at the red-test gate.
- `git merge-tree` can report a conflict and name no file (some renamed folders). Such a merge is held.

## Open points
- The host needs the new engine, and each VM the new prompt, through its next `provision-vm`. A resolution made before that is held and is sent with `nbs pr`.
- A push GitHub took while its answer was lost, or a run killed right after the push, leaves the resolution on GitHub but in no report. Closing this needs an entry written before the push and settled at the next run.
- A held branch is said once per tip, so a full check that fails later at that tip shows in the review report only.
- `docs/glossary.md` has no word for a resolution; it is left alone here.
- Left from the review: the helper that writes a JSON file whole exists three times, and `lstatOrNull` three times.

## How to check
- `node --test ops/lib/pr-follow-resolutions.test.mjs ops/lib/resolutions-sent.test.ts ops/lib/pr-follow-resolutions.integration.mjs`
- On the host: `node ops/sync-main.mjs --dry-run` names the rule for resolved conflicts, and no longer does with `"follow": {"sendResolutions": false}` in the host file.
- On the host, after an upkeep session resolved a conflict and its full check passed: `journalctl --user -u nbs-sync-main` shows `resolution sent: <branch> <tip>, conflicts in <files>`, and `nbs review prepare <project>` lists it.

## Verification
- Checks on the final code: typecheck clean; unit 1822 pass, 0 fail, 1 skipped; integration 854 pass, 0 fail; `hourly-copy.integration.mjs`, run alone, 16 pass, 0 fail; commit titles pass. No test-host test ran. GitHub, the sudo wrappers and a real upkeep session were not exercised: local repositories stand in for them.
- Red-test gate: the arbiter asked for four changes (merges built as the session builds them, a base that also brings clean changes, GitHub's branch moving before the push, a branch's second resolution), then approved. Six deliberately broken versions of the code each failed a test. The tests added during the review were approved too.
- Review: two rounds with `reviewer-correctness`, `reviewer-design` and `reviewer-risk`, no blocking finding. The minor ones are fixed but for those under Open points and one kept on purpose: a configuration made without the key sends nothing. The arbiter closed the review with nothing blocking.
- Commits: three more than the four planned: the shared reader of a checks record, the upkeep prompt, and the review's fixes.
- Size: about 940 changed lines for an aim of 280. The tests are 528 of them; the list of resolutions sent, with its place in the report, and the reasons given for each hold make most of the rest.
