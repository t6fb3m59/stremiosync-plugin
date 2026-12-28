<h1><img src="assets/logo/logo.svg" width="48" align="absmiddle" alt=""> StremioSync</h1>

[![CI](https://github.com/t6fb3m59/stremiosync-plugin/actions/workflows/ci.yml/badge.svg)](https://github.com/t6fb3m59/stremiosync-plugin/actions/workflows/ci.yml)
[![License: AGPL v3+](https://img.shields.io/badge/license-AGPL--3.0--or--later-blue.svg)](LICENSE)

**Home page:** [stremiosync.logkar.xyz](https://stremiosync.logkar.xyz/)

Watch Stremio together. StremioSync is a [Stremio Enhanced](https://github.com/REVENGE977/stremio-enhanced) plugin for watch parties with friends: create a room, send the invite, and play, pause and seek stay in sync for everyone.

No accounts and nothing to host: by default the host's Stremio runs the room, and everyone talks to it through public [Nostr](https://nostr.com) relays, end-to-end encrypted. If you'd rather not depend on public relays, run the small self-hosted [StremioSync server](https://github.com/t6fb3m59/stremiosync-server) instead.

<p align="center">
  <img src="docs/screenshot-join.png" width="49%" alt="The Watch together menu in Stremio's top bar, creating a room">
  <img src="docs/screenshot-room.png" width="49%" alt="In the player: the room menu, and the gap to the room next to its button">
</p>

> Not affiliated with Stremio or Stremio Enhanced.

> **Phones, tablets and Android TV:** early support, through [Stremio Enhanced Android](https://github.com/t6fb3m59/stremio-enhanced-android), an unofficial port of Stremio Enhanced. Everyone joins the same rooms, on Android or a computer.

## Features

- **No accounts, nothing to host:** rooms run through public Nostr relays (or your own), end-to-end encrypted with the room code. If the host leaves, the room moves to someone else, or waits for them if it remembers its host.
- **Safe with debrid:** your debrid keys and stream links never leave your Stremio. Rooms only learn which title and episode is playing, and everyone plays through their own account.
- **Everyone follows the host:** when the host opens a title or the next episode, everyone's Stremio opens it too and plays the room's file from their own sources (by torrent, across debrid services and addons).
- **Your gap at a glance:** a number next to the room button shows how far you are from the room. Click it to jump to the room; hold it to catch up while you hold it.
- **Room rules:** control for everyone or only the host, pause when someone drops out, wait for everyone, only the host or nobody to load, remember the host, a maximum time difference, how far behind or ahead a player may be before its speed brings it back, a room size, and limits against floods.
- **Fits into Stremio:** a button in the top bar and the player's controls, with menus that look and move like Stremio's own. Preferences live on Stremio Enhanced's plugin settings page.
- **Fits small screens:** at the sizes where Stremio changes its own layout, the room menu becomes a sheet at the bottom, and in the player one on the right like Stremio's own.
- **Resilient:** automatic reconnects, rooms that survive short outages, and relays that limit how often you send are worked around rather than dropped.
- **Tight sync:** everyone's player starts and stops at the same moment, within milliseconds of each other, and small gaps close with a little speed, never by skipping. [How it works](docs/how-it-works.md) has the details.

## Installation

1. Install [Stremio Enhanced](https://github.com/REVENGE977/stremio-enhanced/releases) and Stremio Service.
2. Download `StremioSync.plugin.js` from the [latest release](https://github.com/t6fb3m59/stremiosync-plugin/releases/latest).
3. In Stremio Enhanced's Settings, click **Open plugins folder**, drop the file in, switch the plugin on under Settings → Plugins, then restart Stremio.

On Android, open Settings, Plugins (under Stremio Enhanced), press **Add from a file** and pick the downloaded file.

## Usage

1. Click **Watch together** (in Stremio's top bar or the player's controls) and enter your name.
2. **Create → Create room**, then **Copy invite**, and paste it into a chat. The invite says where the room is, so it works whatever your friends have set up.
3. Friends click the link in it (a page that opens Stremio) and are in. Or they paste the code from it in StremioSync, under **Join**.
4. Open any title. Everyone follows, and playback stays in sync.

The link opens a small page on GitHub Pages that hands the invite to Stremio. The invite sits after `#` in the link, and browsers never send that part anywhere: **the invite never leaves your device**. GitHub, which hosts the page, and [GoatCounter](https://www.goatcounter.com), which counts visits anonymously (no cookies, no IP addresses stored), only learn that someone opened it.

The host can switch playback control between **Everyone** and **Only the host** at any time, and hand hosting to someone else with **Make host** next to their name.

Where new rooms go is set under **Servers** in the plugin's settings: public Nostr relays, your own relays, or one or more StremioSync servers. A server that needs a password shows a field for it there, and the password is checked with the server right away; it's never sent, only proven.

### Supported players

| Player | Synced | Starts at the room's position |
|---|---|---|
| Built-in player (Stremio's web player) | Yes, ~0.1 s | Yes |
| Built-in mpv | Yes, ~0.1 s | Yes |
| External VLC or mpv | No: they run in their own windows, with their own controls | — |
| Casting (Chromecast) | No | — |

`StremioSyncDebug().player` in the dev tools console shows which player the plugin is controlling.

## Nostr rooms or a server?

| | Nostr rooms (default) | StremioSync server |
|---|---|---|
| Setup | None, or your own relays | One container with TLS in front ([server](https://github.com/t6fb3m59/stremiosync-server)) |
| Encryption | End-to-end | In transit only: the server sees its rooms |
| Who runs the room | The host's Stremio (handed over if they leave) | The server |
| Room codes | 16 characters (the code is the key) | 16 characters (the code is the secret), plus an optional password |
| Depends on | Third-party relays, unless you run your own | Only your server |
| Rate limits | Up to each relay's hoster: public relays usually limit how often anyone may send | Up to the server's hoster |

**Rate limits on Nostr.** Public relays cap how many events anyone may send, usually per IP address. StremioSync stays well under those caps, but a VPN exit is shared with many strangers and big rooms add up, so you can still hit them. The plugin pauses a relay that refuses you and resends what matters through the others; if every relay refuses you for long, the room can fall behind. Another VPN exit, your own relays or a StremioSync server avoid it. See [Troubleshooting](docs/troubleshooting.md#rate-limits-on-nostr).

## Compatibility

Rooms use protocol version **5**. A plugin and a server (or another member's plugin hosting a Nostr room) that speak different versions refuse each other with a clear message asking to update. Plugin 1.4.0 and later work with server 1.4.0 and later.

StremioSync isn't actively tested alongside other Stremio Enhanced plugins. If it conflicts with one you use, please [open an issue](https://github.com/t6fb3m59/stremiosync-plugin/issues): compatibility reports are welcome.

## Security

Nostr rooms are encrypted end to end with the room code, so anyone with the code or an invite can join; share invites only with people you want in the room. Server rooms are encrypted in transit and visible to the server's operator. Server passwords are never stored or sent as typed: the plugin keeps a key derived from each, sent only to its own server. [SECURITY.md](SECURITY.md) describes what the plugin shares and how to report a vulnerability.

## Documentation

- [How it works](docs/how-it-works.md): architecture and the sync algorithm
- [Protocol](docs/protocol.md): the wire format, shared with the [server](https://github.com/t6fb3m59/stremiosync-server)
- [Troubleshooting](docs/troubleshooting.md)

## Development

The source is in `src/`, one file per part, and `assets/` (logos, invite lines). After `npm ci` once, `node build.mjs` joins them, with the libraries they use, into `dist/StremioSync.plugin.js` (with esbuild, the same file on every system); check it with `node --check dist/StremioSync.plugin.js` and copy it into Stremio Enhanced's plugins folder to try it.

## Contributing

StremioSync is new and still has bugs. If something goes wrong, please [open an issue](https://github.com/t6fb3m59/stremiosync-plugin/issues); pull requests are very welcome too. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md) first.

## Credits

The interface draws on ideas from [Stremio Party](https://chromewebstore.google.com/detail/ggcngnnnogkgmknkocgfdmmhoplhchop), SyncMe and [WatchParty for BetterStremio](https://github.com/MateusAquino/watchparty). No code was copied from them.

## License

Copyright © 2026 LogicalKarma and StremioSync contributors.

StremioSync is free software: you can redistribute it and/or modify it under the terms of the [GNU Affero General Public License](LICENSE), version 3 or (at your option) any later version. Anyone who passes on a modified version must share its source under the same terms.
