# Troubleshooting

**"Can't reach … Check the address…"** The plugin never got a connection. In order:
1. On the server: `curl http://localhost:47801/health` should answer (see the [server's setup guide](https://github.com/t6fb3m59/stremiosync-server/blob/main/docs/server-setup.md)).
2. Open `https://<address>/` in a normal browser. It should say *StremioSync server … is running*, with no certificate warning. A warning means the plugin will fail too: the TLS in front needs a certificate the browser trusts, for exactly that address.
3. Make sure your proxy forwards WebSocket upgrades to `/ws` and doesn't close idle connections quickly.
4. Some routers can't reach their own public address from inside ("NAT loopback"); test from a phone on mobile data.

**"Stremio only allows encrypted connections…"** You entered `ws://` or `http://`. Use the bare public IP or domain (e.g. `203.0.113.7`), or `wss://…`.

**"… needs a password" / "The saved password for … didn't work" / "No room with code …"** Passwords are set under **Servers** in the plugin's settings (Settings → Plugins → StremioSync), never in the room menu. A server that needs one shows a password field there; enter it and the plugin checks it with the server straight away ("Password saved" or "That password didn't work"). If a saved password stops working, the server's password was changed: enter the new one. Passwords are case-sensitive. Codes aren't case-sensitive. Rooms close 10 minutes after everyone leaves, and when the server restarts without snapshots on.

**The Watch together button doesn't appear.** In Stremio Enhanced → Settings → Plugins, make sure StremioSync is switched on, then restart Stremio.

**"This stream played your addon's notice video".** Your debrid service doesn't have the file ready yet (or the addon hit an error or a limit), so the addon played its short notice video instead. The room isn't told about it and doesn't wait for you. Open the stream again once the file is ready.

**An addon's notice video set the room's title anyway.** The plugin only knows the notice videos on its list. Open an issue with the addon's name and `StremioSyncDebug().file` (the open file's size and length, run while the notice video plays; the web player shows only the length, so use the built-in mpv if you can) so it can be added.

**Toasts appear but someone's player doesn't follow.** Their plugin can't control their player. Check `StremioSyncDebug().player` on their side:
- `none` while watching: an unsupported setup. External players (VLC, mpv) can't be synced; switch to the built-in player or the built-in mpv, then reopen the stream. See [Supported players](../README.md#supported-players).
- `mpv-shell` / `mpv-bridge` / `html5` with `sameMedia: false`: they're on a different title. Click **Open room's title** and play it.

**Someone keeps drifting.** Their stream is probably buffering (an hourglass next to them in the list; hover an icon there to see what it means). Pick a lower-quality or cached stream. To close a gap now, click the gap number left of the room button to jump to the room, or hold it to catch up with speed while you hold it.

**Friend shows a crossed-out page in the list.** They're on another title or episode. Click **Open room's title** and pick any stream, or open the same episode by hand. Sync starts as soon as the title and episode match; which addon or quality each person uses doesn't matter.

## Rate limits on Nostr

Public Nostr relays limit how often anyone may send. A VPN (whose exit address many strangers share) and big rooms make hitting those limits much more likely. When it happens, play, pause and seeks arrive late or not at all, the waiting card stays up longer than it should, members show as away, or another member takes over hosting.

**Checking for it.** Set **Console log** in the plugin's settings to "What it does", start Stremio Enhanced with `--devtools`, open the Console and type `StremioSync` in its filter box. Lines like these mean a relay is refusing you:

```
[StremioSync] relay wss://nos.lol asks us to send less often: skipping it for 4 s (rate-limited: …)
[StremioSync] a room message couldn't be delivered: the relays kept refusing it for 20 s
```

The first is normal now and then: the plugin skips that relay for a moment (2 s, doubling up to a minute while it keeps refusing) and carries on through the others. The second means a room change was lost. For numbers, run `StremioSyncDebug().traffic` in the Console:
- `relays`: per relay, the last minute's `sent`, `accepted` and `refused` events, and `benchedFor` (seconds it's still skipped). A healthy relay accepts nearly everything.
- `resends`: room changes `waiting` for a relay to take them now, how many were `resent` since you joined, how many were `lost` (every relay refused them), and how many are `unconfirmed` (a relay never answered, so they may well have arrived).
- `sentLastMinute`: what you sent, by kind. Around 30 status messages a minute is normal; the host also sends about 30 heartbeats.

**Fixing it.** It's usually the network, not the plugin. If a relay refuses a fresh connection right away, its limit is on your address.
1. On a VPN: switch to another exit, or leave Stremio out of the VPN (split tunnelling).
2. Use relays that don't limit you, or your own (add them under **Servers** in the plugin's settings: `wss://` relays, separated by commas or spaces).
3. For big rooms or a VPN you can't change: use a [StremioSync server](https://github.com/t6fb3m59/stremiosync-server), which has no rate limits.

**Collecting details for a bug report.** Set **Console log** in the plugin's settings to "Everything (for troubleshooting)", open dev tools (start Stremio Enhanced with `--devtools`), reproduce the problem and run `StremioSyncDebug()` in the console. Include its output (it leaves out names, pictures and room codes, but says what the room is watching) and the `[StremioSync]` lines, and for server rooms the server's logs (`docker compose logs stremiosync` / `kubectl logs`; they contain no names or addresses).
