// Integration (DIR-S2a): director-loop against a scratch home (a bare mailbox, the project's checkout cloned from it,
// the director's folder under git) and a stub `claude` on the PATH, which plays a session as its mode file says.
// Prerequisite: node, git and sh. Run: node --test skills/director/director-loop.integration.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { proofRecord } from "./lib/builders-proof.mjs";
import { SUITE_REQUEST, suiteRequestName, suiteRequestText } from "./lib/suite-request.mjs";

const loop = join(dirname(fileURLToPath(import.meta.url)), "director-loop.mjs");
const scratch = mkdtempSync(join(tmpdir(), "nbs-loop-"));
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }));

const event = (status = "allowed", utilization = 0.1) =>
  JSON.stringify({
    type: "rate_limit_event",
    rate_limit_info: {
      status,
      unifiedWindows: {
        five_hour: { utilization, resetsAt: Math.floor(Date.now() / 1000) + 3600, status },
        seven_day: { utilization: 0.01, resetsAt: Math.floor(Date.now() / 1000) + 6 * 86400, status: "allowed" },
      },
    },
    written_at: new Date().toISOString(),
  });

// The stub: a probe prints the event; a task session acts as $HOME/stub.mode says (one mode per line, one line per
// session in order; the last one repeats). It finds its task through DIRECTOR_TASK, DIRECTOR_BRANCH and
// DIRECTOR_OUTCOME, as the contract says.
const STUB = `#!/bin/sh
{ printf '%s\n' "$@"; echo "--- end of call ---"; } >> "$HOME/claude.calls"
# ROL-S7: with probe.pauses there, the user's pause arrives while the gate's probe runs.
case "$*" in *"Reply with: ok"*) [ ! -e "$HOME/probe.pauses" ] || touch "$HOME/director/shop/.nbs-pause-requested"; cat "$HOME/event.json"; exit 0;; esac
# FLW-S6: an impact session (in the corrector's worktree, at the branch's tip), its own modes in impact.mode, one per session, the
# last repeating; none: it answers that nothing needs changing.
if [ -n "$DIRECTOR_IMPACT" ]; then
  i=$(cat "$HOME/impact.count" 2>/dev/null || echo 0); i=$((i + 1)); echo $i > "$HOME/impact.count"
  im=$(sed -n "\${i}p" "$HOME/impact.mode" 2>/dev/null); [ -n "$im" ] || im=$(tail -n 1 "$HOME/impact.mode" 2>/dev/null)
  echo "impact $DIRECTOR_IMPACT $DIRECTOR_BRANCH $(git rev-parse HEAD) $PWD" >> "$HOME/impacts.seen"
  cat "$HOME/event.json"
  case "$im" in
    change) echo "same change" > "impact-$DIRECTOR_IMPACT.txt"; git add -A; git commit -qm "fix: $DIRECTOR_IMPACT as the correction below"
            printf '{"outcome":"done","summary":"renamed here too"}' > "$DIRECTOR_OUTCOME";;
    litter) echo scratch > scratch.txt; printf '{"outcome":"done","summary":"nothing here needs it"}' > "$DIRECTOR_OUTCOME";;
    change-merges) git merge -q --no-edit origin/feat/other; printf '{"outcome":"done","summary":"merged it here"}' > "$DIRECTOR_OUTCOME";;
    moves-sleep) git branch -f side HEAD; trap 'exit 130' INT; echo moved >> "$HOME/moved"; while :; do sleep 1; done;;
    change-moves) echo "same change" > "impact-$DIRECTOR_IMPACT.txt"; git add -A; git commit -qm "fix: $DIRECTOR_IMPACT as the correction below"; git branch -f side HEAD
                  printf '{"outcome":"done","summary":"renamed here too"}' > "$DIRECTOR_OUTCOME";;
    blocked) printf '{"outcome":"blocked","summary":"two ways","question":"Rename it here too?"}' > "$DIRECTOR_OUTCOME";;
    sleep) trap 'echo impact-interrupted >> "$HOME/interrupted"; exit 130' INT; while :; do sleep 1; done;;
    *) printf '{"outcome":"done","summary":"nothing here needs it"}' > "$DIRECTOR_OUTCOME";;
  esac
  exit 0
fi
# FLW-S3: an upkeep session (in the corrector's worktree, at a refresh's merge), its own modes in upkeep.mode, one per session, the
# last repeating; none: it ends without an answer.
if [ -n "$DIRECTOR_UPKEEP" ]; then
  u=$(cat "$HOME/upkeep.count" 2>/dev/null || echo 0); u=$((u + 1)); echo $u > "$HOME/upkeep.count"
  up=$(sed -n "\${u}p" "$HOME/upkeep.mode" 2>/dev/null); [ -n "$up" ] || up=$(tail -n 1 "$HOME/upkeep.mode" 2>/dev/null)
  echo "upkeep $DIRECTOR_UPKEEP $DIRECTOR_BRANCH $(git rev-parse HEAD) $(git rev-parse -q --verify MERGE_HEAD >/dev/null && echo merging || echo merged) $PWD" >> "$HOME/upkeeps.seen"
  [ ! -f work-a.txt ] || cp work-a.txt "$HOME/conflict.seen"
  cat "$HOME/event.json"
  case "$up" in
    resolve) printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit
             printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    markers) git add -A; git commit -q --no-edit; printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    litter) git merge --abort; git switch -q --detach origin/main~1; echo scratch > scratch.txt; echo mine > work-a.txt;;
    nested) git init -q nested; echo x > nested/x; echo scratch > scratch.txt;;
    submodule) git init -q sub; git -C sub -c user.name=t -c user.email=t@t.invalid commit -q --allow-empty -m sub;;
    ours) git checkout -q --ours .; git add -A; git commit -q --no-edit; printf '{"outcome":"done","summary":"kept ours"}' > "$DIRECTOR_OUTCOME";;
    bad) echo bad > work-a.txt; git add -A; git commit -q --no-edit; printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    third) printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit; git merge -q --no-edit origin/feat/other
           printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    swapped) printf 'a\\nmain own\\n' > work-a.txt; git add -A
             git reset -q --hard "$(git commit-tree "$(git write-tree)" -p MERGE_HEAD -p HEAD -m "Merge the other way")"
             printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    moves) printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit
           git branch -f side HEAD; git branch -q -D gone; git branch extra HEAD
           printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    on-branch) git merge --abort; git switch -q "$DIRECTOR_BRANCH"; git merge -q origin/main >/dev/null 2>&1
               printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit
               printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    deletes) printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit; git branch -q -D "$DIRECTOR_BRANCH"
             printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    orphan) git merge --abort; git switch -q --orphan lost
            printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
    moves-sleep) git branch -f side origin/main; trap 'exit 130' INT; echo moved >> "$HOME/moved"; while :; do sleep 1; done;;
    fix-check) git rm -q news.txt; git commit -qm "fix: the check passes again"
               printf '{"outcome":"done","summary":"fixed"}' > "$DIRECTOR_OUTCOME";;
    open) printf 'a\\nmain own\\n' > work-a.txt; git add -A
          printf '{"outcome":"done","summary":"said done"}' > "$DIRECTOR_OUTCOME";;
    blocked) printf '{"outcome":"blocked","summary":"two designs","question":"Whose version of work-a.txt?"}' > "$DIRECTOR_OUTCOME";;
    sleep) trap 'echo upkeep-interrupted >> "$HOME/interrupted"; exit 130' INT; while :; do sleep 1; done;;
    badjson) printf 'all done, I think' > "$DIRECTOR_OUTCOME";;
    wait-resolve) while [ ! -f "$HOME/go" ]; do sleep 0.2; done; printf 'a\\nmain own\\n' > work-a.txt; git add -A; git commit -q --no-edit
                  printf '{"outcome":"done","summary":"kept both"}' > "$DIRECTOR_OUTCOME";;
  esac
  exit 0
fi
# DIR-S4: a fill session (on copies, outside the director's folder), its own modes in fill.mode, one per fill, the last repeating.
if [ -n "$DIRECTOR_FILL" ]; then
  f=$(cat "$HOME/fill.count" 2>/dev/null || echo 0); f=$((f + 1)); echo $f > "$HOME/fill.count"
  fill=$(sed -n "\${f}p" "$HOME/fill.mode" 2>/dev/null); [ -n "$fill" ] || fill=$(tail -n 1 "$HOME/fill.mode" 2>/dev/null)
  echo "fill $PWD" >> "$HOME/sessions.seen"
  cat "$HOME/event.json"
  case "$fill" in
    fill) printf -- '- b%s: Next\\n  - goal: Ship the shop\\n' "$f" >> roadmap.md; echo "- an idea outside the goals" >> suggestions.md
          printf '{"outcome":"filled","summary":"one item"}' > "$DIRECTOR_OUTCOME";;
    fill-nogoal) printf -- '- b%s: Next\\n' "$f" >> roadmap.md; printf '{"outcome":"filled","summary":"x"}' > "$DIRECTOR_OUTCOME";;
    fill-sleep) trap 'echo fill-interrupted >> "$HOME/interrupted"; exit 130' INT; printf -- '- b%s: Half\\n  - goal: G\\n' "$f" >> roadmap.md; while :; do sleep 1; done;;
    fill-sleep-empty) trap 'echo fill-interrupted >> "$HOME/interrupted"; exit 130' INT; while :; do sleep 1; done;;
    fill-newfile) printf -- '- b%s: Next\\n  - goal: G\\n' "$f" >> roadmap.md; echo notes > notes.md
                  printf '{"outcome":"filled","summary":"x"}' > "$DIRECTOR_OUTCOME";;
    fill-goals) printf -- '- b%s: Next\\n  - goal: G\\n' "$f" >> roadmap.md; echo "tampered" >> goals.md
                printf '{"outcome":"filled","summary":"x"}' > "$DIRECTOR_OUTCOME";;
    *) printf '{"outcome":"nothing","summary":"nothing serves the goals"}' > "$DIRECTOR_OUTCOME";;
  esac
  exit 0
fi
# ROL-R16: its session id: the one --resume gives, else a new one. With $HOME/transcript.gone, a resumed session ends as
# the CLI (2.1.358) does for an id it doesn't know: no turn, no mode used up.
sid=""; before=""
for arg in "$@"; do [ "$before" != --resume ] || sid="$arg"; before="$arg"; done
if [ -n "$sid" ] && [ -f "$HOME/transcript.gone" ]; then
  echo "No conversation found with session ID: $sid"
  printf '{"type":"result","subtype":"error_during_execution","num_turns":0,"errors":["No conversation found with session ID: %s"]}\\n' "$sid"
  exit 1
fi
[ -n "$sid" ] || sid=$(cat /proc/sys/kernel/random/uuid)
printf '{"type":"system","subtype":"init","session_id":"%s"}\\n' "$sid"
n=$(cat "$HOME/sessions.count" 2>/dev/null || echo 0); n=$((n + 1)); echo $n > "$HOME/sessions.count"
mode=$(sed -n "\${n}p" "$HOME/stub.mode"); [ -n "$mode" ] || mode=$(tail -n 1 "$HOME/stub.mode")
echo "$DIRECTOR_TASK $DIRECTOR_BRANCH $(git branch --show-current) $PWD" >> "$HOME/sessions.seen"
# FLW-S4: a correction's attempt gets its file's path.
[ -z "$DIRECTOR_CORRECTION" ] || echo "$DIRECTOR_TASK $DIRECTOR_CORRECTION" >> "$HOME/corrections.seen"
cat "$HOME/event.json"
# CHK-R9: the session's log shows the reviewers, then the arbiter, launched (and answered), unless the mode is
# done-noagents (none launched), done-somemissing (the arbiter only), done-norisk, correct-norisk,
# again-norisk or again-code-norisk (no risk reviewer, CUT-R4) or done-arbiterfirst (the arbiter before them only).
case "$mode" in
  done-noagents) agents="";;
  done-somemissing) agents="arbiter";;
  done-arbiterfirst) agents="arbiter reviewer-correctness reviewer-design reviewer-risk";;
  done-norisk|correct-norisk|again-norisk|again-code-norisk) agents="reviewer-correctness reviewer-design arbiter";;
  *) agents="reviewer-correctness reviewer-design reviewer-risk arbiter";;
esac
for agent in $agents; do
  printf '{"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"tool_use","id":"t-%s","name":"Agent","input":{"subagent_type":"%s"}}]}}\\n{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t-%s","content":[{"type":"text","text":"Async agent launched successfully."}]}]},"tool_use_result":{"isAsync":true,"status":"async_launched"}}\\n{"type":"system","subtype":"task_notification","tool_use_id":"t-%s","status":"completed","summary":"report"}\\n' "$agent" "$agent" "$agent" "$agent"
done
# REV-R6: a slice that also updates its spec's Status header, as a feature's first slice does.
[ "$mode" != done-slice ] || { sed -i 's/^Status: .*/Status: slices in progress/' docs/specs/PAY-payments.md; mode=done; }
# CHK-D13: code moved among the documents.
[ "$mode" != done-moves ] || { mkdir -p docs; git mv cart.js docs/cart.js; mode=done; }
# CUT-R6: <mode>-general also calls the general review's command, answered with an error; done-notrun's review document
# says that it was not run.
case "$mode" in *-general) mode=\${mode%-general}
  printf '%s\\n' '{"type":"assistant","parent_tool_use_id":null,"message":{"content":[{"type":"tool_use","id":"t-general","name":"Bash","input":{"command":"bash ~/other-review.sh origin/main"}}]}}' '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"t-general","is_error":true,"content":"Exit code 127"}]}}';;
esac
notrun=""; [ "$mode" != done-notrun ] || { notrun=yes; mode=done; }
case "$mode" in
  done|done-noagents|done-somemissing|done-norisk|done-arbiterfirst|done-noreview|done-badreview|done-readonly) echo "$DIRECTOR_TASK" > "work-$DIRECTOR_TASK.txt"
        # CHK-R4: a file the session leaves, ignored by git: only its own copy has it.
        echo left > leftover.txt; echo leftover.txt >> "$(git rev-parse --git-path info/exclude)"
        # ROL-R2: the work first, its report as the last commit.
        git add . && git commit -qm "feat: $DIRECTOR_TASK"
        # DIR-R8, DIR-D23: the review document a done task's branch carries, the kit's report (none, or one lacking a
        # section, for the two others).
        if [ "$mode" != done-noreview ]; then mkdir -p docs/reports; { printf '# feat: %s\n\n- **Task ID:** 2026-12-07-2300Z_none_%s\n- **Spec / slice:** none\n- **Ticket:** none\n- **PR:** base: main\n- **Feature flag:** none\n\n## Context\nwork\n\n## Decisions made during the work\nnone\n\n## How to check\ncat\n\n' "$DIRECTOR_TASK" "$DIRECTOR_TASK"; [ "$mode" = done-badreview ] || printf '## Verification\nfine\n'; [ -z "$notrun" ] || printf 'General review: not run (not signed in)\n'; } > "docs/reports/2026-12-07-2300Z_none_$DIRECTOR_TASK.md"; fi
        git add . && git commit -qm "docs: report of $DIRECTOR_TASK"
        # CHK-D6: what the session runs on its final commit, when the test gives it.
        [ ! -f "$HOME/final.sh" ] || sh "$HOME/final.sh"
        printf '{"outcome":"done","summary":"built %s","reviewTime":"1 min"}' "$DIRECTOR_TASK" > "$DIRECTOR_OUTCOME"
        # DSK-Q7: the tasks folder can't be written any more (a full disk, as far as the loop can tell).
        [ "$mode" != done-readonly ] || chmod 555 "$(dirname "$DIRECTOR_OUTCOME")";;
  done-spec) mkdir -p docs/specs docs/reports; printf '# PAY: Payments\n\nStatus: draft\n' > docs/specs/PAY-payments.md
        { printf '# docs: %s\n\n- **Task ID:** 2026-12-07-2300Z_none_%s\n- **Spec / slice:** docs/specs/PAY-payments.md\n- **Ticket:** none\n- **PR:** base: main\n- **Feature flag:** none\n\n## Context\nspec\n\n## Decisions made during the work\nnone\n\n## How to check\nread\n\n## Verification\nnone\n' "$DIRECTOR_TASK" "$DIRECTOR_TASK"; } > "docs/reports/2026-12-07-2300Z_none_$DIRECTOR_TASK.md"
        git add . && git commit -qm "docs: $DIRECTOR_TASK"
        printf '{"outcome":"done","summary":"spec %s","reviewTime":"5 min"}' "$DIRECTOR_TASK" > "$DIRECTOR_OUTCOME";;
  done-oldform) mkdir -p docs/reports
        printf '# %s\n\n## What and why\nx\n\n## Decisions to confirm\nnone\n\n## How to check\nx\n\n## Test results\nx\n\n## Review time\n1 min\n' "$DIRECTOR_TASK" > "docs/reports/2026-12-07-2300Z_$DIRECTOR_TASK.md"
        git add . && git commit -qm "feat: $DIRECTOR_TASK"
        printf '{"outcome":"done","summary":"built %s"}' "$DIRECTOR_TASK" > "$DIRECTOR_OUTCOME";;
  # ROL-R2: on the branch an earlier attempt left: nothing more; the report again, committed or not; code, alone or with
  # the report; merges after the report: main's with something of its own, and the session's own branch.
  again|again-*) report="docs/reports/2026-12-07-2300Z_none_$DIRECTOR_TASK.md"
        case "$mode" in
          again-report) echo "run again" >> "$report"; git add . && git commit -qm "docs: report of $DIRECTOR_TASK";;
          again-uncommitted) echo "run again" >> "$report";;
          again-code|again-code-norisk) echo more >> "work-$DIRECTOR_TASK.txt"; git add . && git commit -qm "feat: more";;
          again-together) echo more >> "work-$DIRECTOR_TASK.txt"; echo "run again" >> "$report"; git add . && git commit -qm "feat: more";;
          again-merge-changed) sh "$HOME/move-main.sh"; git fetch -q; git merge -q --no-commit --no-ff origin/main
                echo more >> "work-$DIRECTOR_TASK.txt"; git add . && git commit -qm "Merge branch 'main' into $DIRECTOR_BRANCH";;
          again-merge-own) git switch -q -c side HEAD~1; echo side > side.txt; git add . && git commit -qm "feat: side"; git switch -q "$DIRECTOR_BRANCH"
                git merge -q --no-ff -m "Merge branch 'main' into $DIRECTOR_BRANCH" side;;
        esac
        printf '{"outcome":"done","summary":"again"}' > "$DIRECTOR_OUTCOME";;
  blocked) printf '{"outcome":"blocked","summary":"needs a choice","question":"Which API?"}' > "$DIRECTOR_OUTCOME";;
  correct|correct-norisk) { echo "corrected:"; cat "$DIRECTOR_CORRECTION"; } >> "work-$DIRECTOR_TASK.txt"; git add . && git commit -qm "fix: $DIRECTOR_TASK as remarked"
           printf '{"outcome":"done","summary":"corrected"}' > "$DIRECTOR_OUTCOME";;
  silent) ;;
  sleep-on-a) git switch -q feat/a; trap 'exit 130' INT; while :; do sleep 1; done;;
  quota) printf '%s\\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","unifiedWindows":{"five_hour":{"utilization":1,"resetsAt":'$(($(date +%s) + 3600))',"status":"rejected"}}}}'; exit 1;;
  sleep) trap 'echo interrupted >> "$HOME/interrupted"; exit 130' INT; echo half > "half-$DIRECTOR_TASK.txt"; while :; do sleep 1; done;;
  merge-half) git merge -q origin/main >/dev/null 2>&1; echo half-merged >> "$HOME/interrupted";;
  dirty) echo left > "left-$DIRECTOR_TASK.txt";;
  leaves) git switch -q --detach; echo stray > "stray-$n.txt"; git add -A; git commit -qm "feat: stray $n";;
  unreadable) echo left > "left-$DIRECTOR_TASK.txt"; echo secret > "unreadable-$DIRECTOR_TASK.txt"; chmod 000 "unreadable-$DIRECTOR_TASK.txt";;
  orphan) node -e 'process.on("SIGINT", () => { require("fs").appendFileSync(process.env.HOME + "/interrupted", "child\\n"); process.exit(130); }); setInterval(() => {}, 1000);' &
          echo $! > "$HOME/child.pid";;
  warned) printf '%s\n' '{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning"}}';;
esac
`;

// DSK-R1: a stub `docker` on the PATH of every home, so no test touches a real Docker: it logs its calls to
// $HOME/docker.calls and fails when $HOME/docker.mode says "fail". Its builder help names the newer flag.
const DOCKER_STUB = `#!/bin/sh
echo "$*" >> "$HOME/docker.calls"
case "$*" in "builder prune --help") echo "      --max-used-space bytes"; exit 0;; esac
[ "$(cat "$HOME/docker.mode" 2>/dev/null)" = fail ] && { echo "Cannot connect to the Docker daemon" >&2; exit 1; }
# A wedged Docker: ignores SIGTERM, and ends by itself after 40 s whatever happens.
[ "$(cat "$HOME/docker.mode" 2>/dev/null)" = hang ] && { trap '' TERM; i=0; while [ $i -lt 40 ]; do sleep 1; i=$((i+1)); done; exit 0; }
echo "Total reclaimed space: 1.5GB"
`;

const git = (cwd, ...args) => {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", env: gitEnv });
  assert.equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};
// The director's own variables (DIRECTOR_TASK, DIRECTOR_CORRECTION, ...) are never passed on: a test gives the same result inside a director session.
// Nor the Compose project this file's own full check may run in (DIR-R16).
const cleanEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("DIRECTOR_") && key !== "COMPOSE_PROJECT_NAME"));
const gitEnv = { ...cleanEnv, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t.invalid" };

/** The whole message of the commit that keeps what an attempt left, written out: a project's hooks and history see it. */
const keptWork = (id, result) => `chore: keep the unfinished work of ${id}\n\nThe work as it stood when the session ended; the next attempt goes on from here.\nResult: ${result}`;

/** DIR-R16: a proof, a minute old, that `builders` full checks of this command passed at once, in the director's folder. */
const writeProof = (home, builders, command = "true") => {
  const run = { result: "pass", exit: 0, seconds: 1, log: "x.log" };
  const proof = proofRecord({ at: new Date(Date.now() - 60_000), commit: "a".repeat(40), builders, command, suiteCommand: null, single: run, runs: Array(builders).fill(run), suite: null, lowestFreeMemoryBytes: 1, highestLoad: 1 });
  writeFileSync(join(home, "director", "shop", "builders-proof.json"), JSON.stringify({ proofs: [proof] }));
};

/**
 * A home: ~/mailbox.git (main), ~/shop cloned from it, ~/director/shop under git with the roadmap and settings, and the
 * proof of as many builders as the settings ask (DIR-R16), or of `proven`.
 */
const makeHome = (name, { roadmap, modes = ["done"], settings = {}, quota = event(), fills = ["fill-nothing"], proven = settings.maxConcurrentTasks ?? 1 } = {}) => {
  const home = join(scratch, name);
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  writeFileSync(join(bin, "claude"), STUB, { mode: 0o755 });
  writeFileSync(join(bin, "docker"), DOCKER_STUB, { mode: 0o755 });
  writeFileSync(join(home, "stub.mode"), `${modes.join("\n")}\n`);
  writeFileSync(join(home, "fill.mode"), `${fills.join("\n")}\n`);
  writeFileSync(join(home, "event.json"), `${quota}\n`);
  const seed = join(home, "seed");
  mkdirSync(seed);
  git(seed, "init", "-q", "-b", "main");
  writeFileSync(join(seed, "README.md"), "shop\n");
  git(seed, "add", ".");
  git(seed, "commit", "-qm", "init");
  git(home, "clone", "-q", "--bare", seed, "mailbox.git");
  git(home, "clone", "-q", join(home, "mailbox.git"), "shop");
  for (const [key, value] of Object.entries(gitEnv).filter(([key]) => key.startsWith("GIT_"))) git(join(home, "shop"), "config", key.includes("NAME") ? "user.name" : "user.email", value);
  const folder = join(home, "director", "shop");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "goals.md"), "# Goals\n");
  writeFileSync(join(folder, "roadmap.md"), roadmap);
  // FLW-D25: no short upkeep session unless a test asks for it: the other tests are about the long one.
  // CHK-D13: no documents-only branch either: the stub's work is a .txt file, which the default list takes for a document.
  writeFileSync(join(folder, "settings.json"), JSON.stringify({ fullCheckCommand: "true", upkeepSmallFiles: 0, documentPaths: [], ...settings }));
  if (proven > 1) writeProof(home, proven, settings.fullCheckCommand);
  git(folder, "init", "-q", "-b", "main");
  git(folder, "config", "user.name", "director");
  git(folder, "config", "user.email", "director@nbs.invalid");
  git(folder, "add", ".");
  git(folder, "commit", "-qm", "init");
  return home;
};

const run = (home, ...args) =>
  spawnSync(process.execPath, [loop, ...args], {
    encoding: "utf8",
    // DIRECTOR_TEST_FREE_BYTES stands in for the disk (DSK-R2): plenty, unless the home has a free.bytes file.
    // DIRECTOR_TEST_MERGED_POLL_MS: how often a running full check looks for its branch's merge (CHK-D8).
    env: { ...gitEnv, HOME: home, DIRECTOR_TEST_MERGED_POLL_MS: "300", DIRECTOR_TEST_FREE_BYTES: existsSync(join(home, "free.bytes")) ? readFileSync(join(home, "free.bytes"), "utf8").trim() : String(100 * 2 ** 30), PATH: `${join(home, "bin")}:${process.env.PATH}`, ...(existsSync(join(home, "tmpdir")) ? { TMPDIR: join(home, "tmpdir") } : {}) },
    timeout: 60_000,
  });
const step = (home) => {
  const result = run(home, "--once", "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return result;
};
/** Steps until the task is no longer running (the stub sessions end at once), at most 20. */
const settle = (home, id) => {
  for (let index = 0; index < 20; index += 1) {
    step(home);
    if (taskState(home, id)?.state !== "running") return taskState(home, id);
    spawnSync("sleep", ["0.2"]);
  }
  assert.fail(`${id} still running`);
};
const folder = (home) => join(home, "director", "shop");
/** Each task session's call (its arguments, one per line), in order; the probes left out. */
const taskCalls = (home) => readFileSync(join(home, "claude.calls"), "utf8").split("--- end of call ---\n").filter((call) => call && !call.includes("Reply with: ok"));
const waitFor = (condition, what = "condition") => {
  for (let index = 0; index < 100; index += 1) {
    if (condition()) return;
    spawnSync("sleep", ["0.1"]);
  }
  assert.fail(`timed out waiting for ${what}`);
};
const taskState = (home, id) => {
  const path = join(folder(home), "tasks", `${id}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
};
const mailboxBranches = (home) => git(join(home, "mailbox.git"), "branch", "--format=%(refname:short)").split("\n").filter(Boolean);
const sessionCount = (home) => (existsSync(join(home, "sessions.count")) ? Number(readFileSync(join(home, "sessions.count"), "utf8")) : 0);
const folderLog = (home) => git(folder(home), "log", "--format=%s");

test("DIR-R3, DIR-Q6: one item: its session runs on its branch with its task; done, the branch is pushed to the mailbox", () => {
  const home = makeHome("one", { roadmap: "# Roadmap\n- login: Log in\n" });
  step(home);
  const started = taskState(home, "login");
  assert.equal(started.state, "running");
  assert.equal(started.branch, "feat/login");
  const done = settle(home, "login");
  assert.equal(done.state, "done", JSON.stringify(done));
  assert.deepEqual(mailboxBranches(home).sort(), ["feat/login", "main"]);
  assert.match(readFileSync(join(home, "sessions.seen"), "utf8"), /^login feat\/login feat\/login .*\/shop$/m);
  const [call] = taskCalls(home);
  for (const part of ["-p\n", "\n--output-format\nstream-json\n", "\n--verbose\n", ".claude/skills/director/SKILL.md", join(folder(home), "tasks", "login.outcome.json"), "Log in"]) assert.ok(call.includes(part), part);
  // AGC-R9: a task session runs on the task role's model and effort (the defaults here).
  assert.ok(call.includes("\n--model\nsonnet\n--effort\nmedium\n"), call);
  const sessions = readdirSync(join(home, ".agent-workflow", "logs", "shop", "director", "sessions"));
  assert.ok(sessions.some((name) => name === done.attempts[0].session), sessions.join(", "));
  assert.match(folderLog(home), /login/, "the director's folder is committed");
  assert.equal(git(folder(home), "status", "--porcelain"), "");
  step(home);
  assert.equal(sessionCount(home), 1, "nothing left: no new session");
});

test("DIR-R11, DIR-R14: an attempt without an answer is retried; after two it is blocked with a question, and the next item goes on", () => {
  const home = makeHome("retry", { roadmap: "- a: First\n- b: Second\n", modes: ["silent", "silent", "done"] });
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  step(home);
  const blocked = settle(home, "a");
  assert.equal(blocked.state, "blocked");
  assert.match(blocked.question, /without its answer/);
  assert.match(taskCalls(home)[1], /without its answer/, "the retry is told what failed");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  assert.deepEqual(mailboxBranches(home).sort(), ["feat/b", "main"]);
});

test("DIR-R11: a session that says it is blocked: the task is blocked with its question, nothing is pushed", () => {
  const home = makeHome("blocked", { roadmap: "- a: First\n", modes: ["blocked"] });
  step(home);
  const blocked = settle(home, "a");
  assert.deepEqual([blocked.state, blocked.question], ["blocked", "Which API?"]);
  assert.deepEqual(mailboxBranches(home), ["main"]);
});

test("DIR-R15: a stop item as next item starts nothing; removed, the work resumes", () => {
  const home = makeHome("stop-item", { roadmap: "- stop: meeting\n- a: First\n" });
  const result = step(home);
  assert.match(result.stdout, /stop.*meeting/);
  assert.equal(taskState(home, "a"), undefined);
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n");
  step(home);
  assert.equal(taskState(home, "a").state, "running");
});

test("DIR-R12: a change written from outside is committed in the director's folder, saying so; .nbs-* files never are", () => {
  const home = makeHome("outside", { roadmap: "- stop\n" });
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", maxAttempts: 3 }));
  writeFileSync(join(folder(home), ".nbs-other"), "x");
  step(home);
  const outside = git(folder(home), "log", "--format=%H %s").split("\n").find((line) => / outside: /.test(line));
  assert.ok(outside, folderLog(home));
  assert.match(git(folder(home), "show", "--stat", "--format=", outside.split(" ")[0]), /settings\.json/);
  assert.doesNotMatch(git(folder(home), "log", "--stat", "--format="), /\.nbs-/);
});

test("DIR-R12, CUT-R11: changes from outside that are all in one subfolder are committed", () => {
  const home = makeHome("outside-subfolder", { roadmap: "- stop\n" });
  mkdirSync(join(folder(home), "briefs"));
  writeFileSync(join(folder(home), "briefs", "one.md"), "x\n");
  step(home);
  assert.equal(folderLog(home).split("\n")[0], "outside: briefs/one.md changed");
  assert.equal(git(folder(home), "ls-files", "briefs"), "briefs/one.md");
  // A name is never read as a pattern.
  writeFileSync(join(folder(home), "*"), "x\n");
  writeFileSync(join(folder(home), ".nbs-other"), "x\n");
  step(home);
  assert.equal(folderLog(home).split("\n")[0], "outside: * changed");
  assert.equal(git(folder(home), "ls-files", ".nbs-other"), "");
});

test("DIR-R12, CUT-R11: more changed files than a command-line argument can name are still committed, the message cut", () => {
  const home = makeHome("outside-many", { roadmap: "- stop\n" });
  const briefs = join(folder(home), "briefs");
  mkdirSync(briefs, { recursive: true });
  // Over 128 KiB of names in all.
  for (let index = 0; index < 700; index++) writeFileSync(join(briefs, `${index}-${"x".repeat(200)}.md`), "x\n");
  const result = step(home);
  assert.equal(result.status, 0, result.stderr);
  const message = folderLog(home).split("\n").find((line) => line.startsWith("outside: "));
  assert.ok(message && message.length <= 200, `${message ?? "no commit"}\n${result.stderr}`);
  assert.equal(git(folder(home), "ls-files", "briefs").split("\n").filter(Boolean).length, 700);
});

test("DIR-R12, CMD-R12: a stop request: the running session is interrupted, its work committed, the loop answers wrapped-up and exits", () => {
  const home = makeHome("stop-request", { roadmap: "- a: First\n", modes: ["sleep"] });
  step(home);
  waitFor(() => existsSync(join(home, "shop", "half-a.txt")));
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
  assert.ok(existsSync(join(home, "interrupted")), "the session got SIGINT");
  const task = taskState(home, "a");
  assert.equal(task.state, "waiting");
  assert.equal(task.attempts.at(-1).result, "stopped");
  assert.equal(git(join(home, "shop"), "log", "-1", "--format=%B", "feat/a"), keptWork("a", "stopped"));
  assert.equal(git(join(home, "shop"), "status", "--porcelain"), "");
  assert.equal(git(folder(home), "status", "--porcelain", "--", ".", ":(exclude).nbs-*"), "", "the folder committed before the answer");
});

test("CMD-R12: a stop request with nothing running is answered at once", () => {
  const home = makeHome("stop-idle", { roadmap: "- a: First\n" });
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
  assert.equal(taskState(home, "a"), undefined);
});

test("DIR-R11: past taskHours, the session is interrupted, its work committed, the attempt failed and retried", () => {
  const home = makeHome("timeout", { roadmap: "- a: First\n", modes: ["sleep", "done"], settings: { taskHours: 0.0005 } });
  step(home);
  waitFor(() => existsSync(join(home, "shop", "half-a.txt")));
  spawnSync("sleep", ["2"]);
  const task = settle(home, "a");
  assert.equal(task.state, "waiting");
  assert.equal(task.attempts[0].result, "failed");
  assert.match(task.attempts[0].reason, /hours/);
  assert.ok(existsSync(join(home, "interrupted")), "the session got SIGINT");
  assert.equal(git(join(home, "shop"), "log", "-1", "--format=%B", "feat/a"), keptWork("a", "failed"));
  step(home);
  assert.equal(settle(home, "a").state, "done");
});

test("DIR-R11: what a failed session left uncommitted is committed on its branch: the next item still starts", () => {
  const home = makeHome("dirty", { roadmap: "- a: First\n- b: Second\n", modes: ["dirty", "done"], settings: { maxAttempts: 1 } });
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  assert.equal(git(join(home, "shop"), "log", "-1", "--format=%B", "feat/a"), keptWork("a", "failed"));
  step(home);
  assert.equal(settle(home, "b").state, "done");
});

// chmod 000 stops `git add` only for a non-root user: as root (a VM through Docker) the test can't make it fail.
test("DSK-R3, DSK-Q3: a failing end-of-attempt commit blocks the task, the loop keeps running, the work stays in place", { skip: process.getuid?.() === 0 && "root reads an unreadable file" }, () => {
  const home = makeHome("commit-fails", { roadmap: "- a: First\n- b: Second\n", modes: ["unreadable", "done"] });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.match(task.question, /could not commit.*git add/s);
  assert.ok(existsSync(join(home, "shop", "left-a.txt")), "the work is left in place");
  assert.doesNotMatch(git(join(home, "shop"), "log", "--format=%s", "feat/a"), /unfinished work/, "nothing committed");
  // The loop didn't crash: the next step runs, and holds the next start while the checkout is dirty.
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const next = run(home, "shop");
  assert.equal(next.status, 0, `${next.stdout}\n${next.stderr}`);
  assert.equal(taskState(home, "b"), undefined, "nothing starts on top of uncommitted work");
});

// chmod 555 is no obstacle to root.
test("DSK-Q7: a task file that can't be written at an attempt's end is said, not thrown: the loop keeps running", { skip: process.getuid?.() === 0 && "root writes anywhere" }, () => {
  const home = makeHome("tasks-readonly", { roadmap: "- a: First\n", modes: ["done-readonly"] });
  const tasks = join(folder(home), "tasks");
  try {
    step(home);
    waitFor(() => (statSync(tasks).mode & 0o200) === 0, "the session's answer and its chmod");
    const second = run(home, "--once", "shop");
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    assert.match(`${second.stdout}${second.stderr}`, /its task file could not be written/);
  } finally {
    chmodSync(tasks, 0o755);
  }
});

test("DSK-Q4: the work-in-progress commit skips a project's commit hooks", () => {
  const home = makeHome("hook-refuses", { roadmap: "- a: First\n", modes: ["dirty", "done"], settings: { maxAttempts: 1 } });
  writeFileSync(join(home, "shop", ".git", "hooks", "commit-msg"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  assert.equal(git(join(home, "shop"), "log", "-1", "--format=%B", "feat/a"), keptWork("a", "failed"));
});

// --no-verify skips commit-msg and pre-commit, not prepare-commit-msg: that is the hook that still sees this commit's message.
const requireBody = (home) =>
  writeFileSync(join(home, "shop", ".git", "hooks", "prepare-commit-msg"), "#!/bin/sh\nif ! sed 1,2d \"$1\" | grep -q '[^[:space:]]'; then echo 'the commit needs a body' >&2; exit 1; fi\n", { mode: 0o755 });

test("DSK-R3: the work-in-progress commit passes a hook that requires a body", () => {
  const home = makeHome("hook-body", { roadmap: "- a: First\n", modes: ["dirty", "done"], settings: { maxAttempts: 2 } });
  requireBody(home);
  const titleOnly = spawnSync("git", ["commit", "-q", "--no-verify", "--allow-empty", "-m", "chore: a title alone"], { cwd: shop(home), encoding: "utf8", env: gitEnv });
  assert.notEqual(titleOnly.status, 0, "the hook does run, and refuses a title alone");
  assert.match(titleOnly.stderr, /the commit needs a body/);
  step(home);
  assert.equal(settle(home, "a").state, "waiting", "the attempt failed, the commit didn't");
  assert.equal(git(shop(home), "log", "-1", "--format=%B", "feat/a"), keptWork("a", "failed"));
  assert.equal(git(shop(home), "status", "--porcelain"), "");
});

test("DSK-R3: a hook that still refuses the work-in-progress commit blocks the task with the hook's message", () => {
  const home = makeHome("hook-still-refuses", { roadmap: "- a: First\n", modes: ["dirty"], settings: { maxAttempts: 2 } });
  writeFileSync(join(home, "shop", ".git", "hooks", "prepare-commit-msg"), "#!/bin/sh\necho 'a ticket number is required' >&2\nexit 1\n", { mode: 0o755 });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.match(task.question, /could not commit.*git commit.*a ticket number is required/s);
  assert.notEqual(git(shop(home), "status", "--porcelain"), "", "the work stays in place");
});

test("DSK-Q4: the next attempt's prompt asks to fold the work-in-progress commit; the first attempt's says nothing of it", () => {
  const home = makeHome("fold-wip", { roadmap: "- a: First\n", modes: ["dirty", "done"], settings: { maxAttempts: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const [first, second] = taskCalls(home);
  assert.doesNotMatch(first, /work-in-progress/);
  assert.match(second, /a work-in-progress commit.*chore: keep the unfinished work of a.*fold it into proper commits/s);
});

test("DIR-Q6: a push the mailbox refuses blocks the task with the gate's answer; no new session for it", () => {
  const home = makeHome("refused", { roadmap: "- a: First\n- b: Second\n", modes: ["done"] });
  writeFileSync(join(home, "mailbox.git", "hooks", "pre-receive"), "#!/bin/sh\necho 'refused by the test gate' >&2\nexit 1\n", { mode: 0o755 });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.match(task.question, /refused by the test gate/);
  // REV-R2, R3: nothing pushed, so nothing for the host to read as pushed.
  assert.equal(existsSync(join(folder(home), "reviews")), false);
  assert.equal(existsSync(join(folder(home), "checks")), false);
  assert.equal(task.tip, undefined);
  step(home);
  assert.equal(taskState(home, "b").state, "running", "the next item goes on");
  assert.equal(taskState(home, "a").attempts.length, 1);
});

test("DIR-R3: a checkout with uncommitted changes starts nothing, and says so", () => {
  const home = makeHome("dirty-checkout", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "shop", "mine.txt"), "the user's");
  const result = step(home);
  assert.match(result.stdout, /uncommitted/);
  assert.equal(taskState(home, "a"), undefined);
  assert.equal(sessionCount(home), 0);
});

test("DIR-R2: the gate says wait: no session starts", () => {
  const home = makeHome("quota-wait", { roadmap: "- a: First\n", quota: event("allowed", 0.95) });
  const result = step(home);
  assert.match(result.stdout, /wait/);
  assert.equal(sessionCount(home), 0);
});

test("DIR-R11: a session ended by the subscription's limit waits without counting as a failure", () => {
  const home = makeHome("quota-refused", { roadmap: "- a: First\n", modes: ["quota"], settings: { maxAttempts: 1 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "waiting");
  assert.equal(task.attempts[0].result, "quota");
});

test("CHK-R1, R5: a done branch is pushed only when its full check passes; failing, the attempt fails and keeps the command, the log and the tail", () => {
  const failing = makeHome("check-fails", { roadmap: "- a: First\n", settings: { fullCheckCommand: "echo 'suite: 1 failing'; test -f never-there", maxAttempts: 2 } });
  step(failing);
  const first = settle(failing, "a");
  assert.equal(first.state, "waiting", JSON.stringify(first));
  assert.match(first.attempts[0].reason, /full check failed \(exit 1\)/);
  assert.equal(first.attempts[0].check.command, "echo 'suite: 1 failing'; test -f never-there");
  assert.match(first.attempts[0].check.tail, /suite: 1 failing/);
  assert.match(readFileSync(first.attempts[0].check.log, "utf8"), /suite: 1 failing/);
  assert.deepEqual(mailboxBranches(failing), ["main"]);
  // The retry's prompt carries the failure; the second failure blocks (maxAttempts 2).
  const second = settle(failing, "a");
  assert.equal(second.state, "blocked");
  assert.match(taskCalls(failing).at(-1), /The last full check failed: .*never-there/);
  assert.match(taskCalls(failing).at(-1), /suite: 1 failing/);
  assert.match(taskCalls(failing)[0], /run the project's full checks, the slow suites included: `echo 'suite: 1 failing'/, "the first prompt names the command too");
  assert.deepEqual(mailboxBranches(failing), ["main"]);
  const passing = makeHome("check-passes", { roadmap: "- a: First\n", settings: { fullCheckCommand: "test -f work-a.txt" } });
  step(passing);
  assert.equal(settle(passing, "a").state, "done");
  assert.deepEqual(mailboxBranches(passing).sort(), ["feat/a", "main"]);
  // The checks record names the full command as its kind.
  assert.equal(JSON.parse(readFileSync(join(folder(passing), "checks", "feat", "a.json"), "utf8")).kind, "test -f work-a.txt");
});

test("CHK-R1: checkCommand no longer gates a task's push: the light check isn't what decides", () => {
  const home = makeHome("light-only", { roadmap: "- a: First\n", settings: { checkCommand: "test -f never-there", fullCheckCommand: "true" } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
});

test("CHK-R5: a full check exiting with 75 blocks the task at once, the tail in its question", () => {
  const home = makeHome("check-env", { roadmap: "- a: First\n", settings: { fullCheckCommand: "echo 'docker unreachable'; exit 75", maxAttempts: 3 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked", JSON.stringify(task));
  assert.equal(task.attempts.length, 1);
  assert.match(task.question, /exited with 75/);
  assert.match(task.question, /docker unreachable/);
  assert.deepEqual(mailboxBranches(home), ["main"]);
});

test("CHK-R3: without fullCheckCommand nothing starts: a checks hold in the status file, said once; \"true\" starts it", () => {
  const home = makeHome("check-unset", { roadmap: "- a: First\n" });
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ maxAttempts: 1 }));
  const first = step(home);
  assert.match(first.stdout, /nothing starts: fullCheckCommand is not set/);
  assert.equal(taskState(home, "a"), undefined);
  assert.equal(sessionCount(home), 0);
  const status = JSON.parse(readFileSync(join(folder(home), "status.json"), "utf8"));
  assert.equal(status.gate.go, false);
  assert.equal(status.gate.holds[0].limit, "checks");
  assert.equal(status.state, "waiting-for-checks");
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true" }));
  step(home);
  assert.equal(taskState(home, "a").state, "running");
});

test("DIR-S2a: --dry-run says the step it would take and changes nothing", () => {
  const home = makeHome("dry", { roadmap: "- a: First\n" });
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", maxAttempts: 3 }));
  // Fresh quota data, so the gate's dry run says go without a probe.
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  mkdirSync(sessions, { recursive: true });
  writeFileSync(join(sessions, "20261207T000000.000Z-1-seed.jsonl"), `${event()}\n`);
  const before = folderLog(home);
  const refs = git(join(home, "shop"), "for-each-ref");
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^\(dry run\) would commit what changed from outside: settings\.json$/m);
  assert.match(result.stdout, /^\(dry run\) would run: docker image prune -f, docker builder prune -f -a <size flag> 2GB$/m);
  assert.match(result.stdout, /^\(dry run\) would start a on feat\/a$/m);
  assert.equal(git(join(home, "shop"), "for-each-ref"), refs, "no fetch, no ref changed");
  assert.equal(existsSync(join(home, "shop", ".git", "FETCH_HEAD")), false);
  assert.equal(sessionCount(home), 0);
  assert.equal(folderLog(home), before);
  assert.equal(existsSync(join(folder(home), "tasks")), false);
});

test("DIR-R4: a bad roadmap stops the loop (exit 2), naming the line", () => {
  const home = makeHome("bad", { roadmap: "- a: First\n  - colour: red\n" });
  const result = run(home, "--once", "shop");
  assert.equal(result.status, 2);
  assert.match(result.stderr, /line 2/);
  assert.equal(sessionCount(home), 0);
});

test("DIR-R11 (review): a session whose last event is only a warning and that gives no answer fails, and counts", () => {
  const home = makeHome("warned", { roadmap: "- a: First\n", modes: ["warned"], settings: { maxAttempts: 1 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.equal(task.attempts[0].result, "failed");
});

/** The user merges a branch into the mailbox's main (on GitHub, then into the mailbox): here, straight in the bare repo. */
const mergeInMailbox = (home, branch) => {
  const merger = join(home, `merger-${branch.replace("/", "-")}`);
  git(home, "clone", "-q", join(home, "mailbox.git"), merger);
  git(merger, "config", "user.name", "u");
  git(merger, "config", "user.email", "u@u.invalid");
  git(merger, "merge", "-q", "--no-ff", "-m", `Merge ${branch}`, `origin/${branch}`);
  git(merger, "push", "-q", "origin", "main");
};

test("REV-R5: an item chained after another stacks on its unmerged branch: it starts from its base's tip, its base and stack line recorded", () => {
  const home = makeHome("stacked", { roadmap: "- a: First\n- b: Second\n  - after: a\n- c: Third\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  const started = taskState(home, "b");
  assert.equal(started?.state, "running", "a is not merged: b stacks on it within a's turn");
  assert.equal(started.base, "feat/a");
  const b = settle(home, "b");
  assert.equal(b.state, "done");
  assert.equal(b.base, "feat/a");
  const mailbox = join(home, "mailbox.git");
  assert.equal(spawnSync("git", ["merge-base", "--is-ancestor", "feat/a", "feat/b"], { cwd: mailbox }).status, 0, "feat/b starts from feat/a's tip");
  assert.match(readFileSync(join(folder(home), "reviews", "b.md"), "utf8"), /^Stack: 2 of 2 on feat\/a, base feat\/a$/m);
  assert.match(readFileSync(join(folder(home), "reviews", "a.md"), "utf8"), /^Stack: 1 of 2 on feat\/a, base main$/m);
  assert.match(taskCalls(home)[1], /Stack: 2 of 2 on feat\/a, base feat\/a/, "the session is told its place, for its review document");
});

test("REV-R5: the next item starts after slicesPerTurn tasks; looping back, the item's next task stacks on its unmerged one", () => {
  const home = makeHome("turns", { roadmap: "- x1: One\n- x2: Two\n  - after: x1\n- y: Other\n", settings: { slicesPerTurn: 1 } });
  step(home);
  assert.equal(settle(home, "x1").state, "done");
  step(home);
  assert.equal(taskState(home, "x2"), undefined, "x's turn is over after one task");
  assert.equal(taskState(home, "y").state, "running");
  assert.equal(settle(home, "y").state, "done");
  step(home);
  assert.equal(taskState(home, "x2").state, "running");
  assert.equal(taskState(home, "x2").base, "feat/x1");
});

test("REV-R5: a chained item whose base is merged starts from main", () => {
  const home = makeHome("stacked-merged", { roadmap: "- a: First\n- b: Second\n  - after: a\n", settings: { slicesPerTurn: 1 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  step(home);
  assert.equal(taskState(home, "b").state, "running");
  assert.equal(taskState(home, "b").base, "main");
});

test("REV-R6: slices wait for their spec's merge while another item runs; merged, they start from main", () => {
  const home = makeHome("spec-waits", { roadmap: "- pay: Payments spec\n  - branch: docs/pay-spec\n- pay-s1: First slice\n  - after: pay\n- y: Other\n", modes: ["done-spec", "done"] });
  step(home);
  assert.equal(settle(home, "pay").state, "done");
  step(home);
  assert.equal(taskState(home, "pay-s1"), undefined, "a spec waiting for approval is never a base");
  assert.equal(taskState(home, "y").state, "running", "the other item goes on");
  assert.equal(settle(home, "y").state, "done");
  step(home);
  assert.equal(taskState(home, "pay-s1"), undefined, "still waiting");
  mergeInMailbox(home, "docs/pay-spec");
  // CHK-D8: y, refreshed by this merge, is checked as the loop leaves it; then pay-s1 starts.
  step(home);
  step(home);
  assert.equal(taskState(home, "pay-s1").state, "running");
  assert.equal(taskState(home, "pay-s1").base, "main");
});

const PAY_SPEC = "docs/specs/PAY-payments.md";
const specBlob = (home, branch) => git(join(home, "mailbox.git"), "rev-parse", `${branch}:${PAY_SPEC}`);
const approve = (home, ...lines) => writeFileSync(join(folder(home), "approved-specs"), lines.map((line) => `${line}\n`).join(""));
const statusOf = (home) => JSON.parse(readFileSync(join(folder(home), "status.json"), "utf8"));

test("REV-R6: slices stack on a spec approved before its merge, and on each other when a slice updates the spec's Status", () => {
  const roadmap = "- pay: Payments spec\n  - branch: docs/pay-spec\n- pay-s1: First slice\n  - after: pay\n- pay-s2: Second slice\n  - after: pay-s1\n";
  const home = makeHome("spec-approved", { roadmap, modes: ["done-spec", "done-slice", "done"] });
  step(home);
  assert.equal(settle(home, "pay").state, "done");
  approve(home, "not an approval", `${specBlob(home, "docs/pay-spec")} ${PAY_SPEC}`);
  assert.match(step(home).stdout, /approved-specs: line 1 ignored.*not an approval/);
  assert.equal(taskState(home, "pay-s1")?.state, "running", "the malformed line doesn't hide the good one");
  assert.equal(taskState(home, "pay-s1").base, "docs/pay-spec");
  assert.equal("specs" in statusOf(home), false);
  assert.equal(settle(home, "pay-s1").state, "done");
  assert.notEqual(specBlob(home, "feat/pay-s1"), specBlob(home, "docs/pay-spec"));
  step(home);
  assert.equal(taskState(home, "pay-s2")?.state, "running", "the slice's own edit of the spec isn't a new version");
  assert.equal(taskState(home, "pay-s2").base, "feat/pay-s1");
});

test("REV-R6: a spec changed after its approval waits again, the status file saying so, until its new version is approved", () => {
  const home = makeHome("spec-approved-older", { roadmap: "- pay: Payments spec\n  - branch: docs/pay-spec\n- pay-s1: First slice\n  - after: pay\n- y: Other\n", modes: ["done-spec", "done"] });
  step(home);
  assert.equal(settle(home, "pay").state, "done");
  const first = `${specBlob(home, "docs/pay-spec")} ${PAY_SPEC}`;
  approve(home, first);
  const other = join(home, "other");
  git(home, "clone", "-q", "-b", "docs/pay-spec", join(home, "mailbox.git"), "other");
  // The Status header alone: on the spec's own branch, even that is another version.
  writeFileSync(join(other, PAY_SPEC), "# PAY: Payments\n\nStatus: draft (one more question)\n");
  git(other, "commit", "-qam", "docs: one more question");
  git(other, "push", "-q", "origin", "docs/pay-spec");
  // CHK-D8: the new tip is checked as the loop leaves it; then y starts.
  step(home);
  step(home);
  assert.equal(taskState(home, "pay-s1"), undefined, "approved at an older version: still waiting");
  assert.equal(taskState(home, "y")?.state, "running", "the other item goes on");
  const status = statusOf(home);
  assert.deepEqual(status.specs, [{ branch: "docs/pay-spec", path: PAY_SPEC, approval: "approved at an older version" }]);
  assert.equal(status.gate.go, true, "beside the gate's own fields");
  assert.equal(settle(home, "y").state, "done");
  approve(home, first, `${specBlob(home, "docs/pay-spec")} ${PAY_SPEC}`);
  step(home);
  assert.equal(taskState(home, "pay-s1")?.state, "running");
  assert.equal("specs" in statusOf(home), false);
});

test("REV-R6: a slice that changes more of an approved spec than its own row holds the next one, the status file saying so with nothing to start", () => {
  const roadmap = "- pay: Payments spec\n  - branch: docs/pay-spec\n- pay-s1: First slice\n  - after: pay\n- pay-s2: Second slice\n  - after: pay-s1\n";
  const home = makeHome("spec-approved-slice", { roadmap, modes: ["done-spec", "done"] });
  step(home);
  assert.equal(settle(home, "pay").state, "done");
  approve(home, `${specBlob(home, "docs/pay-spec")} ${PAY_SPEC}`);
  step(home);
  assert.equal(settle(home, "pay-s1")?.state, "done");
  const other = join(home, "other");
  git(home, "clone", "-q", "-b", "feat/pay-s1", join(home, "mailbox.git"), "other");
  appendFileSync(join(other, PAY_SPEC), "\n- PAY-R1: refunds have no limit\n");
  git(other, "commit", "-qam", "docs: another requirement");
  git(other, "push", "-q", "origin", "feat/pay-s1");
  step(home);
  assert.equal(taskState(home, "pay-s2"), undefined);
  assert.deepEqual(statusOf(home).specs, [{ branch: "feat/pay-s1", path: PAY_SPEC, approval: "approved at an older version" }]);
});

test("REV-R6: an approved-specs that can't be read is said and approves nothing; the loop goes on", () => {
  const home = makeHome("spec-approved-unreadable", { roadmap: "- a: First\n" });
  mkdirSync(join(folder(home), "approved-specs"));
  assert.match(step(home).stdout, /approved-specs can't be read/);
  assert.equal(taskState(home, "a").state, "running");
});

test("DIR-R3: an item whose branch already is in the mailbox goes on from it", () => {
  const home = makeHome("existing", { roadmap: "- a: First\n" });
  const other = join(home, "other");
  git(home, "clone", "-q", join(home, "mailbox.git"), "other");
  git(other, "config", "user.name", "u");
  git(other, "config", "user.email", "u@u.invalid");
  git(other, "switch", "-q", "-c", "feat/a");
  writeFileSync(join(other, "earlier.txt"), "earlier work");
  git(other, "add", ".");
  git(other, "commit", "-qm", "feat: earlier work");
  git(other, "push", "-q", "origin", "feat/a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const log = git(join(home, "mailbox.git"), "log", "--format=%s", "feat/a");
  assert.match(log, /feat: a/);
  assert.match(log, /feat: earlier work/);
});

test("DIR-S2a (review): one loop per project: a live loop's lock refuses a second one; a stale lock is taken over", () => {
  const home = makeHome("lock", { roadmap: "- stop\n" });
  const lock = join(folder(home), ".nbs-loop.lock");
  const stat = readFileSync(`/proc/${process.pid}/stat`, "utf8");
  const startTicks = stat.slice(stat.lastIndexOf(")") + 2).trim().split(/\s+/)[19];
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  writeFileSync(lock, JSON.stringify({ pid: process.pid, startTicks, bootId }));
  const refused = run(home, "--once", "shop");
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /another director-loop/);
  writeFileSync(lock, JSON.stringify({ pid: process.pid, startTicks: "1", bootId }));
  const taken = run(home, "--once", "shop");
  assert.equal(taken.status, 0, taken.stderr);
  assert.equal(existsSync(lock), false, "released at exit");
});

// DIR-S2b: the loop as its service runs it (no --once), from S2a's review. The orphan test assumes ended processes
// whose parent is gone are reaped (by PID 1 or a subreaper), as in the VM and the nbs dev VM.
const startLoop = (home, extraEnv = {}) => {
  const child = spawn(process.execPath, [loop, "shop"], { env: { ...gitEnv, HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}`, DIRECTOR_TEST_FREE_BYTES: String(100 * 2 ** 30), ...extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
  const output = { stdout: "", stderr: "" };
  child.stdout.on("data", (chunk) => (output.stdout += chunk));
  child.stderr.on("data", (chunk) => (output.stderr += chunk));
  const exit = new Promise((resolve) => child.on("exit", (code) => resolve(code)));
  return { child, output, exit };
};
const within = (promise, ms, what) => Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error(`timed out: ${what}`)), ms))]);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
/** The zombies whose parent is pid. */
const zombiesOf = (pid) =>
  readdirSync("/proc")
    .filter((name) => /^\d+$/.test(name))
    .map((name) => {
      try {
        const text = readFileSync(`/proc/${name}/stat`, "utf8");
        const fields = text.slice(text.lastIndexOf(")") + 2).split(" ");
        return { pid: Number(name), state: fields[0], ppid: Number(fields[1]) };
      } catch {
        return null;
      }
    })
    .filter((process) => process?.ppid === pid && process.state === "Z");

test("REV-R6: over several steps of one loop process, a malformed line of approved-specs is said once", async () => {
  const home = makeHome("spec-approved-once", { roadmap: "- stop\n" });
  writeFileSync(join(folder(home), "approved-specs"), "not an approval\n");
  const { child, output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "200" });
  try {
    await within((async () => { while ((output.stdout.match(/stop item next/g) ?? []).length < 3) await delay(100); })(), 30_000, "three steps");
    assert.equal((output.stdout.match(/approved-specs: line 1 ignored/g) ?? []).length, 1);
  } finally {
    child.kill("SIGKILL");
    await exit;
  }
});

test("DIR-S2b: in its loop, an ended session is reaped during the pause, and a stop request ends the pause at once", async () => {
  const home = makeHome("reap", { roadmap: "- a: First\n" });
  const { child, output, exit } = startLoop(home);
  try {
    await within((async () => { while (!existsSync(join(folder(home), "tasks", "a.outcome.json"))) await delay(100); })(), 20_000, "a's answer");
    await delay(1500);
    assert.deepEqual(zombiesOf(child.pid), [], "no zombie left by the ended session");
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    const code = await within(exit, 15_000, "the loop's answer to the stop");
    assert.equal(code, 0, output.stderr);
    assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
    assert.equal(taskState(home, "a").state, "done", "the session's answer judged at the stop");
  } finally {
    child.kill("SIGKILL");
  }
});

test("DIR-S2b: a session whose leader exited while its group lives on is still running; a stop interrupts its group", () => {
  const home = makeHome("orphan", { roadmap: "- a: First\n", modes: ["orphan"] });
  step(home);
  waitFor(() => existsSync(join(home, "child.pid")), "the session's child");
  const leader = taskState(home, "a").attempts[0].pid;
  waitFor(() => {
    try {
      return readFileSync(`/proc/${leader}/stat`, "utf8").includes(") Z ");
    } catch {
      return true;
    }
  }, "the session's leader to end");
  step(home);
  assert.equal(taskState(home, "a").state, "running", "its group still runs");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(readFileSync(join(home, "interrupted"), "utf8"), /child/);
  assert.equal(taskState(home, "a").attempts.at(-1).result, "stopped");
  const childPid = Number(readFileSync(join(home, "child.pid"), "utf8"));
  const childLive = () => {
    try {
      return !readFileSync(`/proc/${childPid}/stat`, "utf8").includes(") Z ");
    } catch {
      return false;
    }
  };
  assert.equal(childLive(), false, "the child ended");
});

test("DIR-S2b: two loops taking over a stale lock at once: exactly one goes on", async () => {
  const home = makeHome("race", { roadmap: "" });
  const gone = spawnSync("true").pid;
  const bootId = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim();
  writeFileSync(join(folder(home), ".nbs-loop.lock"), JSON.stringify({ pid: gone, startTicks: "1", bootId }));
  const loops = [startLoop(home), startLoop(home)];
  try {
    await delay(3000);
    const ended = loops.filter((one) => one.child.exitCode !== null);
    assert.equal(ended.length, 1, loops.map((one) => one.output.stderr).join("\n"));
    assert.equal(ended[0].child.exitCode, 2);
    assert.match(ended[0].output.stderr, /another director-loop/);
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    const survivor = loops.find((one) => one.child.exitCode === null);
    assert.equal(await within(survivor.exit, 15_000, "the survivor's answer to the stop"), 0);
  } finally {
    for (const one of loops) one.child.kill("SIGKILL");
  }
});

test("DIR-S2b (review): in its loop, a roadmap typo while a session runs: said, logged, the session untouched, a stop still answered", async () => {
  const home = makeHome("typo", { roadmap: "- a: First\n", modes: ["sleep"] });
  const { child, output, exit } = startLoop(home);
  try {
    await within((async () => { while (!existsSync(join(home, "shop", "half-a.txt"))) await delay(100); })(), 20_000, "a's session");
    writeFileSync(join(folder(home), "roadmap.md"), "- Not An Id: First\n");
    // The typo is read at the next step: the stop request ends the pause, so ask for one after the typo is in.
    await delay(500);
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    const code = await within(exit, 120_000, "the loop's answer to the stop");
    assert.equal(code, 0, output.stderr);
    assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")), "the stop answered despite the typo");
    assert.equal(taskState(home, "a").attempts.at(-1).result, "stopped", "the session was stopped by the stop request, not by a crash");
    const log = readFileSync(join(home, ".agent-workflow", "logs", "shop", "director", "loop.log"), "utf8");
    assert.match(log, /started attempt 1/);
    assert.match(log, /a stop was requested: wrapped up/);
    assert.match(log, /roadmap\.md: line 1: .*nothing starts until it is fixed/);
  } finally {
    child.kill("SIGKILL");
  }
});

test("DIR-S2b (review): in its loop, a settings typo starts nothing and doesn't end the loop", async () => {
  const home = makeHome("settings-typo", { roadmap: "- a: First\n" });
  writeFileSync(join(folder(home), "settings.json"), "{ not json");
  const { child, output, exit } = startLoop(home);
  try {
    await delay(2000);
    assert.equal(child.exitCode, null, output.stderr);
    assert.match(output.stderr, /settings\.json: .*nothing starts until it is fixed/);
    assert.equal(taskState(home, "a"), undefined);
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    assert.equal(await within(exit, 15_000, "the answer"), 0);
  } finally {
    child.kill("SIGKILL");
  }
});

// DIR-S3: the review document and the task's rules.
test("DIR-R8: a done task whose branch has no review document fails, and nothing is pushed", () => {
  const home = makeHome("no-review", { roadmap: "- a: First\n", modes: ["done-noreview"], settings: { maxAttempts: 1 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.equal(task.attempts[0].result, "failed");
  assert.match(task.attempts[0].reason, /^no review document: /);
  assert.ok(!mailboxBranches(home).includes("feat/a"), "not pushed");
});

test("DIR-R8: a review document missing a heading fails the attempt, naming it; the check command doesn't run", () => {
  const home = makeHome("bad-review", { roadmap: "- a: First\n", modes: ["done-badreview"], settings: { maxAttempts: 1, fullCheckCommand: "touch \"$HOME/checked\"" } });
  step(home);
  const task = settle(home, "a");
  assert.match(task.attempts[0].reason, /no review document: .*missing: Verification/);
  assert.equal(existsSync(join(home, "checked")), false);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
});

test("DIR-R8: with its review document, a done task is pushed with it", () => {
  const home = makeHome("review", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.match(git(join(home, "mailbox.git"), "show", "feat/a:docs/reports/2026-12-07-2300Z_none_a.md"), /## Verification/);
});

// ROL-R2: the report is the last commit. Each case starts from a branch whose report is its last commit, its first attempt
// refused for its reviews (done-norisk), so only what the second one leaves is judged here.
const REPORT_A = "docs/reports/2026-12-07-2300Z_none_a.md";
const reportedHome = (name, modes) => {
  const home = makeHome(name, { roadmap: "- a: First\n", modes: ["done-norisk", ...modes], settings: { fullCheckCommand: RECORD_CHECK, maxAttempts: 3 } });
  step(home);
  assert.doesNotMatch(settle(home, "a").attempts[0].reason, /last commit of/);
  return home;
};
const assertNotDelivered = (home) => {
  assert.deepEqual(checksRan(home), []);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
};
const tipSubject = (home) => git(join(home, "mailbox.git"), "log", "-1", "--format=%s", "feat/a");

test("ROL-R2: code committed after the report, or with it, refuses the done; nothing is pushed, the checks don't run, the retry is told what to do and delivers", () => {
  for (const mode of ["again-code", "again-together"]) {
    const home = reportedHome(`last-commit-${mode}`, [mode, "again-report"]);
    const task = settle(home, "a");
    assert.deepEqual([task.state, task.attempts[1].result], ["waiting", "failed"], JSON.stringify(task));
    assert.match(task.attempts[1].reason, /^the last commit of feat\/a is not its report: it changes work-a\.txt, outside docs\//);
    assertNotDelivered(home);
    assert.equal(settle(home, "a").state, "done");
    const retry = taskCalls(home)[2];
    for (const part of [`commit the report (${REPORT_A}) again as the last commit`, "`docs(<scope>): report of a`", "Verification as run on the final code"]) assert.ok(retry.includes(part), part);
    assert.equal(tipSubject(home), "docs: report of a");
  }
});

test("ROL-R2: what a done session left uncommitted, committed by the loop, refuses the done, even when only the report changed", () => {
  const home = reportedHome("last-commit-leftovers", ["again-uncommitted"]);
  const task = settle(home, "a");
  assert.equal(task.attempts[1].result, "failed");
  assert.match(task.attempts[1].reason, /^the last commit of feat\/a is not its report: .*left uncommitted/);
  assertNotDelivered(home);
});

test("ROL-R2: a retry with nothing to change delivers, main merged by the loop on top of the report or not", () => {
  for (const moved of [false, true]) {
    const home = reportedHome(`last-commit-main-moved-${moved}`, ["again"]);
    if (moved) moveMain(home, "news.txt", "main moved\n");
    const task = settle(home, "a");
    assert.equal(task.state, "done", JSON.stringify(task));
    assert.equal(tipSubject(home), moved ? "Merge branch 'main' into feat/a" : "docs: report of a");
  }
});

test("ROL-R2, FLW-R3: a stacked branch's retry with nothing to change delivers, its base merged by the loop on top of the report", () => {
  const home = makeHome("last-commit-stacked", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done-norisk", "again"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "waiting");
  // a gets a later commit in the mailbox, not in main.
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "feat/a");
  commitFile(other, "later-a.txt", "later\n", "fix: later on a");
  git(other, "push", "-q", "origin", "feat/a");
  const task = settle(home, "b");
  assert.equal(task.state, "done", JSON.stringify(task));
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%s", "feat/b"), "Merge branch 'feat/a' into feat/b");
});

test("ROL-R2: the loop's merges, one or several, hide nothing: the commit under them is judged", () => {
  for (const [first, last, state] of [["again-norisk", "again", "done"], ["again-code", "again", "blocked"]]) {
    const home = reportedHome(`last-commit-under-${first}`, [first, last]);
    moveMain(home, "news.txt", "main moved\n");
    assert.equal(settle(home, "a").attempts[1].result, "failed");
    moveMain(home, "more-news.txt", "main moved again\n");
    const task = settle(home, "a");
    assert.equal(task.state, state, JSON.stringify(task));
    if (state === "done") continue;
    assert.match(task.attempts[2].reason, /is not its report: it changes work-a\.txt, outside docs\//);
    assertNotDelivered(home);
  }
});

test("ROL-R2: a session's merge after the report that brings anything but its base is judged, whatever its message says", () => {
  for (const [mode, changed] of [["again-merge-changed", /it changes .*work-a\.txt/], ["again-merge-own", /it changes side\.txt/]]) {
    const home = reportedHome(`last-commit-${mode}`, [mode]);
    // main moves on while the session runs, so its merge has something to bring.
    git(home, "clone", "-q", join(home, "mailbox.git"), "mover");
    writeFileSync(join(home, "move-main.sh"), 'cd "$HOME/mover" && echo news > news.txt && git add . && git commit -qm "feat: news" && git push -q origin main\n');
    const task = settle(home, "a");
    assert.equal(task.attempts[1].result, "failed", JSON.stringify(task));
    assert.match(task.attempts[1].reason, changed);
    assertNotDelivered(home);
  }
});

test("ROL-R2, CHK-R9: a done whose reviews are missing too is told both at once", () => {
  const home = reportedHome("last-commit-and-reviews", ["again-code-norisk", "again-report"]);
  const { reason } = settle(home, "a").attempts[1];
  assert.match(reason, /^the session's log shows no run of the reviewer-risk agent: .*; the last commit of feat\/a is not its report: /);
  assert.equal(settle(home, "a").state, "done");
  assert.match(taskCalls(home)[2], /The last attempt was refused for this: .*no run of the reviewer-risk agent\./);
});

test("CHK-R9: a done session whose log shows no arbiter and no reviewer fails; nothing is pushed, the checks don't run, the retry is told", () => {
  const home = makeHome("no-agents", { roadmap: "- a: First\n", modes: ["done-noagents", "done"], settings: { fullCheckCommand: "touch \"$HOME/checked\"" } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.attempts[0].result, "failed");
  assert.match(task.attempts[0].reason, /no run of the arbiter, reviewer-correctness, reviewer-design, reviewer-risk agents/);
  assert.equal(existsSync(join(home, "checked")), false);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
  const done = settle(home, "a");
  assert.equal(done.state, "done");
  assert.ok(calls(home).at(-1).includes("no run of the arbiter, reviewer-correctness, reviewer-design, reviewer-risk agents"), "the retry prompt says what is missing");
  const [first, retry] = taskCalls(home);
  assert.match(retry, /on the code as it ends/, "the retry is asked for the reviews again");
  assert.match(retry, /The last attempt was refused.*arbiter, reviewer-correctness, reviewer-design, reviewer-risk/);
  assert.doesNotMatch(first, /on the code as it ends|The last attempt/);
  assert.ok(mailboxBranches(home).includes("feat/a"));
});

test("CHK-R9: a retry after any other failure is asked for the reviews again too; the first attempt's prompt is unchanged, to the byte", () => {
  const home = makeHome("reviews-again", { roadmap: "- a: First\n", modes: ["silent", "done"], settings: { reuseFullCheck: false } });
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  assert.equal(settle(home, "a").state, "done");
  const [first, retry] = taskCalls(home);
  const expected = [
    "You are a task session of the director of shop, working unattended. Follow ~/.claude/skills/director/TASK.md (a task session's rules: they say which parts of the director's rules in ~/.claude/skills/director/SKILL.md apply to you) and the project's AGENTS.md.",
    "Your task, one roadmap item: a: First. Work on the branch feat/a (already checked out); commit your work there.",
    "Your branch's place in its stack (REV-D5): Stack: 1 of 1 on feat/a, base main. In your review document's `- **PR:**` header line, write it in place of `base: main` (DIR-D23).",
    "Before you answer `done`, run the project's full checks, the slow suites included: `true`. Fix what fails with the context you have; the loop runs the same command on your branch before pushing it, and a failure there fails the attempt.",
    `Before you end, write ${join(folder(home), "tasks", "a.outcome.json")} as JSON: {"outcome": "done", "summary": "<what you did>"} when the task is done and its checks pass (optionally with "reviewTime": "<your estimate of the review time, and what deserves the most attention>"), or {"outcome": "blocked", "summary": "<where it stands>", "question": "<one question, with your recommended answer>"} when it needs the user.`,
  ].join("\n\n");
  assert.ok(first.startsWith(`-p\n${expected}\n--output-format\n`), first);
  assert.match(retry, /on the code as it ends/);
  assert.doesNotMatch(retry, /The last attempt was refused/);
});

test("CHK-R9: only the agents missing are named", () => {
  const home = makeHome("some-agents", { roadmap: "- a: First\n", modes: ["done-somemissing"], settings: { maxAttempts: 1 } });
  step(home);
  assert.match(settle(home, "a").attempts[0].reason, /no run of the reviewer-correctness, reviewer-design, reviewer-risk agents/);
});

test("CUT-R4: a done session without the risk reviewer fails, a correction's too; nothing is pushed, the checks don't run, the retry is told", () => {
  const home = makeHome("no-risk", { roadmap: "- a: First\n", modes: ["done-norisk", "done", "correct-norisk", "correct"], settings: { fullCheckCommand: RECORD_CHECK } });
  step(home);
  assert.match(settle(home, "a").attempts[0].reason, /no run of the reviewer-risk agent:/);
  assert.deepEqual(checksRan(home), []);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
  assert.equal(settle(home, "a").state, "done");
  assert.match(taskCalls(home).at(-1), /The last attempt was refused for this: .*no run of the reviewer-risk agent\./);
  const delivered = mailboxTip(home, "feat/a");
  const checked = checksRan(home);
  writeCorrection(home, "20261215T100000Z", "a");
  step(home);
  const refused = settle(home, "a").attempts.at(-1);
  assert.equal(refused.result, "failed");
  assert.match(refused.reason, /no run of the reviewer-risk agent:/);
  assert.deepEqual(checksRan(home), checked);
  assert.equal(mailboxTip(home, "feat/a"), delivered);
  assert.equal(settle(home, "a").state, "done");
  assert.match(taskCalls(home).at(-1), /The last attempt was refused for this: .*no run of the reviewer-risk agent\./);
  assert.notEqual(mailboxTip(home, "feat/a"), delivered);
});

test("CHK-R9: a done session whose arbiter ran only before the reviewers fails; nothing is pushed, the checks don't run, the retry is told", () => {
  const home = makeHome("arbiter-first", { roadmap: "- a: First\n", modes: ["done-arbiterfirst", "done"], settings: { fullCheckCommand: "touch \"$HOME/checked\"" } });
  step(home);
  const refused = settle(home, "a").attempts[0];
  assert.equal(refused.result, "failed");
  assert.match(refused.reason, /^arbiter: not run on the review's findings/);
  assert.equal(existsSync(join(home, "checked")), false);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
  assert.equal(settle(home, "a").state, "done");
  assert.match(taskCalls(home).at(-1), /The last attempt was refused for this: arbiter: not run on the review's findings/);
  assert.ok(mailboxBranches(home).includes("feat/a"));
});

test("DIR-R8, DIR-D23: a report in the old form (no ticket part, the five old headings) is no review document", () => {
  const home = makeHome("old-form", { roadmap: "- a: First\n", modes: ["done-oldform"], settings: { maxAttempts: 1 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.match(task.attempts[0].reason, /^no review document: feat\/a adds no docs\/reports\/<YYYY-MM-DD-HHMMZ>_none_a\.md/);
});

test("REV-R2, REV-R3: a pushed task leaves its review document in reviews/<id>.md, its tip and base in its state, and a checks record for that tip", () => {
  const home = makeHome("review-copy", { roadmap: "- a: First\n", settings: { fullCheckCommand: "test -f work-a.txt" } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "done");
  const mailbox = join(home, "mailbox.git");
  const tip = git(mailbox, "rev-parse", "feat/a");
  // REV-D5 (S3): the copy is the branch's document with the loop's stack line after its title (line 3, its own paragraph).
  const copy = readFileSync(join(folder(home), "reviews", "a.md"), "utf8").trim().split("\n");
  assert.equal(copy[2], "Stack: 1 of 1 on feat/a, base main");
  assert.equal([...copy.slice(0, 2), ...copy.slice(4)].join("\n"), git(mailbox, "show", "feat/a:docs/reports/2026-12-07-2300Z_none_a.md"));
  assert.equal(task.tip, tip);
  // DIR-D23: the review time comes from the session's answer, recorded in the task's state for the host.
  assert.equal(task.reviewTime, "1 min");
  assert.equal(task.base, "main");
  const record = JSON.parse(readFileSync(join(folder(home), "checks", "feat", "a.json"), "utf8"));
  assert.equal(record.sha, tip);
  assert.equal(record.result, "pass");
  assert.equal(record.kind, "test -f work-a.txt");
  assert.match(record.log, /\.check\.log$/);
  // The loop's own files: committed with the task's end, never taken for a change from outside (DIR-R12).
  assert.equal(git(folder(home), "status", "--porcelain"), "");
  assert.ok(!folderLog(home).split("\n").some((line) => line.startsWith("outside:")), folderLog(home));
});

test("REV-R2 (review): records that can't be written never undo the push: the task is done, the error kept in its state, the loop goes on", () => {
  const home = makeHome("review-copy-blocked", { roadmap: "- a: First\n- b: Second\n" });
  // A file where the reviews folder goes.
  writeFileSync(join(folder(home), "reviews"), "not a folder\n");
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "done");
  assert.equal(task.tip, git(join(home, "mailbox.git"), "rev-parse", "feat/a"));
  assert.match(task.recordError, /not written/);
  // CHK-D8: a, without its record, is checked as the loop leaves it; then b starts.
  step(home);
  step(home);
  assert.ok(["running", "done"].includes(taskState(home, "b").state), "the next item goes on");
});

test("DIR-R12, REV-R2: files under reviews/ and checks/ are the loop's own: never committed as changes from outside; no temporary file is ever committed", () => {
  const home = makeHome("review-own", { roadmap: "- stop: hold\n" });
  mkdirSync(join(folder(home), "checks", "feat"), { recursive: true });
  mkdirSync(join(folder(home), "reviews"), { recursive: true });
  writeFileSync(join(folder(home), "checks", "feat", "x.json"), "{}\n");
  writeFileSync(join(folder(home), "reviews", "x.md"), "x\n");
  writeFileSync(join(folder(home), ".nbs-write-1.tmp"), "left by a crash\n");
  step(home);
  assert.ok(!folderLog(home).split("\n").some((line) => line.startsWith("outside:")), folderLog(home));
  assert.equal(git(folder(home), "ls-files", ".nbs-write-1.tmp"), "");
});

test("REV-R3, CHK-R3: a project with nothing to run says so (\"true\"): the record shows it as its kind", () => {
  const home = makeHome("review-copy-none", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const record = JSON.parse(readFileSync(join(folder(home), "checks", "feat", "a.json"), "utf8"));
  assert.equal(record.kind, "true");
  assert.equal(record.sha, git(join(home, "mailbox.git"), "rev-parse", "feat/a"));
});

test("REV-R2, REV-R3: a task whose check fails pushes nothing and leaves no review copy, no record, no tip", () => {
  const home = makeHome("review-copy-fails", { roadmap: "- a: First\n", settings: { fullCheckCommand: "test -f never-there", maxAttempts: 1 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.equal(existsSync(join(folder(home), "reviews")), false);
  assert.equal(existsSync(join(folder(home), "checks")), false);
  assert.equal(task.tip, undefined);
});

test("DIR-R7: the prompt names the task's rules first, then the director's", () => {
  const home = makeHome("rules", { roadmap: "- a: First\n" });
  step(home);
  const call = taskCalls(home)[0];
  const task = call.indexOf(".claude/skills/director/TASK.md");
  assert.ok(task >= 0, call);
  assert.ok(task < call.indexOf(".claude/skills/director/SKILL.md"));
});

test("DIR-R8: a report already on main doesn't count: the branch must add its own", () => {
  const home = makeHome("old-review", { roadmap: "- a: First\n", modes: ["done-noreview"], settings: { maxAttempts: 1 } });
  const other = join(home, "other");
  git(home, "clone", "-q", join(home, "mailbox.git"), "other");
  git(other, "config", "user.name", "u");
  git(other, "config", "user.email", "u@u.invalid");
  mkdirSync(join(other, "docs", "reports"), { recursive: true });
  writeFileSync(
    join(other, "docs", "reports", "2026-12-01-0000Z_none_a.md"),
    "# Old\n\n- **Task ID:** 2026-12-01-0000Z_none_a\n- **Spec / slice:** none\n- **Ticket:** none\n- **PR:** base: main\n- **Feature flag:** none\n\n## Context\nx\n\n## Decisions made during the work\nnone\n\n## How to check\nx\n\n## Verification\nx\n",
  );
  git(other, "add", ".");
  git(other, "commit", "-qm", "docs: an older report");
  git(other, "push", "-q", "origin", "main");
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.match(task.attempts[0].reason, /^no review document: /);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
});

test("DIR-R8: a document missing a heading fails the attempt; the retry that writes it whole is done and pushed", () => {
  const home = makeHome("retry-review", { roadmap: "- a: First\n", modes: ["done-badreview", "done"] });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "waiting");
  assert.match(task.attempts[0].reason, /no review document: .*missing: Verification/);
  const done = settle(home, "a");
  assert.equal(done.state, "done");
  assert.equal(done.attempts.length, 2);
  assert.ok(mailboxBranches(home).includes("feat/a"));
});

// DIR-S4: filling the roadmap.
const fillWork = (home) => join(home, ".cache", "nbs-director", "shop", "fill-work");
const fillCount = (home) => (existsSync(join(home, "fill.count")) ? Number(readFileSync(join(home, "fill.count"), "utf8")) : 0);
const fillCalls = (home) => readFileSync(join(home, "claude.calls"), "utf8").split("--- end of call ---\n").filter((call) => call.includes("roadmap.md") && call.includes("goal"));
/** Steps until no fill runs any more (the stub ends at once), at most 20. */
const settleFill = (home) => {
  for (let index = 0; index < 20; index += 1) {
    step(home);
    const state = existsSync(join(folder(home), "fill", "state.json")) ? JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8")) : undefined;
    if (state?.running !== true) return state;
    spawnSync("sleep", ["0.2"]);
  }
  assert.fail("the fill still runs");
};

test("DIR-R5: keepGoing off: with the roadmap done, it says so and starts no fill", () => {
  const home = makeHome("fill-off", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const result = step(home);
  assert.match(result.stdout, /the roadmap is done/);
  assert.equal(fillCount(home), 0);
});

test("DIR-R5, DIR-D19: keepGoing on: a fill session appends an item naming its goal, committed; the next step starts it", () => {
  const home = makeHome("fill-on", { roadmap: "- a: First\n", settings: { keepGoing: true }, fills: ["fill"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  settleFill(home);
  assert.equal(fillCount(home), 1);
  assert.match(readFileSync(join(home, "sessions.seen"), "utf8"), new RegExp(`fill ${fillWork(home)}`), "on copies, outside the director's folder");
  const call = fillCalls(home)[0];
  for (const part of ["-p\n", "\n--output-format\nstream-json\n", "goals.md", "suggestions.md", "goal:"]) assert.ok(call.includes(part), part);
  // AGC-R9: the roadmap fill is a director session.
  assert.ok(call.includes("\n--model\nopus\n--effort\nhigh\n"), call);
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m);
  assert.match(readFileSync(join(folder(home), "roadmap.md"), "utf8"), /- b1: Next\n {2}- goal: Ship the shop/);
  assert.equal(git(folder(home), "status", "--porcelain", "--", ".", ":(exclude).nbs-*", ":(exclude)tasks", ":(exclude)status.json", ":(exclude)fill"), "", "roadmap and suggestions committed");
  assert.doesNotMatch(git(folder(home), "log", "--stat", "--format="), /fill\/state\.json|fill\/outcome\.json/, "fill/ never committed");
  step(home);
  assert.equal(taskState(home, "b1").state, "running");
});

test("DIR-D19: a fill adding an item without a goal is refused: the roadmap unchanged, the reason said", () => {
  const home = makeHome("fill-nogoal", { roadmap: "- a: First\n", settings: { keepGoing: true }, fills: ["fill-nogoal", "fill-nothing"] });
  step(home);
  settle(home, "a");
  const state = settleFill(home);
  assert.equal(readFileSync(join(folder(home), "roadmap.md"), "utf8"), "- a: First\n");
  assert.equal(state.outcome, "refused");
  assert.match(state.reason, /b1.*goal/);
  assert.ok(readdirSync(join(home, ".agent-workflow", "logs", "shop", "director", "sessions")).some((name) => name.endsWith("-fill.jsonl")), "its output kept with the sessions");
  assert.doesNotMatch(folderLog(home), /roadmap filled: b1/);
});

test("DIR-D19: the fill's change to its copy of goals.md never reaches the folder; its items are taken", () => {
  const home = makeHome("fill-goals", { roadmap: "- a: First\n", settings: { keepGoing: true }, fills: ["fill-goals"] });
  step(home);
  settle(home, "a");
  settleFill(home);
  assert.equal(readFileSync(join(folder(home), "goals.md"), "utf8"), "# Goals\n", "goals.md is the user's");
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m);
});

test("DIR-R9: at the unreviewed limit, no fill: it says how many branches wait", () => {
  const home = makeHome("fill-limit", { roadmap: "- a: First\n", settings: { keepGoing: true, unreviewedLimit: 1 }, fills: ["fill"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const result = step(home);
  assert.match(result.stdout, /1 branch(es)? wait(s)? for review \(limit 1\)/);
  assert.equal(fillCount(home), 0);
});

test("DIR-D19: a fill that added nothing isn't run again until goals.md changes", () => {
  const home = makeHome("fill-nothing", { roadmap: "- a: First\n", settings: { keepGoing: true }, fills: ["fill-nothing"] });
  step(home);
  settle(home, "a");
  settleFill(home);
  assert.equal(fillCount(home), 1);
  assert.match(folderLog(home), /^director: roadmap fill added nothing$/m);
  step(home);
  step(home);
  assert.equal(fillCount(home), 1, "not again");
  writeFileSync(join(folder(home), "goals.md"), "# Goals\n- a new goal\n");
  settleFill(home);
  assert.equal(fillCount(home), 2);
});

test("DIR-D19: a fill waits for the quota gate like a task", () => {
  const home = makeHome("fill-quota", { roadmap: "", settings: { keepGoing: true }, fills: ["fill"], quota: event("allowed", 0.95) });
  const result = step(home);
  assert.match(result.stdout, /fill.*waits for the quota gate|waits for the quota gate.*fill/);
  assert.equal(fillCount(home), 0);
});

test("DIR-R9, DIR-D7: unreviewed branches never stop the roadmap: past the limit, its items still run and are pushed", () => {
  const home = makeHome("past-limit", { roadmap: "- a: First\n- b: Second\n", settings: { keepGoing: true, unreviewedLimit: 0 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  assert.ok(mailboxBranches(home).includes("feat/a") && mailboxBranches(home).includes("feat/b"));
});

test("DIR-D19: a stop request during a fill: the session interrupted, its result checked, the stop answered", () => {
  const home = makeHome("fill-stop", { roadmap: "", settings: { keepGoing: true }, fills: ["fill-sleep"] });
  step(home);
  waitFor(() => existsSync(join(fillWork(home), "roadmap.md")) && readFileSync(join(fillWork(home), "roadmap.md"), "utf8").includes("b1"), "the fill's half item");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(readFileSync(join(home, "interrupted"), "utf8"), /fill-interrupted/);
  const state = JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8"));
  assert.equal(state.running, false);
  assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m, "its result checked (a valid item, kept)");
});

test("DIR-D19: a fill past taskHours is ended and settled", () => {
  const home = makeHome("fill-late", { roadmap: "", settings: { keepGoing: true, taskHours: 0.0005 }, fills: ["fill-sleep"] });
  step(home);
  waitFor(() => existsSync(join(fillWork(home), "roadmap.md")) && readFileSync(join(fillWork(home), "roadmap.md"), "utf8").includes("b1"), "the fill's half item");
  spawnSync("sleep", ["2"]);
  step(home);
  const state = JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8"));
  assert.equal(state.running, false);
  assert.match(readFileSync(join(home, "interrupted"), "utf8"), /fill-interrupted/);
});

test("DIR-D19: a file the fill adds stays in its copies, never in the director's folder", () => {
  const home = makeHome("fill-newfile", { roadmap: "", settings: { keepGoing: true }, fills: ["fill-newfile"] });
  step(home);
  settleFill(home);
  assert.ok(existsSync(join(fillWork(home), "notes.md")));
  assert.equal(existsSync(join(folder(home), "notes.md")), false);
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m);
});

test("DIR-D19: the user's edits to goals.md and roadmap.md during a fill are kept and committed as theirs; the fill set aside", () => {
  const home = makeHome("fill-user", { roadmap: "", settings: { keepGoing: true }, fills: ["fill-sleep"] });
  step(home);
  waitFor(() => existsSync(join(fillWork(home), "roadmap.md")) && readFileSync(join(fillWork(home), "roadmap.md"), "utf8").includes("b1"), "the fill's half item");
  writeFileSync(join(folder(home), "goals.md"), "# Goals\n- the user's new goal\n");
  writeFileSync(join(folder(home), "roadmap.md"), "- u: The user's own\n");
  step(home);
  assert.match(folderLog(home), /^outside: .*goals\.md/m, "committed as the user's while the fill runs");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.equal(readFileSync(join(folder(home), "goals.md"), "utf8"), "# Goals\n- the user's new goal\n");
  assert.equal(readFileSync(join(folder(home), "roadmap.md"), "utf8"), "- u: The user's own\n");
  assert.doesNotMatch(folderLog(home), /roadmap filled/);
});

test("DIR-D19: a fill cut short by a stop holds nothing: the next run fills again", () => {
  const home = makeHome("fill-cut", { roadmap: "", settings: { keepGoing: true }, fills: ["fill-sleep-empty", "fill"] });
  step(home);
  waitFor(() => fillCount(home) === 1, "the first fill");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  assert.equal(run(home, "shop").status, 0);
  assert.equal(JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8")).outcome, "stopped");
  rmSync(join(folder(home), ".nbs-stop-requested"), { force: true });
  rmSync(join(folder(home), ".nbs-wrapped-up"), { force: true });
  settleFill(home);
  assert.equal(fillCount(home), 2);
  assert.match(folderLog(home), /^director: roadmap filled: b2$/m);
});

test("DIR-R9: with no origin/main to count from, no fill: it says so", () => {
  const home = makeHome("fill-nomain", { roadmap: "", settings: { keepGoing: true }, fills: ["fill"] });
  git(join(home, "shop"), "remote", "set-url", "origin", join(home, "no-such-mailbox.git"));
  git(join(home, "shop"), "update-ref", "-d", "refs/remotes/origin/main");
  const result = step(home);
  assert.match(result.stdout, /can't be counted/);
  assert.equal(fillCount(home), 0);
});

test("DIR-R15, DIR-D19: a stop item next, keepGoing on: no fill", () => {
  const home = makeHome("fill-stopitem", { roadmap: "- a: First\n- stop\n", settings: { keepGoing: true }, fills: ["fill"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const result = step(home);
  assert.match(result.stdout, /stop item next/);
  assert.equal(fillCount(home), 0);
});

// DIR-S5: main follows (DIR-R10, DIR-D20).
/** A clone of the mailbox in home/<name>, to play the user (or an earlier session) pushing to it. */
const otherClone = (home, name) => {
  const other = join(home, name);
  git(home, "clone", "-q", join(home, "mailbox.git"), name);
  git(other, "config", "user.name", "u");
  git(other, "config", "user.email", "u@u.invalid");
  return other;
};
const commitFile = (repo, file, text, message) => {
  writeFileSync(join(repo, file), text);
  git(repo, "add", ".");
  git(repo, "commit", "-qm", message);
};
const shop = (home) => join(home, "shop");
const calls = (home) => readFileSync(join(home, "claude.calls"), "utf8").split("--- end of call ---\n").filter((call) => call.includes("-p\n") && !call.includes("Reply with: ok"));

test("DIR-R10: a branch already in the mailbox, main moved on since: main merged in at start, a merge commit, the branch's work kept", () => {
  const home = makeHome("main-follows", { roadmap: "- a: First\n", modes: ["sleep"] });
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "-c", "feat/a");
  commitFile(other, "earlier.txt", "earlier work", "feat: earlier work");
  git(other, "push", "-q", "origin", "feat/a");
  const earlier = git(other, "rev-parse", "HEAD");
  git(other, "switch", "-q", "main");
  commitFile(other, "news.txt", "main moved", "feat: main moved on");
  git(other, "push", "-q", "origin", "main");
  const result = step(home);
  assert.match(result.stdout, /a: main merged into feat\/a/);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  assert.equal(git(shop(home), "log", "-1", "--format=%s"), "Merge branch 'main' into feat/a");
  assert.equal(git(shop(home), "log", "-1", "--format=%P").split(" ").length, 2, "a merge commit");
  git(shop(home), "merge-base", "--is-ancestor", earlier, "HEAD"); // the branch's work kept as it was (git asserts status 0)
  assert.ok(existsSync(join(shop(home), "news.txt")) && existsSync(join(shop(home), "earlier.txt")));
  assert.equal(taskState(home, "a").state, "running");
  assert.doesNotMatch(calls(home).at(-1), /conflicts/, "no conflict, nothing said of one");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

test("DIR-R10: a branch in the mailbox with no work of its own, main moved on: a fast-forward, said", () => {
  const home = makeHome("main-ff", { roadmap: "- a: First\n", modes: ["sleep"] });
  const other = otherClone(home, "other");
  git(other, "push", "-q", "origin", "main:feat/a");
  commitFile(other, "news.txt", "main moved", "feat: main moved on");
  git(other, "push", "-q", "origin", "main");
  const result = step(home);
  assert.match(result.stdout, /a: main merged into feat\/a/);
  assert.equal(git(shop(home), "rev-parse", "HEAD"), git(shop(home), "rev-parse", "origin/main"), "a fast-forward: no merge commit");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

test("DIR-R10: a retried task gets main as it is at its new attempt", () => {
  // Attempt 1 leaves work uncommitted: the loop commits it on the branch (DIR-R11); attempt 2 must keep it.
  const home = makeHome("main-retry", { roadmap: "- a: First\n", modes: ["dirty", "done"] });
  step(home);
  settle(home, "a");
  const wip = git(shop(home), "rev-parse", "feat/a");
  const other = otherClone(home, "other");
  commitFile(other, "news.txt", "main moved", "feat: main moved on");
  git(other, "push", "-q", "origin", "main");
  assert.equal(settle(home, "a").state, "done");
  const mailbox = join(home, "mailbox.git");
  const files = git(mailbox, "ls-tree", "--name-only", "feat/a").split("\n");
  assert.ok(files.includes("news.txt") && files.includes("left-a.txt"), files.join(", "));
  git(mailbox, "merge-base", "--is-ancestor", wip, "feat/a"); // the earlier attempt's work kept (git asserts status 0)
  assert.match(git(mailbox, "log", "--format=%s", "feat/a"), /^Merge branch 'main' into feat\/a$/m);
});

test("DIR-R10: a new branch starts from the mailbox's main: nothing to merge, nothing said", () => {
  const home = makeHome("main-new", { roadmap: "- a: First\n", modes: ["sleep"] });
  const result = step(home);
  assert.doesNotMatch(result.stdout, /main merged/);
  assert.equal(git(shop(home), "rev-parse", "HEAD"), git(shop(home), "rev-parse", "origin/main"));
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

test("DIR-D20: main conflicting with the branch: the merge aborted, the session starts on its branch as it was, told to merge main first", () => {
  const home = makeHome("main-conflict", { roadmap: "- a: First\n", modes: ["sleep"] });
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "-c", "feat/a");
  commitFile(other, "README.md", "the branch's readme\n", "feat: branch readme");
  git(other, "push", "-q", "origin", "feat/a");
  const tip = git(other, "rev-parse", "HEAD");
  git(other, "switch", "-q", "main");
  commitFile(other, "README.md", "main's readme\n", "docs: main readme");
  git(other, "push", "-q", "origin", "main");
  const result = step(home);
  assert.match(result.stdout, /a: main conflicts with feat\/a/);
  assert.equal(git(shop(home), "rev-parse", "HEAD"), tip, "the branch as it was");
  assert.equal(git(shop(home), "status", "--porcelain", "--untracked-files=no"), "", "no merge left half done");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  assert.equal(taskState(home, "a").state, "running");
  const call = calls(home).at(-1);
  assert.match(call, /conflicts/);
  assert.match(call, /merge origin\/main/);
  assert.match(call, /never a rebase/);
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

test("DIR-R10: a merge failing for another reason: said, the merge aborted, the task not started", () => {
  const home = makeHome("main-fail", { roadmap: "- a: First\n", modes: ["sleep"] });
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "-c", "feat/a");
  commitFile(other, "earlier.txt", "earlier work", "feat: earlier work");
  git(other, "push", "-q", "origin", "feat/a");
  const earlier = git(other, "rev-parse", "HEAD");
  git(other, "switch", "-q", "main");
  commitFile(other, "news.txt", "main moved", "feat: main moved on");
  git(other, "push", "-q", "origin", "main");
  // No identity for the merge commit, and none guessed: git refuses to commit it.
  git(shop(home), "config", "--unset", "user.name");
  git(shop(home), "config", "--unset", "user.email");
  git(shop(home), "config", "user.useConfigOnly", "true");
  const bare = Object.fromEntries(Object.entries(gitEnv).filter(([key]) => !/^(GIT_AUTHOR|GIT_COMMITTER|GIT_CONFIG|XDG_CONFIG_HOME$|EMAIL$)/.test(key)));
  const result = spawnSync(process.execPath, [loop, "--once", "shop"], { encoding: "utf8", timeout: 60_000, env: { ...bare, DIRECTOR_TEST_FREE_BYTES: String(100 * 2 ** 30), HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}`, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" } });
  assert.match(result.stdout, /a: can't merge main into feat\/a/);
  assert.equal(taskState(home, "a"), undefined, "not started");
  assert.equal(sessionCount(home), 0);
  assert.equal(git(shop(home), "rev-parse", "feat/a"), earlier, "the branch as it was");
  assert.equal(git(shop(home), "status", "--porcelain"), "", "nothing left half merged");
});

test("DIR-S5 (review): a session leaving main's merge with conflicts unresolved: aborted, never committed; the retry is told again", () => {
  const home = makeHome("main-half", { roadmap: "- a: First\n", modes: ["merge-half", "sleep"] });
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "-c", "feat/a");
  commitFile(other, "README.md", "the branch's readme\n", "feat: branch readme");
  git(other, "push", "-q", "origin", "feat/a");
  const tip = git(other, "rev-parse", "HEAD");
  git(other, "switch", "-q", "main");
  commitFile(other, "README.md", "main's readme\n", "docs: main readme");
  git(other, "push", "-q", "origin", "main");
  step(home);
  waitFor(() => existsSync(join(home, "interrupted")), "the half merge");
  // Steps until the attempt is settled (the stub may still be exiting), keeping what they said.
  let said = "";
  for (let index = 0; index < 20 && taskState(home, "a").state === "running"; index += 1) {
    said += step(home).stdout;
    if (taskState(home, "a").state === "running") spawnSync("sleep", ["0.2"]);
  }
  assert.match(said, /a: its session left a merge with unresolved conflicts: aborted/);
  assert.doesNotMatch(git(shop(home), "log", "--format=%s", "feat/a"), /unfinished work/, "nothing committed");
  assert.doesNotMatch(readFileSync(join(shop(home), "README.md"), "utf8"), /<<<<<<<|>>>>>>>/);
  step(home);
  assert.equal(git(shop(home), "rev-parse", "feat/a"), tip);
  assert.match(calls(home).at(-1), /conflicts/, "the retry is told of the conflict again");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

// DIR-S6: concurrent tasks (DIR-R6, DIR-D21).
const worktree = (home, id) => join(home, "shop-tasks", id);
const seen = (home) => (existsSync(join(home, "sessions.seen")) ? readFileSync(join(home, "sessions.seen"), "utf8").split("\n").filter(Boolean) : []);
/** Waits until the sleeping stub sessions of these ids have written their half files (their trap is set). */
const waitHalf = (home, ids, place = (id) => worktree(home, id)) => {
  waitFor(() => ids.every((id) => existsSync(join(place(id), `half-${id}.txt`))), `the sessions of ${ids.join(", ")}`);
  waitFor(() => seen(home).length >= ids.length, "their lines in sessions.seen");
};
const stopAll = (home) => {
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  return result;
};

test("DIR-R6: two items with apart areas run at once, each in its own worktree on its branch", () => {
  const home = makeHome("conc-two", { roadmap: "- a: First\n  - areas: src/a\n- b: Second\n  - areas: src/b\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  step(home);
  waitHalf(home, ["a", "b"]);
  assert.equal(taskState(home, "a").state, "running");
  assert.equal(taskState(home, "b").state, "running");
  assert.deepEqual(seen(home), [`a feat/a feat/a ${worktree(home, "a")}`, `b feat/b feat/b ${worktree(home, "b")}`]);
  assert.equal(taskState(home, "a").attempts[0].checkout, worktree(home, "a"));
  assert.equal(git(shop(home), "branch", "--show-current"), "main", "the checkout is left alone");
  stopAll(home);
  assert.equal(taskState(home, "a").state, "waiting");
  assert.equal(taskState(home, "b").state, "waiting");
  for (const id of ["a", "b"]) {
    assert.equal(git(shop(home), "log", "-1", "--format=%B", `feat/${id}`), keptWork(id, "stopped"), "leftovers committed in its worktree");
    assert.equal(existsSync(worktree(home, id)), false, "a clean worktree removed once its attempt ended");
  }
});

test("DIR-R6: the maximum holds: a third item waits while two run", () => {
  const home = makeHome("conc-max", { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  step(home);
  step(home);
  waitHalf(home, ["a", "b"]);
  assert.equal(taskState(home, "c"), undefined);
  assert.equal(sessionCount(home), 2);
  stopAll(home);
});

test("DIR-R6: an item overlapping a running one waits; a later one apart starts in its place", () => {
  const home = makeHome("conc-overlap", { roadmap: "- a: A\n  - areas: src\n- b: B\n  - areas: src/api\n- c: C\n  - areas: docs\n", modes: ["sleep"], settings: { maxConcurrentTasks: 3 } });
  step(home);
  step(home);
  const result = step(home);
  assert.equal(taskState(home, "b"), undefined, "b overlaps a");
  assert.equal(taskState(home, "c").state, "running");
  assert.match(result.stdout, /1 waiting for a running task's areas/);
  waitHalf(home, ["a", "c"]);
  stopAll(home);
});

test("DIR-D21: an item without areas runs alone", () => {
  const home = makeHome("conc-noareas", { roadmap: "- a: A\n- b: B\n  - areas: docs\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  step(home);
  assert.equal(taskState(home, "a").state, "running");
  assert.equal(taskState(home, "b"), undefined);
  waitHalf(home, ["a"]);
  stopAll(home);
});

test("DIR-R6: concurrent tasks done: each checked, pushed from its worktree, the worktree removed", () => {
  const home = makeHome("conc-done", { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n", modes: ["done"], settings: { maxConcurrentTasks: 2, fullCheckCommand: 'echo "$PWD $(git branch --show-current)" >> "$HOME/checked"' } });
  step(home);
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.equal(settle(home, "b").state, "done");
  assert.deepEqual(mailboxBranches(home).sort(), ["feat/a", "feat/b", "main"]);
  assert.equal(existsSync(worktree(home, "a")) || existsSync(worktree(home, "b")), false);
  assert.match(git(join(home, "mailbox.git"), "log", "-1", "--format=%s", "feat/b"), /^docs: report of b$/);
  const checked = readFileSync(join(home, "checked"), "utf8").split("\n").filter(Boolean).sort();
  assert.equal(checked.length, 2);
  for (const line of checked) {
    const [where, branch] = line.split(" ");
    assert.notEqual(where, worktree(home, "a"));
    assert.notEqual(where, worktree(home, "b"));
    assert.equal(branch ?? "", "", "each check in a clean copy of the tip: detached, not on the session's branch");
    assert.equal(existsSync(where), false, "the clean copy is removed");
  }
});

test("CHK-R4: the full check runs in a clean copy of the tip: a file only the session's checkout has is absent, and the copy is removed, pass or fail", () => {
  for (const [name, command, state] of [["copy-pass", 'test ! -e leftover.txt && test -f work-a.txt && pwd > "$HOME/copy-path"', "done"], ["copy-fail", 'pwd > "$HOME/copy-path"; test -e leftover.txt', "waiting"]]) {
    const home = makeHome(name, { roadmap: "- a: First\n", settings: { fullCheckCommand: command, maxAttempts: 2 } });
    step(home);
    assert.equal(settle(home, "a").state, state, name);
    const copy = readFileSync(join(home, "copy-path"), "utf8").trim();
    assert.equal(existsSync(copy), false, "the copy is removed");
    assert.doesNotMatch(git(shop(home), "worktree", "list"), /nbs-full-check/, "its record is pruned");
  }
});

const helper = join(dirname(loop), "director-full-check.mjs");
const COUNTED = 'echo run >> "$HOME/full-runs"';
const fullRuns = (home) => readFileSync(join(home, "full-runs"), "utf8").split("\n").filter(Boolean).length;
/** A home whose session ends by running the full check through the helper, then `after` (shell; $PASS: its record's path). */
const reuseHome = (name, { after = "", settings = {} } = {}) => {
  const home = makeHome(name, { roadmap: "- a: First\n", settings: { fullCheckCommand: COUNTED, ...settings } });
  writeFileSync(join(home, "final.sh"), `"${process.execPath}" "${helper}"\nPASS="$HOME/director/shop/check-passes/$(git rev-parse HEAD).json"\n${after}\n`);
  return home;
};

test("CHK-D6: a full check the session passed through the helper on the tip isn't run again: the log and the checks record say so", () => {
  const home = reuseHome("reuse");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.equal(fullRuns(home), 1, "the session's run only");
  assert.ok(taskCalls(home)[0].includes("`nbs-director full-check`"), "the task's prompt names the helper");
  const tip = git(join(home, "mailbox.git"), "rev-parse", "feat/a");
  const record = JSON.parse(readFileSync(join(folder(home), "checks", "feat", "a.json"), "utf8"));
  assert.deepEqual([record.sha, record.result, record.level], [tip, "pass", "full"]);
  const pass = JSON.parse(readFileSync(join(folder(home), "check-passes", `${tip}.json`), "utf8"));
  assert.equal(record.note, `full check: reused the pass of ${pass.at}`);
  assert.ok(readFileSync(record.log, "utf8").includes(record.note), "the check's log says it too");
  // The passes are scratch: never in the folder's history, never a change from outside.
  assert.equal(git(folder(home), "ls-files", "check-passes"), "");
  assert.ok(!folderLog(home).split("\n").some((line) => line.startsWith("outside:")), folderLog(home));
  // The next step finds the tip fully checked.
  step(home);
  assert.equal(fullRuns(home), 1);
});

test("CHK-D6: any other case runs the check: a commit after the pass, another command, an unreadable or old record, reuse turned off", () => {
  const cases = [
    ["reuse-moved", { after: "echo later >> docs/reports/2026-12-07-2300Z_none_a.md; git commit -qam 'docs: report of a'" }],
    ["reuse-command", { after: `printf '%s' '${JSON.stringify({ fullCheckCommand: `${COUNTED}; true` })}' > "$HOME/director/shop/settings.json"` }],
    ["reuse-unreadable", { after: 'echo "{ half" > "$PASS"' }],
    ["reuse-old", { after: `sed -i 's/"at": "[^"]*"/"at": "2026-01-01T00:00:00.000Z"/' "$PASS"` }],
    ["reuse-off", { settings: { reuseFullCheck: false } }],
  ];
  for (const [name, options] of cases) {
    const home = reuseHome(name, options);
    step(home);
    assert.equal(settle(home, "a").state, "done", name);
    assert.equal(fullRuns(home), 2, `${name}: the session's run, then the loop's`);
    assert.equal(JSON.parse(readFileSync(join(folder(home), "checks", "feat", "a.json"), "utf8")).note, undefined, name);
  }
});

test("CHK-D6: at a delivery, passes older than a day are removed; a recent one and any other file stay", () => {
  const home = reuseHome("reuse-prune");
  const passes = join(folder(home), "check-passes");
  mkdirSync(passes);
  const names = { old: `${"a".repeat(40)}.json`, recent: `${"b".repeat(40)}.json`, other: "notes.md" };
  for (const name of Object.values(names)) writeFileSync(join(passes, name), "{}\n");
  const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
  for (const name of [names.old, names.other]) utimesSync(join(passes, name), twoDaysAgo, twoDaysAgo);
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const left = readdirSync(passes);
  assert.deepEqual([names.old, names.recent, names.other].map((name) => left.includes(name)), [false, true, true]);
});

test("CHK-R4: a copy that can't be made (the temporary folder unusable) fails the attempt with the reason; the loop keeps running", () => {
  const home = makeHome("copy-notmp", { roadmap: "- a: First\n", settings: { fullCheckCommand: "true", maxAttempts: 1 } });
  writeFileSync(join(home, "tmpdir"), "a file, not a folder\n");
  step(home);
  const task = settle(home, "a");
  assert.notEqual(task.state, "done");
  assert.match(JSON.stringify(task), /clean copy .* could not be made/);
});

test("DIR-D21: the branch checked out in the checkout (an earlier run at 1): a clean checkout detached, the worktree made", () => {
  const home = makeHome("conc-checkedout", { roadmap: "- a: A\n  - areas: a\n", modes: ["silent", "sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", maxConcurrentTasks: 2 }));
  writeProof(home, 2);
  step(home);
  waitFor(() => existsSync(join(worktree(home, "a"), "half-a.txt")) && seen(home).length === 2, "the second session");
  assert.equal(taskState(home, "a").state, "running");
  assert.equal(seen(home).at(-1), `a feat/a feat/a ${worktree(home, "a")}`);
  assert.equal(git(shop(home), "branch", "--show-current"), "", "detached");
  stopAll(home);
});

test("DIR-D21: a dirty worktree left from an earlier attempt: said, the task doesn't start", () => {
  const home = makeHome("conc-dirty", { roadmap: "- a: A\n  - areas: a\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  git(shop(home), "worktree", "add", "-q", "-b", "feat/a", worktree(home, "a"), "origin/main");
  writeFileSync(join(worktree(home, "a"), "stray.txt"), "left by hand");
  const result = step(home);
  assert.match(result.stdout, /a: .*shop-tasks\/a.*(uncommitted|dirty)/);
  assert.equal(taskState(home, "a"), undefined);
  assert.ok(existsSync(join(worktree(home, "a"), "stray.txt")), "nothing lost");
});

test("DIR-D21: a worktree whose session left the branch with commits no branch has is kept, said with its commit; the next attempts start beside it", () => {
  const home = makeHome("conc-stray", { roadmap: "- a: A\n  - areas: a\n", modes: ["leaves", "leaves", "sleep"], settings: { maxConcurrentTasks: 2, maxAttempts: 5 } });
  const places = [worktree(home, "a"), worktree(home, "a.2"), worktree(home, "a.3")];
  const headOf = (place) => git(place, "rev-parse", "HEAD");
  const saysKept = (result, place) => result.stdout.split("\n").some((line) => line.startsWith("a: ") && line.includes(`${place} is kept`) && line.includes(headOf(place).slice(0, 12)));
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  const first = headOf(places[0]);
  const second = step(home);
  assert.equal(headOf(places[0]), first, "its commit is still there");
  assert.ok(saysKept(second, places[0]), second.stdout);
  assert.equal(taskState(home, "a").attempts[1].checkout, places[1]);
  assert.equal(settle(home, "a").state, "waiting");
  const beside = headOf(places[1]);
  const third = step(home);
  assert.ok(saysKept(third, places[0]) && saysKept(third, places[1]), third.stdout);
  waitHalf(home, ["a"], () => places[2]);
  assert.equal(seen(home).at(-1), `a feat/a feat/a ${places[2]}`);
  stopAll(home);
  assert.deepEqual([headOf(places[0]), headOf(places[1])], [first, beside], "both commits are still there");
  assert.equal(existsSync(places[2]), false, "the one on its branch is removed at its attempt's end, as before");
});

test("DIR-D21: a clean worktree left off the task's branch, its commit on another branch, is removed and its folder used again", () => {
  for (const name of ["local", "mailbox"]) {
    const home = makeHome(`conc-safe-${name}`, { roadmap: "- a: A\n  - areas: a\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
    git(shop(home), "worktree", "add", "-q", "--detach", worktree(home, "a"), "origin/main");
    commitFile(worktree(home, "a"), "side.txt", "side\n", "feat: side");
    commitFile(worktree(home, "a"), "later.txt", "later\n", "feat: later on side");
    const side = git(worktree(home, "a"), "rev-parse", "HEAD");
    if (name === "local") git(shop(home), "branch", "side", side);
    else git(shop(home), "push", "-q", "origin", `${side}:refs/heads/side`);
    // Behind the branch's tip: reachable from it, not at it.
    git(worktree(home, "a"), "reset", "-q", "--hard", "HEAD~1");
    const result = step(home);
    assert.doesNotMatch(result.stdout, /is kept/, name);
    assert.equal(taskState(home, "a").attempts[0].checkout, worktree(home, "a"), name);
    waitHalf(home, ["a"]);
    stopAll(home);
  }
});

test("DIR-D21: a clean worktree left beside, on the task's branch, is removed: it would hold the branch", () => {
  const home = makeHome("conc-beside", { roadmap: "- a: A\n  - areas: a\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  // a.3, not a.2: the ones before it were put away by hand.
  git(shop(home), "worktree", "add", "-q", "-b", "feat/a", worktree(home, "a.3"), "origin/main");
  step(home);
  assert.equal(taskState(home, "a")?.attempts[0].checkout, worktree(home, "a"));
  waitHalf(home, ["a"]);
  assert.equal(existsSync(worktree(home, "a.3")), false);
  stopAll(home);
});

test("DIR-D21: a worktree off the branch with a commit of its own and uncommitted changes: said, the task doesn't start", () => {
  const home = makeHome("conc-stray-dirty", { roadmap: "- a: A\n  - areas: a\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  git(shop(home), "worktree", "add", "-q", "--detach", worktree(home, "a"), "origin/main");
  commitFile(worktree(home, "a"), "stray.txt", "only in this worktree\n", "feat: stray");
  writeFileSync(join(worktree(home, "a"), "open.txt"), "not committed");
  const result = step(home);
  assert.match(result.stdout, /a: .*shop-tasks\/a has uncommitted changes/);
  assert.equal(taskState(home, "a"), undefined);
  assert.ok(existsSync(join(worktree(home, "a"), "open.txt")), "nothing lost");
});

test("DIR-R6: with the maximum at 1 (the default), a task still runs in the checkout and nothing starts beside it", () => {
  const home = makeHome("conc-one", { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n", modes: ["sleep"] });
  step(home);
  step(home);
  waitHalf(home, ["a"], () => shop(home));
  assert.equal(taskState(home, "b"), undefined);
  assert.equal(seen(home)[0], `a feat/a feat/a ${shop(home)}`);
  assert.equal("checkout" in taskState(home, "a").attempts[0], false);
  stopAll(home);
});

test("DIR-R6, DIR-R2: the quota gate is asked before each start, also beside a running task", () => {
  const home = makeHome("conc-gate", { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  waitHalf(home, ["a"]);
  // The quota rises while a runs: its session says so, where the gate reads it (the newest session files).
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const running = readdirSync(sessions).filter((name) => name.endsWith("-a.jsonl")).sort().at(-1);
  appendFileSync(join(sessions, running), `${event("allowed", 0.95)}\n`);
  const result = step(home);
  assert.match(result.stdout, /b waits for the quota gate/);
  assert.equal(taskState(home, "b"), undefined);
  assert.equal(sessionCount(home), 1);
  stopAll(home);
});

test("DIR-R5, DIR-R6: no fill beside a running task, even with keepGoing and room for more", () => {
  const home = makeHome("conc-fill", { roadmap: "- a: A\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2, keepGoing: true }, fills: ["fill"] });
  step(home);
  waitHalf(home, ["a"]);
  const result = step(home);
  step(home);
  assert.match(result.stdout, /nothing left: .*1 running/);
  assert.equal(fillCount(home), 0);
  assert.ok(!seen(home).some((line) => line.startsWith("fill ")));
  stopAll(home);
});

test("DIR-D21: the branch checked out in a dirty checkout: said, the task doesn't start, nothing touched", () => {
  const home = makeHome("conc-dirtycheckout", { roadmap: "- a: A\n  - areas: a\n", modes: ["silent", "sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  writeFileSync(join(shop(home), "mine.txt"), "the user's");
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", maxConcurrentTasks: 2 }));
  writeProof(home, 2);
  const result = step(home);
  assert.match(result.stdout, /a: feat\/a is checked out in .*uncommitted/);
  assert.equal(taskState(home, "a").state, "waiting");
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  assert.ok(existsSync(join(shop(home), "mine.txt")));
});

// DIR-S6 review round 1.
test("DIR-S6 (review): no fill beside a running task whose item left the roadmap", () => {
  const home = makeHome("conc-fillgone", { roadmap: "- a: A\n  - areas: a\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2, keepGoing: true }, fills: ["fill"] });
  step(home);
  waitHalf(home, ["a"]);
  writeFileSync(join(folder(home), "roadmap.md"), "- b: B\n  - areas: b\n");
  writeFileSync(join(folder(home), "tasks", "b.json"), JSON.stringify({ id: "b", branch: "feat/b", state: "done", attempts: [] }));
  step(home);
  step(home);
  assert.equal(fillCount(home), 0);
  stopAll(home);
});

test("DIR-S6 (review): a worktree removed by hand while its attempt runs: the attempt fails, the loop goes on", () => {
  const home = makeHome("conc-gone", { roadmap: "- a: A\n  - areas: a\n", modes: ["done-noreview", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  waitFor(() => existsSync(join(home, "sessions.seen")), "the session");
  waitFor(() => existsSync(join(folder(home), "tasks", "a.outcome.json")), "its answer");
  rmSync(worktree(home, "a"), { recursive: true, force: true });
  const result = step(home);
  assert.equal(result.status, 0);
  assert.equal(taskState(home, "a").attempts[0].result, "failed");
  assert.match(taskState(home, "a").attempts[0].reason, /worktree .* is gone/);
});

test("DIR-S6 (review): the checkout is never detached under a task running in it", () => {
  const home = makeHome("conc-nodetach", { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n  - branch: feat/a\n", modes: ["sleep"] });
  step(home);
  waitHalf(home, ["a"], () => shop(home));
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", maxConcurrentTasks: 2 }));
  writeProof(home, 2);
  // The session's half file is in the checkout: committed by hand, as a session would between its steps.
  git(shop(home), "add", ".");
  git(shop(home), "commit", "-qm", "wip");
  const result = step(home);
  assert.match(result.stdout, /b: feat\/a is checked out in .*where a runs/);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a", "not detached");
  assert.equal(taskState(home, "b"), undefined);
  stopAll(home);
});

test("AGC-R9: the models and efforts of settings.json reach the task and fill sessions", () => {
  const home = makeHome("roles", { roadmap: "- a: First\n", settings: { keepGoing: true, taskModel: "fable", taskEffort: "low", directorModel: "claude-opus-5-5", directorEffort: "max" }, fills: ["fill"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  settleFill(home);
  assert.ok(taskCalls(home).find((call) => call.includes("First")).includes("\n--model\nfable\n--effort\nlow\n"));
  assert.ok(fillCalls(home)[0].includes("\n--model\nclaude-opus-5-5\n--effort\nmax\n"));
});

// FLW-S2: done branches follow their base (FLW-R3, R4, R6).
const mailboxTip = (home, branch) => git(join(home, "mailbox.git"), "rev-parse", branch);
const isAncestor = (home, ancestor, branch) => spawnSync("git", ["merge-base", "--is-ancestor", ancestor, branch], { cwd: join(home, "mailbox.git") }).status === 0;
const moveMain = (home, file, text) => {
  const other = existsSync(join(home, "other")) ? join(home, "other") : otherClone(home, "other");
  git(other, "switch", "-q", "main");
  git(other, "pull", "-q", "--no-rebase", "origin", "main");
  commitFile(other, file, text, `feat: main gets ${file}`);
  git(other, "push", "-q", "origin", "main");
};
const checksRan = (home) => (existsSync(join(home, "checks.ran")) ? readFileSync(join(home, "checks.ran"), "utf8").split("\n").filter(Boolean) : []);
const RECORD_CHECK = 'git rev-parse HEAD >> "$HOME/checks.ran"';
// FLW-S3: the upkeep sessions seen by the stub (one line each), their calls, and the steps until one ends.
const upkeepSeen = (home) => (existsSync(join(home, "upkeeps.seen")) ? readFileSync(join(home, "upkeeps.seen"), "utf8").split("\n").filter(Boolean) : []);
const upkeepCalls = (home) => readFileSync(join(home, "claude.calls"), "utf8").split("--- end of call ---\n").filter((call) => call.includes("upkeep session"));
const settleUpkeep = (home, id) => {
  for (let index = 0; index < 20; index += 1) {
    spawnSync("sleep", ["0.2"]);
    const result = step(home);
    if (taskState(home, id).upkeep?.state !== "running") return result;
  }
  assert.fail(`${id}'s upkeep session still running`);
};

test("ROL-R8, FLW-R4: a check that leaves the corrector's worktree on a local branch, then fails, moves no local branch", () => {
  const home = makeHome("follow-check-switches", { roadmap: "- a: First\n", settings: { checkCommand: "! test -f news.txt || { git switch -q main; exit 1; }" } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const local = git(shop(home), "rev-parse", "refs/heads/main");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(taskState(home, "a").upkeep?.failure.kind, "check");
  assert.equal(git(shop(home), "rev-parse", "refs/heads/main"), local);
  stopAll(home);
});

test("ROL-R8, FLW-R4: a check that removes the corrector's worktree from git undoes nothing in a repository above it", () => {
  const home = makeHome("follow-check-removes-git", { roadmap: "- a: First\n", settings: { checkCommand: "! test -f news.txt || { rm .git; exit 1; }" } });
  git(home, "init", "-q");
  commitFile(home, "mine.txt", "committed\n", "feat: a home under git");
  writeFileSync(join(home, "mine.txt"), "not committed\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(taskState(home, "a").upkeep?.failure.kind, "check");
  assert.equal(readFileSync(join(home, "mine.txt"), "utf8"), "not committed\n");
  stopAll(home);
});

test("FLW-R4: a refresh pushed whose end was lost (a loop killed, a connection cut) is recorded at the next step; a full pass already written for that tip stays", () => {
  const home = makeHome("follow-lost", { roadmap: "- a: First\n" });
  step(home);
  const before = settle(home, "a");
  const taskPath = join(folder(home), "tasks", "a.json");
  const recordPath = join(folder(home), "checks", "feat", "a.json");
  const recordBefore = readFileSync(recordPath, "utf8");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const tip = mailboxTip(home, "feat/a");
  assert.equal(JSON.parse(readFileSync(recordPath, "utf8")).level, "full", "its stack's check ran");
  const settingsPath = join(folder(home), "settings.json");
  // No stack check from here: the record is what the step itself wrote.
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, "utf8")), fullCheckCommand: null }));
  const recorded = () => {
    const { sha, level } = JSON.parse(readFileSync(recordPath, "utf8"));
    return [sha, level];
  };
  const lose = () => writeFileSync(taskPath, JSON.stringify(before));
  lose();
  step(home);
  assert.deepEqual([taskState(home, "a").tip, taskState(home, "a").workTip], [tip, before.tip]);
  assert.deepEqual(recorded(), [tip, "full"]);
  lose();
  writeFileSync(recordPath, recordBefore);
  step(home);
  assert.equal(taskState(home, "a").tip, tip);
  assert.deepEqual(recorded(), [tip, "light"], "its records too");
  // Someone's own commit is no refresh of the loop's.
  pushByHand(home, "feat/a", "foreign.txt", "by hand\n");
  step(home);
  assert.equal(taskState(home, "a").tip, tip);
});

test("FLW-R4: a done branch, main moved on: main merged in, checked, pushed with its records, no model; the checkout as it was", () => {
  const home = makeHome("follow-clean", { roadmap: "- a: First\n", settings: { checkCommand: RECORD_CHECK } });
  step(home);
  const before = settle(home, "a");
  assert.equal(before.state, "done");
  moveMain(home, "news.txt", "main moved\n");
  const branchBefore = git(shop(home), "branch", "--show-current");
  const result = step(home);
  assert.match(result.stdout, /a: main merged into feat\/a, checked and pushed/);
  const tip = mailboxTip(home, "feat/a");
  assert.notEqual(tip, before.tip);
  assert.ok(isAncestor(home, "main", "feat/a"), "main is in the branch");
  assert.ok(isAncestor(home, before.tip, "feat/a"), "the branch's work kept");
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%s", "feat/a"), "Merge branch 'main' into feat/a");
  const task = taskState(home, "a");
  assert.equal(task.state, "done");
  assert.equal(task.tip, tip);
  assert.equal(task.base, "main");
  assert.ok(task.followedAt);
  assert.equal(checksRan(home).at(-1), tip, "the check ran on the merged tip");
  assert.equal(JSON.parse(readFileSync(join(folder(home), "checks", "feat", "a.json"), "utf8")).sha, tip);
  assert.match(readFileSync(join(folder(home), "reviews", "a.md"), "utf8"), /^Stack: 1 of 1 on feat\/a, base main$/m);
  assert.equal(git(shop(home), "branch", "--show-current"), branchBefore, "the checkout is where it was");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  assert.equal(sessionCount(home), 1, "no session for a clean refresh");
  // Nothing moved since: nothing done.
  const runs = checksRan(home).length;
  step(home);
  assert.equal(mailboxTip(home, "feat/a"), tip);
  assert.equal(checksRan(home).length, runs, "no check for a branch already following");
});

test("FLW-R4: a stack follows bases first: the lower branch gets main, the upper one gets the lower one's new tip", () => {
  const home = makeHome("follow-stack", { roadmap: "- a: First\n- b: Second\n  - after: a\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.ok(isAncestor(home, "main", "feat/a"));
  assert.ok(isAncestor(home, "feat/a", "feat/b"), "b has a's new tip");
  assert.ok(isAncestor(home, "main", "feat/b"));
  assert.match(result.stdout, /a: main merged into feat\/a[^]*b: feat\/a merged into feat\/b/, "bases first");
  assert.equal(taskState(home, "b").base, "feat/a");
  assert.equal(taskState(home, "b").tip, mailboxTip(home, "feat/b"));
  assert.match(readFileSync(join(folder(home), "reviews", "b.md"), "utf8"), /^Stack: 2 of 2 on feat\/a, base feat\/a$/m);
});

const FULL_RECORD = 'echo "full $(git rev-parse HEAD)" >> "$HOME/checks.ran"';
const LIGHT_RECORD = 'echo "light $(git rev-parse HEAD)" >> "$HOME/checks.ran"';
const checksRecordOf = (home, name) => JSON.parse(readFileSync(join(folder(home), "checks", "feat", `${name}.json`), "utf8"));

/** Each of these items done in turn, in their roadmap's order. */
const buildAll = (home, ids) => {
  for (const id of ids) {
    step(home);
    assert.equal(settle(home, id).state, "done", id);
  }
};
/** A branch's checks record, for its tip in the mailbox: [level, result, note]. */
const verdictOf = (home, name) => {
  const { sha, level, result, note } = checksRecordOf(home, name);
  assert.equal(sha, mailboxTip(home, `feat/${name}`), `${name}: its own tip`);
  return [level, result, note];
};
const fullChecksRan = (home) => checksRan(home).filter((line) => line.startsWith("full "));
const directorStatus = (home) => JSON.parse(readFileSync(join(folder(home), "status.json"), "utf8"));
const STACK_OF_TWO = "- a: First\n- b: Second\n  - after: a\n";

test("CHK-R6, CHK-D8: a refreshed stack gets the light check on each branch, then one full check, on its top: a pass for every branch at its own tip", () => {
  const home = makeHome("full-after-refresh", { roadmap: STACK_OF_TWO, settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "b"]);
  assert.equal(checksRecordOf(home, "a").level, "full", "a task's push is checked with the full command");
  moveMain(home, "news.txt", "main moved\n");
  writeFileSync(join(home, "checks.ran"), "");
  step(home);
  const [aTip, bTip] = ["feat/a", "feat/b"].map((branch) => mailboxTip(home, branch));
  assert.deepEqual(checksRan(home), [`light ${aTip}`, `light ${bTip}`, `full ${bTip}`]);
  assert.deepEqual(verdictOf(home, "b"), ["full", "pass", undefined]);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", "full check: passed through feat/b"]);
  assert.equal(checksRecordOf(home, "a").log, checksRecordOf(home, "b").log, "the log of the run that says so");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  step(home);
  assert.equal(checksRan(home).length, 3, "nothing left to check: nothing runs");
  assert.equal(mailboxTip(home, "feat/b"), bTip, "a full check pushes nothing");
});

test("CHK-D8: a stack's top that fails is traced by halves, one run a step: a pass below the lowest failure, failures from it up, the one not run included, each at its own tip", () => {
  const home = makeHome("stack-traced", {
    roadmap: "- a: First\n- b: Second\n  - after: a\n- c: Third\n  - after: b\n- d: Fourth\n  - after: c\n- e: Fifth\n  - after: d\n",
    // With main's news, the branches holding b's work fail.
    settings: { checkCommand: "true", fullCheckCommand: `${FULL_RECORD}; ! { test -f news.txt && test -f work-b.txt; }`, fullCheckRuns: 1, slicesPerTurn: 9 },
  });
  buildAll(home, ["a", "b", "c", "d"]);
  moveMain(home, "news.txt", "main moved\n");
  writeFileSync(join(home, "checks.ran"), "");
  step(home);
  assert.deepEqual(fullChecksRan(home), [`full ${mailboxTip(home, "feat/d")}`], "the top alone in this step");
  step(home);
  const located = step(home);
  assert.deepEqual(fullChecksRan(home), ["d", "b", "a"].map((name) => `full ${mailboxTip(home, `feat/${name}`)}`));
  assert.match(located.stdout, /feat\/b is the lowest branch of its stack that fails the full check/);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined]);
  for (const name of ["b", "d"]) assert.deepEqual(verdictOf(home, name), ["full", "fail", undefined], name);
  assert.deepEqual(verdictOf(home, "c"), ["full", "fail", "full check: not run: feat/b, below it, fails"]);
  step(home);
  assert.equal(fullChecksRan(home).length, 3, "located: nothing runs again");
  assert.equal(taskState(home, "e"), undefined, "a branch that fails is no base for a new item");
  assert.deepEqual(directorStatus(home).fullChecks.map(({ branch, check }) => [branch, check]), [["feat/b", "failed"], ["feat/c", "failed"], ["feat/d", "failed"]]);
});

test("CHK-D8: an item that can start goes before the check of another chain's stack; main moving again meanwhile, only the last tip is checked", () => {
  const home = makeHome("stack-waits", { roadmap: "- a: First\n- y1: Other\n- y2: Next\n  - after: y1\n", settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "y1"]);
  // main moves by y1's merge: a is refreshed, and y2 can start in the chain the loop is on.
  mergeInMailbox(home, "feat/y1");
  writeFileSync(join(home, "checks.ran"), "");
  step(home);
  assert.equal(taskState(home, "y2").state, "running");
  const between = mailboxTip(home, "feat/a");
  assert.deepEqual(checksRan(home), [`light ${between}`], "no full check before y2 starts");
  assert.deepEqual(verdictOf(home, "a"), ["light", "pass", "full check: not run since the refresh"]);
  assert.deepEqual(directorStatus(home).fullChecks, [{ branch: "feat/a", tip: between, check: "not run since the refresh" }], "said in the status, kept by the quota gate");
  assert.equal(settle(home, "y2").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  step(home);
  const last = mailboxTip(home, "feat/a");
  assert.notEqual(last, between);
  const ran = fullChecksRan(home);
  assert.ok(ran.includes(`full ${last}`), "nothing can start: checked");
  assert.ok(!ran.includes(`full ${between}`), "never the tip in between");
  step(home);
  assert.equal(directorStatus(home).fullChecks, undefined, "nothing left to say");
});

test("CHK-D8: leaving a chain, its stack is checked first; the item that waited for it then starts from the checked branch", () => {
  const home = makeHome("stack-leaving", { roadmap: `${STACK_OF_TWO}- z: Other\n`, settings: { checkCommand: "true", fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const aTip = mailboxTip(home, "feat/a");
  assert.equal(fullChecksRan(home).at(-1), `full ${aTip}`);
  assert.deepEqual([taskState(home, "b"), taskState(home, "z")], [undefined, undefined], "the check takes the step");
  step(home);
  assert.equal(taskState(home, "b").state, "running");
  assert.equal(git(shop(home), "merge-base", "feat/b", aTip), aTip);
  settle(home, "b");
});

test("CHK-D8, REV-R5: a chain whose turn has come and that waits only for its check has it when another chain is left", () => {
  const home = makeHome("stack-turn", { roadmap: "- w: First\n- x1: Second\n- x2: Third\n  - after: x1\n- y: Fourth\n", settings: { checkCommand: "true", fullCheckCommand: FULL_RECORD, slicesPerTurn: 1 } });
  buildAll(home, ["w", "x1", "y"]);
  // y was the last chain; one more item for its chain's turn to end on.
  writeFileSync(join(folder(home), "roadmap.md"), "- w: First\n- x1: Second\n- x2: Third\n  - after: x1\n- y: Fourth\n- z: Fifth\n");
  moveMain(home, "news.txt", "main moved\n");
  writeFileSync(join(home, "checks.ran"), "");
  step(home);
  assert.deepEqual(fullChecksRan(home), [`full ${mailboxTip(home, "feat/y")}`], "the chain left; z, whose turn it is, waits for it");
  step(home);
  assert.equal(taskState(home, "z").state, "running", "x's turn comes after z's: not checked yet");
  assert.equal(settle(home, "z").state, "done");
  writeFileSync(join(folder(home), "roadmap.md"), "- w: First\n- w2: Apart\n- x1: Second\n- x2: Third\n  - after: x1\n- v: Last\n- y: Fourth\n- z: Fifth\n");
  step(home);
  assert.equal(taskState(home, "w2").state, "running");
  assert.equal(settle(home, "w2").state, "done");
  step(home);
  assert.equal(fullChecksRan(home).at(-1), `full ${mailboxTip(home, "feat/x1")}`, "x's turn, before v, which could start");
  assert.equal(taskState(home, "v"), undefined);
  step(home);
  assert.equal(taskState(home, "x2").state, "running");
  settle(home, "x2");
});

test("CHK-D8: a check its environment stops (75) holds nothing but what stacks on the branch: another item starts", () => {
  const home = makeHome("stack-env", { roadmap: `${STACK_OF_TWO}- z: Other\n`, settings: { checkCommand: "true", fullCheckCommand: "test ! -f news.txt || exit 75" } });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: its full check could not be judged, tried again later/);
  assert.equal(taskState(home, "b"), undefined);
  assert.equal(taskState(home, "z")?.state, "running");
  settle(home, "z");
});

test("CHK-D8: while the quota holds the next item, the stacks are checked", () => {
  const home = makeHome("stack-quota", { roadmap: "- a: First\n- y1: Other\n- y2: Next\n  - after: y1\n", settings: { checkCommand: "true", fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "y1"]);
  mergeInMailbox(home, "feat/y1");
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  appendFileSync(join(sessions, readdirSync(sessions).filter((name) => name.endsWith("-y1.jsonl")).at(-1)), `${event("allowed", 0.95)}\n`);
  const result = step(home);
  assert.match(result.stdout, /y2 waits for the quota gate/);
  assert.equal(fullChecksRan(home).at(-1), `full ${mailboxTip(home, "feat/a")}`);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined]);
});

test("CHK-D8: a stack whose check its environment stops (75) at every step leaves the next stack checked, and the item waiting on it starts", () => {
  const home = makeHome("stack-env-two", { roadmap: "- a: First\n- x1: Second\n- x2: Third\n  - after: x1\n", settings: { checkCommand: "true", fullCheckCommand: `${FULL_RECORD}; ! { test -f news.txt && test -f work-a.txt; } || exit 75` } });
  buildAll(home, ["a", "x1"]);
  moveMain(home, "news.txt", "main moved\n");
  writeFileSync(join(home, "checks.ran"), "");
  step(home);
  assert.deepEqual(fullChecksRan(home), ["a", "x1"].map((name) => `full ${mailboxTip(home, `feat/${name}`)}`), "each once in the step");
  assert.deepEqual(verdictOf(home, "x1"), ["full", "pass", undefined]);
  step(home);
  assert.equal(taskState(home, "x2")?.state, "running");
  settle(home, "x2");
});

test("CHK-R3, CHK-D8: without a full check command, an item on a refreshed branch says the hold, not a check that can't run", () => {
  const home = makeHome("stack-no-command", { roadmap: STACK_OF_TWO, settings: { checkCommand: "true" } });
  buildAll(home, ["a"]);
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ checkCommand: "true", documentPaths: [] }));
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /nothing starts: fullCheckCommand is not set/);
  assert.equal(directorStatus(home).state, "waiting-for-checks");
});

test("CHK-D8: a check whose record can't be written holds no other item", () => {
  const home = makeHome("stack-unrecorded", { roadmap: "- a: First\n- z: Other\n", settings: { fullCheckCommand: FULL_RECORD } });
  // A file where the checks folder goes.
  writeFileSync(join(folder(home), "checks"), "not a folder\n");
  buildAll(home, ["a"]);
  const result = step(home);
  assert.match(result.stdout, /a: its checks record could not be written/);
  assert.equal(taskState(home, "z")?.state, "running");
  settle(home, "z");
});

test("CHK-D8: a dry run says the check of a stack's top, and runs none", () => {
  const home = makeHome("stack-dry", { roadmap: STACK_OF_TWO, settings: { checkCommand: "true", fullCheckCommand: 'test ! -f news.txt || { echo run >> "$HOME/checks.ran"; exit 75; }' } });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const ran = checksRan(home).length;
  const result = run(home, "--dry-run", "--once", "shop");
  assert.match(result.stdout, /\(dry run\) b: would run the full check of feat\/b/);
  assert.equal(checksRan(home).length, ran);
});

/** Whether the process whose pid the check wrote in `file` has ended (a zombie has). */
const hasEnded = (home, file) => {
  const pid = readFileSync(join(home, file), "utf8").trim();
  return !existsSync(`/proc/${pid}`) || /^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, "utf8"));
};

test("CHK-D8, FLW-R15: a branch merged while the ones before it are refreshed gets no check and no push; the full check waits for the last tips", () => {
  const mergesZ = `case "$(git log -1 --format=%s)" in *"into feat/a") [ -f work-z.txt ] || git -C "$HOME/mailbox.git" update-ref refs/heads/main feat/z;; esac`;
  const home = makeHome("merged-in-walk", { roadmap: "- a: First\n- z: Other\n", settings: { checkCommand: `${LIGHT_RECORD}; ${mergesZ}`, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "z"]);
  const zTip = mailboxTip(home, "feat/z");
  moveMain(home, "news.txt", "main moved\n");
  writeFileSync(join(home, "checks.ran"), "");
  const result = step(home);
  const between = mailboxTip(home, "feat/a");
  assert.deepEqual(checksRan(home), [`light ${between}`], "nothing on z, and no full check of a tip main has left behind");
  assert.match(result.stdout, /z: feat\/z was merged meanwhile: not refreshed/);
  assert.equal(mailboxTip(home, "feat/z"), zTip);
  step(home);
  assert.ok(taskState(home, "z").merged, "retired");
  const last = mailboxTip(home, "feat/a");
  assert.notEqual(last, between);
  assert.deepEqual(checksRan(home).slice(1), [`light ${last}`, `full ${last}`]);
});

test("CHK-D8, FLW-R15: a full check running on a branch that gets merged is ended, with all it started; nothing is recorded and the branch is retired", () => {
  const command = `[ -f news.txt ] || exit 0; echo run >> "$HOME/checks.ran"; sleep 50 & echo $! > "$HOME/sleeper.pid"; git -C "$HOME/mailbox.git" update-ref refs/heads/main feat/a; wait`;
  const home = makeHome("merged-in-check", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: command } });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  const started = Date.now();
  const result = step(home);
  assert.ok(Date.now() - started < 30_000, "not the check's 50 s");
  assert.match(result.stdout, /a: its full check is ended: feat\/a was merged meanwhile/);
  assert.ok(hasEnded(home, "sleeper.pid"), "what the check started is ended too");
  assert.doesNotMatch(git(shop(home), "worktree", "list"), /nbs-full-check/, "its copy removed");
  assert.deepEqual(verdictOf(home, "a"), ["light", "pass", "full check: not run since the refresh"]);
  step(home);
  assert.ok(taskState(home, "a").merged, "retired");
  assert.equal(checksRan(home).length, 1, "one run, never a second");
});

test("CHK-D8: a check that is ended has the time to clean up, though its shell dies at once", () => {
  const cleansUp = `trap 'sleep 1; echo cleaned > "$HOME/cleaned"; exit 0' TERM; git -C "$HOME/mailbox.git" update-ref refs/heads/main feat/a; while :; do sleep 0.1; done`;
  const home = makeHome("ended-cleanup", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: 'if [ -f news.txt ]; then sh "$HOME/runner.sh" && true; fi' } });
  writeFileSync(join(home, "runner.sh"), cleansUp);
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  assert.match(step(home).stdout, /its full check is ended/);
  assert.equal(readFileSync(join(home, "cleaned"), "utf8"), "cleaned\n");
});

test("CHK-D8: a watcher that dies says nothing of the code: no verdict, what it ran is ended, tried again later", () => {
  // A second first: the watcher tells the loop the check's process group just after starting it; dead before that, nothing could be ended.
  const command = `[ -f news.txt ] || exit 0; echo run >> "$HOME/checks.ran"; echo $$ > "$HOME/check.pid"; sleep 1; kill -KILL $PPID; sleep 50`;
  const home = makeHome("watcher-dies", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: command } });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: its full check could not be judged, tried again later: .*SIGKILL/);
  assert.equal(checksRan(home).length, 1, "no second run beside it");
  waitFor(() => hasEnded(home, "check.pid"), "the check's end");
  assert.equal(checksRecordOf(home, "a").level, "light");
});

test("CHK-D8: a check of a stack's top is ended when a branch below it is merged: what is left of the stack follows main, then is checked", () => {
  const command = `${FULL_RECORD}; [ -f news.txt ] && [ ! -f "$HOME/merged" ] || exit 0; touch "$HOME/merged"; git -C "$HOME/mailbox.git" update-ref refs/heads/main feat/a; sleep 50`;
  const home = makeHome("merged-below", { roadmap: STACK_OF_TWO, settings: { checkCommand: "true", fullCheckCommand: command } });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /b: its full check is ended: feat\/a was merged meanwhile/);
  assert.equal(checksRecordOf(home, "b").level, "light");
  step(home);
  assert.ok(taskState(home, "a").merged, "retired");
  assert.equal(taskState(home, "b").base, "main");
  assert.deepEqual(verdictOf(home, "b"), ["full", "pass", undefined]);
});

test("CHK-D8: a refreshed stack's full check past the time limit fails that tip, and nothing it started goes on", () => {
  // 0.001 hour: 3.6 s.
  const command = '[ -f news.txt ] || exit 0; echo run >> "$HOME/checks.ran"; sleep 50 & echo $! > "$HOME/sleeper.pid"; wait';
  const home = makeHome("stack-timeout", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: "true" } });
  buildAll(home, ["a"]);
  writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ checkCommand: "true", fullCheckCommand: command, taskHours: 0.001, documentPaths: [] }));
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: its full check failed: the full check failed \(timed out\)/);
  assert.ok(hasEnded(home, "sleeper.pid"));
  assert.doesNotMatch(git(shop(home), "worktree", "list"), /nbs-full-check/, "its copy removed");
  assert.deepEqual(verdictOf(home, "a").slice(0, 2), ["full", "fail"]);
  assert.equal(checksRan(home).length, 1, "no second run past the time limit");
});

test("CHK-R6: a full check that fails on a refreshed tip is recorded as a fail for that tip, said, and not run again until the tip moves", () => {
  const home = makeHome("full-after-refresh-fails", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: "test ! -f news.txt; code=$?; echo run >> \"$HOME/checks.ran\"; exit $code" } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: its full check failed: the full check failed \(exit 1\)/);
  assert.equal(checksRan(home).length, 3, "both runs in the same step");
  const record = checksRecordOf(home, "a");
  assert.deepEqual([record.result, record.level, record.sha], ["fail", "full", mailboxTip(home, "feat/a")]);
  step(home);
  assert.equal(checksRan(home).length, 3, "the task's own push, then this check and its second run (CHK-D7): nothing more for the same tip");
});

test("CHK-R6: an environment failure of the full check on a refreshed tip records nothing; it is said and tried again", () => {
  const home = makeHome("full-after-refresh-env", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: "test ! -f news.txt || { echo run >> \"$HOME/checks.ran\"; exit 75; }" } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: its full check could not be judged, tried again later/);
  assert.equal(checksRecordOf(home, "a").level, "light");
  step(home);
  assert.equal(checksRan(home).length, 2, "tried again at the next step");
});

test("FLW-R4: a branch whose base was merged follows main, its base recorded as main", () => {
  const home = makeHome("follow-base-merged", { roadmap: "- a: First\n- b: Second\n  - after: a\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  const aTip = mailboxTip(home, "feat/a");
  mergeInMailbox(home, "feat/a");
  step(home);
  assert.equal(mailboxTip(home, "feat/a"), aTip, "a merged branch is left alone");
  assert.ok(isAncestor(home, "main", "feat/b"));
  assert.equal(taskState(home, "b").base, "main");
  assert.match(readFileSync(join(folder(home), "reviews", "b.md"), "utf8"), /^Stack: 2 of 2 on feat\/a, base main$/m);
});

test("FLW-R6: a branch whose merge conflicts is marked with the reason and a question; the branch built on it waits, another goes on", () => {
  const home = makeHome("follow-conflict", { roadmap: "- a: First\n- b: Second\n  - after: a\n- c: Third\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  step(home);
  assert.equal(settle(home, "c").state, "done");
  const aTip = mailboxTip(home, "feat/a");
  const bTip = mailboxTip(home, "feat/b");
  moveMain(home, "work-a.txt", "main's own\n");
  // FLW-S3: an upkeep session first; this one ends without an answer (the stub's default).
  step(home);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: feat\/a can't follow main/);
  assert.equal(mailboxTip(home, "feat/a"), aTip, "nothing pushed");
  assert.equal(mailboxTip(home, "feat/b"), bTip, "the branch built on it isn't refreshed past it");
  assert.ok(isAncestor(home, "main", "feat/c"), "an unrelated branch follows");
  const a = taskState(home, "a");
  assert.equal(a.state, "done");
  assert.equal(a.tip, aTip);
  assert.match(a.notFollowing.reason, /work-a\.txt/);
  assert.match(a.notFollowing.question, /\?$/);
  assert.equal(taskState(home, "b").notFollowing, undefined);
  assert.equal(git(shop(home), "rev-parse", "feat/a"), aTip, "the local branch as it was");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  assert.equal(sessionCount(home), 3, "no model in S2");
  // Nothing new on either side: not tried again.
  const at = a.notFollowing.at;
  step(home);
  assert.equal(taskState(home, "a").notFollowing.at, at);
});

test("FLW-R6: a refreshed branch whose check fails is marked, nothing pushed, the local branch put back", () => {
  const home = makeHome("follow-check-fails", { roadmap: "- a: First\n", settings: { checkCommand: "test ! -f news.txt" } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const aTip = mailboxTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  // FLW-S3: an upkeep session first; this one ends without an answer (the stub's default).
  step(home);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: feat\/a can't follow main/);
  assert.equal(mailboxTip(home, "feat/a"), aTip);
  assert.match(taskState(home, "a").notFollowing.reason, /check command failed/);
  assert.equal(git(shop(home), "rev-parse", "feat/a"), aTip);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
});

test("FLW-R5: a conflicting refresh gets one upkeep session on the upkeep model, in the corrector's worktree at the merge; its resolution checked, pushed, the branch's work tip; the checkout left alone", () => {
  const home = makeHome("upkeep-conflict", { roadmap: "- a: First\n", settings: { checkCommand: RECORD_CHECK, fullCheckCommand: RECORD_CHECK, upkeepModel: "haiku", upkeepEffort: "low" } });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  step(home);
  const before = settle(home, "a");
  moveMain(home, "work-a.txt", "main's own\n");
  const branchBefore = git(shop(home), "branch", "--show-current");
  const started = step(home);
  assert.match(started.stdout, /a: main conflicts with feat\/a \(work-a\.txt\): an upkeep session resolves it/);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  const call = upkeepCalls(home)[0];
  assert.ok(call.includes("\n--model\nhaiku\n--effort\nlow\n"), "the upkeep role's model and effort");
  assert.match(call, /work-a\.txt/);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: the upkeep session resolved it: main merged into feat\/a, checked and pushed/);
  const seen = upkeepSeen(home);
  assert.equal(seen.length, 1, "one session");
  assert.equal(seen[0], `upkeep a feat/a ${before.tip} merging ${corrector(home)}`, "at the branch's tip, the merge in progress, in the corrector's worktree");
  const tip = mailboxTip(home, "feat/a");
  assert.ok(isAncestor(home, "main", "feat/a"));
  assert.ok(isAncestor(home, before.tip, "feat/a"), "the branch's work kept");
  const task = taskState(home, "a");
  assert.deepEqual([task.state, task.tip, task.workTip], ["done", tip, tip], "the resolution is work (FLW-D12)");
  assert.equal(task.upkeep, undefined);
  assert.equal(task.notFollowing, undefined);
  assert.equal(task.upkeeps.at(-1).result, "done");
  assert.equal(checksRan(home).at(-1), tip, "the check ran on what was pushed");
  assert.equal(git(shop(home), "rev-parse", "feat/a"), tip, "the local branch moved");
  assert.equal(git(shop(home), "branch", "--show-current"), branchBefore, "the checkout left alone");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  assert.equal(sessionCount(home), 1, "no task session for it");
});

test("CHK-R7: an upkeep result is checked with the full command before its push: failing, nothing is pushed and the branch is marked", () => {
  const home = makeHome("upkeep-full-fails", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: 'test ! -f "$HOME/block-full"' } });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  step(home);
  const before = settle(home, "a");
  writeFileSync(join(home, "block-full"), "");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  assert.match(upkeepCalls(home)[0], /the loop runs the same command on your branch before pushing it/);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: feat\/a can't follow main: .*after the session, the full check failed \(exit 1\)/);
  assert.equal(mailboxTip(home, "feat/a"), before.tip, "nothing pushed");
  assert.equal(checksRecordOf(home, "a").level, "full", "the record is still the task's own");
  assert.equal(checksRecordOf(home, "a").sha, before.tip);
});

/** FLW-D25: a done, main in conflict with it over one line, the default limits applied (undefined leaves the key out), and the step that starts its session. */
const smallConflict = (name, modes, settings = {}) => {
  const home = makeHome(name, { roadmap: "- a: First\n", settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD, upkeepSmallFiles: undefined, ...settings } });
  writeFileSync(join(home, "upkeep.mode"), `${modes.join("\n")}\n`);
  step(home);
  const before = settle(home, "a");
  moveMain(home, "work-a.txt", "main's own\n");
  writeFileSync(join(home, "checks.ran"), "");
  return { home, before, started: step(home) };
};

test("FLW-D25, CHK-D9: a small conflict gets one short session, the conflict in its prompt; the loop runs the light check and pushes; the stack's check is the full one", () => {
  const { home, before, started } = smallConflict("short-upkeep", ["resolve"], { upkeepModel: "haiku" });
  assert.match(started.stdout, /a: main conflicts with feat\/a \(work-a\.txt\): a short upkeep session resolves it/);
  const [call] = upkeepCalls(home);
  assert.ok(call.includes("\n--model\nhaiku\n--effort\nlow\n"), "the upkeep role's model, at low effort");
  for (const part of ["main's own", ">>>>>>>", "feat: a", "feat: main gets work-a.txt"]) assert.ok(call.includes(part), part);
  assert.equal(call.includes("checks.ran"), false, "no check command in the prompt");
  const running = taskState(home, "a").upkeep;
  assert.deepEqual([running.state, running.kind, running.size, running.minutes], ["running", "short", { files: 1, lines: 2 }, 5]);
  assert.deepEqual([directorStatus(home).upkeep.kind, directorStatus(home).upkeep.state], ["short", "running"]);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: the short upkeep session resolved it in \d+ s: main merged into feat\/a, checked and pushed/);
  const tip = mailboxTip(home, "feat/a");
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%P", "feat/a"), `${before.tip} ${mailboxTip(home, "main")}`);
  assert.deepEqual(checksRan(home), [`light ${tip}`], "no full check for the session");
  assert.deepEqual(verdictOf(home, "a"), ["light", "pass", "full check: not run since the refresh"]);
  const task = taskState(home, "a");
  assert.deepEqual([task.tip, task.workTip, task.upkeep, task.notFollowing], [tip, tip, undefined, undefined]);
  assert.deepEqual([task.upkeeps.length, task.upkeeps[0].kind, task.upkeeps[0].result], [1, "short", "done"]);
  const status = directorStatus(home).upkeep;
  assert.deepEqual([status.task, status.kind, status.state, Number.isInteger(status.seconds)], ["a", "short", "done", true]);
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  step(home);
  assert.deepEqual(checksRan(home), [`light ${tip}`, `full ${tip}`], "the stack's one check, after it");
  assert.equal(verdictOf(home, "a")[0], "full");
});

test("FLW-D25: a short session that leaves markers, breaks the light check, returns another merge, changes a local branch, asks, or runs out of time falls back to one long session", () => {
  for (const [mode, reason, settings] of [
    ["markers", /conflict markers.*work-a\.txt/, {}],
    ["bad", /check command failed/, { checkCommand: "! grep -q bad work-a.txt" }],
    ["swapped", /isn't the one asked/, {}],
    ["moves", /changed local branches/, {}],
    ["blocked", /two designs/, {}],
    ["sleep", /ran past 0\.01 minutes/, { upkeepSmallMinutes: 0.01 }],
  ]) {
    const { home, before } = smallConflict(`short-${mode}`, [mode, "resolve"], settings);
    const ended = settleUpkeep(home, "a");
    assert.match(ended.stdout, /a: the short upkeep session .*: a long one comes next/, mode);
    const between = taskState(home, "a");
    assert.deepEqual([between.upkeep.state, between.notFollowing, between.upkeeps[0].kind], ["due", undefined, "short"], mode);
    assert.match(between.upkeeps[0].reason, reason);
    assert.equal(mailboxTip(home, "feat/a"), before.tip, `${mode}: nothing pushed`);
    assert.equal(git(shop(home), "status", "--porcelain"), "", mode);
    assert.match(step(home).stdout, /: an upkeep session resolves it/, mode);
    assert.deepEqual([taskState(home, "a").upkeep.kind, directorStatus(home).upkeep.kind], ["long", "long"], mode);
    const longCall = upkeepCalls(home)[1];
    assert.match(longCall, /run the project's full checks/, `${mode}: the usual prompt`);
    assert.ok(longCall.includes("\n--effort\nmedium\n"), mode);
    settleUpkeep(home, "a");
    assert.deepEqual(taskState(home, "a").upkeeps.map(({ kind, result }) => [kind, result]), [["short", mode === "blocked" ? "blocked" : "failed"], ["long", "done"]], mode);
    assert.ok(isAncestor(home, "main", "feat/a"), mode);
    assert.equal(verdictOf(home, "a")[0], "full", `${mode}: the long session's result is checked in full`);
  }
});

test("FLW-D25 (review): the files a failed short session left are kept at a ref, off the stash stack, said, and the long one starts", () => {
  const { home, before } = smallConflict("short-litter", ["litter", "resolve"]);
  assert.match(settleUpkeep(home, "a").stdout, /a: its short upkeep session left files in .*scratch\.txt.*: kept at refs\/nbs\/found-files\/.*-a-upkeep$/m);
  const ref = git(shop(home), "for-each-ref", "--format=%(refname)", "refs/nbs/found-files/");
  assert.equal(git(shop(home), "show", `${ref}^3:scratch.txt`), "scratch");
  assert.equal(git(shop(home), "stash", "list"), "", "no later session can pop them");
  assert.deepEqual([git(shop(home), "branch", "--show-current"), git(shop(home), "rev-parse", "HEAD")], ["", before.tip], "the checkout where it was");
  assert.equal(git(corrector(home), "status", "--porcelain"), "");
  step(home);
  assert.equal(taskState(home, "a").upkeep.kind, "long");
  settleUpkeep(home, "a");
  assert.equal(taskState(home, "a").upkeeps.at(-1).result, "done");
});

test("FLW-D25 (review): a repository a short session made in its folder, which a stash leaves there, is said to be removed by hand", () => {
  const { home } = smallConflict("short-nested", ["nested"]);
  assert.match(settleUpkeep(home, "a").stdout, /scratch\.txt.*: kept at refs\/nbs\/found-files\/\S+; still there, to remove by hand: .*nested/);
});

test("FLW-D25 (review): what a short session left that git can't stash never takes an older stash of the checkout", () => {
  const home = makeHome("short-submodule", { roadmap: "- a: First\n", settings: { upkeepSmallFiles: undefined } });
  writeFileSync(join(home, "upkeep.mode"), "submodule\n");
  const other = otherClone(home, "other");
  git(other, "update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},sub`);
  git(other, "commit", "-qm", "feat: a submodule");
  git(other, "push", "-q", "origin", "main");
  step(home);
  settle(home, "a");
  writeFileSync(join(shop(home), "mine.txt"), "the user's");
  git(shop(home), "stash", "push", "-q", "-u", "-m", "mine");
  const stashes = git(shop(home), "stash", "list", "--format=%H %gs");
  moveMain(home, "work-a.txt", "main's own\n");
  assert.match(step(home).stdout, /a short upkeep session/);
  assert.match(settleUpkeep(home, "a").stdout, /left files in [^:]*: still there, to remove by hand: .*sub/);
  assert.equal(git(shop(home), "stash", "list", "--format=%H %gs"), stashes);
  assert.equal(git(shop(home), "for-each-ref", "refs/nbs/found-files/"), "");
});

test("FLW-D25 (review): a file over 1 MiB with a ======= of its own, resolved, is pushed", () => {
  const home = makeHome("short-large", { roadmap: "- a: First\n", settings: { upkeepSmallFiles: undefined } });
  writeFileSync(join(home, "upkeep.mode"), "ours\n");
  step(home);
  settle(home, "a");
  const large = (line) => `Title\n=======\n${line}\n${Array.from({ length: 100_000 }, (_, index) => `line ${index}`).join("\n")}\n`;
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "feat/a");
  commitFile(other, "large.md", large("ours"), "docs: a large file");
  git(other, "push", "-q", "origin", "feat/a");
  moveMain(home, "large.md", large("theirs"));
  assert.match(step(home).stdout, /a short upkeep session/);
  settleUpkeep(home, "a");
  assert.deepEqual([taskState(home, "a").upkeeps[0].kind, taskState(home, "a").upkeeps[0].result], ["short", "done"]);
  assert.ok(isAncestor(home, "main", "feat/a"));
});

test("FLW-D25: a long session that fails after the short one marks the branch: no third session for the pair", () => {
  const { home } = smallConflict("short-then-marked", ["open"]);
  settleUpkeep(home, "a");
  step(home);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: feat\/a can't follow main/);
  step(home);
  assert.equal(upkeepSeen(home).length, 2);
});

test("FLW-D25: a conflict over a limit, or a file deleted on one side, gets the long session at once", () => {
  const large = smallConflict("short-too-long", ["resolve"], { upkeepSmallLines: 1 });
  const home = makeHome("short-deleted", { roadmap: "- a: First\n", settings: { upkeepSmallFiles: undefined } });
  const other = otherClone(home, "other");
  commitFile(other, "work-a.txt", "first\n", "feat: the file");
  git(other, "push", "-q", "origin", "main");
  step(home);
  settle(home, "a");
  git(other, "rm", "-q", "work-a.txt");
  git(other, "commit", "-qm", "feat: the file goes");
  git(other, "push", "-q", "origin", "main");
  for (const { home: each, started } of [large, { home, started: step(home) }]) {
    assert.match(started.stdout, /: an upkeep session resolves it/);
    assert.equal(taskState(each, "a").upkeep.kind, "long");
    settleUpkeep(each, "a");
  }
});

test("FLW-D25 (review): markers left in a file whose name git quotes are found, and the prompt has its commits", () => {
  const home = makeHome("short-accent", { roadmap: "- a: First\n", settings: { upkeepSmallFiles: undefined } });
  writeFileSync(join(home, "upkeep.mode"), "markers\n");
  step(home);
  settle(home, "a");
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "feat/a");
  commitFile(other, "été.md", "ours\n", "docs: the branch's summer");
  git(other, "push", "-q", "origin", "feat/a");
  const tip = mailboxTip(home, "feat/a");
  moveMain(home, "été.md", "theirs\n");
  assert.match(step(home).stdout, /a short upkeep session/);
  for (const title of ["docs: the branch's summer", "feat: main gets été.md"]) assert.ok(upkeepCalls(home)[0].includes(title), title);
  settleUpkeep(home, "a");
  assert.match(taskState(home, "a").upkeeps[0].reason, /conflict markers in "été\.md"/);
  assert.equal(mailboxTip(home, "feat/a"), tip, "nothing pushed");
});

test("FLW-D25 (review): a file renamed on one side gets the long session at once, though git puts both versions under the new name", () => {
  const home = makeHome("short-renamed", { roadmap: "- a: First\n", settings: { upkeepSmallFiles: undefined } });
  const other = otherClone(home, "other");
  const list = (line) => `one\ntwo\n${line}\nfour\nfive\nsix\nseven\n`;
  commitFile(other, "list.txt", list("three"), "docs: a list");
  git(other, "push", "-q", "origin", "main");
  step(home);
  settle(home, "a");
  git(other, "fetch", "-q");
  git(other, "switch", "-q", "feat/a");
  commitFile(other, "list.txt", list("ours"), "docs: the branch's line");
  git(other, "push", "-q", "origin", "feat/a");
  git(other, "switch", "-q", "main");
  git(other, "mv", "list.txt", "renamed.txt");
  commitFile(other, "renamed.txt", list("theirs"), "docs: main's line, the list renamed");
  git(other, "push", "-q", "origin", "main");
  step(home);
  assert.equal(taskState(home, "a").upkeep.kind, "long");
  settleUpkeep(home, "a");
});

test("FLW-R5: a refresh whose check fails gets one upkeep session told the failure; its fix checked and pushed", () => {
  const home = makeHome("upkeep-check", { roadmap: "- a: First\n", settings: { checkCommand: "test ! -f news.txt", upkeepSmallFiles: undefined } });
  writeFileSync(join(home, "upkeep.mode"), "fix-check\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "news.txt", "main moved\n");
  const started = step(home);
  assert.match(started.stdout, /a: feat\/a fails its check with main merged in .*: an upkeep session fixes it/);
  assert.equal(taskState(home, "a").upkeep.kind, "long", "no conflict to measure");
  assert.match(upkeepCalls(home)[0], /check command failed \(exit 1\): test ! -f news\.txt/);
  assert.match(upkeepSeen(home)[0], / merged /, "the merge committed, the failure left to fix");
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: the upkeep session resolved it: main merged into feat\/a, checked and pushed/);
  assert.ok(isAncestor(home, "main", "feat/a"));
  assert.notEqual(spawnSync("git", ["cat-file", "-e", "feat/a:news.txt"], { cwd: join(home, "mailbox.git") }).status, 0, "the session's fix pushed");
  assert.equal(taskState(home, "a").notFollowing, undefined);
});

test("FLW-R5: the quota gate is asked before an upkeep session: closed, none starts and the branch isn't marked, said; open, it starts", () => {
  const home = makeHome("upkeep-gate", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "work-a.txt", "main's own\n");
  // The gate reads the newest session log (a probe only without fresh data): the quota rises there.
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const last = readdirSync(sessions).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
  appendFileSync(join(sessions, last), `${event("allowed", 0.95)}\n`);
  const closed = step(home);
  assert.match(closed.stdout, /a: its upkeep session waits for the quota gate/);
  assert.equal(upkeepSeen(home).length, 0);
  const waiting = taskState(home, "a");
  assert.equal(waiting.upkeep.state, "due");
  assert.equal(waiting.notFollowing, undefined);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  appendFileSync(join(sessions, last), `${event()}\n`);
  step(home);
  settleUpkeep(home, "a");
  assert.equal(upkeepSeen(home).length, 1);
  assert.ok(isAncestor(home, "main", "feat/a"));
});

test("FLW-R6: an upkeep session that answers blocked marks the branch with its question; nothing pushed; not tried again for the same pair", () => {
  const home = makeHome("upkeep-blocked", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const aTip = mailboxTip(home, "feat/a");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: feat\/a can't follow main: .*work-a\.txt/);
  const a = taskState(home, "a");
  assert.equal(a.notFollowing.question, "Whose version of work-a.txt?");
  assert.equal(a.tip, aTip);
  assert.equal(a.upkeeps.at(-1).result, "blocked");
  assert.equal(mailboxTip(home, "feat/a"), aTip, "nothing pushed");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  step(home);
  step(home);
  assert.equal(upkeepSeen(home).length, 1, "one session for this pair");
});

test("FLW-R5: a session that says done with the merge left open is not pushed: the branch marked, the checkout clean and put back", () => {
  const home = makeHome("upkeep-open", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "open\n");
  step(home);
  const before = settle(home, "a");
  moveMain(home, "work-a.txt", "main's own\n");
  const branchBefore = git(shop(home), "branch", "--show-current");
  step(home);
  settleUpkeep(home, "a");
  const a = taskState(home, "a");
  assert.match(a.notFollowing.reason, /merge .*in progress|not concluded/);
  assert.equal(mailboxTip(home, "feat/a"), before.tip);
  assert.equal(git(shop(home), "rev-parse", "feat/a"), before.tip, "the local branch as it was");
  assert.equal(git(shop(home), "branch", "--show-current"), branchBefore);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  assertCorrectorClean(home, before.tip);
});

/** A home whose task a is done, main then in conflict with it, and an upkeep session started in that mode. */
const startedUpkeep = (name, mode, prepare = () => {}, settings = {}) => {
  const home = makeHome(name, { roadmap: "- a: First\n", settings });
  writeFileSync(join(home, "upkeep.mode"), `${mode}\n`);
  step(home);
  const before = settle(home, "a");
  prepare(home);
  moveMain(home, "work-a.txt", "main's own\n");
  const place = [git(shop(home), "branch", "--show-current"), git(shop(home), "rev-parse", "HEAD")];
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  return { home, before, place };
};
const localTip = (home, branch) => spawnSync("git", ["rev-parse", "-q", "--verify", `refs/heads/${branch}`], { cwd: shop(home), encoding: "utf8" }).stdout.trim();
/** Nothing pushed, the branch marked, one record of a failed session, the checkout clean and back on what it had. */
const assertRefused = (home, before, place, reason) => {
  assert.equal(mailboxTip(home, "feat/a"), before.tip, "nothing pushed");
  const a = taskState(home, "a");
  assert.deepEqual([a.tip, a.upkeeps.length, a.upkeeps[0].result], [before.tip, 1, "failed"]);
  assert.match(a.upkeeps[0].reason, reason);
  assert.equal(a.upkeeps[0].reason.includes("\n"), false, "one line in the record");
  assert.match(a.notFollowing.reason, reason);
  assert.deepEqual([git(shop(home), "branch", "--show-current"), git(shop(home), "rev-parse", "HEAD")], place, "the checkout left alone");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.deepEqual([git(corrector(home), "branch", "--show-current"), git(corrector(home), "rev-parse", "HEAD")], ["", before.tip], "the corrector's worktree back at the branch's tip");
};

/** A branch feat/other pushed to the mailbox, that no session is asked to merge. */
const pushOther = (home) => {
  const other = otherClone(home, "third-clone");
  git(other, "switch", "-q", "-c", "feat/other");
  commitFile(other, "other.txt", "not asked\n", "feat: another branch");
  git(other, "push", "-q", "origin", "feat/other");
};

test("FLW-R5: the base's own merges aren't the session's: a right result on a main made of merge commits is pushed", () => {
  const { home, before } = startedUpkeep("upkeep-base-merges", "resolve", (each) => {
    const other = otherClone(each, "merger-clone");
    git(other, "switch", "-q", "-c", "topic");
    commitFile(other, "topic.txt", "topic\n", "feat: topic");
    git(other, "switch", "-q", "main");
    git(other, "merge", "-q", "--no-ff", "-m", "Merge topic", "topic");
    git(other, "push", "-q", "origin", "main");
  });
  settleUpkeep(home, "a");
  assert.equal(taskState(home, "a").upkeeps[0].result, "done");
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%P", "feat/a"), `${before.tip} ${mailboxTip(home, "main")}`);
});

test("FLW-R5: a session that deleted the task's local branch: refused, the branch put back", () => {
  const { home, before, place } = startedUpkeep("upkeep-deletes", "deletes");
  settleUpkeep(home, "a");
  assertRefused(home, before, place, /feat\/a/);
  assert.equal(localTip(home, "feat/a"), before.tip);
});

test("FLW-R5: a result with a third branch merged in is refused: nothing pushed, the merge found in the record", () => {
  const { home, before, place } = startedUpkeep("upkeep-third", "third", pushOther);
  settleUpkeep(home, "a");
  assertRefused(home, before, place, new RegExp(mailboxTip(home, "feat/other").slice(0, 12)));
});

test("FLW-R5: a result whose merge has its parents the other way round is refused", () => {
  const { home, before, place } = startedUpkeep("upkeep-swapped", "swapped");
  settleUpkeep(home, "a");
  assertRefused(home, before, place, new RegExp(`${mailboxTip(home, "main").slice(0, 12)}.*${before.tip.slice(0, 12)}`));
});

test("FLW-R5: a session that changed local branches: its result refused; the moved and the deleted put back, a new one left, each said", () => {
  const { home, before, place } = startedUpkeep("upkeep-moves", "moves", (each) => {
    git(shop(each), "branch", "side", "origin/main");
    git(shop(each), "branch", "gone", "origin/main");
  });
  const at = taskState(home, "a").upkeep.localBranches;
  assert.deepEqual([at.side, at.gone, at.extra], [localTip(home, "main"), localTip(home, "main"), undefined], "recorded before the session");
  const result = settleUpkeep(home, "a");
  for (const branch of [/side/, /gone/, /extra/]) assertRefused(home, before, place, branch);
  assert.deepEqual([localTip(home, "side"), localTip(home, "gone")], [at.side, at.gone], "put back");
  const made = localTip(home, "extra");
  assert.ok(made, "a branch the session made is left: it may hold the only name of its commits");
  assert.match(result.stdout, new RegExp(`side.*${made.slice(0, 12)}.*put back`), "said, with the commit found");
  assert.match(result.stdout, /gone.*put back/);
  const kept = /side.*kept at (refs\/nbs\/found\/\S+)/.exec(result.stdout)?.[1];
  assert.equal(git(shop(home), "rev-parse", kept), made, "the commit found on it keeps a name");
  assert.match(result.stdout, new RegExp(`extra.*${made.slice(0, 12)}.*left`));
});

test("FLW-R5: a session that resolved on the task's local branch, left checked out: refused, the branch and the checkout as they were", () => {
  const { home, before, place } = startedUpkeep("upkeep-on-branch", "on-branch");
  settleUpkeep(home, "a");
  assertRefused(home, before, place, /feat\/a/);
  assert.equal(localTip(home, "feat/a"), before.tip);
});

test("FLW-D22 (review): main brought up to the mailbox's while the session runs (nbs start) is no change: the result pushed, main left", () => {
  const { home } = startedUpkeep("upkeep-main-updated", "wait-resolve");
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  const old = localTip(home, "main");
  git(shop(home), "fetch", "-q", "origin", "main:main");
  assert.notEqual(localTip(home, "main"), old);
  writeFileSync(join(home, "go"), "");
  const result = settleUpkeep(home, "a");
  assert.equal(taskState(home, "a").upkeeps[0].result, "done");
  assert.equal(localTip(home, "main"), mailboxTip(home, "main"));
  assert.equal(/local branch/.test(result.stdout), false);
});

test("FLW-D22 (review): main moved to a commit the mailbox doesn't have is a change: refused, main put back", () => {
  const { home, before, place } = startedUpkeep("upkeep-main-moved", "wait-resolve");
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  const old = localTip(home, "main");
  git(shop(home), "branch", "-f", "main", "feat/a");
  writeFileSync(join(home, "go"), "");
  settleUpkeep(home, "a");
  assertRefused(home, before, place, /main moved/);
  assert.equal(localTip(home, "main"), old);
});

test("FLW-D22 (review): a branch that moved in another worktree meanwhile is left there, said; the result refused", () => {
  const { home, before, place } = startedUpkeep("upkeep-worktree-moved", "wait-resolve", (each) => git(shop(each), "worktree", "add", "-q", "-b", "side", join(each, "by-hand"), "origin/main"));
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  commitFile(join(home, "by-hand"), "mine.txt", "by hand\n", "feat: by hand");
  const mine = localTip(home, "side");
  writeFileSync(join(home, "go"), "");
  const result = settleUpkeep(home, "a");
  assertRefused(home, before, place, /side/);
  assert.equal(localTip(home, "side"), mine, "never moved under the one who works there");
  assert.equal(git(join(home, "by-hand"), "status", "--porcelain"), "");
  assert.match(result.stdout, /side.*left there: checked out in .*by-hand/);
});

test("ROL-R8, FLW-D22: a branch someone moved in the checkout while a session runs is left there, said, and their files with it; the result refused", () => {
  const { home, before } = startedUpkeep("upkeep-checkout-moved", "wait-resolve", (each) => git(shop(each), "switch", "-q", "-c", "side", "origin/main"));
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  commitFile(shop(home), "mine.txt", "by hand\n", "feat: by hand");
  const mine = localTip(home, "side");
  writeFileSync(join(home, "go"), "");
  const result = settleUpkeep(home, "a");
  assertRefused(home, before, ["side", mine], /side/);
  assert.ok(result.stdout.includes(`left there: checked out in ${shop(home)}`), result.stdout);
});

test("FLW-D22 (review): a loop that died after its push, before its record, finds its own move of the branch: done, the branch at the pushed tip", () => {
  const { home } = startedUpkeep("upkeep-died-after-push", "wait-resolve");
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  const file = join(folder(home), "tasks", "a.json");
  const running = readFileSync(file, "utf8");
  writeFileSync(join(home, "go"), "");
  settleUpkeep(home, "a");
  const pushed = mailboxTip(home, "feat/a");
  assert.equal(localTip(home, "feat/a"), pushed);
  // As the loop left it: the corrector's worktree at the session's commit, the task still running, the answer not set aside.
  git(corrector(home), "switch", "-q", "--detach", pushed);
  writeFileSync(file, running);
  writeFileSync(join(folder(home), "tasks", "a.upkeep.outcome.json"), '{"outcome":"done","summary":"kept both"}');
  step(home);
  const a = taskState(home, "a");
  assert.deepEqual([a.upkeeps.at(-1).result, a.tip, a.notFollowing], ["done", pushed, undefined]);
  assert.deepEqual([localTip(home, "feat/a"), mailboxTip(home, "feat/a")], [pushed, pushed]);
});

test("FLW-D22 (review): an upkeep whose session never started (no pid) moves no local branch", () => {
  const { home } = startedUpkeep("upkeep-no-pid", "sleep", (each) => git(shop(each), "branch", "side", "origin/main"));
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  const file = join(folder(home), "tasks", "a.json");
  const { pid, ...neverStarted } = taskState(home, "a").upkeep;
  process.kill(-pid, "SIGKILL");
  writeFileSync(file, JSON.stringify({ ...taskState(home, "a"), upkeep: neverStarted }));
  git(shop(home), "branch", "-f", "side", "feat/a");
  const mine = localTip(home, "side");
  step(home);
  assert.equal(taskState(home, "a").upkeep, undefined);
  assert.equal(localTip(home, "side"), mine);
});

test("FLW-R5 (review): a session that left the checkout on a branch with no commit is refused, the loop goes on", () => {
  const { home, before, place } = startedUpkeep("upkeep-orphan", "orphan");
  settleUpkeep(home, "a");
  assertRefused(home, before, place, /lacks the branch's tip/);
});

test("FLW-R5: a stopped session that moved a local branch has it put back too, said; the branch unmarked", () => {
  const { home } = startedUpkeep("upkeep-moves-stopped", "moves-sleep", (each) => git(shop(each), "branch", "side", "feat/a"));
  const at = taskState(home, "a").upkeep.localBranches.side;
  waitFor(() => existsSync(join(home, "moved")), "the session's move");
  const stopped = stopAll(home);
  assert.equal(localTip(home, "side"), at);
  assert.match(stopped.stdout, /side.*put back/);
  assert.equal(taskState(home, "a").notFollowing, undefined);
});

test("FLW-R5: while an upkeep session runs no task starts; a stop interrupts it and leaves the branch unmarked", () => {
  const home = makeHome("upkeep-holds", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "sleep\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n");
  const held = step(home);
  assert.match(held.stdout, /a: its upkeep session is running/);
  assert.equal(taskState(home, "b"), undefined, "no task starts beside it");
  stopAll(home);
  assert.match(readFileSync(join(home, "interrupted"), "utf8"), /upkeep-interrupted/);
  const a = taskState(home, "a");
  assert.equal(a.upkeep, undefined);
  assert.equal(a.notFollowing, undefined, "a stop says nothing about the branch");
  assert.equal(a.upkeeps.at(-1).result, "stopped");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(existsSync(join(shop(home), ".git", "MERGE_HEAD")), false);
  assertCorrectorClean(home, a.tip);
});

test("FLW-R5 (review): an answer that isn't JSON fails the session and marks the branch; it is set aside, the loop goes on", () => {
  const home = makeHome("upkeep-badjson", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "badjson\n");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  settleUpkeep(home, "a");
  assert.match(taskState(home, "a").notFollowing.reason, /not JSON/);
  const tasks = readdirSync(join(folder(home), "tasks"));
  assert.equal(tasks.includes("a.upkeep.outcome.json"), false, "set aside once judged");
  assert.ok(tasks.some((name) => name.startsWith("a.upkeep.outcome.json.")));
  step(home);
  step(home);
});

test("FLW-R5 (review): a branch merged while its upkeep session runs: nothing pushed, its work tip kept, the task retired", () => {
  const home = makeHome("upkeep-merged", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "wait-resolve\n");
  step(home);
  const before = settle(home, "a");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  // Merged on GitHub at its earlier tip, conflict resolved there (main's side), brought to the mailbox.
  const merger = otherClone(home, "merger-upkeep");
  git(merger, "merge", "-q", "-s", "ours", "--no-ff", "-m", "Merge feat/a", "origin/feat/a");
  git(merger, "push", "-q", "origin", "main");
  writeFileSync(join(home, "go"), "");
  const result = settleUpkeep(home, "a");
  assert.match(result.stdout, /a: its upkeep session ended \(merged: its branch was merged meanwhile: nothing pushed\)/);
  assert.equal(mailboxTip(home, "feat/a"), before.tip, "nothing pushed");
  const a = taskState(home, "a");
  assert.equal(a.workTip, before.tip);
  assert.equal(a.notFollowing, undefined);
  assert.equal(a.upkeeps.at(-1).result, "merged");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  step(home);
  assert.ok(taskState(home, "a").merged, "retired at the next step");
});

test("FLW-R4: --dry-run says the refresh it would do and changes nothing", () => {
  const home = makeHome("follow-dry", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const aTip = mailboxTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  const head = git(folder(home), "rev-parse", "HEAD");
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\(dry run\) a: would merge main into feat\/a/);
  assert.equal(mailboxTip(home, "feat/a"), aTip);
  assert.equal(existsSync(join(home, "shop-corrector")), false);
  assert.equal(git(folder(home), "rev-parse", "HEAD"), head);
});

test("FLW-S2 (review): a branch refreshed after it was sent and merged on GitHub at its earlier tip counts as merged: never refreshed again, what waits for it starts", () => {
  const home = makeHome("follow-merged-early", { roadmap: "- pay: Payments spec\n  - branch: docs/pay-spec\n- pay-s1: First slice\n  - after: pay\n", modes: ["done-spec", "sleep"] });
  step(home);
  assert.equal(settle(home, "pay").state, "done");
  const sent = mailboxTip(home, "docs/pay-spec");
  assert.equal(taskState(home, "pay").workTip, sent, "the tip of its own work, recorded at its push");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const refreshed = mailboxTip(home, "docs/pay-spec");
  assert.notEqual(refreshed, sent, "refreshed after it was sent");
  assert.equal(taskState(home, "pay").workTip, sent, "a refresh keeps the work tip");
  assert.equal(taskState(home, "pay-s1"), undefined, "the spec waits for its merge");
  // The user merges the PR at the tip nbs pr sent, before the refresh.
  const merger = otherClone(home, "merger");
  git(merger, "pull", "-q", "--no-rebase", "origin", "main");
  git(merger, "merge", "-q", "--no-ff", "-m", "Merge docs/pay-spec", sent);
  git(merger, "push", "-q", "origin", "main");
  step(home);
  assert.equal(mailboxTip(home, "docs/pay-spec"), refreshed, "a merged branch is never refreshed again");
  assert.equal(taskState(home, "pay-s1").state, "running", "what waits for its merge starts");
  assert.equal(taskState(home, "pay-s1").base, "main");
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

test("FLW-D12: a branch merged at the tip of its work, refreshed since, no longer counts as unreviewed: the fill goes on", () => {
  const home = makeHome("follow-merged-unreviewed", { roadmap: "- a: First\n", settings: { keepGoing: true, unreviewedLimit: 1 }, fills: ["fill-nothing"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const sent = mailboxTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  // CHK-D8: the refreshed branch is checked first, in a step of its own.
  step(home);
  const held = step(home);
  assert.notEqual(mailboxTip(home, "feat/a"), sent, "refreshed");
  assert.match(held.stdout, /1 branch waits for review \(limit 1\)/, "at the limit: no fill");
  assert.equal(fillCount(home), 0);
  const merger = otherClone(home, "merger");
  git(merger, "pull", "-q", "--no-rebase", "origin", "main");
  git(merger, "merge", "-q", "--no-ff", "-m", "Merge feat/a", sent);
  git(merger, "push", "-q", "origin", "main");
  step(home);
  assert.equal(fillCount(home), 1, "merged: not unreviewed, the fill runs");
});

test("FLW-R3: a new attempt on a stacked branch merges its base's later commits", () => {
  const home = makeHome("follow-start", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "silent", "sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "waiting", "b's first attempt failed");
  // a gets a later commit in the mailbox (a correction, FLW-S4, plays it so).
  const other = otherClone(home, "other");
  git(other, "switch", "-q", "feat/a");
  commitFile(other, "later-a.txt", "later\n", "fix: later on a");
  git(other, "push", "-q", "origin", "feat/a");
  const later = git(other, "rev-parse", "HEAD");
  const result = step(home);
  assert.equal(taskState(home, "b").state, "running");
  assert.match(result.stdout, /b: feat\/a merged into feat\/b/);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/b");
  git(shop(home), "merge-base", "--is-ancestor", later, "HEAD"); // git asserts status 0
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  run(home, "shop");
});

// FLW-S8: a merged task retired in the VM (FLW-R15, FLW-D17).
const localBranch = (home, branch) => spawnSync("git", ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`], { cwd: shop(home) }).status === 0;

test("FLW-R15: a merged task is retired: marked merged (state done), its local branch deleted, said once; the mailbox untouched", () => {
  const home = makeHome("retire-merged", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const tip = mailboxTip(home, "feat/a");
  mergeInMailbox(home, "feat/a");
  const result = step(home);
  assert.match(result.stdout, /a: merged; feat\/a retired/);
  const task = taskState(home, "a");
  assert.equal(task.state, "done");
  assert.match(task.merged, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(localBranch(home, "feat/a"), false, "the local branch is gone");
  assert.equal(mailboxTip(home, "feat/a"), tip, "the VM never deletes in the mailbox");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  const again = step(home);
  assert.doesNotMatch(again.stdout, /retired/, "said once");
  assert.equal(taskState(home, "a").merged, task.merged);
});

test("FLW-R15: a merged task whose local branch holds commits nowhere else keeps the branch, said; the task is still retired", () => {
  const home = makeHome("retire-keep", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  git(shop(home), "switch", "-q", "feat/a");
  commitFile(shop(home), "local.txt", "only here\n", "feat: local only");
  const local = git(shop(home), "rev-parse", "HEAD");
  const result = step(home);
  assert.match(result.stdout, /a: feat\/a kept: commits neither main nor its last push has/);
  assert.equal(git(shop(home), "rev-parse", "refs/heads/feat/a"), local);
  assert.ok(taskState(home, "a").merged, "retired all the same: never refreshed again");
});

test("FLW-R15 (review): a merged task's left worktree whose HEAD left the branch with a commit of its own is kept, said", () => {
  const home = makeHome("retire-worktree-kept", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  // A worktree left by an attempt whose session left the branch: detached, one commit only it has.
  git(shop(home), "worktree", "add", "-q", "--detach", worktree(home, "a"), "feat/a");
  commitFile(worktree(home, "a"), "stray.txt", "only in this worktree\n", "feat: stray");
  const stray = git(worktree(home, "a"), "rev-parse", "HEAD");
  const result = step(home);
  assert.match(result.stdout, /a: the worktree .* is kept: its HEAD left the branch/);
  assert.equal(existsSync(worktree(home, "a")), true);
  assert.equal(git(worktree(home, "a"), "rev-parse", "HEAD"), stray, "its commit is still there");
  assert.ok(taskState(home, "a").merged);
});

test("FLW-R15 (review): a merged task's clean worktree on its branch is removed with the branch", () => {
  const home = makeHome("retire-worktree-removed", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  if (git(shop(home), "branch", "--show-current") === "feat/a") git(shop(home), "switch", "-q", "--detach");
  git(shop(home), "worktree", "add", "-q", worktree(home, "a"), "feat/a");
  const result = step(home);
  assert.match(result.stdout, /a: merged; feat\/a retired/);
  assert.equal(existsSync(worktree(home, "a")), false);
  assert.equal(localBranch(home, "feat/a"), false);
});

test("FLW-R15: a merged task's worktrees made beside a kept one follow the same rule", () => {
  const home = makeHome("retire-worktree-beside", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  if (git(shop(home), "branch", "--show-current") === "feat/a") git(shop(home), "switch", "-q", "--detach");
  git(shop(home), "worktree", "add", "-q", "--detach", worktree(home, "a"), "feat/a");
  commitFile(worktree(home, "a"), "stray.txt", "only in this worktree\n", "feat: stray");
  git(shop(home), "worktree", "add", "-q", worktree(home, "a.2"), "feat/a");
  git(shop(home), "worktree", "add", "-q", "--detach", worktree(home, "a.3"), "feat/a");
  commitFile(worktree(home, "a.3"), "other-stray.txt", "only in this one\n", "feat: other stray");
  const otherStray = git(worktree(home, "a.3"), "rev-parse", "HEAD");
  const result = step(home);
  assert.match(result.stdout, /a: the worktree .*shop-tasks\/a is kept: its HEAD left the branch/);
  assert.match(result.stdout, /a: the worktree .*shop-tasks\/a\.3 is kept: its HEAD left the branch/);
  assert.match(result.stdout, /a: merged; feat\/a retired/);
  assert.equal(existsSync(worktree(home, "a")), true);
  assert.equal(existsSync(worktree(home, "a.2")), false);
  assert.equal(git(worktree(home, "a.3"), "rev-parse", "HEAD"), otherStray, "its commit is still there");
});

test("FLW-R15: --dry-run says what it would retire and changes nothing", () => {
  const home = makeHome("retire-dry", { roadmap: "- a: First\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  const head = git(folder(home), "rev-parse", "HEAD");
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\(dry run\) a: would retire feat\/a \(merged\)/);
  assert.equal(localBranch(home, "feat/a"), true);
  assert.equal(taskState(home, "a").merged, undefined);
  assert.equal(git(folder(home), "rev-parse", "HEAD"), head);
});

// FLW-S4: corrections in the loop (FLW-R8, R9, R10, R12, FLW-D19, FLW-Q6).
const REMARK = "Rename the button to Save, please.\n";
/** A correction written as the user's command will: corrections/<stamp>-<id>.md, the remark as its text. */
const writeCorrection = (home, stamp, id, text = REMARK) => {
  mkdirSync(join(folder(home), "corrections"), { recursive: true });
  const name = `${stamp}-${id}.md`;
  writeFileSync(join(folder(home), "corrections", name), text);
  return name;
};
const correctionsIn = (home, sub = "") => (existsSync(join(folder(home), "corrections", sub)) ? readdirSync(join(folder(home), "corrections", sub)).filter((name) => name.endsWith(".md")) : []);
const correctionsSeen = (home) => (existsSync(join(home, "corrections.seen")) ? readFileSync(join(home, "corrections.seen"), "utf8").split("\n").filter(Boolean) : []);

test("FLW-R8, R9, R12: a correction for a done task goes before the roadmap, as a new attempt on its branch; checked, pushed, recorded, its file moved to done", () => {
  const home = makeHome("correct-done", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "correct", "done"], settings: { checkCommand: RECORD_CHECK, fullCheckCommand: RECORD_CHECK } });
  step(home);
  const before = settle(home, "a");
  const file = writeCorrection(home, "20261215T100000Z", "a");
  const started = step(home);
  assert.match(started.stdout, /a: started attempt 2 on feat\/a .*correction 20261215T100000Z-a\.md/);
  assert.equal(taskState(home, "b"), undefined, "the roadmap waits");
  assert.equal(taskState(home, "a").attempts.at(-1).correction, file);
  const call = taskCalls(home).at(-1);
  assert.match(call, /CORRECTION\.md/);
  assert.ok(call.includes(join(folder(home), "corrections", file)), "the remark's path");
  assert.ok(call.includes("`nbs-director full-check`"), "CHK-D6: the helper is named to a correction too");
  assert.equal(call.includes("Rename the button"), false, "never its text");
  assert.deepEqual(correctionsSeen(home), [`a ${join(folder(home), "corrections", file)}`]);
  const ended = settle(home, "a");
  assert.equal(ended.state, "done");
  const tip = mailboxTip(home, "feat/a");
  assert.notEqual(tip, before.tip);
  assert.ok(isAncestor(home, before.tip, "feat/a"));
  assert.equal(ended.tip, tip);
  assert.equal(ended.workTip, tip);
  assert.equal(checksRan(home).at(-1), tip, "checked as a task's");
  assert.equal(ended.corrections.length, 1);
  assert.deepEqual([ended.corrections[0].file, ended.corrections[0].receivedAt, ended.corrections[0].result, ended.corrections[0].summary, ended.corrections[0].tip], [file, "2026-12-15T10:00:00.000Z", "done", "corrected", tip]);
  assert.ok(ended.corrections[0].startedAt && ended.corrections[0].endedAt);
  assert.deepEqual(correctionsIn(home), []);
  assert.deepEqual(correctionsIn(home, "done"), [file]);
  assert.equal(git(folder(home), "status", "--porcelain"), "", "all of it committed");
  step(home);
  assert.equal(taskState(home, "b").state, "running", "then the roadmap goes on");
});

test("FLW-R8, Q2: a stop item holds the roadmap, not a correction", () => {
  const home = makeHome("correct-stop", { roadmap: "- a: First\n- stop: wait for me\n- b: Second\n", modes: ["done", "correct"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeCorrection(home, "20261215T100000Z", "a");
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
});

test("FLW-R8: among one stack's corrections the lowest branch goes first, whatever their stamps", () => {
  const home = makeHome("correct-stack", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done", "correct"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  writeCorrection(home, "20261215T090000Z", "b");
  writeCorrection(home, "20261215T100000Z", "a");
  const result = step(home);
  assert.match(result.stdout, /a: started attempt 2 on feat\/a .*correction 20261215T100000Z-a\.md/);
  assert.equal(taskState(home, "b").state, "done");
});

test("FLW-R10: a blocked task resumes with a correction: the session gets its question and the answer's path, a fresh count", () => {
  const home = makeHome("correct-blocked", { roadmap: "- a: First\n", modes: ["blocked", "done"], settings: { maxAttempts: 1 } });
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  const file = writeCorrection(home, "20261215T100000Z", "a", "Use the REST one.\n");
  step(home);
  const call = taskCalls(home).at(-1);
  assert.match(call, /Which API\?/);
  assert.ok(call.includes(join(folder(home), "corrections", file)));
  const ended = settle(home, "a");
  assert.equal(ended.state, "done");
  assert.equal(ended.corrections[0].result, "done");
  assert.ok(mailboxBranches(home).includes("feat/a"));
});

test("FLW-R9: a failed correction attempt is tried again first, its failures counted apart; after maxAttempts the task is blocked and the correction ends so", () => {
  const home = makeHome("correct-fails", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "silent", "silent"], settings: { maxAttempts: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const file = writeCorrection(home, "20261215T100000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "waiting");
  assert.deepEqual(correctionsIn(home), [file], "still pending");
  step(home);
  assert.equal(taskState(home, "b"), undefined, "the correction is tried again before the roadmap");
  const ended = settle(home, "a");
  assert.equal(ended.state, "blocked");
  assert.equal(ended.attempts.filter((attempt) => attempt.correction === file).length, 2);
  assert.equal(ended.corrections[0].result, "blocked");
  assert.deepEqual(correctionsIn(home, "done"), [file]);
});

test("FLW-D19: a file that isn't a correction, or names a task never started, is refused into corrections/refused/, said; the roadmap goes on", () => {
  const home = makeHome("correct-refused", { roadmap: "- a: First\n" });
  mkdirSync(join(folder(home), "corrections"), { recursive: true });
  writeFileSync(join(folder(home), "corrections", "notes.md"), "x\n");
  writeCorrection(home, "20261215T100000Z", "ghost");
  const result = step(home);
  assert.match(result.stdout, /correction notes\.md refused: /);
  assert.match(result.stdout, /correction 20261215T100000Z-ghost\.md refused: .*ghost/);
  assert.deepEqual(correctionsIn(home, "refused").sort(), ["20261215T100000Z-ghost.md", "notes.md"]);
  assert.deepEqual(correctionsIn(home), []);
  assert.equal(taskState(home, "a").state, "running", "the roadmap goes on in the same step");
  // Only corrections/: the session started here may already have written its answer.
  assert.equal(git(folder(home), "status", "--porcelain", "corrections"), "");
});

test("FLW-Q6: a correction of a merged task runs on a new task, fix/<id>-1 from main; pushed; the merged task names it", () => {
  const home = makeHome("correct-merged", { roadmap: "- a: First\n", modes: ["done", "done"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mergeInMailbox(home, "feat/a");
  step(home);
  assert.ok(taskState(home, "a").merged, "retired");
  const file = writeCorrection(home, "20261215T100000Z", "a");
  const started = step(home);
  assert.match(started.stdout, /a-fix-1: started attempt 1 on fix\/a-1 .*correction 20261215T100000Z-a\.md/);
  assert.match(taskCalls(home).at(-1), /merged/);
  const ended = settle(home, "a-fix-1");
  assert.equal(ended.state, "done");
  assert.equal(ended.correctionOf, "a");
  assert.equal(ended.branch, "fix/a-1");
  assert.equal(ended.corrections[0].result, "done");
  assert.ok(isAncestor(home, "main", "fix/a-1"), "from main");
  assert.equal(taskState(home, "a").corrections[0].task, "a-fix-1");
  assert.ok(taskState(home, "a").merged, "the merged task stays merged");
  assert.deepEqual(correctionsIn(home, "done"), [file]);
});

test("FLW-R8, R9 (from S4's review): with two tasks at once, a pending correction holds every new start while a session runs", () => {
  const home = makeHome("correct-conc", { roadmap: "- a: A\n  - areas: a\n", modes: ["done", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  // b only now: it couldn't start beside a while a ran.
  writeFileSync(join(folder(home), "roadmap.md"), "- a: A\n  - areas: a\n- b: B\n  - areas: b\n");
  writeCorrection(home, "20261215T100000Z", "a");
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  const held = step(home);
  assert.match(held.stdout, /a correction is pending: nothing else starts/);
  assert.equal(taskState(home, "b"), undefined, "b waits for the correction");
  stopAll(home);
});

test("FLW-S4: --dry-run says the correction it would start, and the refusals, and moves nothing", () => {
  const home = makeHome("correct-dry", { roadmap: "- a: First\n- b: Second\n" });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const file = writeCorrection(home, "20261215T100000Z", "a");
  writeFileSync(join(folder(home), "corrections", "notes.md"), "x\n");
  git(folder(home), "add", ".");
  git(folder(home), "commit", "-qm", "outside");
  const head = git(folder(home), "rev-parse", "HEAD");
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\(dry run\) would refuse the correction notes\.md: /);
  assert.match(result.stdout, /\(dry run\) would start the correction 20261215T100000Z-a\.md on feat\/a/);
  assert.deepEqual(correctionsIn(home).sort(), [file, "notes.md"]);
  assert.equal(taskState(home, "a").attempts.length, 1);
  assert.equal(git(folder(home), "rev-parse", "HEAD"), head);
});

// ---- FLW-S6: the impact sessions ----

const impactSeen = (home) => (existsSync(join(home, "impacts.seen")) ? readFileSync(join(home, "impacts.seen"), "utf8").split("\n").filter(Boolean) : []);
const impactCalls = (home) => readFileSync(join(home, "claude.calls"), "utf8").split("--- end of call ---\n").filter((call) => call.includes("impact session"));
/** Steps until the task's impact session has ended (the stub's end at once), at most 20; the last step's result. */
const settleImpact = (home, id) => {
  for (let index = 0; index < 20; index += 1) {
    spawnSync("sleep", ["0.2"]);
    const result = step(home);
    if (taskState(home, id).impact?.state !== "running") return result;
  }
  assert.fail(`${id}'s impact session still running`);
};
/**
 * A stack a ← b ← c, all done, then a correction of a ended done and pushed; returns the home, the file and a's tips
 * before and after. The impacts are due on b and c; nothing has started them yet.
 */
const correctedStack = (name, { impactModes = ["unchanged"], settings = {} } = {}) => {
  const home = makeHome(name, { roadmap: "- a: First\n- b: Second\n  - after: a\n- c: Third\n  - after: b\n", modes: ["done", "done", "done", "correct"], settings: { checkCommand: RECORD_CHECK, upkeepModel: "haiku", upkeepEffort: "low", ...settings } });
  writeFileSync(join(home, "impact.mode"), `${impactModes.join("\n")}\n`);
  for (const id of ["a", "b", "c"]) {
    step(home);
    assert.equal(settle(home, id).state, "done");
  }
  const from = taskState(home, "a").tip;
  const file = writeCorrection(home, "20261216T090000Z", "a");
  step(home);
  const a = settle(home, "a");
  assert.equal(a.corrections[0].result, "done");
  return { home, file, from, to: a.tip };
};

test("FLW-R11: after a correction, each branch above is refreshed, then read by an impact session, bases first, on the upkeep model; the results recorded on the correction", () => {
  const { home, file, from, to } = correctedStack("impact-order");
  for (const id of ["b", "c"]) assert.deepEqual(taskState(home, id).impact.corrections, [{ task: "a", file, from, to }], id);
  const first = step(home);
  assert.match(first.stdout, /b: an impact session checks feat\/b against the correction 20261216T090000Z-a\.md/);
  assert.ok(isAncestor(home, to, "feat/b") && isAncestor(home, "feat/b", "feat/c"), "refreshed first, both");
  assert.equal(impactSeen(home)[0], `impact b feat/b ${mailboxTip(home, "feat/b")} ${corrector(home)}`, "in the corrector's worktree, at the branch's tip");
  const call = impactCalls(home)[0];
  assert.ok(call.includes("\n--model\nhaiku\n--effort\nlow\n"), "the upkeep role");
  assert.ok(call.includes(join(folder(home), "corrections", "done", file)), "the remark's path");
  assert.equal(call.includes("Rename the button"), false, "never its text");
  assert.ok(call.includes(`git diff ${from} ${to}`));
  assert.equal(taskState(home, "c").impact.state, "due", "c waits for b's");
  settleImpact(home, "b");
  const b = taskState(home, "b");
  assert.equal(b.impact, undefined);
  assert.deepEqual([b.impacts.at(-1).result, b.impacts.at(-1).summary], ["unchanged", "nothing here needs it"]);
  step(home);
  assert.equal(impactSeen(home)[1].split(" ")[1], "c", "then c's");
  settleImpact(home, "c");
  const propagated = taskState(home, "a").corrections[0].propagated;
  assert.deepEqual(propagated.map((entry) => [entry.task, entry.result]), [["b", "unchanged"], ["c", "unchanged"]]);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "all of it committed");
});

test("FLW-R11: an impact session that changes its branch: checked, pushed, its tip and work tip; the branch above follows it before its own turn", () => {
  // CHK-R7: the impact's result is checked with the full command, which records here.
  const { home } = correctedStack("impact-change", { impactModes: ["change", "unchanged"], settings: { fullCheckCommand: RECORD_CHECK } });
  step(home);
  const result = settleImpact(home, "b");
  assert.match(result.stdout, /b: the impact session changed feat\/b: checked and pushed/);
  const b = taskState(home, "b");
  const tip = mailboxTip(home, "feat/b");
  assert.deepEqual([b.tip, b.workTip, b.impacts.at(-1).result, b.impacts.at(-1).pushed], [tip, tip, "changed", tip]);
  assert.ok(checksRan(home).includes(tip), "checked before its push");
  assert.ok(git(shop(home), "show", `${tip}:impact-b.txt`));
  step(home);
  const seen = impactSeen(home)[1].split(" ");
  assert.equal(seen[1], "c");
  assert.ok(isAncestor(home, tip, seen[3]), "c refreshed onto b's change before its impact session");
  settleImpact(home, "c");
  assert.deepEqual(taskState(home, "a").corrections[0].propagated.map((entry) => [entry.task, entry.result, entry.tip]), [["b", "changed", tip], ["c", "unchanged", undefined]]);
});

test("FLW-R11, DSK-Q7: a correction whose impacts can't be written isn't ended before they are: none is lost", async () => {
  const home = makeHome("impact-unwritten", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done", "correct"], settings: { fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "b"]);
  const file = writeCorrection(home, "20261216T090000Z", "a");
  const blocker = join(folder(home), "tasks", "b.json.tmp");
  mkdirSync(blocker);
  const { output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "1000" });
  const waitOutput = async (condition, what) => {
    for (let index = 0; index < 150 && !condition(); index += 1) await delay(100);
    assert.ok(condition(), `${what}: ${output.stdout}${output.stderr}`);
  };
  try {
    await waitOutput(() => output.stdout.split("b: its task file could not be written").length > 2, "tried at two steps");
    assert.equal(fullChecksRan(home).length, 3, "a, b and the correction: not checked again at each step");
    assert.equal(taskState(home, "a").state, "running", "a restart would end it again");
    rmSync(blocker, { recursive: true });
    await waitOutput(() => taskState(home, "a").state === "done", "ended once they are written");
    const b = taskState(home, "b");
    assert.deepEqual((b.impact ?? b.impacts[0]).corrections.map((entry) => entry.file), [file], "one impact, not two");
  } finally {
    rmSync(blocker, { recursive: true, force: true });
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    await within(exit, 20_000, "the loop's end");
  }
});

test("FLW-R11, FLW-R12: an impact session's refused result stays failed when the loop dies before its end is written", () => {
  const { home } = correctedStack("impact-refused-rejudged", { impactModes: ["change"] });
  step(home);
  waitFor(() => existsSync(join(folder(home), "tasks", "b.impact.outcome.json")), "the impact session's answer");
  const { pid } = taskState(home, "b").impact;
  waitFor(() => !existsSync(`/proc/${pid}`), "the end of the impact session");
  const settingsPath = join(folder(home), "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, "utf8")), fullCheckCommand: "false" }));
  const tip = mailboxTip(home, "feat/b");
  const propagated = () => taskState(home, "a").corrections[0].propagated.map((entry) => [entry.task, entry.result]);
  const blocker = join(folder(home), "tasks", "b.json.tmp");
  mkdirSync(blocker);
  run(home, "--once", "shop");
  rmSync(blocker, { recursive: true });
  assert.equal(taskState(home, "b").impact?.state, "running");
  assert.deepEqual(propagated(), [["b", "failed"]]);
  step(home);
  assert.equal(taskState(home, "b").impacts.at(-1).result, "failed");
  assert.deepEqual(propagated(), [["b", "failed"]]);
  assert.equal(mailboxTip(home, "feat/b"), tip);
});

test("FLW-R12: an impact session's result is on its correction before the impact ends: a loop that dies in between loses no line of the report", () => {
  const { home } = correctedStack("impact-propagated-first");
  step(home);
  waitFor(() => existsSync(join(folder(home), "tasks", "b.impact.outcome.json")), "the impact session's answer");
  const { pid } = taskState(home, "b").impact;
  waitFor(() => !existsSync(`/proc/${pid}`), "the end of the impact session");
  const propagated = () => taskState(home, "a").corrections[0].propagated?.map((entry) => [entry.task, entry.result]);
  // A folder in the place of its temporary file: that one task file can't be written.
  for (const [unwritable, said] of [["a", undefined], ["b", [["b", "unchanged"]]]]) {
    const blocker = join(folder(home), "tasks", `${unwritable}.json.tmp`);
    mkdirSync(blocker);
    run(home, "--once", "shop");
    rmSync(blocker, { recursive: true });
    assert.equal(taskState(home, "b").impact?.state, "running", `${unwritable}'s file can't be written: not ended`);
    assert.deepEqual(propagated(), said);
  }
  step(home);
  assert.equal(taskState(home, "b").impact, undefined);
  assert.deepEqual(propagated(), [["b", "unchanged"]], "said once");
});

test("FLW-R11: an impact session that moved a local branch: its change not pushed, the branch put back, said and recorded", () => {
  const { home } = correctedStack("impact-moves", { impactModes: ["change-moves", "unchanged"] });
  git(shop(home), "branch", "side", "origin/main");
  const at = localTip(home, "side");
  step(home);
  const before = mailboxTip(home, "feat/b");
  const result = settleImpact(home, "b");
  assert.equal(mailboxTip(home, "feat/b"), before, "nothing pushed");
  const b = taskState(home, "b");
  assert.equal(b.impacts.at(-1).result, "failed");
  assert.match(b.impacts.at(-1).summary, new RegExp(`side.*${at.slice(0, 12)}`));
  assert.equal(b.impacts.at(-1).summary.includes("\n"), false, "one line in the record");
  assert.equal(localTip(home, "side"), at);
  assert.match(result.stdout, /side.*put back/);
});

test("FLW-R11: an impact session that merged a branch in: nothing pushed, the merge found in the record", () => {
  const { home } = correctedStack("impact-merges", { impactModes: ["change-merges", "unchanged"] });
  pushOther(home);
  step(home);
  const before = mailboxTip(home, "feat/b");
  settleImpact(home, "b");
  assert.equal(mailboxTip(home, "feat/b"), before, "nothing pushed");
  const last = taskState(home, "b").impacts.at(-1);
  assert.equal(last.result, "failed");
  assert.match(last.summary, new RegExp(mailboxTip(home, "feat/other").slice(0, 12)));
});

test("FLW-R11: a stopped impact session that moved a local branch has it put back, said; still due", () => {
  const { home } = correctedStack("impact-moves-stopped", { impactModes: ["moves-sleep"] });
  git(shop(home), "branch", "side", "origin/main");
  const at = localTip(home, "side");
  step(home);
  waitFor(() => existsSync(join(home, "moved")), "the session's move");
  const stopped = stopAll(home);
  assert.equal(localTip(home, "side"), at);
  assert.match(stopped.stdout, /side.*put back/);
  assert.equal(taskState(home, "b").impact.state, "due");
});

test("FLW-R11, FLW-D21: an impact session that asks: nothing pushed, its question recorded; the branch not marked, the one above still gets its turn", () => {
  const { home } = correctedStack("impact-blocked", { impactModes: ["blocked", "unchanged"] });
  step(home);
  settleImpact(home, "b");
  const b = taskState(home, "b");
  assert.deepEqual([b.impacts.at(-1).result, b.impacts.at(-1).question], ["blocked", "Rename it here too?"]);
  assert.equal(b.notFollowing, undefined);
  assert.equal(mailboxTip(home, "feat/b"), b.tip, "nothing pushed");
  step(home);
  settleImpact(home, "c");
  assert.deepEqual(taskState(home, "a").corrections[0].propagated.map((entry) => [entry.task, entry.result, entry.question]), [["b", "blocked", "Rename it here too?"], ["c", "unchanged", undefined]]);
});

test("FLW-R11: the quota gate is asked before an impact session: closed, it stays due, said; open, it starts", () => {
  const { home } = correctedStack("impact-gate");
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const last = readdirSync(sessions).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
  appendFileSync(join(sessions, last), `${event("allowed", 0.95)}\n`);
  const closed = step(home);
  assert.match(closed.stdout, /b: its impact session waits for the quota gate/);
  assert.equal(impactSeen(home).length, 0);
  assert.equal(taskState(home, "b").impact.state, "due");
  appendFileSync(join(sessions, last), `${event()}\n`);
  step(home);
  assert.equal(impactSeen(home).length, 1);
});

test("FLW-R11: while an impact session runs no task starts; a stop interrupts it and leaves it due", () => {
  const { home } = correctedStack("impact-holds", { impactModes: ["sleep"] });
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n  - after: a\n- c: Third\n  - after: b\n- d: Fourth\n");
  step(home);
  waitFor(() => impactSeen(home).length === 1, "the impact session");
  const held = step(home);
  assert.match(held.stdout, /b: its impact session is running/);
  assert.equal(taskState(home, "d"), undefined, "no task starts beside it");
  stopAll(home);
  assert.match(readFileSync(join(home, "interrupted"), "utf8"), /impact-interrupted/);
  const b = taskState(home, "b");
  assert.equal(b.impact.state, "due", "tried again later");
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  assertCorrectorClean(home, b.tip);
});

test("FLW-R11: --dry-run says the impact session it would start, and starts nothing", () => {
  const { home } = correctedStack("impact-dry");
  // The refreshes first, for real, with the gate closed, so the dry run finds b ready and its impact still due.
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const last = readdirSync(sessions).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
  appendFileSync(join(sessions, last), `${event("allowed", 0.95)}\n`);
  assert.match(step(home).stdout, /b: its impact session waits for the quota gate/);
  appendFileSync(join(sessions, last), `${event()}\n`);
  const head = git(folder(home), "rev-parse", "HEAD");
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\(dry run\) b: would start an impact session for 20261216T090000Z-a\.md/);
  assert.equal(impactSeen(home).length, 0);
  assert.equal(taskState(home, "b").impact.state, "due");
  assert.equal(git(folder(home), "rev-parse", "HEAD"), head);
});

/** The last session's log gets a quota reading: the gate closed (0.95 used) or open. */
const setGate = (home, used) => {
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const last = readdirSync(sessions).filter((name) => name.endsWith(".jsonl")).sort().at(-1);
  appendFileSync(join(sessions, last), `${event("allowed", used)}\n`);
};
const propagatedOf = (home) => taskState(home, "a").corrections[0].propagated.map(({ task, result }) => [task, result]);

test("ROL-R10, FLW-R12: an impact whose branch stopped following its base is ended with why, in its record and the correction's; the one above then starts", () => {
  const { home, file } = correctedStack("impact-not-following");
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  setGate(home, 0.95);
  step(home);
  assert.equal(taskState(home, "b").impact.state, "due", "b has the correction, its session waits for the gate");
  pushByHand(home, "feat/a", "work-b.txt", "a's own\n");
  setGate(home, 0.1);
  step(home);
  settleUpkeep(home, "b");
  const mark = taskState(home, "b").notFollowing;
  assert.equal(mark.base, "feat/a");
  const head = git(folder(home), "rev-parse", "HEAD");
  assert.match(run(home, "--dry-run", "--once", "shop").stdout, /\(dry run\) b: would end its impact/);
  assert.deepEqual([git(folder(home), "rev-parse", "HEAD"), taskState(home, "b").impact.state], [head, "due"]);
  const ended = step(home);
  assert.match(ended.stdout, /b: its impact ended without a session \(failed: feat\/b can't follow feat\/a/);
  const b = taskState(home, "b");
  assert.equal(b.impact, undefined);
  const { result, summary, corrections } = b.impacts.at(-1);
  assert.deepEqual([result, corrections.map((entry) => entry.file)], ["failed", [file]]);
  assert.match(summary, /work-b\.txt/);
  assert.equal(summary.includes("\n"), false);
  assert.deepEqual(b.notFollowing, mark, "its question stays");
  assert.deepEqual(propagatedOf(home), [["b", "failed"]]);
  assert.match(ended.stdout, /c: an impact session checks feat\/c/, "in the same step");
  settleImpact(home, "c");
  assert.deepEqual(propagatedOf(home), [["b", "failed"], ["c", "unchanged"]]);
  assert.equal(git(folder(home), "status", "--porcelain"), "", "all of it committed");
});

test("ROL-R10, FLW-R12: an impact whose base was merged before the correction reached it is ended merged, with why, and no session", () => {
  const { home } = correctedStack("impact-merged-earlier");
  mergeInMailbox(home, "feat/b");
  step(home);
  assert.equal(taskState(home, "c").base, "main");
  stopAll(home);
  rmSync(join(folder(home), ".nbs-stop-requested"), { force: true });
  assert.equal(taskState(home, "c").impact.state, "due", "a step that answers a stop ends none");
  // A commit git lacks: no answer, so nothing is ended.
  const cFile = join(folder(home), "tasks", "c.json");
  const due = taskState(home, "c");
  writeFileSync(cFile, JSON.stringify({ ...due, impact: { ...due.impact, corrections: due.impact.corrections.map((entry) => ({ ...entry, to: "1".repeat(40) })) } }));
  assert.match(step(home).stdout, /git can't tell whether [0-9a-f]{12} has the correction 1{12}/);
  assert.equal(taskState(home, "c").impact.state, "due");
  writeFileSync(cFile, JSON.stringify(due));
  // A folder in the place of its temporary file: that one task file can't be written.
  for (const unwritable of ["a", "c"]) {
    const inTheWay = join(folder(home), "tasks", `${unwritable}.json.tmp`);
    mkdirSync(inTheWay);
    step(home);
    assert.equal(taskState(home, "c").impact.state, "due", `${unwritable}'s file can't be written: still due`);
    rmSync(inTheWay, { recursive: true });
  }
  assert.match(step(home).stdout, /c: its impact ended without a session \(merged: /);
  const c = taskState(home, "c");
  assert.deepEqual([c.impact, c.impacts.at(-1).result, c.state], [undefined, "merged", "done"]);
  assert.deepEqual(propagatedOf(home), [["c", "merged"]]);
  assert.equal(impactSeen(home).length, 0);
});

test("ROL-R10, FLW-D12: the corrected branch itself merged at its earlier tip isn't merged for the loop: its correction still comes up, and its impacts run", () => {
  const { home, from } = correctedStack("impact-corrected-merged");
  git(join(home, "mailbox.git"), "branch", "earlier", from);
  mergeInMailbox(home, "earlier");
  assert.match(step(home).stdout, /b: an impact session checks feat\/b/);
  stopAll(home);
});

test("ROL-R10, ROL-R16: an impact that can't become ready is ended while a build session runs, which goes on", () => {
  const home = repairHome("impact-ends-beside", { ids: ["a", "b"], roadmap: "- a: First\n- b: Second\n  - after: a\n- z: Last\n  - areas: z\n" });
  const { tip } = taskState(home, "a");
  pushByHand(home, "feat/a", "work-b.txt", "a's own\n");
  const b = taskState(home, "b");
  const notFollowing = { base: "feat/a", tip: b.tip, baseTip: mailboxTip(home, "feat/a"), reason: `work-b.txt ${"x".repeat(400)}`, question: "?", at: "2026-12-27T09:00:00.000Z" };
  const impact = { state: "due", corrections: [{ task: "a", file: "20261227T080000Z-a.md", from: tip, to: tip }], at: "2026-12-27T09:00:00.000Z" };
  writeFileSync(join(folder(home), "tasks", "b.json"), JSON.stringify({ ...b, notFollowing, impact }));
  // The first step fetches the mailbox, the second knows that a moved.
  step(home);
  step(home);
  assert.deepEqual([taskState(home, "b").impact, taskState(home, "b").impacts?.at(-1).result], [undefined, "failed"]);
  assert.match(taskState(home, "b").impacts.at(-1).summary, /^.{300} … \(cut\)$/);
  assert.ok(isRunning(home, "z"));
  assert.deepEqual(results(home, "z"), [undefined], "never interrupted");
  stopAll(home);
});

const dockerCalls = (home) => (existsSync(join(home, "docker.calls")) ? readFileSync(join(home, "docker.calls"), "utf8").split("\n").filter((line) => line && !line.includes("--help")) : []);

test("DSK-R1: with no task running, the start step prunes untagged images and the build cache, the freed bytes in the log", () => {
  const home = makeHome("dsk-clean", { roadmap: "- a: First\n" });
  const result = step(home);
  assert.deepEqual(dockerCalls(home), ["image prune -f", "builder prune -f -a --max-used-space 2GB"]);
  assert.match(result.stdout, /docker image prune: freed 1\.5GB/);
  assert.match(result.stdout, /docker builder prune: freed 1\.5GB/);
  assert.equal(taskState(home, "a").state, "running", "the task starts");
});

test("DSK-R1: with a task running, nothing is pruned, even when another may start; with a low disk the running task is untouched", () => {
  const home = makeHome("dsk-busy", { roadmap: "- a: First\n  - areas: src/a\n- b: Second\n  - areas: src/b\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  try {
    step(home);
    waitHalf(home, ["a"]);
    assert.equal(taskState(home, "a").state, "running");
    const before = dockerCalls(home);
    assert.deepEqual(before, ["image prune -f", "builder prune -f -a --max-used-space 2GB"], "the cleanup ran once, before a started");
    // A low disk, a running: the step holds b, prunes nothing, and leaves a alone.
    writeFileSync(join(home, "free.bytes"), String(2 * 2 ** 30));
    const held = step(home);
    assert.match(held.stdout, /nothing starts: .*2\.0 GiB free/);
    assert.deepEqual(dockerCalls(home), before, "no prune while a runs (low disk)");
    assert.equal(taskState(home, "a").state, "running");
    assert.equal(existsSync(join(worktree(home, "a"), "half-a.txt")), true, "a's worktree and session are untouched");
    assert.equal(taskState(home, "b"), undefined);
    // Room again, a still running, another task allowed: b starts, and still nothing is pruned.
    rmSync(join(home, "free.bytes"));
    step(home);
    waitHalf(home, ["a", "b"]);
    assert.equal(taskState(home, "b").state, "running", "a second task may start");
    assert.deepEqual(dockerCalls(home), before, "no prune while a runs (another task starting)");
  } finally {
    // The stand-in sessions sleep for ever: a stop request ends them (pass or fail), as the other tests with a running session do.
    stopAll(home);
  }
});

test("DSK-R1: a failing Docker is logged and the task still starts", () => {
  const home = makeHome("dsk-fail", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "docker.mode"), "fail\n");
  const result = step(home);
  assert.match(result.stdout, /docker image prune failed \(exit 1\): Cannot connect/);
  assert.equal(taskState(home, "a").state, "running");
});

test("DSK-R1: no Docker at all is logged and the task still starts", () => {
  const home = makeHome("dsk-nodocker", { roadmap: "- a: First\n" });
  rmSync(join(home, "bin", "docker"));
  // A PATH without any docker: links to every other tool of the system's bin folders.
  const tools = join(home, "tools");
  mkdirSync(tools);
  for (const dir of ["/usr/bin", "/bin"]) for (const name of readdirSync(dir).filter((name) => !name.startsWith("docker") && !existsSync(join(tools, name)))) symlinkSync(join(dir, name), join(tools, name));
  const result = spawnSync(process.execPath, [loop, "--once", "shop"], { encoding: "utf8", env: { ...gitEnv, HOME: home, PATH: `${join(home, "bin")}:${tools}:${dirname(process.execPath)}`, DIRECTOR_TEST_FREE_BYTES: String(100 * 2 ** 30) }, timeout: 60_000 });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.match(result.stdout, /docker cleanup skipped/);
  assert.equal(taskState(home, "a").state, "running");
});

test("DSK-R2: under the floor no task starts and the status file shows a disk hold without freesAt; above it the work resumes", () => {
  const home = makeHome("dsk-hold", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "free.bytes"), String(2 * 2 ** 30));
  const first = step(home);
  assert.match(first.stdout, /nothing starts: .*2\.0 GiB free/);
  assert.equal(taskState(home, "a"), undefined);
  assert.equal(sessionCount(home), 0);
  const status = JSON.parse(readFileSync(join(folder(home), "status.json"), "utf8"));
  assert.equal(status.gate.go, false);
  assert.equal(status.gate.holds[0].limit, "disk");
  assert.equal(status.gate.holds[0].freeBytes, 2 * 2 ** 30);
  assert.equal(status.gate.holds[0].floorBytes, 5 * 2 ** 30);
  assert.equal("freesAt" in status.gate.holds[0], false);
  rmSync(join(home, "free.bytes"));
  step(home);
  assert.equal(taskState(home, "a").state, "running");
});

test("DSK-R2: over several steps of one loop process, the hold is said once when it starts and once when it lifts", async () => {
  const home = makeHome("dsk-once", { roadmap: "- a: First\n- b: Second\n- c: Third\n" });
  const bytesFile = join(home, "free.now");
  writeFileSync(bytesFile, String(2 * 2 ** 30));
  const { child, output, exit } = startLoop(home, { DIRECTOR_TEST_FREE_BYTES_FILE: bytesFile, DIRECTOR_TEST_STEP_PAUSE_MS: "200" });
  // Each step that reaches the gate runs the cleanup first (no task running), so its prune line counts the gate's calls.
  const steps = () => (output.stdout.match(/docker image prune/g) ?? []).length;
  const until = (condition, what) => {
    const deadline = Date.now() + 30_000;
    return (async () => { while (!condition()) { if (Date.now() > deadline) throw new Error(`timed out: ${what}`); await delay(100); } })();
  };
  let passed = false;
  try {
    await until(() => steps() >= 3, "three steps under the hold");
    assert.equal(taskState(home, "a"), undefined, "nothing started");
    assert.equal(output.stdout.match(/nothing starts:/g).length, 1, "said once over the steps");
    assert.doesNotMatch(output.stdout, /hold is lifted/);
    writeFileSync(bytesFile, String(100 * 2 ** 30));
    await until(() => /hold is lifted/.test(output.stdout), "the lifting");
    // The next tasks start one per step, each step through the gate again with no hold: more gate calls after the lift line.
    const afterLift = () => (output.stdout.slice(output.stdout.indexOf("hold is lifted")).match(/docker image prune/g) ?? []).length;
    await until(() => afterLift() >= 2, "two more steps through the gate");
    assert.equal(output.stdout.match(/the disk hold is lifted/g).length, 1, "said once");
    assert.equal(output.stdout.match(/nothing starts:/g).length, 1, "not said again");
    assert.ok(taskState(home, "a"), "the work resumed");
    passed = true;
  } finally {
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    const code = await within(exit, 30_000, "the loop's end").catch(() => {
      child.kill("SIGKILL");
      return "killed";
    });
    if (passed) assert.equal(code, 0, output.stderr);
  }
});

test("DSK-R1: a Docker that ignores SIGTERM is killed at the timeout, the cleanup stops there, and the task still starts", () => {
  const home = makeHome("dsk-hang", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "docker.mode"), "hang\n");
  const started = Date.now();
  const result = spawnSync(process.execPath, [loop, "--once", "shop"], {
    encoding: "utf8",
    timeout: 60_000,
    env: { ...gitEnv, HOME: home, PATH: `${join(home, "bin")}:${process.env.PATH}`, DIRECTOR_TEST_FREE_BYTES: String(100 * 2 ** 30), DIRECTOR_TEST_DOCKER_TIMEOUT_MS: "1500" },
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.ok(Date.now() - started < 30_000, "one timeout, not the stub's 40 s");
  assert.match(result.stdout, /docker image prune failed: timed out/);
  assert.deepEqual(dockerCalls(home), ["image prune -f"], "the build cache prune is not tried after the timeout");
  assert.equal(taskState(home, "a").state, "running", "the task starts");
  settle(home, "a");
});

// CHK-D7: a full check that passes at its second run. Each run counts itself, says its number and names its folder.
const RUN = 'echo "$PWD" >> "$HOME/full-runs"; n=$(wc -l < "$HOME/full-runs"); echo "run number $n"';
/** The full check failing at the runs of these numbers (exit 1, or `code`), passing at the others. */
const failingAt = (numbers, code = 1) => `${RUN}; case $n in ${numbers.join("|")}) exit ${code};; esac`;
const runFolders = (home) => readFileSync(join(home, "full-runs"), "utf8").split("\n").filter(Boolean);
const reviewCopyOf = (home, name) => readFileSync(join(folder(home), "reviews", `${name}.md`), "utf8");
const FLAKY = /passed at its second run: flaky/;
const NOTE_LINE = /^.*passed at its second run: flaky.*$/m;

test("CHK-D7: a full check that fails then passes delivers the branch in the same attempt, said flaky in the loop's log, the checks record and the review copy; both logs kept", () => {
  const home = makeHome("flaky", { roadmap: "- a: First\n", settings: { fullCheckCommand: `${RUN}; [ -e leftover.txt ] && exit 0; touch leftover.txt; exit 1` } });
  step(home);
  let stdout = "";
  for (let index = 0; index < 20 && taskState(home, "a").state === "running"; index += 1) {
    spawnSync("sleep", ["0.2"]);
    stdout += step(home).stdout;
  }
  const task = taskState(home, "a");
  assert.equal(task.state, "done", JSON.stringify(task));
  assert.equal(task.attempts.length, 1, "no attempt spent");
  const folders = runFolders(home);
  assert.equal(folders.length, 2);
  assert.equal(folders[0], folders[1], "the same clean copy, with the ignored files the first run left in it");
  assert.equal(existsSync(folders[0]), false, "removed after");
  assert.match(stdout, FLAKY);
  const record = checksRecordOf(home, "a");
  assert.deepEqual([record.sha, record.result, record.level], [mailboxTip(home, "feat/a"), "pass", "full"]);
  assert.match(record.note, FLAKY);
  const firstLog = join(dirname(record.log), `${task.attempts[0].session}.check.log`);
  assert.notEqual(record.log, firstLog);
  assert.ok(record.note.includes(firstLog), record.note);
  assert.deepEqual([firstLog, record.log].map((path) => readFileSync(path, "utf8").match(/run number \d+/g)), [["run number 1"], ["run number 2"]], "one log a run");
  const copy = reviewCopyOf(home, "a").split("\n");
  assert.deepEqual([copy[2], copy[3], copy[5]], ["Stack: 1 of 1 on feat/a, base main", "", ""]);
  assert.match(copy[4], FLAKY);
  assert.doesNotMatch(git(join(home, "mailbox.git"), "show", "feat/a:docs/reports/2026-12-07-2300Z_none_a.md"), FLAKY, "the branch's own document is untouched");
  step(home);
  assert.equal(fullRuns(home), 2, "the tip is fully checked: nothing runs again");
});

test("CHK-D7: a full check that passes at once runs once and is not said flaky", () => {
  const home = makeHome("flaky-not", { roadmap: "- a: First\n", settings: { fullCheckCommand: RUN } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.equal(fullRuns(home), 1);
  assert.equal(checksRecordOf(home, "a").note, undefined);
  assert.doesNotMatch(reviewCopyOf(home, "a"), FLAKY);
});

test("CHK-D7: a second failure fails the attempt, both logs named to the retry; never a third run", () => {
  const home = makeHome("flaky-fails", { roadmap: "- a: First\n", settings: { fullCheckCommand: failingAt([1, 2]), maxAttempts: 2 } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "waiting", JSON.stringify(task));
  assert.equal(fullRuns(home), 2);
  assert.deepEqual(mailboxBranches(home), ["main"]);
  const { check, reason } = task.attempts[0];
  assert.match(reason, /^the full check failed \(exit 1\)/);
  assert.match(check.tail, /run number 2/);
  assert.deepEqual([check.firstLog, check.log].map((path) => readFileSync(path, "utf8").match(/run number \d+/g)), [["run number 1"], ["run number 2"]]);
  step(home);
  for (const log of [check.firstLog, check.log]) assert.ok(taskCalls(home).at(-1).includes(log), log);
});

test("CHK-D7: no second run with fullCheckRuns 1, after an environment failure (75), or past the time limit", () => {
  const cases = [
    ["flaky-off", { fullCheckCommand: failingAt([1]), fullCheckRuns: 1 }, "waiting"],
    ["flaky-env", { fullCheckCommand: failingAt([1], 75) }, "blocked"],
    // 0.001 hour: 3.6 s.
    ["flaky-timeout", { fullCheckCommand: `${RUN}; [ $n -gt 1 ] || exec sleep 20`, taskHours: 0.001 }, "waiting", /timed out/],
  ];
  for (const [name, settings, state, reason = /exit/] of cases) {
    const home = makeHome(name, { roadmap: "- a: First\n", settings });
    step(home);
    const task = settle(home, "a");
    assert.equal(task.state, state, `${name}: ${JSON.stringify(task)}`);
    assert.equal(fullRuns(home), 1, name);
    assert.match(task.attempts[0].reason, reason, name);
    assert.equal(task.attempts[0].check.firstLog, undefined, name);
    assert.deepEqual(mailboxBranches(home), ["main"], name);
  }
});

for (const [what, command] of [
  ["edited", 'grep -q fixed README.md && exit 0; echo fixed >> README.md; exit 1'],
  ["added", '[ -e snapshot.txt ] && exit 0; echo new > snapshot.txt; exit 1'],
  ["committed", '[ "$(git log -1 --format=%s)" = "fix: in the copy" ] && exit 0; git commit -q --allow-empty -m "fix: in the copy"; exit 1'],
]) {
  test(`CHK-D7, CHK-R4: a second run that would pass on what the first ${what} fails: it checks the tip too, nothing is pushed`, () => {
    const home = makeHome(`flaky-${what}`, { roadmap: "- a: First\n", settings: { fullCheckCommand: `${RUN}; ${command}` } });
    step(home);
    const task = settle(home, "a");
    assert.equal(task.state, "waiting", JSON.stringify(task));
    assert.equal(fullRuns(home), 2);
    assert.ok(task.attempts[0].check.firstLog);
    assert.deepEqual(mailboxBranches(home), ["main"]);
  });
}

test("CHK-D7: a copy that can't be put back at the tip gets no second run: the first failure stands, the reason said", () => {
  const home = makeHome("flaky-no-restore", { roadmap: "- a: First\n", settings: { fullCheckCommand: `${RUN}; [ $n -gt 1 ] || { rm .git; exit 1; }`, maxAttempts: 1 } });
  step(home);
  let stdout = "";
  for (let index = 0; index < 20 && taskState(home, "a").state === "running"; index += 1) {
    spawnSync("sleep", ["0.2"]);
    stdout += step(home).stdout;
  }
  const task = taskState(home, "a");
  assert.equal(task.state, "blocked", JSON.stringify(task));
  assert.equal(fullRuns(home), 1);
  assert.match(task.attempts[0].reason, /^the full check failed \(exit 1\)/);
  assert.equal(task.attempts[0].check.firstLog, undefined);
  assert.match(stdout, /no second run: /);
  assert.deepEqual(mailboxBranches(home), ["main"]);
});

test("CHK-D7: an environment failure (75) at the second run blocks the task, both logs in its question", () => {
  const home = makeHome("flaky-then-env", { roadmap: "- a: First\n", settings: { fullCheckCommand: `${RUN}; [ $n = 1 ] && exit 1; exit 75` } });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "blocked");
  assert.equal(fullRuns(home), 2);
  const { check } = task.attempts[0];
  for (const log of [check.firstLog, check.log]) assert.ok(task.question.includes(log), task.question);
});

test("CHK-D7, CHK-R6: a refreshed tip's full check that passes at its second run: ready, said flaky in the record and the review copy", () => {
  const home = makeHome("flaky-refreshed", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: failingAt([2]) } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.doesNotMatch(reviewCopyOf(home, "a"), FLAKY);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(fullRuns(home), 3);
  const record = checksRecordOf(home, "a");
  assert.deepEqual([record.sha, record.result, record.level], [mailboxTip(home, "feat/a"), "pass", "full"]);
  assert.match(record.note, FLAKY);
  assert.match(reviewCopyOf(home, "a"), FLAKY);
  assert.equal(git(folder(home), "status", "--porcelain"), "", "both committed");
});

test("CHK-D7, CHK-D8: a stack's top that passes at its second run: the branch below, covered by it, is said flaky too", () => {
  const home = makeHome("flaky-through", { roadmap: "- a: First\n- b: Second\n  - after: a\n", settings: { checkCommand: "true", fullCheckCommand: failingAt([3]) } });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(fullRuns(home), 4);
  assert.match(checksRecordOf(home, "a").note, /^full check: passed through feat\/b at its second run: flaky/);
  assert.match(reviewCopyOf(home, "a"), /at its second run: flaky/);
});

test("CHK-D7, CHK-R6: a flaky branch refreshed to a tip that passes at once is no longer said flaky", () => {
  const home = makeHome("flaky-then-clean", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: failingAt([1]) } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.match(reviewCopyOf(home, "a"), FLAKY);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(fullRuns(home), 3);
  const record = checksRecordOf(home, "a");
  assert.deepEqual([record.sha, record.level, record.note], [mailboxTip(home, "feat/a"), "full", undefined]);
  assert.doesNotMatch(reviewCopyOf(home, "a"), FLAKY);
});

test("CHK-D7, CHK-R6: a refreshed tip's full check that fails twice is a fail, its record naming both logs", () => {
  const home = makeHome("flaky-refreshed-fails", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: failingAt([2, 3]) } });
  step(home);
  const { session } = settle(home, "a").attempts[0];
  const firstLog = join(home, ".agent-workflow", "logs", "shop", "director", "sessions", `${session}.check.log`);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const record = checksRecordOf(home, "a");
  assert.equal(record.result, "fail");
  assert.doesNotMatch(record.note, FLAKY);
  for (const log of [firstLog, record.log]) assert.ok(record.note.includes(log), record.note);
  assert.notEqual(record.log, firstLog);
  assert.match(readFileSync(record.log, "utf8"), /run number 3/);
});

test("CHK-D7, CHK-R7: an upkeep's result that passes at its second run is pushed, said flaky", () => {
  const upkeep = makeHome("flaky-upkeep", { roadmap: "- a: First\n", settings: { checkCommand: "true", fullCheckCommand: failingAt([2]) } });
  writeFileSync(join(upkeep, "upkeep.mode"), "resolve\n");
  step(upkeep);
  settle(upkeep, "a");
  moveMain(upkeep, "work-a.txt", "main's own\n");
  step(upkeep);
  settleUpkeep(upkeep, "a");
  assert.ok(isAncestor(upkeep, "main", "feat/a"), "pushed");
  assert.match(checksRecordOf(upkeep, "a").note, FLAKY);
  assert.match(reviewCopyOf(upkeep, "a"), FLAKY);
});

test("CHK-D7, CHK-R7: an impact's result that passes at its second run is pushed, said flaky", () => {
  const { home } = correctedStack("flaky-impact", { impactModes: ["change", "unchanged"], settings: { fullCheckCommand: `case "$(git log -1 --format=%s)" in *"as the correction below"*) ${failingAt([1])};; esac` } });
  step(home);
  settleImpact(home, "b");
  assert.equal(fullRuns(home), 2);
  assert.equal(checksRecordOf(home, "b").sha, mailboxTip(home, "feat/b"));
  assert.match(checksRecordOf(home, "b").note, FLAKY);
  assert.match(reviewCopyOf(home, "b"), FLAKY);
});

test("CHK-D7, REV-D11: the review copy rewritten for a new base, its tip unmoved, still says its check was flaky", () => {
  const home = makeHome("flaky-rebased", { roadmap: "- a: First\n- b: Second\n  - after: a\n", settings: { fullCheckCommand: failingAt([2]) } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  const line = reviewCopyOf(home, "b").match(NOTE_LINE)?.[0];
  assert.ok(line);
  const tip = mailboxTip(home, "feat/b");
  // main moved to a's tip itself: b already follows it, only its base changes.
  git(join(home, "mailbox.git"), "update-ref", "refs/heads/main", mailboxTip(home, "feat/a"));
  step(home);
  assert.equal(mailboxTip(home, "feat/b"), tip);
  assert.match(reviewCopyOf(home, "b"), /^Stack: 2 of 2 on feat\/a, base main$/m);
  assert.equal(reviewCopyOf(home, "b").match(NOTE_LINE)?.[0], line);
});

// CUT-R6: the general review by another model, once a setting names its command.
const GENERAL_REVIEW = { generalReviewCommand: "bash ~/other-review.sh" };
const NOT_ATTEMPTED = "General review: not run (not attempted)";

test("CUT-R6: without the setting, nothing about a general review is asked, judged or written", () => {
  const home = makeHome("general-unset", { roadmap: "- a: First\n" });
  step(home);
  const task = settle(home, "a");
  assert.equal(task.state, "done");
  for (const text of [taskCalls(home)[0], JSON.stringify(task), reviewCopyOf(home, "a")]) assert.doesNotMatch(text, /general.?review/i);
});

test("CUT-R6: a session that ran the command, even answered with an error, or whose review document says why not, is delivered at once", () => {
  for (const mode of ["done-general", "done-notrun"]) {
    const home = makeHome(`general-${mode}`, { roadmap: "- a: First\n", modes: [mode], settings: GENERAL_REVIEW });
    step(home);
    const task = settle(home, "a");
    assert.deepEqual([task.state, task.attempts.length], ["done", 1], JSON.stringify(task));
    assert.ok(!reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
  }
});

test("CUT-R6, CUT-Q13: with neither, refused once, the attempt not counted; then delivered, the review copy saying so, still after a refresh", () => {
  const home = makeHome("general-missing", { roadmap: "- a: First\n", settings: { ...GENERAL_REVIEW, maxAttempts: 1, checkCommand: "true", fullCheckCommand: RECORD_CHECK } });
  step(home);
  const refused = settle(home, "a");
  assert.deepEqual([refused.state, refused.attempts[0].result], ["waiting", "incomplete"], JSON.stringify(refused));
  assert.deepEqual(checksRan(home), []);
  assert.ok(!mailboxBranches(home).includes("feat/a"));
  assert.equal(settle(home, "a").state, "done");
  assert.match(taskCalls(home)[1], /attempt 1: incomplete \(.*run its command.*General review: not run \(<reason>\)/);
  assert.match(reviewCopyOf(home, "a"), /^# feat: a\n\nStack: [^\n]*\n\nGeneral review: not run \(not attempted\)\n/);
  const delivered = mailboxTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.notEqual(mailboxTip(home, "feat/a"), delivered, "refreshed");
  assert.equal(reviewCopyOf(home, "a").split(NOT_ATTEMPTED).length, 2, "said once");
});

test("CUT-R6, CUT-Q13: a refusal for a missing agent or review document names the general review too, is a failed attempt, and is the one refusal", () => {
  for (const [mode, refusal] of [["done-norisk", /no run of the reviewer-risk agent:.*general review/], ["done-noreview", /^no review document: .*general review/]]) {
    const home = makeHome(`general-and-${mode}`, { roadmap: "- a: First\n", modes: [mode, "done"], settings: GENERAL_REVIEW });
    step(home);
    const [attempt] = settle(home, "a").attempts;
    assert.equal(attempt.result, "failed");
    assert.match(attempt.reason, refusal);
    const task = settle(home, "a");
    assert.deepEqual([task.state, task.attempts.length], ["done", 2], JSON.stringify(task));
    assert.ok(reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
  }
});

test("CUT-R6: a correction is judged as a task is: refused once on its own count, then delivered with a run, the copy's line gone", () => {
  const home = makeHome("general-correction", { roadmap: "- a: First\n", modes: ["done", "done", "correct", "correct-general"], settings: { ...GENERAL_REVIEW, maxAttempts: 1 } });
  step(home);
  settle(home, "a");
  settle(home, "a");
  assert.ok(reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
  writeCorrection(home, "20261215T100000Z", "a");
  step(home);
  assert.equal(settle(home, "a").attempts.at(-1).result, "incomplete");
  const task = settle(home, "a");
  assert.deepEqual([task.state, task.attempts.length], ["done", 4], JSON.stringify(task));
  for (const call of taskCalls(home)) assert.ok(call.includes("`bash ~/other-review.sh origin/main`"), call);
  assert.ok(!reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
});

test("CUT-R6, DIR-R1: a session is judged by the command its prompt gave: one set or changed while it ran refuses nothing", () => {
  for (const [name, mode, settings] of [["set", "done", {}], ["changed", "done-general", GENERAL_REVIEW]]) {
    const home = makeHome(`general-${name}-meanwhile`, { roadmap: "- a: First\n", modes: [mode], settings });
    step(home);
    writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ fullCheckCommand: "true", generalReviewCommand: "bash ~/new-review.sh" }));
    const task = settle(home, "a");
    assert.deepEqual([task.state, task.attempts.length], ["done", 1], JSON.stringify(task));
    assert.ok(!reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
  }
});

// ROL-S24 (ROL-R16): a correction interrupts the running task, which goes on afterwards from where it was.
const sessionLog = (home, attempt) => join(home, ".agent-workflow", "logs", "shop", "director", "sessions", attempt.session);
/** The task's session has started: its log holds its id and its finished reviews. */
const waitSession = (home, id) =>
  waitFor(() => /"tool_use_id":"t-arbiter","status":"completed"/.test(readFileSync(sessionLog(home, taskState(home, id).attempts.at(-1)), "utf8")), `the session of ${id}`);
/** a delivered, then b's session running in the checkout with something uncommitted. */
const buildingHome = (name, { modes, settings = {} }) => {
  const home = makeHome(name, { roadmap: "- a: First\n- b: Second\n", modes: ["done", "sleep", ...modes], settings });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  waitFor(() => existsSync(join(shop(home), "half-b.txt")), "b's work");
  return home;
};
const results = (home, id) => taskState(home, id).attempts.map((attempt) => attempt.result);
const isRunning = (home, id) => taskState(home, id).state === "running" && taskState(home, id).attempts.at(-1).result === undefined;

test("ROL-R16, CHK-R9: a correction of a delivered branch interrupts the running task, runs, then the same session goes on, before any refresh; its earlier reviews count", () => {
  const home = buildingHome("interrupt-resume", { modes: ["correct", "done-noagents"], settings: { maxAttempts: 1 } });
  const file = writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  const [interrupted] = taskState(home, "b").attempts;
  assert.equal(taskState(home, "b").state, "waiting");
  assert.equal(interrupted.result, "interrupted");
  assert.ok(interrupted.reason.includes(file), interrupted.reason);
  assert.match(interrupted.sessionId, /^[0-9a-f-]{36}$/);
  assert.ok(existsSync(join(home, "interrupted")), "the session got SIGINT");
  assert.equal(git(shop(home), "log", "-1", "--format=%B", "feat/b"), keptWork("b", "interrupted"));
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(settle(home, "a").state, "done");
  assert.deepEqual(correctionsIn(home, "done"), [file]);
  const settingsPath = join(folder(home), "settings.json");
  const settings = readFileSync(settingsPath, "utf8");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(settings), quota: { fiveHourPercent: 0 } }));
  step(home);
  assert.deepEqual([taskState(home, "b").state, ...results(home, "b")], ["waiting", "interrupted"], "ROL-R14: a resumed session passes the quota gate too");
  writeFileSync(settingsPath, settings);
  moveMain(home, "news.txt", "news\n");
  const resumed = step(home);
  assert.match(resumed.stdout, /b: started attempt 2 on feat\/b/);
  assert.doesNotMatch(resumed.stdout, /merged into feat\/a/, "the refreshes wait");
  assert.equal(taskState(home, "b").attempts[1].continues, interrupted.sessionId);
  const call = taskCalls(home).at(-1);
  assert.ok(call.includes(`\n--resume\n${interrupted.sessionId}\n`), call);
  assert.ok(call.includes("\n--output-format\nstream-json\n--verbose\n--model\nsonnet\n--effort\nmedium\n"), call);
  assert.match(call, /interrupted/);
  assert.match(call, /main.*merged/);
  assert.ok(call.includes(join(folder(home), "tasks", "b.outcome.json")));
  const done = settle(home, "b");
  assert.equal(done.state, "done", JSON.stringify(done));
  assert.deepEqual(results(home, "b"), ["interrupted", "done"]);
  assert.ok(mailboxBranches(home).includes("feat/b"));
});

test("ROL-R16, CHK-R9: a session that can't be resumed: a new attempt from the kept work, still not counted, judged on its own log", () => {
  const home = buildingHome("interrupt-gone", { modes: ["correct", "done-noagents", "done"], settings: { maxAttempts: 2 } });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(home, "transcript.gone"), "");
  step(home);
  assert.equal(settle(home, "b").state, "waiting");
  const notResumed = taskState(home, "b").attempts[1];
  assert.deepEqual([notResumed.result, notResumed.notResumed], ["interrupted", true]);
  assert.match(notResumed.reason, /No conversation found/);
  step(home);
  const call = taskCalls(home).at(-1);
  assert.doesNotMatch(call, /--resume/);
  assert.match(call, /Your task, one roadmap item: b: Second/);
  assert.match(call, /attempt 1: interrupted/);
  assert.match(call, /chore: keep the unfinished work of b/, "the kept work is named");
  assert.ok(existsSync(join(shop(home), "half-b.txt")), "it starts from the kept work");
  assert.equal(settle(home, "b").state, "waiting");
  assert.match(taskState(home, "b").attempts[2].reason, /no run of the/, "the first session's reviews don't count for it");
  step(home);
  assert.equal(settle(home, "b").state, "done", "one failure in all");
  assert.deepEqual(results(home, "b"), ["interrupted", "interrupted", "failed", "done"]);
});

test("ROL-R16, ROL-R21: a task interrupted twice in a row finishes first; the status says that the correction waits for it, then no longer", () => {
  const home = buildingHome("interrupt-twice", { modes: ["correct", "sleep", "correct", "sleep", "correct"] });
  for (const stamp of ["20261227T080000Z", "20261227T090000Z"]) {
    waitSession(home, "b");
    writeCorrection(home, stamp, "a");
    step(home);
    step(home);
    assert.equal(settle(home, "a").state, "done");
    step(home);
    assert.ok(isRunning(home, "b"));
  }
  waitSession(home, "b");
  const file = writeCorrection(home, "20261227T100000Z", "a");
  const held = step(home);
  assert.deepEqual(results(home, "b"), ["interrupted", "interrupted", undefined]);
  assert.ok(held.stdout.includes(`correction ${file} waits`), held.stdout);
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.match(statusOf(home).correctionWaits.reason, /b.*twice/);
  process.kill(-taskState(home, "b").attempts.at(-1).pid, "SIGKILL");
  settle(home, "b");
  assert.match(step(home).stdout, /a: started attempt 4 on feat\/a .*correction/);
  assert.equal(statusOf(home).correctionWaits, undefined);
});

test("ROL-R16: an answer to a blocked task, a file for the running task itself, or one sent while a correction runs interrupts nothing", () => {
  const home = makeHome("interrupt-none", { roadmap: "- a: First\n- b: Second\n", modes: ["blocked", "sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  step(home);
  waitSession(home, "b");
  writeCorrection(home, "20261227T080000Z", "a");
  writeCorrection(home, "20261227T080000Z", "b");
  step(home);
  assert.ok(isRunning(home, "b"));
  stopAll(home);
  const correcting = makeHome("interrupt-correction", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "done", "sleep"] });
  buildAll(correcting, ["a", "b"]);
  writeCorrection(correcting, "20261227T080000Z", "a");
  step(correcting);
  waitSession(correcting, "a");
  writeCorrection(correcting, "20261227T090000Z", "b");
  step(correcting);
  assert.ok(isRunning(correcting, "a"), "a correction is never interrupted by another");
  stopAll(correcting);
});

test("ROL-R16: the session of an answer to a blocked task isn't interrupted (until ROL-S13), and the status says that the correction waits for it", () => {
  const home = makeHome("interrupt-answer-runs", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "blocked", "sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.equal(settle(home, "b").state, "blocked");
  writeCorrection(home, "20261227T080000Z", "b");
  step(home);
  waitSession(home, "b");
  const file = writeCorrection(home, "20261227T090000Z", "a");
  step(home);
  assert.ok(isRunning(home, "b"));
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.match(statusOf(home).correctionWaits.reason, /\bb\b/);
  stopAll(home);
});

test("ROL-R16: correctionsInterrupt off: the running task goes on, and the status says why the correction waits", () => {
  const home = buildingHome("interrupt-off", { modes: [], settings: { correctionsInterrupt: false } });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.ok(isRunning(home, "b"));
  assert.match(statusOf(home).correctionWaits.reason, /correctionsInterrupt/);
  stopAll(home);
});

test("ROL-R16, DSK-R1: while the quota, the full check's or the disk's hold is on, nothing is interrupted, no Docker cleanup runs, the status says why; lifted, it interrupts", () => {
  const home = buildingHome("interrupt-holds", { modes: [] });
  const settingsPath = join(folder(home), "settings.json");
  const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  writeCorrection(home, "20261227T080000Z", "a");
  const dockerCalls = () => readFileSync(join(home, "docker.calls"), "utf8");
  const before = dockerCalls();
  const heldBy = (reason) => {
    step(home);
    assert.ok(isRunning(home, "b"), String(reason));
    assert.match(statusOf(home).correctionWaits.reason, reason);
  };
  writeFileSync(settingsPath, JSON.stringify({ ...settings, quota: { fiveHourPercent: 0 } }));
  heldBy(/quota/);
  writeFileSync(settingsPath, JSON.stringify({ ...settings, fullCheckCommand: null }));
  heldBy(/fullCheckCommand/);
  writeFileSync(settingsPath, JSON.stringify(settings));
  writeFileSync(join(home, "free.bytes"), "0");
  heldBy(/free|disk/);
  assert.equal(dockerCalls(), before);
  rmSync(join(home, "free.bytes"));
  step(home);
  assert.deepEqual(results(home, "b"), ["interrupted"]);
  assert.equal(statusOf(home).correctionWaits, undefined);
});

test("ROL-R16, DIR-R6: with several tasks running, all are interrupted; none goes on beside the correction, then each does in its own session and worktree", () => {
  const home = makeHome("interrupt-several", { roadmap: "- a: A\n  - areas: a\n", modes: ["done", "sleep", "sleep", "correct", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(folder(home), "roadmap.md"), "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n");
  step(home);
  step(home);
  for (const id of ["b", "c"]) waitSession(home, id);
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  const ids = ["b", "c"].map((id) => taskState(home, id).attempts[0].sessionId);
  for (const id of ["b", "c"]) assert.deepEqual(results(home, id), ["interrupted"], id);
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  step(home);
  for (const id of ["b", "c"]) assert.deepEqual(results(home, id), ["interrupted"], `${id} waits for the correction`);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  step(home);
  for (const [index, id] of ["b", "c"].entries()) {
    assert.ok(isRunning(home, id), id);
    assert.equal(taskState(home, id).attempts[1].continues, ids[index]);
    assert.equal(taskState(home, id).attempts[1].checkout, worktree(home, id));
  }
  // One interrupted twice already must finish first: interrupting the other alone would gain nothing.
  const twice = taskState(home, "b");
  writeFileSync(join(folder(home), "tasks", "b.json"), JSON.stringify({ ...twice, attempts: [twice.attempts[0], ...twice.attempts] }));
  writeCorrection(home, "20261227T090000Z", "a");
  step(home);
  for (const id of ["b", "c"]) assert.ok(isRunning(home, id), id);
  assert.match(statusOf(home).correctionWaits.reason, /b.*twice/);
  stopAll(home);
});

test("ROL-R16, DIR-R16: interrupted tasks go on one at a time in the checkout once the proof of several builders is gone", () => {
  const home = makeHome("interrupt-unproven", { roadmap: "- a: A\n  - areas: a\n", modes: ["done", "sleep", "sleep", "correct", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(folder(home), "roadmap.md"), "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n");
  step(home);
  step(home);
  for (const id of ["b", "c"]) waitSession(home, id);
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  step(home);
  assert.equal(settle(home, "a").state, "done");
  rmSync(join(folder(home), "builders-proof.json"));
  step(home);
  waitSession(home, "b");
  step(home);
  assert.ok(isRunning(home, "b"));
  assert.deepEqual(results(home, "c"), ["interrupted"], "no second session in the checkout");
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/b", "b's session keeps its branch");
  process.kill(-taskState(home, "b").attempts.at(-1).pid, "SIGKILL");
  settle(home, "b");
  step(home);
  assert.ok(isRunning(home, "c"), "c goes on once b's session has ended");
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/c");
  stopAll(home);
});

test("ROL-R16: an interrupted task is recorded before the full check of one that had already ended, which a killed loop may never finish", () => {
  const home = makeHome("interrupt-recorded", { roadmap: "- a: A\n  - areas: a\n", modes: ["done", "done", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(home, "final.sh"), 'while [ ! -f "$HOME/go" ]; do sleep 0.2; done\n');
  writeFileSync(join(folder(home), "roadmap.md"), "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n");
  step(home);
  step(home);
  waitSession(home, "c");
  writeFileSync(join(home, "go"), "");
  const { pid } = taskState(home, "b").attempts[0];
  waitFor(() => !existsSync(`/proc/${pid}`), "the end of b's session");
  const settingsPath = join(folder(home), "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, "utf8")), fullCheckCommand: 'cp "$HOME/director/shop/tasks/c.json" "$HOME/during.json"' }));
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.deepEqual(results(home, "b"), ["done"]);
  const during = JSON.parse(readFileSync(join(home, "during.json"), "utf8"));
  assert.deepEqual([during.state, during.attempts[0].result], ["waiting", "interrupted"]);
});

test("DIR-R11: the full check of a task that ended in the same step is no part of a running one's time limit", () => {
  const home = makeHome("interrupt-slow-check", { roadmap: "- a: A\n  - areas: a\n", modes: ["done", "done", "sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(home, "final.sh"), 'while [ ! -f "$HOME/go" ]; do sleep 0.2; done\n');
  writeFileSync(join(folder(home), "roadmap.md"), "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n");
  step(home);
  step(home);
  waitSession(home, "c");
  writeFileSync(join(home, "go"), "");
  const { pid } = taskState(home, "b").attempts[0];
  waitFor(() => !existsSync(`/proc/${pid}`), "the end of b's session");
  const settingsPath = join(folder(home), "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, "utf8")), taskHours: 1, fullCheckCommand: "sleep 12" }));
  // c has ten seconds left when the step starts; b's check, before it, takes twelve.
  const c = taskState(home, "c");
  const startedAt = new Date(Date.now() - 3_600_000 + 10_000).toISOString();
  writeFileSync(join(folder(home), "tasks", "c.json"), JSON.stringify({ ...c, attempts: [{ ...c.attempts[0], startedAt }] }));
  step(home);
  assert.deepEqual(results(home, "b"), ["done"]);
  assert.ok(isRunning(home, "c"), JSON.stringify(taskState(home, "c")));
  stopAll(home);
});

test("ROL-Q20, DIR-D19: a correction ends a running fill as a stop does: its valid items kept, then the correction runs", () => {
  const home = makeHome("interrupt-fill", { roadmap: "- a: First\n", modes: ["done", "correct"], settings: { keepGoing: true }, fills: ["fill-sleep"] });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  waitFor(() => existsSync(join(fillWork(home), "roadmap.md")) && readFileSync(join(fillWork(home), "roadmap.md"), "utf8").includes("b1"), "the fill's half item");
  writeCorrection(home, "20261227T080000Z", "a");
  const settingsPath = join(folder(home), "settings.json");
  const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  for (const [change, reason] of [[{ correctionsInterrupt: false }, /correctionsInterrupt/], [{ quota: { fiveHourPercent: 0 } }, /quota/]]) {
    writeFileSync(settingsPath, JSON.stringify({ ...settings, ...change }));
    step(home);
    assert.equal(JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8")).running, true, String(reason));
    assert.match(statusOf(home).correctionWaits.reason, reason);
  }
  writeFileSync(settingsPath, JSON.stringify(settings));
  step(home);
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m);
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
});

test("ROL-R16, FLW-R4: a correction that arrives during a round of refreshes starts before the next branch is refreshed", () => {
  const arrives = 'if [ -f "$HOME/late.md" ]; then mkdir -p "$HOME/director/shop/corrections"; mv "$HOME/late.md" "$HOME/director/shop/corrections/20261227T080000Z-a.md"; fi';
  const home = makeHome("interrupt-refreshes", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "done", "correct"], settings: { checkCommand: arrives } });
  buildAll(home, ["a", "b"]);
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n- c: Third\n");
  moveMain(home, "news.txt", "news\n");
  writeFileSync(join(home, "late.md"), REMARK);
  const round = step(home);
  assert.match(round.stdout, /main merged into feat\/a, checked and pushed/);
  assert.doesNotMatch(round.stdout, /merged into feat\/b/);
  assert.equal(taskState(home, "c"), undefined, "no item starts either");
  const next = step(home);
  assert.match(next.stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.doesNotMatch(next.stdout, /merged into feat\/b/);
  assert.equal(settle(home, "a").state, "done");
  assert.match(step(home).stdout, /main merged into feat\/b, checked and pushed/);
});

test("ROL-R16: --dry-run says that it would interrupt, and interrupts nothing", () => {
  const home = buildingHome("interrupt-dry", { modes: [] });
  writeCorrection(home, "20261227T080000Z", "a");
  const before = statusOf(home);
  const result = run(home, "--dry-run", "--once", "shop");
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(statusOf(home), before);
  assert.match(result.stdout, /\(dry run\) b: would end its attempt as interrupted/);
  assert.ok(isRunning(home, "b"));
  assert.equal(existsSync(join(home, "interrupted")), false);
  stopAll(home);
});

// ROL-S29 (ROL-R13, R16): every known correction interrupts, whoever or whatever caused it; what repairs nothing waits.
/** These items delivered, each on main, then `last`'s session running in the checkout; `upkeeps`: the upkeep sessions' modes. */
const repairHome = (name, { ids = ["a"], last = "z", roadmap, modes = ["sleep"], upkeeps = ["ours"], settings = {} } = {}) => {
  const home = makeHome(name, { roadmap: roadmap ?? [...ids, last].map((id) => `- ${id}: Item ${id}\n`).join(""), modes: [...ids.map(() => "done"), ...modes], settings });
  writeFileSync(join(home, "upkeep.mode"), `${upkeeps.join("\n")}\n`);
  buildAll(home, ids);
  step(home);
  waitSession(home, last);
  const place = settings.maxConcurrentTasks > 1 ? worktree(home, last) : shop(home);
  waitFor(() => existsSync(join(place, `half-${last}.txt`)), `${last}'s work`);
  return home;
};
/** A git repository left in the corrector's worktree, which git clean keeps: no job can start there (ROL-D22). */
const blockCorrector = (home) => {
  if (!existsSync(corrector(home))) git(shop(home), "worktree", "add", "-q", "--detach", corrector(home), "origin/main");
  mkdirSync(join(corrector(home), "nested"));
  git(join(corrector(home), "nested"), "init", "-q");
  writeFileSync(join(corrector(home), "nested", "x"), "x\n");
};
/** Another clone commits a file on a branch of the mailbox and pushes it. */
const pushByHand = (home, branch, file, text) => {
  const other = existsSync(join(home, "by-hand")) ? join(home, "by-hand") : otherClone(home, "by-hand");
  git(other, "fetch", "-q");
  git(other, "switch", "-q", branch);
  commitFile(other, file, text, `feat: ${branch} gets ${file}`);
  git(other, "push", "-q", "origin", branch);
};

test("ROL-R16, FLW-R5: main moves during a session and two branches of two stacks conflict: one interruption, two upkeeps, then the session goes on; a clean refresh waits", () => {
  const home = repairHome("repair-two", { ids: ["a", "b", "d"] });
  const cleanTip = mailboxTip(home, "feat/d");
  moveMain(home, "work-a.txt", "main's own\n");
  moveMain(home, "work-b.txt", "main's own\n");
  step(home);
  const [interrupted] = taskState(home, "z").attempts;
  assert.equal(interrupted.result, "interrupted");
  assert.match(interrupted.reason, /feat\/a.*main conflicts with it/);
  assert.equal(git(shop(home), "log", "-1", "--format=%B", "feat/z"), keptWork("z", "interrupted"));
  assert.match(step(home).stdout, /a: main conflicts with feat\/a .*an upkeep session resolves it/);
  settleUpkeep(home, "a");
  assert.match(step(home).stdout, /b: main conflicts with feat\/b .*an upkeep session resolves it/);
  settleUpkeep(home, "b");
  for (const id of ["a", "b"]) assert.ok(isAncestor(home, "main", `feat/${id}`), id);
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  assert.deepEqual(results(home, "z"), ["interrupted", undefined], "one interruption for both");
  assert.equal(taskState(home, "z").attempts[1].continues, interrupted.sessionId);
  assert.equal(mailboxTip(home, "feat/d"), cleanTip, "no clean refresh that no correction needs");
  waitSession(home, "z");
  step(home);
  assert.ok(isRunning(home, "z"));
  stopAll(home);
});

test("ROL-R13: main moves during a session and merges cleanly everywhere: no interruption, no refresh; the pair of tips is asked of git once", async () => {
  const home = repairHome("repair-clean");
  const before = mailboxTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  const trace = join(home, "git.trace");
  const { child, output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "1000", GIT_TRACE: trace });
  const stepsSaid = () => output.stdout.split("z: its session is running").length - 1;
  try {
    for (let waited = 0; stepsSaid() < 4 && waited < 300; waited += 1) await delay(100);
    assert.ok(stepsSaid() >= 4, output.stdout + output.stderr);
    assert.ok(isRunning(home, "z"));
    assert.equal(mailboxTip(home, "feat/a"), before);
    const asked = readFileSync(trace, "utf8").split("\n").filter((line) => /built-in: git merge-tree/.test(line));
    assert.equal(asked.length, 1, asked.join("\n"));
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    await within(exit, 60_000, "the loop's end");
  } finally {
    child.kill();
  }
});

test("ROL-R16: a branch that moved by hand conflicts with the one above it: the branch below gets its clean refresh first, then the upkeep, then the session goes on; --dry-run says so", () => {
  const home = repairHome("repair-stack", { ids: ["a", "b"], roadmap: "- a: First\n- b: Second\n  - after: a\n- z: Last\n  - areas: z\n" });
  moveMain(home, "news.txt", "main moved\n");
  pushByHand(home, "feat/a", "work-b.txt", "a's own\n");
  step(home);
  assert.match(taskState(home, "z").attempts[0].reason, /feat\/b.*feat\/a conflicts with it/);
  const dry = run(home, "--dry-run", "--once", "shop");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /\(dry run\) would correct feat\/b .*before z goes on/);
  assert.doesNotMatch(dry.stdout, /would go on with z/);
  const repaired = step(home);
  assert.match(repaired.stdout, /a: main merged into feat\/a, checked and pushed[^]*b: feat\/a conflicts with feat\/b .*an upkeep session resolves it/);
  settleUpkeep(home, "b");
  assert.ok(isAncestor(home, "main", "feat/a") && isAncestor(home, "feat/a", "feat/b"));
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  stopAll(home);
});

test("ROL-R16, FLW-R6: an upkeep that asked the user never interrupts again for the same pair of tips; a new pair does", () => {
  const home = repairHome("repair-asked", { upkeeps: ["blocked"] });
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  step(home);
  settleUpkeep(home, "a");
  assert.ok(taskState(home, "a").notFollowing);
  step(home);
  waitSession(home, "z");
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted", undefined]);
  assert.equal(upkeepSeen(home).length, 1);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted", "interrupted"]);
});

test("ROL-R16, DIR-R6: interrupted twice in a row, whatever for, the item finishes first: the status says that the branch's correction waits, and no other item starts before it", () => {
  const roadmap = "- a: A\n  - areas: a\n- z: Z\n  - areas: z\n";
  const home = repairHome("repair-twice", { roadmap, settings: { maxConcurrentTasks: 2 } });
  const running = taskState(home, "z");
  const earlier = { ...running.attempts[0], result: "interrupted", reason: "interrupted for the correction 20261227T080000Z-a.md" };
  writeFileSync(join(folder(home), "tasks", "z.json"), JSON.stringify({ ...running, attempts: [earlier, { ...earlier, reason: "interrupted for the correction of feat/a" }, ...running.attempts] }));
  writeFileSync(join(folder(home), "roadmap.md"), `${roadmap}- y: Y\n  - areas: y\n`);
  moveMain(home, "work-a.txt", "main's own\n");
  const held = step(home);
  assert.ok(isRunning(home, "z"));
  const { branch, file, reason } = statusOf(home).correctionWaits;
  assert.deepEqual([branch, file], ["feat/a", undefined]);
  assert.match(reason, /main conflicts with it.*z.*twice/);
  assert.ok(held.stdout.includes("correction of feat/a waits"), held.stdout);
  assert.equal(taskState(home, "y"), undefined, "nothing else starts");
  process.kill(-running.attempts[0].pid, "SIGKILL");
  settle(home, "z");
  assert.match(step(home).stdout, /a: main conflicts with feat\/a .*an upkeep session resolves it/);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  assert.equal(taskState(home, "y"), undefined, "the upkeep goes first");
  assert.equal(statusOf(home).correctionWaits, undefined);
  stopAll(home);
});

test("ROL-R16: no branch's conflict interrupts while the quota gate would refuse its session, the corrector's worktree can't be used, or correctionsInterrupt is off", () => {
  const home = repairHome("repair-holds");
  const settingsPath = join(folder(home), "settings.json");
  const settings = JSON.parse(readFileSync(settingsPath, "utf8"));
  moveMain(home, "work-a.txt", "main's own\n");
  writeFileSync(settingsPath, JSON.stringify({ ...settings, correctionsInterrupt: false }));
  step(home);
  assert.ok(isRunning(home, "z"));
  assert.equal(statusOf(home).correctionWaits, undefined);
  writeFileSync(settingsPath, JSON.stringify({ ...settings, quota: { fiveHourPercent: 0 } }));
  step(home);
  assert.ok(isRunning(home, "z"));
  assert.deepEqual([statusOf(home).correctionWaits.branch, /quota/.test(statusOf(home).correctionWaits.reason)], ["feat/a", true]);
  writeFileSync(settingsPath, JSON.stringify(settings));
  blockCorrector(home);
  step(home);
  assert.ok(isRunning(home, "z"));
  assert.match(statusOf(home).correctionWaits.reason, /nested/);
  rmSync(join(corrector(home), "nested"), { recursive: true });
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted"], "lifted, it interrupts");
});

test("ROL-R16: an interrupted task goes on when the repair can't start any more: the corrector's worktree is no reason to hold it", () => {
  const home = repairHome("repair-stuck");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted"]);
  blockCorrector(home);
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  stopAll(home);
});

test("ROL-R16, ROL-D22: a repair the corrector's worktree can't make holds no other item beside a running one", () => {
  const roadmap = "- a: A\n  - areas: a\n- z: Z\n  - areas: z\n";
  const home = repairHome("repair-no-hold", { roadmap, settings: { maxConcurrentTasks: 2 } });
  writeFileSync(join(folder(home), "roadmap.md"), `${roadmap}- y: Y\n  - areas: y\n`);
  moveMain(home, "work-a.txt", "main's own\n");
  blockCorrector(home);
  step(home);
  assert.ok(isRunning(home, "z") && isRunning(home, "y"));
  assert.match(statusOf(home).correctionWaits.reason, /nested/);
  stopAll(home);
});

test("ROL-R16, FLW-R5: a check that failed after a refresh, its upkeep still due, interrupts", () => {
  const home = repairHome("repair-check", { upkeeps: ["fix-check"], settings: { checkCommand: "test ! -f news.txt" } });
  moveMain(home, "news.txt", "main moved\n");
  const upkeep = { state: "due", base: "main", tip: mailboxTip(home, "feat/a"), baseTip: mailboxTip(home, "main"), failure: { kind: "check", reason: "the check command failed (exit 1)" }, at: "2026-12-27T09:00:00.000Z" };
  writeFileSync(join(folder(home), "tasks", "a.json"), JSON.stringify({ ...taskState(home, "a"), upkeep }));
  step(home);
  assert.match(taskState(home, "z").attempts[0].reason, /feat\/a.*its check fails with main merged in/);
  assert.match(step(home).stdout, /a: feat\/a fails its check with main merged in .*an upkeep session fixes it/);
  settleUpkeep(home, "a");
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  stopAll(home);
});

test("ROL-R16, FLW-R11: an impact ready to start interrupts, and runs before the session goes on", () => {
  const home = repairHome("repair-impact", { ids: ["a", "b"], roadmap: "- a: First\n- b: Second\n  - after: a\n- z: Last\n  - areas: z\n" });
  const { tip } = taskState(home, "a");
  const impact = { state: "due", corrections: [{ task: "a", file: "20261227T080000Z-a.md", from: tip, to: tip }], at: "2026-12-27T09:00:00.000Z" };
  writeFileSync(join(folder(home), "tasks", "b.json"), JSON.stringify({ ...taskState(home, "b"), impact }));
  step(home);
  assert.match(taskState(home, "z").attempts[0].reason, /feat\/b.*impact/);
  assert.match(step(home).stdout, /b: an impact session checks feat\/b/);
  settleImpact(home, "b");
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  stopAll(home);
});

test("ROL-R16: the user's correction and a branch's conflict share one interruption, the user's first", () => {
  const home = repairHome("repair-both", { ids: ["a", "b"], modes: ["sleep", "correct", "sleep"] });
  moveMain(home, "work-b.txt", "main's own\n");
  const file = writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.ok(taskState(home, "z").attempts[0].reason.includes(file));
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(settle(home, "a").state, "done");
  assert.match(step(home).stdout, /b: main conflicts with feat\/b .*an upkeep session resolves it/);
  settleUpkeep(home, "b");
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  assert.deepEqual(results(home, "z"), ["interrupted", undefined]);
  stopAll(home);
});

/** a delivered, b blocked with its answer pending, then z's session running: an answer interrupts nothing. */
const answeredHome = (name) => {
  const home = makeHome(name, { roadmap: "- a: A\n- b: B\n- z: Z\n", modes: ["done", "blocked", "sleep", "done", "sleep"] });
  writeFileSync(join(home, "upkeep.mode"), "ours\n");
  buildAll(home, ["a"]);
  step(home);
  assert.equal(settle(home, "b").state, "blocked");
  step(home);
  waitSession(home, "z");
  waitFor(() => existsSync(join(shop(home), "half-z.txt")), "z's work");
  writeCorrection(home, "20261227T080000Z", "b");
  step(home);
  assert.ok(isRunning(home, "z"));
  moveMain(home, "work-a.txt", "main's own\n");
  return home;
};

test("ROL-R16, ROL-R22: the repair a session was interrupted for goes before an older answer to a blocked task, whose session would hold it", () => {
  const home = answeredHome("repair-answer");
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted"]);
  assert.match(step(home).stdout, /a: main conflicts with feat\/a .*an upkeep session resolves it/);
  assert.equal(taskState(home, "b").attempts.length, 1, "the answer waits");
  settleUpkeep(home, "a");
  assert.match(step(home).stdout, /b: started attempt 2 on feat\/b .*correction/);
  assert.equal(settle(home, "b").state, "done");
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  assert.deepEqual(results(home, "z"), ["interrupted", undefined]);
  stopAll(home);
});

test("ROL-R16, ROL-R22: with no task interrupted, a repair goes before an answer too; one that the corrector's worktree can't make doesn't hold it", () => {
  const ended = answeredHome("repair-answer-alone");
  process.kill(-taskState(ended, "z").attempts[0].pid, "SIGKILL");
  waitFor(() => !existsSync(`/proc/${taskState(ended, "z").attempts[0].pid}`), "the end of z's session");
  assert.notEqual(settle(ended, "z").state, "running");
  writeFileSync(join(folder(ended), "status.json"), JSON.stringify({ ...statusOf(ended), correctionWaits: { branch: "feat/a", reason: "z finishes first" } }));
  assert.match(step(ended).stdout, /a: main conflicts with feat\/a .*an upkeep session resolves it/);
  assert.equal(statusOf(ended).correctionWaits, undefined, "it waits no longer");
  assert.equal(taskState(ended, "b").attempts.length, 1);
  stopAll(ended);
  const held = answeredHome("repair-answer-held");
  step(held);
  assert.deepEqual(results(held, "z"), ["interrupted"]);
  blockCorrector(held);
  assert.match(step(held).stdout, /b: started attempt 2 on feat\/b .*correction/);
  stopAll(held);
});

test("ROL-R16: the fetch made while a session runs reads the mailbox's new tips and leaves the session's FETCH_HEAD alone", () => {
  const home = repairHome("repair-fetch-head");
  const fetchHead = join(shop(home), ".git", "FETCH_HEAD");
  writeFileSync(fetchHead, "the session's own\n");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.ok(isRunning(home, "z"));
  assert.equal(git(shop(home), "rev-parse", "origin/main"), mailboxTip(home, "main"));
  assert.equal(readFileSync(fetchHead, "utf8"), "the session's own\n");
  stopAll(home);
});

test("ROL-R16: repairs of both kinds go bases first: a ready impact below goes before the upkeep above it", () => {
  const home = repairHome("repair-order", { ids: ["a", "b"], roadmap: "- a: First\n- b: Second\n  - after: a\n- z: Last\n  - areas: z\n" });
  pushByHand(home, "feat/a", "work-b.txt", "a's own\n");
  const tip = mailboxTip(home, "feat/a");
  const impact = { state: "due", corrections: [{ task: "a", file: "20261227T080000Z-a.md", from: tip, to: tip }], at: "2026-12-27T09:00:00.000Z" };
  writeFileSync(join(folder(home), "tasks", "a.json"), JSON.stringify({ ...taskState(home, "a"), tip, impact }));
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted"]);
  assert.match(step(home).stdout, /a: an impact session checks feat\/a/);
  settleImpact(home, "a");
  assert.match(step(home).stdout, /b: feat\/a conflicts with feat\/b .*an upkeep session resolves it/);
  settleUpkeep(home, "b");
  assert.match(step(home).stdout, /z: started attempt 2 on feat\/z/);
  stopAll(home);
});

test("ROL-Q20, ROL-R16: a branch's conflict ends a running fill as the user's correction does: its valid items kept, the upkeep before any of them; not with correctionsInterrupt off", () => {
  const home = makeHome("repair-fill", { roadmap: "- a: First\n", settings: { keepGoing: true, correctionsInterrupt: false }, fills: ["fill-sleep"] });
  writeFileSync(join(home, "upkeep.mode"), "ours\n");
  buildAll(home, ["a"]);
  step(home);
  waitFor(() => existsSync(join(fillWork(home), "roadmap.md")) && readFileSync(join(fillWork(home), "roadmap.md"), "utf8").includes("b1"), "the fill's half item");
  moveMain(home, "work-a.txt", "main's own\n");
  step(home);
  assert.equal(JSON.parse(readFileSync(join(folder(home), "fill", "state.json"), "utf8")).running, true);
  assert.equal(statusOf(home).correctionWaits, undefined);
  const settingsPath = join(folder(home), "settings.json");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(readFileSync(settingsPath, "utf8")), correctionsInterrupt: true }));
  step(home);
  assert.match(folderLog(home), /^director: roadmap filled: b1$/m);
  assert.match(step(home).stdout, /a: main conflicts with feat\/a .*an upkeep session resolves it/);
  assert.equal(taskState(home, "b1"), undefined);
  stopAll(home);
});

test("CUT-R6, CUT-D22: in a stack, the prompt gives the command with the branch's own base", () => {
  const home = makeHome("general-stack", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done-general", "done-general", "correct-general"], settings: GENERAL_REVIEW });
  buildAll(home, ["a", "b"]);
  writeCorrection(home, "20261215T100000Z", "b");
  step(home);
  assert.equal(settle(home, "b").state, "done");
  const [first, second, corrected] = taskCalls(home);
  assert.ok(first.includes("`bash ~/other-review.sh origin/main`"));
  assert.ok(second.includes("`bash ~/other-review.sh origin/feat/a`"));
  assert.ok(corrected.includes("`bash ~/other-review.sh origin/feat/a`"), corrected);
});

// ROL-S2: the corrector's worktree (ROL-R8).
const corrector = (home) => join(home, "shop-corrector");
/** After a session: the corrector's worktree on no branch, at this commit, no merge open, nothing changed. */
const assertCorrectorClean = (home, tip) => {
  assert.deepEqual([git(corrector(home), "branch", "--show-current"), git(corrector(home), "rev-parse", "HEAD"), git(corrector(home), "status", "--porcelain")], ["", tip, ""]);
  assert.notEqual(spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: corrector(home) }).status, 0);
};
/** What a refresh must leave as it is in the checkout: its HEAD with every move of it, its index, its changes, its untracked files. */
const checkoutState = (home) => {
  const read = (...path) => readFileSync(join(shop(home), ...path));
  // First: a git status may write the index.
  const status = git(shop(home), "status", "--porcelain");
  return {
    head: read(".git", "HEAD").toString(),
    moves: read(".git", "logs", "HEAD").toString(),
    index: read(".git", "index").toString("base64"),
    status,
    changes: git(shop(home), "diff", "HEAD"),
  };
};
/** The refs of the commits the loop found and kept (refs/nbs/found/). */
const foundRefs = (home) => git(shop(home), "for-each-ref", "--format=%(refname)", "refs/nbs/found/").split("\n").filter(Boolean);
const LIGHT_PLACE = 'echo "$PWD [$(git branch --show-current)]" >> "$HOME/light.places"';
const lightPlaces = (home) => readFileSync(join(home, "light.places"), "utf8").split("\n").filter(Boolean);

test("ROL-R8, FLW-R4: a refresh runs in the corrector's worktree, detached, the same one each time; the checkout's HEAD, index and files, someone's changes included, stay as they were, said", () => {
  const home = makeHome("corrector-refresh", { roadmap: "- a: First\n", settings: { checkCommand: `${LIGHT_PLACE}; [ -e built.txt ] || git rev-parse HEAD > built.txt` } });
  writeFileSync(join(shop(home), ".git", "info", "exclude"), "built.txt\n");
  buildAll(home, ["a"]);
  git(shop(home), "switch", "-q", "main");
  writeFileSync(join(shop(home), "staged.txt"), "staged\n");
  git(shop(home), "add", "staged.txt");
  writeFileSync(join(shop(home), "README.md"), "changed\n");
  writeFileSync(join(shop(home), "untracked.txt"), "untracked\n");
  const before = checkoutState(home);
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.match(result.stdout, /a: main merged into feat\/a, checked and pushed/);
  assert.deepEqual(checkoutState(home), before);
  assert.equal(readFileSync(join(shop(home), "untracked.txt"), "utf8"), "untracked\n");
  assert.ok(result.stdout.split("\n").some((line) => line.includes(`uncommitted changes in ${shop(home)}`)), result.stdout);
  assert.deepEqual(lightPlaces(home), [`${corrector(home)} []`], "the light check, on no branch");
  const built = readFileSync(join(corrector(home), "built.txt"), "utf8");
  moveMain(home, "more.txt", "main moved again\n");
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a"));
  assert.deepEqual(checkoutState(home), before);
  assert.deepEqual(lightPlaces(home), [`${corrector(home)} []`, `${corrector(home)} []`]);
  assert.equal(readFileSync(join(corrector(home), "built.txt"), "utf8"), built, "what a check installs, ignored by git, stays");
});

test("ROL-R8, FLW-R6: a refresh that conflicts, or whose check fails, leaves the checkout alone too, and the corrector's worktree clean", () => {
  for (const [name, file, checkCommand] of [["corrector-conflict", "work-a.txt", "true"], ["corrector-check-fails", "news.txt", "test ! -f news.txt"]]) {
    const home = makeHome(name, { roadmap: "- a: First\n", settings: { checkCommand } });
    buildAll(home, ["a"]);
    // The gate closed: the upkeep stays due.
    const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
    const last = readdirSync(sessions).filter((entry) => entry.endsWith(".jsonl")).sort().at(-1);
    appendFileSync(join(sessions, last), `${event("allowed", 0.95)}\n`);
    moveMain(home, file, "main's own\n");
    const before = checkoutState(home);
    step(home);
    assert.equal(taskState(home, "a").upkeep.state, "due", name);
    assert.deepEqual(checkoutState(home), before, name);
    assert.equal(git(corrector(home), "status", "--porcelain"), "", name);
    assert.notEqual(spawnSync("git", ["rev-parse", "-q", "--verify", "MERGE_HEAD"], { cwd: corrector(home) }).status, 0, name);
    assert.equal(git(corrector(home), "rev-parse", "HEAD"), mailboxTip(home, "feat/a"), `${name}: back on the branch's tip`);
    moveMain(home, "more.txt", "main moved again\n");
    step(home);
    assert.deepEqual(foundRefs(home), [], `${name}: the loop's own merge is not kept`);
  }
});

test("ROL-R8: a corrector's worktree that is missing, broken, or left in the middle of a merge is put right; what a broken one held is kept beside, said", () => {
  const home = makeHome("corrector-broken", { roadmap: "- a: First\n" });
  buildAll(home, ["a"]);
  const refreshed = (file) => {
    moveMain(home, file, `${file}\n`);
    const result = step(home);
    assert.match(result.stdout, /a: main merged into feat\/a, checked and pushed/, file);
    assert.ok(isAncestor(home, "main", "feat/a"), file);
    return result;
  };
  const besides = () => readdirSync(home).filter((name) => name.startsWith("shop-corrector."));
  refreshed("one.txt");
  rmSync(corrector(home), { recursive: true });
  refreshed("two.txt");
  assert.deepEqual(besides(), []);
  rmSync(join(corrector(home), ".git"));
  writeFileSync(join(corrector(home), "notes.txt"), "mine\n");
  const said = refreshed("three.txt").stdout;
  const [aside] = besides();
  assert.equal(readFileSync(join(home, aside, "notes.txt"), "utf8"), "mine\n");
  assert.ok(said.includes(join(home, aside)), said);
  // A loop killed in the middle of a refresh's merge.
  git(corrector(home), "switch", "-q", "--detach", "origin/main~1");
  commitFile(corrector(home), "three.txt", "another three\n", "feat: another three");
  assert.notEqual(spawnSync("git", ["merge", "-q", "origin/main"], { cwd: corrector(home), env: gitEnv }).status, 0);
  refreshed("four.txt");
  assert.deepEqual(besides(), [aside], "that one is not broken");
  // The lock of a git that was killed there: no branch could be checked out any more.
  writeFileSync(git(corrector(home), "rev-parse", "--path-format=absolute", "--git-path", "index.lock"), "");
  refreshed("five.txt");
  assert.equal(taskState(home, "a").notFollowing, undefined);
  // The one put aside has a record of its own: git run there says nothing to the new one.
  const locked = join(home, besides().find((name) => name !== aside));
  const gitDir = (path) => git(path, "rev-parse", "--absolute-git-dir");
  assert.notEqual(gitDir(locked), gitDir(corrector(home)));
  rmSync(join(gitDir(locked), "index.lock"));
  const head = git(corrector(home), "rev-parse", "HEAD");
  git(locked, "switch", "-q", "--detach", "origin/main~2");
  assert.equal(git(corrector(home), "rev-parse", "HEAD"), head);
  // The loop killed while git was making the worktree: its record is locked, its folder gone.
  git(shop(home), "worktree", "lock", corrector(home));
  rmSync(corrector(home), { recursive: true });
  refreshed("six.txt");
});

test("ROL-R9: files a refresh's check leaves in the corrector's worktree are named, then removed before the next refresh, which goes on; ignored files stay", () => {
  const home = makeHome("corrector-files-left", { roadmap: "- a: First\n- b: Second\n", settings: { checkCommand: 'ls >> "$HOME/check.files"; echo left > left.txt; mkdir -p new; echo in > new/in.txt; echo built > built.txt; echo changed > README.md' } });
  writeFileSync(join(shop(home), ".git", "info", "exclude"), "built.txt\n");
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  const said = result.stdout.split("\n").filter((line) => line.includes(corrector(home)) && line.includes("left.txt"));
  assert.equal(said.length, 1, result.stdout);
  for (const name of ["new/", "README.md"]) assert.ok(said[0].includes(name), said[0]);
  assert.ok(isAncestor(home, "main", "feat/a") && isAncestor(home, "main", "feat/b"), "the refreshes go on");
  const listing = readFileSync(join(home, "check.files"), "utf8").split("\n");
  assert.deepEqual([listing.includes("left.txt"), listing.includes("new")], [false, false], "gone before the second check");
  assert.equal(listing.filter((name) => name === "built.txt").length, 1, "what git ignores stays");
});

test("ROL-R9: a repository left in the corrector's worktree, which git clean keeps, holds the refreshes, said to be removed by hand; the roadmap goes on", () => {
  const home = makeHome("corrector-nested", { roadmap: "- a: First\n", modes: ["done", "sleep"] });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const nested = join(corrector(home), "nested");
  git(corrector(home), "init", "-q", "nested");
  writeFileSync(join(nested, "mine.txt"), "mine\n");
  moveMain(home, "more.txt", "main moved again\n");
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n");
  const held = step(home);
  assert.match(held.stdout, /done branches not refreshed: .*nested.*by hand/);
  assert.equal(isAncestor(home, "main", "feat/a"), false);
  assert.equal(readFileSync(join(nested, "mine.txt"), "utf8"), "mine\n");
  for (let index = 0; index < 3 && taskState(home, "b") === undefined; index += 1) step(home);
  assert.equal(taskState(home, "b")?.state, "running");
  waitHalf(home, ["b"], () => shop(home));
  stopAll(home);
  rmSync(join(folder(home), ".nbs-stop-requested"));
  rmSync(nested, { recursive: true });
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a"), "removed, the refreshes go on");
});

test("ROL-R9: files an upkeep or an impact session left are named, then gone, before the next job; a rebase, a cherry-pick of several commits, an am or a bisect left open doesn't hold it", () => {
  const { home } = startedUpkeep("upkeep-leaves-files", "litter");
  settleUpkeep(home, "a");
  assert.ok(taskState(home, "a").notFollowing);
  assert.ok(existsSync(join(corrector(home), "scratch.txt")), "there until the next job");
  // The conflict goes away on main: the next job is a refresh that merges.
  dropWorkA(home);
  const refreshed = step(home);
  assert.ok(refreshed.stdout.split("\n").some((line) => line.includes(corrector(home)) && line.includes("scratch.txt")), refreshed.stdout);
  assert.equal(existsSync(join(corrector(home), "scratch.txt")), false);
  assert.ok(isAncestor(home, "main", "feat/a"));
  git(corrector(home), "switch", "-q", "--detach", "origin/main~2");
  commitFile(corrector(home), "work-a.txt", "another\n", "feat: another");
  const rebased = git(corrector(home), "rev-parse", "HEAD");
  assert.notEqual(spawnSync("git", ["rebase", "origin/feat/a"], { cwd: corrector(home), env: gitEnv }).status, 0);
  moveMain(home, "more.txt", "main moved again\n");
  assert.match(step(home).stdout, /a: main merged into feat\/a, checked and pushed/);
  assert.ok(foundRefs(home).some((ref) => git(shop(home), "rev-parse", ref) === rebased), "the commit it was moving keeps a name");
  /** The refresh of main's next move goes on, whatever was left open. */
  const refreshes = (what) => {
    moveMain(home, `${what}.txt`, `${what}\n`);
    assert.match(step(home).stdout, /a: main merged into feat\/a, checked and pushed/, what);
  };
  /** One git command, as a session runs it, that stops on a conflict. */
  const stops = (...args) => assert.notEqual(spawnSync("git", args, { cwd: corrector(home), env: gitEnv }).status, 0, args[0]);
  // Two commits on work-a.txt, from before main dropped it: the first conflicts, the second is still to come.
  git(corrector(home), "switch", "-q", "--detach", rebased);
  commitFile(corrector(home), "work-a.txt", "once more\n", "feat: once more");
  const [first, second] = [rebased, git(corrector(home), "rev-parse", "HEAD")];
  git(corrector(home), "format-patch", "-q", "-2", "-o", join(home, "patches"));
  git(corrector(home), "switch", "-q", "--detach", "origin/feat/a");
  stops("cherry-pick", first, second);
  refreshes("cherry-pick");
  git(corrector(home), "switch", "-q", "--detach", "origin/feat/a");
  stops("am", ...readdirSync(join(home, "patches")).map((name) => join(home, "patches", name)));
  refreshes("am");
  // A bisect started from a commit on no branch, HEAD now elsewhere.
  commitFile(corrector(home), "loose.txt", "loose\n", "feat: loose");
  const loose = git(corrector(home), "rev-parse", "HEAD");
  git(corrector(home), "bisect", "start", "HEAD", "HEAD~3");
  assert.notEqual(git(corrector(home), "rev-parse", "HEAD"), loose);
  refreshes("bisect");
  assert.ok(foundRefs(home).some((ref) => git(shop(home), "rev-parse", ref) === loose), "the commit it started from keeps a name");

  const impact = correctedStack("impact-leaves-files", { impactModes: ["litter", "unchanged"] }).home;
  step(impact);
  settleImpact(impact, "b");
  assert.ok(existsSync(join(corrector(impact), "scratch.txt")));
  const next = step(impact);
  assert.equal(taskState(impact, "c").impact.state, "running");
  assert.ok(next.stdout.split("\n").some((line) => line.includes(corrector(impact)) && line.includes("scratch.txt")), next.stdout);
  assert.equal(existsSync(join(corrector(impact), "scratch.txt")), false);
  settleImpact(impact, "c");
});

test("ROL-R8, FLW-R15: a merged branch the checkout can't leave (a merge in progress) is kept, said with the place; the task is retired", () => {
  const home = makeHome("retire-checked-out", { roadmap: "- a: First\n" });
  buildAll(home, ["a"]);
  mergeInMailbox(home, "feat/a");
  git(shop(home), "switch", "-q", "-c", "side", "main");
  commitFile(shop(home), "side.txt", "side\n", "feat: side");
  git(shop(home), "switch", "-q", "feat/a");
  git(shop(home), "merge", "-q", "--no-ff", "--no-commit", "side");
  const result = step(home);
  assert.ok(result.stdout.includes(`a: feat/a kept: checked out in ${shop(home)}`), result.stdout);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  assert.ok(taskState(home, "a").merged);
});

test("ROL-R8: once a delivery is pushed, a correction's too, the checkout is on no branch, at the same commit", () => {
  const home = makeHome("checkout-leaves", { roadmap: "- a: First\n", modes: ["done", "correct"] });
  const place = () => [git(shop(home), "branch", "--show-current"), git(shop(home), "rev-parse", "HEAD"), git(shop(home), "status", "--porcelain")];
  step(home);
  const { tip } = settle(home, "a");
  assert.deepEqual(place(), ["", tip, ""]);
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  const { tip: corrected } = settle(home, "a");
  assert.notEqual(corrected, tip);
  assert.deepEqual(place(), ["", corrected, ""]);
});

test("ROL-R8: a start that finds the checkout on a delivered branch takes it off, its changes kept; a dry run only says it; a branch not delivered stays", () => {
  const home = makeHome("checkout-start", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "silent"], settings: { maxAttempts: 1 } });
  buildAll(home, ["a"]);
  git(shop(home), "switch", "-q", "feat/a");
  writeFileSync(join(shop(home), "README.md"), "changed\n");
  const dry = run(home, "--dry-run", "--once", "shop");
  assert.match(dry.stdout, /\(dry run\) .*feat\/a/);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  step(home);
  assert.equal(git(shop(home), "branch", "--show-current"), "");
  assert.equal(git(shop(home), "rev-parse", "HEAD"), taskState(home, "a").tip);
  assert.equal(readFileSync(join(shop(home), "README.md"), "utf8"), "changed\n");
  git(shop(home), "restore", "README.md");
  step(home);
  assert.equal(settle(home, "b").state, "blocked");
  step(home);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/b", "not delivered: left on it");
});

test("ROL-R8, FLW-R8: a branch delivered, refreshed, then corrected is pushed: the correction starts from the refreshed tip", () => {
  const home = makeHome("refresh-then-correct", { roadmap: "- a: First\n", modes: ["done", "correct"] });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const refreshed = mailboxTip(home, "feat/a");
  assert.equal(git(shop(home), "rev-parse", "refs/heads/feat/a"), refreshed, "the local branch followed");
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  const ended = settle(home, "a");
  assert.equal(ended.state, "done", JSON.stringify(ended.attempts.at(-1)));
  assert.notEqual(ended.tip, refreshed);
  assert.equal(mailboxTip(home, "feat/a"), ended.tip);
  assert.ok(isAncestor(home, refreshed, "feat/a"));
});

test("ROL-R8: a refreshed branch checked out in a worktree is pushed, its local branch not moved, said with the place; checked out nowhere, it is moved", () => {
  const home = makeHome("ref-checked-out", { roadmap: "- a: First\n" });
  buildAll(home, ["a"]);
  const local = git(shop(home), "rev-parse", "refs/heads/feat/a");
  const mine = join(home, "mine");
  // A start takes the checkout off the branch, so that the worktree can have it.
  step(home);
  git(shop(home), "switch", "-q", "--detach");
  git(shop(home), "worktree", "add", "-q", mine, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  const result = step(home);
  assert.ok(isAncestor(home, "main", "feat/a"), "pushed");
  assert.equal(git(shop(home), "rev-parse", "refs/heads/feat/a"), local);
  assert.equal(git(mine, "status", "--porcelain"), "");
  assert.ok(result.stdout.split("\n").some((line) => line.startsWith("feat/a: the local branch is left at") && line.includes(mine)), result.stdout);
  git(shop(home), "worktree", "remove", mine);
  moveMain(home, "more.txt", "main moved again\n");
  step(home);
  assert.equal(git(shop(home), "rev-parse", "refs/heads/feat/a"), mailboxTip(home, "feat/a"));
});

test("ROL-R8, REV-R3: the commit a refresh pushes is the one its check started on, though the check moves HEAD", () => {
  const home = makeHome("check-moves-head", { roadmap: "- a: First\n", settings: { checkCommand: `${RECORD_CHECK}; git -c user.name=t -c user.email=t@t.invalid commit -q --allow-empty -m "made by the check"` } });
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(mailboxTip(home, "feat/a"), checksRan(home).at(-1));
  assert.equal(taskState(home, "a").tip, checksRan(home).at(-1));
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%s", "feat/a"), "Merge branch 'main' into feat/a");
});

test("ROL-R3, ROL-R8: a task's own worktree kept because its session left the branch is put back where the session left it: the delivered branch is checked out nowhere", () => {
  const home = makeHome("kept-worktree-leaves", { roadmap: "- a: First\n  - areas: a\n", settings: { maxConcurrentTasks: 2 } });
  writeFileSync(join(home, "final.sh"), "git switch -q --detach; echo stray > stray.txt; git add stray.txt; git commit -qm 'feat: stray'; git rev-parse HEAD > \"$HOME/stray\"\n");
  buildAll(home, ["a"]);
  const kept = worktree(home, "a");
  assert.equal(git(kept, "branch", "--show-current"), "");
  assert.equal(git(kept, "rev-parse", "HEAD"), readFileSync(join(home, "stray"), "utf8").trim(), "its commit is found there");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(git(shop(home), "rev-parse", "refs/heads/feat/a"), mailboxTip(home, "feat/a"), "the local branch follows");
});

test("ROL-R8, FLW-D22: a commit someone made where HEAD is on no branch, the corrector's worktree or the checkout, is kept at a ref, said, and the work goes on", () => {
  const home = makeHome("loose-commits", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "done", "sleep"] });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  commitFile(corrector(home), "left.txt", "left\n", "feat: made in the corrector's worktree");
  const inCorrector = git(corrector(home), "rev-parse", "HEAD");
  moveMain(home, "more.txt", "main moved again\n");
  const refreshed = step(home);
  assert.ok(isAncestor(home, "main", "feat/b"), "the refreshes go on");
  assert.equal(foundRefs(home).length, 1);
  assert.equal(git(shop(home), "rev-parse", foundRefs(home)[0]), inCorrector);
  assert.ok(refreshed.stdout.includes(foundRefs(home)[0]), refreshed.stdout);
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n- c: Third\n");
  commitFile(shop(home), "mine.txt", "mine\n", "feat: mine");
  const inCheckout = git(shop(home), "rev-parse", "HEAD");
  let said = "";
  for (let index = 0; index < 4 && taskState(home, "c") === undefined; index += 1) said += step(home).stdout;
  assert.equal(taskState(home, "c")?.state, "running", said);
  const kept = foundRefs(home).find((ref) => git(shop(home), "rev-parse", ref) === inCheckout);
  assert.ok(kept && said.includes(kept), said);
  waitHalf(home, ["c"], () => shop(home));
  stopAll(home);
});

test("ROL-R8: a corrector's worktree that can't be made holds the refreshes, said, not the roadmap", () => {
  const home = makeHome("corrector-impossible", { roadmap: "- a: First\n", modes: ["done", "sleep"] });
  buildAll(home, ["a"]);
  // Its tip without a full check yet, as after a refresh.
  rmSync(join(folder(home), "checks", "feat", "a.json"));
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- b: Second\n");
  moveMain(home, "news.txt", "main moved\n");
  rmSync(join(shop(home), ".git", "worktrees"), { recursive: true, force: true });
  writeFileSync(join(shop(home), ".git", "worktrees"), "in the way\n");
  const result = step(home);
  assert.match(result.stdout, /done branches not refreshed: can't make the worktree/);
  assert.equal(taskState(home, "b")?.state, "running", result.stdout);
  waitHalf(home, ["b"], () => shop(home));
  stopAll(home);
});

test("ROL-R8, DSK-Q4: a refresh's merge doesn't run the project's commit hooks: what they need isn't installed in the corrector's worktree", () => {
  const home = makeHome("refresh-hooks", { roadmap: "- a: First\n" });
  buildAll(home, ["a"]);
  mkdirSync(join(shop(home), ".git", "hooks"), { recursive: true });
  for (const hook of ["pre-merge-commit", "commit-msg"]) writeFileSync(join(shop(home), ".git", "hooks", hook), "#!/bin/sh\necho no node_modules >&2; exit 1\n", { mode: 0o755 });
  moveMain(home, "news.txt", "main moved\n");
  assert.match(step(home).stdout, /a: main merged into feat\/a, checked and pushed/);
});

test("ROL-R8: a local branch left behind by a refused move catches up before a correction starts from it, in the checkout or a worktree; one ahead stays as it is", () => {
  for (const maxConcurrentTasks of [1, 2]) {
    const home = makeHome(`catch-up-${maxConcurrentTasks}`, { roadmap: "- a: First\n", modes: ["done", "correct"], settings: { maxConcurrentTasks } });
    buildAll(home, ["a"]);
    const mine = join(home, "mine");
    git(shop(home), "worktree", "add", "-q", mine, "feat/a");
    moveMain(home, "news.txt", "main moved\n");
    step(home);
    const refreshed = mailboxTip(home, "feat/a");
    assert.notEqual(localTip(home, "feat/a"), refreshed, "not moved");
    git(shop(home), "worktree", "remove", mine);
    writeCorrection(home, "20261227T080000Z", "a");
    step(home);
    const ended = settle(home, "a");
    assert.equal(ended.state, "done", JSON.stringify(ended.attempts.at(-1)));
    assert.equal(mailboxTip(home, "feat/a"), ended.tip);
    assert.ok(isAncestor(home, refreshed, "feat/a"));
  }
  const home = makeHome("catch-up-ahead", { roadmap: "- a: First\n", modes: ["done", "correct"] });
  buildAll(home, ["a"]);
  git(shop(home), "switch", "-q", "feat/a");
  commitFile(shop(home), "ahead.txt", "ahead\n", "feat: ahead");
  const ahead = git(shop(home), "rev-parse", "HEAD");
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.ok(isAncestor(home, ahead, "feat/a"), "what it held is delivered with the correction");
});

test("ROL-R8: a start never takes the checkout off a delivered branch under a session that works there", () => {
  const home = makeHome("start-under-session", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "sleep-on-a"] });
  buildAll(home, ["a"]);
  step(home);
  waitFor(() => git(shop(home), "branch", "--show-current") === "feat/a", "b's session on feat/a");
  step(home);
  assert.equal(taskState(home, "b").state, "running");
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/a");
  stopAll(home);
});

test("ROL-R8: an upkeep an older loop started in the checkout is settled there: pushed, the checkout put back, then on no delivered branch", () => {
  const { home, before } = startedUpkeep("upkeep-older-loop", "resolve");
  waitFor(() => existsSync(join(folder(home), "tasks", "a.upkeep.outcome.json")), "the session's answer");
  // As that loop left it: no folder recorded, the session's commit in the checkout, which was on the delivered branch.
  git(shop(home), "switch", "-q", "--detach", git(corrector(home), "rev-parse", "HEAD"));
  git(corrector(home), "switch", "-q", "--detach", "origin/main");
  const file = join(folder(home), "tasks", "a.json");
  const task = JSON.parse(readFileSync(file, "utf8"));
  const { checkout: _corrector, ...upkeep } = task.upkeep;
  writeFileSync(file, JSON.stringify({ ...task, upkeep: { ...upkeep, returnTo: { branch: "feat/a", sha: before.tip } } }));
  settleUpkeep(home, "a");
  assert.equal(taskState(home, "a").upkeeps.at(-1).result, "done");
  assert.ok(isAncestor(home, "main", "feat/a"));
  assert.equal(git(shop(home), "branch", "--show-current"), "");
});

// ROL-S3: the upkeep and impact sessions in the corrector's worktree (ROL-R8, R9).
/** main without work-a.txt in the mailbox: feat/a no longer conflicts with it. */
const dropWorkA = (home) => {
  const other = otherClone(home, "other-drops");
  git(other, "rm", "-q", "work-a.txt");
  git(other, "commit", "-qm", "feat: main drops it");
  git(other, "push", "-q", "origin", "main");
};
const FULL_PLACE = 'pwd >> "$HOME/full.places"';
/** CHK-R4: the one full check of a session's result ran in a copy, not where the session or a task works. */
const assertCheckedInCopy = (home) => {
  const places = readFileSync(join(home, "full.places"), "utf8").split("\n").filter(Boolean);
  assert.equal(places.length, 1);
  assert.equal([shop(home), corrector(home)].includes(places[0]), false, places[0]);
};
/** Someone's work in the checkout, which no session of the corrector may touch or wait for. */
const workInCheckout = (home) => {
  git(shop(home), "switch", "-q", "main");
  writeFileSync(join(shop(home), "staged.txt"), "staged\n");
  git(shop(home), "add", "staged.txt");
  writeFileSync(join(shop(home), "README.md"), "changed\n");
  return checkoutState(home);
};

test("ROL-R8: an upkeep session, long or short, runs in the corrector's worktree, detached at the branch's tip, told its folder and its branch; the checkout stays as it is, someone's changes included", () => {
  for (const [kind, upkeepSmallFiles] of [["long", 0], ["short", undefined]]) {
    const home = makeHome(`upkeep-in-corrector-${kind}`, { roadmap: "- a: First\n", settings: { upkeepSmallFiles, fullCheckCommand: FULL_PLACE } });
    writeFileSync(join(home, "upkeep.mode"), "resolve\n");
    buildAll(home, ["a"]);
    rmSync(join(home, "full.places"));
    const { tip } = taskState(home, "a");
    const before = workInCheckout(home);
    moveMain(home, "work-a.txt", "main's own\n");
    step(home);
    const running = taskState(home, "a").upkeep;
    assert.deepEqual([running?.state, running?.kind, running?.checkout], ["running", kind, corrector(home)]);
    settleUpkeep(home, "a");
    const [call] = upkeepCalls(home);
    for (const part of [corrector(home), "feat/a"]) assert.ok(call.includes(part), `${kind}: ${part}`);
    assert.deepEqual(upkeepSeen(home), [`upkeep a feat/a ${tip} merging ${corrector(home)}`]);
    assert.equal(taskState(home, "a").upkeeps.at(-1).result, "done", kind);
    if (kind === "long") assertCheckedInCopy(home);
    assert.equal(localTip(home, "feat/a"), mailboxTip(home, "feat/a"), `${kind}: the local branch moved`);
    assert.deepEqual(checkoutState(home), before, kind);
  }
});

test("ROL-R8: an impact session runs in the corrector's worktree, told its folder and its branch; the checkout stays as it is, someone's changes included", () => {
  const { home } = correctedStack("impact-in-corrector", { impactModes: ["change", "unchanged"], settings: { fullCheckCommand: FULL_PLACE } });
  rmSync(join(home, "full.places"));
  const before = workInCheckout(home);
  step(home);
  assert.equal(taskState(home, "b").impact.checkout, corrector(home));
  const tip = mailboxTip(home, "feat/b");
  settleImpact(home, "b");
  const [call] = impactCalls(home);
  for (const part of [corrector(home), "feat/b"]) assert.ok(call.includes(part), part);
  assert.deepEqual(impactSeen(home), [`impact b feat/b ${tip} ${corrector(home)}`]);
  assert.equal(taskState(home, "b").impacts.at(-1).result, "changed");
  assertCheckedInCopy(home);
  assert.equal(localTip(home, "feat/b"), mailboxTip(home, "feat/b"));
  assert.deepEqual(checkoutState(home), before);
});

test("ROL-R9: a conflict shows an upkeep session three texts, the base's too, and its prompt says so; no git configuration changes", () => {
  for (const [kind, upkeepSmallFiles] of [["long", 0], ["short", undefined]]) {
    const home = makeHome(`three-texts-${kind}`, { roadmap: "- a: First\n", settings: { upkeepSmallFiles } });
    writeFileSync(join(home, "upkeep.mode"), "resolve\n");
    moveMain(home, "work-a.txt", "before both\n");
    buildAll(home, ["a"]);
    // The line both sides have is out of the conflict (zdiff3; diff3 keeps it in).
    moveMain(home, "work-a.txt", "a\nmain's own\n");
    const config = readFileSync(join(shop(home), ".git", "config"), "utf8");
    step(home);
    settleUpkeep(home, "a");
    assert.match(readFileSync(join(home, "conflict.seen"), "utf8"), /^a\n<{7} HEAD\n\|{7} \w+\nbefore both\n={7}\nmain's own\n>{7} \w+\n$/, kind);
    assert.match(upkeepCalls(home)[0], /three texts/, kind);
    assert.equal(readFileSync(join(shop(home), ".git", "config"), "utf8"), config, kind);
    assert.equal(existsSync(join(home, ".gitconfig")), false, kind);
    assert.equal(taskState(home, "a").upkeeps.at(-1).result, "done", kind);
  }
});

test("ROL-R8, DSK-Q4: the merge an upkeep session starts from doesn't run the project's commit hooks, as the refresh's", () => {
  const home = makeHome("upkeep-hooks", { roadmap: "- a: First\n", settings: { checkCommand: "test ! -f news.txt" } });
  writeFileSync(join(home, "upkeep.mode"), "sleep\n");
  buildAll(home, ["a"]);
  mkdirSync(join(shop(home), ".git", "hooks"), { recursive: true });
  for (const hook of ["pre-merge-commit", "commit-msg"]) writeFileSync(join(shop(home), ".git", "hooks", hook), "#!/bin/sh\necho no node_modules >&2; exit 1\n", { mode: 0o755 });
  moveMain(home, "news.txt", "main moved\n");
  const started = step(home);
  assert.match(started.stdout, /an upkeep session fixes it/);
  waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
  stopAll(home);
});

test("ROL-R9: files a refresh's failing check leaves are named, then gone, before the upkeep session it calls for, whose result is pushed", () => {
  const home = makeHome("upkeep-after-files", { roadmap: "- a: First\n", settings: { checkCommand: "echo left > left.txt; test ! -f news.txt" } });
  writeFileSync(join(home, "upkeep.mode"), "fix-check\n");
  buildAll(home, ["a"]);
  moveMain(home, "news.txt", "main moved\n");
  const started = step(home);
  assert.match(started.stdout, /an upkeep session fixes it/);
  assert.ok(started.stdout.split("\n").some((line) => line.includes(corrector(home)) && line.includes("left.txt")), started.stdout);
  assert.equal(existsSync(join(corrector(home), "left.txt")), false);
  settleUpkeep(home, "a");
  assert.equal(taskState(home, "a").upkeeps.at(-1).result, "done", taskState(home, "a").upkeeps.at(-1).reason);
  assert.ok(isAncestor(home, "main", "feat/a"));
});

test("ROL-R8: a session that broke the corrector's worktree fails, the loop goes on; git never acts on a repository above it; the next job gets a new worktree", () => {
  const withoutGit = (home) => rmSync(join(corrector(home), ".git"));
  const withoutFolder = (home) => rmSync(corrector(home), { recursive: true });
  // The home itself under git, as someone's dotfiles are.
  const underGit = (home) => {
    withoutGit(home);
    writeFileSync(join(home, ".profile"), "committed\n");
    git(home, "init", "-q", "-b", "main");
    git(home, "add", ".profile");
    git(home, "commit", "-qm", "init");
    writeFileSync(join(home, ".profile"), "changed\n");
  };
  for (const [name, breakIt, settings] of [["no-git", withoutGit], ["no-folder", withoutFolder], ["home-git", underGit], ["home-git-short", underGit, { upkeepSmallFiles: undefined }]]) {
    const { home } = startedUpkeep(`upkeep-breaks-${name}`, "wait-resolve", () => {}, settings);
    waitFor(() => upkeepSeen(home).length === 1, "the upkeep session");
    process.kill(-taskState(home, "a").upkeep.pid, "SIGKILL");
    breakIt(home);
    settleUpkeep(home, "a");
    assert.equal(taskState(home, "a").upkeeps.at(-1).result, "failed", name);
    dropWorkA(home);
    assert.match(step(home).stdout, /a: main merged into feat\/a, checked and pushed/, name);
    if (breakIt !== underGit) continue;
    assert.equal(readFileSync(join(home, ".profile"), "utf8"), "changed\n", name);
    assert.equal(git(home, "stash", "list"), "", name);
  }
  const { home } = correctedStack("impact-breaks", { impactModes: ["sleep", "unchanged"] });
  step(home);
  waitFor(() => impactSeen(home).length === 1, "the impact session");
  process.kill(-taskState(home, "b").impact.pid, "SIGKILL");
  withoutGit(home);
  settleImpact(home, "b");
  assert.equal(taskState(home, "b").impacts.at(-1).result, "failed");
  step(home);
  settleImpact(home, "c");
  assert.equal(taskState(home, "c").impacts.at(-1).result, "unchanged");
});

// ROL-S4 (ROL-R6): the corrections of one stack, from the bottom, each on the corrected branches below it.
const STACK_OF_THREE = "- a: First\n- b: Second\n  - after: a\n- c: Third\n  - after: b\n";
/** a ← b ← c, all done, no correction yet; `modes`: the sessions' after theirs. */
const stackOfThree = (name, { modes, settings = {} }) => {
  const home = makeHome(name, { roadmap: STACK_OF_THREE, modes: ["done", "done", "done", ...modes], settings });
  buildAll(home, ["a", "b", "c"]);
  return home;
};
/** b's branch gets, in the mailbox, a change of a's own file, and c follows it: a's next correction conflicts with b. */
const changeWorkAInB = (home) => {
  pushByHand(home, "feat/b", "work-a.txt", "b's own\n");
  step(home);
  assert.ok(isAncestor(home, "feat/b", "feat/c"));
  return join(home, "by-hand");
};

test("ROL-R6: two corrections on one stack, the upper one's check needs the lower's commit: the branch between gets it first, the upper passes at its first attempt", () => {
  // The case of 2026-12-18 on a managed project: c's corrected work passes only with a's correction below it.
  const needsBelow = `${FULL_RECORD}; ! grep -qs corrected work-c.txt || grep -q corrected work-a.txt`;
  const home = stackOfThree("walk", { modes: ["correct"], settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: needsBelow } });
  const upper = writeCorrection(home, "20261227T080000Z", "c");
  const lower = writeCorrection(home, "20261227T090000Z", "a");
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(settle(home, "a").state, "done");
  const before = { b: mailboxTip(home, "feat/b"), checks: checksRan(home).length, sessions: sessionCount(home) };
  const walked = step(home);
  assert.match(walked.stdout, /feat\/a merged into feat\/b, checked and pushed[^]*c: started attempt 2 on feat\/c .*correction/);
  assert.ok(isAncestor(home, "feat/a", "feat/b") && isAncestor(home, before.b, "feat/b"));
  assert.deepEqual(checksRan(home).slice(before.checks), [`light ${mailboxTip(home, "feat/b")}`], "one light check, no full one");
  const cost = walked.stdout.split("\n").find((line) => line.includes(upper) && line.includes("feat/a into feat/b") && line.includes("light check"));
  assert.ok(cost, `the cost is said: ${walked.stdout}`);
  const ended = settle(home, "c");
  assert.deepEqual(ended.attempts.map((attempt) => attempt.result), ["done", "done"], "at its first attempt");
  assert.equal(sessionCount(home), before.sessions + 1);
  assert.ok(isAncestor(home, "feat/a", "feat/c") && isAncestor(home, "feat/b", "feat/c"));
  assert.deepEqual(correctionsIn(home, "done").sort(), [upper, lower].sort());
  assert.equal(git(folder(home), "status", "--porcelain"), "", "all of it committed");
});

test("ROL-R6: a correction with none below it starts at once, though main moved; the refreshes, of its stack and of the others, come after the walks", () => {
  const home = makeHome("walk-main-moved", { roadmap: `${STACK_OF_THREE}- e: Alone\n`, modes: ["done", "done", "done", "done", "correct"] });
  buildAll(home, ["a", "b", "c", "e"]);
  moveMain(home, "news.txt", "main moved\n");
  writeCorrection(home, "20261227T080000Z", "c");
  const started = step(home);
  assert.match(started.stdout, /c: started attempt 2 on feat\/c .*correction/);
  assert.doesNotMatch(started.stdout, /merged into/);
  assert.equal(settle(home, "c").state, "done");
  const after = step(home);
  for (const branch of ["feat/a", "feat/b", "feat/c", "feat/e"]) assert.ok(after.stdout.includes(`merged into ${branch}, checked and pushed`), `${branch}: ${after.stdout}`);
});

test("ROL-R6, FLW-R5: a merge of the walk that conflicts gets its upkeep session first; the upper correction starts from its result", () => {
  const home = stackOfThree("walk-upkeep", { modes: ["correct"] });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  changeWorkAInB(home);
  writeCorrection(home, "20261227T080000Z", "a");
  writeCorrection(home, "20261227T090000Z", "c");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.match(step(home).stdout, /feat\/a conflicts with feat\/b .*an upkeep session resolves it/);
  assert.equal(taskState(home, "c").attempts.length, 1, "c's correction waits for it");
  settleUpkeep(home, "b");
  assert.ok(isAncestor(home, "feat/a", "feat/b"));
  assert.match(step(home).stdout, /c: started attempt 2 on feat\/c .*correction/);
  assert.equal(settle(home, "c").state, "done");
  assert.ok(isAncestor(home, "feat/a", "feat/c"));
});

/** a corrected, then b unable to follow it: c's correction, `file`, can't start. `other`: a clone on b's branch. */
const stuckBelowC = (name, { modes, settings }) => {
  const home = stackOfThree(name, { modes: ["correct", ...modes], settings });
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  const other = changeWorkAInB(home);
  writeCorrection(home, "20261227T080000Z", "a");
  const file = writeCorrection(home, "20261227T090000Z", "c");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  settleUpkeep(home, "b");
  assert.ok(taskState(home, "b").notFollowing);
  return { home, file, other };
};

test("ROL-R6, FLW-R6: a branch of the walk that can't follow holds the corrections above it, said once, and nothing else; the walk goes on when it moves", () => {
  const { home, file, other } = stuckBelowC("walk-stuck", { modes: ["sleep", "correct"], settings: { fullCheckCommand: '[ ! -f "$HOME/no-environment" ] || exit 75' } });
  // A full check that its environment stops doesn't keep the roadmap waiting for a correction that can't start.
  rmSync(join(folder(home), "checks", "feat", "a.json"));
  writeFileSync(join(home, "no-environment"), "");
  writeFileSync(join(folder(home), "roadmap.md"), `${STACK_OF_THREE}- d: Alone\n`);
  const held = step(home);
  assert.match(held.stdout, /a: its full check could not be judged/);
  assert.ok(held.stdout.split("\n").some((line) => line.startsWith(`correction ${file} waits: `) && line.includes("feat/b")), held.stdout);
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.match(statusOf(home).correctionWaits.reason, /feat\/b.*feat\/a/);
  waitFor(() => existsSync(join(shop(home), "half-d.txt")), "d's work: the roadmap goes on");
  const later = step(home);
  assert.ok(isRunning(home, "d"), "it interrupts nothing");
  assert.equal(later.stdout.includes(`correction ${file} waits`), false, "said once");
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.equal(taskState(home, "c").attempts.length, 1);
  // Someone merges a into b by hand.
  git(other, "fetch", "-q");
  git(other, "merge", "-q", "-s", "ours", "--no-edit", "origin/feat/a");
  git(other, "push", "-q", "origin", "feat/b");
  step(home);
  assert.equal(taskState(home, "d").attempts.at(-1).result, "interrupted");
  assert.match(step(home).stdout, /c: started attempt 2 on feat\/c .*correction/);
  assert.equal(statusOf(home).correctionWaits, undefined);
});

test("ROL-R6, DIR-R6: with several tasks at once, a correction that can't start doesn't hold the next item beside a running one", () => {
  const { home } = stuckBelowC("walk-stuck-conc", { modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  writeFileSync(join(folder(home), "roadmap.md"), `${STACK_OF_THREE}- d: Alone\n  - areas: d\n- e: Beside\n  - areas: e\n`);
  step(home);
  const second = step(home);
  assert.doesNotMatch(second.stdout, /a correction is pending/);
  for (const id of ["d", "e"]) assert.ok(isRunning(home, id), `${id}: ${second.stdout}`);
  stopAll(home);
});

test("ROL-R6, FLW-R9: a correction between two attempts that can't start any more is never tried again as a plain roadmap attempt", () => {
  const home = stackOfThree("walk-stuck-retry", { modes: ["silent", "correct"], settings: { maxAttempts: 3 } });
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  changeWorkAInB(home);
  const file = writeCorrection(home, "20261227T080000Z", "c");
  step(home);
  assert.equal(settle(home, "c").state, "waiting");
  writeCorrection(home, "20261227T090000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  settleUpkeep(home, "b");
  assert.equal(taskState(home, "b").notFollowing?.base, "feat/a");
  step(home);
  step(home);
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.equal(taskState(home, "c").attempts.length, 2, "the task's attempt and the correction's first");
});

/** b marked for a tip of a pushed by hand, no impact due; main then lets b follow. c's correction waits, its task as `modes` left it. */
const freedByMain = (name, { modes, settings, before = () => {} }) => {
  const home = stackOfThree(name, { modes, settings: { checkCommand: "test ! -f broken.txt || test -f news.txt", ...settings } });
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  before(home);
  pushByHand(home, "feat/a", "broken.txt", "x\n");
  step(home);
  settleUpkeep(home, "b");
  assert.equal(taskState(home, "b").notFollowing?.base, "feat/a");
  const file = correctionsIn(home)[0] ?? writeCorrection(home, "20261227T080000Z", "c");
  step(home);
  assert.equal(statusOf(home).correctionWaits.file, file);
  return { home, file };
};

test("ROL-R6, FLW-R8, R9: a correction that the refreshes of a step free is the next to start, before any item, never as a plain attempt", () => {
  // c done: a new item must not go first.
  const done = freedByMain("walk-freed-done", { modes: ["correct"], settings: {} });
  writeFileSync(join(folder(done.home), "roadmap.md"), `${STACK_OF_THREE}- d: Alone\n`);
  // c between two attempts of its correction.
  const waiting = freedByMain("walk-freed-waiting", { modes: ["silent", "correct"], settings: { maxAttempts: 3 }, before: (home) => {
    writeCorrection(home, "20261227T080000Z", "c");
    step(home);
    assert.equal(settle(home, "c").state, "waiting");
  } });
  for (const { home, file } of [done, waiting]) {
    moveMain(home, "news.txt", "main moved\n");
    const freed = step(home);
    assert.match(freed.stdout, /feat\/a merged into feat\/b, checked and pushed/);
    assert.equal(taskState(home, "d"), undefined, freed.stdout);
    assert.doesNotMatch(freed.stdout, /the full check of/, "nor a check before it");
    assert.notEqual(taskState(home, "c").state, "running", freed.stdout);
    assert.match(step(home).stdout, /c: started attempt \d on feat\/c .*correction/);
    assert.equal(taskState(home, "c").attempts.at(-1).correction, file);
    assert.equal(settle(home, "c").state, "done");
  }
});

test("ROL-R6, FLW-R8: a correction that the refreshes of a step free goes before the impact session they make ready", () => {
  // b fails its check with a's correction in, until main brings news.txt.
  const home = stackOfThree("walk-freed-impact", { modes: ["correct"], settings: { checkCommand: "! grep -qs corrected work-a.txt || test -f news.txt", fullCheckCommand: "true" } });
  writeFileSync(join(home, "upkeep.mode"), "blocked\n");
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  settleUpkeep(home, "b");
  assert.equal(taskState(home, "b").notFollowing?.base, "feat/a");
  const file = writeCorrection(home, "20261227T090000Z", "c");
  step(home);
  assert.equal(statusOf(home).correctionWaits.file, file);
  moveMain(home, "news.txt", "main moved\n");
  // ROL-R10: b's own impact ended with its mark; a's waits for main's move alone.
  const a = taskState(home, "a");
  const impact = { state: "due", corrections: [{ task: "a", file, from: a.tip, to: a.tip }], at: "2026-12-27T09:00:00.000Z" };
  writeFileSync(join(folder(home), "tasks", "a.json"), JSON.stringify({ ...a, impact }));
  const freed = step(home);
  assert.match(freed.stdout, /feat\/a merged into feat\/b, checked and pushed/);
  assert.equal(taskState(home, "a").impact?.state, "due", freed.stdout);
  assert.match(step(home).stdout, /c: started attempt 2 on feat\/c .*correction/);
  assert.equal(taskState(home, "a").impact?.state, "due", "still to come");
  assert.equal(settle(home, "c").state, "done");
});

test("ROL-R6, ROL-D23: a refresh's push doesn't run the project's pre-push hook: what it needs isn't installed in the corrector's worktree", () => {
  const home = stackOfThree("walk-push-hook", { modes: ["correct"] });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  mkdirSync(join(shop(home), ".git", "hooks"), { recursive: true });
  writeFileSync(join(shop(home), ".git", "hooks", "pre-push"), '#!/bin/sh\ncase "$PWD" in *-corrector) echo no node_modules >&2; exit 1;; esac\n', { mode: 0o755 });
  writeCorrection(home, "20261227T090000Z", "c");
  assert.match(step(home).stdout, /feat\/a merged into feat\/b, checked and pushed[^]*c: started attempt 2 on feat\/c .*correction/);
  assert.equal(settle(home, "c").state, "done");
});

test("ROL-R6, ROL-R16: a correction whose walk the corrector's worktree can't make interrupts nothing; the status says why", () => {
  const home = stackOfThree("walk-no-worktree-live", { modes: ["sleep"] });
  writeFileSync(join(folder(home), "roadmap.md"), `${STACK_OF_THREE}- d: Alone\n`);
  step(home);
  waitFor(() => existsSync(join(shop(home), "half-d.txt")), "d's work");
  pushByHand(home, "feat/a", "more.txt", "x\n");
  git(shop(home), "fetch", "-q");
  blockCorrector(home);
  const file = writeCorrection(home, "20261227T090000Z", "c");
  step(home);
  assert.ok(isRunning(home, "d"), "not interrupted");
  assert.equal(statusOf(home).correctionWaits.file, file);
  assert.match(statusOf(home).correctionWaits.reason, /nested/);
  stopAll(home);
});

test("ROL-R6: a push of the walk that the mailbox can't take for a moment marks nothing: tried again at the next step", () => {
  // The check, the last thing before the push, takes the mailbox away; the test brings it back.
  const goes = 'if [ -f "$HOME/away" ]; then rm "$HOME/away"; mv "$HOME/mailbox.git" "$HOME/mailbox.away"; fi';
  const home = stackOfThree("walk-push-fails", { modes: ["correct"], settings: { checkCommand: goes } });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const file = writeCorrection(home, "20261227T090000Z", "c");
  writeFileSync(join(home, "away"), "");
  const failed = step(home);
  assert.equal(statusOf(home).correctionWaits?.file, file);
  assert.match(statusOf(home).correctionWaits.reason, /feat\/a into feat\/b.*the push to the mailbox failed/);
  assert.match(failed.stdout, /the push to the mailbox failed/);
  assert.equal(taskState(home, "b").notFollowing, undefined);
  assert.equal(taskState(home, "c").attempts.length, 1);
  renameSync(join(home, "mailbox.away"), join(home, "mailbox.git"));
  assert.match(step(home).stdout, /c: started attempt 2 on feat\/c .*correction/);
  assert.ok(isAncestor(home, "feat/a", "feat/b"), "the push landed");
  assert.equal(statusOf(home).correctionWaits, undefined);
  assert.equal(settle(home, "c").state, "done");
});

test("ROL-R6, ROL-R16: a lower correction, or a stop, that arrives during the walk is met before the upper correction starts", () => {
  const arrives = 'if [ -f "$HOME/late.md" ]; then mkdir -p "$HOME/director/shop/corrections"; mv "$HOME/late.md" "$HOME/director/shop/corrections/20261227T100000Z-a.md"; fi; if [ -f "$HOME/late.stop" ]; then mv "$HOME/late.stop" "$HOME/director/shop/.nbs-stop-requested"; fi';
  const home = stackOfThree("walk-late", { modes: ["correct"], settings: { checkCommand: arrives } });
  const correctA = (stamp) => {
    writeCorrection(home, stamp, "a");
    step(home);
    assert.equal(settle(home, "a").state, "done");
  };
  correctA("20261227T080000Z");
  writeCorrection(home, "20261227T090000Z", "c");
  writeFileSync(join(home, "late.md"), REMARK);
  const walked = step(home);
  assert.match(walked.stdout, /feat\/a merged into feat\/b, checked and pushed/);
  assert.match(walked.stdout, /a: started attempt 3 on feat\/a .*correction 20261227T100000Z-a\.md/);
  assert.doesNotMatch(walked.stdout, /the walk below it/, "a's correction had no walk: b is above it");
  assert.equal(settle(home, "a").state, "done");
  writeFileSync(join(home, "late.stop"), "");
  assert.match(step(home).stdout, /feat\/a merged into feat\/b, checked and pushed/);
  assert.equal(taskState(home, "c").attempts.length, 1, "no session for a stop to end at once");
});

test("ROL-R6: a walk that the corrector's worktree can't make starts no correction, and says why", () => {
  const home = stackOfThree("walk-no-worktree", { modes: ["correct"] });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const file = writeCorrection(home, "20261227T090000Z", "c");
  rmSync(corrector(home), { recursive: true, force: true });
  rmSync(join(shop(home), ".git", "worktrees"), { recursive: true, force: true });
  writeFileSync(join(shop(home), ".git", "worktrees"), "in the way\n");
  const said = step(home).stdout;
  assert.match(said, /can't make the worktree/);
  assert.ok(said.split("\n").some((line) => line.includes(file) && line.includes("can't start")), said);
  assert.equal(taskState(home, "c").attempts.length, 1);
});

test("ROL-R6: --dry-run says the merge the walk would make before the correction, and makes none", () => {
  const home = stackOfThree("walk-dry", { modes: ["correct"] });
  writeCorrection(home, "20261227T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  const file = writeCorrection(home, "20261227T090000Z", "c");
  const before = mailboxTip(home, "feat/b");
  const said = run(home, "--dry-run", "--once", "shop");
  assert.equal(said.status, 0, said.stderr);
  assert.ok(said.stdout.split("\n").some((line) => line.startsWith("(dry run)") && line.includes("feat/a into feat/b") && line.includes(file)), said.stdout);
  assert.equal(mailboxTip(home, "feat/b"), before);
  assert.equal(taskState(home, "c").attempts.length, 1);
});

// DIR-R16: several builders only once proven.
const APART = "- a: A\n  - areas: a\n- b: B\n  - areas: b\n- c: C\n  - areas: c\n";
const requestOf = (home) => join(folder(home), ".nbs-prove-builders");
const askProof = (home, builders) => writeFileSync(requestOf(home), `${builders}\n`);
const proofsOf = (home) => JSON.parse(readFileSync(join(folder(home), "builders-proof.json"), "utf8"));
/** A full check of three seconds that logs its Compose project, its copy, its commit, its start and its end (ms). */
const TIMED = 'started=$(date +%s%3N); sleep 3; echo "$COMPOSE_PROJECT_NAME $PWD $(git rev-parse HEAD) $started $(date +%s%3N)" >> "$HOME/timed"';
const timedRuns = (home) =>
  readFileSync(join(home, "timed"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split(" "))
    .map(([compose, copy, commit, started, ended]) => ({ compose, copy, commit, started: Number(started), ended: Number(ended) }));

test("DIR-R16: builders above the proven number wait, and it is said, in the log and in the status", () => {
  const none = makeHome("prove-none", { roadmap: APART, modes: ["sleep"], settings: { maxConcurrentTasks: 3 }, proven: 0 });
  assert.match(step(none).stdout, /1 builder: 3 asked, 1 proven/);
  waitHalf(none, ["a"], () => shop(none));
  step(none);
  assert.equal(taskState(none, "b"), undefined);
  assert.deepEqual(statusOf(none).builders, { asked: 3, proven: 1, text: "1 builder: 3 asked, 1 proven" });
  stopAll(none);
  const two = makeHome("prove-two", { roadmap: APART, modes: ["sleep"], settings: { maxConcurrentTasks: 3 }, proven: 2 });
  for (let index = 0; index < 3; index += 1) step(two);
  waitHalf(two, ["a", "b"]);
  assert.equal(taskState(two, "c"), undefined);
  assert.equal(statusOf(two).builders.text, "2 builders: 3 asked, 2 proven", "kept when the quota gate writes the status");
  stopAll(two);
});

test("DIR-R16: at one builder asked (the default), the status says nothing of builders, a proof there or not", () => {
  const home = makeHome("prove-default", { roadmap: "- a: A\n", proven: 3 });
  step(home);
  assert.equal(settle(home, "a").state, "done");
  assert.equal("builders" in statusOf(home), false);
});

test("DIR-R16: asked for, the proof runs one full check alone, then n at the same moment, in n clean copies of main, each its own Compose project", () => {
  const home = makeHome("prove-run", { roadmap: APART, modes: ["sleep"], settings: { maxConcurrentTasks: 3, fullCheckCommand: TIMED }, proven: 0 });
  moveMain(home, "news.txt", "main moved");
  askProof(home, 3);
  const result = step(home);
  assert.equal(taskState(home, "a"), undefined, "nothing starts in that step");
  const [single, ...together] = timedRuns(home);
  assert.equal(together.length, 3);
  assert.ok(together.every((run) => run.started >= single.ended), "the single run is alone");
  assert.ok(Math.max(...together.map((run) => run.started)) < Math.min(...together.map((run) => run.ended)), "the three overlap");
  for (const field of ["compose", "copy"]) assert.equal(new Set(together.map((run) => run[field])).size, 3, field);
  for (const { compose } of together) assert.match(compose, /^[a-z0-9][a-z0-9_-]*$/, "a name Compose takes");
  assert.deepEqual([...new Set([single, ...together].map((run) => run.commit))], [mailboxTip(home, "main")]);
  for (const { copy } of [single, ...together]) assert.equal(existsSync(copy), false, "the copies are removed");
  assert.equal(git(shop(home), "worktree", "list").split("\n").length, 1);
  const {
    proofs: [proof],
  } = proofsOf(home);
  assert.deepEqual([proof.builders, proof.passed, proof.commit, proof.runs.length, proof.suite], [3, true, mailboxTip(home, "main"), 3, null]);
  assert.ok(proof.lowestFreeMemoryBytes > 0 && proof.highestLoad >= 0);
  for (const run of [proof.single, ...proof.runs]) assert.ok(run.result === "pass" && run.seconds >= 0 && existsSync(run.log), JSON.stringify(run));
  assert.match(result.stdout, /3 full checks at once passed/);
  assert.equal(existsSync(requestOf(home)), false);
  assert.match(folderLog(home).split("\n")[0], /proof of 3 builders/);
  for (let index = 0; index < 3; index += 1) step(home);
  waitHalf(home, ["a", "b", "c"]);
  assert.ok(!folderLog(home).includes("outside: builders-proof.json"), "the loop's own file");
  stopAll(home);
});

test("DIR-R16: full checks that pass alone and fail together prove nothing: one builder", () => {
  const command = 'mkdir "$HOME/port" || exit 1; sleep 3; rmdir "$HOME/port"';
  const home = makeHome("prove-fail", { roadmap: APART, modes: ["sleep"], settings: { maxConcurrentTasks: 2, fullCheckCommand: command }, proven: 0 });
  askProof(home, 2);
  assert.match(step(home).stdout, /2 full checks at once failed/);
  const {
    proofs: [proof],
  } = proofsOf(home);
  assert.deepEqual([proof.passed, proof.single.result, proof.runs.map((run) => run.result).sort()], [false, "pass", ["fail", "pass"]]);
  step(home);
  step(home);
  waitHalf(home, ["a"], () => shop(home));
  assert.equal(taskState(home, "b"), undefined);
  stopAll(home);
});

test("DIR-R16: a full check that fails alone ends the proof there", () => {
  const home = makeHome("prove-alone", { roadmap: "- stop\n", settings: { fullCheckCommand: 'echo run >> "$HOME/full-runs"; exit 1' } });
  askProof(home, 4);
  assert.match(step(home).stdout, /4 full checks at once not tried: one alone fails/);
  assert.equal(fullRuns(home), 1);
  assert.equal(proofsOf(home).proofs[0].passed, false);
});

test("DIR-R16: the proof waits until no session runs, and nothing new starts before it", () => {
  const home = makeHome("prove-wait", { roadmap: APART, modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  waitHalf(home, ["a"]);
  askProof(home, 3);
  assert.match(step(home).stdout, /proof of 3 builders waits/);
  assert.equal(taskState(home, "b"), undefined);
  assert.equal(proofsOf(home).proofs[0].builders, 2);
  assert.ok(existsSync(requestOf(home)));
  stopAll(home);
});

test("DIR-R16: while it runs, the proof is recorded as not ended: a VM that dies under it proves nothing and doesn't try it again", () => {
  const command = 'cp "$HOME/director/shop/builders-proof.json" "$HOME/during.json"; ls -A "$HOME/director/shop" > "$HOME/during.ls"';
  const home = makeHome("prove-crash", { roadmap: "- stop\n", settings: { maxConcurrentTasks: 2, fullCheckCommand: command } });
  askProof(home, 2);
  step(home);
  const during = JSON.parse(readFileSync(join(home, "during.json"), "utf8"));
  assert.deepEqual(during.proofs.map((proof) => [proof.builders, proof.passed]), [[2, false]]);
  assert.ok(!readFileSync(join(home, "during.ls"), "utf8").split("\n").includes(".nbs-prove-builders"));
  assert.equal(proofsOf(home).proofs[0].passed, true);
});

test("DIR-R16: a stop ends the proof at once: the earlier proof stays, and the request too", () => {
  const command = 'touch "$HOME/director/shop/.nbs-stop-requested"; sleep 40';
  const home = makeHome("prove-stop", { roadmap: "- stop\n", settings: { maxConcurrentTasks: 2, fullCheckCommand: command } });
  const before = proofsOf(home);
  askProof(home, 3);
  const startedAt = Date.now();
  const result = run(home, "shop");
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  assert.ok(Date.now() - startedAt < 30_000);
  assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
  assert.deepEqual(proofsOf(home), before);
  assert.equal(readFileSync(requestOf(home), "utf8").trim(), "3");
});

test("DIR-R16: when the checks' runner dies, what it started is ended and the earlier proof stays", () => {
  // A second first: the runner tells the loop the check's process group just after starting it; dead before that, nothing could be ended.
  const command = 'sleep 40 & echo $! > "$HOME/child"; sleep 1; kill -9 $PPID; wait';
  const home = makeHome("prove-runner", { roadmap: "- stop\n", settings: { maxConcurrentTasks: 2, fullCheckCommand: command } });
  const before = proofsOf(home);
  askProof(home, 3);
  assert.match(step(home).stdout, /the proof of 3 builders could not be run/);
  const child = readFileSync(join(home, "child"), "utf8").trim();
  waitFor(() => !existsSync(`/proc/${child}`), "the check's end");
  assert.deepEqual(proofsOf(home), before);
  assert.equal(existsSync(requestOf(home)), false);
});

test("DIR-R16: a request that can't be honored is said and removed; a dry run says what would run and changes nothing", () => {
  const home = makeHome("prove-bad", { roadmap: "- stop\n" });
  askProof(home, 12);
  assert.match(step(home).stdout, /not a whole number from 2 to 8/);
  assert.equal(existsSync(requestOf(home)), false);
  askProof(home, 2);
  assert.match(run(home, "--once", "--dry-run", "shop").stdout, /\(dry run\) would run the proof of 2 builders/);
  assert.ok(existsSync(requestOf(home)));
  assert.equal(existsSync(join(folder(home), "builders-proof.json")), false);
  const unset = makeHome("prove-unset", { roadmap: "- stop\n", settings: { fullCheckCommand: null } });
  askProof(unset, 2);
  assert.match(step(unset).stdout, /fullCheckCommand is not set/);
  assert.equal(existsSync(requestOf(unset)), false);
});

test("DIR-R16: with several builders, each full check has its own Compose project; with one, its environment is as before", () => {
  for (const [name, maximum] of [["prove-compose", 2], ["prove-compose-one", 1]]) {
    const home = makeHome(name, { roadmap: "- a: A\n  - areas: a\n- b: B\n  - areas: b\n", modes: ["done"], settings: { maxConcurrentTasks: maximum, fullCheckCommand: 'echo "[$COMPOSE_PROJECT_NAME]" >> "$HOME/compose"' } });
    step(home);
    assert.equal(settle(home, "a").state, "done");
    for (let index = 0; index < 5 && taskState(home, "b") === undefined; index += 1) step(home);
    assert.equal(settle(home, "b").state, "done");
    const names = readFileSync(join(home, "compose"), "utf8").split("\n").filter(Boolean);
    assert.equal(names.length, 2);
    if (maximum === 1) assert.deepEqual(names, ["[]", "[]"]);
    else assert.ok(new Set(names).size === 2 && !names.includes("[]"), names.join(" "));
  }
});

test("DIR-R16: a full check that failed beside another and passes alone withdraws the proof: said, back to one builder", async () => {
  const command = 'test -f "$HOME/failed" || { touch "$HOME/failed"; exit 1; }';
  const home = makeHome("prove-withdraw", { roadmap: APART, modes: ["done", "sleep"], settings: { maxConcurrentTasks: 2, fullCheckCommand: command } });
  step(home);
  waitFor(() => existsSync(join(folder(home), "tasks", "a.outcome.json")), "a's answer");
  // Another session's full check, a process of its own: it ends a second after a's has failed.
  const other = join(home, "other.mjs");
  const noted = JSON.stringify({ commit: "b".repeat(40), command });
  writeFileSync(
    other,
    `import { existsSync } from "node:fs";
import { startRun } from ${JSON.stringify(new URL("lib/check-runs.mjs", import.meta.url).href)};
const end = startRun(${JSON.stringify(folder(home))}, ${noted});
console.log("started");
const poll = setInterval(() => {
  if (!existsSync(${JSON.stringify(join(home, "failed"))})) return;
  clearInterval(poll);
  setTimeout(() => end("pass"), 1000);
}, 50);
`,
  );
  const beside = spawn(process.execPath, [other], { stdio: ["ignore", "pipe", "inherit"] });
  try {
    await new Promise((resolve) => beside.stdout.once("data", resolve));
    assert.equal(settle(home, "a").state, "done", "a pass at the second run is still a pass");
    step(home);
    assert.deepEqual(proofsOf(home).proofs, []);
    assert.match(statusOf(home).builders.text, /^1 builder: 2 asked, 1 proven \(the proof was withdrawn at /);
    assert.match(folderLog(home), /the proof of 2 builders is withdrawn/);
    assert.ok(!folderLog(home).split("\n").some((line) => line.startsWith("outside:")), folderLog(home));
    assert.equal(git(folder(home), "ls-files", "check-passes"), "", "the runs' notes are scratch");
  } finally {
    beside.kill();
  }
  stopAll(home);
});

// ROL-S5: a branch blocked only by its check is checked again when its base moved (ROL-R7).
/** The full check, recorded, passing once the commit checked holds fixed.txt. */
const NEEDS_FIX = `${FULL_RECORD}; [ -e fixed.txt ]`;
const RECHECKED = /rechecked after its base moved \(main at [0-9a-f]{12}\)/;
/** Item a built, then blocked by its full check, at its one attempt. */
const blockedByCheck = (name, { fullCheckCommand = NEEDS_FIX, ...options } = {}) => {
  const home = makeHome(name, { roadmap: "- a: First\n", ...options, settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand, ...options.settings } });
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  return home;
};

test("ROL-R7: a task blocked by its check, main moved on: main merged in, checked once, pushed and done, with no session", () => {
  const home = blockedByCheck("recheck-pass");
  const blocked = taskState(home, "a");
  const own = localTip(home, "feat/a");
  const mainBefore = mailboxTip(home, "main");
  assert.deepEqual([blocked.attempts[0].failedOn, blocked.attempts[0].checked], ["check", { tip: own, baseTip: mainBefore, reviewTime: "1 min" }]);
  step(home);
  assert.deepEqual(fullChecksRan(home), [`full ${own}`], "main hasn't moved: no second check");
  moveMain(home, "fixed.txt", "fixed\n");
  const result = step(home);
  assert.match(result.stdout, RECHECKED);
  const tip = mailboxTip(home, "feat/a");
  assert.deepEqual(fullChecksRan(home), [`full ${own}`, `full ${tip}`], "the commit checked is the one pushed");
  assert.equal(git(join(home, "mailbox.git"), "log", "-1", "--format=%P %s", "feat/a"), `${own} ${mailboxTip(home, "main")} Merge branch 'main' into feat/a`);
  const task = taskState(home, "a");
  assert.deepEqual([task.state, task.tip, task.workTip, task.base, task.reviewTime], ["done", tip, tip, "main", "1 min"]);
  assert.deepEqual(task.attempts.map((attempt) => attempt.result), ["failed", "done"]);
  assert.match(task.attempts[1].reason, RECHECKED);
  const [level, verdict, note] = verdictOf(home, "a");
  assert.deepEqual([level, verdict], ["full", "pass"]);
  assert.match(note, RECHECKED);
  assert.match(reviewCopyOf(home, "a"), /^full check: passed, rechecked after its base moved \(main at [0-9a-f]{12}\)$/m);
  assert.equal(sessionCount(home), 1, "no session");
  assert.equal(localTip(home, "feat/a"), tip, "the local branch follows");
  assert.equal(git(shop(home), "branch", "--show-current"), "", "ROL-R8: a delivered branch is checked out nowhere");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "all of it committed");
  step(home);
  assert.equal(fullChecksRan(home).length, 2, "nothing more to check");
});

test("ROL-R7: a re-check that fails leaves the task blocked and its branch as it was, once for each tip of its base", () => {
  const home = blockedByCheck("recheck-fail");
  const own = localTip(home, "feat/a");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  const again = taskState(home, "a");
  assert.equal(again.state, "blocked");
  assert.deepEqual([again.attempts.at(-1).failedOn, again.attempts.at(-1).checked.baseTip], ["check", mailboxTip(home, "main")]);
  assert.equal(fullChecksRan(home).length, 2);
  assert.deepEqual(mailboxBranches(home), ["main"], "nothing pushed");
  assert.equal(localTip(home, "feat/a"), own);
  step(home);
  assert.equal(fullChecksRan(home).length, 2, "the same tip never twice");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
  assert.ok(isAncestor(home, own, "feat/a"));
  assert.equal(sessionCount(home), 1);
});

test("ROL-R7, CHK-R5: a task blocked on a question, or by a check that exits with 75, is never checked again; nor is one whose re-check exits with 75", () => {
  const asked = makeHome("recheck-question", { roadmap: "- a: First\n", modes: ["blocked"], settings: { fullCheckCommand: FULL_RECORD } });
  step(asked);
  assert.equal(settle(asked, "a").attempts[0].failedOn, "question");
  moveMain(asked, "fixed.txt", "fixed\n");
  step(asked);
  assert.deepEqual([taskState(asked, "a").state, fullChecksRan(asked).length], ["blocked", 0]);

  const environment = blockedByCheck("recheck-75", { fullCheckCommand: `${FULL_RECORD}; exit 75` });
  assert.equal(taskState(environment, "a").attempts[0].failedOn, "question");
  moveMain(environment, "fixed.txt", "fixed\n");
  step(environment);
  assert.deepEqual([taskState(environment, "a").state, fullChecksRan(environment).length], ["blocked", 1]);

  const later = blockedByCheck("recheck-then-75", { fullCheckCommand: `${FULL_RECORD}; [ ! -e news.txt ] || exit 75; [ -e fixed.txt ]` });
  moveMain(later, "news.txt", "main moved\n");
  step(later);
  assert.match(taskState(later, "a").question, /exited with 75/);
  moveMain(later, "fixed.txt", "fixed\n");
  step(later);
  assert.deepEqual([taskState(later, "a").state, fullChecksRan(later).length], ["blocked", 2]);
});

test("ROL-R7: a base that conflicts with the blocked branch leaves it blocked, no check run, said once", () => {
  const home = blockedByCheck("recheck-conflict");
  moveMain(home, "work-a.txt", "main's own\n");
  assert.match(step(home).stdout, /main conflicts with feat\/a \(work-a\.txt\)/);
  assert.equal(taskState(home, "a").state, "blocked");
  assert.doesNotMatch(step(home).stdout, /conflicts with/);
  assert.equal(fullChecksRan(home).length, 1);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
});

test("ROL-R7, FLW-R11, R12: a delivered branch whose correction its check blocked: the re-check holds the correction's work; passed, its record says done and the branch above gets its impact", () => {
  const fullCheckCommand = `${FULL_RECORD}; ! grep -q corrected work-a.txt || [ -e fixed.txt ]`;
  const home = makeHome("recheck-correction", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done", "correct"], settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand } });
  buildAll(home, ["a", "b"]);
  const from = taskState(home, "a").tip;
  const file = writeCorrection(home, "20261228T090000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  const kept = localTip(home, "feat/a");
  assert.notEqual(kept, from);
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  const task = taskState(home, "a");
  assert.equal(task.state, "done", JSON.stringify(task));
  assert.ok(isAncestor(home, kept, "feat/a"), "the correction's work is delivered");
  assert.deepEqual(task.corrections.map((record) => [record.file, record.result, record.tip]), [[file, "done", task.tip]]);
  assert.deepEqual(taskState(home, "b").impact.corrections, [{ task: "a", file, from, to: task.tip }]);
  assert.equal(sessionCount(home), 3);
});

test("ROL-R7: a stacked branch is checked again when the branch below it is corrected, and follows it then", () => {
  const fullCheckCommand = `${FULL_RECORD}; [ ! -e work-b.txt ] || grep -q corrected work-a.txt`;
  const home = makeHome("recheck-stacked", { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done", "correct"], settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand } });
  buildAll(home, ["a"]);
  step(home);
  assert.equal(settle(home, "b").state, "blocked");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a"), "a follows main first");
  writeCorrection(home, "20261228T090000Z", "a");
  for (let index = 0; index < 20 && taskState(home, "b").state === "blocked"; index += 1) {
    step(home);
    spawnSync("sleep", ["0.2"]);
  }
  const b = taskState(home, "b");
  assert.deepEqual([b.state, b.base], ["done", "feat/a"]);
  assert.ok(isAncestor(home, "feat/a", "feat/b"));
  assert.match(reviewCopyOf(home, "b"), /^Stack: 2 of 2 on feat\/a, base feat\/a$/m);
  assert.equal(sessionCount(home), 3, "no session for b");
});

test("ROL-R7: an answer sent for the blocked task goes first; --dry-run says the re-check and makes none; a stop starts none", () => {
  const home = blockedByCheck("recheck-dry", { modes: ["done", "sleep"] });
  moveMain(home, "fixed.txt", "fixed\n");
  const dry = run(home, "--once", "--dry-run", "shop");
  assert.match(dry.stdout, /\(dry run\) a: would check feat\/a again, main merged in/);
  writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
  step(home);
  rmSync(join(folder(home), ".nbs-stop-requested"));
  assert.deepEqual([taskState(home, "a").state, fullChecksRan(home).length], ["blocked", 1]);
  writeCorrection(home, "20261228T090000Z", "a");
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(fullChecksRan(home).length, 1);
  stopAll(home);
});

test("ROL-R7: a push the mailbox refuses after a re-check leaves the task blocked with that question, nothing moved", () => {
  const home = blockedByCheck("recheck-refused");
  const own = localTip(home, "feat/a");
  writeFileSync(join(home, "mailbox.git", "hooks", "pre-receive"), "#!/bin/sh\ngrep -q refs/heads/main || { echo no >&2; exit 1; }\n", { mode: 0o755 });
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  const task = taskState(home, "a");
  assert.deepEqual([task.state, task.tip, localTip(home, "feat/a")], ["blocked", undefined, own]);
  assert.match(task.question, /The mailbox refused the push of feat\/a/);
  assert.equal(git(shop(home), "status", "--porcelain"), "");
  step(home);
  assert.equal(fullChecksRan(home).length, 2);
});

test("ROL-R7, ROL-R13: no re-check while a session runs: it goes on, its checkout untouched", () => {
  const home = blockedByCheck("recheck-beside", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "sleep"] });
  step(home);
  waitHalf(home, ["b"], () => shop(home));
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.deepEqual([taskState(home, "a").state, taskState(home, "b").state, fullChecksRan(home).length], ["blocked", "running", 1]);
  assert.equal(git(shop(home), "branch", "--show-current"), "feat/b");
  stopAll(home);
});

test("ROL-R7: main moved during the session, after its branch got it: the check that failed hadn't that tip, so the branch is checked again", () => {
  const home = makeHome("recheck-moved-before", { roadmap: "- a: First\n", settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand: NEEDS_FIX } });
  step(home);
  waitFor(() => existsSync(join(folder(home), "tasks", "a.outcome.json")), "a's answer");
  moveMain(home, "fixed.txt", "fixed\n");
  git(shop(home), "fetch", "-q");
  assert.equal(settle(home, "a").state, "blocked");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
});

test("ROL-R7, CUT-R6: a general review neither run nor said not run is still said in the review copy after a re-check", () => {
  const home = makeHome("recheck-general", { roadmap: "- a: First\n", settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand: NEEDS_FIX, ...GENERAL_REVIEW } });
  step(home);
  assert.equal(settle(home, "a").attempts[0].result, "incomplete");
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
  assert.ok(reviewCopyOf(home, "a").includes(NOT_ATTEMPTED));
});

test("ROL-R7, CHK-R3: without a full check command nothing is checked again, and the base's move is not used up", () => {
  const home = blockedByCheck("recheck-unset");
  const settingsPath = join(folder(home), "settings.json");
  const settings = readFileSync(settingsPath, "utf8");
  writeFileSync(settingsPath, JSON.stringify({ ...JSON.parse(settings), fullCheckCommand: undefined }));
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.equal(taskState(home, "a").state, "blocked");
  writeFileSync(settingsPath, settings);
  step(home);
  assert.equal(taskState(home, "a").state, "done");
});

/** What a re-check left undone: the task's file as it was (`text`), and its local branch. */
const forgetRecheck = (home, text, own) => {
  writeFileSync(join(folder(home), "tasks", "a.json"), text);
  git(shop(home), "update-ref", "refs/heads/feat/a", own);
};

test("ROL-R7, ROL-D26: a re-check pushed by a loop that died before it recorded it: the next one takes the commit pushed, checks it and makes the task done", () => {
  const home = blockedByCheck("recheck-lost");
  const own = localTip(home, "feat/a");
  const before = readFileSync(join(folder(home), "tasks", "a.json"), "utf8");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  const pushed = mailboxTip(home, "feat/a");
  forgetRecheck(home, before, own);
  step(home);
  assert.deepEqual([taskState(home, "a").state, taskState(home, "a").tip, mailboxTip(home, "feat/a"), localTip(home, "feat/a")], ["done", pushed, pushed, pushed]);
  assert.equal(fullChecksRan(home).at(-1), `full ${pushed}`);
});

test("ROL-R7, ROL-D26: a push that landed but was recorded as failed: the next move of the base is merged into what the mailbox has", () => {
  const home = blockedByCheck("recheck-landed");
  const own = localTip(home, "feat/a");
  const before = taskState(home, "a");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  const pushed = mailboxTip(home, "feat/a");
  const [attempt] = before.attempts;
  forgetRecheck(home, JSON.stringify({ ...before, attempts: [{ ...attempt, checked: { ...attempt.checked, baseTip: mailboxTip(home, "main") } }] }), own);
  step(home);
  assert.equal(taskState(home, "a").state, "blocked", "the tip it was recorded with");
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
  assert.ok(isAncestor(home, pushed, "feat/a") && isAncestor(home, "main", "feat/a"));
});

test("ROL-R7, ROL-D26: a commit someone else pushed on the blocked branch is never delivered by a re-check", () => {
  const home = blockedByCheck("recheck-foreign");
  git(shop(home), "push", "-q", "origin", "feat/a");
  pushByHand(home, "feat/a", "foreign.txt", "not reviewed\n");
  const foreign = mailboxTip(home, "feat/a");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.deepEqual([taskState(home, "a").state, mailboxTip(home, "feat/a")], ["blocked", foreign]);
});

test("ROL-R7, DSK-Q7: a re-check's end that can't be written is kept and written later, with no second check; the local branch moves only then", { skip: process.getuid?.() === 0 && "root writes anywhere" }, async () => {
  const home = blockedByCheck("recheck-unwritten", { fullCheckCommand: `${NEEDS_FIX} && chmod 555 "$HOME/director/shop/tasks"` });
  const own = localTip(home, "feat/a");
  const tasks = join(folder(home), "tasks");
  moveMain(home, "fixed.txt", "fixed\n");
  const { output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "1000" });
  const waitOutput = async (condition, what) => {
    for (let index = 0; index < 150 && !condition(); index += 1) await delay(100);
    assert.ok(condition(), `${what}: ${output.stdout}${output.stderr}`);
  };
  try {
    await waitOutput(() => output.stdout.split("its task file could not be written").length > 2, "said at two steps");
    assert.deepEqual([taskState(home, "a").state, localTip(home, "feat/a")], ["blocked", own]);
    chmodSync(tasks, 0o755);
    await waitOutput(() => taskState(home, "a").state === "done" && localTip(home, "feat/a") !== own, "written once it can be");
  } finally {
    chmodSync(tasks, 0o755);
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    await within(exit, 20_000, "the loop's end");
  }
  assert.equal(fullChecksRan(home).length, 2);
});

test("ROL-R7, ROL-D26: a re-check's push doesn't run the project's pre-push hook, which would test the checkout's files", () => {
  const home = blockedByCheck("recheck-hook");
  writeFileSync(join(shop(home), ".git", "hooks", "pre-push"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
});

test("ROL-R7, ROL-D26: a push that fails without a refusal leaves the task blocked by its check; not tried again before the base moves", () => {
  const home = blockedByCheck("recheck-unpushed");
  git(shop(home), "config", "remote.origin.pushurl", join(home, "nowhere.git"));
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.deepEqual([taskState(home, "a").state, taskState(home, "a").attempts.at(-1).failedOn], ["blocked", "check"]);
  assert.match(taskState(home, "a").question, /the push to the mailbox failed/);
  git(shop(home), "config", "--unset", "remote.origin.pushurl");
  step(home);
  assert.equal(fullChecksRan(home).length, 2);
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
});

test("ROL-R7, CHK-D8: a blocked correction's branch merged during its re-check gets no push, and no other check", () => {
  const merge = 'git clone -q "$HOME/mailbox.git" "$HOME/merger" && cd "$HOME/merger" && git merge -q --no-ff -m "Merge a" origin/feat/a && git push -q origin main';
  const fullCheckCommand = `${FULL_RECORD}; grep -q corrected work-a.txt || exit 0; [ -e fixed.txt ] || exit 1; ${merge}`;
  const home = makeHome("recheck-merged", { roadmap: "- a: First\n", modes: ["done", "correct"], settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand } });
  buildAll(home, ["a"]);
  const delivered = taskState(home, "a").tip;
  writeCorrection(home, "20261228T090000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  const before = taskState(home, "a");
  moveMain(home, "fixed.txt", "fixed\n");
  assert.match(step(home).stdout, /a: feat\/a was merged meanwhile: nothing pushed/);
  assert.deepEqual([mailboxTip(home, "feat/a"), taskState(home, "a")], [delivered, before]);
  const checks = fullChecksRan(home).length;
  step(home);
  assert.equal(fullChecksRan(home).length, checks);
});

test("ROL-R7, ROL-D26: another branch merged by hand into the blocked one is never delivered by a re-check", () => {
  const home = blockedByCheck("recheck-foreign-merge");
  git(shop(home), "push", "-q", "origin", "feat/a");
  const other = otherClone(home, "by-hand");
  git(other, "switch", "-q", "-c", "feat/x");
  commitFile(other, "x.txt", "not reviewed\n", "feat: x");
  git(other, "push", "-q", "origin", "feat/x");
  git(other, "switch", "-q", "feat/a");
  git(other, "merge", "-q", "--no-ff", "-m", "Merge branch 'feat/x' into feat/a", "feat/x");
  git(other, "push", "-q", "origin", "feat/a");
  const foreign = mailboxTip(home, "feat/a");
  moveMain(home, "fixed.txt", "fixed\n");
  step(home);
  assert.deepEqual([taskState(home, "a").state, mailboxTip(home, "feat/a")], ["blocked", foreign]);
});

for (const [first, unwritable] of [["the corrected task's", "a"], ["the impact's", "b"]]) {
  test(`ROL-R7, FLW-R11: a re-checked correction whose end stops at ${first} file loses no impact, and makes it due once`, () => {
    const fullCheckCommand = `${FULL_RECORD}; ! grep -q corrected work-a.txt || [ -e fixed.txt ]`;
    const home = makeHome(`recheck-impact-${unwritable}`, { roadmap: "- a: First\n- b: Second\n  - after: a\n", modes: ["done", "done", "correct"], settings: { maxAttempts: 1, fullCheckRuns: 1, fullCheckCommand } });
    buildAll(home, ["a", "b"]);
    const file = writeCorrection(home, "20261228T090000Z", "a");
    step(home);
    assert.equal(settle(home, "a").state, "blocked");
    moveMain(home, "fixed.txt", "fixed\n");
    // A folder in the place of its temporary file: that one task file can't be written.
    const inTheWay = join(folder(home), "tasks", `${unwritable}.json.tmp`);
    mkdirSync(inTheWay);
    step(home);
    assert.equal(taskState(home, "a").state, "blocked");
    assert.equal(taskState(home, "b").impact?.corrections.length, unwritable === "a" ? 1 : undefined);
    rmSync(inTheWay, { recursive: true });
    for (let index = 0; index < 20 && (taskState(home, "a").state !== "done" || taskState(home, "b").impact); index += 1) {
      step(home);
      spawnSync("sleep", ["0.2"]);
    }
    assert.equal(taskState(home, "a").state, "done");
    assert.deepEqual(taskState(home, "b").impacts.map((impact) => impact.corrections.map((entry) => entry.file)), [[file]]);
  });
}

// ROL-S7: nbs director pause (ROL-R18): with its request file there, what runs ends and settles, then nothing starts.
const pauseFile = (home) => join(folder(home), ".nbs-pause-requested");
const pauseLoop = (home) => writeFileSync(pauseFile(home), "");
const resumeLoop = (home) => rmSync(pauseFile(home));
/** The request's date, as the status says it. */
const pausedAt = (home) => statSync(pauseFile(home)).mtime.toISOString().replace(/\.\d+Z$/, "Z");
/** In a check's command: the user's pause arrives while it runs. */
const PAUSE_NOW = 'touch "$HOME/director/shop/.nbs-pause-requested"';
/** Every tip of the mailbox, every session and every check so far: what a paused loop leaves as it is. */
const workDone = (home) => ({
  tips: git(join(home, "mailbox.git"), "for-each-ref", "--format=%(refname) %(objectname)"),
  calls: taskCalls(home).length,
  checks: checksRan(home),
});
/** Three steps of a paused loop, which change none of workDone's. */
const assertHeld = (home) => {
  const before = workDone(home);
  for (let index = 0; index < 3; index += 1) step(home);
  assert.deepEqual(workDone(home), before);
  assert.deepEqual(directorStatus(home).paused, { since: pausedAt(home) });
};

test("ROL-R18: paused while a session runs: it ends, its check runs, its branch is pushed; then no item starts until the pause is gone; the status says paused, and since when", () => {
  const home = makeHome("pause-item", { roadmap: "- a: First\n- b: Second\n", settings: { fullCheckCommand: FULL_RECORD } });
  step(home);
  pauseLoop(home);
  const a = settle(home, "a");
  assert.deepEqual([a.state, a.tip, fullChecksRan(home)], ["done", mailboxTip(home, "feat/a"), [`full ${a.tip}`]]);
  assertHeld(home);
  assert.equal(taskState(home, "b"), undefined);
  resumeLoop(home);
  assert.match(step(home).stdout, /b: started attempt 1/);
  assert.equal("paused" in directorStatus(home), false);
  assert.equal(settle(home, "b").state, "done");
});

test("ROL-R18: a pause that arrives while a check runs lets it end, and its branch be pushed", () => {
  const home = makeHome("pause-check", { roadmap: "- a: First\n- b: Second\n", settings: { fullCheckCommand: `${PAUSE_NOW}; ${FULL_RECORD}` } });
  step(home);
  const a = settle(home, "a");
  assert.deepEqual([a.state, mailboxTip(home, "feat/a")], ["done", a.tip]);
  assertHeld(home);
  assert.equal(taskState(home, "b"), undefined);
});

test("ROL-R18, ROL-R16: paused, a running session is not interrupted, by the pause or by a correction, and the status says why the correction waits", () => {
  const home = buildingHome("pause-beside", { modes: ["correct"] });
  pauseLoop(home);
  const file = writeCorrection(home, "20270102T080000Z", "a");
  assertHeld(home);
  assert.ok(isRunning(home, "b"));
  assert.equal(existsSync(join(home, "interrupted")), false);
  const { correctionWaits } = directorStatus(home);
  assert.equal(correctionWaits.file, file);
  assert.match(correctionWaits.reason, /paused/);
  resumeLoop(home);
  step(home);
  assert.deepEqual(results(home, "b"), ["interrupted"]);
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  stopAll(home);
});

test("ROL-R18, ROL-R16: paused during a correction, it ends and is delivered; the task it interrupted goes on only after the resume", () => {
  const home = buildingHome("pause-correction", { modes: ["correct", "sleep"] });
  const file = writeCorrection(home, "20270102T080000Z", "a");
  step(home);
  step(home);
  pauseLoop(home);
  step(home);
  assert.equal(directorStatus(home).correctionWaits, undefined, "the one that runs doesn't wait");
  assert.equal(settle(home, "a").corrections[0].result, "done");
  assert.deepEqual(correctionsIn(home, "done"), [file]);
  assertHeld(home);
  assert.deepEqual([taskState(home, "b").state, ...results(home, "b")], ["waiting", "interrupted"]);
  resumeLoop(home);
  assert.match(step(home).stdout, /b: started attempt 2 on feat\/b/);
  stopAll(home);
});

test("ROL-R18: paused, a correction with no session running waits, its file where it was, the status saying why", () => {
  const home = makeHome("pause-correct", { roadmap: "- a: First\n", modes: ["done", "correct"] });
  buildAll(home, ["a"]);
  pauseLoop(home);
  const file = writeCorrection(home, "20270102T080000Z", "a");
  assertHeld(home);
  assert.deepEqual(correctionsIn(home), [file]);
  assert.equal(directorStatus(home).correctionWaits.file, file);
  resumeLoop(home);
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(directorStatus(home).correctionWaits, undefined);
  assert.equal(settle(home, "a").state, "done");
});

test("ROL-R18, ROL-Q8: paused, no delivered branch is refreshed, even without a session", () => {
  const home = makeHome("pause-refresh", { roadmap: "- a: First\n", settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a"]);
  pauseLoop(home);
  moveMain(home, "news.txt", "main moved\n");
  assertHeld(home);
  resumeLoop(home);
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a"));
});

test("ROL-R18: a pause that arrives during a refresh lets it end; the other branches, the stack's full check and the next item wait", () => {
  const home = makeHome("pause-mid-step", { roadmap: "- a: First\n- b: Second\n", settings: { checkCommand: `${LIGHT_RECORD}; ! [ -e news.txt ] || ${PAUSE_NOW}`, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a", "b"]);
  const before = mailboxTip(home, "feat/b");
  const full = fullChecksRan(home);
  moveMain(home, "news.txt", "main moved\n");
  appendFileSync(join(folder(home), "roadmap.md"), "- c: Third\n");
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a"), "the one it was on is pushed");
  assert.equal(mailboxTip(home, "feat/b"), before);
  assert.equal(taskState(home, "c"), undefined);
  assertHeld(home);
  assert.deepEqual(fullChecksRan(home), full);
});

test("ROL-R18: a pause that arrives during a stack's full check, which the environment then fails (75): neither the other stack's check nor the next item starts in that step", () => {
  const home = makeHome("pause-before-item", { roadmap: "- a: First\n- d: Apart\n", settings: { fullCheckRuns: 1, fullCheckCommand: `${FULL_RECORD}; [ ! -e news.txt ] || { ${PAUSE_NOW}; exit 75; }` } });
  buildAll(home, ["a", "d"]);
  const checks = fullChecksRan(home).length;
  moveMain(home, "news.txt", "main moved\n");
  appendFileSync(join(folder(home), "roadmap.md"), "- b: Second\n");
  assert.match(step(home).stdout, /: its full check could not be judged/);
  assert.equal(fullChecksRan(home).length, checks + 1);
  assert.equal(taskState(home, "b"), undefined);
});

test("ROL-R18, ROL-R6: a pause that arrives while the walk below a correction merges: that merge ends, the correction doesn't start", () => {
  const home = stackOfThree("pause-walk", { modes: ["correct"], settings: { checkCommand: `! grep -qs corrected work-a.txt || ! [ -e work-b.txt ] || ${PAUSE_NOW}` } });
  const upper = writeCorrection(home, "20270102T080000Z", "c");
  writeCorrection(home, "20270102T090000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "done");
  step(home);
  assert.ok(isAncestor(home, "feat/a", "feat/b"), "the merge under way is pushed");
  assertHeld(home);
  assert.deepEqual(correctionsIn(home), [upper]);
});

test("ROL-R18: paused, an upkeep that is due doesn't start", () => {
  const home = makeHome("pause-upkeep", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  buildAll(home, ["a"]);
  moveMain(home, "work-a.txt", "main own\n");
  setGate(home, 0.95);
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "due");
  pauseLoop(home);
  setGate(home, 0.1);
  assertHeld(home);
  assert.equal(taskState(home, "a").upkeep.state, "due");
  resumeLoop(home);
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  settleUpkeep(home, "a");
});

test("ROL-R18: an upkeep session that runs when the pause arrives ends and is delivered", () => {
  const home = makeHome("pause-upkeep-running", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "wait-resolve\n");
  buildAll(home, ["a"]);
  moveMain(home, "work-a.txt", "main own\n");
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  pauseLoop(home);
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "running", "not interrupted");
  writeFileSync(join(home, "go"), "");
  settleUpkeep(home, "a");
  assert.ok(isAncestor(home, "main", "feat/a"));
  assertHeld(home);
});

test("ROL-R18: paused, the impacts that a correction makes due don't start, and none is ended", () => {
  const { home } = correctedStack("pause-impact");
  pauseLoop(home);
  assertHeld(home);
  assert.deepEqual(impactSeen(home), []);
  for (const id of ["b", "c"]) assert.equal(taskState(home, id).impact.state, "due", id);
  resumeLoop(home);
  step(home);
  assert.equal(taskState(home, "b").impact.state, "running");
  settleImpact(home, "b");
});

test("ROL-R18, ROL-R7: paused, a branch blocked by its check is not checked again when its base moves", () => {
  const home = blockedByCheck("pause-recheck");
  pauseLoop(home);
  moveMain(home, "fixed.txt", "fixed\n");
  assertHeld(home);
  assert.equal(taskState(home, "a").state, "blocked");
  resumeLoop(home);
  step(home);
  assert.equal(taskState(home, "a").state, "done");
});

test("ROL-R18, DIR-R5, R16: paused, no fill and no builders' proof starts; the proof's request stays", () => {
  const home = makeHome("pause-fill", { roadmap: "- a: First\n", fills: ["fill"], settings: { keepGoing: true, fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a"]);
  pauseLoop(home);
  askProof(home, 2);
  assertHeld(home);
  assert.equal(fillCount(home), 0);
  assert.ok(existsSync(requestOf(home)));
});

test("ROL-R18: a fill that runs when the pause arrives ends, and its items are merged back", () => {
  const home = makeHome("pause-fill-running", { roadmap: "- a: First\n", fills: ["fill"], settings: { keepGoing: true } });
  buildAll(home, ["a"]);
  step(home);
  pauseLoop(home);
  settleFill(home);
  assert.match(readFileSync(join(folder(home), "roadmap.md"), "utf8"), /^- b1: Next$/m);
  assertHeld(home);
  assert.equal(taskState(home, "b1"), undefined);
});

test("ROL-R18, FLW-R15: a paused loop still records a branch merged on main; what was built on it is not refreshed", () => {
  const home = makeHome("pause-merge", { roadmap: STACK_OF_TWO });
  buildAll(home, ["a", "b"]);
  pauseLoop(home);
  mergeInMailbox(home, "feat/a");
  const upper = mailboxTip(home, "feat/b");
  assert.match(run(home, "--once", "--dry-run", "shop").stdout, /\(dry run\) a: would retire feat\/a \(merged\)/);
  assert.equal(localBranch(home, "feat/a"), true);
  assert.match(step(home).stdout, /a: merged; feat\/a retired/);
  assert.ok(taskState(home, "a").merged);
  assert.equal(localBranch(home, "feat/a"), false);
  assertHeld(home);
  assert.equal(mailboxTip(home, "feat/b"), upper);
});

test("ROL-R18: a stop is answered while paused, and the next start is still paused", () => {
  const home = buildingHome("pause-stop", { modes: ["sleep"] });
  pauseLoop(home);
  const since = pausedAt(home);
  stopAll(home);
  assert.deepEqual(results(home, "b"), ["stopped"]);
  rmSync(join(folder(home), ".nbs-stop-requested"));
  assertHeld(home);
  assert.equal(pausedAt(home), since);
  assert.equal(taskState(home, "b").state, "waiting");
});

test("ROL-R18: --dry-run on a paused loop says it, starts nothing and writes no status", () => {
  const home = makeHome("pause-dry", { roadmap: "- a: First\n" });
  pauseLoop(home);
  const { stdout } = run(home, "--once", "--dry-run", "shop");
  assert.ok(stdout.includes(`paused since ${pausedAt(home)}`), stdout);
  assert.doesNotMatch(stdout, /would start/);
  assert.equal(existsSync(join(folder(home), "status.json")), false);
});

test("ROL-R18: in its loop, the log says the pause once, and its end once; work starts again at the next step, with no restart", async () => {
  const home = makeHome("pause-loop", { roadmap: "- a: First\n" });
  pauseLoop(home);
  const since = pausedAt(home);
  const { output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "200" });
  try {
    await delay(5000);
    assert.equal(taskState(home, "a"), undefined);
    assert.equal(output.stdout.split(`paused since ${since}`).length, 2, output.stdout);
    resumeLoop(home);
    for (let index = 0; index < 150 && taskState(home, "a")?.state !== "done"; index += 1) await delay(100);
    assert.equal(taskState(home, "a")?.state, "done", output.stdout);
    assert.equal(output.stdout.split("the pause is over").length, 2, output.stdout);
  } finally {
    writeFileSync(join(folder(home), ".nbs-stop-requested"), "");
    await within(exit, 20_000, "the loop's end");
  }
});

test("ROL-R18, DIR-R6: paused with a builder free, no second item starts beside the one that runs", () => {
  const home = makeHome("pause-slot", { roadmap: "- a: First\n  - areas: src/a\n- b: Second\n  - areas: src/b\n", modes: ["sleep"], settings: { maxConcurrentTasks: 2 } });
  step(home);
  waitHalf(home, ["a"]);
  pauseLoop(home);
  assertHeld(home);
  assert.ok(isRunning(home, "a"));
  assert.equal(taskState(home, "b"), undefined);
  resumeLoop(home);
  step(home);
  assert.ok(isRunning(home, "b"));
  waitHalf(home, ["b"]);
  stopAll(home);
});

test("ROL-R18: a pause that arrives during a refresh: the impact session that is due doesn't start in that step", () => {
  const { home } = correctedStack("pause-mid-impact", { settings: { checkCommand: `! grep -qs corrected work-a.txt || ! [ -e work-b.txt ] || ${PAUSE_NOW}` } });
  step(home);
  assert.ok(isAncestor(home, "feat/a", "feat/b"), "the refresh under way is pushed");
  assertHeld(home);
  assert.deepEqual(impactSeen(home), []);
  assert.equal(taskState(home, "b").impact.state, "due");
});

test("ROL-R18, ROL-R16: paused while a session runs, a base that conflicts with a delivered branch interrupts nothing, and the status says why the branch waits", () => {
  const home = repairHome("pause-repair");
  pauseLoop(home);
  moveMain(home, "work-a.txt", "main's own\n");
  assertHeld(home);
  assert.ok(isRunning(home, "z"));
  assert.equal(existsSync(join(home, "interrupted")), false);
  const { correctionWaits } = directorStatus(home);
  assert.equal(correctionWaits.branch, "feat/a");
  assert.match(correctionWaits.reason, /conflicts.*paused/);
  resumeLoop(home);
  step(home);
  assert.deepEqual(results(home, "z"), ["interrupted"]);
  stopAll(home);
});

/** The quota data is two hours old, so the gate runs a probe, during which the user's pause arrives. */
const pauseDuringGate = (home) => {
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  const old = new Date(Date.now() - 2 * 3_600_000).toISOString();
  for (const path of readdirSync(sessions).map((name) => join(sessions, name))) writeFileSync(path, readFileSync(path, "utf8").replace(/"written_at":"[^"]*"/g, `"written_at":"${old}"`));
  writeFileSync(join(home, "probe.pauses"), "");
};

test("ROL-R18: a pause that arrives while the gate is asked for an upkeep: its session doesn't start before the resume", () => {
  const home = makeHome("pause-gate-upkeep", { roadmap: "- a: First\n" });
  writeFileSync(join(home, "upkeep.mode"), "resolve\n");
  buildAll(home, ["a"]);
  moveMain(home, "work-a.txt", "main own\n");
  pauseDuringGate(home);
  assert.match(step(home).stdout, /a: its upkeep session waits: the director is paused since/);
  assert.equal(taskState(home, "a").upkeep.state, "due");
  assertHeld(home);
  rmSync(join(home, "probe.pauses"));
  resumeLoop(home);
  step(home);
  assert.equal(taskState(home, "a").upkeep.state, "running");
  settleUpkeep(home, "a");
});

test("ROL-R18: a pause that arrives while the gate is asked for an impact: its session doesn't start", () => {
  const { home } = correctedStack("pause-gate-impact");
  pauseDuringGate(home);
  assert.match(step(home).stdout, /b: its impact session waits: the director is paused since/);
  assertHeld(home);
  assert.deepEqual(impactSeen(home), []);
  assert.equal(taskState(home, "b").impact.state, "due");
});

test("ROL-R18, ROL-R16: a pause that arrives while the gate is asked for a correction: the running session is not interrupted for it", () => {
  const home = buildingHome("pause-gate-interrupt", { modes: ["correct"] });
  const file = writeCorrection(home, "20270102T080000Z", "a");
  pauseDuringGate(home);
  step(home);
  assert.ok(isRunning(home, "b"));
  assert.equal(directorStatus(home).correctionWaits.file, file);
  assert.match(directorStatus(home).correctionWaits.reason, /paused/);
  assertHeld(home);
  assert.equal(existsSync(join(home, "interrupted")), false);
  stopAll(home);
});

test("ROL-R18, DIR-R16: a pause that arrives during the cleanup before the builders' proof: no check of it runs, its request stays", () => {
  const home = makeHome("pause-mid-proof", { roadmap: "- a: First\n", settings: { fullCheckCommand: FULL_RECORD } });
  buildAll(home, ["a"]);
  askProof(home, 2);
  writeFileSync(join(home, "bin", "docker"), `#!/bin/sh\n${PAUSE_NOW}\n`, { mode: 0o755 });
  const before = workDone(home);
  step(home);
  assert.deepEqual(workDone(home), before);
  assertHeld(home);
  assert.ok(existsSync(requestOf(home)));
});

test("ROL-R18, ROL-R16: paused, the status names the oldest correction that waits, a session running or not", () => {
  const home = buildingHome("pause-oldest", { modes: ["sleep"] });
  pauseLoop(home);
  const oldest = writeCorrection(home, "20270102T080000Z", "b");
  writeCorrection(home, "20270102T090000Z", "a");
  step(home);
  assert.equal(directorStatus(home).correctionWaits.file, oldest);
  stopAll(home);
  rmSync(join(folder(home), ".nbs-stop-requested"));
  step(home);
  assert.equal(directorStatus(home).correctionWaits.file, oldest);
});

// ROL-S8: unmergedLimit (ROL-R20): at the limit no roadmap item starts; everything else goes on.
const APART_THREE = "- a: First\n- b: Second\n- c: Third\n";
/** The setting changed by the user, or taken out (undefined). */
const setUnmergedLimit = (home, unmergedLimit) => {
  const path = join(folder(home), "settings.json");
  writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), unmergedLimit }));
};

test("ROL-R20: at the limit no new item starts, and the status and the log say how many wait and the limit; a merge lets the next one start, after the check of the branches it leaves", () => {
  const home = makeHome("limit-hold", { roadmap: APART_THREE, settings: { unmergedLimit: 2 } });
  buildAll(home, ["a", "b"]);
  for (let index = 0; index < 2; index += 1) assert.match(step(home).stdout, /2 branches unmerged \(limit 2\)/);
  assert.equal(taskState(home, "c"), undefined);
  assert.equal(directorStatus(home).waiting, "2 branches unmerged (limit 2)");
  mergeInMailbox(home, "feat/a");
  assert.match(step(home).stdout, /b: its full check passed/, "CHK-D8: the chain left is checked before the next item starts");
  assert.equal("waiting" in directorStatus(home), false);
  assert.match(step(home).stdout, /c: started attempt 1/);
  assert.equal(settle(home, "c").state, "done");
});

test("ROL-R20: without the setting nothing is held nor said; set below what waits, it holds from the next step; taken out, the next item starts", () => {
  const home = makeHome("limit-absent", { roadmap: APART_THREE });
  buildAll(home, ["a", "b"]);
  assert.equal("waiting" in directorStatus(home), false);
  setUnmergedLimit(home, 1);
  step(home);
  assert.equal(taskState(home, "c"), undefined);
  assert.equal(directorStatus(home).waiting, "2 branches unmerged (limit 1)");
  setUnmergedLimit(home, undefined);
  assert.match(step(home).stdout, /c: started attempt 1/);
  assert.equal("waiting" in directorStatus(home), false);
});

test("ROL-R20: a task that runs when the limit is reached finishes and is delivered; one that failed is tried again", () => {
  const home = makeHome("limit-running", { roadmap: APART_THREE, modes: ["done", "silent", "done"] });
  buildAll(home, ["a"]);
  step(home);
  setUnmergedLimit(home, 1);
  assert.equal(settle(home, "b").state, "waiting");
  assert.equal(directorStatus(home).waiting, "1 branch unmerged (limit 1)");
  assert.match(step(home).stdout, /b: started attempt 2/);
  assert.equal(settle(home, "b").state, "done");
  step(home);
  assert.equal(taskState(home, "c"), undefined);
  assert.equal(directorStatus(home).waiting, "2 branches unmerged (limit 1)");
});

test("ROL-R20, ROL-R16: at the limit a correction interrupts the running task, and that task goes on afterwards", () => {
  const home = buildingHome("limit-correction", { modes: ["correct", "done"] });
  setUnmergedLimit(home, 1);
  writeCorrection(home, "20270102T080000Z", "a");
  step(home);
  assert.deepEqual(results(home, "b"), ["interrupted"]);
  assert.match(step(home).stdout, /a: started attempt 2 on feat\/a .*correction/);
  assert.equal(settle(home, "a").corrections[0].result, "done");
  assert.equal(directorStatus(home).waiting, "1 branch unmerged (limit 1)");
  assert.match(step(home).stdout, /b: started attempt 2/);
  assert.equal(settle(home, "b").state, "done");
});

test("ROL-R20: at the limit the refreshes and the impacts go on", () => {
  const { home, to } = correctedStack("limit-impact", { settings: { unmergedLimit: 3 } });
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  assert.ok(isAncestor(home, "main", "feat/a") && isAncestor(home, to, "feat/b"));
  assert.equal(taskState(home, "b").impact.state, "running");
  assert.equal(directorStatus(home).waiting, "3 branches unmerged (limit 3)");
  settleImpact(home, "b");
});

test("ROL-R20: --dry-run at the limit says it, and writes no status", () => {
  const home = makeHome("limit-dry", { roadmap: APART_THREE });
  buildAll(home, ["a"]);
  setUnmergedLimit(home, 1);
  const { stdout } = run(home, "--once", "--dry-run", "shop");
  assert.match(stdout, /1 branch unmerged \(limit 1\)/);
  assert.doesNotMatch(stdout, /would start/);
  assert.equal("waiting" in directorStatus(home), false);
});

test("ROL-R20: a branch merged while its correction is blocked no longer counts: the next item starts at the next step", () => {
  const home = makeHome("limit-blocked", { roadmap: "- a: First\n- b: Second\n", modes: ["done", "blocked", "done"], settings: { unmergedLimit: 1 } });
  buildAll(home, ["a"]);
  writeCorrection(home, "20270102T080000Z", "a");
  step(home);
  assert.equal(settle(home, "a").state, "blocked");
  step(home);
  assert.equal(taskState(home, "b"), undefined);
  assert.equal(directorStatus(home).waiting, "1 branch unmerged (limit 1)");
  mergeInMailbox(home, "feat/a");
  assert.match(step(home).stdout, /b: started attempt 1/);
  assert.equal("waiting" in directorStatus(home), false);
});

test("ROL-R20, CHK-D8: at the limit the refreshed branches still get their full check", () => {
  const home = makeHome("limit-checks", { roadmap: "- a: First\n- b: Second\n  - after: a\n- c: Third\n", settings: { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD, unmergedLimit: 2 } });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.txt", "main moved\n");
  for (let index = 0; index < 3; index += 1) step(home);
  for (const name of ["a", "b"]) {
    assert.ok(isAncestor(home, "main", `feat/${name}`), name);
    assert.deepEqual(verdictOf(home, name).slice(0, 2), ["full", "pass"], name);
  }
  assert.equal(taskState(home, "c"), undefined);
});

test("ROL-R20, DIR-R5: the limit holds no fill: unreviewedLimit does; the items it adds wait", () => {
  const home = makeHome("limit-fill", { roadmap: "- a: First\n", settings: { keepGoing: true, unmergedLimit: 1 }, fills: ["fill"] });
  buildAll(home, ["a"]);
  settleFill(home);
  assert.equal(fillCount(home), 1);
  step(home);
  assert.equal(taskState(home, "b1"), undefined);
  assert.equal(directorStatus(home).waiting, "1 branch unmerged (limit 1)");
});

// CHK-D10: a project's big tests (suiteCommand), one run at a time in their queue.
/** The big tests: each run says its start and its end, with its commit; it waits for ~/go, a file the test makes. */
const SUITE_HELD = 'echo "start $(git rev-parse HEAD)" >> "$HOME/suites.ran"; while [ ! -f "$HOME/go" ]; do sleep 0.1; done; echo "end $(git rev-parse HEAD)" >> "$HOME/suites.ran"';
const SUITE_RECORD = 'echo "start $(git rev-parse HEAD)" >> "$HOME/suites.ran"';
const suitesRan = (home) => (existsSync(join(home, "suites.ran")) ? readFileSync(join(home, "suites.ran"), "utf8").split("\n").filter(Boolean) : []);
const suiteStarts = (home) => suitesRan(home).filter((line) => line.startsWith("start ")).map((line) => line.slice("start ".length));
const letSuitesEnd = (home) => writeFileSync(join(home, "go"), "");
const suiteRecordOf = (home, name) => {
  const path = join(folder(home), "suites", "feat", `${name}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : undefined;
};
const isSuiteRunning = (home) => directorStatus(home).suite?.running !== undefined;
/** Steps until no run of the big tests is under way: what the last one printed. */
const settleSuite = (home) => {
  for (let index = 0; index < 40; index += 1) {
    spawnSync("sleep", ["0.2"]);
    const result = step(home);
    if (!isSuiteRunning(home)) return result;
  }
  assert.fail("the big tests still run");
};
/** A home whose chains are left only when nothing more of them can start. */
const suiteHome = (name, { roadmap = STACK_OF_TWO, settings = {}, ...rest } = {}) => makeHome(name, { roadmap, settings: { checkCommand: "true", slicesPerTurn: 9, ...settings }, ...rest });

test("CHK-D10: when no task can start, a stack's big tests run once, on its top, in a clean copy: a pass for every branch, each at its own tip, never run again", () => {
  const home = suiteHome("suite-stack", { settings: { suiteCommand: `test ! -e leftover.txt && ${SUITE_RECORD}` } });
  buildAll(home, ["a", "b"]);
  assert.ok(statSync(join(folder(home), "suites")).isDirectory(), "the folder is there before any run");
  assert.deepEqual(suitesRan(home), [], "b went first");
  const calls = sessionCount(home);
  assert.match(step(home).stdout, /b: the big tests of feat\/b at [0-9a-f]{12}, for its stack \(feat\/a, feat\/b\)/);
  assert.match(settleSuite(home).stdout, /b: the big tests passed/);
  const [aTip, bTip] = ["feat/a", "feat/b"].map((branch) => mailboxTip(home, branch));
  assert.deepEqual(suiteStarts(home), [bTip]);
  const [a, b] = [suiteRecordOf(home, "a"), suiteRecordOf(home, "b")];
  assert.deepEqual([b.sha, b.state, b.note], [bTip, "passed", "suite: passed"]);
  assert.deepEqual([a.sha, a.state, a.note], [aTip, "passed", `suite: passed through feat/b at ${b.at}`]);
  assert.ok(existsSync(b.log), b.log);
  assert.doesNotMatch(git(shop(home), "worktree", "list"), /nbs-full-check/, "its copy removed");
  assert.equal(git(folder(home), "status", "--porcelain"), "", "the new state committed");
  step(home);
  assert.equal(suiteStarts(home).length, 1, "nothing lacks a pass");
  assert.deepEqual(directorStatus(home).suite, { when: "stack", waiting: [] });
  assert.equal(sessionCount(home), calls, "no session");
  // A branch that moved has no pass any more.
  moveMain(home, "news.txt", "main moved\n");
  step(home);
  step(home);
  settleSuite(home);
  assert.deepEqual(suiteStarts(home).slice(1), [mailboxTip(home, "feat/b")]);
});

test("CHK-D10: without a suiteCommand, nothing of it happens", () => {
  const home = suiteHome("suite-none");
  buildAll(home, ["a", "b"]);
  step(home);
  for (const name of ["suites", "suite-queue.json"]) assert.equal(existsSync(join(folder(home), name)), false, name);
  assert.equal("suite" in directorStatus(home), false);
});

test("CHK-D10: leaving a chain, its stack's big tests run first; the next task and a correction wait for their end, and it is said", () => {
  const home = suiteHome("suite-leaving", { roadmap: `${STACK_OF_TWO}- z: Other\n`, modes: ["done", "done", "correct", "done"], settings: { suiteCommand: SUITE_HELD } });
  buildAll(home, ["a", "b"]);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests");
  assert.equal(directorStatus(home).suite.running.branch, "feat/b");
  writeCorrection(home, "20270102T100000Z", "b");
  assert.match(step(home).stdout, /the big tests of feat\/b run since .*: nothing starts before their end/);
  assert.deepEqual([taskState(home, "z"), taskState(home, "b").state], [undefined, "done"]);
  letSuitesEnd(home);
  settleSuite(home);
  step(home);
  assert.equal(taskState(home, "b").state, "running", "the correction goes first");
  settle(home, "b");
  for (let index = 0; index < 20 && taskState(home, "z") === undefined; index += 1) {
    spawnSync("sleep", ["0.2"]);
    step(home);
  }
  assert.equal(suiteStarts(home).at(-1), mailboxTip(home, "feat/b"), "the corrected tip, before z");
  assert.equal(settle(home, "z").state, "done");
});

test("CHK-D10: idle: a task that can start goes first; the big tests run once none can", () => {
  const home = suiteHome("suite-idle", { roadmap: `${STACK_OF_TWO}- z: Other\n- stop\n`, settings: { suiteCommand: SUITE_RECORD, suiteWhen: "idle" } });
  buildAll(home, ["a", "b", "z"]);
  assert.deepEqual(suitesRan(home), []);
  step(home);
  settleSuite(home);
  step(home);
  settleSuite(home);
  assert.deepEqual(suiteStarts(home), ["feat/b", "feat/z"].map((branch) => mailboxTip(home, branch)), "above a stop line");
});

test("CHK-D10: while the quota holds the next task, the big tests run: they cost none", () => {
  const home = suiteHome("suite-quota", { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: SUITE_RECORD, suiteWhen: "idle" } });
  buildAll(home, ["a"]);
  const sessions = join(home, ".agent-workflow", "logs", "shop", "director", "sessions");
  appendFileSync(join(sessions, readdirSync(sessions).filter((name) => name.endsWith("-a.jsonl")).at(-1)), `${event("allowed", 0.95)}\n`);
  assert.match(step(home).stdout, /z waits for the quota gate/);
  settleSuite(home);
  assert.deepEqual(suiteStarts(home), [mailboxTip(home, "feat/a")]);
});

test("CHK-D10: without a proof that had them beside, no run starts while a session works", () => {
  const home = suiteHome("suite-session", { roadmap: "- a: First\n- z: Other\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_RECORD, suiteWhen: "idle" } });
  buildAll(home, ["a"]);
  for (let index = 0; index < 3; index += 1) step(home);
  assert.equal(taskState(home, "z").state, "running");
  assert.equal(isSuiteRunning(home), false);
  assert.deepEqual(suitesRan(home), []);
  stopAll(home);
});

test("CHK-D10: big tests whose record can't be written hold no other item", () => {
  const home = suiteHome("suite-unrecorded", { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: SUITE_RECORD } });
  // A file where the suites folder goes.
  writeFileSync(join(folder(home), "suites"), "not a folder\n");
  buildAll(home, ["a"]);
  step(home);
  assert.match(settleSuite(home).stdout, /a: the big tests could not be judged, tried again after .*: their record could not be written/);
  step(home);
  assert.equal(taskState(home, "z")?.state, "running");
  settle(home, "z");
});

test("CHK-D10: branch: every delivered branch at its own tip, never two runs at a time; asked: none", () => {
  const home = suiteHome("suite-branch", { settings: { suiteCommand: `${SUITE_RECORD}; sleep 0.5; echo "end $(git rev-parse HEAD)" >> "$HOME/suites.ran"`, suiteWhen: "branch" } });
  buildAll(home, ["a", "b"]);
  for (let index = 0; index < 2; index += 1) {
    step(home);
    settleSuite(home);
  }
  const [aTip, bTip] = ["feat/a", "feat/b"].map((branch) => mailboxTip(home, branch));
  assert.deepEqual(suitesRan(home), [`start ${aTip}`, `end ${aTip}`, `start ${bTip}`, `end ${bTip}`]);
  assert.equal(suiteRecordOf(home, "a").note, "suite: passed");
  const asked = suiteHome("suite-asked", { settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked" } });
  buildAll(asked, ["a", "b"]);
  step(asked);
  assert.deepEqual(suitesRan(asked), []);
  assert.ok(existsSync(join(folder(asked), "suites")), "nbs pr then says: not run");
});

test("CHK-D10: a failure, after a second run, is recorded for the branch it ran on and said; it holds no item, and that tip isn't run again", () => {
  const home = suiteHome("suite-fails", { roadmap: `${STACK_OF_TWO}- stop\n- c: Third\n  - after: b\n`, settings: { suiteCommand: `${SUITE_RECORD}; exit 3`, suiteCorrections: 0 } });
  buildAll(home, ["a", "b"]);
  step(home);
  assert.match(settleSuite(home).stdout, /b: the big tests failed/);
  const bTip = mailboxTip(home, "feat/b");
  assert.deepEqual(suiteStarts(home), [bTip, bTip], "twice, and no more");
  const record = suiteRecordOf(home, "b");
  assert.deepEqual([record.sha, record.state], [bTip, "failed"]);
  assert.match(record.note, /^suite: failed at both its runs \(exit 3; logs: .*, then .*\)$/);
  assert.equal(suiteRecordOf(home, "a"), undefined, "nothing known of the branches below");
  assert.deepEqual(directorStatus(home).suite.failed.map(({ branch, tip }) => [branch, tip]), [["feat/b", bTip]]);
  // CHK-D11: the trace's one run, on a; with no correction asked for, nothing more.
  step(home);
  settleSuite(home);
  writeFileSync(join(folder(home), "roadmap.md"), `${STACK_OF_TWO}- c: Third\n  - after: b\n`);
  step(home);
  assert.equal(taskState(home, "c").base, "feat/b", "builders stack further all the same");
  settle(home, "c");
  const aTip = mailboxTip(home, "feat/a");
  assert.deepEqual(suiteStarts(home), [bTip, bTip, aTip, aTip]);
  assert.deepEqual([suiteRecordOf(home, "a").state, suiteRecordOf(home, "a").corrections], ["failing", 0]);
  assert.deepEqual(correctionsIn(home), []);
});

// CHK-D11: a failure of the big tests traced to the branch at fault, which the loop has corrected.
/** Big tests that fail on every branch holding b's work, until it is corrected (the stub's `correct`). */
const SUITE_FAILS_FROM_B = `${SUITE_RECORD}; echo "cart: expected 1, got 2"; ! [ -f work-b.txt ] || grep -q corrected: work-b.txt`;
/** Steps until `condition`: all that was printed. */
const stepUntil = (home, condition, what) => {
  let printed = "";
  for (let index = 0; index < 60; index += 1) {
    printed += step(home).stdout;
    if (condition()) return printed;
    spawnSync("sleep", ["0.2"]);
  }
  assert.fail(`${what}\n${printed}`);
};

test("CHK-R5, CHK-D11: a failed top is traced to the lowest branch that fails, which the loop corrects as any correction; carried up, the big tests run again on the top", () => {
  const home = suiteHome("suite-traced", { roadmap: STACK_OF_THREE, modes: ["done", "done", "done", "correct"], settings: { suiteCommand: SUITE_FAILS_FROM_B, fullCheckRuns: 1 } });
  buildAll(home, ["a", "b", "c"]);
  const [aTip, bTip, cTip] = ["feat/a", "feat/b", "feat/c"].map((branch) => mailboxTip(home, branch));
  const traced = stepUntil(home, () => correctionsIn(home).length > 0, "no correction was written");
  assert.deepEqual(suiteStarts(home), [cTip, aTip, bTip], "by halves");
  assert.match(traced, /b: feat\/b is the lowest branch of its stack that fails the big tests: correction 1 of at most 2 written: \d{8}T\d{6}Z-b\.md/);
  const passed = suiteRecordOf(home, "a");
  assert.deepEqual([passed.sha, passed.state], [aTip, "passed"]);
  const atFault = suiteRecordOf(home, "b");
  assert.deepEqual([atFault.sha, atFault.state, atFault.corrections], [bTip, "correcting", 1]);
  assert.equal(suiteRecordOf(home, "c").state, "failed");
  assert.deepEqual(directorStatus(home).suite.failed.map(({ branch, state }) => [branch, state]), [["feat/b", "correcting"], ["feat/c", undefined]]);
  const [file] = correctionsIn(home);
  const text = readFileSync(join(folder(home), "corrections", file), "utf8");
  assert.ok(text.startsWith("---\nFrom: suite\n---\n"));
  for (const part of [SUITE_FAILS_FROM_B, atFault.log, "    cart: expected 1, got 2\n"]) assert.ok(text.includes(part), part);
  assert.equal(git(folder(home), "status", "--porcelain"), "", "committed");
  assert.match(git(folder(home), "log", "-1", "--format=%s", "--", "corrections"), /^director: /, "the loop's own, not a change from outside");

  stepUntil(home, () => suiteRecordOf(home, "c").state === "passed", "the corrected stack never passed");
  assert.match(taskCalls(home).find((call) => call.includes("You are a correction session")), /the project's big tests fail on it/i);
  assert.deepEqual(correctionsIn(home, "done"), [file]);
  assert.ok(isAncestor(home, "feat/b", "feat/c"), "carried up");
  assert.deepEqual(suiteStarts(home).slice(3), [mailboxTip(home, "feat/c")], "once, on the top");
  assert.match(suiteRecordOf(home, "b").note, /^suite: passed through feat\/c/);
  assert.deepEqual(suiteRecordOf(home, "a"), passed, "never run again");
});

test("CHK-R5, CHK-D11: after suiteCorrections of them the branch is failing, said once with its log; nothing more is tried, and it holds no item", () => {
  const home = suiteHome("suite-failing", { roadmap: "- a: First\n", modes: ["done", "correct", "correct", "done"], settings: { suiteCommand: `${SUITE_RECORD}; exit 3`, fullCheckRuns: 1 } });
  buildAll(home, ["a"]);
  const printed = stepUntil(home, () => suiteRecordOf(home, "a")?.state === "failing", "never failing");
  const record = suiteRecordOf(home, "a");
  assert.deepEqual([record.sha, record.corrections], [mailboxTip(home, "feat/a"), 2]);
  assert.ok(printed.includes(`a: suite failing: feat/a fails the big tests after 2 corrections, nothing more is tried on it; log: ${record.log}`), printed);
  assert.equal(correctionsIn(home, "done").length, 2);
  assert.equal(suiteStarts(home).length, 3);
  assert.deepEqual(directorStatus(home).suite.failed, [{ branch: "feat/a", tip: record.sha, at: record.at, log: record.log, state: "failing" }]);
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n- z: Other\n");
  assert.doesNotMatch(step(home).stdout, /suite failing/);
  assert.equal(settle(home, "z").state, "done");
  assert.deepEqual([correctionsIn(home), suiteStarts(home).length], [[], 3]);
});

test("CHK-D7, CHK-D11: big tests that pass at their second run locate nothing and correct nothing", () => {
  const home = suiteHome("suite-flaky-stack", { settings: { suiteCommand: `${SUITE_RECORD}; [ -f "$HOME/tried" ] || { touch "$HOME/tried"; exit 1; }` } });
  buildAll(home, ["a", "b"]);
  step(home);
  settleSuite(home);
  step(home);
  const bTip = mailboxTip(home, "feat/b");
  assert.deepEqual(suiteStarts(home), [bTip, bTip]);
  assert.match(suiteRecordOf(home, "b").note, /flaky/);
  assert.deepEqual(correctionsIn(home), []);
});

test("CHK-D11, ROL-R16: the loop's own correction interrupts the running task, which goes on after it", () => {
  const suiteCommand = `${SUITE_RECORD}; grep -q corrected: work-a.txt`;
  const home = suiteHome("suite-interrupts", { roadmap: "- a: First\n- z: Other\n", modes: ["done", "sleep", "correct", "done"], settings: { suiteCommand, fullCheckRuns: 1 } });
  proveBeside(home, 2, suiteCommand);
  buildAll(home, ["a"]);
  stepUntil(home, () => correctionsIn(home, "done").length === 1, "the correction never ended");
  assert.equal(taskState(home, "z").attempts[0].result, "interrupted");
  assert.match(taskState(home, "z").attempts[0].reason, /interrupted for the correction \d{8}T\d{6}Z-a\.md/);
  assert.equal(settle(home, "z").state, "done");
});

test("CHK-D11: a correction that ends blocked is the user's: the branch is no longer said to be corrected, no other is written, and the branch above isn't blamed for it", () => {
  const home = suiteHome("suite-correction-blocked", { modes: ["done", "done", "blocked"], settings: { suiteCommand: `${SUITE_RECORD}; exit 3`, fullCheckRuns: 1 } });
  buildAll(home, ["a", "b"]);
  stepUntil(home, () => taskState(home, "a").state === "blocked", "never blocked");
  step(home);
  assert.deepEqual(["a", "b"].map((name) => suiteRecordOf(home, name).state), ["failed", "failed"]);
  assert.deepEqual([correctionsIn(home).length, correctionsIn(home, "done").length], [0, 1]);
  assert.equal(suiteStarts(home).length, 2);
});

test("CHK-D11, FLW-D19: a folder and a dead link named as corrections of the branch at fault are no corrections: the loop goes on and writes its own", () => {
  const home = suiteHome("suite-correction-strays", { roadmap: "- a: First\n", settings: { suiteCommand: `${SUITE_RECORD}; exit 3`, fullCheckRuns: 1 } });
  buildAll(home, ["a"]);
  mkdirSync(join(folder(home), "corrections", "done", "20270102T000000Z-a.md"), { recursive: true });
  symlinkSync(join(home, "nowhere"), join(folder(home), "corrections", "20270102T000001Z-a.md"));
  stepUntil(home, () => suiteRecordOf(home, "a")?.state === "correcting", "no correction was written");
  assert.equal(suiteRecordOf(home, "a").corrections, 1);
});

test("CHK-D11: a dry run says the correction it would write, and writes none", () => {
  const home = suiteHome("suite-correction-dry", { roadmap: "- a: First\n", settings: { suiteCommand: `${SUITE_RECORD}; exit 3`, fullCheckRuns: 1 } });
  buildAll(home, ["a"]);
  step(home);
  settleSuite(home);
  assert.match(run(home, "--dry-run", "--once", "shop").stdout, /\(dry run\) a: would write correction 1 of at most 2 for feat\/a/);
  assert.deepEqual([correctionsIn(home), suiteRecordOf(home, "a").state], [[], "failed"]);
});

// CHK-D12: the big tests asked for (nbs director suite), before any new item.
/** A request as `nbs-director suite` writes it: for a branch, or for every stack. */
const askSuite = (home, name) => {
  const at = new Date();
  const file = suiteRequestName(at, process.pid);
  writeFileSync(join(folder(home), file), suiteRequestText({ at: at.toISOString(), ...(name === undefined ? {} : { branch: `feat/${name}` }) }));
  return file;
};
const suiteRequestsIn = (home) => readdirSync(folder(home)).filter((name) => name.startsWith(SUITE_REQUEST));

test("CHK-R2, CHK-D12: asked with no branch, every stack without a pass is run before the next item starts, though suiteWhen is asked; the status says it waits, then runs", () => {
  const home = suiteHome("suite-request", { roadmap: `${STACK_OF_TWO}- z: Other\n- y: Next\n`, modes: ["done", "done", "sleep", "done"], settings: { suiteCommand: SUITE_HELD, suiteWhen: "asked" } });
  buildAll(home, ["a", "b"]);
  step(home);
  assert.equal(taskState(home, "z").state, "running");
  assert.deepEqual(suitesRan(home), [], "nothing was asked");
  askSuite(home);
  step(home);
  const { suite, suiteRequests } = directorStatus(home);
  assert.deepEqual([suiteRequests.length, suite.waiting.map(({ branch, asked }) => [branch, asked === suiteRequests[0].at])], [1, [["feat/b", true]]]);
  assert.deepEqual(suitesRan(home), [], "not beside a session");
  process.kill(-taskState(home, "z").attempts[0].pid, "SIGKILL");
  stepUntil(home, () => suiteStarts(home).length === 1, "the big tests asked for never ran");
  assert.deepEqual([taskState(home, "z").attempts.length, taskState(home, "y")], [1, undefined], "before z's next attempt and any new item");
  assert.ok(directorStatus(home).suite.running.asked);
  letSuitesEnd(home);
  const printed = stepUntil(home, () => suiteRequestsIn(home).length === 0, "the request never ended");
  assert.match(printed, /the big tests asked for every stack: nothing is left to run/);
  assert.deepEqual(["a", "b"].map((name) => suiteRecordOf(home, name).state), ["passed", "passed"]);
  assert.equal(suiteStarts(home).filter((tip) => tip === mailboxTip(home, "feat/b")).length, 1);
  step(home);
  assert.equal("suiteRequests" in directorStatus(home), false);
  stopAll(home);
});

test("CHK-D12: asked for a branch, its stack up to it: the branch above keeps no result, and a failed tip is run again", () => {
  const home = suiteHome("suite-request-branch", { settings: { suiteCommand: `${SUITE_RECORD}; [ -f "$HOME/fixed" ]`, suiteWhen: "asked", fullCheckRuns: 1, suiteCorrections: 0 } });
  buildAll(home, ["a", "b"]);
  askSuite(home, "a");
  step(home);
  settleSuite(home);
  const aTip = mailboxTip(home, "feat/a");
  step(home);
  assert.deepEqual([suiteStarts(home), suiteRecordOf(home, "b"), suiteRequestsIn(home)], [[aTip], undefined, []]);
  assert.equal(suiteRecordOf(home, "a").state, "failing");
  // The environment is repaired: only a request runs that tip again.
  writeFileSync(join(home, "fixed"), "");
  step(home);
  assert.equal(suiteStarts(home).length, 1);
  askSuite(home, "a");
  step(home);
  settleSuite(home);
  assert.deepEqual([suiteStarts(home), suiteRecordOf(home, "a").state], [[aTip, aTip], "passed"]);
});

test("CHK-D12: a stack asked for whose full check was not run since it moved gets it first, then its big tests, before a task goes on", () => {
  const home = suiteHome("suite-request-check", { modes: ["done", "done", "sleep", "done"], settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked" } });
  buildAll(home, ["a", "b"]);
  writeFileSync(join(folder(home), "roadmap.md"), `${STACK_OF_TWO}- z: Other\n`);
  step(home);
  assert.equal(taskState(home, "z").state, "running");
  moveMain(home, "news.txt", "main moved\n");
  askSuite(home);
  process.kill(-taskState(home, "z").attempts[0].pid, "SIGKILL");
  stepUntil(home, () => suiteStarts(home).length === 1, "the big tests asked for never ran");
  assert.equal(taskState(home, "z").attempts.length, 1);
  assert.deepEqual(suiteStarts(home), [mailboxTip(home, "feat/b")], "on the tip that follows main");
  assert.deepEqual(verdictOf(home, "b").slice(0, 2), ["full", "pass"]);
  stepUntil(home, () => taskState(home, "z").attempts.length === 2, "z never went on");
  assert.equal(settle(home, "z").state, "done");
});

test("CHK-D12, DIR-R16: without a proof that had them beside, no item starts beside the running sessions before the big tests asked for", () => {
  const home = suiteHome("suite-request-apart", { roadmap: "- a: First\n  - areas: a\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_HELD, suiteWhen: "asked", maxConcurrentTasks: 2 } });
  buildAll(home, ["a"]);
  writeFileSync(join(folder(home), "roadmap.md"), TWO_CHAINS);
  stepUntil(home, () => taskState(home, "z")?.state === "running", "z never started");
  askSuite(home);
  step(home);
  assert.deepEqual([taskState(home, "y"), suitesRan(home)], [undefined, []]);
  process.kill(-taskState(home, "z").attempts[0].pid, "SIGKILL");
  stepUntil(home, () => suiteStarts(home).length === 1, "the big tests asked for never ran");
  assert.deepEqual([taskState(home, "y"), taskState(home, "z").attempts.length], [undefined, 1]);
  letSuitesEnd(home);
  stopAll(home);
});

test("CHK-D12, DIR-R16: with that proof, the big tests asked for run beside the session, even with idle", () => {
  const home = suiteHome("suite-request-beside", { roadmap: "- a: First\n- z: Other\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_HELD, suiteWhen: "idle" } });
  proveBeside(home, 2, SUITE_HELD);
  buildAll(home, ["a"]);
  stepUntil(home, () => taskState(home, "z")?.state === "running", "z never started");
  step(home);
  assert.deepEqual(suitesRan(home), []);
  askSuite(home);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests asked for");
  assert.equal(taskState(home, "z").state, "running");
  letSuitesEnd(home);
  stopAll(home);
});

test("CHK-D12: big tests asked for that can't be judged hold no item, and stay asked; asked again, they are tried at once", () => {
  const home = suiteHome("suite-request-unjudged", { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: `${SUITE_RECORD}; exit 75`, suiteWhen: "asked" } });
  buildAll(home, ["a"]);
  const file = askSuite(home, "a");
  step(home);
  assert.match(settleSuite(home).stdout, /a: the big tests could not be judged/);
  assert.deepEqual(suiteRequestsIn(home), [file]);
  step(home);
  assert.deepEqual([taskState(home, "z")?.state, suiteStarts(home).length], ["running", 1]);
  settle(home, "z");
  assert.equal(suiteStarts(home).length, 1);
  askSuite(home, "a");
  step(home);
  settleSuite(home);
  assert.equal(suiteStarts(home).length, 2);
});

test("CHK-D12, ROL-R18: a pause holds a request, and the status says it waits; a dry run says what it would run, and keeps the request", () => {
  const home = suiteHome("suite-request-paused", { settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked" } });
  buildAll(home, ["a", "b"]);
  const file = askSuite(home, "b");
  const pauseFile = join(folder(home), ".nbs-pause-requested");
  writeFileSync(pauseFile, "");
  step(home);
  assert.deepEqual(directorStatus(home).suiteRequests.map(({ branch }) => branch), ["feat/b"]);
  rmSync(pauseFile);
  assert.match(run(home, "--dry-run", "--once", "shop").stdout, /\(dry run\) b: would run the big tests of feat\/b/);
  assert.deepEqual([suitesRan(home), suiteRequestsIn(home)], [[], [file]]);
  step(home);
  settleSuite(home);
  assert.deepEqual(suiteStarts(home), [mailboxTip(home, "feat/b")]);
});

test("CHK-D12: a request that can't be read, or that comes to a project with no big tests, is removed and said; no item waits for it", () => {
  const home = suiteHome("suite-request-none", { roadmap: "- a: First\n- z: Other\n" });
  buildAll(home, ["a"]);
  askSuite(home);
  assert.match(step(home).stdout, /the big tests asked for every stack: suiteCommand is not set/);
  assert.deepEqual([suiteRequestsIn(home), taskState(home, "z").state], [[], "running"]);
  settle(home, "z");
  const unread = suiteHome("suite-request-unread", { roadmap: "- a: First\n", settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked" } });
  buildAll(unread, ["a"]);
  writeFileSync(join(folder(unread), `${SUITE_REQUEST}1-1`), "{ half");
  assert.match(step(unread).stdout, /can't be read/);
  assert.deepEqual([suiteRequestsIn(unread), suitesRan(unread)], [[], []]);
});

test("CHK-D12: a stack asked for whose full check can't be judged holds no item, beside a session either; the request stays", () => {
  const home = suiteHome("suite-request-check-75", { roadmap: "- a: First\n  - areas: a\n", modes: ["done", "sleep", "sleep"], settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked", maxConcurrentTasks: 2, fullCheckCommand: "test ! -f news.txt || exit 75" } });
  buildAll(home, ["a"]);
  writeFileSync(join(folder(home), "roadmap.md"), TWO_CHAINS);
  moveMain(home, "news.txt", "main moved\n");
  const file = askSuite(home);
  assert.match(step(home).stdout, /a: the big tests asked for are put off until .*: the full check of their stack could not be run or judged/);
  assert.equal(taskState(home, "z")?.state, "running");
  step(home);
  assert.deepEqual([taskState(home, "y")?.state, suiteRequestsIn(home), suitesRan(home)], ["running", [file], []]);
  stopAll(home);
});

test("CHK-D12: a mailbox whose branches can't be read ends no request", () => {
  const home = suiteHome("suite-request-git", { roadmap: "- a: First\n", settings: { suiteCommand: SUITE_RECORD, suiteWhen: "asked" } });
  buildAll(home, ["a"]);
  const file = askSuite(home);
  const real = spawnSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).stdout.trim();
  writeFileSync(join(home, "bin", "git"), `#!/bin/sh\nif [ -f "$HOME/git.broken" ] && [ "$1" = for-each-ref ]; then case "$*" in *refs/remotes/origin/*) exit 128 ;; esac; fi\nexec ${real} "$@"\n`, { mode: 0o755 });
  writeFileSync(join(home, "git.broken"), "");
  assert.match(step(home).stdout, /the mailbox's branches can't be read/);
  assert.deepEqual([suiteRequestsIn(home), suitesRan(home)], [[file], []]);
  rmSync(join(home, "git.broken"));
  stepUntil(home, () => suiteRequestsIn(home).length === 0, "the request never ended");
  assert.deepEqual(suiteStarts(home), [mailboxTip(home, "feat/a")]);
});

test("CHK-D12: big tests asked for that can't be started are tried once in a step", () => {
  const home = suiteHome("suite-request-unstarted", { roadmap: "- a: First\n", settings: { suiteCommand: SUITE_RECORD } });
  buildAll(home, ["a"]);
  writeFileSync(join(home, "tmpdir"), "a file, not a folder\n");
  askSuite(home);
  assert.equal(step(home).stdout.match(/could not be judged, tried again after/g)?.length, 1);
});

test("CHK-D10: big tests that pass at their second run are a pass, said flaky", () => {
  const home = suiteHome("suite-flaky", { roadmap: "- a: First\n", settings: { suiteCommand: `${SUITE_RECORD}; [ -f "$HOME/tried" ] || { touch "$HOME/tried" untracked.txt; exit 1; }; test ! -f untracked.txt` } });
  buildAll(home, ["a"]);
  step(home);
  settleSuite(home);
  assert.equal(suiteRecordOf(home, "a").state, "passed", "the second run has a clean copy too");
  assert.match(suiteRecordOf(home, "a").note, /^suite: passed at its second run: flaky \(the first run's log: .*\)$/);
});

test("CHK-R5, CHK-D10: big tests their environment stops (75) record nothing, hold no item, and are tried again an hour later", () => {
  const home = suiteHome("suite-env", { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: `${SUITE_RECORD}; exit 75` } });
  buildAll(home, ["a"]);
  step(home);
  assert.match(settleSuite(home).stdout, /a: the big tests could not be judged, tried again after .*: its environment failed \(exit 75\)/);
  assert.equal(suiteRecordOf(home, "a"), undefined);
  step(home);
  assert.equal(taskState(home, "z").state, "running");
  settle(home, "z");
  const queuePath = join(folder(home), "suite-queue.json");
  const queue = JSON.parse(readFileSync(queuePath, "utf8"));
  assert.equal(suiteStarts(home).length, 1);
  writeFileSync(queuePath, JSON.stringify({ entries: queue.entries.map((entry) => ({ ...entry, notBefore: new Date(0).toISOString() })) }));
  step(home);
  settleSuite(home);
  assert.equal(suiteStarts(home).length, 2, "its hour over");
});

test("CHK-D10: past suiteHours the run is ended, with all it started, and is a failure", () => {
  // 0.001 hour: 3.6 s.
  const home = suiteHome("suite-timeout", { roadmap: "- a: First\n", settings: { suiteHours: 0.001, suiteCommand: `${SUITE_RECORD}; sleep 50 & echo $! > "$HOME/sleeper.pid"; wait` } });
  buildAll(home, ["a"]);
  step(home);
  assert.match(settleSuite(home).stdout, /a: the big tests failed: ended at its time limit, 0\.001 h/);
  assert.match(suiteRecordOf(home, "a").note, /ended at its time limit, 0\.001 h/);
  assert.equal(suiteStarts(home).length, 1, "no second run");
  assert.ok(hasEnded(home, "sleeper.pid"));
});

test("CHK-D10: a run is ended when a branch it covers is merged: nothing is recorded, what is left is run again", () => {
  const home = suiteHome("suite-merged", { settings: { suiteCommand: `${SUITE_RECORD}; [ ! -f "$HOME/merged" ] || exit 0; touch "$HOME/merged"; git -C "$HOME/mailbox.git" update-ref refs/heads/main feat/a; sleep 50` } });
  buildAll(home, ["a", "b"]);
  step(home);
  assert.match(settleSuite(home).stdout, /b: the big tests are ended: a branch they cover was merged meanwhile/);
  assert.deepEqual([suiteRecordOf(home, "a"), suiteRecordOf(home, "b")], [undefined, undefined]);
  step(home);
  settleSuite(home);
  assert.equal(suiteRecordOf(home, "b").state, "passed");
  assert.equal(suiteRecordOf(home, "a"), undefined, "merged");
});

test("CHK-D10: a stop ends the run at once; its entry stays in the queue and runs at the next start", () => {
  const home = suiteHome("suite-stop", { roadmap: "- a: First\n", settings: { suiteCommand: `echo $$ > "$HOME/suite.pid"; ${SUITE_HELD}` } });
  buildAll(home, ["a"]);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests");
  const started = Date.now();
  stopAll(home);
  assert.ok(Date.now() - started < 30_000);
  assert.ok(existsSync(join(folder(home), ".nbs-wrapped-up")));
  assert.ok(hasEnded(home, "suite.pid"));
  assert.equal(suiteRecordOf(home, "a"), undefined);
  rmSync(join(folder(home), ".nbs-stop-requested"));
  letSuitesEnd(home);
  step(home);
  settleSuite(home);
  assert.equal(suiteRecordOf(home, "a").state, "passed");
});

test("CHK-D10: a run whose watcher died says nothing of the code: what it started is ended, and it is tried again later", () => {
  const home = suiteHome("suite-lost", { roadmap: "- a: First\n", settings: { suiteCommand: `echo $$ > "$HOME/suite.pid"; ${SUITE_RECORD}; sleep 50 & wait` } });
  buildAll(home, ["a"]);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests");
  const { entries } = JSON.parse(readFileSync(join(folder(home), "suite-queue.json"), "utf8"));
  // The watcher says the command's process group just after starting it.
  spawnSync("sleep", ["1"]);
  process.kill(entries[0].run.pid, "SIGKILL");
  assert.match(settleSuite(home).stdout, /a: the big tests could not be judged, tried again after .*: it ended without an answer/);
  waitFor(() => hasEnded(home, "suite.pid"), "what it ran");
  assert.equal(suiteRecordOf(home, "a"), undefined);
});

/** DIR-R16: the proof of `builders` full checks with these big tests beside them. */
const proveBeside = (home, builders, suiteCommand) => {
  const pass = { result: "pass", exit: 0, seconds: 1, log: "x.log" };
  const proof = proofRecord({ at: new Date(Date.now() - 60_000), commit: "a".repeat(40), builders, command: "true", suiteCommand, single: pass, runs: Array(builders).fill(pass), suite: pass, lowestFreeMemoryBytes: 1, highestLoad: 1 });
  writeFileSync(join(folder(home), "builders-proof.json"), JSON.stringify({ proofs: [proof] }));
};
const TWO_CHAINS = "- a: First\n  - areas: a\n- z: Other\n  - areas: z\n- y: Third\n  - areas: y\n";

test("CHK-D10, DIR-R16: the big tests run while sessions work only once the builders' proof had them beside; no task waits for them then", () => {
  const beside = suiteHome("suite-beside", { roadmap: "- a: First\n  - areas: a\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_HELD, maxConcurrentTasks: 2 } });
  proveBeside(beside, 2, SUITE_HELD);
  buildAll(beside, ["a"]);
  writeFileSync(join(folder(beside), "roadmap.md"), TWO_CHAINS);
  for (let index = 0; index < 3; index += 1) step(beside);
  waitFor(() => suiteStarts(beside).length === 1, "the big tests beside the sessions");
  assert.deepEqual(["z", "y"].map((id) => taskState(beside, id)?.state), ["running", "running"]);
  assert.ok(isSuiteRunning(beside));
  letSuitesEnd(beside);
  settleSuite(beside);
  assert.equal(suiteRecordOf(beside, "a").state, "passed");
  stopAll(beside);

  const apart = suiteHome("suite-apart", { roadmap: "- a: First\n  - areas: a\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_HELD, maxConcurrentTasks: 2 } });
  buildAll(apart, ["a"]);
  writeFileSync(join(folder(apart), "roadmap.md"), TWO_CHAINS);
  step(apart);
  waitFor(() => suiteStarts(apart).length === 1, "the big tests");
  step(apart);
  assert.deepEqual(["z", "y"].map((id) => taskState(apart, id)), [undefined, undefined], "two builders proven, not with the big tests: they keep their turn between tasks");
  letSuitesEnd(apart);
  stopAll(apart);
});

test("CHK-D10, DIR-R16: one builder whose proof of two had the big tests beside: they run while its session works", () => {
  const home = suiteHome("suite-beside-one", { roadmap: "- a: First\n- z: Other\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_HELD } });
  proveBeside(home, 2, SUITE_HELD);
  buildAll(home, ["a"]);
  step(home);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests");
  assert.equal(taskState(home, "z").state, "running");
  letSuitesEnd(home);
  stopAll(home);
});

test("CHK-D10, DIR-R16: a proof of several builders, which runs the big tests too, waits for the run under way", () => {
  const home = suiteHome("suite-proof", { roadmap: "- a: First\n", settings: { suiteCommand: SUITE_HELD } });
  // One builder asked: the proof there lets the big tests run beside its session.
  proveBeside(home, 2, SUITE_HELD);
  buildAll(home, ["a"]);
  step(home);
  waitFor(() => suiteStarts(home).length === 1, "the big tests");
  askProof(home, 2);
  assert.match(step(home).stdout, /the proof of 2 builders waits for the big tests to end/);
  assert.ok(existsSync(requestOf(home)));
  assert.equal(suiteStarts(home).length, 1);
  letSuitesEnd(home);
  settleSuite(home);
  step(home);
  assert.equal(existsSync(requestOf(home)), false);
  const [proof] = proofsOf(home).proofs;
  assert.deepEqual([proof.commit, proof.suite.result], [mailboxTip(home, "main"), "pass"], "a proof of its own, the big tests beside");
});

test("CHK-D10, DSK-R2, ROL-R18: a full disk or a pause starts no run; a dry run says it and runs none", () => {
  const home = suiteHome("suite-held", { roadmap: "- a: First\n", settings: { suiteCommand: SUITE_RECORD } });
  buildAll(home, ["a"]);
  assert.match(run(home, "--dry-run", "--once", "shop").stdout, /\(dry run\) a: would run the big tests of feat\/a/);
  writeFileSync(join(home, "free.bytes"), "1000");
  step(home);
  rmSync(join(home, "free.bytes"));
  writeFileSync(join(folder(home), ".nbs-pause-requested"), "");
  step(home);
  assert.deepEqual(suitesRan(home), []);
  rmSync(join(folder(home), ".nbs-pause-requested"));
  step(home);
  settleSuite(home);
  assert.equal(suiteStarts(home).length, 1);
});

test("CHK-D10, DSK-R1: a run that ends on a full disk: the cleanup that may free it runs at each step, and once the queue can be written the loop goes on", async () => {
  const home = suiteHome("suite-disk-full", { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: SUITE_HELD } });
  buildAll(home, ["a"]);
  const { child, output, exit } = startLoop(home, { DIRECTOR_TEST_STEP_PAUSE_MS: "200" });
  const until = async (condition, what) => {
    for (const deadline = Date.now() + 30_000; !condition(); await delay(100)) assert.ok(Date.now() < deadline, `timed out: ${what}\n${output.stdout}`);
  };
  // A folder in the place of the loop's temporary file: no file of the director's folder can be written whole.
  const unwritable = join(folder(home), `.nbs-write-${child.pid}.tmp`);
  const prunes = () => readFileSync(join(home, "docker.calls"), "utf8").split("\n").filter((call) => call.startsWith("image prune")).length;
  try {
    await until(() => suiteStarts(home).length === 1 && /a: the big tests of feat\/a at/.test(output.stdout), "the big tests");
    mkdirSync(unwritable);
    const before = prunes();
    letSuitesEnd(home);
    await until(() => prunes() >= before + 2, "the cleanup, step after step");
    assert.equal(taskState(home, "z"), undefined);
    rmSync(unwritable, { recursive: true });
    await until(() => taskState(home, "z") !== undefined, "the next task");
  } finally {
    child.kill("SIGKILL");
    await exit;
  }
});

test("CHK-D10: a run whose command is no longer the project's is ended, nothing recorded, and holds no task", () => {
  for (const suiteCommand of [null, `${SUITE_RECORD}; exit 0`]) {
    const home = suiteHome(`suite-command-${suiteCommand === null ? "removed" : "changed"}`, { roadmap: "- a: First\n- z: Other\n", settings: { suiteCommand: `echo $$ > "$HOME/suite.pid"; ${SUITE_HELD}` } });
    buildAll(home, ["a"]);
    step(home);
    waitFor(() => suiteStarts(home).length === 1, "the big tests");
    const settings = JSON.parse(readFileSync(join(folder(home), "settings.json"), "utf8"));
    writeFileSync(join(folder(home), "settings.json"), JSON.stringify({ ...settings, suiteCommand }));
    assert.match(step(home).stdout, /a: the big tests are ended: suiteCommand is no longer the command they run/);
    assert.ok(hasEnded(home, "suite.pid"));
    assert.equal(suiteRecordOf(home, "a"), undefined);
    step(home);
    if (suiteCommand !== null) {
      settleSuite(home);
      assert.equal(suiteRecordOf(home, "a").kind, suiteCommand, "run again with the new command");
      step(home);
    }
    assert.ok(taskState(home, "z"), "the next task starts");
    settle(home, "z");
  }
});

test("CHK-D10: what the big tests leave running when they end by themselves is ended before their second run", () => {
  const leaves = `${SUITE_RECORD}; if [ -f "$HOME/left.pid" ]; then ! kill -0 "$(cat "$HOME/left.pid")"; exit; fi; sleep 50 > /dev/null 2>&1 & echo $! > "$HOME/left.pid"; exit 1`;
  const home = suiteHome("suite-leftovers", { roadmap: "- a: First\n", settings: { suiteCommand: leaves } });
  buildAll(home, ["a"]);
  step(home);
  settleSuite(home);
  assert.ok(hasEnded(home, "left.pid"));
  assert.match(suiteRecordOf(home, "a").note, /^suite: passed at its second run: flaky/);
});

// CHK-D13: a branch that changes only documents gets the light check, never the full one nor the big tests.
const NOT_NEEDED = "full check: not needed, documents only";
/** The default list: the stub's work (work-<id>.txt, its report under docs/) is documents only. */
const ALL_DOCUMENTS = { checkCommand: LIGHT_RECORD, fullCheckCommand: FULL_RECORD, documentPaths: undefined };
/** b's work alone is documents: a's, and any other's, is code. */
const ONLY_B = { ...ALL_DOCUMENTS, documentPaths: ["docs/**", "work-b.txt"] };
const clearChecks = (home) => writeFileSync(join(home, "checks.ran"), "");

test("CHK-D13: with nothing to set, a branch of documents is delivered on the light check, in a clean copy, and refreshed on it alone; the next item stacks on it at once", () => {
  const home = makeHome("documents", { roadmap: STACK_OF_TWO, settings: { ...ALL_DOCUMENTS, checkCommand: `test ! -e leftover.txt && ${LIGHT_RECORD}` } });
  buildAll(home, ["a"]);
  assert.deepEqual(checksRan(home), [`light ${mailboxTip(home, "feat/a")}`]);
  assert.deepEqual(verdictOf(home, "a"), ["documents", "pass", NOT_NEEDED]);
  moveMain(home, "news.js", "main moved\n");
  clearChecks(home);
  step(home);
  assert.deepEqual(checksRan(home), [`light ${mailboxTip(home, "feat/a")}`], "main's own change is not the branch's");
  assert.deepEqual(verdictOf(home, "a"), ["documents", "pass", NOT_NEEDED]);
  assert.equal(directorStatus(home).fullChecks, undefined, "it lacks nothing");
  assert.equal(taskState(home, "b").state, "running");
  settle(home, "b");
  step(home);
  assert.deepEqual(fullChecksRan(home), []);
});

test("CHK-D13: one path that is no document, a list of the project's that leaves the work out, or no light check: the full check, as before", () => {
  for (const [name, settings] of [["documents-code", { documentPaths: ["docs/**"] }], ["documents-off", { documentPaths: [] }], ["documents-nolight", { checkCommand: undefined }]]) {
    const home = makeHome(name, { roadmap: "- a: First\n", settings: { ...ALL_DOCUMENTS, ...settings } });
    buildAll(home, ["a"]);
    assert.deepEqual(checksRan(home), [`full ${mailboxTip(home, "feat/a")}`], name);
    assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined], name);
  }
});

test("CHK-D13: code renamed into docs/ is a change of code: its old path counts", () => {
  const home = makeHome("documents-rename", { roadmap: "- a: First\n", modes: ["done-moves"], settings: ALL_DOCUMENTS });
  moveMain(home, "cart.js", "export const cart = [];\n");
  buildAll(home, ["a"]);
  assert.deepEqual(checksRan(home), [`full ${mailboxTip(home, "feat/a")}`]);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined]);
});

test("CHK-R7, CHK-D13: documents that an impact session turns into code get the full check: each tip is judged by itself", () => {
  // impact-b.txt, the stub's change, is not in this list.
  const { home } = correctedStack("documents-turned", { impactModes: ["change"], settings: ONLY_B });
  step(home);
  settleImpact(home, "b");
  assert.ok(checksRan(home).includes(`full ${mailboxTip(home, "feat/b")}`));
  assert.deepEqual(verdictOf(home, "b"), ["full", "pass", undefined]);
});

test("FLW-R4, CHK-D13: a tip of documents that no check is known to have run on (a refresh whose end was lost) gets its stack's full check; a record already there stays", () => {
  const home = makeHome("documents-lost", { roadmap: "- a: First\n", settings: ALL_DOCUMENTS });
  step(home);
  const before = settle(home, "a");
  const taskPath = join(folder(home), "tasks", "a.json");
  const recordPath = join(folder(home), "checks", "feat", "a.json");
  const recordBefore = readFileSync(recordPath, "utf8");
  moveMain(home, "news.js", "main moved\n");
  step(home);
  const tip = mailboxTip(home, "feat/a");
  clearChecks(home);
  writeFileSync(taskPath, JSON.stringify(before));
  step(home);
  assert.deepEqual([taskState(home, "a").tip, checksRan(home)], [tip, []], "recorded by the refresh itself");
  assert.deepEqual(verdictOf(home, "a"), ["documents", "pass", NOT_NEEDED]);
  writeFileSync(taskPath, JSON.stringify(before));
  writeFileSync(recordPath, recordBefore);
  step(home);
  assert.deepEqual(checksRan(home), [`full ${tip}`]);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined]);
});

test("CHK-D13: documents above code: no run of their own; after main moves, the code's full check alone, which an item on the documents waits for", () => {
  const home = makeHome("documents-above", { roadmap: `${STACK_OF_TWO}- c: Third\n  - after: b\n`, settings: ONLY_B });
  buildAll(home, ["a", "b"]);
  assert.deepEqual(fullChecksRan(home), [`full ${mailboxTip(home, "feat/a")}`], "the documents' delivery adds none");
  moveMain(home, "news.js", "main moved\n");
  clearChecks(home);
  step(home);
  const [aTip, bTip] = ["feat/a", "feat/b"].map((branch) => mailboxTip(home, branch));
  assert.deepEqual(checksRan(home), [`light ${aTip}`, `light ${bTip}`, `full ${aTip}`]);
  assert.deepEqual(verdictOf(home, "a"), ["full", "pass", undefined]);
  assert.deepEqual(verdictOf(home, "b"), ["documents", "pass", NOT_NEEDED]);
  assert.equal(taskState(home, "c"), undefined, "not before the code below is checked");
  step(home);
  assert.equal(taskState(home, "c").state, "running");
  assert.equal(fullChecksRan(home).length, 1);
  settle(home, "c");
});

test("CHK-D13: code below the documents that fails its full check: nothing stacks on them, and the status names the code's branch alone", () => {
  const home = makeHome("documents-failing", { roadmap: `${STACK_OF_TWO}- c: Third\n  - after: b\n`, settings: { ...ONLY_B, fullCheckCommand: `${FULL_RECORD}; ! [ -e news.js ]`, fullCheckRuns: 1 } });
  buildAll(home, ["a", "b"]);
  moveMain(home, "news.js", "main moved\n");
  step(home);
  step(home);
  assert.equal(taskState(home, "c"), undefined);
  assert.deepEqual(directorStatus(home).fullChecks.map(({ branch, check }) => [branch, check]), [["feat/a", "failed"]]);
  assert.deepEqual(verdictOf(home, "b"), ["documents", "pass", NOT_NEEDED]);
});

test("CHK-D13, ROL-R7: documents that fail the light check are not delivered; checked again with it alone once their base moved", () => {
  const home = blockedByCheck("documents-recheck", { settings: { ...ALL_DOCUMENTS, checkCommand: `${LIGHT_RECORD}; [ -e fixed.js ]` }, fullCheckCommand: FULL_RECORD });
  assert.equal(mailboxBranches(home).includes("feat/a"), false);
  moveMain(home, "fixed.js", "fixed\n");
  step(home);
  assert.equal(taskState(home, "a").state, "done");
  const [level, result, note] = verdictOf(home, "a");
  assert.deepEqual([level, result], ["documents", "pass"]);
  assert.ok(note.startsWith(`${NOT_NEEDED}; light check: passed, rechecked after its base moved`), note);
  assert.deepEqual(fullChecksRan(home), []);
});

test("CHK-D6, CHK-D13: on documents only, the session's helper runs the light check, and the loop reuses its pass", () => {
  const home = reuseHome("documents-reuse", { settings: ALL_DOCUMENTS });
  buildAll(home, ["a"]);
  assert.deepEqual(checksRan(home), [`light ${mailboxTip(home, "feat/a")}`], "once, the session's");
  const [level, , note] = verdictOf(home, "a");
  assert.equal(level, "documents");
  assert.ok(note.startsWith(`${NOT_NEEDED}; light check: reused the pass of `), note);
});

test("CHK-R7, CHK-D9, CHK-D13: an upkeep session's result on documents gets the light check alone, long or short, and its prompt asks for no full one", () => {
  for (const [name, settings] of [["documents-upkeep", {}], ["documents-upkeep-short", { upkeepSmallFiles: undefined }]]) {
    const { home } = startedUpkeep(name, "resolve", clearChecks, { ...ALL_DOCUMENTS, ...settings });
    assert.equal(upkeepCalls(home)[0].includes("full $(git"), false, name);
    settleUpkeep(home, "a");
    step(home);
    assert.deepEqual(checksRan(home), [`light ${mailboxTip(home, "feat/a")}`], name);
    assert.deepEqual(verdictOf(home, "a"), ["documents", "pass", NOT_NEEDED], name);
  }
});

test("CHK-R7, CHK-D13: an impact session's change to documents gets the light check alone", () => {
  // The stub's change is impact-b.txt: a document of the default list.
  const { home } = correctedStack("documents-impact", { impactModes: ["change"], settings: ALL_DOCUMENTS });
  step(home);
  assert.equal(impactCalls(home)[0].includes("full $(git"), false);
  clearChecks(home);
  settleImpact(home, "b");
  assert.equal(taskState(home, "b").impacts.at(-1).result, "changed");
  assert.deepEqual(verdictOf(home, "b"), ["documents", "pass", NOT_NEEDED]);
  assert.ok(checksRan(home).includes(`light ${mailboxTip(home, "feat/b")}`));
  assert.deepEqual(fullChecksRan(home), []);
});

test("CHK-D10, CHK-D13: the big tests are never run on documents only, whose record says so; above code, they run on the code", () => {
  const notNeeded = (home, name) => {
    const { sha, state, note } = suiteRecordOf(home, name);
    assert.deepEqual([sha, state, note], [mailboxTip(home, `feat/${name}`), "passed", "suite: not needed, documents only"], name);
  };
  const alone = suiteHome("documents-suite", { settings: { ...ALL_DOCUMENTS, suiteCommand: SUITE_RECORD } });
  buildAll(alone, ["a", "b"]);
  step(alone);
  for (const name of ["a", "b"]) notNeeded(alone, name);
  assert.deepEqual([suitesRan(alone), directorStatus(alone).suite], [[], { when: "stack", waiting: [] }]);
  assert.equal(git(folder(alone), "status", "--porcelain"), "", "the new records committed");
  const above = suiteHome("documents-suite-above", { settings: { ...ONLY_B, suiteCommand: SUITE_RECORD } });
  buildAll(above, ["a", "b"]);
  step(above);
  settleSuite(above);
  assert.deepEqual(suiteStarts(above), [mailboxTip(above, "feat/a")]);
  assert.equal(suiteRecordOf(above, "a").note, "suite: passed");
  notNeeded(above, "b");
});

test("CHK-D10, DIR-R16: two builders proven without the big tests, one working and nothing else to start: no run starts beside it", () => {
  const home = suiteHome("suite-guard", { roadmap: "- a: First\n  - areas: a\n", modes: ["done", "sleep"], settings: { suiteCommand: SUITE_RECORD, suiteWhen: "idle", maxConcurrentTasks: 2 } });
  buildAll(home, ["a"]);
  writeFileSync(join(folder(home), "roadmap.md"), "- a: First\n  - areas: a\n- z: Other\n  - areas: z\n");
  step(home);
  assert.match(step(home).stdout, /nothing left: .*1 running/);
  assert.equal(taskState(home, "z").state, "running");
  assert.equal(isSuiteRunning(home), false);
  assert.deepEqual(suitesRan(home), []);
  stopAll(home);
});
