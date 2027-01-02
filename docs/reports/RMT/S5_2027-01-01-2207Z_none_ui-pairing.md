# feat(remote): pair a device with a one-time code from nbs ui pair

- **Task ID:** 2027-01-01-2207Z_none_ui-pairing
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S5
- **Ticket:** none
- **PR:** none yet · Stack: 7 of 49 on docs/remote-spec, base feat/ui-remote-key
- **Feature flag:** none

## Context
A remote request will be trusted only from a device paired once from a shell on the host (ADR-0027). This adds the pairing (RMT-R5, the five tries of RMT-R12, and RMT-R4 for the name and the login).

`nbs ui pair [--actions] [--name <text>]` prints a one-time code, valid ten minutes, and the address to open. On the name given by `ui.remote`, a login of its list gets the page where the code is typed, and the stylesheet that page needs. The right code gives the device its cookie. Everything else on that name gets the same empty 403, and the log says why a pairing failed, without what was typed.

The store `devices.json` keeps only hashes, and every change of it is made under a lock, because the command and the service both write it.

Without `ui.remote` the command is refused and the page doesn't exist. A paired device opens no other page yet: the redirect after pairing ends on the 403 until RMT-S6 recognizes devices.

## Decisions made during the work
- To confirm: a code is ten of 22 letters and digits without look-alikes or vowels (44 bits at least), printed in two halves. Every form the pair page sends counts as one of the five tries, an empty or malformed code too. Alternative: not counting a malformed code, kinder to a typing mistake. Recorded in RMT-D21 and in the agent-log.
- To confirm: `--name` takes 1 to 40 letters, digits, spaces and `. _ ' -`, starting and ending with a letter or a digit, where RMT-R5 says only `<text>`. Alternative: any text, which could hold control characters or look like an option. Recorded in RMT-D21 and in the agent-log.
- To confirm: the login of a request is compared exactly with `ui.remote.logins`, capitals included; the report of RMT-S4 left this open. Alternative: ignore capitals. Recorded in the agent-log.
- To confirm: a device already paired that opens `/pair` gets the page again, not the redirect to `/` of the spec's table. Recognizing a device is RMT-S6, which adds the redirect. Recorded in the agent-log.
- More commits than the four planned: the shared writer of private files comes first, as plumbing, then prune's report uses it (RMT-F10 in the report of RMT-S1 asked for it here), and the review's corrections and the README's line come last.
- Size: about 850 changed lines, well above the aim of 380. More than 500 of them are tests: real requests, and processes that try a code at the same time.

## Findings
- Every refusal on the remote name closes its connection. A refused form may be left unread, and closing only then would tell one refusal from another.
- The five tries hold across processes because the try is written before the code is checked, under the same lock. The check takes a slow hash (`scrypt`), which stops the server for a moment; only a code that is waiting reaches it, so five times at most for each code.

## Open points
- For RMT-S6: the peer's address, the log line of a request refused with 421 (now named in RMT-R4's correction), and the lock of a login after unknown cookies.
- Any caller that passes for an allowed login, a local process included, can use up the five tries and end a waiting code. It can't pair, and `nbs ui pair` gives another code.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/ui-pairing.test.ts ops/lib/ui-pairing.integration.ts`
- By hand, optional: write `{ "ui": { "remote": { "name": "box.tail1234.ts.net", "logins": ["me@example.com"] } } }` in `config/hosts/trial.json`, then run `XDG_STATE_HOME=/tmp/nbs-trial node ops/nbs.mjs ui pair --name phone --host trial`. It prints a code, and `/tmp/nbs-trial/nbs/ui/devices.json` holds no trace of it. Delete both afterwards.

## Verification
While working, on the final code: typecheck clean; all unit tests, 2107 passed and 1 skipped; the integration tests of pairing and of prune's report, 12 passed. `ui.integration.mjs` (6 passed) ran before the review's corrections, `ui-service.integration.ts` (7 passed) after the move of the private-file writer. `nbs ui pair` was run once by hand through `ops/nbs.mjs`, with a trial host file and a scratch state folder. No test-host test was run: nothing here changes a system. The full check, integration suites included, runs on the branch's last commit.

Arbiter, on the red tests: approved on four blocking conditions (the slow salted hash, read-only rights by default, a static file not of the list, a store that can't be opened or written), all applied before the code with its minor points.

Review: `reviewer-correctness` reported three minor points, `reviewer-design` eight, `reviewer-risk` none; nothing blocking. The arbiter accepted all but one part of one (sharing a one-line helper, which would load the code that sends pull requests into the interface) and approved two additions to the unit test: `G` and `6` are not both in a code, and a name typed with separate accents is the same name. The accepted points are fixed; the reviewers did not read those corrections.
