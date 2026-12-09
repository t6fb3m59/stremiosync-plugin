# Protocol (v3)

This is the wire protocol of StremioSync rooms, version 3. It is implemented by the plugin (this repository), and by the [StremioSync server](https://github.com/t6fb3m59/stremiosync-server) (`src/hub/`); changes go into both, with the version bumped.

Transport: WebSocket at `/ws` on the server (`wss://` through a TLS proxy). Text frames, one JSON object each, at most 64 KiB. Browser connections are accepted only from Stremio's origins (`STREMIOSYNC_ORIGINS` adds more). Messages are typed: unknown fields are ignored, missing ones take their defaults, a field of the wrong type drops the message, and an unknown `t` is ignored. By default a connection may send a burst of 60 messages, then 20 a second (`STREMIOSYNC_MAX_MESSAGES`); one that sends faster is closed (the plugin sends about one a second). At most 256 connections may be waiting to send their `hello` at once; more are closed.

All times are **milliseconds**, fractional values accepted. Room times (`at`, `srv`, `r`, `s`) are on the server's clock: a monotonic clock anchored to its system time at start. Clients keep their own times on a monotonic clock and convert with the offset their clock checks give (see Timekeeping).

## Client → server

| `t` | Fields | Notes |
|---|---|---|
| `hello` | `v` (3; anything else is refused with `error` `version`), `name, avatar?, id, auth?`, then `room, roomAuth` (joining) **or** `create: true, roomKeys, mode, pauseWhen?, wait?, maxDiff?` | Sent after the server's `hi`, within 8 s of connecting. On a server, `room` is the room's tag and `roomAuth` proves its code; a new room's `roomKeys` are `{tag, stored, server}` (see Room codes). `id`: a secret 8–64 char string; a reconnect with the same `id` takes back the slot. The plugin sends a different one for every server and room (see Identity), so a server can't link someone's rooms. Member ids in `welcome.you`, `room` and `promote` are public ids derived from it. `auth: {nonce, proof}`: proof of the server password when `hi` asked for one (see Server passwords); without it, a server with a password answers `error` `password`. `mode`: `"shared"` or `"host"`. `avatar`: which of Stremio's own profile pictures the member's Stremio shows: `0`–`11` (built-in avatar `https://www.stremio.com/images/avatars/avatar-N.png`), `"default"` (signed in without a picture) or `"anonymous"` (signed out); anything else is ignored, and picture URLs are never accepted. |
| `ping` | `c` | A clock check, answered at once with `pong`. Sent in bursts (8, 150 ms apart) on connecting, reconnecting, waking from sleep and on a new Nostr host; statuses carry the steady ones. |
| `status` | `key, inPlayer, paused, buf, pos, at, dur, rdy?, pick?, cant?, follow?, c?, d?, sl?` | Every second (every 2 s in Nostr rooms), and at once when the player has loaded a held position. It is also the heartbeat: a member silent for 3 s is offline. `pos` at `at`, as precisely as the player can tell. `buf`: loading (playing or paused). `dur`: the title's length in seconds (0 = unknown), so finishing it isn't counted as dropping out. `rdy`: the `seq` of the room state the player is loaded and in place for: within 1 s of the room, or, if it was in place before a pause, play or speed change, behind by no more than the room's `maxDiff` (any amount with it off) or ahead by no more than 2 s past its catch-up setting. `pick: true`: on the way to the room's title or on its page, picking a source. `cant: true`: none of this member's add-ons can show the room's title, so they won't follow; never waited for. `follow: true`: this member opens whatever the host plays, so a new title waits for them until they've loaded it, report `cant`, or stop following. `c`: a clock check (answered with `pong`). `d`: how long the room's messages take to reach this member (ms: half the best round trip plus twice the jitter), used to schedule starts. `sl`: how long this member's player takes to apply a new speed (ms, as the plugin last measured it), used to schedule speed changes. |
| `play` / `pause` / `seek` | `pos` (s), `at`, `rate` | Needs control permission, otherwise `denied` plus `state` (`revert`). A `play` is scheduled (see Scheduled starts): its `at` is set by the server. For `play` and `pause` the plugin sends the room's own position, not its player's, so they never move the room; only `seek` does. |
| `rate` | `rate` | Needs control permission. The room's speed (0.25–4). Paused, it just changes. Playing, it's scheduled (see Scheduled speed changes): the room runs at the old speed until the server's `at`, then at the new one. `pos` and `at`, if sent, are ignored. |
| `media` | `key, title, src?, pos, paused, at` | From the host: sets the room media and resets the state. From others: reports what they're on. `key`: `<type>/<id>/<videoId>` as in Stremio's address, or `stream:<fingerprint>` for a stream with no catalogue entry; `""` = left the player. Never a stream or add-on address (with debrid, those carry the member's API key). `src` (host): up to 4 fingerprints of the file it plays (see below); a later `media` with the same `key` updates them. |
| `mode` | `mode` | Host only |
| `pauseWhen` | `pauseWhen`: `"off"`, `"host"` or `"anyone"` | Host only. Whose dropping out pauses the room (default `anyone`). Someone drops out when, after watching the room's title, they leave it, disconnect, or go silent for 3 s (6 s in Nostr rooms). People who never watched don't count, and neither does leaving in the last 10 s of the title. The room pauses at the position it had when that person was last heard from, unless someone changed playback since. |
| `wait` | `wait`: `true` / `false` | Host only. Room rule "wait for everyone to load" (default off), see below |
| `maxDiff` | `maxDiff`: seconds, `0` = off (at most 300) | Host only. Room rule "max time difference", see below |
| `go` | none | Needs control permission. Ends a hold: plays now, without whoever is still loading |
| `promote` | `id` | Host only |
| `profile` | `avatar, name?` | Your Stremio picture or profile name changed; the `room` view updates |
| `resync` | none | → `state` (`sync`) with the whole room view in it |
| `bye` | none | Leaving on purpose: the slot goes at once, instead of being kept for a reconnect (a host's hosting moves on at once too) |

`at` may be left out: the server then uses the moment it receives the message. The plugin leaves it out until its clock has been checked.

### Waiting for everyone to load (`wait`)

With the rule on, or with just one member in the room (who is then waited for alone, so their own loading never leaves them behind), whenever the room is told to play somewhere its players may not have loaded yet, it *holds*: the state is paused at that position with `hold: true`, and `room.waiting` lists who it waits for. That happens on a new title (everyone in a player or with `follow`: they follow the host there), a skip while playing or held (everyone watching), a play where someone isn't there yet, and someone opening the title mid-play (waited for until they send `rdy`, whatever their first status says). Whatever the rule, a play from a pause holds the same way for anyone watching who hasn't loaded that spot yet (say, after a skip while paused). A play where the room already was doesn't wait for anyone whose last status, sent since the room's last skip or new title, shows them at that spot (within a second, not loading), nor for whoever pressed play. Members picking a source on the title's page (`pick`) are waited for too; members who can't open the title (`cant`) never are. Each member's player reports `rdy` = the hold's `seq` once it has loaded there; when nobody is left, or after 30 s (5 minutes while someone is still picking), the room plays from the held position (`resume`, a scheduled start). A `pause` ends the hold, a `seek` moves it, a `play` or `go` starts it.

### Max time difference (`maxDiff`)

With more than one member in the room (alone it never waits), when a status shows someone watching more than `maxDiff` seconds behind the room (statuses taken less than 1.5 s after the room's last change aren't judged, nor anyone's once the room is within 10 s of the end of their title, by its `dur`: a finished player may report 0), the room holds where it is with `catchup: true`, waiting for everyone that far behind. They keep playing (faster) up to the held `pos`, stop there and report `rdy`; when nobody is left, everyone plays on from `pos` (`resume`). There's no time limit. `go` or `play` during it goes on without them: they're `excused` (not waited for again) until a status shows them back within `maxDiff`, or a `pause`, `seek` or new title re-aligns everyone.

### The host's file (`src`)

Each fingerprint is the first 8 bytes, as hex, of HMAC-SHA256 with the key `stremiosync/source/v1|<ROOM CODE>` (code in capitals) over one signal of the stream, taken from the stream Stremio encodes in the player address:

- `torrent|<infohash, lowercase>|<media key>`: a torrent stream's `infoHash`, or each 40-hex segment (at most two) of a `url`'s path, where debrid add-ons put the torrent's hash;
- `hash|<behaviorHints.videoHash, lowercase>`;
- `file|<behaviorHints.filename, lowercase>|<behaviorHints.videoSize>`.

Members compute the same for the sources on the title's page and look for any shared fingerprint. Links, add-on addresses and the signals themselves never leave the plugin.

## Server → client

| `t` | Fields |
|---|---|
| `hi` | `v, nonce, auth?: {salt, iter}`. The first message on every connection, before the client says anything: the protocol version, this connection's nonce for proofs, and, when the server has a password, what a password proof needs (see Server passwords). No `auth`: no password. |
| `welcome` | `you, room, v, srv, serverSig?, roomSig?, invite?`. `invite {text?, lines?}`: on a server that sets them (`STREMIOSYNC_INVITE_TEXT`, `STREMIOSYNC_INVITE_LINES`), what its invites say instead of the plugin's own: `text` before the link (empty: none), `lines` one of which goes after it (empty: none). Each at most 100 characters, at most 1,000 lines; a missing part keeps the plugin's. `room`: on a server, the room's tag (it never has the code); in a Nostr room, the code. `serverSig`: on a server with a password, its proof that it knows the password too. `roomSig`: after a join, its proof that it holds the room's keys. The client checks both and leaves if one is wrong |
| `state` | `state {paused, pos, at, rate, prev?, seq, hold?, catchup?}, action, by, byId?, srv, waiting?, room?`. `by` is the member's name, `byId` their id (names aren't unique: a client tells its own changes by `byId`). `action`: `sync`, `revert`, `play`, `pause`, `seek`, `rate`, `media`, `away` (`by` dropped out and `pauseWhen` paused the room), `wait` (`by` opened the title mid-play; the room holds for them), `catchup` (`by` fell further behind than `maxDiff`) or `resume` (a hold ended). `prev`: a speed change still to come: the speed until `at` (playing, the room is at `pos − (at − now) × prev` before `at`). `waiting`: who a hold waits for. `room`: the room view, when it changed at the same moment (a `sync` always has it) |
| `room` | `rv, code, mode, pauseWhen, wait, maxDiff, excused [ids], waiting [ids], hostId, media {key, title, src}, members [{id, name, host, inPlayer, pick, cant, paused, buf, same, drift?, avatar?}]`. Sent only when something in it changed; `rv` numbers the versions. On a server, `code` is the room's tag. `drift` is rounded as the panel shows it: under 0.15 s is `0`, otherwise tenths |
| `pong` | `c, r, s`: `c` as sent, `r` when the server received it, `s` when it sent the answer |
| `denied` | `msg` |
| `error` | `code` (`password`, `noroom`, `full`, `version`, `busy`), `msg`; the connection then closes. `password`: no proof, or a wrong one. `noroom`: no such room, or a wrong proof of its code (the same answer for both). `taken`: a new room's tag is already in use (the client makes another code). `version`: the `hello` had another protocol `v` (plugin and server are from different releases). `busy`: too many wrong passwords (10 per address, then one every 3 s) or wrong room codes (20 per address, then one a second) were tried lately, so those checks pause for that address, or, if the server sets a limit for the whole server, for everyone joining; try again later. Members coming back to their own room, and a `hello` for room `""`, aren't counted or held up |
| `restart` | (none) | The server is shutting down with its rooms saved (`STREMIOSYNC_STATE_FILE`) and will be back shortly; the connection then closes. Reconnect with the same `id` and room code: the room, its state and every member's slot are kept for 60 s after the server is back. The plugin retries about once a second for a minute and shows that the server is restarting |

## Presence

A member who sends nothing for 3 s is offline: if watching, they drop out (see `pauseWhen`), and their connection is closed. A connection that closes keeps its slot for 3 s after the member was last heard from, so a quick reconnect takes it back unnoticed; then the slot goes. Hosting moves to the longest-present member 20 s after the host is gone (at once after `bye`). Clients reconnect when nothing has come from the server for 3 s (it answers every status), on network changes, and after a closed connection: once at once, then backing off (1, 2, 4 … 10 s, ±20 %). An empty room closes after 10 minutes.

## Timekeeping

- **Clock checks** are NTP exchanges: the client's send time `c`, the room's receive and send times `r` and `s`, and the client's receive time. Offset = ((r − c) + (s − t3)) / 2, delay = (t3 − c) − (s − r): time the room held an answer is taken out exactly.
- The plugin keeps the last 64 checks, trusts only those whose delay is near the smallest seen (NTP's selection, judged against the measured jitter), fits a line through them over 20 s or more to follow clock drift, and moves its offset at most 5 ms per second (stepping only when it is more than 50 ms off).
- `c` is the plugin's monotonic time plus a random shift, new for every connection and clock reset; the answer carries it back and the shift is taken off locally. So `c` says nothing about the member's system clock.
- **Scheduled starts:** a `play` (and a hold's `resume`) is set to start at `at` = now + the slowest watching member's `d` + 30 ms, at most 300 ms ahead (at once with fewer than two watching). Until then the state stays at `pos`. Every player, the one who pressed play included, waits paused and starts at that moment on its own clock: at `pos`, or at its own frame if it was in place before the pause (pauses and plays never move anyone).
- **Closing gaps at pauses and plays:** a player in place uses these moments to close its gap to the room, by up to 0.5 s each, never by a seek. Behind when the room pauses (at the pause's `at`), it plays on until it reaches the room's `pos` or has made up 0.5 s, then pauses. When the room plays, a player ahead starts up to 0.5 s later, and one behind starts up to 0.5 s earlier, though never before the play reaches it. A pause that reaches a player late, or a player slow to stop, is made up the same way. Under 0.05 s nothing is shifted. What's left after a start is closed by speed (1.1× or 0.9×, down to 0.03 s, for up to 30 s); after that, gaps within the player's catch-up setting (1 s by default) are left alone.
- **Scheduled speed changes:** a `rate` while playing is set to happen at `at` = now + the slowest watching member's `d` + `sl` + 30 ms, at most 500 ms ahead (at once with fewer than two watching). The state's `pos` is where the room will be then at the old speed, and `prev` that old speed. Every player, the one who changed it included, keeps the old speed until `at` minus its own `sl`, so its player actually changes at `at`. Another `rate` before then replaces it; a `rate` while a start is still to come (`at` ahead, no `prev`) just changes the speed it starts at; a `pause`, `seek` or hold ends it. The plugin measures `sl` after each speed change the room makes: how far its player got in about a second, against what the old and new speeds would give.

## Identity

The `id` in `hello` is per server and room: HMAC-SHA256, keyed with a secret seed that never leaves the plugin, over `stremiosync/server-slot/v1|<server URL, lowercase, no trailing slash>|<ROOM CODE>`, first 16 bytes as hex. Creating a room (its code isn't known yet), it is random, and kept for the session's reconnects. Either way, the same person's rooms can't be linked by it.

## Invites

An invite is a token of letters and digits. It carries no server password.

**Token.** One number, written in base62 (`0-9A-Z a-z`, most significant first), built as `kind + 8 × (code + 31^16 × address)`:

- `kind` (0–7): `0` a Nostr room on the public relays `wss://nostr.mom`, `wss://nos.lol`, `wss://relay.snort.social`, `wss://relay.ditto.pub`, `wss://yabu.me` (fixed: kind 0 keeps meaning this list if the plugin's defaults change); `1` a Nostr room on its own relays; `2` a server at `wss://`; `3` a server at `ws://` (localhost only). `4`–`7` are unused and read as no invite.
- `code`: the 16-character room code, as base-31 digits over `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, first character least significant.
- `address`: empty for kind 0, otherwise the text after `wss://` or `ws://` (a server's `/ws` path left out; for kind 1 the relays joined by a separator), in bijective base 41 over `abcdefghijklmnopqrstuvwxyz0123456789.-:/` plus the separator (digits 1–41), first character least significant, so its length needs no field.

On the public relays a token is at most 14 characters. An address with other characters (capitals in a path, a query) gets an old-style invite instead: `ss1.` followed by base64url of JSON, `{"s": "<server wss:// URL>", "c": "<room code>"}` for a server room or `{"c": "<16-char room code>", "r": ["<relay wss:// URL>", …]}` for a Nostr room. The plugin also never makes a token shorter than 10 characters, or one that reads as a room code (16 characters from the room code alphabet, in any case); those get the old form too.

**Links.** Copy invite puts `Join my Stremio watch party: [<invite>](<link>)` on the clipboard, and on a second line a line picked at random per room (off with the "Fun line in invites" setting; a server can set its own text and lines, see `welcome`), where the link is `https://t6fb3m59.github.io/stremiosync/#<invite>`. Apps that render Markdown (Discord, Reddit, Element) show the invite as the link's text, and apps that take rich text get the same as HTML; either way the invite can be pasted into Join on its own, without opening the link. That page (repo `t6fb3m59/stremiosync`) opens `stremio:///?ss=<invite>`, which Stremio routes to `#/?ss=<invite>`; the plugin joins from there without asking, and clears the address. Browsers never send the part after `#`, so the invite never leaves the device: GitHub only sees that someone opened the page.

**Reading.** The plugin takes an `ss1.` invite anywhere in the text (regex `ss1\.[A-Za-z0-9_-]+`), then a token after `stremiosync/#` or `?ss=`/`&ss=`. A token on its own counts only as the whole text, and when typing into the Invite field only when pasted, since typing a room code passes through valid tokens.

## HTTP

`GET /` → a one-line status text. `GET /health` → `{"app":"stremiosync","version":…,"password":true|false,"rooms":N}`: `password` says whether joining needs the server password.

## Server passwords

SCRAM-SHA-256 ([RFC 5802](https://www.rfc-editor.org/rfc/rfc5802), [RFC 7677](https://www.rfc-editor.org/rfc/rfc7677)), carried in `hi`, `hello` and `welcome`. The password never goes over the wire, and a proof only works on the connection it was made for.

- `SaltedPassword = PBKDF2-HMAC-SHA256(SASLprep(password), salt, iterations)`, 32 bytes, UTF-8. SASLprep ([RFC 4013](https://www.rfc-editor.org/rfc/rfc4013)) makes the same password typed in another Unicode form match: the server applies all of it and won't start with a password it prohibits; the plugin applies its mapping and NFKC, which gives the same bytes for any password the server accepts. The server picks a random 16-byte salt on every start and uses 600,000 iterations; `hi` says which.
- `ClientKey = HMAC(SaltedPassword, "Client Key")`, `ServerKey = HMAC(SaltedPassword, "Server Key")`, `StoredKey = SHA-256(ClientKey)`. The plugin keeps the password, and `ClientKey` and `ServerKey` for the salt the server last used, so it derives them again only after a server restart.
- `AuthMessage` is RFC 5802's, without channel binding, for the username `server`: `"n=server,r=" + cnonce + ",r=" + cnonce + snonce + ",s=" + salt + ",i=" + iterations + ",c=biws,r=" + cnonce + snonce`, where `snonce` is `hi.nonce`, `cnonce` is `hello.auth.nonce` and `salt` is standard base64 with padding. The messages aren't sent as such (the server's nonce comes first, in `hi`); both sides put this together. The server's nonce is new on every connection; the client's is random, 8–64 printable ASCII characters without commas.
- `hello.auth.proof = ClientKey XOR HMAC(StoredKey, AuthMessage)`. The server recovers `ClientKey` from it and checks `SHA-256(ClientKey) == StoredKey` in constant time.
- `welcome.serverSig = HMAC(ServerKey, AuthMessage)`.

Everything on the wire is base64url without padding. The plugin refuses a `hi` with a nonce that isn't 16–64 printable ASCII characters without commas, or an `auth` with fewer than 100,000 or more than 10,000,000 iterations or a salt under 16 bytes, and then sends nothing (too few rounds would make its keys cheap to crack; too many would freeze Stremio). Every wrong proof counts against the guess limits (see `busy`); a `hello` without a proof doesn't. The plugin's Servers settings check a password with a `hello` for room `""`: `error` `noroom` means it was accepted.

Test vector (`password` `pw`, salt the bytes of `protocol-salt-01`, 1000 iterations, server nonce `server-nonce-1`, client nonce `client-nonce-1`): `ClientKey` `i9G5-2f3pfIRR4tcuuTXNP-KvnlOw_ExkaeMDb_Na5I`, `ServerKey` `4TyMfnQBwKxxNtrQREL7UVKk6WyXRoGodFLbzzr8oYQ`, `AuthMessage` `n=server,r=client-nonce-1,r=client-nonce-1server-nonce-1,s=cHJvdG9jb2wtc2FsdC0wMQ==,i=1000,c=biws,r=client-nonce-1server-nonce-1`, `proof` `BOPv39C00MaXFRt44bn9nI7ymvRD8W8tsqdUEwzAZsY`, `serverSig` `6ecScyqb7Qcjj4w0O0wWnhplitt8HvcSzhcUfC0NvNk`. With RFC 7677's username, nonces, salt, 4096 iterations and password `pencil`, the same steps give RFC 7677's proof and signature. SASLprep: password `pa\u00ADss\u00A0w\u2168rd\u200B!` becomes `pass wIXrd !`; with the salt and iterations above, its `ClientKey` is `IBwvtLBT2zAwcmFSiBYZaCwI8BJZdBQRrrzo-BvG4f4`.

## Room codes

On a server, a room's code never leaves the plugin: it works like a password for that room, with the same SCRAM recipe. The plugin creating a room makes the code (16 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, as in Nostr rooms) and sends only what's derived from it.

- `tag = HMAC(code, "stremiosync room tag")`, `SaltedPassword = PBKDF2-HMAC-SHA256(code, tag, 4096)`: the tag is the salt, and the code is random and long, so RFC 7677's minimum of rounds is enough. The code is ASCII, uppercase, without dashes.
- `ClientKey = HMAC(SaltedPassword, "Client Key")`, `ServerKey = HMAC(SaltedPassword, "Server Key")`, `StoredKey = SHA-256(ClientKey)`.
- Creating: `roomKeys: {tag, stored: StoredKey, server: ServerKey}`. Someone who saw these still can't join: joining takes `ClientKey`.
- Joining: `room: tag`, `roomAuth: {nonce, proof}` with the `AuthMessage` above for the username `room`, the tag as salt and 4096 iterations, and `proof = ClientKey XOR HMAC(StoredKey, AuthMessage)`; `welcome.roomSig = HMAC(ServerKey, AuthMessage)`.

Wrong codes count against the guess limits (`busy`); members coming back to their own slot, and a `hello` for room `""`, aren't counted. Test vector (code `ABCDEFGHJKMNPQRS`, server nonce `server-nonce-1`, client nonce `client-nonce-1`): `tag` `Lsv5Yeb_L6kZHf0nb19RfGq_Etz4W2glZNzYZFzgloA`, `StoredKey` `SNOYNU1PtcEoCjpJ0XLxgZtH6TX2V1ErPbaQvJsPaaM`, `ServerKey` `Vgaho_bFGLnwrjFf1bZQ5tPtzPA62gkYGmvwI-nHuUY`, `proof` `d_kvBeFY8Sw99x9NymRxLriHJewwZ_CsSnT2T60jg4c`, `roomSig` `htbowNJujOvjUKBaFlfRNQMOk6rWVADqamQlfzG8-JE`.

## Nostr rooms

The same messages as above, carried over Nostr instead of a WebSocket to a server. The host's plugin acts as the server, with its own monotonic clock as the room's clock.

- **Event:** kind `20690`, tags `[["t", <topic>]]`, signed as Nostr requires ([NIP-01](https://github.com/nostr-protocol/nips/blob/master/01.md); events with a bad signature are dropped), `content` = a JSON envelope encrypted with [NIP-44](https://github.com/nostr-protocol/nips/blob/master/44.md) version 2, with the room's key as the conversation key. Subscribe with `{"kinds":[20690], "#t":[<topic>], "since": <now - 300>}`. Events created more than 5 minutes ago are dropped, so recorded ones can't be played back later; there is no limit ahead, since a replay can't be dated later than it was signed. The window is wide because members' clocks can be apart (relays add their own limits: strfry drops these events after 60 s, and most relays refuse ones dated over 15 minutes ahead).
- **Keys:** from the room code (ASCII, no dashes) with HKDF-SHA256, salt `stremiosync/nostr/v2`: info `encryption` → the 32-byte room key, info `topic` → 16 bytes, hex = the topic. Member signing key: HKDF over a private 32-byte seed, info `member:<topic>`.
- **Envelope:** `{"k":"c","m":<client message>}` from members to the host; `{"k":"h","e":<epoch>,"to":<pubkey>?,"m":<server message>}` from the host (`to` = only for that member).
- **Identity:** a member's id (in `welcome.you`, `room.members[].id`, `hostId`, `promote`) is their Nostr public key for that room. `hello` has no `id` or `passKey`.
- **Statuses** go every 2 s; a member silent for 6 s is offline, and gone after 12 s.
- **No `pong`:** clock checks (`ping`, a status's `c`) are answered in the host's next beat.
- **`beat {seq, rv, room?, clk?, s}`**, every 2 s, always: the room state's `seq` and view version `rv` (so a missed message is noticed), `room`: the view's changes caused by statuses since the last beat (a delta; changes from something someone did go out at once as their own `room` or with a `state`), and `clk {<member id>: [[c, r], …]}`, the answers to each member's clock checks since the last beat (at most 8 each), sent at `s`.
- **Room views are deltas:** after the first, a `room` message has `delta: 1`, its `rv`, the fields that changed, `members` = only the entries that changed, `gone` = ids that left, and `order` = the member ids in order when that changed. A `sync` (on `hello` or `resync`) has the whole view. A member missing a version waits up to 2 s for it (relays don't keep order), then sends `resync`, and again every 3 s until it arrives; a beat whose `rv` is ahead of theirs starts the same wait.
- **Other host-only messages:** `rejoin` (the host doesn't know you: send `hello` again); `handoff` (you are the host now: take over with epoch + 1).
- **Hosts:** a host heard from by nobody for 6 s is replaced by the longest-present member, then the next one 2 s later, and so on. Accept host messages from the highest epoch; at equal epochs the lower pubkey wins.
