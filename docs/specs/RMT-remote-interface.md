# RMT: The interface from the phone

Scope: remote
Status: draft

## Goal
The user reaches the interface (`nbs ui`, spec [UI](UI-review-interface.md)) from their own phone, anywhere, through their tailnet: the same pages as on the host, readable on a small screen, and the same actions for the devices allowed to act. The interface becomes a service that is always there instead of a command left running in a terminal.

It stays what [ADR-0011](../adr/0011-user-commands-and-review-interface.md) asked for: served by the host, never holding root, never reachable from a VM or from the open Internet. Remote access is off until the host's file turns it on.

## Non-goals
- Funnel, or any address reachable from the public Internet. `nbs ui serve` refuses while Funnel is on.
- Accounts, passwords, or several users with different roles: one user, their devices.
- The board (branches, pull requests, sending, merging) and its pages: the BRD spec. This spec changes how pages look and who may open them, not what they show.
- Notifications, and the service worker they need: the NTF spec.
- A script in the pages: the content security policy keeps `default-src 'none'` for scripts. The BRD spec brings the first one, with its decision record.
- A native app: the pages install on the home screen (RMT-R10) and that is all.
- Reaching the interface from a VM, in any way.
- Changing the rules of the local interface (UI-R2, R6, R7, R9, R11, R12): they hold as they are for the loopback address.

## Requirements
A "Correction" is where the code at `main` 611ded8, or two parts of the first draft read together, say otherwise than the requirement above it. The correction is what gets built.

- RMT-R1: The interface runs as a user service, `nbs-ui.service`, installed and enabled by a step `ui-service` of `nbs factory update`, with its dry run, built like the user timers' steps (`runUserTimerStep`). It starts with the user's systemd manager, restarts when it fails, and has a start limit. The service makes its launch secret at each start (UI-R11) and keeps it in a file of `<state>/ui/` that only the user can read; its log never holds the secret. `nbs ui`, with the service running, prints the link that opens the interface locally and exits. `nbs ui --foreground` runs the server in the terminal as UI-R1 describes today, and is refused in one line while the service holds the port. The marker of the command running (`running.json`, UI-D10) holds across a restart of the service.
  - Correction, the step: `nbs factory init` and `update` run one list of steps (`factorySteps`), so `init` installs the service too. `runUserTimerStep` and `planUserTimer` only know a timer with its oneshot service: the step reuses their guards and reads (`userUnitStops`, `unitPaths`, the manager's environment), with a plan of its own.
  - Correction, the code it runs: the timers run the installed engine (`/opt/nbs/engine`), which this service can't. That copy holds `ops/`, `config/` and `package.json` only (`isEngineFile`) and is no Git checkout: from it, `project update` can't read the director's files, and `factory update` would install the engine over itself. The service runs the checkout (RMT-Q8).
  - Correction, stopping: systemd's default stop signals every process of the unit, so the command running would be killed with the server: a session of its own (UI-R4) doesn't take it out of the unit. The unit stops the server only (RMT-D13).
  - Correction, updates: the server reads the host's file once, at its start, and keeps its code in memory. In a terminal the user restarts it; as a service, the step restarts it when the checkout's code or the host's file changed since it started, never while a command runs (it says so, and the next run does it).
  - Correction, the unit's environment: the unit carries the installing session's `XDG_STATE_HOME` as prune's does (PRN-D16), or `nbs ui pair` and the service could use two different stores. It has no `NoNewPrivileges` (`nbs stop` and `nbs review prepare` use `sudo -n`, as FLW-D9's timer does). It doesn't have the terminal's `SSH_AUTH_SOCK`: an SSH key held only by the user's agent doesn't work for `start` and `stop` from the page; the runbook says so.
  - Correction, words: today the server prints its link, secret included, on its output, which the journal would keep: as a service it prints the address only. The pages' and messages' "the terminal where nbs ui runs" change with it.
- RMT-R2: The host file's key `ui.remote` is an object `{name, logins}`: `name` is a lowercase DNS name, `logins` a non-empty list of Tailscale logins. A wrong shape is a configuration error that names the key. The key is refused in `config/defaults.json`: it is one host's choice. Absent, there is no remote access and the interface behaves as today, to the byte.
  - Correction: "to the byte" is RMT-S4's proof, against the interface just before it: S1 to S3 change the pages for every host.
