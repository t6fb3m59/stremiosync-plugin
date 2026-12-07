# Contributing

Issues and PRs are welcome.

- **The plugin** (`StremioSync.plugin.js`) is one plain-JS file loaded by Stremio Enhanced, with no build step and no dependencies. Its UI lives in a shadow root so Stremio's CSS can't leak in. In a room it takes Stremio's player commands through Stremio's own player controller; outside a room, and wherever the room doesn't need otherwise, Stremio must behave exactly as without the plugin.
- Check the file with `node --check StremioSync.plugin.js` before sending a change.
- **Changing the wire format?** Bump the protocol version (`PROTO` in the plugin, `PROTO_VERSION` in the [server](https://github.com/t6fb3m59/stremiosync-server)), update [docs/protocol.md](docs/protocol.md), and change the server to match.
- Never send stream links or add-on addresses anywhere: with debrid, they contain the account's API key.

Please test on a real Stremio Enhanced install, with both the built-in player and the built-in mpv, and with a Nostr room and a server room, before tagging a release.

By contributing, you agree that your contributions are licensed under the [GNU AGPL v3 or later](LICENSE), like the rest of the project.
