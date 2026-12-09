# Contributing

Issues and PRs are welcome.

- **The plugin** is one plain-JS file loaded by Stremio Enhanced, built from `src/` (one file per part, in the order `build.mjs` lists) and `assets/` (the logos, `invite-lines.json`: the invite lines, and `notice-videos.json`: add-ons' notice videos, one entry per file with at least its `sha256`, `seconds` and `bytes`, added from reports; the build takes only what the plugin uses). After `npm ci` once, `node build.mjs` joins and minifies it into `dist/StremioSync.plugin.js` with esbuild, which also bundles in the libraries `src/imports.js` names (nostr-tools): the same file on every system, header as written. Security code comes from libraries (WebCrypto, nostr-tools), never written by hand. The built file isn't kept in the repository; releases attach it. Its UI lives in a shadow root so Stremio's CSS can't leak in. In a room it takes Stremio's player commands through Stremio's own player controller; outside a room, and wherever the room doesn't need otherwise, Stremio must behave exactly as without the plugin.
- Build and check it with `node build.mjs && node --check dist/StremioSync.plugin.js` before sending a change.
- **Changing the wire format?** Bump the protocol version (`PROTO` in the plugin, `PROTO_VERSION` in the [server](https://github.com/t6fb3m59/stremiosync-server)), update [docs/protocol.md](docs/protocol.md), and change the server to match.
- Never send stream links or add-on addresses anywhere: with debrid, they contain the account's API key.

Test your change on a real Stremio Enhanced install: with the built-in player and the built-in mpv, in a Nostr room and a server room.

By contributing, you agree that your contributions are licensed under the [GNU AGPL v3 or later](LICENSE), like the rest of the project.