- RMT-R3: `nbs ui serve` sets up Tailscale Serve from the tailnet to the interface. Its plan is pure, computed from the text of `tailscale status --json` and `tailscale serve status --json`. It stops, changing nothing, when Tailscale is missing or logged out, when `ui.remote` is absent, when the machine's tailnet name differs from `ui.remote.name`, and when Funnel is on for that name (with the line that turns it off). Otherwise its one action is `tailscale serve --bg --https=443 http://127.8.7.38:<port>`. When the user is not Tailscale's operator it stops with the one line to run (`sudo tailscale set --operator=$USER`) and never runs `sudo` itself. `--dry-run` prints the plan; `--off` removes the serve entry; a second run changes nothing.
  - Correction: the port may already serve something else of the user's, which the action would replace and `--off` remove: see RMT-Q13.
- RMT-R4: One pure function classifies every request from its `Host` header, its other headers, its cookies and the peer's address. Local: `Host` is the loopback address and port; today's rules apply, unchanged. Remote: `Host` is `ui.remote.name`, the peer is a loopback address, `Tailscale-User-Login` is one of `logins`, and the cookie `__Host-nbs-device` matches a stored device; a remote device gets the pages and the static files by GET (POST: RMT-R7). A request for the remote name that fails any of these gets a bare 403: no page text, no reason, the same answer whatever was wrong. A `Host` that is neither keeps UI-R2's 421. The pair page (RMT-R5) is the one exception: it needs the name and an allowed login, and no cookie.
  - Correction: the pair page needs the stylesheet, and a browser fetches a manifest without cookies unless its link asks for them: with the pair page as the only exception, both would get the 403. The static files need the name and an allowed login, and no device cookie (RMT-Q12).
- RMT-R5: `nbs ui pair [--actions] [--name <text>]` prints a one-time code and the address to open. The code is random, at least 40 bits, written in letters and digits that can't be confused; it is valid ten minutes, for one use, and five wrong tries end it. The store `<state>/ui/devices.json` (mode 600, written whole then renamed) keeps a hash of the code with its end time and its rights, never the code. `POST /pair` with the right code creates a device: a random 256-bit secret of which only the SHA-256 is stored, with the device's name, the login that paired it, its rights (`read` or `actions`) and the time. The answer sets the cookie `__Host-nbs-device` (`Secure; HttpOnly; SameSite=Strict; Path=/`, 90 days). A used, late or wrong code gets the same bare refusal. Without `ui.remote`, `nbs ui pair` is refused and the pair page does not exist.
  - Correction: two programs write the store, the command and the service. A whole-file write alone loses changes: a last-seen time written from an old read would bring back a device just unpaired. Each change is read, made and written under one lock file, created only if absent.
  - Correction: a wrong code names no code, so "five wrong tries end it" needs at most one code waiting (RMT-Q10).
- RMT-R6: `nbs ui devices` prints each device: name, login, rights, paired on, last seen. `nbs ui unpair <name>` removes one; the running service refuses its cookie at the next request, without a restart. A device not seen for 90 days is refused and removed. An unknown name is a refusal that lists the names. A device's last-seen time is written at most once a minute.
  - Correction: 90 days "not seen" (here) and a cookie of 90 days from pairing (RMT-R5) disagree: the cookie is sent again when the last-seen time is written (RMT-Q3).
- RMT-R7: A remote device changes something only by a POST that carries `Sec-Fetch-Site: same-origin` (required, never only "when the browser sends it"), an `Origin` equal to `https://<name>`, a form token made for that device and that form, and the cookie of a device whose rights are `actions`. A device with `read` rights gets pages without any form, and its POST is refused. UI-R7's dry run first, the one-time token of a real run, and UI-R9's one run at a time apply as they do locally.
  - Correction: today one form token serves every form until the server stops, and the token of a real run is tied to the host only. On the remote name both are bound to the device: a real run offered to one device can't be started by another.
  - Correction: "prepare review" is the exception to the dry run first, as it is locally (PRV-D10).
- RMT-R8: Every accepted remote POST, every pairing and every refused remote POST appends one JSON line to `<state>/ui/audit.jsonl`: time, device, login, what was asked, project, result. The line is written before the act starts and completed when it ends. The page `/devices` shows the devices and the last 200 lines. The log is never rewritten; the prune rules name it as kept.
  - Correction: a line can't be completed later in a log that is never rewritten. An act writes two lines with the same id, one before it starts and one with its result when it ends; a refusal or a pairing writes one. An act without its second line was cut off, and the page says so.
