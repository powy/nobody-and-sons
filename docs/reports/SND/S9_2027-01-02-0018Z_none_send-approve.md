# feat(send): approve a prepared plan by its digest

- **Task ID:** 2027-01-02-0018Z_none_send-approve
- **Spec / slice:** docs/specs/SND-send-without-typing.md, slice SND-S9
- **Ticket:** none
- **PR:** none yet · Stack: 10 of 14 on docs/send-spec, base main
- **Feature flag:** none

## Context
`nbs pr <project> --approve <digest>` sends the plan that `--prepare` wrote, without a question or a terminal (SND-R7). It pushes each approved commit and opens each pull request with the title and description of the plan, bases first. It sends nothing when the plan is missing, edited, used or more than 30 minutes old. The same goes when anything it showed has moved: `main`, a branch, a base, a text, a pull request, the checks or the work in the VM. A plan is used once: of two approvals at the same moment, only one sends.

Giving the digest is the approval: `--prepare` showed the plan, the digest covers exactly its content, and only the user's own session on the host can run either command (SND-D1, SND-R12).

Every real send, on the terminal or by a digest, now adds one line to `sent.jsonl` in the user's state folder: when, how it was approved, which commits reached GitHub, and their pull requests (SND-R11). A send on the terminal changes in two other ways. It is refused when `origin` pushes to an address other than the project's repository. It no longer opens a new pull request when the one it showed as open was closed meanwhile.

## Decisions made during the work
All are recorded in SND-D18.
- To confirm: a plan is used as soon as it is moved to `sent/`, before the first push, even when that push then fails.
  Moving it after the send would let two approvals send it. The cost is one more `--prepare` after a failure.
- To confirm: a plan's age is judged when the run starts.
  The sync and the bundle that follow don't count, so a send can begin a little after the 30 minutes. The alternative is to judge it again just before the push.
- To confirm: every address `origin` pushes to must be the project's repository, in a send on the terminal too.
  Git pushes to all of them, and only the address it fetches from was checked. A checkout that also pushes to a mirror is now refused.
- To confirm: a push ended by its 10-minute limit is logged as `failed`, though it may have gone through.
  The message asks to look on GitHub. The alternative is a fifth result, `unknown`.
- To confirm: when the approved pull request is gone once its commit is pushed, the send is `partial` and none is created.
  A new pull request isn't what was approved.

## Open points
- A plan made by `--ready --prepare` can be refused at its approval when a branch is built on another unmerged branch that has no open pull request and isn't in the plan: the approval reads the branches as named ones, whose rule is stricter. Nothing wrong is sent. For the review of the whole feature (SND-S11).
- `--prepare` ends with `digest: <64 characters>`. BRD-R10 expects the digest alone on the last line: one of the two must change before the interface reads it.
- Whether a `git fetch` or `git push` killed at its time limit leaves a lock in the checkout was not tried. It was open since SND-S8.
- ADR-0028, which covers approvals without a terminal, is still proposed. SND-Q12 accepts that.
- Size: about 1,400 changed lines with this report, well above the 360 aimed at. About 860 are tests: each refusal has its case, on scratch repositories.
- Commits: beyond the four planned, one for the documents and one for the review's corrections.

## How to check
From a checkout of the branch:
- `node --test ops/lib/pr-approve-plan.test.ts ops/lib/pr-sent-plan.test.ts ops/lib/nbs-usage.test.mjs`
- `node --test ops/lib/pr-approve.integration.mjs` (scratch repositories; nothing reaches GitHub)
- On a host: `node ops/nbs.mjs pr <project> <branch> --prepare`, then `node ops/nbs.mjs pr <project> --approve <digest> --dry-run`, which compares and sends nothing. Without `--dry-run` it sends; a second run says that the plan was used, and when. `tail -1 <root>/nbs-instance/state/pr/<project>/sent.jsonl` shows the line.

## Verification
- Red-test gate: the arbiter approved the tests with seven changes, three of them blocking; all were made as it described.
- Review: correctness, design and risk reviewers, nothing blocking. The arbiter accepted their eight minor findings and all are fixed. The main ones: a token held in `origin`'s address was printed in the refusal, and a log line cut short took the next one with it. Each fix of behavior has a test that failed before it; no approved assertion was changed.
- After the corrections: the typecheck passed; unit tests, 2,097 passed and 1 skipped; integration tests of the approval, the single send, the sync and the batch, 171 passed.
- No test-host test was run: they need a host of their own.
- The full check, slow suites included, runs on the branch's last commit.
