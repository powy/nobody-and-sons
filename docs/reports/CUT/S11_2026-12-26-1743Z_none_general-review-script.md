# feat(cut): the kit's script for a general review by another model

- **Task ID:** 2026-12-26-1743Z_none_general-review-script
- **Spec / slice:** docs/specs/CUT-cut-and-review-once.md, slice CUT-S11
- **Ticket:** none
- **PR:** none yet · Stack: 3 of 10 on docs/cut-spec, base main
- **Feature flag:** none

## Context
The kit gains `general-review.sh`, which asks Codex, once, for a review of the current branch against its base (CUT-R7). It never blocks the work: it always exits 0, and its last line says where the findings are, or `General review: not run (<reason>)` with a reason of its own list. Its model, effort and time limit come from the environment. `install.mjs` installs it with the kit's other scripts, and nothing calls it until a project's setting does (CUT-S6).

Codex runs unattended there, which ADR-0019 and AGC-Q8 excluded. This is the one exception, read-only, with a decision record of its own. Asking Codex for a read-only sandbox turned out not to be enough: a command that a Codex rule allows, such as `npm install` with the kit's rules, still ran outside it. The script leaves Codex's rules and configuration out, which holds.

## Decisions made during the work
- To confirm: the general review is an exception to "Codex isn't run unattended" (CUT-Q17, taken at its default; CUT-D27 and the new ADR).
  Accepting it accepts that Codex can read the VM's Claude and Codex logins, as the ADR's "To watch" says. The alternative is a guard of ours for Codex first.
- To confirm: the ADR's number. The file is `docs/adr/NNNN-general-review-runs-codex-unattended.md`, because 0030 is reserved for another decision and no other new number was allowed. Recommended: 0031, before the merge.
  Places to change: the file's name, its title and its Status line; the links in `docs/design.md` and `config/README.md`; CUT-D27 in the spec; this report.
- To confirm: a review counts only when at least one of Codex's commands ended well, read in its events (CUT-D28). The alternative is the trial's search for known sentences, which the code under review can contain.
- To confirm: API keys of the environment (`OPENAI_API_KEY`, `CODEX_API_KEY`) are withheld from Codex, so the review stays on the plan the user signed in with (CUT-D28).
- To confirm: two reasons beyond the spec's list, `the output file can't be written` and `no temporary file can be made`, since the script must end 0 there too.
- Expected commits: two more than planned, one for the decision documents and one for the review's corrections.

Size: about 420 changed lines with this report, against an aim of 220. The tests are about 210 of them, and the exception's decision record was not in the estimate.

## What was tried
- `codex review` with `sandbox_mode="read-only"` and `approval_policy="never"`: `npm install` still ran a package's script outside the sandbox, which wrote in the checkout. That command has no option to leave the rules out; `codex exec review` has.
- `codex exec --sandbox read-only review` without `--ignore-rules`: the same escape.

## Findings
Seen with Codex 0.174.0 in an Ubuntu 24.04 container without network, a script playing the model:
- With `--ignore-rules` and `--ignore-user-config`, `npm install`, a request to leave the sandbox, a patch and a network connection are all refused.
- Without `--ignore-user-config`, an MCP server in the configuration of a trusted project's checkout is started outside the sandbox.
- Without its helper program or bubblewrap, Codex still ends 0 with a review. No command shows as ended well in its events. Without bubblewrap, nothing but the answer itself can say why, so the script shows its start.

Differences from the script as tried:

| As tried | Here |
|---|---|
| `codex review`, model and effort only | `codex exec review`, read-only, never asking, rules and configuration left out |
| exit 1 without a base | exit 0 with its line, always |
| up to 200 characters of the tool's error in the line | a reason of the script's own; the tool's text goes to the session's output |
| no code seen: known sentences searched for in the answer | no command ended well in the events |
| the time limit only asks Codex to end | it is killed 10 seconds later |
| findings in `.agent-review/` by default; a refused answer kept in `.unusable` | findings in a temporary file by default; the start of a refused answer in the session's output |
| `CODEX_BIN` names another program | `~/.local/bin/codex` only, where the image installs it |

## Open points
- No real review was run: it would have sent code to the vendor. The first one, in a VM signed in and made from an image with `vm.generalReview`, shows the rest (below).
- The tests replay recorded events, so they stay green when `codex.version` changes: `config/README.md` says what to check then. If the events' shape changed, every review would end as `not run`, never as a false success.
- The credit and sign-in reasons are recognized by words of Codex's failure message. An unknown wording gives `Codex ended with an error`.

## How to check
- `node --test kit/agent-setup/tests/general-review.integration.mjs kit/agent-setup/tests/vm-profile.integration.mjs ops/lib/agent-kit-tree.integration.mjs`
- Without Codex: `HOME=/nonexistent bash kit/agent-setup/core/bin/general-review.sh origin/main; echo $?` ends with `General review: not run (Codex is not installed)` and 0.
- For real, in a VM made from an image with `vm.generalReview` and with Codex signed in, on a branch: `bash ~/.agent-workflow/bin/general-review.sh origin/main` ends with `General review: done, findings in <file>`, and `git status` is unchanged.

## Verification
- Full checks, on the code as it ends: typecheck; 1822 unit tests pass, 1 skipped; 875 and 16 integration tests pass; commit titles.
- The script itself, run with the real Codex 0.174.0 and the script that plays the model: a good review, `npm install` refused, no helper, no bubblewrap, no credit, a refused sign-in and an error each give the expected line. `shellcheck` finds nothing.
- Red-test gate: the arbiter asked for two changes (events only when asked for, a marker of its own for the failure's message), applied, and approved the tests.
- Review, one round: reviewer-correctness, reviewer-design and reviewer-risk, nine distinct findings. The arbiter kept none as blocking: the ADR's missing number, raised as blocking, became minor (above). Seven were fixed. One was rejected: the test in `ops/lib/agent-kit-tree.integration.mjs` stays, since the plan asks for that proof.
