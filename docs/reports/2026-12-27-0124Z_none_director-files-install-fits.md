# fix(vm): install the director's files however many they are

- **Task ID:** 2026-12-27-0124Z_none_director-files-install-fits
- **Spec / slice:** docs/specs/VM-project-vm.md (VM-R18), no slice
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on fix/director-files-install-fits, base main
- **Feature flag:** none

## Context
On 2026-12-27 `provision-vm` stopped with `spawn E2BIG` at the step that installs the director's files (VM-R18). The install script is given to `ssh` as one argument, and Linux refuses an argument of 128 KiB or more. Each file's line repeated the removal of every temporary name, so the script grew with the square of the number of files: 248 KB for 42 files.

The lists the script repeats are now written once, as two shell functions. The script is 27 KB for 42 files and 79 KB for 126, and what it does is unchanged. A unit test refuses a script above 96 KiB, for the current files and for three times as many, so an added file can't bring the failure back.

## Decisions made during the work
- To confirm: the limit is 96 KiB (`MAX_SCRIPT_BYTES`, in the unit test), a quarter under Linux's own. A lower one, such as 64 KiB, would need a more compact script for three times the files. Recorded under VM-R18 and in the agent-log.
- To confirm: two approved unit tests are changed, with the arbiter's approval. They required the full removal command on each line, which was the cause of the failure. They now require one `remove_new` function that names every temporary file, called on every failure.
- To confirm: an integration test, not asked for, runs the script as one argument in a scratch root, with stand-ins for `sudo`, `systemctl` and `tmux`. Before the fix it failed with the same `E2BIG`. The alternative was to compare the text only, which doesn't show that the behaviour is kept.
- The builder of the script takes the list of files as a parameter, `VM_LAYER` by default, for the tests.

## Findings
- **The removal was not enough.** The list of files that would change was written twice, once per refusal. With only the removal written once, the arbiter estimated about 100 KB for 126 files, over the limit. Both lists are therefore functions.
- **The other scripts that list `VM_LAYER` don't share the cause.** The probe of `provision-vm` (`probeScript`, 7 KB, now under the same size test) and that of `nbs start` (`vmProbeScript`) name each file once. `readDirectorFiles` gives git one argument per path. The base image's build script travels in cloud-init's data, not in an argument.

## Open points
- The size test follows the current list of files: at about 53 files, three times as many pass 96 KiB, while the real script is about 33 KB. The test then fails early, on purpose, with the count and the size in its message.
- Sending the scripts to a VM through standard input would remove the limit for every step. It is a wider change (`inVm` in `ops/provision-vm.mjs`, `ops/lib/nbs-vm.mjs`), not needed at this size.
- The step hasn't run against a real VM since the fix: the next `provision-vm` on the host is that check.
- Size: about 150 changed lines before this report, for an aim of 120. The integration test is 95 of them.

## How to check
- `node --test ops/lib/provision-director-files-install.test.mjs ops/lib/provision-director-files.test.mjs`
- `node --test ops/lib/provision-director-files-install.integration.mjs`
- On the host, with the director stopped: `node ops/provision-vm.mjs <project>` installs the director's files, and a second run with `--dry-run` plans nothing for them.

## Verification
- Full checks passed: the clean install; the typecheck; unit tests 1907 pass, 1 skipped, 0 fail; the commit titles; integration tests 951 pass; the hourly-copy suite 13 pass, 3 skipped. No test-host test ran.
- Red-test gate: the arbiter approved the tests, the two changed ones included. They failed with `E2BIG` or on the size before the fix.
- Review: correctness, design and risk, then the arbiter; no blocking finding. Three minor ones are fixed: a unit test that no longer proved the refusal's list, a missing parameter in a comment, and whose figures the spec's line gives. One is rejected: replacing the size test on three times the files, which is what was asked for. No reviewer read those three fixes.
