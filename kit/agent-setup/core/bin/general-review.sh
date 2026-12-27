#!/usr/bin/env bash
# The general review of a branch by another model (Codex), once, beside the kit's own reviewers (CUT-R7).
#
# Usage, from the checkout, on the branch to review: bash general-review.sh <base branch> [<output file>]
# The findings go to the output file (default: a temporary file, outside the checkout). It always exits 0, and its last
# line is `General review: done, findings in <file>` or `General review: not run (<reason>)`.
#
# It never blocks the work (CUT-D8): one try, no retry, no wait for credit, no other model. A reason is one of this
# script's own, since the line is copied into a committed report; what the tool said goes to the standard error only.
#
# Settings, from the environment: GENERAL_REVIEW_MODEL, GENERAL_REVIEW_EFFORT, GENERAL_REVIEW_TIMEOUT (as `timeout` reads it).
set -u

base="${1:-}"
output="${2:-}"
codex="${HOME:-}/.local/bin/codex"
model="${GENERAL_REVIEW_MODEL:-gpt-6.2-sol}"
effort="${GENERAL_REVIEW_EFFORT:-high}"
limit="${GENERAL_REVIEW_TIMEOUT:-25m}"

work=""
trap 'rm -rf "$work"; exit 0' EXIT

not_run() {
  local line="General review: not run ($1)"
  if [ -n "$output" ]; then printf '%s\n' "$line" >"$output"; fi
  printf '%s\n' "$line"
  exit
}

unwritable="the output file can't be written"
no_temporary="no temporary file can be made"
if [ -n "$output" ]; then
  # Emptied first: an older run's findings are never taken for this one's.
  { mkdir -p "$(dirname "$output")" && : >"$output"; } || { output=""; not_run "$unwritable"; }
fi
[ -n "$base" ] || not_run "no base branch given"
git rev-parse --verify --quiet --end-of-options "$base^{commit}" >/dev/null || not_run "the base branch does not exist"
[ -x "$codex" ] || not_run "Codex is not installed"
# The sign-in is the user's plan: an API key left in the environment would bill something else.
unset OPENAI_API_KEY CODEX_API_KEY
"$codex" login status >&2 || not_run "Codex is not signed in"

work="$(mktemp -d)" || not_run "$no_temporary"
events="$work/events.jsonl"

# Read-only and never asking (CUT-Q17). The two settings aren't enough: Codex runs a command that its rules allow
# (`npm install` in the kit's) outside the sandbox, and starts its configuration's MCP servers outside it too.
timeout --kill-after=10s "$limit" "$codex" exec --ignore-rules --ignore-user-config \
  review --base "$base" --json --output-last-message "$work/review.md" \
  -c 'sandbox_mode="read-only"' -c 'approval_policy="never"' \
  -c "model=\"$model\"" -c "model_reasoning_effort=\"$effort\"" \
  >"$events" </dev/null
status=$?

failure="$(grep '^{"type":"turn.failed"' "$events")"
if [ -n "$failure" ]; then printf '%s\n' "$failure" >&2; fi

case "$status" in
  0) ;;
  124 | 137) not_run "no answer in time" ;; # 137: it had to be killed
  *)
    # Read in Codex's own failure only: the commands of the review may print the same words.
    if grep -q -i -E 'usage limit|quota|rate limit|too many requests|credit' <<<"$failure"; then not_run "no credit left"; fi
    if grep -q -i -E '401 unauthorized|(sign|log) in again' <<<"$failure"; then not_run "Codex is not signed in"; fi
    not_run "Codex ended with an error"
    ;;
esac
[ -s "$work/review.md" ] || not_run "Codex ended with an error"
# Codex answers even when none of its commands could run (no helper program, no bubblewrap): that review saw no code.
# One event a line, and a quote inside a text is escaped there: a command's own output can't match.
ran_well='"type":"command_execution".*"exit_code":0,"status":"completed"}}$'
if ! grep -q "^{\"type\":\"item.completed\".*$ran_well" "$events"; then
  # Why, for the session: the last errors and failed commands, then the answer, which is sometimes the only one to say it.
  grep -E '^\{"type":"item.completed","item":\{"id":"[^"]*","type":"(error|command_execution)"' "$events" | tail -n 3 | cut -c1-1000 >&2
  head -c 1000 "$work/review.md" >&2
  not_run "Codex answered without having read the code"
fi

if [ -z "$output" ]; then output="$(mktemp)" || not_run "$no_temporary"; fi
cp "$work/review.md" "$output" || not_run "$unwritable"
printf 'General review: done, findings in %s\n' "$output"
