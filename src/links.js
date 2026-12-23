    // --- server link
    // wss:// only, except for localhost
    function serverURL(input) {
        let s = String(input || "").trim();
        if (!s) return { err: "Enter your server's public IP or domain, e.g. 203.0.113.7" };
        if (!/^[a-z]+:\/\//i.test(s)) s = "wss://" + s;
        let u;
        try { u = new URL(s); } catch (e) { return { err: "That doesn't look like an address" }; }
        if (u.protocol === "https:") u.protocol = "wss:";
        if (u.protocol === "http:") u.protocol = "ws:";
        const local = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(u.hostname);
        if (u.protocol === "ws:" && !local) return { err: "Stremio only allows encrypted connections: use wss:// (your server needs an HTTPS certificate, see the setup guide)" };
        if (u.protocol !== "wss:" && u.protocol !== "ws:") return { err: "Use a wss:// address" };
        if (u.pathname === "/" || u.pathname === "") u.pathname = "/ws";
        return { url: u.toString(), label: u.host };
    }

    // old invite: "ss1." + base64url of {s, c} (server) or {c, r} (Nostr); still read, and made when a token can't hold the address
    const b64url = (str) => btoa(unescape(encodeURIComponent(str))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    const unb64url = (b) => decodeURIComponent(escape(atob(b.replace(/-/g, "+").replace(/_/g, "/"))));
    const NOSTR_LABEL = "public Nostr relays";
    const legacyInvite = (sess, code) => "ss1." + b64url(JSON.stringify(sess.nostr ? { c: code, r: sess.relays } : { s: sess.url, c: code }));

    // invite token: kind, room code and address as one number in base62, see docs/protocol.md
    const Token = (function () {
        const B62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
        const CODE = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
        const CH = "abcdefghijklmnopqrstuvwxyz0123456789.-:/", SEP = CH.length, BASE = BigInt(SEP + 1);
        // kind 0 always means this list, whatever the defaults become
        const RELAYS_V1 = ["wss://nostr.mom", "wss://nos.lol", "wss://relay.snort.social", "wss://relay.ditto.pub", "wss://yabu.me"];
        const KINDS = 8n, PUBLIC = 0n, RELAYS = 1n, WSS = 2n, WS = 3n;
        const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
        function pack(sess, code) {
            if (code.length !== 16 || ![...code].every((c) => CODE.includes(c))) return null;
            let kind, str;
            if (sess.nostr) {
                if (sameSet(sess.relays, RELAYS_V1)) { kind = PUBLIC; str = ""; }
                else {
                    if (!sess.relays.length || !sess.relays.every((r) => r.startsWith("wss://"))) return null;
                    kind = RELAYS; str = sess.relays.map((r) => r.slice(6)).join("\n");
                }
            } else {
                const m = /^(wss?):\/\/(.+)$/.exec(sess.url);
                if (!m) return null;
                kind = m[1] === "ws" ? WS : WSS; str = m[2].replace(/^([^/]+)\/ws$/, "$1");
            }
            let n = 0n;
            // bijective digits, so the length needs no field
            for (const ch of [...str].reverse()) {
                const d = ch === "\n" ? SEP : CH.indexOf(ch);
                if (d < 0) return null;
                n = n * BASE + BigInt(d + 1);
            }
            for (const ch of [...code].reverse()) n = n * 31n + BigInt(CODE.indexOf(ch));
            n = n * KINDS + kind;
            let out = "";
            do { out = B62[Number(n % 62n)] + out; n /= 62n; } while (n > 0n);
            // too short reads as a word; one that reads as a room code would join the wrong way
            return out.length < 10 || (out.length === 16 && [...out.toUpperCase()].every((c) => CODE.includes(c))) ? null : out;
        }
        function unpack(t) {
            if (!/^[1-9A-Za-z][0-9A-Za-z]{9,400}$/.test(t)) return null;
            let n = 0n;
            for (const ch of t) n = n * 62n + BigInt(B62.indexOf(ch));
            const kind = n % KINDS; n /= KINDS;
            let code = "";
            for (let i = 0; i < 16; i++) { code += CODE[Number(n % 31n)]; n /= 31n; }
            let str = "";
            while (n > 0n) { n -= 1n; const d = Number(n % BASE); str += d === SEP ? "\n" : CH[d]; n /= BASE; }
            if (kind === PUBLIC) return str ? null : nostrSession(code, RELAYS_V1);
            if (!str) return null;
            if (kind === RELAYS) {
                const relays = str.split("\n").map((h) => "wss://" + h);
                return relays.every((r) => relayURL(r).url === r) ? nostrSession(code, relays) : null;
            }
            if (kind !== WSS && kind !== WS) return null;
            const u = serverURL((kind === WS ? "ws://" : "wss://") + str);
            return u.err ? null : { url: u.url, label: u.label, code };
        }
        return { pack, unpack, RELAYS_V1 };
    })();
    // invite links open this page, which hands the token to Stremio; the part after # never reaches the server
    const INVITE_PAGE = "https://stremiosync.logkar.xyz/#";
    const INVITE_TEXT = "Join my Stremio watch party:";
    const INVITE_LINES = INCLUDE_JSON("assets/invite-lines.json");
    // a server's own invite text and lines; anything missing or not text keeps ours
    function inviteFrom(o) {
        if (!o || typeof o !== "object") return null;
        const cut = (x) => String(x).trim().slice(0, 100);
        return {
            text: typeof o.text === "string" ? cut(o.text) : null,
            lines: Array.isArray(o.lines) ? o.lines.filter((l) => typeof l === "string").map(cut).filter(Boolean).slice(0, 1000) : null,
        };
    }
    // the text before the link and the line after it, either possibly empty
    function inviteMessage(sess) {
        const own = sess.invite || {};
        const text = own.text != null ? own.text : INVITE_TEXT, lines = own.lines || INVITE_LINES;
        if (sess.line === undefined) sess.line = lines.length ? lines[Math.floor(Math.random() * lines.length)] : "";
        return { text, line: settings.inviteLine === false ? "" : sess.line };
    }
    const makeInvite = (sess, code) => Token.pack(sess, code) || legacyInvite(sess, code);
    const hostOf = (u) => { try { return new URL(u).host; } catch (e) { return String(u); } };
    // the relay that delivers first most often
    function relayNow(sess) {
        const st = nl && S.session === sess ? nl.relayStatus() : null;
        const primary = st && st.primary ? hostOf(st.primary) : null;
        const up = st ? st.up.map(hostOf) : [];
        const down = (sess.relays || []).map(hostOf).filter((h) => !up.includes(h));
        const tip = "Messages also go to the other connected relays, so the room carries on if one goes down."
            + (up.length ? "\nConnected: " + up.join(", ") : "")
            + (down.length ? "\nNot connected: " + down.join(", ") : "")
            + "\nEverything is end-to-end encrypted with the room code: relays see that someone is using them, but not names, titles or what you do. The host's Stremio runs the room.";
        const kind = st && st.primary && Nostr.DEFAULT_RELAYS.includes(st.primary) ? "public Nostr relay" : "Nostr relay";
        return { primary, kind, tip };
    }
    function relaysLabel(relays) {
        const def = Nostr.DEFAULT_RELAYS;
        if (relays.length === def.length && relays.every((r) => def.includes(r))) return NOSTR_LABEL;
        return relays.length === 1 ? new URL(relays[0]).host : relays.length + " Nostr relays";
    }
    function nostrSession(code, relays) {
        const r = (relays || []).filter((u) => Nostr.validRelay(u)).slice(0, 6);
        const list = r.length ? r : Nostr.DEFAULT_RELAYS.slice();
        return { nostr: true, relays: list, label: relaysLabel(list), code };
    }

    // Server setting: empty (public relays), a StremioSync server, or relay URLs
    function relayURL(input) {
        let s = String(input || "").trim();
        if (!/^[a-z]+:\/\//i.test(s)) s = "wss://" + s;
        let u;
        try { u = new URL(s); } catch (e) { return { err: "“" + input + "” doesn't look like an address" }; }
        if (u.protocol === "https:") u.protocol = "wss:";
        if (u.protocol !== "wss:") return { err: "Nostr relays need a wss:// address" };
        const url = u.toString().replace(/\/$/, "");
        return Nostr.validRelay(url) ? { url, label: u.host } : { err: "“" + input + "” isn't a usable relay address" };
    }
    function probeTimeout(ms) { const c = new AbortController(); setTimeout(() => c.abort(), ms); return c.signal; }
    async function isStremioSyncServer(wsUrl) {
        try {
            const base = wsUrl.replace(/^ws/, "http").replace(/\/ws$/, "");
            const r = await fetch(base + "/health", { cache: "no-store", signal: probeTimeout(5000) });
            return r.ok && (await r.json()).app === "stremiosync";
        } catch (e) { return false; }
    }
    function isNostrRelay(url) {
        return new Promise((done) => {
            let ws, settled = false;
            const finish = (ok) => { if (settled) return; settled = true; clearTimeout(t); try { ws.close(); } catch (e) { /* ignore */ } done(ok); };
            const t = setTimeout(() => finish(false), 5000);
            try { ws = new WebSocket(url); } catch (e) { finish(false); return; }
            ws.onopen = () => ws.send(JSON.stringify(["REQ", "stremiosync-probe", { kinds: [20690], limit: 1 }]));
            ws.onmessage = (m) => {
                let a; try { a = JSON.parse(m.data); } catch (e) { finish(false); return; }
                finish(Array.isArray(a) && /^(EOSE|EVENT|NOTICE|CLOSED|AUTH|OK)$/.test(a[0]));
            };
            ws.onerror = ws.onclose = () => finish(false);
        });
    }
    const targets = new Map(); // failures are retried after 30 s
    const probing = new Map();
    const knownTarget = (raw) => { const c = targets.get(raw); return c && (!c.res.err || Date.now() - c.at < 30000) ? c.res : null; };
    function resolveTarget(input) {
        const raw = String(input || "").trim();
        if (!raw) return Promise.resolve(nostrSession(""));
        const known = knownTarget(raw);
        if (known) return Promise.resolve(known);
        if (probing.has(raw)) return probing.get(raw);
        const p = (async () => {
            const parts = raw.split(/[\s,]+/).filter(Boolean);
            let res;
            if (parts.length > 1) {
                const relays = parts.map(relayURL), bad = relays.find((r) => r.err);
                if (bad) res = { err: bad.err };
                else {
                    const ok = await Promise.all(relays.map((r) => isNostrRelay(r.url)));
                    res = ok.some(Boolean) ? nostrSession("", relays.map((r) => r.url))
                        : { err: "None of these answer as Nostr relays: " + relays.map((r) => r.label).join(", ") };
                }
            } else {
                const srv = serverURL(raw), rel = relayURL(raw);
                const [isSrv, isRel] = await Promise.all([srv.err ? false : isStremioSyncServer(srv.url), rel.err ? false : isNostrRelay(rel.url)]);
                if (isSrv) res = srv;
                else if (isRel) res = nostrSession("", [rel.url]);
                else res = { err: srv.err || "Couldn't reach " + (srv.label || raw) + " as a StremioSync server or a Nostr relay. Check the address in the plugin's Server setting." };
            }
            targets.set(raw, { at: Date.now(), res });
            probing.delete(raw);
            return res;
        })();
        probing.set(raw, p);
        return p;
    }
    // the invite itself in pasted text (its token, or an old ss1. invite), without the message around it
    function inviteToken(text) {
        text = String(text || "");
        const m = /ss1\.[A-Za-z0-9_-]{8,}/.exec(text) || /stremiosync(?:\.logkar\.xyz)?\/#([A-Za-z0-9]+)|[?&]ss=([A-Za-z0-9]+)/.exec(text);
        return m ? m[1] || m[2] || m[0] : null;
    }
    // finds an invite in pasted text: a link, markdown, ?ss=, an old ss1. invite, or (bare) the token alone
    function readInvite(text, bare) {
        text = String(text || "");
        const m = /ss1\.([A-Za-z0-9_-]{8,})/.exec(text);
        if (!m) {
            const l = /stremiosync(?:\.logkar\.xyz)?\/#([A-Za-z0-9]+)|[?&]ss=([A-Za-z0-9]+)/.exec(text);
            const t = l ? l[1] || l[2] : bare && /^\s*[A-Za-z0-9]+\s*$/.test(text) ? text.trim() : null;
            return t ? Token.unpack(t) : null;
        }
        try {
            const o = JSON.parse(unb64url(m[1]));
            if (!o.s) {
                const code = Nostr.normCode(o.c);
                return Nostr.validCode(code) ? nostrSession(code, Array.isArray(o.r) ? o.r : []) : null;
            }
            const code = String(o.c || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
            const u = serverURL(o.s);
            return u.err || !code ? null : { url: u.url, label: u.label, code };
        } catch (e) { return null; }
    }