- RMT-R9: Every page reads well on a phone. The style comes from one stylesheet served by the interface (no `style` element or attribute; the policy becomes `style-src 'self'`). Every page has the viewport line. Under 700 px each project is a card (name, state, what waits, its buttons) and nothing scrolls sideways. Colors follow the device's light or dark setting, with a contrast of at least 4.5 to 1 for text. Every button and link is at least 44 px high.
  - Correction: `/runs/…` and `/reports/…` are sent as plain text (`showRun`, `showReport`), which can hold no viewport line, stylesheet or manifest link. This and RMT-R10 are about the HTML pages (RMT-Q11).
  - Correction: on the local address the stylesheet needs the launch cookie like every request (UI-R11), so the 401 and 421 pages lose their style. They stay readable without it.
- RMT-R10: The interface installs on the phone's home screen: a web app manifest (name, short name, start address, `display: standalone`, colors) and two PNG icons (192 and 512 px), served as static files and linked from every page.
- RMT-R11: The server listens on its loopback address only (`UI_ADDRESS`), with or without `ui.remote`. The launch secret's cookie is never accepted on the remote name, and a device's cookie never on the local address. Static files are served from a fixed list, never from a path built from the request.
  - Correction: `authorizeRequest` also takes the launch secret from `?key=`, on any path. The remote name never reads it either.
- RMT-R12: Wrong pairing codes and unknown device cookies are counted and limited. The fifth wrong try ends a code. Ten requests in one minute that carry an unknown device cookie under one login lock that login for ten minutes: during the lock, its requests without a valid device cookie are refused unread, the pair page included; a valid device cookie is never locked out. No refusal says which check failed.
- RMT-R13: A runbook, `docs/runbooks/remote-interface.md`, says how to turn remote access on (the tailnet's settings, the policy that lets only the user's devices reach the host, `ui.remote`, `nbs ui serve`), the check to make on the host first (RMT-Q1), how to pair a phone, and how to cut a lost phone off (`nbs ui unpair`, then remove it from the tailnet).

