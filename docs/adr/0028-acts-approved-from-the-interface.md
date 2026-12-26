# ADR-0028: The user's acts may be approved from the interface, which may run one script of its own

- **Status:** proposed
- **Date:** 2026-12-25
- **Related:** [ADR-0011](0011-user-commands-and-review-interface.md) (the interface, the queue), [ADR-0015](0015-factory-holds-no-github-credential.md), [ADR-0017](0017-merge-commits.md), [ADR-0024](0024-interface-may-use-npm-packages.md), ADR-0027 (remote access and paired devices, a draft on its own branch); spec decisions BRD-D5, BRD-D6, BRD-D7, BRD-D8, BRD-D16 ([BRD](../specs/BRD-board.md)); specs SND and [UI](../specs/UI-review-interface.md)

## Context
Only the user pushes to GitHub, opens pull requests and asks for a merge. Today each of these is approved in a terminal on the host (`nbs pr` asks its one question there) or on GitHub itself (the queue's button or comment). The interface starts eight commands, each after a dry run (UI-R7), and serves no script: its policy is `default-src 'none'`. With ADR-0027 the user reaches the interface from a paired phone, and wants to do there what a review ends with: send a branch, ask for a fix, merge.

## Decision
- An act of the user may be approved by a POST from the interface, made by a local session or by a device paired with actions. Nothing else can approve: not a read-only device, not a VM, not `factory`.
- For an act that reaches GitHub (a send, a retitle, a merge, a train), the approval covers exactly one prepared plan, named by its digest and shown in full on the confirmation page. The plan expires, is used once, and is checked against the present state when approved. A page that doesn't hold the whole plan offers no approval. This prepared plan replaces the dry run first. That rule stays for start, stop, prune and the updates.
- An approval covers the commits it names, and what brings nothing new: a clean merge of `main` or of a base merged at its approved commit, while that approval stands. New work is sent to a pull request only once its merge request is withdrawn, and needs a new approval. A train's stop and a hold withdraw the request too. Taking a request back needs no approval.
- A correction has no dry run and no plan: it is text the user typed, given to the director, and nothing leaves the host for GitHub.
- The acts allowed: send, send again, update a pull request's title and description, ask the project's queue for a merge and take the request back, merge directly where there is no queue, start or stop a train, write a correction, pause and resume a director, hold and release a branch, hide a branch.
- Never from the interface: a merge made by nbs itself in a project that has a queue, a push to `main`, a force-push, a branch deletion, a change of a repository's settings.
- `nbs merge` is the user's merge click, in a command. The queue stays the project's own (Mergify's, or GitHub's); the queue built by the factory that ADR-0011 describes is not built. A project with no queue is merged directly, with a merge commit, behind a warning shown before the approval and printed again after the act. GitHub's auto-merge without a merge queue merges a green pull request at once, so it counts as direct. Nothing is merged directly in a project where a queue is found, whatever its settings say, nor when that can't be read. A train needs a queue.
- One act happens without a tap: with a project's key `autoFix`, off by default, a failed check on a sent pull request becomes a correction by itself. Setting the key is the user's standing approval to write those corrections, and only that: the corrected branch is never sent without the user's tap.
- Every act is logged with who approved it and how.
- The interface may serve one script of its own: no dependency, served from the fixed list of static files, under `script-src 'self'; connect-src 'self'`. No page holds inline script or an event attribute, and every page works without the script, which only fetches a page's part again and swaps it.

## Alternatives considered
- **Approvals on the terminal only:** the phone would show what to do and never do it. Rejected: it is the reason for the board.
- **Approve on GitHub only** (the queue's comment by hand): kept as it is, beside the board; it covers neither a send nor a correction.
- **A passkey or a code before every act:** stronger, and one more step on every tap. Left to the remote interface's own question; this decision doesn't prevent it.
- **A refusal for a project with no queue:** the safest, since nothing then tests the pull request against `main` as it will be. Rejected by the user (2026-12-25): such a project must stay mergeable, behind a warning that can't be missed.
- **A vendored library for live pages:** more than the one swap the pages need, and a file to follow. Rejected for a script of the interface's own.
- **No script, a reload on a timer:** rejected: it erases a correction being typed.

## Consequences
- A paired device with actions, in the wrong hands, can send ready branches, ask for merges and write corrections until it is unpaired. In a project with a queue it can't merge past the project's checks. In a project without one it can merge at once a pull request whose checks passed, or that has no check at all (BRD-Q16). A merge request already made can be withdrawn only until the queue has merged it. It can't push to `main` in any other way, delete, or read a credential. The log says what it did.
- A correction is an instruction to a session in the VM, so such a device can also make the agents work, inside the VM and its limits. What they make reaches GitHub only through a send.
- The UI spec's non-goals on review, pull request creation, the queue and a script are lifted, each pointing to BRD.
- The policy is looser by two directives. A test reads every page for inline script.
- `factory` and the VMs gain nothing: every act runs as the user, with the user's `gh`.
