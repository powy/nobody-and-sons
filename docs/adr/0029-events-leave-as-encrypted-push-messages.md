# ADR-0029: Events leave the host as encrypted push messages

- **Status:** proposed
- **Date:** 2026-12-25
- **Related:** [ADR-0002](0002-node-built-in-modules-only.md) (built-in modules only), [ADR-0011](0011-user-commands-and-review-interface.md) (user commands and the review interface), ADR-0027 (remote access through Serve and paired devices) and ADR-0028 (acts approved from the interface and its own script), both drafts on their own branches; spec decisions NTF-D2, NTF-D3, NTF-D5, NTF-D7, NTF-D13 ([NTF](../specs/NTF-notifications.md))

## Context
Today the host sends out by itself only what goes to GitHub under the user's account, and fetches software. The user wants their phone to be told when a project needs them. Telling a phone whose page is closed means going through a service outside the host: the push service of the phone's browser, or a notification server. What the factory knows about a project (questions, reports, branch names) must not be given to such a service.

## Decision
- The host sends Web Push messages only to devices the user paired with the interface, that are still paired under an allowed login, and that asked for them.
- Each message is encrypted on the host for one device's browser (RFC 8291) and signed with the host's own key pair (RFC 8292). The push service relays it and can read neither its text nor anything about the project.
- What a push service does see: the host's public key and public IP address, the endpoint address the browser gave, and the time of each message. Its size says nothing: all have the same.
- A message's text is one line made from an event's kind and from names (a project, a branch, a task's id, a pull request's number, a role); it never holds a report's text, a question's text or code.
- The host posts only to `https` endpoints whose name resolves to public addresses, connects to the address it checked, and follows no redirect. The tailnet's range and the networks the host is on count as not public.
- A second channel, an ntfy topic, exists switched off. Its promise is weaker: when the user turns it on, its text is readable by the ntfy server named in the host file, and by whoever knows the topic's name. By default it is a count without names.
- Nothing names the user in what is sent (no contact in the token), unless the user sets one (NTF-Q8).
- Two rules of the drafts named above get one exception each. A device paired to read only may change its own notification settings, and nothing else (ADR-0027). The interface serves a second script, on the settings page, and a service worker that shows messages and opens pages (ADR-0028); without the script, only turning notifications on is lost.

## Alternatives considered
- **No notification, the user opens the board:** the state today; a blocked task waits for hours.
- **A chat tool, e-mail or a notification app as the main channel:** each gives the text to a third party and puts a credential or an account in the way.
- **A package for Web Push:** against ADR-0002 for a small, well-specified part.
- **The full text in the message, since it is encrypted:** rejected because the phone's lock screen and the browser's own storage then hold it.
- **A fixed list of allowed push services:** a tighter guard, but the browser chooses its service and may change its name without notice; messages would stop with no visible reason.

## Consequences
- The host makes outbound requests to push services it doesn't choose (the browser does): the endpoint guard is a security boundary and is tested as one.
- The host holds one more secret, `<state>/ui/push-key.json`; losing or removing it means every device subscribes again.
- The devices' store, which held only hashes, now holds each subscription: an address to keep confidential, and a secret shared with the browser. A copy of it lets its holder see where messages go, not read them, and not open the interface.
- Messages depend on the browser's push service being reachable and on the interface's service running; neither is promised (NTF-Q5). An accepted message isn't proven delivered. The board stays the reference.
- A stolen paired device receives the messages until it is unpaired; the messages are short by design. Taking it out of the tailnet, which closes the pages, doesn't stop them: they come over the Internet.
- With ntfy turned on with `names`, project and branch names reach the ntfy server in the clear: the user decides it in the host file, and `config/README.md` says it.
