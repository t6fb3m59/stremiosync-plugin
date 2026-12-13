# Security

## Reporting

Report security issues as normal [GitHub issues](../../issues) on this repository (the bug report form, with "Security:" at the start of the title). Please include what you found, how to reproduce it, and the plugin version. Don't include anyone's room codes, invites or server passwords. Issues with the StremioSync server go to the [server repository](https://github.com/t6fb3m59/stremiosync-server/issues).

## What the plugin shares

- **Never stream links or add-on addresses.** With a debrid service, a stream link or a configured add-on's address contains the account's API key. The room only learns which title and episode is playing (`type/id/videoId`), its name, and keyed fingerprints of the host's file; everyone plays with their own add-ons.
- **Your name and picture:** the name you type, or your Stremio profile's name copied from Stremio's profile menu (never your account's email), and which of Stremio's own profile pictures you show (a number, never a picture address).
- **No identity across rooms or servers.** The ID sent to a server is different for every server and room (derived from the server's address and the room's code with a secret that never leaves the plugin; random when creating a room). On Nostr, each room gets its own signing key.
- **Invite links keep the invite on your device.** The invite sits after `#` in the link, which browsers never send to a server: GitHub, which hosts the page the link opens, only sees that someone opened it. The page loads nothing else and hands the invite straight to Stremio.
- **No system clock fingerprint.** Clock checks are sent shifted by a random amount that changes with every connection, and times are left out until the clock is in step with the room's.
- **Server passwords and room codes never go over the network.** Both are proven with SCRAM-SHA-256 (RFC 5802, RFC 7677) on the browser's WebCrypto: each login sends a proof that works only on that connection, and the server proves it knows the password and holds the room too. A room's code is made by the plugin creating the room; the server only gets a tag and keys derived from it. A server's password is kept for that server only, in the plugin's own storage (where other Stremio Enhanced plugins could read it): never in invites, logs, `StremioSyncDebug()`, the reconnect note or Stremio Enhanced's settings file (which is plain text next to the plugin). Password fields are masked and never filled back in.

## Threat model, in short

- **Nostr rooms:** the room code is the encryption key (NIP-44 with a key from HKDF-SHA256), so whoever has the code or an invite can join and read the room. Relays only see ciphertext, a random topic, per-room keys, event times and IP addresses. The host's plugin runs the room, so the other members see the host's room clock. Having the code doesn't make you host: every host is named by the one before, in a chain signed back to the key the code comes from, so a member can't take over the room or show newcomers a fake one. A malicious member could still disrupt playback within what the room's settings allow guests. With "Limits against floods" on (the default), the host's plugin admits only a few newcomers a minute once 10 have joined at once, and ignores a member sending more than 20 messages a second. One known gap: in a room that turned on "Remember the host" after others had joined, a former member can show newcomers a room they run while the host is away, until the host answers them.
- **Server rooms:** encrypted in transit up to the server operator's TLS front, not end to end; the server sees names and titles in the clear, so its operator must be trusted. The server's own privacy model is in its [SECURITY.md](https://github.com/t6fb3m59/stremiosync-server/blob/main/SECURITY.md).
- The plugin refuses unencrypted connections to anything but localhost.
- Source fingerprints are HMAC-SHA256 keyed with the room code over the torrent hash, OpenSubtitles hash, or filename and size (64 bits). Someone with the room code can check a guess of which torrent the host plays; nobody else can, a server's operator included (the server never has the code).
- A member's server `id` is a secret: other members only ever see a hash of it, so they can't take over someone's slot or role as host.
