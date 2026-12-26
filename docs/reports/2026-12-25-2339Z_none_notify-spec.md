# docs(notify): spec of the notifications

- **Task ID:** 2026-12-25-2339Z_none_notify-spec
- **Spec / slice:** docs/specs/NTF-notifications.md, the spec itself (no slice)
- **Ticket:** none
- **PR:** none yet · Stack: 1 of 1 on docs/notify-spec, base main
- **Feature flag:** none

## Context
The user learns that a task is blocked, a check failed or a role of the director stopped only by opening a page or a terminal. The NTF spec (draft) says how their phone is told: the interface compares two snapshots of the board, and sends what changed to the paired devices that asked, as Web Push messages encrypted on the host. An ntfy topic is a second channel, off by default. The spec holds the requirements NTF-R1 to R8, the decisions NTF-D1 to D13, the questions NTF-Q1 to Q16 with a default each, and the slices NTF-S1 to S5.

ADR-0029 (proposed) says what leaves the host and what never does, and gives one exception each to ADR-0027 (a read-only device sets its own notifications) and ADR-0028 (a second script and a service worker). `docs/design.md` points to it.

The first draft was checked against the code of main at 611ded8, the specs it stands on (BRD, RMT and ROL, drafts on their own branches), the standards, and Node 24. A requirement contradicted by one of them stays as drafted, with the correction to build beside it. There is no code in this change. Merging it approves the spec, with the default of each open question.

## Decisions made during the work
The defaults of NTF-Q1 to Q9 and the decisions NTF-D1 to D10 come from the first draft. The rest was decided during the work.

- To confirm: NTF-Q1 to Q9, each with the draft's default. For Q9, the 90 days apply to one file a month, since a file never rewritten can't lose its old lines.
- To confirm: NTF-Q10, a stopped role is told from a status time that doesn't move between two copies. It needs the loop to write its status at the start of each check. Alternative: ask systemd in the VM.
- To confirm: NTF-Q11, a builder that waits for merges isn't `nothing-left`. Alternative: tell that too.
- To confirm: NTF-Q12, a failed check is told up to 15 minutes late while no page is open. Alternative: read GitHub every 2 minutes while checks run, a change to BRD-R5.
- To confirm: NTF-Q13, a message lives four hours, so a phone off for a night misses the evening's. Alternative: 24 hours.
- To confirm: NTF-Q14, ntfy's `<n>` counts the events a message stands for. Alternative: the lines of `Needs you`.
- To confirm: NTF-Q15, a tap is taken to open the page with the device's cookie; to check on the phone.
- To confirm: NTF-Q16, the ntfy channel stays in the plan, last, with its address in the host file. Alternative: leave NTF-S4 out, or a private file for the address.
- To confirm: NTF-D11, corrections are written beside the requirements, whose text and ids stay.
- To confirm: NTF-D12, messages are sent with `node:https` and not `fetch`.
- To confirm: NTF-D13 and ADR-0029's two exceptions, to ADR-0027 and ADR-0028.
- To confirm: the text of a notification names the branch or the task, never its title, which can be a report's first line.
- To confirm: every message is padded to one size and sent as urgent; a project gives at most fifty events an hour; a device's settings change at most ten times an hour.
- To confirm: one line in `docs/design.md`, which `CONTRIBUTING.md` asks for with every design decision.

## Findings
Where the code differs from the draft:
- The host's disks are facts of the host, not of a project (`readFacts`, `ops/lib/ui-server.mjs`), and their warnings are sentences whose figures move (`diskWarnings`, `ops/lib/disk-warning.mjs`) (NTF-R1).
- A stopped loop writes nothing, and a stop line or a finished roadmap is only logged (`skills/director/director-loop.mjs`). A check blocks the loop's step for up to `taskHours` (`runCheck`, same file), so an old status alone proves nothing (NTF-Q10).
- A question has no time of its own (`endAttempt`, `skills/director/lib/tasks.mjs`) (NTF-R1).
- `prune` removes nothing outside the pool's and the run logs' folders (PRN-R10; `composePrune`, `ops/lib/prune-plan.ts`) (NTF-Q9).
- `config/README.md` says that no secret goes in the host file, while an ntfy topic's name is enough to read it (NTF-Q16).

Where Node differs, tried on version 24:
- `fetch` ignores a `lookup` option, and `undici` can't be imported without its package (NTF-D12).
- `node:https` doesn't call `lookup` for an address in place of a name, and `net.isIP` doesn't recognise the `[::1]` a URL gives (NTF-R2).
- A path that starts with `//` or `/\` leads to another site (NTF-R4).
- `node:crypto` alone encrypts RFC 8291's example; the first line of the result was compared with the RFC's text (NTF-D2).

Where BRD and RMT differ:
- A train has no stop time, nor who stopped it; no field holds the question's time (NTF-S1 adds them).
- A held branch's next action is `none`, and a next action comes from several sources: an outage rule per source lost events (NTF-R1).
- A read-only device can't post anything, and the log of acts is never rewritten, so its settings can't be logged there (NTF-R3).
- A merged branch has no page any more (NTF-R4).

What was wrong in the draft itself:
- The tailnet's range is in none of the address families it refused, and a home network's IPv6 addresses are often public (NTF-R2).
- A changed key pair is answered with 403, not 404 or 410, so nobody would have been told to turn notifications on again (NTF-R8).
- What happened during an outage was lost for good (NTF-R1).
- A push service also sees the host's public IP address (NTF-Q4).
- The settings page is remote only because a subscription belongs to a device; the local address is a secure context too.

## Open points
- BRD-D14 gives as a reason that the same words appear on a card and in a notification. They can't: a card's reason holds a question's first line, which NTF-R4 keeps off the phone.
- `role-stopped` needs ROL-R21's status written at the start of each check, and a last status that says the user asked for the stop: best settled before ROL-S15 is built.
- An Internet outage longer than the three tries (about 13 minutes) loses its messages; `/events-log` shows them as failed.
- NTF-S3 has the most parts; the spec says where to cut it in two.
- No kind tells that changes were requested on a pull request, nor that the director's own full check failed.
- ntfy's text says `<n> things need you` while the count includes a full disk: kept as drafted.

## How to check
Read `docs/specs/NTF-notifications.md`: the open questions first (Q4, Q7, Q10 and Q13 weigh most), then the corrections of NTF-R1, R2 and R3, then the table of kinds under Contracts, then ADR-0029. `git diff origin/main --stat` lists documents only.

## Verification
- Full checks passed: the clean install; the typecheck; unit tests 1705 pass, 1 skipped, 0 fail; the commit titles; integration tests 745 pass; the hourly-copy suite alone 16 pass. No test-host test ran: there is no code.
- No red tests: the arbiter judged the spec's test plan instead. Not sufficient at first; approved once the missing cases were added.
- Review, three rounds. The first (correctness, design, risk) gave ten blocking findings, two of them the same: the arbiter accepted six, split one (its recommendation rejected: NTF-R1 says that the first snapshot gives no event) and downgraded two. The second (correctness, risk) gave two more on NTF-R1, both accepted. The third (correctness, arbiter) found all of them closed. No blocking finding is open; the minor ones not taken are under Open points.
