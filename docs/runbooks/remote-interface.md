# Runbook: the interface from your phone

The interface (`nbs ui`) listens on an address of the host that no other machine can reach. This page lets your own devices open it through your tailnet: Tailscale Serve brings HTTPS from the tailnet to that address, and the interface answers only a device you paired (spec [RMT](../specs/RMT-remote-interface.md), [ADR-0027](../adr/0027-remote-access-through-serve-and-paired-devices.md)). Nothing here opens it to the Internet.

Before: the factory is installed ([install-factory.md](install-factory.md)), `nbs ui` prints its link, and the host is on your tailnet (`tailscale status`). In the examples, `<machine>.<tailnet>.ts.net` is the host's name there and `<login>` your Tailscale login.

Do the parts in order: each one is safe to stop after.

## 1. The tailnet
In Tailscale's admin console:
1. **DNS page:** turn on MagicDNS, then HTTPS Certificates. The certificate puts the machine's name and the tailnet's in a public list for good (RMT-Q6). It tells that the machine exists, not how to reach it. If the name says too much, rename the machine first.
2. **Access controls:** let only your own devices reach the host. A new tailnet lets every device reach every other, and access adds up: a narrow rule changes nothing while the wide one is there. Remove the wide one, `"src": ["*"], "dst": ["*"]` under `grants` or `"src": ["*"], "dst": ["*:*"]` under `acls` (look in both), and write:

   ```
   "grants": [
     { "src": ["autogroup:member"], "dst": ["autogroup:self"], "ip": ["*"] }
   ]
   ```

   Each person then reaches the devices signed in under their own login, and no others. It is for the whole tailnet: keep or add the rules your other machines need. `autogroup:self` leaves tagged devices out: if the host has a tag, write `"src": ["<login>"], "dst": ["tag:<tag>"], "ip": ["tcp:443"]` too, and what else you use on it (SSH).
3. **Funnel:** if nothing of yours uses it, remove the `funnel` attribute from `nodeAttrs` in the same file. No machine can then be opened to the Internet by mistake.
4. **Machines page:** never share the host with someone outside the tailnet. Its key expires after some months, and the phone then can't reach it: renew it, or disable its expiry.

On the phone, install Tailscale and sign in as yourself. A tagged device doesn't work: Serve doesn't say whose it is, and the interface refuses it.

## 2. The host's file
Add to `config/hosts/<hostname>.json` (keys in [config/README.md](../../config/README.md)), then restart the service with it:

```
"ui": { "remote": { "name": "<machine>.<tailnet>.ts.net", "logins": ["<login>"] } }
```

```
nbs factory update
```

## 3. Tailscale Serve
```
nbs ui serve --dry-run
nbs ui serve
```

The dry run prints the one command it would run, or why it stops. Running it again changes nothing. Four cases need you:
- **You are not Tailscale's operator.** Run the line it prints, once: `sudo tailscale set --operator=$USER`. There is one operator: if the message names another account, the line takes the right from it. The right lasts, and lets any program you run change everything of this machine's Tailscale: Funnel, its tailnet, and Tailscale SSH, which may give root. Once the first check (part 4) passes, take it back: part 8, step 4. The entry stays without it; only a later change needs it again.
- **Funnel is on for this name.** Run the line it prints. What was served there goes with it. To keep it, for your tailnet only, run its own `sudo tailscale serve --bg …` again instead, with the same port, path and target: that turns Funnel off on the port.
- **Tailscale refuses although you are its operator.** While Serve also gives out a folder or a Unix socket, on any port, only root may change it. The dry run can't foresee it. Run the `sudo` line it prints.
- **Port 443 already serves something else.** Move it to another port. Another path of the same address isn't enough: its pages would pass for the interface's.

If HTTPS is still off in the tailnet, `tailscale` prints a link that turns it on, and waits.

## 4. First check, before any pairing
From another device of the tailnet under your login, a computer or the phone, open `https://<machine>.<tailnet>.ts.net/`. The first time may take a minute: the certificate is being made. An empty page with the error **403** is what you want (`curl -sI https://<machine>.<tailnet>.ts.net/` shows the number).

