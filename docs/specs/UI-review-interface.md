# UI: Interface V1, every project's state and the nbs commands in a browser

Scope: ui
Status: done (open questions answered by default during an unattended director run, 2026-12-04; confirmed as built by the user, 2026-12-27, but for UI-Q1, UI-Q2 and UI-D10)

## Goal
The first version of the review interface of [ADR-0011](../adr/0011-user-commands-and-review-interface.md) (proposed): one page on the host, in a browser, that shows every project's state and runs the commands of [CMD](CMD-user-commands.md) (`nbs factory`, `nbs project`, `nbs start`, `nbs stop`). Each button shows the command's `--dry-run` plan first, then runs it for real on a second click, its output streamed into the page; "prepare review" alone runs for real on the first (PRV-D10). The interface never holds root: a command with a root step shows the exact lines to run in a terminal instead.

Decided by the user in ADR-0011: V1 on the host only, bound to `localhost`; Node's `http` and plain HTML, no npm dependency (ADR-0002); later through Tailscale behind a login, so a web app served by the host.

## Non-goals
- Reviewing a slice (impacts, ranked decisions), creating PRs, the PR queue, the to-do list, quota and usage (ADR-0011's later parts; the hourly service, `todo.md` step 6, produces the files they read).
- Access from another machine (Tailscale, a login): its own spec, [RMT](RMT-remote-interface.md). V1 refuses anything that isn't the local machine.
- Talking with the director: a terminal session in the VM (ADR-0011).
- A JavaScript front end: the pages work with plain HTML forms; a script may only improve them later.
- Editing `config/hosts/<host>.json`: `nbs project init <address>` prints the snippet, the user adds it by hand (CMD-R6).
- Lifted by the spec [BRD](BRD-board.md), for what the board does: reviewing a slice, by reading its report and its changes (BRD-R8, BRD-R9, BRD-R24); approving its code stays on GitHub.
- Lifted by BRD: creating pull requests, from a prepared plan the user approves (BRD-R10).
- Lifted by BRD: the queue, by asking the project's own for a merge, or merging directly behind a warning where there is none (BRD-R13 to BRD-R15).
- Lifted by BRD: a script, one of the interface's own, without which every page still works (BRD-R19).

## Requirements
- UI-R1 (since RMT-S1, `nbs ui` prints the link of the interface's service, RMT-R1, and this is its terminal form): `nbs ui --foreground [--port <n>] [--host <name>]` starts the server in the foreground, as the user (it refuses root, CMD-R3), bound only to its own loopback address `127.8.7.38` (UI-D7); default port 8738. It prints the address to open, with its launch secret (UI-R11), and runs until Ctrl-C. A port already in use stops it with that reason.
- UI-R2: a request is served only when its `Host` header names the server's address and port (`127.8.7.38:<port>`), or the host's tailnet name once `ui.remote` gives it, which has rules of its own (RMT-R4): any other is refused with 421, so a page on another site can't reach the server through DNS rebinding.
- UI-R11: the server makes a random secret at each start (the service keeps it in a file only the user reads, for `nbs ui` to print, RMT-R1). Opening the address printed (`/?key=<secret>`) sets it as a cookie named after the port (`nbs_ui_<port>`; `HttpOnly; SameSite=Strict; Path=/`) and redirects to `/`; every other request to this address needs that cookie, GETs included, or gets 401 with a page saying to open the address `nbs ui` printed. So another local account or process can't use the server, and it prepares the later login. Why not more: a process running as the user can read the terminal anyway.
- UI-R12: every response carries `X-Frame-Options: DENY`, `Content-Security-Policy: default-src 'none'; style-src 'self'; img-src 'self'; manifest-src 'self'; form-action 'self'; frame-ancestors 'none'` (since RMT-S2 the style is a file the interface serves, never inline; the images and the manifest are RMT-S11's), `Cache-Control: no-store` (but for the static files, whose address changes with their content: cached for good, RMT-D8), `Referrer-Policy: same-origin` (not `no-referrer`: under it browsers send a form's POST with `Origin: null`, which UI-R6 refuses) and `X-Content-Type-Options: nosniff`, including the answers Node gives on its own to malformed requests: no other site can frame a page to steal a click, and pages holding tokens are never cached.
- UI-R3: the home page lists every project declared in the host's configuration, each with what the host can read without root and without SSH: the VM's libvirt state (or why it can't be read), its memory against the host's available memory, the branches waiting in the project's bare repo (or why they can't be read). A factory line shows whether a base image exists. The page is read fresh at each load; nothing is cached.
- UI-R4: each project offers the buttons `start`, `stop` and `project update`; the factory line offers `factory update`; a form takes a GitHub address for `project init`. The home page also offers `prune` (PRN-R9), and `prepare review` on each project's line and for every project (PRV-R7); a real prepare's page links the reports it wrote, each shown read-only as plain text at `/reports/<project>/<report>` (PRV-D7). A button runs the same command as the terminal: `node ops/nbs.mjs <command> … --dry-run` (`node ops/prune.mjs --dry-run` for prune, PRN-D15; `prepare review` without `--dry-run`, PRV-D10), as a child process with fixed arguments (never a shell), stdin closed and no terminal: in a session of its own, so a command that would wait for an answer (`ssh`, `sudo`, `git` read `/dev/tty`) fails instead of hanging the interface; without the desktop's variables (`DISPLAY`, `WAYLAND_DISPLAY`, `SSH_ASKPASS`, `GIT_ASKPASS`) and with `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`, so no graphical prompt either; and a time limit (UI-D9), its target a declared project name or an address checked by CMD-R6's parser.
- UI-R5: an action's output is streamed into the page while the command runs, in plain HTML (no script needed), escaped, and ends with the command's exit status.
- UI-R6: every action is a POST carrying the server's form token (a random value made at start, in each form) and, when the browser sends one, an `Origin` of the server itself, and a `Sec-Fetch-Site` of `same-origin` when the browser sends one; anything else is refused with 403. A GET never runs anything. On the tailnet name a paired device's forms have their own, stricter rule (RMT-R7).
- UI-R7: except for `prepare review`, whose button starts the real run itself (PRV-D10), a real run is offered only on the page of a dry run that ended with exit 0, through a one-time token tied to that command, target and `--host`, valid 10 minutes, used up when the real run starts; a real run that starts ends every other offer (the plans they showed may no longer hold). The real run goes through the same streamed page.
- UI-R8: a command that has a root step (`factory init|update`, `project init|update`, CMD-R3) is never run for real by the interface: after its dry run, the page shows first the one `nbs` line that runs every step in order (the recommended way: root and user steps are interleaved, CMD-R5, R6), then, for information, the exact `sudo` lines of its root steps (from `stepInvocation`, CMD-R9). `start`, `stop` and `prune` (PRN-R9) need no root and run from the page; so does `review prepare` (PRV-R7), whose one root step is `sudo -n` as for `stop` (LOGS-D6): it never prompts, and without a ticket the report comes from the last copy (PRV-Q2).
- UI-R9: one action at a time: while a command runs, another action is refused with a page naming the one running (409). A browser that leaves the page doesn't stop the command, nor the server: it finishes, and its output is kept (UI-R10).
- UI-R10: each run's output (dry or real) is also written to a file in the user's state folder (`$XDG_STATE_HOME/nbs/ui-runs/`, by default `~/.local/state/nbs/ui-runs/`), named by date, command and target, the target written as the declared project name or `owner-repo` from the parsed address, never the raw text typed; the home page links the last 20. Files are never deleted by the interface; `ops/prune.mjs` prunes them by `prune.uiRuns` (PRN-R5, changed by PRN-S2), never the run in progress.

## Constraints
- Node built-in modules only (ADR-0002): `node:http`, `node:child_process`, `node:crypto`. No framework, no template library.
- Pure core, imperative shell (`docs/conventions.md`): page rendering, request checks and the action table are pure functions, tested without a server; the one exception is the addresses of the static files in each page, read once from `ops/static/` (RMT-D18).
- The interface computes no host path of its own (CMD-R9): it reads them from `ops/lib/config.mjs`, `ops/lib/layout.mjs` and the libvirt helpers.
- Every value printed in a page is HTML-escaped; VM output reaches the page only through `nbs`'s own output, already made printable (VM-D16).

## Open questions
| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| UI-Q1 | How are commands with a root step run from the interface? | Never: the page shows the exact `sudo` lines and the `nbs` line to copy (UI-R8) | A narrow sudo rule (a `sudoers` entry for `nbs`'s root steps) would let the page run them: a security choice, its own decision | default (agent) | ADR-0011: "the interface never holds root"; a sudo rule is a security change, parked for the user |
| UI-Q2 | Does the home page read the director's state over SSH? | No: libvirt, memory and the bare repo only; `start`/`stop --dry-run` show the VM's side when asked | A page that waits for SSH on every load for each running VM; add a per-project "read the VM" button later | default (agent) | A page load stays fast and never reaches into a VM |
| UI-Q3 | Port | 8738, `--port` to change it | Another service on 8738: one flag | default (agent); confirmed as built by the user, 2026-12-27 | Unassigned, easy to remember (`nbs` ≈ 8-7-3-8 has no meaning, only free) |
| UI-Q4 | Is the command name `nbs ui`? | Yes | One word in the parser | default (agent); confirmed as built by the user, 2026-12-27 | Short, next to the other commands |
| UI-Q6 | Does `nbs ui` take `--dry-run`? | No: it is refused; the server changes nothing by itself, its actions have their own dry run | One flag | default (agent); confirmed as built by the user, 2026-12-27 | A `--dry-run` that does nothing would mislead |
| UI-Q5 | What happens to a run when the browser leaves? | It goes on and its output is kept (UI-R9, R10) | Killing `nbs stop` half-way would leave a VM between states | default (agent); confirmed as built by the user, 2026-12-27 | Every `nbs` command is re-runnable, but stopping one mid-step helps nobody |

## Decisions
- UI-D1 (by: agent): the interface runs `nbs` as a child process, never its functions in-process. Why: one behaviour for the terminal and the page; the child's output is exactly what the terminal shows; a crash in a command can't take the server down. ADR: none.
- UI-D2 (by: agent): streaming without JavaScript: the response is one HTML page sent in chunks (`Transfer-Encoding: chunked`), the output inside a `<pre>` as it comes. Why: works in any browser with no script; the page is complete when the command ends. ADR: none.
- UI-D3 (by: agent): no SSH from the home page (UI-Q2). ADR: none.
- UI-D4 (by: agent): root commands are shown, never run (UI-Q1); a sudo rule would be the user's decision. ADR: none.
- UI-D5 (by: agent): the server binds one loopback address only (not `::1`, not `0.0.0.0`; UI-D7 says which), and checks `Host` and `Origin` besides the form token. Why: localhost alone doesn't stop another site's page in the user's browser from posting to it (DNS rebinding, CSRF). ADR: none.
- UI-D6 (by: agent, spec gate): a launch secret in a cookie (UI-R11) and anti-framing headers (UI-R12) from the first slice. Why: localhost and the Host check keep out other machines and other sites, not other local accounts nor a framed click. ADR: none.
- UI-D7 (by: agent, from S1 review, confirmed as built by the user, 2026-12-27): the server listens on `127.8.7.38`, an address of its own in the loopback range, not `127.0.0.1`. Why: browsers send a host's cookies to all its ports, so on `127.0.0.1` the launch secret would reach every local server the browser visits on `127.0.0.1` (a project's dev server, a tool the user opened), which could replay it once the page runs commands (review UI-F1). It removes that accidental exposure, not a deliberate local attacker (another account can still listen on another port of `127.8.7.38`; UI-R11 covers that). It stays within ADR-0011's "bound to `localhost`": a loopback address, never reachable from another machine. Linux routes all of `127.0.0.0/8` to the loopback interface: no setup. Alternatives: `127.0.0.1` with the secret passed another way (in every form and link, visible in the history); a Unix socket (browsers can't reach it). If wrong: one constant. ADR: none.
- UI-D8 (by: agent, from S2 review, confirmed as built by the user, 2026-12-27): Ctrl-C on `nbs ui` while a command runs doesn't cut it short: the server stops taking requests and quits once the command has ended; a second Ctrl-C stops the command (its whole process group) and quits. SIGTERM counts as Ctrl-C; closing the terminal (SIGHUP) counts as one Ctrl-C (the command ends, then the server). If the server is killed outright (SIGKILL), the command runs on without its time limit and its run file stays incomplete; UI-D10 keeps it counted as running. Why: the command runs in its own session (UI-R4), so it no longer gets the terminal's Ctrl-C; stopping `nbs stop` half-way by surprise would leave a VM between states (UI-Q5). ADR: none.
- UI-D9 (by: agent, from S2 review, confirmed as built by the user, 2026-12-27): a run still going after 60 minutes is stopped with its process group (SIGTERM, SIGKILL 10 s later), and the page and its file say so. Why: one run at a time (UI-R9), so a hung command would block the interface until restarted; `nbs start` waits at most 5 minutes for SSH and `nbs stop` 3 for the shutdown, so 60 is generous. Alternatives: no limit; a cancel button (later). ADR: none.
- UI-D10 (by: agent, from S3 gate and review, to confirm): while a command runs, a marker file in the runs folder (`running.json`, never served) names it: this boot's ID, the server that wrote it and the command's group leader, each with its start time. It is created only if absent (a lock: two servers sharing the folder don't both run; not guaranteed if both clear the same stale marker at the same instant, or if the marker can't be written, which the server reports), and removed only by its server when the command ends. Another server refuses runs with 409 while the recorded server or group leader still lives as the very process recorded (a process ID reused after a reboot never counts); a stale marker is removed; a left-behind command past the 60-minute limit is stopped like any other (UI-D9). The 409 page names the marker file. Why: the command runs in its own session (UI-R4), so a server killed outright (SIGKILL) leaves it running; a new server could then start `nbs stop` on a VM an orphaned `nbs start` is still working on (breaking UI-R9). Alternatives: accept the limit (nbs commands are bounded by their own timeouts, not all checked); a watchdog process. ADR: none.

## Rejected alternatives
- A framework (Express, a front-end library): rejected for V1 by the user (ADR-0011: built-ins first).
- Server-sent events or WebSocket for the output: need a script in the page; the chunked HTML page does the same with none.
- `sudo -n` from the page when the user's credentials are cached: the interface would act as root whenever a terminal had recently used sudo, the opposite of "never holds root".
- Running `nbs`'s functions in the server's process: two behaviours to keep equal, and a failing command could stop the server.

## Slices
Feature flag: none — each slice adds a command or a page that nothing else uses yet.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| UI-S1 | `nbs ui`: the server and the read-only home page, behind its launch secret | UI-R1, R2, R3, R11, R12 | Usable alone (read-only) | branch `feat/ui-server` | none | reviewed (1 round + arbiter triage) |
| UI-S2 | Dry runs from the page, streamed, their output kept | UI-R4, R5, R6, R9, R10 | Usable alone (only `--dry-run`) | branch `feat/ui-dry-runs` | none | reviewed (1 round + arbiter triage); a form from a real browser not yet tried |
| UI-S3 | Real runs after a dry run; root commands shown | UI-R7, R8 | Usable alone | branch `feat/ui-real-runs` | none | reviewed (1 round + arbiter triage); dry run → form → real run tested against a stub nbs, not yet against a VM |
| ~~UI-S4~~ | ~~Run output kept and linked~~ (removed: merged into S2, so output is kept before any real run exists; spec gate) | | | | | |

### Slicing rationale
S1 is the simplest complete path: a server the user can open, safe because it only reads. S2 adds the buttons but only ever with `--dry-run`, so the request checks (token, origin, one at a time) are in place and reviewed before anything can change the system. S2 also keeps every run's output, so when S3 opens the real runs (behind the dry run's one-time token, root kept out), a closed tab never loses what `nbs stop` couldn't bring back. The launch secret and the frame headers come with S1, the first slice that serves pages.

