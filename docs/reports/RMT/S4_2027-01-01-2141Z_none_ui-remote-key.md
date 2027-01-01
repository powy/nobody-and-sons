# feat(remote): name the tailnet address and the allowed logins in the host file

- **Task ID:** 2027-01-01-2141Z_none_ui-remote-key
- **Spec / slice:** docs/specs/RMT-remote-interface.md, slice RMT-S4
- **Ticket:** none
- **PR:** none yet · Stack: 6 of 49 on docs/remote-spec, base feat/ui-phone-layout
- **Feature flag:** none

## Context
Remote access to the interface is one host's choice, so the host file turns it on: its new key `ui.remote` gives the host's full name on the tailnet and the list of Tailscale logins allowed (RMT-R2). `config/README.md` documents it.

The key opens nothing by itself: no request is checked against it yet. Without it there is no remote access, and the parsed configuration and the home page are the same to the byte as before. In `config/defaults.json` the key is refused.

A wrong shape stops the commands that read the host file, with an error that names the key and the file. So does a name or a login that could never match a request, such as a short machine name or a login with `*` (RMT-D20).

## Decisions made during the work
- To confirm: the rules of a name and a login, where RMT-R2 says only "DNS name" and "Tailscale logins". A name has at least two labels, is not an IP address, and doesn't have to end in `.ts.net`. A login is `<user>@<provider>` in plain ASCII, without `*`, kept as written. Alternative: accept any string, and find a mistake only when the phone gets a bare 403. Recorded in RMT-D20 and in the agent-log.
- To confirm: no permanent test holds the home page's bytes. The unit test compares the parsed configuration, the page's only way to the key, and the page was compared once with the base (Verification). Alternative: a digest of the page in a test, to change at every later slice that touches the page. Recorded in the spec's Test plan and in the agent-log.
- One commit more than planned: the review's correction of the login rule.

## Open points
- RMT-R4 doesn't say whether a login is compared with its capitals. The key keeps them as written, so RMT-S6 has to settle it: with an exact comparison, a difference of capitals gives the bare 403.
- A factory older than this change refuses a host file that has the key, as it does any unknown key. Going back to an older version means removing the key first.

## How to check
- `npm ci --ignore-scripts`, then `npm run typecheck`
- `node --test ops/lib/config.test.mjs`
- By hand, optional: write `{ "ui": { "remote": { "name": "machine", "logins": [] } } }` in `config/hosts/trial.json` and run `node ops/nbs.mjs ui --foreground --port 9000 --host trial`: it stops, and the error names `ui.remote.name` and `ui.remote.logins`. Delete the file afterwards.

## Verification
While working: typecheck clean; `config.test.mjs`, 59 passed on the final code; all unit tests, 2093 passed and 1 skipped, before the review's correction. No test-host test was run: nothing here changes a system. The full check, integration suites included, runs on the branch's last commit.

Unchanged to the byte: for the same host file without the key, the base and this branch gave the same parsed configuration and the same home page (3041 bytes, SHA-256 `6429cdc3…`), rendered from the same fixed facts. With the key set, the page was the same too.

Arbiter, on the red tests: approved on one blocking condition (more accepted and refused logins), applied before the code with its three minor points.

Review: `reviewer-correctness` found one minor point (the characters allowed before the `@` were narrower than the rule written down), `reviewer-design` none, `reviewer-risk` none, with one observation (a final dot or an empty label accepted after the `@`). The arbiter accepted both as minor and approved the cases added to the test; both are fixed. The reviewers did not read that correction.