| Answer | What it means | What to do |
|---|---|---|
| 403 | Serve passes on the tailnet's name, and the interface refuses a device it doesn't know | Go on |
| 401 | Serve passes on the local address instead of the name | Stop: part 8, then record it in the spec (RMT-Q1) |
| 421 | Serve passes on another name, or `ui.remote.name` isn't loaded | `journalctl --user -u nbs-ui` shows the `Host` received. If it is the right name, run `nbs factory update`. Otherwise stop, as for 401 |
| 503 | The service refuses the checkout | `nbs ui` says why |
| 502, or another error page of Tailscale's | Serve didn't reach the interface | If `nbs ui` prints its link, the service runs and Serve can't reach `127.8.7.38`: stop, as for 401 |
| No answer | The device doesn't reach the host | Tailscale is connected on both? The access rules of part 1? |

The first time, write the answer in the spec's RMT-Q1: no test can know it, since none joins a tailnet.

A second check, apart from the table above, from the same device:

```
curl -sI -H 'Host: 127.8.7.38:8738' https://<machine>.<tailnet>.ts.net/
```

**401** here confirms a known limit, and doesn't stop you: someone on your tailnet who also holds the link of `nbs ui` could use it from there, without being paired. **403** or **421** means they can't. Anything else (502, 503, no answer) proves nothing: run it again once the first check gets its 403. Write the answer in the spec's RMT-Q16. If that link was ever seen by someone else, `systemctl --user restart nbs-ui.service` makes a new one and ends the old.

## 5. Pair a phone
On the host, one of these two. To read only:

```
nbs ui pair --name phone
```

To start and stop things too:

```
nbs ui pair --name phone --actions
```

On the phone, open the address it prints, ending in `/pair`, and type the code. It works once, for ten minutes. The phone then shows the interface, and `nbs ui devices` lists it. A device not seen for 90 days must be paired again.

If `/pair` shows a 403 instead of the form, the interface doesn't accept the login, and never says why. Compare `ui.remote.logins` with the login Tailscale shows for the phone, check that the phone isn't tagged, or wait ten minutes: too many unknown cookies lock a login that long.

### On the home screen
Once the phone shows the interface, install it from the browser's menu: **Add to Home Screen** in Safari (behind the share button), **Install app** or **Add to Home screen** in Chrome. It then opens full screen, without an address bar, and still needs Tailscale connected.

The first time, open it from its icon:
- **The interface shows:** the app shares the browser's pairing. Nothing more to do.
- **The form that asks for a code shows:** the app keeps its own cookies. Pair it as a device of its own, with a new code and another name: `nbs ui pair --name phone-app`, with `--actions` to let it act. Cutting the phone off (part 6) then means both names.

Write which one it was in the spec's RMT-Q14, with the phone's system: no test can know it.

Every factory's app has the same name and icon. With several, give each its own name when the phone asks for it, or rename it afterwards if the phone can.

## 6. Cut a phone off
Lost or stolen, in this order:
1. **From any browser:** in Tailscale's admin console, Machines page, remove the phone. It no longer reaches anything of the tailnet.
2. **On the host:** `nbs ui devices` gives its name, `nbs ui unpair <name>` removes it. The interface refuses it from its next request.
3. Read what it did, on the `/devices` page of the interface. If you can't trust the phone's lock, change the password of the account you sign in to Tailscale with.

A phone you only stop using: step 2, then step 1.

## 7. When the port was found taken
If `nbs ui` or `nbs factory update` says that another program holds the interface's port, a program of another account may have received what your devices sent, their pairing included. Before you start the service again:
1. `nbs ui serve --off`.
2. Find the program and stop it: `sudo ss -ltnp 'sport = :8738'`.
3. Unpair every device: `nbs ui devices`, then `nbs ui unpair <name>` for each. Then run `nbs ui pair` once and don't use its code: it ends any earlier one, which the program may hold.
4. `nbs factory update`, `nbs ui serve`, then pair your devices again with new codes.

## 8. Turn remote access off
1. `nbs ui serve --off` (`--dry-run` shows it first). It removes the interface's entry and leaves any other.
2. Remove `ui.remote` from the host's file, then `nbs factory update`. The interface no longer knows the tailnet's name.
3. Devices stay paired, and would be back with the key: `nbs ui unpair <name>` for each one you don't want back.
4. Take back the operator right: `sudo tailscale set --operator=`, with the earlier account's name after the `=` if there was one. Do it last, since `--off` needs the right. To keep remote access without leaving that right, do this step alone.

Before you rename the machine in the tailnet, do step 1: Tailscale keeps the entry under the old name, where `--off` no longer finds it. Then change `ui.remote.name`, run `nbs factory update`, unpair each device (its cookie belongs to the old name), and do parts 3 to 5 again.