## Constraints
- Node's built-in modules only at run time (ADR-0002): no package for cookies, sessions or HTTP. New modules of `ops/lib/` are `.ts` (ADR-0018); decisions are pure functions, the server applies them.
- The interface runs as the user and never holds root (ADR-0011). Nothing this spec adds runs `sudo`: what needs it is printed for the user.
- What exists and stays, in `ops/lib/ui.mjs`, `ui-actions.mjs` and `ui-server.mjs`: `hostAllowed` (the `Host` must be `127.8.7.38:<port>`, else 421); `authorizeRequest` (the cookie `nbs_ui_<port>`, or the launch secret in `?key=`, which sets it; compared in constant time, else 401); `checkPost` (the form token always, `Origin` and `Sec-Fetch-Site` when the browser sends them, else 403); `SECURITY_HEADERS` on every answer, Node's own error answers included; the marker `running.json` (`claimMarker`, `leftBehind`, `releaseRun`); the one-time token of a real run (`issueRealToken`, `startReal`, ten minutes).
- No test joins a tailnet: a VM holds no credential and can't reach `100.64.0.0/10` (the VM firewall). The request checks are tested with plain HTTP requests that carry the headers Serve adds; the Serve step is tested as a plan from fixed `tailscale` answers. What only a real host shows is in the runbook (RMT-Q1).
- Every secret is compared in constant time (`timingSafeEqual`, as `sameSecret` does) and made with `randomBytes`. Files holding secrets or hashes are mode 600, written whole then renamed (the user timers' `writeWhole` makes mode 644: not reused as it is).
- `<state>` is `userStatePaths`' `state`; the new folder is named in `ops/lib/layout.mjs` (WS-R2).
- Factory documents and code never name a managed project, a real machine, a tailnet or a login: the examples use `<machine>.<tailnet>.ts.net` and `<login>`.
- The threats, and what answers each:
  - Another device or user of the tailnet opens the address: the login must be in `logins`, and the device must be paired (RMT-R4). The runbook's tailnet policy keeps other devices from reaching the host at all.
  - The machine is shared with someone outside the tailnet: Serve sends their login too, and it is not in `logins`; the runbook says never to share the machine.
  - Another local user or process forges the Serve headers by calling the loopback address directly with the remote `Host`: the header alone opens nothing but the pair page and the static files. Pairing needs a code only the user's shell printed (RMT-R5); everything else needs a device cookie.
  - A stolen phone: `nbs ui unpair` cuts it at the next request; a `read` device can change nothing; removing it from the tailnet closes the path.
  - A stolen device cookie: useless without a tailnet device under an allowed login; cut by `unpair`; never valid on the local address (RMT-R11).
  - A request forged by another site: another tailnet is another site (`ts.net` is on the Public Suffix List), so the `SameSite=Strict` cookie isn't sent. Another machine of the same tailnet is the same site, so its pages' requests do carry the cookie: the exact `Origin`, `Sec-Fetch-Site: same-origin` and the device's form token stop them (RMT-R7), and `__Host-` keeps that machine from setting the cookie.
  - A wrong Serve setup that opens the interface to the Internet: `nbs ui serve` refuses while Funnel is on (RMT-R3); even then Funnel's requests carry no login.
  - Guessing the pairing code: 40 bits, ten minutes, five tries, one use, and only an allowed login reaches the page (RMT-R5, R12).
  - A VM reaching the interface: it listens on a loopback address of the host only (RMT-R11), and the host's firewall already keeps VMs from the host (but for DNS, DHCP and SSH) and from the tailnet's range.

## Open questions
Q1 to Q7 come from the first draft; Q8 to Q14 from checking it against the code.

| ID | Question | Default assumption | If wrong | Answer | Why |
|---|---|---|---|---|---|
| RMT-Q1 | Does Tailscale Serve reach a target on `127.8.7.38`, and which `Host` header arrives at the interface? Only a real host can answer: it is the runbook's first check. | Yes, and the `Host` is the tailnet name the browser asked for. Tailscale's source, read on 2026-12-25, agrees (`ExpandProxyTargetValue` takes any IP address with a scheme; the proxy passes the incoming `Host` on), but its Serve page says only `http://127.0.0.1` is supported. | The service gets a second listener on `127.0.0.1`, used by Serve only and accepting only the remote rules (RMT-R11 changes too); or the classification reads `X-Forwarded-Host` when the peer is loopback. RMT-S6 and S10 change. | | |
| RMT-Q2 | Is a second proof asked before an action from a remote device (a PIN, a passkey)? | No: a paired device with `actions` rights, on the tailnet, under an allowed login, is enough for now. A passkey can come later (WebAuthn works with the full host name as its RP ID). | One more slice after RMT-S8: a check before each real run. The device store gains a credential per device. | | |
| RMT-Q3 | How long does a device stay paired? | 90 days from the last request (the cookie is renewed when seen); removed after 90 days unseen. | A constant, and the cookie's lifetime. | | |
| RMT-Q4 | Does `nbs ui serve` run `tailscale serve` itself? | Yes when the user is Tailscale's operator; otherwise it prints the one `sudo` line that makes them so, and stops. | It only prints every line; RMT-S10 loses its action, keeps its plan. | | |
| RMT-Q5 | Should access be granted by Tailscale app capabilities (grants in the tailnet's policy) instead of a list of logins in the host file? | Later: a list of logins needs nothing but the host file. | `ui.remote` gains a capability name; the header read changes. | | |
| RMT-Q6 | The HTTPS certificate puts the machine's tailnet name in public certificate transparency logs. Acceptable? | Yes: the name reveals that a machine exists, not how to reach it. The runbook says so before the user turns HTTPS on. | Rename the machine in the tailnet before turning HTTPS on; nothing in the code changes. | | |
| RMT-Q7 | Which port does the service listen on? | The default, `DEFAULT_UI_PORT`; `--port` stays for `nbs ui --foreground`. | A host-file key for the port, read by the unit and by `nbs ui serve`. | | |
| RMT-Q8 | Which copy of the code does the service run? | The checkout `nbs factory update` was run from, with the factory's Node (`NODE_BIN`): what `nbs ui` runs today, so every button and every line to copy still works. | The engine copy must hold the director's files and know the checkout to update from: a change to HRLY-D4, before RMT-S1. | | |
| RMT-Q9 | What does `nbs ui` do when the service isn't running? | One line says so and names `nbs factory update` and `nbs ui --foreground`; exit 1. `--port` without `--foreground` is refused. | It starts the service, or falls back to the terminal form: one branch in RMT-S1. | | |
| RMT-Q10 | Can several codes wait at once, and can two devices have one name? | No: a new code ends the one before; a name already used is refused, since `unpair` takes a name. Without `--name`, the first free `device-<n>`. | Codes gain an id typed with them; `unpair` takes an id. RMT-S5 and S7 change. | | |
| RMT-Q11 | Are run files and review reports, plain text today, made into pages for the phone? | Not here: they stay as they are, and a phone shows them small. The reports' rendering is already decided apart (PRV-D7, ADR-0024). | RMT-S3 wraps both in an HTML page with the text escaped, and UI-R4's "as plain text" changes. | | |
| RMT-Q12 | Are the static files served on the remote name without a device cookie? | Yes, to an allowed login only: a stylesheet, a manifest and icons, the same in every installation, tell nothing about the host. | The pair page is shown without style, and the manifest's link asks for the cookies (`crossorigin="use-credentials"`). | | |
| RMT-Q13 | What if port 443 of the tailnet name already serves something else? | `nbs ui serve` stops and names it; `--off` removes only an entry that points to the interface. | A `--replace` option, or another port in `ui.remote`. | | |
| RMT-Q14 | Does the app on the home screen share the browser's cookies? If not, it opens on the bare 403, with no address bar to reach `/pair`. | It does; the user checks it on their phone after RMT-S11. | The manifest's start address becomes `/pair`, which sends a paired device to `/`; the installed app is then paired on its own. | | |

## Decisions
RMT-D1 to D12 date from the first draft (2026-12-24), D13 from checking it against the code (2026-12-25). All are to be confirmed by the user, whose merge of this spec approves them.

- RMT-D1 (by: agent): remote access goes through Tailscale Serve, which brings HTTPS from the tailnet to the interface's loopback address; Funnel is refused; the interface never listens anywhere else. Why: ADR-0011 asked for "through Tailscale only and behind a login"; Serve gives a certificate and the caller's identity with no port opened and nothing to maintain. ADR: [ADR-0027](../adr/0027-remote-access-through-serve-and-paired-devices.md).
- RMT-D2 (by: agent): a remote request needs three things together: the configured `Host`, an allowed `Tailscale-User-Login`, and a paired device's cookie. Why: the header alone can be forged by any local process that calls the loopback address; a cookie alone could leak; the `Host` alone is public. Each closes what the others leave open. ADR: ADR-0027.
- RMT-D3 (by: agent): a device is paired with a one-time code printed by a command in a shell on the host. Why: a shell on the host is already the root of trust (it reads the launch secret and runs every command); no password to choose, store or forget. ADR: ADR-0027.
- RMT-D4 (by: agent): a device reads only, unless it was paired with `--actions`. Why: most visits from a phone are to look; a lost phone that can only read costs little. ADR: ADR-0027.
- RMT-D5 (by: agent): a remote POST needs `Sec-Fetch-Site: same-origin` exactly, and it is required, where the local rule accepts its absence. Why: `ts.net` is on the Public Suffix List, so each tailnet is one site, and `same-site` would accept a page of any other machine of the user's tailnet; every browser a phone runs sends the header, so requiring it costs nothing and removes a case. ADR: ADR-0027.
- RMT-D6 (by: agent): the launch secret's cookie and the device's cookie are never accepted on each other's address, and have different names and prefixes (`nbs_ui_<port>`, `__Host-nbs-device`). Why: the two addresses have different threats; a secret that works on both would make each as weak as the other. ADR: ADR-0027.
- RMT-D7 (by: agent): the host keeps only hashes: SHA-256 of a device's 256-bit secret, and a hash of a pairing code for its ten minutes. Why: a copy of the store must not open the interface. A plain hash is enough for a random 256-bit secret. Correction: it is not enough for a 40-bit code, whose every value can be tried against a fast hash within the ten minutes; the code's hash is `scrypt` (in `node:crypto`) with a random salt. ADR: none.
- RMT-D8 (by: agent): static files (the stylesheet, the manifest, the icons) are served from a fixed list, at an address that holds the file's digest. Why: no path from a request ever reaches the file system; a file that can't change at its address can be cached for good, the one exception to `Cache-Control: no-store`. ADR: none.
- RMT-D9 (by: agent): no script in this spec's pages. Why: everything here works with links and forms, and UI-R12's policy without scripts is the strongest one; the first script is the board's choice, with its own record. ADR: none.
- RMT-D10 (by: agent): the interface becomes a user service, and `nbs ui` becomes the command that prints its link; the terminal form stays as `nbs ui --foreground`. Why: a phone can't start a command on the host; the launch secret stays (UI-R11), kept in a file only the user reads. UI-R1 changes with RMT-S1, which updates the UI spec. ADR: none.
- RMT-D11 (by: agent): no test joins a tailnet; what only a real host shows is a named check in the runbook, done by the user once. Why: a VM never holds a credential (AGENTS.md, Invariants) and can't reach the tailnet's range. ADR: none.
- RMT-D12 (by: agent): a refusal on the remote name is a bare 403 that never says which check failed, and the lock of RMT-R12 never refuses a valid device cookie. Why: a reason helps only who is probing; a lock that a stranger's device could turn against the user's own phone would be a way to cut them off. ADR: none.
- RMT-D13 (by: agent): the unit has `KillMode=process` and a stop time above a run's limit (UI-D9). Why: a stop then signals the server alone, which waits for its command as after one Ctrl-C (UI-D8), and a crash leaves the command running, named by the marker as UI-D10 intends. systemd advises against this mode because processes outlive their unit; here the marker finds them and the next server stops them past their limit. Alternatives: the default mode, which kills a `nbs stop` half-way; `mixed`, which does so on a crash. Limit: a host shutting down still gives the user's manager only its own stop time. ADR: none.

## Rejected alternatives
- Funnel, or a reverse proxy on a public address: rejected because ADR-0011 rules out the open Internet, and one mistake there exposes buttons that start and stop VMs.
- Listening on the Tailscale interface directly (`tailscale0`, or an embedded Tailscale node): rejected because it needs certificates and identity handled by the interface itself, or a dependency ADR-0002 forbids; Serve does both outside the process.
- The Tailscale identity header as the only check: rejected because any local process can send it to the loopback address.
- A password or a PIN typed on the phone: rejected because it is one more secret to keep and weaker than a paired device; a passkey later is better (RMT-Q2).
- A device paired from the local interface's page (a QR code): rejected for now because it needs an image made without a package; a code typed once is enough.
- One cookie for both addresses: rejected, RMT-D6.
- A long-lived token in the address (as the launch secret's `?key=`) for the phone: rejected because addresses end in histories and in screenshots.
- Keeping the interface a command run by hand: rejected because nothing can start it from a phone.

## Slices
Feature flag: none — the key `ui.remote` is the switch: absent, nothing of the remote side exists. Cleanup after validation in production: none.

| Slice | Behavior | Requirements | Safe on main | PR | Report | Status |
|---|---|---|---|---|---|---|
| RMT-S1 | The interface runs as a service of the user, with `nbs ui` printing the link that opens it | RMT-R1 | Usable alone; `nbs ui --foreground` is today's command | | none | todo |
| RMT-S2 | The pages take their style from one stylesheet served by the interface | RMT-R9 | Usable alone: no visible change but the unstyled 401 and 421 pages | | none | todo |
| RMT-S3 | Every page of the interface reads well on a phone | RMT-R9 | Usable alone, after S2 | | none | todo |
| RMT-S4 | The host file's `ui.remote` names the tailnet address and the logins allowed | RMT-R2 | Usable alone: the key opens nothing by itself | | none | todo |
| RMT-S5 | A device is paired with a one-time code from `nbs ui pair` | RMT-R5, RMT-R12 | Usable alone: without `ui.remote` the pair page does not exist | | none | todo |
| RMT-S6 | A paired device of an allowed login reads every page through the tailnet address | RMT-R4, RMT-R11, RMT-R12 | Usable alone: GET only; off without `ui.remote` | | none | todo |
| RMT-S7 | The user manages the paired devices from the terminal | RMT-R6 | Usable alone, after S5 | | none | todo |
| RMT-S8 | A device paired with `--actions` runs the interface's actions from the phone | RMT-R7 | Usable alone, after S6; a `read` device is unchanged | | none | todo |
| RMT-S9 | Every act made from a remote device is written to a log shown on its own page | RMT-R8 | Usable alone, after S8 | | none | todo |
| RMT-S10 | `nbs ui serve` sets up Tailscale Serve for the interface, or prints the lines only the user can run | RMT-R3, RMT-R13 | Usable alone: it changes nothing until the user runs it | | none | todo |
| RMT-S11 | The interface installs on the phone's home screen | RMT-R10 | Usable alone | | none | todo |
| RMT-S12 | Review of the whole feature, with the fixes it calls for | RMT-R1 to RMT-R13 | Fixes only | | none | todo |

### Slicing rationale
The service comes first: everything after it needs an interface that is there without a terminal, and it is useful at once on the host. The stylesheet is plumbing, apart and first, so that the phone layout that follows is a pure change of looks. The key is one new contract alone. Pairing, then reading, then managing devices, then acting, then the log: each adds one check to the same table of requests, and each is safe on `main` because the whole remote side is absent without `ui.remote`. The Serve step and its runbook come last on purpose: until the user runs it on the host, nothing brings the tailnet to the interface, so the slices before it expose nothing to another machine even on a host that already has the key. The home-screen slice needs only the static route. The last slice reads the whole against the requirements.

"Prepare review" in one click (PRV-D10) is built before RMT-S1 as a standalone task, because it changes `ui-actions.mjs` first; it is not a slice of this spec.

## Contracts
- Host file: `ui.remote` = `{ "name": "<machine>.<tailnet>.ts.net", "logins": ["<login>"] }` (RMT-S4; `config/README.md`).
- Commands: `nbs ui` prints the running service's link; `nbs ui --foreground [--port <n>]` (RMT-S1; today's `nbs ui --port <n>` alone is refused); `nbs ui pair [--actions] [--name <text>]` (RMT-S5); `nbs ui devices`, `nbs ui unpair <name>` (RMT-S7); `nbs ui serve [--off] [--dry-run]` (RMT-S10; the other forms keep refusing `--dry-run`, UI-Q6).
- Step `ui-service` of `nbs factory init` and `update`, and the user unit `nbs-ui.service` (RMT-S1).
- Files in the user's state folder, all mode 600: `<state>/ui/` holds the launch secret's file (RMT-S1), `devices.json` (the pairing code's salted hash, and the devices: id, name, login, rights, secret's SHA-256, created, last seen; RMT-S5), `audit.jsonl` (JSON lines: id, time, device, login, what, project, result; two an act; RMT-S9).
- Routes: `/pair` (GET and POST, remote name only; RMT-S5), `/devices` (RMT-S9), `/static/<digest>/ui.css` (RMT-S2), `/static/<digest>/manifest.webmanifest` and the two icons (RMT-S11). The existing routes (`/`, `/run`, `/runs/…`, `/reports/…`) are unchanged.
- Cookies: `nbs_ui_<port>` (the launch secret, local address only, unchanged); `__Host-nbs-device` (`Secure; HttpOnly; SameSite=Strict; Path=/`, 90 days; remote name only; RMT-S5).
- Headers read on the remote name: `Host`, `Tailscale-User-Login`, `Origin`, `Sec-Fetch-Site`, `Cookie`.
- Content security policy: today `default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'`; after RMT-S2 `style-src 'self'` replaces `'unsafe-inline'`; after RMT-S11 `manifest-src 'self'; img-src 'self'` are added. No `script-src` in this spec.
- Static files live in `ops/static/`; the list of what is served is a constant in the code.

The table of requests (RMT-R4, R7, R8, R11), which RMT-S6 and S8 test row by row. `local` is `127.8.7.38:<port>`, `name` is `ui.remote.name`. A request for `name` that no row accepts gets the bare 403, and a refused POST is logged whatever the row. The lock of RMT-R12 comes before the rows without a valid device cookie.

| `Host` | Peer | `Tailscale-User-Login` | Cookie | Method and path | Answer |
|---|---|---|---|---|---|
| local | any | any | `nbs_ui_<port>` right | any | today's rules (UI-R6, R7, R9) |
| local | any | any | none, or only `__Host-nbs-device` | any with the right `?key=` | the launch cookie, as today |
| local | any | any | none, or only `__Host-nbs-device` | anything else | 401, as today |
| name, `ui.remote` absent | any | any | any | any | 421, as today |
| name | not loopback | any | any | any | bare 403 |
| name | loopback | absent, or not in `logins` | any | any | bare 403 |
| name | loopback | in `logins` | any | GET or POST `/pair` | the pair page, or its answer |
| name | loopback | in `logins` | any | GET a static file of the list | the file (RMT-Q12) |
| name | loopback | in `logins` | none, or only `nbs_ui_<port>` | anything else, `?key=` included | bare 403 |
| name | loopback | in `logins` | unknown device | anything else | bare 403, counted (RMT-R12) |
| name | loopback | in `logins` | device, any rights | GET a page | the page |
| name | loopback | in `logins` | device, `read` | POST | bare 403 |
| name | loopback | in `logins` | device, `actions` | POST with same origin, exact `Origin`, the device's token | the action, logged |
| name | loopback | in `logins` | device, `actions` | POST missing one of the three | bare 403 |
| anything else | any | any | any | any | 421, as today |

The pairing exchange (RMT-R5), in order:
1. On the host, `nbs ui pair --name phone` (with `--actions` to let it act) prints a code and `https://<machine>.<tailnet>.ts.net/pair`. The store gets the code's hash, its end time and its rights.
2. On the phone, connected to the tailnet under an allowed login, the user opens the address: a form with one field.
3. The phone posts the code. A right code makes the device, removes the code, and answers with the cookie and a redirect to `/`. This POST needs the same origin and the exact `Origin`, as RMT-R7's do; it has no device yet, so no device token.
4. From then on the phone's requests carry the cookie; `nbs ui devices` on the host shows the device.
5. A wrong code answers the same bare refusal as a late or used one; the fifth ends the code, and the user asks for another.

The runbook's parts (RMT-R13), in the order the user follows them: what must be on in the tailnet (MagicDNS, HTTPS certificates) and what that makes public (RMT-Q6); the tailnet policy that lets only the user's own devices reach the host; the phone signed in as the user, not as a tagged device (Serve sends no login for one); `ui.remote` in the host's file, then `nbs factory update`, which restarts the service; `nbs ui serve --dry-run`, then for real; the first check, from another device of the tailnet (RMT-Q1: the interface's log shows the `Host` it received; a bare 403 is the right answer before pairing); pairing a phone; adding it to the home screen (RMT-Q14); cutting a phone off; turning remote access off (`nbs ui serve --off`, then removing the key).

## Test plan
| Requirement | Level(s) | Tests |
|---|---|---|
| RMT-R1 | unit, integration, test host | the unit's text (RMT-D13, no `NoNewPrivileges`, the state folder) and the step's plan, a restart put off while a command runs included (pure); `nbs ui` prints the link from the secret's file and exits, and says when no service runs; the service's output never holds the secret; a foreground run refused while the port is held; on the test host, the step installs and starts the service, a second run changes nothing, and a command outlives a killed server |
| RMT-R2 | unit | the key accepted, refused (each wrong shape names the key), refused in defaults, absent (the home page's bytes are the same as before the slice) |
| RMT-R3 | unit | the plan from fixed `tailscale` answers: missing, logged out, another name, Funnel on, not operator, ready, already served, 443 used by something else; `--off`; `--dry-run` |
| RMT-R4 | unit, integration | the table of requests: every missing or wrong piece gives the same bare 403; any other `Host` gives 421; local requests unchanged; over a real socket, a GET with the three pieces gets the home page |
| RMT-R5 | unit, integration | a code works once, within ten minutes, five tries; a new code ends the one before; the store never holds the code or a device's secret; an unpair and a last-seen write at the same time lose nothing; the cookie's attributes; the pair page absent without `ui.remote` |
| RMT-R6 | unit, integration | the list; a removed device refused at the next request of a running server; a device unseen for 90 days removed; last seen written, and the cookie renewed, at most once a minute |
| RMT-R7 | unit, integration | a remote POST without `Sec-Fetch-Site`, with `same-site`, with another `Origin`, with another device's form or real-run token, from a `read` device: each refused; a `read` device's pages hold no form; the dry run first and one run at a time hold |
| RMT-R8 | unit, integration | a line before the act and one with its result after, the first left untouched; pairing and refused POSTs logged; an act cut off shown as such; the page shows the last 200; the prune plan keeps the file |
| RMT-R9 | unit | every HTML page has the viewport line, no `style` element or attribute, no table wider than the card layout; contrast computed from the stylesheet's colors; the policy's text |
| RMT-R10 | unit | the manifest names two icons that the static route serves; every HTML page links it |
| RMT-R11 | unit, integration | the server's address is `UI_ADDRESS` with and without the key; the launch cookie and `?key=` on the remote name, and a device cookie on the local address, are refused; a static address outside the list is never served |
| RMT-R12 | unit | the fifth wrong try ends the code; ten unknown cookies lock the login for ten minutes; a valid cookie passes during the lock; every refusal has the same body |
| RMT-R13 | by hand | the user follows the runbook once on the real host; the answers to RMT-Q1 and Q14 are recorded in the spec |

## Closing
