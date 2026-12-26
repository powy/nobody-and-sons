# SND: Sending without typing

Scope: send
Status: spec approved

## Goal

The user sends finished branches to GitHub without typing their names and without meeting their problems one at a time, from a terminal or from anything that can run a command for them (the interface, later).

`nbs pr <project> <branch>...` (PRM-R1) keeps its rules: only the user's account pushes and opens pull requests, one approval covers exactly what was shown (PRM-D15), only a fast-forward is pushed, and the approved commit is the one pushed. What the code does today, and what this spec changes:

- `runBatch` (`ops/lib/pr-batch-io.mjs`) returns at the first problem it meets, so a batch with three problems takes three runs. Its dry run checks the layout, the branch names, and the checkout and its `origin` (through the sync's own dry run), then prints the steps (`prDryRunLines`); it never looks at the branches. SND lists every problem at once, in the dry run too.
- Nothing in `nbs pr` reads the checks record or the task files of the state copy; the review's preparation does (`readRecords` and `readTasks` in `ops/lib/review-io.mjs`). SND shows them where the user decides to send.
- The one question is asked on `/dev/tty` (`askOnTerminal` in `ops/nbs.mjs`, `approved` and `terminalRefusal` in `pr-batch-plan.mjs`): without a terminal nothing can be sent. SND adds a second way to approve: a prepared plan, approved by its digest.
- The branches must be named. SND finds the ready ones.
- The title of a kit report must have the branch's type (`reportTitle` and `titleForm` in `pr-plan.mjs`), or the run stops. SND lets the report's title decide.
- An open pull request gets the new commits and keeps its title and description for good (`sendBranch` in `pr-io.mjs`). SND adds a command that updates them from the report.

## Non-goals

- Merging, the merge queue, and anything done after a pull request is open except its title and description: the board's spec.
- Buttons in the interface: the board (the planned page of the interface for reviewing, sending and merging, whose spec isn't written yet) uses `--prepare` and `--approve`.
- Several branches sent as one pull request.
- Any change to what the gate accepts, to the wrappers, or to what `factory` may do; any credential for `factory` or for a VM.
- Retiring or deleting a branch of the mailbox (SND-D7).
- An unattended send: nothing here pushes without an approval of the user (PRM-D4).
- The copy of the director's folder itself (how often it reaches the host): SND reads the copy it finds and says its age.

## Requirements

The first text of each requirement is the one the slices are cut from. A line "Checked against the code" under it corrects or completes it from what `ops/` and `skills/director/` hold at `611ded8`; where the two differ, that line wins.

- SND-R1: `nbs pr <project> <branch>...` runs every check on every named branch before it asks anything, and prints every problem found, grouped by branch, each in the words its check has today. With at least one problem it exits 1, pushes nothing, opens nothing and asks nothing. A check that can't run for a branch because an earlier one failed for it is said as `not checked: <why>`, never guessed. What concerns the whole run and not one branch (no split layout, no checkout, the sync of `main` failed, an unreadable bundle, `gh` failing) still stops the run at once. `--dry-run` runs the same checks and prints the same list before its steps; it pushes nothing, asks nothing and writes nothing but the user's own copies (SND-D8, SND-Q6).
  - Checked against the code: the problems of one branch are: a name the gate refuses, checked out in the checkout, missing from the mailbox, the checkout's own branch ahead or diverged, commits shared with a branch it isn't built on, a base left out of the batch (no open pull request, or one that lacks commits or has diverged), a base's pull request without a head commit, no single base, no commit of its own or the same commit as another branch (`batchOrder`), no usable title (`branchTitle`), an open pull request against another base. `batchOrder` gives only the first error of the whole batch: it must give one per branch. A problem between two branches (the same commit, shared commits) is said under each, in today's words, as each is refused today when named alone. The title is read from the base up, so a branch without a base has its title `not checked`.
  - Checked against the code: two problems stay found only at the push, as PRM-D16 already says of the first: a branch of GitHub that diverged, and a branch checked out in another worktree of the checkout (`sendBranch`). SND adds no check for them.
  - Checked against the code: a dry run asks nothing of `factory` or `gh` today, and two tests of `pr-batch.integration.mjs` pin it ("PRM-R9: the batch's dry run…", "PRM-D21, PRM-R9: the dry run…"). A third ("PRM-D15, PRM-D20: the approval shows…") pins steps that don't know a branch's base; they now name it. SND-S1 changes these three, by this requirement. The dry run then needs the `factory` account (`prWork` lets it run without one today), and, as it doesn't sync, says when GitHub's `main` isn't the mailbox's.
- SND-R2: `nbs pr <project> --check [<branch>...]` prints the list of SND-R1 and sends nothing: no push, no pull request, no question, no change to the checkout's branches, to the mailbox or to GitHub. It needs no terminal: it runs with standard input closed or piped. Without a branch it covers every branch of the mailbox whose tip is not in the mailbox's `main`. It does not sync `main`; when GitHub's `main` is ahead of the mailbox's it says so in one line. Exit 0 when no branch has a problem, 1 otherwise, 2 for a wrong command line. `--check` with `--sync`, `--ready`, `--prepare` or `--approve` is refused.
  - Checked against the code: the branches come from the fresh bundle's refs, as in `listBranches` and `runBatch` (`freshStaging`), not from the mailbox's ref files. For the whole mailbox the pull requests are read in one `gh pr list`, as `listBranches` does, not in one call per branch. That list stops at 1000: when it is full, a branch it doesn't show is asked for by name.
  - Checked against the code: without a fetch, `git ls-remote` tells only that GitHub's `main` is another commit than the mailbox's, not that it is ahead: the line says `GitHub's main is not the mailbox's`. If it can't be read, that is said and the check goes on.
- SND-R3: Each branch's line says what its checks record proves for its tip, from the record `checks/<type>/<slug>.json` of the state copy: `full check passed at this tip`, `passed at an older tip`, `light check only`, `failed`, or `no record`, with the record's age. When the state copy is older than the stale age (SND-Q4), the list says its age once. A missing or unreadable copy or record gives `no record`, never an error. For a branch the user names, this is information: it is sent after approval, and the approval's text names every branch without a full pass at its tip.
  - Checked against the code: `parseChecksRecord` and `readiness` (`ops/lib/review-report-plan.mjs`) already judge a record against a tip, for the review report: SND uses them, so the two never disagree. They know two more cases. A record that failed reads `failed` even when it is for an older tip. A record of kind `none` (the project sets no check) counts here as `no record`, said as `no check is set`; such a project never has a ready branch. SND reads the wanted branch's file alone, not through `readRecords`, which stops at 500 records and would miss one.
  - Checked against the code: nothing dates the state copy itself. Its age is counted from the modification time of `usage.json`, which each hourly pass that records the usage writes (`copyFacts`): the pass writes it after the copies, even when the copy of the state failed: the state copy can be older than said. It can also be newer, when the usage wasn't recorded. Without that file the age is unknown (`copyAge` null in the JSON).
  - Checked against the code: `nbs review prepare` always says the copy's age. So does the list, in its first line, since SND-R9 depends on it too; past the stale age it adds that the copy is stale.
  - Checked against the code: the record is the VM's own claim (PRM-R5). It says, and doesn't prove; `--ready` filters on it, and the approval is what decides.
- SND-R4: `--json`, accepted only with `--check`, prints one JSON document on standard output and nothing else there (notes go to standard error): `{version: 1, project, at, copyAge, branches: [{branch, tip, base, title, problems, checks: {state, at}, vmWork, ready, pullRequest}]}`. The text form and the JSON form are printed from one value built by one function. The exit code is that of SND-R2. Under one version a field may be added, never removed or given another meaning.
  - Checked against the code: `say` prints to standard output today, the `+ sudo …` lines and the wrapper's own output included (`asFactory`, `ops/nbs.mjs`): with `--json` all of it goes to standard error.
  - Checked against the code: these fields can't carry all the text form says. Each branch also has `notReady`, the reasons it isn't ready, and, from SND-R13, `conflicts` (Contracts).
- SND-R5: `nbs pr <project> --ready` sends every ready branch, bases first, after one approval that lists exactly what will be pushed. A branch is ready when it has something to send (no open pull request, or one whose head is behind the mailbox's tip), no problem (SND-R1), a full check passed at its tip (SND-R3), no work running or due in its VM (SND-R9), and a base that is `main`, a branch with an open pull request (PRM-D21's rule), or a branch ready in the same run. The branches left out are listed with the reason. Nothing ready: one line, exit 0. `--ready` with branch names is refused.
  - Checked against the code: PRM-D21 asks more of a base than an open pull request: its head must hold the mailbox's tip of that base, or the new pull request would show the base's unsent commits. A base whose pull request is behind counts only when it is itself ready in the same run. A branch whose own pull request's head has diverged from the mailbox's tip, or is a commit neither repository has, is not ready.
  - Checked against the code: "no open pull request" is also true of a branch whose pull request was closed, or merged by a squash: SND-Q8.
- SND-R6: `nbs pr <project> --prepare` (with branch names, or with `--ready`) syncs `main`, runs every check, then writes the plan it would send to `<state>/pr/<project>/plans/<digest>.json` (mode 600, written whole then renamed) and prints the plan as the approval would show it, then its digest. The plan holds the project, its kind (`send`), when it was made, the mailbox's `main`, and for each branch in order its tip, base, title, description and open pull request if any. The digest is the SHA-256, in hexadecimal, of the plan's canonical JSON (keys sorted, no optional space). With a problem no plan is written and the exit is 1. It pushes nothing to GitHub, opens nothing and asks nothing. Plans older than a day are removed by the next `--prepare`.
  - Checked against the code: `userStatePaths` has no entry for `<state>/pr` at `611ded8`; the layout must name it before SND-S8 (every path is built in `ops/lib/layout.mjs`). `userStateRefusal` is asked before the first write.
  - Checked against the code: the approval shows at most 12 lines of a description, each cut at 200 characters (`descriptionLines`, PRM-D20's accepted limit). `--prepare` therefore also prints the plan file's path, where the whole text stands.
  - Checked against the code: with nothing to send (every named branch in `main`, none ready), no plan is written: one line, exit 0.
  - Checked against the code: the plan must hold all the approval shows, or its digest doesn't cover it: each branch also has its base's open pull request, its checks state, the work in its VM and, from SND-S12, its conflicts (Contracts).
- SND-R7: `nbs pr <project> --approve <digest>` sends exactly the prepared plan and needs no terminal. It refuses, sending nothing, when no plan of that digest exists for the project, when the file's content does not give its digest, when the plan is older than 30 minutes (SND-Q1), or when, after the sync of `main` and a fresh bundle, the present state differs from the plan: the mailbox's `main`, a branch's tip, a base, a title, a description, or a pull request opened or closed since. Otherwise it pushes each approved commit and opens each pull request as the plan says, bases first, by the steps of PRM-R1 (`sendBranch`), then moves the plan to `sent/`. A plan is used once: a second `--approve` of its digest is refused. A failure half-way says what was sent and what was not, and that the rest needs a new `--prepare`. Exit 0 when all is sent, 1 otherwise.
  - Checked against the code: the fields compared don't tell all that can stop a send: a branch checked out since, a base's pull request closed or left behind. `sendBranch` would find it after the first branches had gone. `--approve` therefore runs every check of SND-R1 again, once the plan is read, `main` synced and a fresh bundle in, before anything is moved or pushed; a problem refuses the plan. A warning the plan didn't show is a difference too: another checks state (unless it is now a full pass) or a new line of work in the VM. Conflicts aren't compared: the same tips on the same `main` conflict the same way.
  - Checked against the code: nothing keeps two runs of `nbs pr` apart once the sync has released its lock, so a plan moved after the send could be sent twice. The plan is moved to `sent/` first, once every comparison has passed, and only the run whose rename succeeded sends. A refused plan stays where it is; one whose send failed half-way is used.
  - Checked against the code: the 15-minute timer already pushes the director's refresh merges to open pull requests (FLW-R14, `followOpenPrs`). A pull request whose head moved since the plan is no difference when the approved commit holds the new head; otherwise it is one. A base's pull request may move too, as long as its head still holds the mailbox's tip of that base.
  - Checked against the code: after its push, `sendBranch` looks for an open pull request again and creates one when it finds none. In both forms it is given what was approved, and creates one only where that said so: a pull request merged or closed meanwhile is a failure that says it, never a new one.
  - Checked against the code: `sendBranch` checks the address `origin` is fetched from, not the one it is pushed to; `followOpenPrs` checks the second (`get-url --push`). `sendBranch` must check that one too.
  - Checked against the code: the digest becomes a file name: anything but 64 lowercase hexadecimal characters is a wrong command line (exit 2), before any path is built. The plan file is opened without following a link, within a size limit, and read once; another `version`, `kind` or `project`, or a time in the future, is refused.
- SND-R8: A pull request takes the title of its branch's kit report (PRM-D20) whatever the title's type: a branch `feat/x` whose report is titled `fix(scope): …` is sent with that title, and the list says the two types differ. The title must still be a title the commit title rule accepts (`ops/lib/commit-title.ts`) within GitHub's limits (`titleRefusal`). A branch without a kit report keeps PRM-R2's rule: its first commit titled with the branch's type.
  - Checked against the code: `titleProblem` accepts two forms the pull request title check of CI (`.github/workflows/pr-title.yml`) refuses: the type `style`, and git's `Revert "…"`. A report's title must therefore also have one of the ten branch types (`BRANCH_TYPES`). It also refuses what `titleForm` lets through today: a subject that says nothing (`feat: update`), and a scope outside letters, digits and `. / _ -`.
  - Checked against the code: `nbs review push` takes its draft pull requests' titles from the same function (`branchTitle`, called by `ops/lib/review-io.mjs`): they follow this rule too.
- SND-R9: Before a branch is sent the list says the work its VM still has on it, read from the state copy's task file: a correction pending, an attempt running, an upkeep or an impact due or running, each in one line (`its tip will move: a correction is waiting`). Such a branch is not ready (SND-R5); named by the user it is still sent after approval, whose text names it. Without a state copy nothing is said and nothing fails.
  - Checked against the code: a pending correction is not in the task file: it is a file `corrections/<stamp>-<task id>.md` of the state copy (FLW-D19) whose name is in neither `corrections/done/` nor `corrections/refused/` (where a second stamp may follow it). The loop moves the file when the correction ends, but the hourly copy never deletes, so the ended one stays in `corrections/` too. Its branch is that of the task it names, unless that task is merged: it then runs on a new task, and the merged branch gets no line. An attempt running is the task's `state`; an upkeep or an impact is its `upkeep` or `impact` with state `due` or `running`, two fields `parseTaskState` drops today.
  - Checked against the code: a correction sent with `nbs correct` goes straight to the VM, so the host sees it only after the next hourly copy: the copy's age (SND-R3) is the reader's only warning.
  - Checked against the code: a blocked task and a branch marked `notFollowing` are neither running nor due: SND-Q9.
- SND-R10: `nbs pr <project> --retitle <branch>` shows, for a branch with an open pull request, the pull request's present title and description beside those its report gives now (SND-R8, `prBody`), asks once, then runs `gh pr edit`. Nothing to change: one line, exit 0. No open pull request: refused. It pushes no commit. With `--prepare` it writes a plan of kind `retitle`, which `--approve` applies under the rules of SND-R7.
  - Checked against the code: the report is read at the mailbox's tip. When the pull request's head is behind it, the text may speak of commits GitHub doesn't have yet: the list says so before asking.
  - Checked against the code: like every real run it syncs `main` first; the text is read against the pull request's own base, and a base the mailbox no longer has is a refusal that names it.
  - Checked against the code: the title, description and head on GitHub are read again just before `gh pr edit`, in both forms: when they are no longer those shown, nothing is edited, so an edit made on GitHub is never overwritten unseen.
- SND-R11: Every real send, approval and retitle appends one JSON line to `<state>/pr/<project>/sent.jsonl`: when, the kind, each branch with its tip, base and pull request, how it was approved (`terminal`, or the digest) and the result. The file is only appended to. A line that can't be written is said, and undoes nothing.
  - Checked against the code: `sendBranch` prints the address `gh pr create` answers but doesn't return it: it must, for the log to name the pull request, and say whether the push went through: today a failed push and a failed `gh pr create` give the same answer.
  - Checked against the code: the timer's pushes (FLW-R14) are not approvals and are not in this log.
- SND-R12: Nothing here gives a VM or `factory` a way to send. Every form runs as the user on the host (`rootRefusal` unchanged); GitHub is reached only by the user's own `git` and `gh`; the mailbox is read only through `factory`'s wrapper and its bundle, never by a git process of the user in it (ADR-0015); plans and the log live in the user's state folder, readable by the user only; and an approval is always an act of the user: `y` on the terminal, or a digest that the user's own session passes to `--approve`.
  - Checked against the code: besides the bundle, the user already reads two things in the mailbox as plain files, never with git: `main`'s commit (`mailboxMain`, `ops/lib/pr-sync-io.mjs`) and a branch's (`mailboxTip`, `ops/lib/pr-follow-io.mjs`). Both stay allowed, as SND-D4 says.
  - Checked against the code: the question is asked on `/dev/tty`, "never a pipe, never a script" (`askOnTerminal`). A digest gives that up: any process of the user can run `--prepare` then `--approve`. It gains nothing it lacked, since it already has the user's credentials, but the command can't tell who approved: SND-Q7.
- SND-R13: For the branches of a `--check`, a `--ready` or a `--prepare`, the command says which can't be merged one after the other. It merges them in turn, bases first, into the mailbox's `main`, in the user's staging repo and without any checkout (`git merge-tree --write-tree`: objects only, no folder and no branch touched). A branch that conflicts with what was merged before it gets the line `conflicts with <branch> in <files>` (the first five files, then a count), in the list and in the JSON, and is not ready (SND-R5). A stack is merged once, by its top. Nothing is tested and nothing is run from the branches. A git too old for it is said in one line, and the check is skipped.
  - Checked against the code: `git merge-tree --write-tree` merges commits, not trees (tried with git 2.43): between two merges the result is made a commit with `git commit-tree`, on no branch, with an identity given on the command. Both write loose objects that `freshStaging`'s `repack -a -d` never removes (tried too), so they go to a temporary object folder, removed at the end (`GIT_OBJECT_DIRECTORY`, with the staging repo as its alternate). A killed run leaves one: the next run removes it, once it holds the lock.
  - Checked against the code: `mergedTreeOf` (`ops/lib/merge-check-io.mjs`) already runs this merge, with rename settings pinned; run without the user's git configuration (`checkingGit`), no merge driver of the user's is started. It says there is a conflict, not in which files: that is to add, the names read with `-z`.
  - Checked against the code: a conflict is not a problem of SND-R1: `--check` still exits 0, and a `--prepare` of named branches writes its plan, with the line shown.
  - Checked against the code: a conflict is with everything merged so far, which names no branch. The branch is then merged with `main` alone, then with each branch merged before it, in order: the first that conflicts is named (`main` included). When none does alone, the line says `conflicts with the branches before it`.
  - Checked against the code: a stack's top may conflict because of one branch in it. The stack is then tried from its bottom: the first branch that conflicts gets the line, those below it are merged, those above it are not ready because their base isn't. Which branch gives way when two conflict: SND-Q10.

## Constraints

- Node's built-in modules only (ADR-0002); new modules of `ops/lib/` in TypeScript (ADR-0018). Pure core, imperative shell: the list of problems, readiness, the plan, its digest and its comparison with the present state are pure functions in `*-plan` modules; the `*-io` modules gather facts and act.
- Every form of `nbs pr`, `--check` included, refreshes the staging repo (`freshStaging`): SND-Q11 says how two runs at once are kept apart. Each asks for a fresh bundle; skipping it when nothing moved is left for later, since it needs the mailbox's whole list of branches read from its files.
- The forms that ask no question (`--check`, `--prepare`, `--approve`) never wait for anybody, even started from a terminal: `sudo -n` for both wrappers (today `bundleAsFactory` and `syncMain` run `sudo` without it), `remoteEnvFor(checkout, true)` for every fetch, `ls-remote` and push, and no askpass program (as the interface's own runs, `ui-server.mjs`). Each network or wrapper command has a time limit of 10 minutes, as the timer's service; one that passes it is a failure that names it, and the lock is released; for `--check`'s reading of GitHub's `main`, it is said and the check goes on (SND-R2). The limit is an option of the runner, so a test sets a short one. An ssh command of the user's own may still ask on a terminal: the limit ends it. `sudo` runs as root, so whether the limit can stop a wrapper is to be tried on the test host in SND-S2; if it can't, the run says the wrapper may still be running.
- The state copy is the part of the hourly copy that holds the director's files (`workspacePaths(...).state`). It is read by the readers `review-io.mjs` has (`readPlain`, `readCopyFile`, `readTasks`, `copyFacts`: no link followed, sizes bounded), exported or moved to a module of their own, never by second ones.
- "Plan" means here a prepared plan: the file `--prepare` writes, not the plan a `--dry-run` prints (glossary).
- The options of `nbs pr` are declared in the `pr` command's own module, not in a table shared with other commands. At `611ded8` they are in such a table (`ops/lib/nbs-plan.mjs`): the module and the layout's entry for `<state>/pr` are standalone changes made before SND-S1, not part of a slice.
- `--dry-run` is accepted by every form that changes something, and then nothing is pushed, synced or written outside the user's copies. With it, `--prepare` writes no plan, and `--approve` neither moves the plan nor writes the log.
- No test reaches GitHub: `gh` is the command the batch already takes as an option (`gh` of `runBatch`; a stub's path in the tests); repositories are scratch ones, as in `pr-batch.integration.mjs`.
- Every line that may carry text from the mailbox goes through `printable`, which keeps newlines and tabs: every value put in a line of the list (a file's name, a field of a task file, a title) goes through `oneLine` (`review-report-plan.mjs`) instead, cut at 200 characters with a `…` (except a title, 256 at most, shown whole), so no line of the list is the VM's. Only a description keeps its lines, each indented. A refusal of several lines (no title: the commands to finish by hand) is printed indented under its branch, its first line alone in the JSON; the JSON document carries the same text unescaped by hand (the serializer's job). JSON leaves some of the characters `printable` replaces as they are (bidirectional marks, C1 controls): its reader treats every text field as untrusted, a plan file's too.
- Kept as they are, each pinned by a test before the code moves: the words of every existing refusal (but the one of a report title without the branch's type, which S5 replaces); one approval for a batch (PRM-D15); the base and order of a batch (`batchOrder`, PRM-D16); the sync of `main` first in every real run (PRM-D21); the approved commit is what is pushed (`sendBranch`); an open pull request receives the new commits and is never created again, and one against another base than the computed one is a refusal; a branch whose tip is in `main` is said and skipped.
- The state copy can be an hour old: whatever is read from it is shown with its age and never turns into a refusal of an explicit send, except of a plan whose warnings are no longer those it showed (SND-R7).
- Factory documents and code don't name a managed project.

## Open questions

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| SND-Q1 | How long may a prepared plan be approved? | 30 minutes. | A constant changes; a longer life means a staler picture approved, a shorter one a tap that often comes too late. | | |
| SND-Q2 | Does `--ready` take a branch whose base has an open, unmerged pull request? | Yes: its pull request goes against that branch, as PRM-D21 does for a named batch. | With no: only branches on `main` or on a base ready in the same run are offered, and a stack is sent in several runs. | | |
| SND-Q3 | What does `nbs pr` do today for a branch that has an open pull request when the mailbox's tip moved? | Read in the code (`sendBranch`, `approvalLines`): the new commits are pushed after approval, the pull request is kept, its title and description unchanged. SND keeps this and counts such a branch as having something to send. | If the code does otherwise, SND-R5's first condition and SND-R7's wording are corrected. The code does this (`sendBranch`, `approvalLines`), and also asks for a branch whose pull request already has everything: `--ready` leaves that one out. | | |
| SND-Q4 | From which age is the state copy called stale? | One hour, the hourly pass's period; lowered when a more frequent copy exists. | Only the line that says the age changes. | | |
| SND-Q5 | May a branch without a full pass at its tip be sent when the user names it? | Yes, named in the approval's text. | With no: SND-R3 becomes a problem of SND-R1 for every send, and a late copy blocks a send that is fine. | | |
| SND-Q6 | May `--check` and a dry run ask `factory` for a fresh bundle and update the staging repo, though they "change nothing"? | Yes: both are the user's copies of the mailbox; neither syncs `main` (SND-D8). | With no: `--check` reads the staging repo as the last real run left it and says how old it is; its list can miss a branch pushed since. | | |
| SND-Q7 | Is an agent's session on the host allowed to run `--approve`? | The command can't tell sessions of the user apart and doesn't try; whether an agent may approve is that agent's rule, outside this spec. | A marker would be needed that only an interactive session or the interface can give: a new contract. | | |
| SND-Q8 | Does `--ready` offer a branch whose last pull request was closed without a merge, or merged by a squash (its commits aren't in `main`)? | No: it is listed as `not ready: its pull request #n was closed` (or `merged, its commits not in main`). Named by the user, it is sent as today. A branch merged with a merge commit and worked on since is offered (PRM-R4). | With yes: a pull request the user closed on purpose is opened again by the next `--ready`. | | |
| SND-Q9 | Do a blocked task (e.g. a correction that asks a question) and a branch that can't follow its base keep a branch out of `--ready`? | Each gives its line under the branch. A blocked task makes it not ready: an answer will move its tip. A branch that can't follow its base stays ready if nothing else holds it: SND-R13 says it when it conflicts with `main`. | With no for a blocked task: a branch is offered while the question about it is open. | | |
| SND-Q10 | When two branches of a list conflict, which one gets the line and is not ready? | The later one. The branches that would be ready are merged first, in the batch's order, then the others: a branch that can't go never pushes out one that can, and `--check` and `--ready` agree. | Another order changes only which of the two waits. | | |
| SND-Q11 | What keeps two runs, or a run and the 15-minute timer, from refreshing the staging repo at once? | The sync's lock (`sync.lock`), taken again from the bundle's request to the last fact read from the staging repo, never during the question, as `followOpenPrs` does; from SND-S1 on. `nbs review push` and `nbs project remove`, which refresh it without the lock, stay as they are. A run that finds it held stops, says who holds it and asks to run again. | Without it: a refresh that fails half-way with git's own words, more often once an interface runs `--check`; or a branch's old tip shown with a base computed from its new one. | | |
| SND-Q12 | Must ADR 0028 (an act approved without a terminal) be written before SND-S9 is merged? It comes with the board's spec, which may be later than S9. | No, as SND-D1 says: until then SND-D1 and SND-R12 hold the decision and its reason. | With yes: S9, and the slices stacked on it, wait for the ADR. With no, the change to who may approve reaches `main` without the ADR that CONTRIBUTING.md asks for a design decision. | | |

## Decisions

- SND-D1 (by: agent, host session of 2026-12-24; to confirm by the user): a digest is an approval. `--prepare` shows the whole plan; `--approve <digest>` sends that plan and nothing else, once, within 30 minutes, after comparing it with the present state. Why: the user approves what they were shown, as on the terminal (a long description cut the same way, whole in the plan file); the digest binds the approval to the content, so a branch that moved can't ride on it; only the user's account can run either command. ADR: 0028 (an act of the user approved without a terminal; written with the board's spec, none until then)
- SND-D2 (by: agent, host session of 2026-12-24; to confirm by the user): the checks record informs a send the user names, and is required only for `--ready`. Why: the record comes from a copy that may be late, and the user may have reasons the record doesn't know; a command that chooses the branches itself must be strict. ADR: none.
- SND-D3 (by: agent, host session of 2026-12-24; to confirm by the user): the report's title decides the pull request's type; the rule that made it equal to the branch's type (`titleForm` applied to a report, PRM-D20) is replaced. Why: the branch type is the gate's concern (which names a VM may push), the title is the history's (what the change is); a task named `feat/…` whose work turned out to be a fix was refused for nothing. ADR: none.
- SND-D4 (by: agent, host session of 2026-12-24; to confirm by the user): the mailbox is read as files or through the existing wrappers (`freshStaging`: `factory`'s bundle into the user's staging repo), never by a git process of the user in it. Why: ADR-0015. ADR: 0015.
- SND-D5 (by: agent, host session of 2026-12-24; to confirm by the user): the JSON document carries a version, and so does a plan file. Why: the interface and agents will read them; a reader must be able to refuse what it doesn't know. ADR: none.
- SND-D6 (by: agent, host session of 2026-12-24; to confirm by the user): the log of sends is append-only, one JSON line per act, in the user's state folder. Why: it is the only record of how something was approved once approvals can come without a terminal. ADR: none.
- SND-D7 (by: agent, host session of 2026-12-24; to confirm by the user): retiring a mailbox branch by the user is left out. Why: the mailbox is `factory`'s and the gate refuses deletions; it would need a new sudo wrapper and a new rule of the gate. The board hides a branch instead. Checked against the code: a wrapper that deletes branches of the mailbox exists since FLW-S8 (`nbs-retire-merged`, ADR-0025's amendment), but only merged ones, whose content `main` holds; retiring an unmerged branch would still need a wrapper of its own, and that one could lose work. ADR: none.
- SND-D8 (by: agent, host session of 2026-12-24; to confirm by the user): `--prepare` and `--approve` start with the sync of `main`, as every real run does (PRM-D21); `--check` and a dry run don't, and only say when GitHub's `main` isn't the mailbox's. Why: a plan's bases are only right on the synced `main`, and a `main` that moved between the two must refuse the approval; a check must stay a read. ADR: none.
- SND-D9 (by: agent, host session of 2026-12-24; to confirm by the user): the checks of a batch return their problems instead of stopping; what concerns the whole run still stops it. Why: the per-branch checks are independent once the bundle is read; the run-wide ones make every later check meaningless. ADR: none.
- SND-D10 (by: agent, host session of 2026-12-24; to confirm by the user): one plan mechanism for every act approved by a digest, with a `kind` (`send`, `retitle`). Why: the board's spec adds acts of its own on the same mechanism; one comparison rule and one log. ADR: none.
- SND-D11 (by: agent, session of 2026-12-26; to confirm by the user): the command says which branches of a batch conflict with one another, by merging them in order without a checkout; it tests nothing. Why: seen on a managed project on 2026-12-25: of 35 finished branches only 9 could be sent as one batch, and nothing said so before the queue did. Testing the merged result stays the queue's work. SND-S12 keeps the number it got when it was added, after S11 in the count and before it in the order. ADR: none.

## Rejected alternatives

- A `--yes` that sends without showing: rejected because it approves something nobody saw, and the tips may have moved since the user last looked.
- An approval token kept by the caller instead of a digest of the content: rejected because nothing would bind it to what was shown.
- A lock on the mailbox between `--prepare` and `--approve`: rejected because the VM must keep pushing; comparing at approval time is enough and can't be left held.
- Refusing every send without a full pass: rejected (SND-D2): the user decides, and the copy may be late.
- Sending ready branches from a timer: rejected by PRM-D4 (no unattended push under the user's account; its one exception, FLW-R14, sends no content GitHub hasn't seen).
- Running git in the mailbox as the user to list its branches faster: rejected by ADR-0015.
- One pull request for several branches: out of scope; it would change what a review document describes.
- Changing a pull request's title at every send: rejected because a title edited on GitHub would be overwritten without being asked; `--retitle` is an explicit act that shows both.

## Slices

Feature flag: none — cleanup after validation in production: none

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| SND-S1 | nbs pr names every problem of every branch it was given before it asks anything | SND-R1 | usable alone | | none | todo |
| SND-S2 | nbs pr --check lists the problems of branches, sending nothing, needing no terminal | SND-R2, SND-R12 | usable alone | | none | todo |
| SND-S3 | Each branch's line says what its checks record proves for its tip | SND-R3 | usable alone | | none | todo |
| SND-S4 | nbs pr --ready sends every ready branch, bases first, after one approval | SND-R5 | usable alone; readiness ignores work in the VM until S6 and conflicts until S12 | | none | todo |
| SND-S5 | A pull request takes its report's title even when its type differs from the branch's | SND-R8 | usable alone | | none | todo |
| SND-S6 | A branch with work running or due in its VM is said before it is sent | SND-R9 | usable alone | | none | todo |
| SND-S7 | nbs pr --check --json prints the same facts as one JSON document | SND-R4 | usable alone | | none | todo |
| SND-S8 | nbs pr --prepare writes the plan it would send, named by its digest | SND-R6 | usable alone: a plan nothing reads yet | | none | todo |
| SND-S9 | nbs pr --approve sends exactly the prepared plan, or refuses when anything moved | SND-R7, SND-R11, SND-R12 | usable alone | | none | todo |
| SND-S10 | nbs pr --retitle updates an open pull request's title and description from its report | SND-R10, SND-R11 | usable alone | | none | todo |
| SND-S12 | The list says which branches of a batch can't be merged one after the other | SND-R13 | usable alone: one more line per branch, and `--ready` leaves a conflicting branch out | | none | todo |
| SND-S11 | Review of the whole feature of sending without typing, with the fixes it calls for | SND-R1 to SND-R13 | no new behavior | | none | todo |

### Slicing rationale

Each slice is one thing the user can try from the terminal the day it is merged, and none needs the next. The order follows what the later ones stand on. S1 turns the batch's checks into a list of problems: `--check` (S2) only prints it, `--ready` (S4) filters on it, the plan (S8) is written from it. S3 and S6 add the two facts read from the state copy, each as its own line, before S4 and after it: S4 is useful with the checks record alone, and S6 then tightens readiness. S5 is independent and small; it comes before the JSON so the `title` field means one thing. S7 prints as JSON what S1 to S6 made. S8 and S9 are cut apart because a plan can be written, read and tested before anything approves it, and S9 alone carries the new way to approve, with the log. S10 reuses the plan and the log. S12 adds a last reason for a branch not to be ready, on lists that already work without it. S11 reads the whole against this spec.

`main` stays working at every step: S1 changes the order and completeness of existing checks under tests that pin every existing refusal's words first; the others add options that are refused today, except S3, S5, S6 and S9, which also change a plain send: the text of its approval, the titles it accepts, the check of `origin`'s push address, and its line in the log.

## Contracts

- Command line (PRM-R1 extended), each form but `--check` with `--dry-run`: `nbs pr <project> <branch>...`; `nbs pr <project> --check [<branch>...] [--json]`; `nbs pr <project> --ready [--prepare]`; `nbs pr <project> <branch>... --prepare`; `nbs pr <project> --approve <digest>`; `nbs pr <project> --retitle <branch> [--prepare]`; `nbs pr <project> --sync` unchanged. Introduced by S2 (`--check`), S4 (`--ready`), S7 (`--json`), S8 (`--prepare`), S9 (`--approve`), S10 (`--retitle`). `--check`, `--ready`, `--approve`, `--retitle` and `--sync` exclude each other; `--prepare` goes with branch names, `--ready` or `--retitle`; `--json` only with `--check`; `--approve` takes no branch.
- Exit codes: 0 done or nothing to do; 1 a problem, a refusal or a failed act (`Cannot continue: …` on standard error); 2 a wrong command line.
- Files in the user's state folder (`userStatePaths(...).sent`, `<state>/pr`), all written by the user's commands only: `<state>/pr/<project>/plans/<digest>.json` (S8), `<state>/pr/<project>/sent/<digest>.json` (S9), `<state>/pr/<project>/sent.jsonl` (S9). Folders mode 700, files 600.
- Plan file (S8): `{version: 1, kind, project, at, main, branches: [{branch, tip, base, title, description, pullRequest, basePullRequest, checks, vmWork, conflicts}]}`, `pullRequest` and `basePullRequest` as in the JSON document below (`basePullRequest` for a base outside the plan, else null), `checks`, `vmWork` and `conflicts` (S12) too; for `retitle` (S10) each branch also holds the title and description being replaced.
- JSON document of `--check --json` (S7): the fields of SND-R4, and for each branch `conflicts` (S12): a list of `{with, files, more}`, `with` a branch, `main` or null (the branches before it together), `files` the first five, `more` the count of the others; `checks.state` is one of `full-pass`, `older-tip`, `light-only`, `failed`, `none` (`readiness`'s `ready`, `older`, `light`, `failed`, and `noRecord`, `noChecks` or `unreadable`), `checks.at` null without a record; `base` and `title` are null when they can't be read; `notReady` is a list of one-line reasons, empty when `ready`, never empty otherwise (a problem counts as one); `problems` (the `not checked: …` lines included) and `vmWork` (SND-Q9's lines included) are lists of one-line texts; `pullRequest` is `{number, url, head}` or null.
- Log line (S9, S10): `{at, kind, project, approved: "terminal" | "<digest>", branches: [{branch, tip, base, pullRequest}], result}`. `branches` holds those that reached GitHub, `pullRequest` null when it couldn't be opened; `result` is `sent`, `partial` (a failure half-way), `failed` (nothing reached GitHub) or `edited` (a retitle). A plan in `sent/` that no line names is a send that was interrupted, or whose line couldn't be written.
- Read, not owned: the checks record and the task file of the state copy (`workspacePaths(...).state`), in the form the director writes them. SND adds no field to them.
- Rules of other specs changed, each edited in PRM by the slice that changes it: PRM-R1 and PRM-D15 (an approval may be a digest: S9), PRM-R9 (the dry run runs the checks and refreshes the staging repo: S1), PRM-D16 (every problem is listed, where the first one stopped the batch: S1), PRM-R2 and PRM-D20 (the report's title need not have the branch's type: S5).

The examples below fix the facts and their order, not the exact words: each slice settles its words, and the words of the existing refusals stay as the code has them (abridged here).

What `--check` prints once every slice is in: S2 gives each branch's line, its pull request and its problems; S3 the copy's age and `checks:`; S4 `ready`, `not ready:` and the count; S5 the types that differ; S6 `vm:`; S12 `conflicts with`:

```text
nbs pr <project> --check
the state copy is 1 h 20 min old: stale
feat/a  3f2c1d0 -> main    feat(send): list every problem
  checks: full check passed at this tip (12 min ago)
  ready
feat/b  9a0b7e4 -> feat/a  fix(send): keep the approved commit
  title: type fix, branch type feat
  pull request #123 open, behind the mailbox's tip
  checks: passed at an older tip (2 h ago)
  vm: its tip will move: a correction is waiting
  not ready: no full check at its tip; work waiting in its VM
fix/c   77e01aa -> main    (no title)
  problem: fix/c has no commit titled "fix(<scope>): …" (PRM-R2)
  problem: fix/c is checked out in <checkout>: switch to another branch, then run again
  checks: no record
  not ready: 2 problems
feat/d  5c4b3a2 -> main    feat(send): name the ready branches
  checks: full check passed at this tip (30 min ago)
  conflicts with feat/a in ops/lib/pr-plan.mjs
  not ready: conflicts with feat/a
1 ready, 2 not ready, 1 with problems
```

The same run with `--json` (S7), one branch shown. `at` is an ISO 8601 time in UTC, `copyAge` a number of seconds (null without a state copy), `tip` and `head` full commit ids, `base` a branch name:

```json
{
  "version": 1,
  "project": "<project>",
  "at": "2026-12-24T10:00:00Z",
  "copyAge": 4800,
  "branches": [
    {
      "branch": "feat/b",
      "tip": "<40 hex>",
      "base": "feat/a",
      "title": "fix(send): keep the approved commit",
      "problems": [],
      "checks": { "state": "older-tip", "at": "2026-12-24T08:00:00Z" },
      "vmWork": ["its tip will move: a correction is waiting"],
      "ready": false,
      "notReady": ["no full check at its tip", "work waiting in its VM"],
      "conflicts": [],
      "pullRequest": { "number": 123, "url": "<url>", "head": "<40 hex>" }
    }
  ]
}
```

A plan file (S8), before canonical form; its name is the digest of its canonical form, so a file edited by hand no longer matches its name:

```json
{
  "version": 1,
  "kind": "send",
  "project": "<project>",
  "at": "2026-12-24T10:00:00Z",
  "main": "<40 hex>",
  "branches": [
    { "branch": "feat/a", "tip": "<40 hex>", "base": "main", "title": "feat(send): list every problem", "description": "<the body gh would receive>", "pullRequest": null, "basePullRequest": null, "checks": { "state": "full-pass", "at": "2026-12-24T09:48:00Z" }, "vmWork": [], "conflicts": [] }
  ]
}
```

A line of the log (S9):

```json
{"at":"2026-12-24T10:04:00Z","kind":"send","project":"<project>","approved":"<digest>","branches":[{"branch":"feat/a","tip":"<40 hex>","base":"main","pullRequest":124}],"result":"sent"}
```

What `--approve` answers when it refuses (S9), each ending with what to run next:

- no plan of that digest: `no plan <digest> for <project>: run nbs pr <project> --prepare`
- too old: `the plan is 41 min old (30 at most): nothing was sent; prepare it again`
- moved: `feat/a moved since the plan (3f2c1d0 then, 8d1e2f3 now): nothing was sent; prepare it again`, one line per difference, every difference listed
- used: `this plan was used on 2026-12-24 at 10:04: a plan is used once`, the date from its line in `sent.jsonl` (without a date when it has none)
- tampered: `the plan's content does not give its digest: nothing was sent`

## Test plan

| Requirement | Level(s) | Tests |
|---|---|---|
| SND-R1 | unit, integration | unit: the problems of a batch as a pure list (two refused branches name both; a skipped check says `not checked`); every existing refusal's words pinned; `batchOrder` gives one error per branch. Integration: three branches, two problems: both printed, exit 1, no push, no question; the dry run prints the same list, and the three tests SND-R1 names are rewritten. Integration: one branch with two independent problems (checked out in the checkout, and no usable title) prints both; `gh` failing stops the run with one error, not one problem per branch; the dry run with a problem exits 1, runs no real sync, and says when GitHub's `main` is not the mailbox's. A name or a field with a newline makes no line of its own. With the sync's lock held by another run, a dry run stops and names the holder. |
| SND-R2 | unit, integration | unit: the command line (`--check` alone, with branches, refused with `--sync`). Integration: standard input closed, exit 0 and 1; no branch named covers the unmerged ones; the checkout's refs and the injected `gh`'s calls compared before and after (no write). Unit: `--check` refused with each of `--sync`, `--ready`, `--prepare` and `--approve` (exit 2). Integration: with origin's `main` ahead of the mailbox's, the line `GitHub's main is not the mailbox's` is printed and the refs of the checkout, the mailbox and origin are the same before and after; origin unreadable is said and the check goes on; the open pull requests of a whole-mailbox check are read in one `gh pr list` call; with the sync's lock held by another run, the check stops and names the holder (SND-Q11); an origin that never answers is, at the time limit, said like an unreadable one and the check goes on; a `gh` that never answers stops the run; the lock is released in both cases. |
| SND-R3 | unit, integration | the five states from a record and a tip; a missing, unreadable or malformed record is `no record`, as is one of kind `none`; a failed record at an older tip is `failed`; the copy's age line for a fresh, a stale and an unknown age. Unit: the approval's text names every branch without a full pass at its tip, and no other. Integration: a record at `checks/<type>/<slug>.json` of a scratch state copy is read; a named branch without a record, or with no state copy at all, is still sent after approval. |
| SND-R4 | unit, integration | unit: the document from the list's value; text and JSON from one value. Integration: standard output parses as one JSON document and holds nothing else. Unit: `--json` without `--check` is refused (exit 2). Integration: the `+ sudo …` line and a line printed by the bundle's stand-in go to standard error; with a problem the whole document is still printed and the exit is 1. |
| SND-R5 | unit, integration | unit: readiness of a stack of four whose third branch has no full pass (two offered, two with their reason); a base with an open pull request, up to date and behind; a closed pull request (SND-Q8). Integration: `--ready` sends the two after one approval; nothing ready exits 0. Unit: a branch whose open pull request already has its tip is left out; one whose pull request was merged by a squash is left out with its reason, and one merged with a merge commit and worked on since is offered (SND-Q8); `--ready` with branch names is refused (exit 2). |
| SND-R6 | unit, integration | unit: canonical JSON and its digest (key order and spacing don't change it; a changed tip does). Integration: the plan file's mode and content; no plan with a problem; plans older than a day removed. Integration: the printed digest is the file's name and the file's path is printed; nothing pushed, no `gh pr create`, no question; nothing to send writes no plan and exits 0; a plan less than a day old is kept. |
| SND-R7 | unit, integration | unit: the comparison of a plan with the present state, one case per field, the age, a tampered file. Integration: an approved plan sent as written; refused after a tip moved; a second approval refused, and of two at once only one sends; a pull request's head moved by the timer is accepted; a digest that isn't 64 hexadecimal characters exits 2; a failure after the first branch says what was sent. Unit: two differences are both listed. Integration: run with standard input closed; the push runs with `GIT_TERMINAL_PROMPT=0` (recorded by a `pre-push` hook of the scratch checkout); a pull request's head that the approved commit doesn't hold is refused; a refused plan is still in `plans/`, and one that failed half-way is in `sent/` and refused a second time. Refused with nothing sent: the plan's last branch checked out since, its base's pull request closed since, its checks failed since. Unit: a checks state that has become a full pass is accepted; another `version`, `kind` or `project`, or a time in the future, is refused. Integration: a pull request the plan says is open, closed after the comparison, is a failure and none is created; with an `origin` whose push address isn't the project's repository, nothing is pushed. |
| SND-R8 | unit | a `feat` branch with a `fix` report takes the report's title and the list says so; an invalid title is still a problem, `style: …` and `Revert "…"` included; a branch without a kit report keeps the commit rule. Unit: a report titled `feat: update`, and one with a scope the commit title rule refuses, are problems. |
| SND-R9 | unit, integration | each kind of work gives its line and makes the branch not ready: an attempt, an upkeep and an impact from the task file, a correction from `corrections/`; a blocked task and a branch that can't follow (SND-Q9); no copy, no line. Unit: an `upkeep` or `impact` in another state than `due` or `running` gives no line; the approval's text names a branch with work waiting. Integration: a correction in `done/` or `refused/` gives no line, even when `corrections/` still holds its file; a named branch with a correction pending is still sent after approval. A task's field with a newline makes no line of its own. |
| SND-R10 | unit, integration | unit: old and new title and description side by side; nothing to change. Integration: `gh pr edit` called with the report's text after approval; refused without an open pull request. Integration: declined, `gh pr edit` is not called; no ref of origin moves; a pull request whose head is behind the mailbox's tip is said before the question; `--retitle --prepare` then `--approve` edits once, and is refused when the title or description on GitHub changed since the plan. A title changed on GitHub during the question is not overwritten. |
| SND-R11 | integration | a send by the terminal, a send by a digest and a retitle each leave one line with the right `approved`; the file only grows. Integration: each line holds the pull request's number; a failure after the first branch leaves a line `partial` with only the branches that reached GitHub; a log that can't be written is said and the send stands; a declined run, a dry run and `--prepare` add no line. |
| SND-R12 | unit, integration | unit: run as root is refused as today. Integration: no git process runs with the mailbox as its repository (the commands run are recorded); plans and log are mode 600 in the user's state folder. Integration: for each of `--check`, `--ready`, `--prepare`, `--approve` and `--retitle`, no recorded git command (the bundle's stand-in aside) names the mailbox's path, as its repository or as a remote. |
| SND-R13 | unit, integration | unit: the order of a batch's merges (bases first, a stack by its top); the line for one, five and eight conflicting files. Integration: a branch that conflicts with `main` alone names `main`; the staging repo holds no object more after the run; two branches that change the same lines are named together and neither HEAD, index nor any branch of the staging repo moved; a clean batch says nothing; `--ready` leaves the conflicting branch out with its reason. Unit: the branches that would be ready are merged first, then the others (SND-Q10). Integration: in a stack of three whose second branch conflicts, the second gets the line, the first is merged, the third is not ready because of its base; a branch that conflicts only with the others together gets `conflicts with the branches before it`; a git without `merge-tree --write-tree` is said in one line and the check is skipped; a conflict is no problem of SND-R1: `--check` exits 0 and a `--prepare` of named branches still writes its plan. A conflicting file whose name holds a newline makes no line of its own. |

## Closing
<!-- When the last slice is merged: date, lessons learned. -->
