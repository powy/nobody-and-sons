# ADR-0027: Remote access to the interface goes through Tailscale Serve, to paired devices only

- **Status:** proposed
- **Date:** 2026-12-25
- **Related:** [ADR-0011](0011-user-commands-and-review-interface.md) (settles its "later" for remote access), [ADR-0024](0024-interface-may-use-npm-packages.md) (packages in the interface: none is needed here), spec [UI](../specs/UI-review-interface.md) (UI-R2, R6, R11, R12, UI-D7), spec [RMT](../specs/RMT-remote-interface.md) (RMT-D1 to D6)

## Context
The interface answers only a browser on the host: it listens on a loopback address of its own, checks the `Host` header, and asks for a launch secret printed in the terminal. The user wants to read the factory's state and act on it from a phone, away from the host.

ADR-0011 set the frame in advance and left the rest open: "Later, from the laptop, phone or away from home, through Tailscale only and behind a login; never reachable from the VMs or the open Internet. Not settled". This record settles two things of that "later": how Tailscale reaches the interface, and what the login is. The rest of ADR-0011's "later" (the review tool, a framework, talking with the director) stays open.

The forces: the interface's buttons start and stop VMs and are meant to send and merge work next, so a mistake in who may reach it is costly; the interface uses no package today, and a login library would be one more thing to trust on this path; one user, a few devices; nothing in a VM can join a tailnet, so the Tailscale part can't be tested in the factory's own tests.

## Decision
Tailscale Serve brings HTTPS from the tailnet to the interface's loopback address. The interface keeps listening there and nowhere else; Funnel is refused by the command that sets Serve up.

The interface shows a page to a remote request only when three things hold together: the `Host` is the name the host's file gives (`ui.remote.name`), the `Tailscale-User-Login` header Serve adds is in the file's list, and the request carries the cookie of a paired device. Without the cookie, the first two open only the page where a device is paired and the static files it needs. A device is paired once, with a one-time code printed by a command in a shell on the host. A device reads only, unless it was paired to act. Remote actions need a same-origin POST with a token bound to the device, and each is written to a log.

The local address keeps its own rules, and no secret of one address is accepted on the other.

## Alternatives considered
- **Funnel, or a public reverse proxy:** reachable from the Internet, which ADR-0011 rules out.
- **The interface joins the tailnet itself** (an embedded node, or listening on the Tailscale interface): a dependency, or certificates and identity to handle in the interface.
- **Tailscale's identity alone:** any local process can send the header to the loopback address; and it would trust every device of the login, including one the user forgot.
- **A password, a PIN, or accounts:** secrets to store and to type on a phone, weaker than a paired device; more than one user is not a need.
- **A passkey now:** good, and kept for later as a step before actions (RMT-Q2); pairing is needed first in any case.
- **An SSH tunnel or a VPN to the host by hand:** works today, but nothing a phone does in one tap, and no way to give a device fewer rights.

## Consequences
- The user can open the interface from their phone, and cut a device off from the host in one command.
- Reaching the interface remotely depends on Tailscale: its daemon on the host, its service for certificates and names. The local address works without it.
- The interface trusts Serve to set the identity header on what comes from the tailnet, and to remove one sent by a client. It can't tell Serve from another local process, which is why the device's cookie is always required.
- Serve can't tell the interface from another local process either: whoever holds the port receives the phone's cookie. A socket unit is meant to hold the port while the service is down; the spec says what remains (RMT-Q15).
- The interface tells its two addresses apart by the `Host` alone. If Serve passes on a `Host` chosen by its caller, as it is believed to, a tailnet device that holds the launch secret gets the local address's rules without login or pairing (RMT-Q16).
- Each tailnet is one site for a browser (`ts.net` is on the Public Suffix List): the cookie's `SameSite` doesn't separate the interface from the user's other machines, so the checks on a remote POST are exact and none is optional (RMT-D5).
- The machine's tailnet name becomes public in certificate transparency logs once HTTPS is on (RMT-Q6).
- One thing can't be tested by the factory: how Serve reaches the interface on a real host. It is a named check in the runbook, and the spec says what changes if it differs (RMT-Q1).
- The device store and the log are new files to keep safe: they hold hashes, never secrets.
- Later specs build on this: the board's actions use the device's rights and the log; notifications use the paired devices.