## Contracts
- `nbs ui [--host <name>]` and `nbs ui --foreground [--port <n>] [--host <name>]` (S1, changed by RMT-S1): a command of `ops/nbs.mjs`. `nbs ui pair` (RMT-S5), `nbs ui devices` and `nbs ui unpair` (RMT-S7), and `nbs ui serve` (RMT-S10) are in the RMT spec.
- The run files under `~/.local/state/nbs/ui-runs/` (S2): plain text, one per run, named `<UTC date to the millisecond, like 2026-12-04T13-05-09-123Z>_<action>[_<target>]_<dry-run|real>.log`, ending with the exit status. Form bodies over 4 KiB are refused.

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| UI-R1 | unit (parser), integration (server on a free port, refusal when the port is taken) | `ops/lib/ui-*.test.mjs`, `ops/lib/ui.integration.mjs` |
| UI-R2, R6, R11, R12 | unit (request checks, headers, secret), integration (real requests) | same |
| UI-R3 | unit (rendering from facts, escaping) | same |
| UI-R4, R5, R7, R8, R9 | unit (action table, token rules, root lines), integration (a dry run streamed from a stub command, a stub reading stdin ends, a closed browser doesn't stop the server) | same |
| UI-R10 | unit (file name), integration (scratch state folder) | same |

## Closing
