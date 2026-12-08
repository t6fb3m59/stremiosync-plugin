/**
 * @name StremioSync
 * @description Watch Stremio together: create or join a room through public Nostr relays (end-to-end encrypted, nothing to set up) or on your own StremioSync server.
 * @updateUrl https://github.com/t6fb3m59/stremiosync-plugin/releases/latest/download/StremioSync.plugin.js
 * @version 0.0.0
 * @author LogicalKarma
 * @license AGPL-3.0-or-later
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 * Copyright (C) 2026 LogicalKarma and StremioSync contributors. Free software under the GNU Affero General Public
 * License, version 3 or (at your option) any later version; see LICENSE. No warranty.
 */
(function () {
    "use strict";
    if (window.__stremioSync) return; // already loaded
    window.__stremioSync = true;

    const STORE_KEY = "stremiosync:v1";
    const PROTO = 1;
    const log = (...a) => console.log("[StremioSync]", ...a);
    const timeline = [];
    const note = (...a) => { timeline.push(new Date().toISOString().slice(11, 23) + " " + a.join(" ")); if (timeline.length > 60) timeline.shift(); };

    // --- settings
    // your Stremio profile name until you type one (never read from the account)
    function defaultName() {
        return settings.profileName || "Guest-" + Math.floor(Math.random() * 9000 + 1000);
    }
    const settings = Object.assign({
        name: "", tab: "join", server: "", lastCode: "",
        servers: [], // [{addr}] as typed
        passwords: {}, // server URL -> its password
        passKeys: {}, // server URL -> keys for the salt it last used
        createMode: "shared", autoFollow: true, autoSource: true, leaveOnClose: true, idleLook: "transparent", pill: null,
        toasts: true, // errors always show
        hideCode: false, // for streaming
        inviteLine: true, // a random line after the invite's link
        dock: "bars", // "bars" or "floating"
        pauseWhen: "anyone", // "anyone", "host" or "off"
        waitAll: false,
        maxDiff: "5", // seconds; "0" = off
        showGap: "always", // "always", "catchup" or "never"
        catchupAt: "1", // seconds
        jumpBehind: "0" // seconds; "0" = never
    }, safeParse(localStorage.getItem(STORE_KEY)));
    if (settings.nameAuto === undefined) settings.nameAuto = true;
    if (!settings.name || (settings.nameAuto && settings.profileName)) settings.name = defaultName();
    if (!Array.isArray(settings.servers)) settings.servers = [];
    settings.servers = settings.servers.filter((x) => x && typeof x.addr === "string" && x.addr.trim());
    if (!settings.passwords || typeof settings.passwords !== "object") settings.passwords = {};
    if (!settings.passKeys || typeof settings.passKeys !== "object") settings.passKeys = {};
    for (const [u, k] of Object.entries(settings.passKeys)) if (!k || typeof k !== "object" || typeof k.ck !== "string") delete settings.passKeys[u];
    if (settings.server && !settings.servers.some((x) => x.addr === settings.server)) settings.servers.push({ addr: settings.server });
    // seed for the per-room keys; never leaves the plugin
    if (!/^[0-9a-f]{64}$/.test(settings.nostrSeed || "")) settings.nostrSeed = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    // only the avatar's number is shared, never a picture URL
    const AVATAR_URL = (n) => "https://www.stremio.com/images/avatars/avatar-" + n + ".png";
    // read from what Stremio shows, never from account data
    const CURRENT_AVATAR_SPOTS = [
        '[class*="trigger-avatar-"] img',
        '[class*="menu-button-container-"] img',
        '[class*="user-info-container-"] [class*="avatar-container-"] img',
        '[class*="profile-header-"] [class*="profile-avatar-"] img',
        '[class*="profile-row-selected-"] img',
    ].join(",");
    const STREMIO_PICTURE = /^https:\/\/web\.stremio\.com\/(?:[0-9a-f]{6,64}\/)?images\/(default_avatar|anonymous)\.png$/;
    function readAvatar() {
        for (const img of document.querySelectorAll(CURRENT_AVATAR_SPOTS)) {
            const src = img.getAttribute("src") || "";
            const m = /^https:\/\/www\.stremio\.com\/images\/avatars\/avatar-(\d{1,2})\.png$/.exec(src);
            if (m && +m[1] <= 11) return +m[1];
            const d = STREMIO_PICTURE.exec(src);
            if (d) return d[1] === "anonymous" ? "anonymous" : "default";
        }
        return null;
    }
    const stremioPictures = {
        default: "https://web.stremio.com/images/default_avatar.png",
        anonymous: "https://web.stremio.com/images/anonymous.png",
    };
    function readDefaultPicture() {
        for (const img of document.querySelectorAll('img[src*="/images/default_avatar.png"],img[src*="/images/anonymous.png"]')) {
            const src = img.getAttribute("src") || "", d = STREMIO_PICTURE.exec(src);
            if (d) stremioPictures[d[1] === "anonymous" ? "anonymous" : "default"] = src;
        }
    }
    function pictureFor(code) {
        if (Number.isInteger(code) && code >= 0 && code <= 11) return AVATAR_URL(code);
        return code === "anonymous" ? stremioPictures.anonymous : stremioPictures.default;
    }
    // the profile name from Stremio's menu (emails are skipped)
    const PROFILE_NAME_SPOTS = '[class*="account-row"] [class*="text-"] > [class*="title-"], [class*="user-info"] [class*="email-label"]';
    const nameSeen = { name: null, at: 0, spot: "", skipped: [] };
    function readProfileName() {
        const skipped = [];
        let found = null;
        for (const el of document.querySelectorAll(PROFILE_NAME_SPOTS)) {
            const cls = [...el.classList].find((c) => c.startsWith("title-") || c.startsWith("email-label"));
            if (!cls) continue;
            const t = (el.textContent || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
            if (!t) { skipped.push(cls + ": empty"); continue; }
            if (t.includes("@")) { skipped.push(cls + ": an email"); continue; }
            if (readAvatar() === "anonymous") { skipped.push(cls + ": signed out"); continue; }
            found = { name: [...t].slice(0, 24).join("").trim(), spot: cls };
            break;
        }
        if (found && found.name) {
            if (found.name !== nameSeen.name) note("profile name seen in Stremio's menu:", found.name, "(" + found.spot + ")");
            Object.assign(nameSeen, found, { at: Date.now(), skipped });
            return found.name;
        }
        if (skipped.length) nameSeen.skipped = skipped;
        return null;
    }
    const myAvatar = () => (Number.isInteger(settings.avatar) || settings.avatar === "default" || settings.avatar === "anonymous" ? settings.avatar : undefined);
    function safeParse(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
    function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } }
    save();

    // --- state
    const S = {
        conn: "idle", connMsg: "", // idle | connecting | connected | reconnecting | error
        session: null, // {url, label, code, create, mode} or a Nostr session
        you: null, room: null,
        rs: null, // {paused, pos, at, rate, seq}, at in local ms
        rtt: -1,
        open: false,
    };
    const isHost = () => !!(S.room && S.you && S.room.hostId === S.you);
    const canControl = () => !!S.room && (isHost() || S.room.mode === "shared");
    const inRoom = () => !!S.session && !!S.room;
    // the room's code as this plugin knows it: a server only ever has its tag
    const roomCode = () => (S.session && S.session.code) || (S.room && S.room.code) || "";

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
        const RELAYS_V1 = ["wss://nostr.mom", "wss://nos.lol", "wss://relay.snort.social", "wss://relay.primal.net"];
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
    const INVITE_PAGE = "https://t6fb3m59.github.io/stremiosync/#";
    const INVITE_TEXT = "Join my Stremio watch party:";
    const INVITE_LINES = [
        "Hope you brought popcorn.",
        "Snacks are on you.",
        "I saved you a seat.",
        "Hog the armrest and you're banned.",
        "No spoilers, I promise.",
        "Phones on silent, please.",
        "The lights are dimming.",
        "Leave mid-movie and I'll hold a grudge.",
        "Pause requests will be considered.",
        "Bring your own commentary.",
        "Whisper the ending and you're uninvited.",
        "Same couch, different places.",
        "If you cry, I'm taking a screenshot.",
        "Popcorn sold separately.",
        "Rewinding for a missed line costs one snack.",
        "Show up or be the topic of conversation.",
        "Whoever's late picks the next one.",
        "Shh, it's starting.",
        "Comfiest seat goes to whoever gets here first.",
        "Bring a drink, it's a long one.",
        "Chew louder and I'll mute you myself.",
        "Sweet or salty, your call.",
        "Talk during the movie and you're muted.",
        "Your movie taste is on trial tonight.",
        "Spoil it and you're out of the room.",
        "No pausing to explain the plot to yourself.",
        "Late arrivals get no recap.",
        "Fall asleep and I'm drawing on your face. Remotely.",
        "Asleep in the first ten minutes is a record. Don't.",
        "Pizza's on its way. Probably.",
        "Leftovers count as snacks.",
        "Nachos are a valid dinner.",
        "Don't make me watch this alone.",
        "I hid the last cookie for you.",
        "Lights off, volume up.",
        "Bring snacks or bring excuses.",
        "Scared? Good.",
        "Your take on the ending will be judged.",
        "Ask \"who's that?\" one more time.",
        "Touch your phone and I'll know.",
        "I won't judge your snacks. Out loud.",
        "Crying is allowed. Mocking is mandatory.",
        "Late again and you're the villain.",
        "Skip the credits and we can't be friends.",
        "No refunds if the ending is bad.",
        "Please keep talking to a minimum. Or don't.",
        "Commentary track: us.",
        "Heckling allowed.",
        "Gasping out loud is encouraged.",
        "Screaming at the screen permitted.",
        "Guess the twist before I do.",
        "Loser of the plot guessing buys snacks.",
        "First to cry loses.",
        "Bets on who falls asleep first.",
        "Stay awake this time.",
        "Bathroom breaks need a vote.",
        "One more episode. Probably.",
        "Say \"one more episode\" and mean it this time.",
        "Binge mode: on.",
        "We're finishing the season tonight.",
        "Skip intro? Never.",
        "Previously on our couch: you fell asleep.",
        "The cliffhanger won't resolve itself.",
        "I've been waiting all week for this.",
        "Clear your schedule.",
        "Cancel your plans. This is more important.",
        "Every bathroom break will be documented.",
        "Pick a side before the finale.",
        "Wrong opinions will be pointed out.",
        "Miles apart, same scene.",
        "Together, but in sweatpants.",
        "Leave the room and the plot leaves without you.",
        "Plot questions will be ignored.",
        "Hit pause and everyone will see who did it.",
        "Laugh at the wrong part and we'll notice.",
        "You're the one who picked this, remember.",
        "You're late. Again.",
        "Hide behind a pillow, I won't tell.",
        "Fight me for the remote.",
        "I get the remote. You get snacks.",
        "You pick next time.",
        "I picked a good one. I think.",
        "Trust me on this one.",
        "You're going to love this.",
        "Bring your theories. I'll ruin them.",
        "Not the same without you.",
        "Wanted: someone to blame for the snacks.",
        "Your seat misses you.",
        "Sit still, it's the good part.",
        "Your popcorn noises are being monitored.",
        "Pretend you're not scared.",
        "Throwing popcorn is a felony here.",
        "I've seen it already. Don't ask what happens.",
        "Any spoilers will be met with consequences.",
        "You will have feelings. Deal with it.",
        "Bad movie, good company. Hopefully.",
        "Bring your worst takes.",
        "Pausing without a reason is a crime.",
        "Subtitles on, phones off.",
        "Ready when you are.",
    ];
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
    // finds an invite in pasted text: a link, markdown, ?ss=, an old ss1. invite, or (bare) the token alone
    function readInvite(text, bare) {
        text = String(text || "");
        const m = /ss1\.([A-Za-z0-9_-]{8,})/.exec(text);
        if (!m) {
            const l = /stremiosync\/#([A-Za-z0-9]+)|[?&]ss=([A-Za-z0-9]+)/.exec(text);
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

    // --- server passwords (auth:begin)
    // SCRAM-SHA-256 (RFC 5802, RFC 7677) on WebCrypto: the password is never sent
    const Auth = (function () {
        const enc = (str) => new TextEncoder().encode(str);
        const b64 = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
        const unb64 = (str) => Uint8Array.from(atob(String(str).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
        async function hmac(key, msg) {
            const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
            return new Uint8Array(await crypto.subtle.sign("HMAC", k, typeof msg === "string" ? enc(msg) : msg));
        }
        const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
        async function salted(password, salt, iterations) {
            const base = await crypto.subtle.importKey("raw", enc(password), "PBKDF2", false, ["deriveBits"]);
            return new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, base, 256));
        }
        async function keys(password, salt, iterations) {
            const sp = await salted(password, salt, iterations);
            return { ck: await hmac(sp, "Client Key"), sk: await hmac(sp, "Server Key") };
        }
        const message = (serverNonce, clientNonce) => "stremiosync," + serverNonce + "," + clientNonce;
        async function proof(ck, am) {
            const sig = await hmac(await sha256(ck), am);
            return ck.map((b, i) => b ^ sig[i]);
        }
        const serverSig = (sk, am) => hmac(sk, am);
        const nonce = () => b64(crypto.getRandomValues(new Uint8Array(18)));
        // a room's code works like its password, but it's random and long, so no PBKDF2
        async function room(code) {
            const salted = await hmac(enc(code), "stremiosync room key");
            const ck = await hmac(salted, "Client Key");
            return { tag: b64(await hmac(enc(code), "stremiosync room tag")), ck, stored: await sha256(ck), sk: await hmac(salted, "Server Key") };
        }
        const roomMessage = (serverNonce, clientNonce) => "stremiosync-room," + serverNonce + "," + clientNonce;
        return { b64, unb64, keys, message, proof, serverSig, nonce, room, roomMessage };
    })();
    // (auth:end)

    // too few rounds make the keys cheap to crack, too many freeze Stremio
    function soundHi(hi) {
        if (typeof hi.nonce !== "string" || hi.nonce.length < 16 || hi.nonce.length > 64) return false;
        const a = hi.auth;
        if (!a) return true;
        if (typeof a.salt !== "string" || !Number.isInteger(a.iter) || a.iter < 100000 || a.iter > 10000000) return false;
        try { return Auth.unb64(a.salt).length >= 16; } catch (e) { return false; }
    }
    // the server picks a new salt on every start: keys are made again then, once
    async function keysFor(url, a) {
        const cached = url && settings.passKeys[url];
        if (cached && cached.salt === a.salt && cached.iter === a.iter) return cached;
        const pw = url && settings.passwords[url];
        if (!pw) return null;
        const k = await Auth.keys(pw, Auth.unb64(a.salt), a.iter);
        settings.passKeys[url] = { salt: a.salt, iter: a.iter, ck: Auth.b64(k.ck), sk: Auth.b64(k.sk) };
        save();
        return settings.passKeys[url];
    }
    // this connection's proof, and the signature the server must answer with
    async function signHello(k, serverNonce) {
        const cn = Auth.nonce(), am = Auth.message(serverNonce, cn);
        const proof = await Auth.proof(Auth.unb64(k.ck), am);
        return { auth: { nonce: cn, proof: Auth.b64(proof) }, expect: Auth.b64(await Auth.serverSig(Auth.unb64(k.sk), am)) };
    }
    // a test connection (joins no room): what the server needs, and whether the saved password works
    function testServer(url) {
        return new Promise((done) => {
            let ws, settled = false;
            const finish = (r) => { if (settled) return; settled = true; clearTimeout(t); try { ws.close(); } catch (e) { /* ignore */ } done(r); };
            // a server that never says hi is from an older release
            const t = setTimeout(() => finish({ state: ws && ws.readyState === 1 ? "version" : "unreachable" }), 6000);
            try { ws = new WebSocket(url); } catch (e) { finish({ state: "unreachable" }); return; }
            ws.onmessage = async (ev) => {
                let m; try { m = JSON.parse(ev.data); } catch (e) { finish({ state: "unreachable" }); return; }
                if (m.t === "hi") {
                    if (m.v !== PROTO) { finish({ state: "version" }); return; }
                    if (!soundHi(m)) { finish({ state: "unsound" }); return; }
                    if (!m.auth) { finish({ state: "open" }); return; }
                    let h = null;
                    try { const k = await keysFor(url, m.auth); if (k) h = await signHello(k, m.nonce); } catch (e) { /* treated as none */ }
                    if (!h) { finish({ state: "needs" }); return; }
                    if (ws.readyState === 1) ws.send(JSON.stringify({ t: "hello", v: PROTO, room: "", auth: h.auth }));
                } else if (m.t === "error") {
                    // no room by that (empty) code: it got past the password
                    finish({ state: { noroom: "ok", password: "wrong", busy: "busy", version: "version" }[m.code] || "unreachable" });
                }
            };
            ws.onerror = ws.onclose = () => finish({ state: "unreachable" });
        });
    }
    const serverTests = new Map(); // url -> { state, at } or { state: "checking", was }
    // `was`: the row keeps showing the last result while checking, so nothing flashes
    function retestServer(url, quiet, expect) {
        const prev = serverTests.get(url);
        serverTests.set(url, { state: "checking", was: expect || (prev && (prev.was || prev.state)) });
        if (!quiet) redrawServers();
        return testServer(url).then((r) => { serverTests.set(url, Object.assign(r, { at: Date.now() })); redrawServers(); return r; });
    }
    // kept only if the server accepts it
    async function setPassword(url, pw) {
        settings.passwords[url] = pw;
        delete settings.passKeys[url];
        save();
        const r = await retestServer(url);
        if (r.state === "wrong") forgetPassword(url, true);
        return r;
    }
    function forgetPassword(url, quiet) {
        delete settings.passwords[url];
        delete settings.passKeys[url];
        save();
        const picked = serverURL(settings.server || "");
        if (settings.server && !picked.err && picked.url === url) useServer("");
        return quiet ? Promise.resolve() : retestServer(url, false, "needs");
    }
    const settingsPlace = () => (seAPI && !prefsInPanel ? "Settings → Plugins → StremioSync → Servers" : "⚙ Settings → Servers");
    // the menu never asks: point to where passwords are set
    function needPassword(sess, sent) {
        if (!settings.servers.some((x) => { const o = serverURL(x.addr); return !o.err && o.url === sess.url; })) addServer(sess.label);
        serverTests.delete(sess.url);
        redrawServers();
        fail(sent ? "The saved password for " + sess.label + " didn't work: update it in " + settingsPlace() + "."
            : sess.label + " needs a password: enter it in " + settingsPlace() + ".");
    }
    function addServer(addr) {
        addr = String(addr || "").trim();
        if (!addr || settings.servers.some((x) => x.addr.toLowerCase() === addr.toLowerCase())) return false;
        settings.servers.push({ addr });
        save();
        return true;
    }
    function removeServer(addr) {
        settings.servers = settings.servers.filter((x) => x.addr !== addr);
        const u = serverURL(addr);
        if (!u.err && !settings.servers.some((x) => { const o = serverURL(x.addr); return !o.err && o.url === u.url; })) { delete settings.passwords[u.url]; delete settings.passKeys[u.url]; }
        if (settings.server === addr) useServer(""); else save();
    }
    // where new rooms go
    function useServer(addr) {
        addr = String(addr || "").trim();
        if (addr) addServer(addr);
        settings.server = addr; save();
        const field = document.querySelector('input.plugin-setting-input[data-key="server"]');
        if (field) field.value = addr;
        if (seAPI && !prefsInPanel) seAPI.saveSetting("server", addr).catch(() => {});
        if (uiBuilt) { lastView = ""; render(); }
        redrawServers();
    }

    // --- room clock (clock:begin)
    // NTP-style offset on a monotonic clock, filtered and slewed
    const Clock = (function () {
        const mono = () => performance.timeOrigin + performance.now();
        const WINDOW = 64, RECENT = 16, SLEW = 0.005, STEP_MS = 50, SKEW_SPAN_MS = 20000, MAX_SKEW = 500e-6;
        const median = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
        function create() {
            let samples = [], offset = 0, ready = false, lastSlew = 0, target = 0;
            function stats() {
                const recent = samples.slice(-RECENT);
                const minDelay = Math.min(...recent.map((x) => x.delay));
                const jitter = median(recent.map((x) => x.delay - minDelay));
                return { minDelay, jitter };
            }
            function estimate(now) {
                if (!samples.length) return null;
                const { minDelay, jitter } = stats();
                const good = samples.filter((x) => x.delay <= minDelay + Math.max(4, 3 * jitter));
                if (good.length >= 6 && good[good.length - 1].t - good[0].t >= SKEW_SPAN_MS) {
                    const tm = good.reduce((a, x) => a + x.t, 0) / good.length, om = good.reduce((a, x) => a + x.off, 0) / good.length;
                    let sxx = 0, sxy = 0;
                    for (const x of good) { sxx += (x.t - tm) ** 2; sxy += (x.t - tm) * (x.off - om); }
                    const b = sxx > 0 ? sxy / sxx : 0;
                    if (Math.abs(b) <= MAX_SKEW) return om + b * (now - tm);
                }
                const best = samples.slice(-RECENT).sort((a, b) => a.delay - b.delay).slice(0, 4);
                return median(best.map((x) => x.off));
            }
            function update(now) {
                const est = estimate(now);
                if (est === null) return;
                target = est;
                if (!ready || Math.abs(target - offset) > STEP_MS) { offset = target; ready = true; lastSlew = now; return; }
                const max = SLEW * Math.max(0, now - lastSlew);
                lastSlew = now;
                offset += Math.max(-max, Math.min(max, target - offset));
            }
            return {
                // t0 sent, t1/t2 at the room, t3 received
                add(t0, t1, t2, t3) {
                    if (![t0, t1, t2, t3].every(Number.isFinite) || t2 < t1) return false;
                    const delay = (t3 - t0) - (t2 - t1);
                    if (delay < 0 || delay > 10000) return false;
                    samples.push({ t: t3, off: ((t1 - t0) + (t2 - t3)) / 2, delay });
                    if (samples.length > WINDOW) samples.shift();
                    update(t3);
                    return true;
                },
                update,
                reset() { samples = []; ready = false; offset = 0; },
                get offset() { return offset; },
                get ready() { return ready; },
                toRoom: (t) => t + offset,
                toLocal: (t) => t - offset,
                // half the best round trip, plus jitter
                oneWay() { if (!samples.length) return undefined; const { minDelay, jitter } = stats(); return Math.round(minDelay / 2 + 2 * jitter); },
                info() { if (!samples.length) return { samples: 0 }; const { minDelay, jitter } = stats(); return { samples: samples.length, offsetMs: +offset.toFixed(2), targetMs: +target.toFixed(2), minRttMs: +minDelay.toFixed(2), jitterMs: +jitter.toFixed(2) }; },
            };
        }
        return { mono, create };
    })();
    // (clock:end)

    // --- Nostr rooms (nostr:begin)
    // the host's plugin runs the room; events are encrypted and ephemeral
    const Nostr = (function () {
        const KIND = 20690;
        const DEFAULT_RELAYS = ["wss://nostr.mom", "wss://nos.lol", "wss://relay.snort.social", "wss://relay.primal.net"];
        const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alikes
        const CODE_LEN = 16; // ~79 bits
        const MAX_MEMBERS = 24;
        const PROTO_V = 1;
        const T = { // ms
            tick: 500, hello: 3000, join: 10000, relays: 10000,
            hostSilent: 6000, // host silence before the next in line takes over
            electStep: 2000,
            resume: 4000,
            memberSilent: 12000,
            relayPause: 2000, // doubles up to a minute
            resendFor: 20000,
            relaySilent: 5000,
            beat: 2000,
            maxLead: 300, startMargin: 30, defaultDelay: 60, // same as the server
            holdMax: 30000,
            holdPickMax: 300000, // while someone is still picking a source
            away: 6000,
        };
        const enc = new TextEncoder(), dec = new TextDecoder();

        const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
        const unhex = (s) => Uint8Array.from(String(s).match(/../g) || [], (x) => parseInt(x, 16));
        const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
        const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
        const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
        const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));

        // BIP-340 Schnorr signatures (WebCrypto has no secp256k1)
        const P = 2n ** 256n - 2n ** 32n - 977n;
        const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
        const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n, 1n];
        const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };
        const inv = (a) => { let r = 1n, b = mod(a), e = P - 2n; while (e > 0n) { if (e & 1n) r = r * b % P; b = b * b % P; e >>= 1n; } return r; };
        function dbl([X, Y, Z]) { // Jacobian coordinates, a = 0
            if (Y === 0n || Z === 0n) return [0n, 1n, 0n];
            const YY = Y * Y % P, S = 4n * X * YY % P, M = 3n * X * X % P, X3 = mod(M * M - 2n * S);
            return [X3, mod(M * (S - X3) - 8n * YY * YY), 2n * Y * Z % P];
        }
        function add(p, q) {
            if (p[2] === 0n) return q;
            if (q[2] === 0n) return p;
            const [X1, Y1, Z1] = p, [X2, Y2, Z2] = q, Z1Z1 = Z1 * Z1 % P, Z2Z2 = Z2 * Z2 % P;
            const U1 = X1 * Z2Z2 % P, U2 = X2 * Z1Z1 % P, S1 = Y1 * Z2 % P * Z2Z2 % P, S2 = Y2 * Z1 % P * Z1Z1 % P;
            if (U1 === U2) return S1 === S2 ? dbl(p) : [0n, 1n, 0n];
            const H = mod(U2 - U1), R = mod(S2 - S1), HH = H * H % P, HHH = H * HH % P, V = U1 * HH % P, X3 = mod(R * R - HHH - 2n * V);
            return [X3, mod(R * (V - X3) - S1 * HHH), H * Z1 % P * Z2 % P];
        }
        function mulG(k) {
            let r = [0n, 1n, 0n], q = G;
            while (k > 0n) { if (k & 1n) r = add(r, q); q = dbl(q); k >>= 1n; }
            const zi = inv(r[2]), zi2 = zi * zi % P;
            return [r[0] * zi2 % P, r[1] * zi2 % P * zi % P];
        }
        const num = (b) => BigInt("0x" + (hex(b) || "0"));
        const be32 = (n) => unhex(n.toString(16).padStart(64, "0"));
        const tags = {};
        async function tagged(tag, ...parts) { const t = tags[tag] || (tags[tag] = await sha256(enc.encode(tag))); return sha256(concat(t, t, ...parts)); }
        function keyPair(sk) {
            let d0 = num(sk);
            if (d0 <= 0n || d0 >= N) d0 = mod(d0, N - 1n) + 1n;
            const [x, y] = mulG(d0);
            return { d: (y & 1n) ? N - d0 : d0, px: be32(x), pub: hex(be32(x)) };
        }
        async function sign(kp, msg, aux) {
            const t = be32(kp.d ^ num(await tagged("BIP0340/aux", aux || crypto.getRandomValues(new Uint8Array(32)))));
            const k0 = mod(num(await tagged("BIP0340/nonce", t, kp.px, msg)), N);
            if (k0 === 0n) throw new Error("bad nonce");
            const [rx, ry] = mulG(k0), k = (ry & 1n) ? N - k0 : k0;
            const e = mod(num(await tagged("BIP0340/challenge", be32(rx), kp.px, msg)), N);
            return hex(concat(be32(rx), be32(mod(k + e * kp.d, N))));
        }
        async function makeEvent(kp, topic, content) {
            const ev = { pubkey: kp.pub, created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [["t", topic]], content };
            ev.id = hex(await sha256(enc.encode(JSON.stringify([0, ev.pubkey, ev.created_at, ev.kind, ev.tags, ev.content]))));
            ev.sig = await sign(kp, unhex(ev.id));
            return ev;
        }

        // the code gives the key and topic; seed + topic give our per-room key
        async function roomKeys(code, seedHex) {
            const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: enc.encode("stremiosync/nostr/v1"), info: enc.encode(info) });
            const base = await crypto.subtle.importKey("raw", enc.encode(code), "HKDF", false, ["deriveKey", "deriveBits"]);
            const key = await crypto.subtle.deriveKey(hk("encryption"), base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
            const topic = hex(new Uint8Array(await crypto.subtle.deriveBits(hk("topic"), base, 128)));
            const seed = await crypto.subtle.importKey("raw", unhex(seedHex), "HKDF", false, ["deriveBits"]);
            const kp = keyPair(new Uint8Array(await crypto.subtle.deriveBits(hk("member:" + topic), seed, 256)));
            return { code, key, topic, kp };
        }
        async function seal(key, obj) {
            const iv = crypto.getRandomValues(new Uint8Array(12));
            return b64(iv) + "." + b64(new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(JSON.stringify(obj)))));
        }
        async function unseal(key, s) {
            const [iv, ct] = String(s).split(".").map(unb64);
            return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct)));
        }

        function newCode() {
            const out = [];
            while (out.length < CODE_LEN) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < CODE_LEN) out.push(ALPHABET[b % 31]);
            return out.join("");
        }
        const normCode = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
        const validCode = (c) => c.length === CODE_LEN && [...c].every((ch) => ALPHABET.includes(ch));
        const showCode = (c) => String(c).replace(/(.{4})(?=.)/g, "$1-");
        const validRelay = (u) => typeof u === "string" && /^wss:\/\/[^\s/?#]+(\/[^\s?#]*)?$/i.test(u) && u.length < 200;

        // --- relay pool
        function pool(urls, topic, onEvent, onCount) {
            // rate-limited relays are skipped with backoff; repeated hard refusals drop them
            const relays = urls.map((url) => ({ url, ws: null, up: false, wait: 1000, rejects: 0, dead: false, timer: null, pauseUntil: 0, pauseMs: T.relayPause, log: [] }));
            const count = (r, what) => { const now = Date.now(); r.log.push([now, what]); while (r.log.length && now - r.log[0][0] > 60000) r.log.shift(); };
            let closed = false, turn = 0;
            const upCount = () => relays.filter((r) => r.up).length;
            // room changes are resent until some relay accepts them; a newer one replaces an older one
            const pending = new Map();
            let resent = 0, lost = 0, unconfirmed = 0, limitedAt = 0;
            const sendTo = (p, rs) => { for (const r of rs) { try { r.ws.send(p.s); count(r, "sent"); p.out.set(r.url, Date.now()); } catch (e) { /* closing */ } } };
            const retry = setInterval(() => {
                if (closed || !pending.size) return;
                const now = Date.now();
                for (const [id, p] of pending) {
                    // stop waiting on a relay that never answers
                    for (const [u, t] of p.out) if (now - t > T.relaySilent) { p.out.delete(u); p.no.add(u); p.silent = true; }
                    if (now - p.at > T.resendFor) {
                        pending.delete(id);
                        if (p.silent) unconfirmed++;
                        else { lost++; log("a room message couldn't be delivered: the relays kept refusing it for " + T.resendFor / 1000 + " s"); }
                        continue;
                    }
                    if (p.out.size) continue; // out, no answer yet
                    const to = relays.filter((r) => r.up && now >= r.pauseUntil && !p.no.has(r.url));
                    if (to.length) { resent++; sendTo(p, to); }
                }
            }, 250);
            function connect(r) {
                if (closed || r.dead) return;
                let ws;
                try { ws = new WebSocket(r.url); } catch (e) { r.dead = true; return; }
                r.ws = ws;
                ws.onopen = () => {
                    r.up = true; r.wait = 1000;
                    ws.send(JSON.stringify(["REQ", "ss", { kinds: [KIND], "#t": [topic], since: Math.floor(Date.now() / 1000) - 10 }]));
                    onCount(upCount());
                };
                ws.onmessage = (m) => {
                    let a;
                    try { a = JSON.parse(m.data); } catch (e) { return; }
                    if (a[0] === "EVENT" && a[2]) onEvent(a[2], r.url);
                    else if (a[0] === "OK") {
                        const why = String(a[3] || "");
                        count(r, a[2] ? "accepted" : "refused");
                        const p = pending.get(a[1]);
                        if (p) {
                            if (a[2] || /^duplicate:/i.test(why)) pending.delete(a[1]);
                            else { p.out.delete(r.url); if (!/^rate-limited:/i.test(why)) p.no.add(r.url); }
                        }
                        if (a[2]) { r.rejects = 0; if (Date.now() >= r.pauseUntil) r.pauseMs = T.relayPause; }
                        else if (/^rate-limited:/i.test(why)) {
                            limitedAt = Date.now();
                            if (Date.now() >= r.pauseUntil) {
                                r.pauseUntil = Date.now() + r.pauseMs;
                                log("relay " + r.url + " asks us to send less often: skipping it for " + r.pauseMs / 1000 + " s (" + why + ")");
                                r.pauseMs = Math.min(r.pauseMs * 2, 60000);
                            }
                        } else if (/^duplicate:/i.test(why)) { /* already has it */ }
                        else if (++r.rejects >= 5) { r.dead = true; log("relay " + r.url + " keeps refusing our events: " + why); ws.close(); }
                    } else if (a[0] === "CLOSED") { r.dead = true; log("relay " + r.url + " closed our subscription: " + a[2]); ws.close(); }
                };
                ws.onerror = () => { /* onclose follows */ };
                ws.onclose = () => {
                    const was = r.up;
                    r.up = false; r.ws = null;
                    for (const p of pending.values()) p.out.delete(r.url);
                    if (was) onCount(upCount());
                    if (!closed && !r.dead) { r.timer = setTimeout(() => connect(r), r.wait); r.wait = Math.min(Math.max(r.wait * 2, 1000), 30000); }
                };
            }
            relays.forEach(connect);
            return {
                upCount,
                up: () => relays.filter((r) => r.up).map((r) => r.url),
                // routine traffic goes to two relays in turn, room changes to all
                publish(ev, wide, key) {
                    const s = JSON.stringify(["EVENT", ev]), now = Date.now();
                    const ready = relays.filter((r) => r.up && now >= r.pauseUntil);
                    if (wide) {
                        if (key) for (const [id, p] of pending) if (p.key === key) pending.delete(id);
                        const p = { s, key, at: now, out: new Map(), no: new Set(), silent: false };
                        pending.set(ev.id, p);
                        while (pending.size > 200) pending.delete(pending.keys().next().value);
                        sendTo(p, ready);
                        return;
                    }
                    let to = ready;
                    if (ready.length > 2) { turn = (turn + 1) % ready.length; to = [ready[turn], ready[(turn + 1) % ready.length]]; }
                    for (const r of to) try { r.ws.send(s); count(r, "sent"); } catch (e) { /* closing */ }
                },
                resends: () => ({ waiting: pending.size, resent, lost, unconfirmed }),
                limited: (ms) => Date.now() - limitedAt < ms,
                traffic: () => relays.map((r) => {
                    const c = { sent: 0, accepted: 0, refused: 0 };
                    for (const [at, what] of r.log) if (Date.now() - at <= 60000) c[what]++;
                    return Object.assign({ relay: r.url, up: r.up, dead: r.dead, benchedFor: Math.max(0, Math.round((r.pauseUntil - Date.now()) / 1000)) }, c);
                }),
                // network changed: reconnect everything
                kick() {
                    for (const r of relays) {
                        if (closed || r.dead) continue;
                        r.wait = 0;
                        if (r.ws) { try { r.ws.close(); } catch (e) { /* ignore */ } } else { clearTimeout(r.timer); connect(r); }
                    }
                },
                close() { closed = true; clearInterval(retry); pending.clear(); for (const r of relays) { clearTimeout(r.timer); if (r.ws) try { r.ws.close(); } catch (e) { /* ignore */ } } },
            };
        }

        // --- the room, when this plugin hosts it (same rules as the server's src/hub/)
        function makeHub(code, self, snap, out) {
            const finite = (x) => typeof x === "number" && isFinite(x);
            const clampStr = (s, n) => String(s == null ? "" : s).slice(0, n);
            const clampPos = (p) => finite(p) ? Math.min(Math.max(p, 0), 1e6) : 0;
            const validRate = (r) => finite(r) && r >= 0.25 && r <= 4;
            const cleanDiff = (d) => finite(d) && d > 0 ? Math.min(d, 300) : 0;
            const cleanSrc = (a) => Array.isArray(a) ? a.filter((f) => typeof f === "string" && /^[0-9a-f]{16}$/.test(f)).slice(0, 4) : [];
            const cleanName = (s) => { s = String(s || "").replace(/[\u0000-\u001f\u007f]/g, "").trim(); return s ? [...s].slice(0, 24).join("").trim() : "Guest"; };
            const rs = snap.rs || {};
            const R = {
                host: self, mode: snap.mode === "host" ? "host" : "shared", members: new Map(),
                pauseWhen: /^(off|host|anyone)$/.test(snap.pauseWhen) ? snap.pauseWhen : "anyone",
                wait: snap.wait === true, hold: null,
                maxDiff: cleanDiff(snap.maxDiff), excused: [],
                media: { key: snap.media && typeof snap.media.key === "string" ? snap.media.key : "", title: snap.media && typeof snap.media.title === "string" ? snap.media.title : "", src: cleanSrc(snap.media && snap.media.src) },
                state: { paused: rs.paused !== false, pos: clampPos(rs.pos), at: finite(rs.at) ? rs.at : Clock.mono(), rate: rs.rate > 0 ? rs.rate : 1, seq: finite(rs.seq) ? rs.seq : 0 },
            };
            R.movedSeq = R.state.seq; // the last skip or new title: statuses from before it are stale for "loaded here"
            let order = 0, dirty = false, lastRoom = 0, lastBeat = 0, rv = 0, lastView = null;
            // a scheduled start stays put until its time
            const expected = (s, now) => s.paused || now <= s.at ? s.pos : s.pos + (now - s.at) / 1000 * (s.rate > 0 ? s.rate : 1);
            // 0 under 0.15 s, else tenths
            const shownDrift = (d) => Math.abs(d) < 0.15 ? 0 : Math.round(d * 10) / 10;
            const build = () => ({
                code, mode: R.mode, pauseWhen: R.pauseWhen, wait: R.wait, maxDiff: R.maxDiff, excused: R.excused.slice(), waiting: R.hold ? R.hold.waiting.slice() : [], hostId: R.host, media: { ...R.media, src: R.media.src.slice() },
                members: [...R.members.values()].sort((a, b) => a.order - b.order).map((m) => {
                    const e = { id: m.id, name: m.name, host: m.id === R.host, inPlayer: m.inPlayer, pick: !!m.picking, cant: !!m.cant, paused: m.paused, buf: m.buf, same: !!m.key && m.key === R.media.key };
                    if (finite(m.drift)) e.drift = shownDrift(m.drift);
                    if (m.avatar !== undefined) e.avatar = m.avatar;
                    return e;
                }),
            });
            // room view deltas, numbered; a gap makes the receiver resync
            function takeDelta() {
                dirty = false;
                const v = build();
                if (!lastView) { lastView = v; return Object.assign({ t: "room", rv: ++rv }, v); }
                const d = {};
                for (const k of Object.keys(v)) if (k !== "members" && JSON.stringify(v[k]) !== JSON.stringify(lastView[k])) d[k] = v[k];
                const before = new Map(lastView.members.map((m) => [m.id, JSON.stringify(m)]));
                const changed = v.members.filter((m) => before.get(m.id) !== JSON.stringify(m));
                const gone = lastView.members.filter((m) => !v.members.some((x) => x.id === m.id)).map((m) => m.id);
                const ids = v.members.map((m) => m.id);
                if (changed.length) d.members = changed;
                if (gone.length) d.gone = gone;
                if (ids.join() !== lastView.members.map((m) => m.id).join()) d.order = ids;
                if (!Object.keys(d).length) return null;
                lastView = v;
                return Object.assign({ t: "room", rv: ++rv, delta: 1 }, d);
            }
            const fullView = () => { if (dirty || !lastView) { const d = takeDelta(); if (d) out(null, d); } return Object.assign({ t: "room", rv }, lastView); };
            const stateMsg = (action, by, now, byId) => {
                const m = Object.assign({ t: "state", state: { ...R.state }, action, by, byId: byId || undefined, srv: now }, R.hold ? { waiting: R.hold.waiting.slice() } : {});
                const d = takeDelta();
                if (d) { m.room = d; lastRoom = now; }
                return m;
            };
            const emit = (to, m) => out(to, m);
            const sendRoom = (now) => { const d = takeDelta(); if (d) { lastRoom = now || 0; emit(null, d); } };
            // schedule plays far enough ahead to reach the slowest member
            function startLead() {
                const w = [...R.members.values()].filter((m) => m.watching || m.inPlayer);
                if (w.length < 2) return 0;
                const worst = Math.max(...w.map((m) => m.id === self ? 0 : finite(m.delay) ? m.delay : T.defaultDelay));
                return Math.min(T.maxLead, Math.ceil(worst + T.startMargin));
            }
            // clock checks are answered in the next beat
            const clk = new Map();
            function clockCheck(pub, c, now) {
                if (pub === self || !finite(c)) return;
                const a = clk.get(pub) || [];
                a.push([c, now]);
                if (a.length > 8) a.shift();
                clk.set(pub, a);
            }
            // pause when a covered member drops out (leaving near the end counts as finishing)
            function dropout(pub, name, heard, now, dur) {
                const covered = R.pauseWhen === "anyone" || (R.pauseWhen === "host" && pub === R.host);
                if (!covered || R.state.paused || !R.media.key) return;
                const at = R.state.at <= heard ? Math.min(heard, now) : now;
                if (dur > 0 && expected(R.state, at) >= dur - 10) return;
                R.state = { ...R.state, pos: clampPos(expected(R.state, at)), paused: true, at: now, seq: R.state.seq + 1 };
                emit(null, stateMsg("away", name, now, pub));
            }
            const watchingNow = (m) => !!(m.inPlayer && m.key && m.key === R.media.key);
            function track(pub, m, now, readyNow) {
                const w = watchingNow(m), dropped = m.watching && !w, arrived = !m.watching && w;
                m.watching = w;
                if (dropped) dropout(pub, m.name, now, now, m.dur);
                // just opened the title mid-play: not loaded here, whatever the player says yet
                if (arrived && !readyNow && !R.state.paused) m.driftSeq = -1;
                if (arrived && !readyNow) holdForNewcomer(pub, m.name, now);
                // latecomers to a hold are waited for too
                if (R.hold && !R.hold.catchup && (m.picking || w) && !m.cant && m.readySeq !== R.state.seq && !R.hold.waiting.includes(pub)) { R.hold.waiting.push(pub); dirty = true; }
                checkHold(now);
            }
            // "wait for everyone": hold until all players have loaded (alone: always, for your own player)
            // a play from a pause always waits for whoever is still loading the spot
            function beginHold(old, fresh, now) {
                if (R.state.paused || !(R.wait || R.members.size <= 1 || (old.paused && !fresh))) return false;
                const pos = clampPos(expected(R.state, now));
                const sameSpot = !fresh && Math.abs(pos - expected(old, now)) < 1;
                // members already loaded at this spot (by a status since the last jump) aren't waited for
                const loadedHere = (m) => m.readySeq === old.seq || (m.driftSeq >= R.movedSeq && finite(m.drift) && Math.abs(m.drift) < 1 && !m.buf);
                // a new title also waits for whoever is following the room there
                const waiting = [...R.members.values()].filter((m) => (m.picking || (fresh ? m.inPlayer || m.follow : m.watching)) && !m.cant && !(sameSpot && loadedHere(m)))
                    .sort((a, b) => a.order - b.order).map((m) => m.id);
                if (!waiting.length) return false;
                R.state = { ...R.state, pos, at: now, paused: true, hold: true };
                R.hold = { waiting, since: now, catchup: false };
                dirty = true;
                return true;
            }
            function release(now) {
                if (!R.hold) return;
                R.hold = null;
                const { hold, catchup, ...st } = R.state;
                R.state = { ...st, paused: false, at: now + startLead(), seq: st.seq + 1 };
                dirty = true;
                emit(null, stateMsg("resume", "", now));
            }
            function checkHold(now) {
                if (!R.hold) return;
                const before = R.hold.waiting.length;
                R.hold.waiting = R.hold.waiting.filter((id) => { const m = R.members.get(id); return !!(m && (m.inPlayer || m.picking || m.follow) && !m.cant && m.readySeq !== R.state.seq); });
                if (R.hold.waiting.length !== before) dirty = true;
                const picking = R.hold.waiting.some((id) => { const m = R.members.get(id); return !!(m && m.picking); });
                const limit = R.hold.catchup ? Infinity : picking ? T.holdPickMax : T.holdMax;
                if (!R.hold.waiting.length || now - R.hold.since > limit) release(now);
            }
            // "max time difference": wait for anyone too far behind
            function checkDiff(pub, name, at, now) {
                const mem = R.members.get(pub);
                if (!R.maxDiff || !mem || !mem.watching || !finite(mem.drift) || R.members.size <= 1) return;
                const i = R.excused.indexOf(pub);
                if (i >= 0) { if (mem.drift >= -R.maxDiff) R.excused.splice(i, 1); return; }
                if (mem.drift >= -R.maxDiff || R.hold || R.state.paused || at - R.state.at < 1500) return;
                const waiting = [...R.members.values()].filter((m) => m.watching && finite(m.drift) && m.drift < -R.maxDiff && !R.excused.includes(m.id))
                    .sort((a, b) => a.order - b.order).map((m) => m.id);
                R.state = { ...R.state, pos: clampPos(expected(R.state, now)), at: now, paused: true, hold: true, catchup: true, seq: R.state.seq + 1 };
                R.hold = { waiting, since: now, catchup: true };
                dirty = true;
                emit(null, stateMsg("catchup", name, now, pub));
            }
            function holdForNewcomer(pub, name, now) {
                if (!R.wait || R.state.paused || R.hold) return;
                const old = R.state;
                R.state = { ...old, seq: old.seq + 1 };
                if (beginHold(old, false, now)) emit(null, stateMsg("wait", name, now, pub));
                else R.state = old;
            }

            function handle(pub, m, now) {
                if (!m || typeof m.t !== "string") return;
                let mem = R.members.get(pub);
                if (m.t === "hello") {
                    if (m.v !== PROTO_V) { emit(pub, { t: "error", code: "version", msg: "This room's host runs a different StremioSync release: update the plugin (both of you need the same release)" }); return; }
                    if (!mem && R.members.size >= MAX_MEMBERS) { emit(pub, { t: "error", code: "full", msg: "This room is full" }); return; }
                    mem = { id: pub, name: cleanName(m.name), order: mem ? mem.order : ++order, lastSeen: now, key: mem ? mem.key : "", inPlayer: mem ? mem.inPlayer : false, paused: false, buf: false, readySeq: -1, driftSeq: -1,
                        avatar: (Number.isInteger(m.avatar) && m.avatar >= 0 && m.avatar <= 11) || m.avatar === "default" || m.avatar === "anonymous" ? m.avatar : undefined };
                    R.members.set(pub, mem);
                    emit(pub, { t: "welcome", you: pub, room: code, v: PROTO_V, srv: now });
                    dirty = true;
                    sendRoom(now);
                    emit(pub, Object.assign(stateMsg("sync", "", now), { room: fullView() }));
                    return;
                }
                if (!mem) { if (m.t !== "bye") emit(pub, { t: "rejoin" }); return; }
                mem.lastSeen = now;
                let at = finite(m.at) ? Math.floor(m.at) : 0;
                if (at <= 0 || at > now || now - at > 10000) at = now;
                const isHost = pub === R.host;
                switch (m.t) {
                    case "ping": clockCheck(pub, m.c, now); break;
                    case "play": case "pause": case "seek":
                        if (!isHost && R.mode !== "shared") { emit(pub, { t: "denied", msg: "Only the host controls playback" }); emit(pub, stateMsg("revert", "", now)); return; }
                    { // a hold: a skip moves it, a play starts now, a pause ends it
                        const old = R.state, prev = R.hold, held = !!prev;
                        R.hold = null;
                        R.excused = prev && prev.catchup && m.t === "play" ? prev.waiting.slice() : [];
                        const { hold, catchup, ...st } = old;
                        R.state = { ...st, paused: m.t === "play" ? false : m.t === "pause" ? true : old.paused && !held };
                        if (validRate(m.rate)) R.state.rate = m.rate;
                        R.state.pos = clampPos(m.pos); R.state.at = m.t === "play" ? now + startLead() : at; R.state.seq++;
                        if (held || prev) dirty = true;
                        if (Math.abs(R.state.pos - expected(old, now)) >= 1) R.movedSeq = R.state.seq;
                        if (m.t === "play") { mem.drift = 0; mem.driftSeq = R.state.seq; } // their last status may predate the skip
                        if (!(m.t === "play" && held)) beginHold(old, false, now);
                        emit(null, stateMsg(m.t, mem.name, now, pub));
                        break;
                    }
                    case "rate":
                        if (!isHost && R.mode !== "shared") { emit(pub, { t: "denied", msg: "Only the host sets the speed" }); emit(pub, stateMsg("revert", "", now)); return; }
                        if (!validRate(m.rate)) break;
                        if (!R.state.paused) R.state = { ...R.state, pos: clampPos(expected(R.state, at)), at };
                        R.state = { ...R.state, rate: m.rate, seq: R.state.seq + 1 };
                        emit(null, stateMsg("rate", mem.name, now, pub));
                        break;
                    case "go": if ((isHost || R.mode === "shared") && R.hold) { if (R.hold.catchup) R.excused = R.hold.waiting.slice(); release(now); } break;
                    case "maxDiff": if (isHost) { R.maxDiff = cleanDiff(m.maxDiff); if (!R.maxDiff) { R.excused = []; if (R.hold && R.hold.catchup) release(now); } sendRoom(now); } break;
                    case "wait": if (isHost && typeof m.wait === "boolean") { R.wait = m.wait; if (!m.wait) release(now); sendRoom(now); } break;
                    case "media":
                        mem.key = clampStr(m.key, 512); mem.inPlayer = !!m.key;
                        if (isHost && mem.key && mem.key !== R.media.key) {
                            const old = R.state;
                            R.hold = null; R.excused = [];
                            R.media = { key: mem.key, title: clampStr(m.title, 200), src: cleanSrc(m.src) };
                            R.state = { paused: !!m.paused, pos: clampPos(m.pos), at, rate: 1, seq: R.state.seq + 1 };
                            R.movedSeq = R.state.seq;
                            for (const x of R.members.values()) { x.watching = watchingNow(x); x.dur = 0; }
                            beginHold(old, true, now);
                            dirty = true;
                            emit(null, stateMsg("media", mem.name, now, pub));
                            return;
                        }
                        if (isHost && mem.key === R.media.key) {
                            if (m.title) R.media.title = clampStr(m.title, 200);
                            const src = cleanSrc(m.src);
                            if (src.length && src.join() !== R.media.src.join()) R.media.src = src;
                        }
                        track(pub, mem, now);
                        dirty = true;
                        break;
                    case "status":
                        clockCheck(pub, m.c, now);
                        if (finite(m.d) && m.d >= 0) mem.delay = Math.min(m.d, 2000);
                        mem.key = clampStr(m.key, 512); mem.inPlayer = !!m.inPlayer; mem.picking = !!m.pick && !m.inPlayer; mem.cant = !!m.cant; mem.follow = !!m.follow; mem.paused = !!m.paused; mem.buf = !!m.buf;
                        // at the end of their title a player may report 0: finished isn't behind
                        const finished = mem.dur > 0 && expected(R.state, at) >= mem.dur - 10;
                        mem.drift = m.inPlayer && mem.key && mem.key === R.media.key && finite(m.pos) && !finished ? clampPos(m.pos) - expected(R.state, at) : undefined;
                        mem.driftSeq = R.state.seq;
                        if (watchingNow(mem) && finite(m.dur) && m.dur > 0) mem.dur = clampPos(m.dur);
                        mem.readySeq = watchingNow(mem) && Number.isInteger(m.rdy) ? m.rdy : -1;
                        track(pub, mem, now, mem.readySeq === R.state.seq);
                        checkDiff(pub, mem.name, at, now);
                        dirty = true;
                        break;
                    case "mode": if (isHost && (m.mode === "shared" || m.mode === "host")) { R.mode = m.mode; sendRoom(now); } break;
                    case "pauseWhen": if (isHost && /^(off|host|anyone)$/.test(m.pauseWhen)) { R.pauseWhen = m.pauseWhen; sendRoom(now); } break;
                    case "promote":
                        if (isHost && m.id !== R.host && R.members.has(m.id)) { R.host = m.id; sendRoom(now); emit(m.id, { t: "handoff" }); return "handoff"; }
                        break;
                    case "resync": emit(pub, Object.assign(stateMsg("sync", "", now), { room: fullView() })); break;
                    case "profile":
                        mem.avatar = (Number.isInteger(m.avatar) && m.avatar >= 0 && m.avatar <= 11) || m.avatar === "default" || m.avatar === "anonymous" ? m.avatar : undefined;
                        if (typeof m.name === "string" && m.name.trim()) mem.name = cleanName(m.name);
                        dirty = true;
                        break;
                    case "bye": if (pub !== self) { R.members.delete(pub); clk.delete(pub); R.excused = R.excused.filter((e) => e !== pub); dirty = true; if (mem.watching) dropout(pub, mem.name, now, now, mem.dur); checkHold(now); sendRoom(now); } break;
                }
            }
            function tick(now) {
                for (const [pub, m] of R.members) {
                    if (pub === self) continue;
                    if (m.watching && now - m.lastSeen > T.away) { m.watching = false; dropout(pub, m.name, m.lastSeen, now, m.dur); } // crashed, frozen or offline
                    if (now - m.lastSeen > T.memberSilent) { R.members.delete(pub); clk.delete(pub); dirty = true; }
                }
                checkHold(now);
                // heartbeat: state and view versions, view changes, clock answers
                if (now - lastBeat >= T.beat) {
                    lastBeat = now;
                    const d = dirty ? takeDelta() : null;
                    if (d) lastRoom = now;
                    const b = Object.assign({ t: "beat", seq: R.state.seq, rv }, d ? { room: d } : {});
                    if (clk.size) { b.clk = Object.fromEntries(clk); clk.clear(); }
                    b.s = now;
                    emit(null, b);
                }
            }
            const successor = () => [...R.members.values()].filter((m) => m.id !== self).sort((a, b) => a.order - b.order)[0];
            return { handle, tick, successor, snapshot: () => ({ mode: R.mode, pauseWhen: R.pauseWhen, wait: R.wait, maxDiff: R.maxDiff, media: { ...R.media }, rs: { ...R.state } }) };
        }

        // --- a client's link to a Nostr room
        function open(sess, h, opts) {
            let closed = false, pl = null, keys = null, hub = null, hubPub = null, epoch = 0, lastHubAt = 0;
            let welcomed = false, hello = null, lastHello = 0, lastSeq = -1, up = false, joinStart = 0;
            const started = Clock.mono(), seen = new Set(), seenOrder = [], firstBy = {};
            let named = null;
            const relays = (sess.relays && sess.relays.filter(validRelay).length ? sess.relays.filter(validRelay) : DEFAULT_RELAYS).slice(0, 6);
            const later = (fn) => Promise.resolve().then(fn); // loopback without re-entrancy

            const ROUTINE = /^(beat|status|ping)$/;
            // which pending message a newer one replaces
            const replaces = (payload) => {
                const t = payload.m.t;
                if (payload.k === "c") return "c:" + (/^(play|pause|seek|rate|go)$/.test(t) ? "control" : t);
                if (t === "room" && payload.m.delta) return null;
                return "h:" + (payload.to || "") + ":" + t;
            };
            const kinds = [];
            async function publish(payload) {
                if (!pl) return;
                const now = Date.now();
                kinds.push([now, (payload.m && payload.m.t) || "?"]);
                while (kinds.length && now - kinds[0][0] > 60000) kinds.shift();
                const wide = !(payload.m && ROUTINE.test(payload.m.t));
                try { pl.publish(await makeEvent(keys.kp, keys.topic, await seal(keys.key, payload)), wide, wide ? replaces(payload) : null); } catch (e) { log("publish failed", e); }
            }
            function hubOut(to, m) {
                if (to === null || to === keys.kp.pub) later(() => deliver(m));
                if (to !== keys.kp.pub) publish({ k: "h", e: epoch, to: to || undefined, m });
            }
            function toHub(m) {
                if (!hub) { publish({ k: "c", m }); return; }
                later(() => { if (hub && hub.handle(keys.kp.pub, m, Clock.mono()) === "handoff") stepDown(); });
            }
            function sayHello() { if (hello) { lastHello = Clock.mono(); toHub(hello); } }
            function deliver(m) {
                if (closed || !m) return;
                if (m.t === "beat") { if (welcomed && m.seq > lastSeq) toHub({ t: "resync" }); h.message(m); return; }
                if (m.t === "rejoin") { sayHello(); return; }
                if (m.t === "handoff") { becomeHost(epoch + 1, null, true); return; }
                if (m.t === "welcome") welcomed = true;
                else if (!welcomed && m.t !== "error") return;
                if (m.t === "state" && m.state) {
                    if (m.state.seq < lastSeq && !/^(sync|revert|media)$/.test(m.action)) return; // late copy from a slower relay
                    lastSeq = Math.max(lastSeq, m.state.seq);
                }
                h.message(m);
            }
            function becomeHost(e, snap, greet) {
                hub = makeHub(keys.code, keys.kp.pub, snap || h.snapshot() || {}, hubOut);
                hubPub = keys.kp.pub; epoch = e; lastHubAt = Clock.mono(); welcomed = false;
                h.resetClock(true);
                log("hosting room " + showCode(keys.code) + " on Nostr (epoch " + e + ")");
                if (greet) sayHello();
            }
            function stepDown() { hub = null; hubPub = null; lastHubAt = Clock.mono(); }
            function follow(pub, e) {
                if (hub) log("another member is hosting now");
                hub = null; hubPub = pub; epoch = e; welcomed = false;
                h.resetClock();
                sayHello();
            }
            async function onEvent(ev, via) {
                if (closed || !keys || !ev || ev.pubkey === keys.kp.pub || seen.has(ev.id)) return;
                seen.add(ev.id); seenOrder.push(ev.id);
                firstBy[via] = (firstBy[via] || 0) + 1;
                if (seenOrder.length > 3000) seen.delete(seenOrder.shift());
                let p;
                try { p = await unseal(keys.key, ev.content); } catch (e) { return; }
                if (closed || !p || typeof p !== "object" || !p.m) return;
                if (p.k === "c") {
                    if (hub && hub.handle(ev.pubkey, p.m, Clock.mono()) === "handoff") stepDown();
                    return;
                }
                if (p.k !== "h" || (p.to && p.to !== keys.kp.pub)) return;
                const e = Number(p.e) || 0;
                // newest epoch wins; ties go to the lower key
                if (!(ev.pubkey === hubPub && e === epoch)) {
                    if (e > epoch || (e === epoch && (hubPub === null || ev.pubkey < hubPub))) follow(ev.pubkey, e);
                    else return;
                }
                lastHubAt = Clock.mono();
                deliver(p.m);
            }
            function tick() {
                if (closed || !keys) return;
                const now = Clock.mono();
                if (hub) { hub.tick(now); return; }
                if (!up) { if (now - started > T.relays && !pl.upCount()) fatal("Couldn't reach any public Nostr relay. Check your internet connection, or use your own server."); return; }
                if (!welcomed && hello && now - lastHello >= T.hello) sayHello();
                if (hubPub === null) {
                    if (sess.snap && now - joinStart > T.resume) { becomeHost((Number(sess.snap.epoch) || 0) + 1, sess.snap, true); return; }
                    if (!welcomed && now - joinStart > T.join) fatal("Couldn't find " + (settings.hideCode ? "that room" : "room " + showCode(keys.code)) + ". Check the code, and that whoever created the room still has Stremio open.");
                    return;
                }
                // host went quiet: next in line takes over (not while we're rate-limited ourselves)
                if (now - lastHubAt > T.hostSilent && !pl.limited(T.hostSilent)) {
                    const order = h.members().filter((id) => id !== hubPub), i = order.indexOf(keys.kp.pub);
                    if (i >= 0 && now - lastHubAt > T.hostSilent + i * T.electStep) becomeHost(epoch + 1, null, true);
                }
            }
            function fatal(msg) { close(); h.fatal(msg); }
            function close() {
                if (closed) return;
                closed = true;
                clearInterval(timer);
                if (keys) {
                    if (hub) { const s = hub.successor(); if (s) hub.handle(keys.kp.pub, { t: "promote", id: s.id }, Clock.mono()); }
                    else publish({ k: "c", m: { t: "bye" } });
                }
                const p = pl;
                setTimeout(() => p && p.close(), 1500); // let the goodbye go out
            }
            const timer = setInterval(tick, T.tick);

            (async () => {
                keys = await roomKeys(sess.code || newCode(), opts.seed);
                if (closed) return;
                pl = pool(relays, keys.topic, onEvent, (n) => {
                    if (n > 0 && !up) {
                        up = true;
                        if (!joinStart) joinStart = Clock.mono();
                        if (!sess.code && !hub && !hubPub) becomeHost(1, { mode: sess.mode, pauseWhen: sess.pauseWhen, wait: sess.wait, maxDiff: sess.maxDiff }, false);
                        h.open();
                    } else if (n === 0 && up) { up = false; h.status("reconnecting"); }
                });
            })().catch((e) => fatal("Couldn't start a Nostr room: " + (e && e.message || e)));

            return {
                send(m) {
                    if (closed || !keys) return;
                    if (m.t === "hello") hello = m;
                    if (m.t === "hello") sayHello(); else toHub(m);
                },
                close,
                kick: () => { if (pl) pl.kick(); },
                traffic: () => {
                    const byKind = {};
                    for (const [at, k] of kinds) if (Date.now() - at <= 60000) byKind[k] = (byKind[k] || 0) + 1;
                    return { sentLastMinute: byKind, relays: pl ? pl.traffic() : [], resends: pl ? pl.resends() : null };
                },
                hosting: () => !!hub,
                snapshot: () => hub ? Object.assign({ epoch }, hub.snapshot()) : null,
                relays: () => relays.slice(),
                relayStatus: () => {
                    const up = pl ? pl.up() : [];
                    if (!named || !up.includes(named)) named = up.slice().sort((a, b) => (firstBy[b] || 0) - (firstBy[a] || 0))[0] || null;
                    return { up, primary: named, all: relays.slice() };
                },
            };
        }

        function applyRoomDelta(prev, d) {
            const r = Object.assign({}, prev);
            for (const k of Object.keys(d)) if (!/^(t|rv|delta|members|gone|order)$/.test(k)) r[k] = d[k];
            const byId = new Map((prev.members || []).map((m) => [m.id, m]));
            for (const m of d.members || []) byId.set(m.id, m);
            for (const id of d.gone || []) byId.delete(id);
            const ids = d.order || (prev.members || []).map((m) => m.id);
            r.members = ids.filter((id) => byId.has(id)).map((id) => byId.get(id));
            r.t = "room"; r.rv = d.rv;
            return r;
        }

        return { DEFAULT_RELAYS, T, newCode, normCode, validCode, showCode, validRelay, open, applyRoomDelta, _test: { keyPair, sign, hex, unhex, roomKeys, makeHub } };
    })();
    // (nostr:end)

    // room clock; checks ride on statuses
    const clock = Clock.create();
    // clock checks carry a random per-connection offset, so the system clock can't be fingerprinted
    let clockSalt = 0;
    const newClockSalt = () => { clockSalt = 1e11 + Math.floor(Math.random() * 9e11); };
    newClockSalt();
    const clockCheck = () => Clock.mono() + clockSalt;
    const resetClock = () => { clock.reset(); newClockSalt(); };
    function onPong(m) {
        const t3 = Clock.mono(), r = typeof m.r === "number" ? m.r : m.s, t0 = m.c - clockSalt;
        if (clock.add(t0, r, m.s, t3)) S.rtt = Math.round(t3 - t0 - (m.s - r));
    }

    // ID per server and room so rooms can't be linked; random when creating
    async function slotId(sess) {
        if (sess.slot) return sess.slot;
        let id;
        if (!sess.code) id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
        else {
            const enc = new TextEncoder(), seed = Uint8Array.from(settings.nostrSeed.match(/../g), (x) => parseInt(x, 16));
            const key = await crypto.subtle.importKey("raw", seed, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
            const where = String(sess.url || "").trim().toLowerCase().replace(/\/+$/, "") + "|" + String(sess.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
            const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("stremiosync/server-slot/v1|" + where)));
            id = Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
        }
        sess.slot = id;
        return id;
    }
    let ws = null, nl = null, retryT = null, burstT = null, retries = 0, lastFromServer = 0, restartAt = 0;
    // the signature this connection's welcome must carry
    let sentProof = false, expectSig = null, expectRoomSig = null;
    // the server said it's restarting with the rooms saved: retry quickly for a minute
    const restarting = () => restartAt && Clock.mono() - restartAt < 60000;
    const viaNostr = () => !!(S.session && S.session.nostr);
    // quick clock checks after (re)connecting
    function clockBurst() {
        clearInterval(burstT);
        let n = 0;
        const [count, gap] = viaNostr() ? [4, 500] : [8, 150];
        burstT = setInterval(() => { send({ t: "ping", c: clockCheck() }); if (++n >= count) clearInterval(burstT); }, gap);
    }
    // backoff with jitter
    function scheduleReconnect() {
        const delay = restarting() ? 300 + Math.random() * 700
            : retries === 0 ? Math.random() * 250 : Math.min(10000, 1000 * 2 ** (retries - 1)) * (0.8 + Math.random() * 0.4);
        retries++;
        clearTimeout(retryT);
        retryT = setTimeout(connect, delay);
    }
    function reconnectNow(why) {
        if (!ws || !S.session || S.session.nostr) return;
        note("reconnecting:", why);
        const w = ws; ws = null;
        w.onclose = null; w.onmessage = null;
        try { w.close(); } catch (e) { /* ignore */ }
        clearInterval(burstT);
        S.conn = "reconnecting"; render();
        retries = 0;
        scheduleReconnect();
    }
    // no word from the server in 3 s: reconnect
    setInterval(() => {
        if (ws && ws.readyState === 1 && S.conn === "connected" && Clock.mono() - lastFromServer > 3000) reconnectNow("nothing from the server for 3 s");
    }, 500);
    function onNetworkChange() {
        if (nl && nl.kick) nl.kick();
        if (ws) reconnectNow("the network changed");
    }
    window.addEventListener("online", onNetworkChange);
    try { if (navigator.connection && navigator.connection.addEventListener) navigator.connection.addEventListener("change", onNetworkChange); } catch (e) { /* not available */ }

    function closeLinks() {
        clearInterval(burstT); clearTimeout(retryT);
        if (ws) { const w = ws; ws = null; try { w.close(); } catch (e) { /* ignore */ } }
        if (nl) { const l = nl; nl = null; l.close(); }
    }
    function startSession(sess) {
        leave(true);
        S.session = sess;
        S.sessionAt = Date.now();
        followOnWelcome = true;
        S.conn = "connecting"; S.connMsg = "";
        retries = 0;
        connect();
        render();
        setTimeout(render, BUSY_AFTER + 20);
    }
    function connect() {
        clearTimeout(retryT);
        const sess = S.session;
        if (!sess) return;
        if (sess.nostr) {
            if (nl) return;
            resetClock();
            nl = Nostr.open(sess, {
                open: () => {
                    if (!nl) return;
                    helloAt = Clock.mono();
                    nl.send({ t: "hello", v: PROTO, name: settings.name, avatar: myAvatar(), room: sess.code || "", create: !sess.code, mode: sess.mode, pauseWhen: settings.pauseWhen, wait: !!settings.waitAll, maxDiff: myMaxDiff() });
                    clockBurst();
                },
                message: (m) => { if (S.session === sess) onMsg(m); },
                status: (c) => { if (S.session === sess) { S.conn = c; render(); } },
                fatal: (msg) => { if (S.session === sess) { nl = null; fail(msg); } },
                resetClock: (hosting) => { resetClock(); if (!hosting) clockBurst(); },
                snapshot: () => ({ mode: S.room && S.room.mode, pauseWhen: S.room && S.room.pauseWhen, wait: !!(S.room && S.room.wait), maxDiff: S.room && S.room.maxDiff, media: S.room && S.room.media, rs: S.rs }),
                members: () => ((S.room && S.room.members) || []).map((m) => m.id),
            }, { seed: settings.nostrSeed });
            return;
        }
        const slot = slotId(sess);
        let sock;
        try { sock = new WebSocket(sess.url); } catch (e) { fail(e.message || "Can't connect"); return; }
        ws = sock;
        resetClock();
        sentProof = false; expectSig = null; expectRoomSig = null;
        let opened = false, hiT = null;
        const olderRelease = "This server runs an older StremioSync release. Update the server or the plugin so both are the same release.";
        sock.onopen = () => {
            opened = true;
            lastFromServer = Clock.mono();
            hiT = setTimeout(() => { if (ws === sock && S.session === sess) fail(olderRelease); }, 6000);
        };
        // the server speaks first: its release, and what a password proof needs
        async function greet(hi) {
            clearTimeout(hiT);
            if (hi.v !== PROTO) { fail("This server runs a different StremioSync release. Update the plugin or the server so both are the same release."); return; }
            if (!soundHi(hi)) { fail(sess.label + " doesn't log in safely, so the plugin won't send anything. Check the server's address."); return; }
            let auth = null;
            if (hi.auth) {
                let h = null;
                try { const k = await keysFor(sess.url, hi.auth); if (k) h = await signHello(k, hi.nonce); } catch (e) { /* treated as none */ }
                if (!h) { needPassword(sess, false); return; }
                auth = h.auth; sentProof = true; expectSig = h.expect;
            }
            // the code never leaves the plugin: a new room gets its tag and keys, a join proves the code
            const r = await Auth.room(sess.code), cn = Auth.nonce(), am = Auth.roomMessage(hi.nonce, cn);
            const room = sess.create ? { roomKeys: { tag: r.tag, stored: Auth.b64(r.stored), server: Auth.b64(r.sk) } }
                : { room: r.tag, roomAuth: { nonce: cn, proof: Auth.b64(await Auth.proof(r.ck, am)) } };
            expectRoomSig = sess.create ? null : Auth.b64(await Auth.serverSig(r.sk, am));
            const id = await slot;
            if (ws !== sock || sock.readyState !== 1) return;
            helloAt = Clock.mono();
            sock.send(JSON.stringify(Object.assign({ t: "hello", v: PROTO, name: settings.name, avatar: myAvatar(), id,
                create: !!sess.create, mode: sess.mode, pauseWhen: settings.pauseWhen, wait: !!settings.waitAll, maxDiff: myMaxDiff() }, room, auth ? { auth } : {})));
            clockBurst();
        }
        sock.onmessage = (ev) => {
            if (ws !== sock) return;
            lastFromServer = Clock.mono();
            let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
            if (m.t === "hi") { greet(m); return; }
            onMsg(m);
        };
        sock.onerror = () => { /* onclose follows */ };
        sock.onclose = () => {
            if (ws !== sock) return;
            clearInterval(burstT);
            ws = null;
            if (!S.session) return;
            if (!opened && S.conn === "connecting" && !S.room) {
                // never connected: probably a bad address or certificate
                fail("Can't reach " + sess.label + ". Check the address, that the server is up, and that it has a valid HTTPS certificate.");
                return;
            }
            S.conn = "reconnecting";
            render();
            scheduleReconnect();
        };
    }
    function fail(msg) {
        settings.active = null; save();
        S.session = null; S.room = null; S.rs = null; S.you = null;
        S.conn = "error"; S.connMsg = msg;
        closeLinks();
        render();
    }
    function leave(silent) {
        if (!silent) { settings.active = null; save(); }
        if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ t: "bye" })); } catch (e) { /* closing */ } }
        S.session = null; S.room = null; S.rs = null; S.you = null;
        S.conn = "idle"; S.connMsg = ""; S.rtt = -1;
        closeLinks();
        sentKey = null;
        if (!silent) render();
    }
    // times go out in room time (left out until the clock is known)
    function send(m) {
        if (typeof m.at === "number") {
            const hosting = !!(nl && nl.hosting());
            m = Object.assign({}, m);
            if (clock.ready || hosting) m.at = Math.round(clock.toRoom(m.at)); else delete m.at;
        }
        if (nl) { nl.send(m); return; }
        if (!ws || ws.readyState !== 1) return;
        ws.send(JSON.stringify(m));
    }

    // room views are numbered; Nostr deltas can arrive out of order, so a gap resyncs after 2 s
    let roomRv = -1, roomPending = [], roomGapSince = 0, resyncAt = 0, arrivals = 0;
    function takeRoom(m) {
        if (m.delta) {
            if (m.rv <= roomRv) return;
            if (!S.room || m.rv > roomRv + 1) { roomPending.push(m); if (!roomGapSince) roomGapSince = Clock.mono(); return; }
            setRoom(Nostr.applyRoomDelta(S.room, m));
        } else {
            if (typeof m.rv === "number" && m.rv < roomRv) return;
            setRoom(m);
        }
        roomPending = roomPending.filter((d) => d.rv > roomRv).sort((a, b) => a.rv - b.rv);
        while (roomPending.length && roomPending[0].rv === roomRv + 1) setRoom(Nostr.applyRoomDelta(S.room, roomPending.shift()));
        if (!roomPending.length) { roomGapSince = 0; resyncAt = 0; }
    }
    let roomAt = 0, rsAt = 0;
    // the newest of the two waiting lists
    const waitIds = () => inRoom() && S.rs && S.rs.hold
        ? ((roomAt >= rsAt || !Array.isArray(S.rs.waiting)) && S.room && Array.isArray(S.room.waiting) ? S.room.waiting : S.rs.waiting || []) : [];
    function setRoom(m) {
        roomAt = ++arrivals;
        if (typeof m.rv === "number") roomRv = m.rv;
        const prevKey = S.room && S.room.media && S.room.media.key;
        S.room = m;
        const key = m.media && m.media.key;
        if (key && key !== prevKey) followPending = true;
        maybeFollow();
        render();
    }
    function checkRoomGap(now) {
        if (!roomGapSince || !inRoom() || now - roomGapSince < 2000 || (resyncAt && now - resyncAt < 3000)) return;
        resyncAt = now;
        note("missed a room update: asking for everything");
        send({ t: "resync" });
    }

    let helloAt = 0;
    function onMsg(m) {
        // room times are kept as sent and converted to local time
        if (m.state && typeof m.state.at === "number") { m.state.rat = m.state.at; m.state.at = clock.toLocal(m.state.at); }
        if (m.room && m.t === "state") takeRoom(m.room);
        switch (m.t) {
            case "pong": onPong(m); return;
            case "beat": {
                if (m.room) takeRoom(m.room);
                const t3 = Clock.mono(), mine = m.clk && S.you && m.clk[S.you];
                if (Array.isArray(mine) && !(nl && nl.hosting())) {
                    for (const x of mine) if (Array.isArray(x) && clock.add(x[0] - clockSalt, x[1], m.s, t3)) S.rtt = Math.round(t3 - (x[0] - clockSalt) - (m.s - x[1]));
                    if (S.rs && typeof S.rs.rat === "number") S.rs.at = clock.toLocal(S.rs.rat);
                }
                if (S.room && typeof m.rv === "number" && m.rv > roomRv && !roomGapSince) roomGapSince = t3;
                return;
            }
            case "welcome":
                // first rough clock reading, from the welcome
                if (!clock.ready && !(nl && nl.hosting()) && typeof m.srv === "number" && helloAt) clock.add(helloAt, m.srv, m.srv, Clock.mono());
                if (m.v !== PROTO) { fail(viaNostr() ? "This room's host runs a different StremioSync release. Both of you need the same release: update the plugin." : "This server runs a different StremioSync release. Update the plugin or the server so both are the same release."); return; }
                if (!viaNostr() && expectSig !== null && m.serverSig !== expectSig) { fail((S.session ? S.session.label : "The server") + " couldn't prove it knows the password, so the plugin didn't trust it. Check the server's address."); return; }
                if (!viaNostr() && expectRoomSig !== null && m.roomSig !== expectRoomSig) { fail((S.session ? S.session.label : "The server") + " couldn't prove it holds this room, so the plugin didn't trust it. Check the server's address."); return; }
                visit.key = null; visit.joined = false; visit.settled = false; // a new room: decided afresh on the next tick
                positionedSeq = null; rdySent = null;
                S.you = m.you; S.conn = "connected"; S.connMsg = ""; retries = 0; restartAt = 0;
                roomRv = -1; roomPending = []; roomGapSince = 0; resyncAt = 0;
                // a server knows rooms only by their tag; Nostr rooms say their code
                if (S.session) { if (viaNostr()) S.session.code = m.room; S.session.create = false; }
                // a server can say what its invites say
                if (S.session && !viaNostr()) S.session.invite = inviteFrom(m.invite);
                settings.lastCode = roomCode();
                if (S.session) settings.active = Object.assign({}, S.session, { create: false, at: Date.now() });
                // remember servers joined by invite
                if (S.session && !S.session.nostr) { const own = serverURL(S.session.label); addServer(!own.err && own.url === S.session.url ? S.session.label : S.session.url); redrawServers(); }
                save();
                // only on joining: a reconnect or a new Nostr host doesn't pull you off what you're watching
                if (followOnWelcome) { followOnWelcome = false; followPending = true; }
                render();
                break;
            case "room": takeRoom(m); break;
            case "state": {
                // the room went on during our catch-up: keep catching up from here
                const wentOn = !!(S.rs && S.rs.catchup && (S.rs.waiting || []).includes(S.you) && !m.state.paused && (m.action === "resume" || m.action === "play"));
                // alone, the room just waited for our own player: close what's left of the load
                const solo = !((S.room && S.room.members) || []).some((x) => x.id !== S.you);
                if (solo && m.action === "resume" && S.rs && S.rs.hold && !S.rs.catchup) settleAfterLoad();
                S.rs = m.state;
                rsAt = ++arrivals;
                if (Array.isArray(m.waiting)) S.rs.waiting = m.waiting;
                if (wentOn) { positionedSeq = m.state.seq; note("the room went on without you: catching up from where you are"); }
                note("room state:", m.action || "?", m.state.paused ? "paused" : "playing", "at", fmt(m.state.pos), m.by ? "by " + (m.byId === S.you ? "you" : "someone") : "");
                const mine = m.byId === S.you;
                if (m.by && !mine && m.action && m.action !== "sync" && m.action !== "revert") {
                    const verbs = { play: "pressed play", pause: "paused", left: "left the player", away: "dropped out, paused for everyone", seek: "jumped to " + fmt(m.state.pos), media: "started " + ((S.room && S.room.media && S.room.media.title) || "a new title"), wait: "opened the title: waiting for them to load", catchup: "is behind: waiting for them to catch up", rate: "set the speed to " + (+(m.state.rate || 1).toFixed(2)) + "×" };
                    if (verbs[m.action]) toast(m.by + " " + verbs[m.action]);
                }
                enforce(true);
                break;
            }
            case "denied": toast(m.msg || "Only the host controls playback", true); break;
            case "restart": restartAt = Clock.mono(); note("the server is restarting: reconnecting in a moment"); break;
            case "error":
                if (m.code === "password" && S.session && !S.session.nostr) needPassword(S.session, sentProof);
                else if (m.code === "noroom" && S.session && !S.session.nostr) fail("No room with " + (settings.hideCode ? "that code" : "code " + Nostr.showCode(S.session.code)) + " on " + S.session.label + ". Check the code, or ask for the invite again.");
                else if (m.code === "taken") fail("Couldn't create the room. Try again.");
                else if (m.code === "noroom" || m.code === "full" || m.code === "version" || m.code === "password" || m.code === "busy") fail(m.msg); // busy: reconnecting would only add to it
                else toast(m.msg || "Error", true);
                break;
        }
    }

    // --- player access
    const isPlayer = () => /^#\/player\//.test(location.hash);

    // built-in mpv over Stremio Enhanced's shell channel, made to look like a <video>
    class MpvShellVideo extends EventTarget {
        constructor(ipc) {
            super();
            this.ipc = ipc; this.id = "stremiosync-mpv";
            this._pos = 0; this._at = 0; this._paused = true; this._speed = 1; this._duration = 0; this.lastUpdate = 0;
            this._seeking = false; this._cache = false;
            // loaded as Stremio sees it: Stremio Enhanced's video-ready for the latest load
            this._loadId = null; this._ready = true;
            this._seekAt = 0; this._seekSeen = false; this._seekTo = null;
            ipc.addEventListener("message", (evt) => this._onMessage(evt && evt.data));
        }
        _send(action, payload) { sendShell(action, payload); }
        _onMessage(raw) {
            let msg = raw;
            if (typeof raw === "string") { try { msg = JSON.parse(raw); } catch (e) { return; } }
            if (!msg || !Array.isArray(msg.args) || !msg.args[1]) return;
            if (msg.args[0] === "mpv-event-video-ready") {
                const { loadId, ready } = msg.args[1];
                if (!Number.isSafeInteger(loadId)) return;
                if (!ready && (this._loadId === null || loadId > this._loadId)) { this._loadId = loadId; this._ready = false; }
                else if (ready && (this._loadId === null || loadId === this._loadId)) { this._pos = this.currentTime; this._at = Clock.mono(); this._loadId = loadId; this._ready = true; }
                return;
            }
            if (msg.args[0] !== "mpv-prop-change") return;
            const { name, data } = msg.args[1];
            const now = Clock.mono();
            if (name === "time-pos") {
                const t = Number(data);
                if (Number.isFinite(t)) {
                    this._pos = t; this._at = now; this.lastUpdate = now;
                    // a seek mpv didn't report as seeking is done once the position gets there
                    if (this._seekAt && !this._seekSeen && (this._seekTo === null || Math.abs(t - this._seekTo) < 1)) this._seekAt = 0;
                }
            } else if (name === "pause") {
                const p = !!data;
                if (p !== this._paused) { this._pos = this.currentTime; this._at = now; this._paused = p; this.dispatchEvent(new Event(p ? "pause" : "play")); }
                this.lastUpdate = now;
            } else if (name === "speed") {
                const s = Number(data); if (s > 0) { this._pos = this.currentTime; this._at = now; this._speed = s; }
            } else if (name === "duration") {
                const d = Number(data); if (Number.isFinite(d)) this._duration = d;
            } else if (name === "path") {
                this._seekAt = 0;
                this._pos = 0; this._at = now; this._duration = 0; this._seeking = false; this._cache = false;
                this.lastUpdate = data ? now : 0; // empty path = stopped
            } else if (name === "seeking") {
                this._pos = this.currentTime; this._at = now; // freeze, or count on from now
                this._seeking = !!data;
                if (data) this._seekSeen = true; else this._seekAt = 0;
                if (!data) this.dispatchEvent(new Event("seeked"));
            } else if (name === "paused-for-cache") {
                this._pos = this.currentTime; this._at = now;
                this._cache = !!data;
            }
        }
        // what goes out to mpv: a new file isn't loaded, and a seek counts as loading until mpv reports it or the position gets there
        noteOut(action, payload) {
            if (!Array.isArray(payload)) return;
            if (action === "mpv-command" && (payload[0] === "loadfile" || payload[0] === "stop")) { this._ready = false; this._seekAt = 0; }
            const cmd = action === "mpv-command" && payload[0] === "seek", prop = action === "mpv-set-prop" && payload[0] === "time-pos";
            if (!cmd && !prop) return;
            const n = Number(payload[1]), rel = cmd && !/absolute/.test(String(payload[2] || ""));
            let to = !Number.isFinite(n) ? null : rel ? this.currentTime + n : n;
            if (to !== null) to = Math.max(0, this._duration > 0 ? Math.min(to, this._duration) : to);
            this._seekAt = Clock.mono(); this._seekSeen = false; this._seekTo = to;
        }
        get _seekPending() { return this._seekAt > 0 && !this._seekSeen; }
        get active() { return this.lastUpdate > 0; }
        get seeking() { return this._seeking || this._seekPending; }
        get readyState() { return !this.active ? 0 : !this._ready || this.seeking || this._cache ? 1 : 4; }
        get paused() { return this._paused; }
        get duration() { return this._duration; }
        get currentTime() {
            if (this._paused || this.seeking || this._cache || !this._ready || !this._at) return this._pos; // not moving while it loads
            return this._pos + Math.min(2, (Clock.mono() - this._at) / 1000) * this._speed;
        }
        set currentTime(t) {
            t = Math.max(0, Number(t) || 0);
            this._pos = t; this._at = Clock.mono();
            this._send("mpv-command", ["seek", String(t), "absolute"]);
        }
        get playbackRate() { return this._speed; }
        set playbackRate(r) {
            r = Number(r); if (!(r > 0)) return;
            this._pos = this.currentTime; this._at = Clock.mono(); this._speed = r;
            this._send("mpv-set-prop", ["speed", r]);
        }
        play() { this._pos = this.currentTime; this._at = Clock.mono(); this._paused = false; this._send("mpv-set-prop", ["pause", false]); return Promise.resolve(); }
        pause() { this._pos = this.currentTime; this._at = Clock.mono(); this._paused = true; this._send("mpv-set-prop", ["pause", true]); }
    }
    let mpvShell = null;
    function shellMpv() {
        if (!mpvShell && window.ipc && typeof window.ipc.postMessage === "function" && typeof window.ipc.addEventListener === "function") {
            mpvShell = new MpvShellVideo(window.ipc);
            log("built-in mpv detected: controlling it through the shell transport");
        }
        return mpvShell;
    }
    if (window.ipc) shellMpv();


    let playerKind = "none";
    function getVideo() {
        if (!isPlayer()) {
            playerKind = "none"; return null;
        }
        const vids = document.querySelectorAll("video");
        for (const v of vids) if (v.id !== "stremio-shell-bridge-video") { playerKind = "html5"; return v; }
        const bridge = document.getElementById("stremio-shell-bridge-video");
        if (bridge) { unguardRate(bridge); playerKind = "mpv-bridge"; return bridge; }
        const m = shellMpv();
        if (m && m.active) { playerKind = "mpv-shell"; return m; }
        playerKind = "none";
        return null;
    }
    // the room only learns <type>/<id>/<videoId>; the stream and add-on URLs (with debrid keys) never leave
    function mediaKey() {
        if (!isPlayer()) return "";
        const parts = location.hash.split("?")[0].split("/");
        if (parts.length >= 7 && parts[5] && parts[6]) return parts.slice(5, 8).filter(Boolean).join("/");
        return parts[2] ? "stream:" + fingerprint(parts[2]) : "";
    }
    function fingerprint(str) { // FNV-1a: can't be turned back into the stream
        let h = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
        return h.toString(36);
    }
    // the title's page, where your own add-ons list sources
    function titlePage(key) {
        if (!key || key.startsWith("stream:")) return null;
        return "#/detail/" + key;
    }
    const onTitlePage = (key) => {
        const page = titlePage(key), here = location.hash.split("?")[0];
        return !!page && (here === page || here === page.replace("#/detail/", "#/metadetails/"));
    };

    // --- the host's file
    // identified by torrent hash, OpenSubtitles hash, or filename + size; only HMAC fingerprints (keyed by the room code) are sent
    function inflateStored(b) {
        const parts = []; let i = 2, n = 0;
        for (;;) {
            if (i + 5 > b.length || ((b[i] >> 1) & 3) !== 0) throw new Error("not stored");
            const last = b[i] & 1, len = b[i + 1] | (b[i + 2] << 8);
            parts.push(b.subarray(i + 5, i + 5 + len)); n += len; i += 5 + len;
            if (last) break;
        }
        const out = new Uint8Array(n); let o = 0;
        for (const p of parts) { out.set(p, o); o += p.length; }
        return new TextDecoder().decode(out);
    }
    async function decodeStream(seg) {
        try {
            const bin = Uint8Array.from(atob(decodeURIComponentSafe(seg)), (c) => c.charCodeAt(0));
            let text;
            try { text = inflateStored(bin); } catch (e) {
                if (typeof DecompressionStream !== "function") return null;
                text = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
            }
            const st = JSON.parse(text);
            return st && typeof st === "object" ? st : null;
        } catch (e) { return null; }
    }
    function sourceSignals(st, key) {
        const out = [], bh = (st && st.behaviorHints) || {};
        const hashes = [];
        if (typeof st.infoHash === "string" && /^[0-9a-f]{40}$/i.test(st.infoHash)) hashes.push(st.infoHash);
        else if (typeof st.url === "string") {
            // 40-hex path segments (debrid links carry the torrent hash)
            let path = ""; try { path = new URL(st.url).pathname; } catch (e) { /* not a URL */ }
            const re = /(?:^|\/)([0-9a-f]{40})(?=\/|$)/gi; let m;
            while ((m = re.exec(path)) && hashes.length < 2) hashes.push(m[1]);
        }
        for (const h of hashes) out.push("torrent|" + h.toLowerCase() + "|" + key);
        if (typeof bh.videoHash === "string" && /^[0-9a-f]{16}$/i.test(bh.videoHash)) out.push("hash|" + bh.videoHash.toLowerCase());
        if (typeof bh.filename === "string" && bh.filename && Number.isFinite(bh.videoSize) && bh.videoSize > 0)
            out.push("file|" + bh.filename.toLowerCase() + "|" + Math.round(bh.videoSize));
        return out.slice(0, 4);
    }
    const printCache = new Map(), macKeys = new Map();
    function macKey(code) {
        if (!macKeys.has(code)) macKeys.set(code, crypto.subtle.importKey("raw", new TextEncoder().encode("stremiosync/source/v1|" + code.toUpperCase()),
            { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
        return macKeys.get(code);
    }
    function sourcePrints(seg, key) {
        const code = roomCode();
        if (!code || !seg || !key || !(crypto && crypto.subtle)) return Promise.resolve([]);
        const id = code + "\n" + key + "\n" + seg;
        if (!printCache.has(id)) {
            if (printCache.size > 600) printCache.clear();
            printCache.set(id, (async () => {
                const st = await decodeStream(seg);
                if (!st) return [];
                const k = await macKey(code), out = [];
                for (const sig of sourceSignals(st, key)) {
                    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(sig)));
                    out.push([...mac.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join(""));
                }
                return out;
            })().catch(() => []));
        }
        return printCache.get(id);
    }
    const streamSeg = (hash) => (hash.split("?")[0].split("/")[2] || "");
    const linkKey = (hash) => { const p = hash.split("?")[0].split("/"); return p.length >= 7 && p[5] && p[6] ? p.slice(5, 8).filter(Boolean).join("/") : ""; };

    let mySrc = { key: null, seg: null, code: null, prints: null }, sentSrc = "", srcSentRv = -2;
    function trackMySource() {
        if (!isPlayer() || !inRoom() || !S.room) return;
        const key = mediaKey(), seg = streamSeg(location.hash);
        if (key === mySrc.key && seg === mySrc.seg && roomCode() === mySrc.code) return;
        const want = { key, seg, code: roomCode(), prints: null };
        mySrc = want;
        sourcePrints(seg, key).then((p) => { if (mySrc === want) want.prints = p; });
    }
    function sendMySource() {
        const rm = S.room && S.room.media;
        if (!isHost() || !rm || !rm.key || mySrc.key !== rm.key || !mySrc.prints || !mySrc.prints.length) return;
        const p = mySrc.prints.join();
        if (p === (rm.src || []).join()) { sentSrc = p; return; }
        // resend if the room view still doesn't have it
        if (p === sentSrc && srcSentRv === roomRv) return;
        sentSrc = p; srcSentRv = roomRv;
        send({ t: "media", key: rm.key, title: rm.title || "", src: mySrc.prints });
    }
    function sameFileAsHost() { // null when unknown
        const rm = S.room && S.room.media;
        if (isHost() || !rm || !rm.src || !rm.src.length || mySrc.key !== rm.key || !mySrc.prints || mediaKey() !== rm.key) return null;
        return mySrc.prints.some((f) => rm.src.includes(f));
    }

    // on the room's title page: mark sources with the host's file, and auto-play the first one
    let pick = null;
    let cantOpen = null; // { key }: the room's title your add-ons can't open
    let page = null;
    let arrivedFromRoom = null;

    // "Play host's version" button next to Stremio's Resume
    let hostBtn = null;
    const QUALITY = /\b(4320p|2160p|1440p|1080p|720p|576p|480p|360p|8k|4k|uhd)\b/i;
    function sourceLabel(src) {
        // "Comet | ElfHosted" → "Comet"
        const chars = [...src.addon.split("|")[0].replace(/\s+/g, " ").trim()];
        const addon = chars.length > 24 ? chars.slice(0, 23).join("").trim() + "…" : chars.join("");
        const q = (QUALITY.exec(src.text) || [])[1] || "";
        return { addon, q: /^\d/.test(q) ? q.toLowerCase() : q.toUpperCase() };
    }
    // Stremio's own card for a source when it's on screen, so Stremio does what a click does; otherwise its link
    function playSource(href) {
        const a = [...document.querySelectorAll('a[href^="#/player/"]')].find((x) => x.getAttribute("href") === href && !hasClass(x, "play-button"));
        if (a) a.click(); else location.hash = href.slice(1);
    }
    function syncHostButton(rm, first) {
        // found by the row's shape: the home page stays mounted underneath
        const actions = [...document.querySelectorAll('[class*="actions-"]')].reverse()
            .find((e) => hasClass(e, "actions-") && [...e.children].some((c) => hasClass(c, "secondary-")));
        const play = actions && [...actions.querySelectorAll('[class*="play-button"]')].find((e) => hasClass(e, "play-button") && !e.classList.contains("stremiosync-hostver"));
        const own = !play;
        if (isHost() || !actions || !rm.src || !rm.src.length) { if (hostBtn) { hostBtn.remove(); hostBtn = null; } return; }
        if (hostBtn && hostBtn.classList.contains("ss-own") !== own) { hostBtn.remove(); hostBtn = null; }
        // only shown while a source has the host's file, like Resume
        if (!first) { if (hostBtn) { hostBtn.remove(); hostBtn = null; } return; }
        const state = "ready";
        if (!hostBtn) {
            const childClass = (prefix) => { const el = play && [...play.querySelectorAll("*")].find((e) => hasClass(e, prefix)); return el ? [...el.classList].find((c) => c.startsWith(prefix)) : ""; };
            hostBtn = document.createElement("div");
            hostBtn.setAttribute("role", "button"); hostBtn.tabIndex = 0;
            hostBtn.className = own ? "stremiosync-hostver ss-own" : [...play.classList].filter((c) => c.startsWith("play-button")).concat("stremiosync-hostver").join(" ");
            const icon = play && play.querySelector("svg");
            let ic;
            if (icon) ic = icon.cloneNode(true);
            else {
                ic = document.createElementNS("http://www.w3.org/2000/svg", "svg"); ic.setAttribute("viewBox", "0 0 24 24");
                const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", "M8 5v14l11-7z"); ic.appendChild(path);
            }
            const label = document.createElement("div"); label.className = childClass("label") + " ss-label";
            const sep = document.createElement("div"); sep.className = childClass("separator") + " ss-sep";
            const sub = document.createElement("div"); sub.className = childClass("sublabel") + " ss-sub";
            const addon = document.createElement("span"); addon.className = "ss-addon";
            const q = document.createElement("span"); q.className = "ss-q";
            sub.append(addon, q);
            hostBtn.append(ic, label, sep, sub);
            const go = () => {
                const m = hostBtn && hostBtn.__src;
                if (!m) return;
                note("Play host's version: your source from", sourceLabel(m).addon);
                if (pick) pick.done = true;
                playSource(m.href);
            };
            hostBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); go(); });
            hostBtn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
            hostBtn.__state = "";
        }
        const group = [...actions.children].find((c) => c !== hostBtn && !hasClass(c, "secondary-"));
        if (group) { if (group.nextSibling !== hostBtn) group.after(hostBtn); }
        else if (actions.firstElementChild !== hostBtn) actions.prepend(hostBtn);
        if (own) {
            const peer = [...actions.querySelectorAll('[class*="secondary-"] > *')].find((e) => e.getBoundingClientRect().height > 0);
            const h = peer ? Math.round(peer.getBoundingClientRect().height) + "px" : "";
            if (hostBtn.style.height !== h) hostBtn.style.height = h;
        }
        hostBtn.__src = first;
        const lab = sourceLabel(first);
        const key = state + "|" + lab.addon + "|" + lab.q;
        if (hostBtn.__state === key) return;
        hostBtn.__state = key;
        const [, label, sep, sub] = hostBtn.children;
        label.textContent = "Play host's version";
        sub.children[0].textContent = lab.addon; sub.children[1].textContent = lab.q;
        sub.children[0].hidden = !lab.addon; sub.children[1].hidden = !lab.q;
        sub.classList.toggle("ss-noq", !lab.q);
        sep.hidden = sub.hidden = state !== "ready" || (!lab.addon && !lab.q);
        hostBtn.classList.toggle("ss-wait", state !== "ready");
        hostBtn.setAttribute("aria-disabled", state === "ready" ? "false" : "true");
        if (lab.addon) hostBtn.title = "Plays " + lab.addon + (lab.q ? " " + lab.q : "") + ", the source of yours with the host's file"; else hostBtn.removeAttribute("title");
    }
    let marksStyled = false;
    async function scanSources() {
        const rm = S.room && S.room.media;
        if (!inRoom() || !rm || !rm.key || !onTitlePage(rm.key)) {
            if (pick && Date.now() - pick.since > 3000) pick = null;
            page = null;
            if (hostBtn) { hostBtn.remove(); hostBtn = null; }
            return;
        }
        if (!marksStyled && document.head) {
            marksStyled = true;
            const st = document.createElement("style");
            st.id = "stremiosync-marks";
            // a yellow ring on matching sources; Stremio's "Last used" flag gets Resume's green
            const y = "var(--notice-color,rgba(246,199,0,1))";
            st.textContent = `a[data-stremiosync-match=""]{position:relative;box-shadow:inset 0 0 0 2px ${y};border-radius:var(--border-radius,.75rem)}
[data-stremiosync-first]{order:-1}
a[class*="last-used-"] [class*="flag-"]{background:var(--action-background-color,rgba(34,179,101,1))!important;color:var(--action-foreground-color,#fff)!important}
.stremiosync-hostver{box-shadow:inset 0 0 0 2px ${y};cursor:pointer;min-width:0;max-width:100%}
.stremiosync-hostver svg{color:${y};fill:${y}}
.stremiosync-hostver .ss-sep{flex:none;width:2px;height:1.25rem;border-radius:1px;background:${y}}
.stremiosync-hostver .ss-sub{flex:0 1 auto;display:flex;align-items:baseline;gap:.4rem;min-width:0;max-width:14rem;overflow:hidden;white-space:nowrap}
.stremiosync-hostver .ss-addon{min-width:0;overflow:hidden;text-overflow:ellipsis}
.stremiosync-hostver .ss-q{flex:none}
.stremiosync-hostver.ss-wait{opacity:.6;cursor:default}
.stremiosync-hostver [hidden]{display:none!important}
.stremiosync-hostver.ss-own{flex:none;display:flex;align-items:center;justify-content:center;gap:.75rem;height:3.5rem;max-width:100%;padding:0 1.75rem;
 box-sizing:border-box;border-radius:999px;background:var(--action-background-color,rgba(34,179,101,1));color:var(--action-foreground-color,#fff);
 font:600 .9375rem/1.2 "PlusJakartaSans","Plus Jakarta Sans",Inter,system-ui,sans-serif;transition:background-color .15s ease}
.stremiosync-hostver.ss-own:not(.ss-wait):hover{background:color-mix(in srgb,var(--action-background-color,rgba(34,179,101,1)) 90%,#fff)}
.stremiosync-hostver.ss-own svg{flex:none;width:1.375rem;height:1.375rem}
.stremiosync-hostver.ss-own .ss-sub{font-weight:500;opacity:.85}
.stremiosync-hostver .ss-label{flex:none;white-space:nowrap}
.stremiosync-hostver.ss-wait .ss-label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
@media (max-width:640px){.stremiosync-hostver .ss-sub:not(.ss-noq) .ss-addon{display:none}.stremiosync-hostver .ss-sub{max-width:9rem}}
@media (max-width:360px){.stremiosync-hostver .ss-sep,.stremiosync-hostver .ss-sub{display:none}}`;
            document.head.appendChild(st);
        }
        const src = await readSources(rm.key);
        // moved on while reading
        if (!S.room || S.room.media !== rm || !onTitlePage(rm.key)) return;
        const want = rm.src || [];
        const links = src.links;
        if (pick && links.length && !pick.firstLinkAt) {
            pick.firstLinkAt = Date.now();
            note("title page: your sources are listed; looking for the host's file (" + (want.length ? want.length + " fingerprints" : "the host's file isn't known") + ")");
        }
        const prints = await Promise.all(links.map((l) => sourcePrints(streamSeg(l.href), rm.key)));
        const matches = want.length ? links.filter((l, i) => prints[i].some((f) => want.includes(f))) : [];
        if (pick && !pick.done && (links.length !== pick.seen || src.answered !== pick.seenAnswered)) {
            pick.seen = links.length; pick.seenAnswered = src.answered;
            note("title page: " + links.length + " sources, " + matches.length + " with the host's file" + (src.answered ? ", every add-on has answered" : ""));
        }
        markSources(new Set(matches.map((l) => l.href)));
        if (!page || page.key !== rm.key) page = { key: rm.key, fromRoom: !!(arrivedFromRoom && arrivedFromRoom.key === rm.key && Date.now() - arrivedFromRoom.at < 5000), scrolled: false };
        syncHostButton(rm, matches[0] || null);
        const firstMark = [...document.querySelectorAll('a[data-stremiosync-match=""]')].find((a) => !hasClass(a, "play-button"));
        if (firstMark && !isHost() && page.fromRoom && !page.scrolled && !(pick && settings.autoSource)) {
            page.scrolled = true;
            try { firstMark.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { /* ignore */ }
        }
        if (links.length && cantOpen && cantOpen.key === rm.key) cantOpen = null;
        // every add-on answered with sources that don't carry the title: none of yours knows it, so it can't be the room's here
        if (src.bare && src.answered && !(cantOpen && cantOpen.key === rm.key)) titleUnknown(rm.key);
        if (!pick || pick.done || pick.key !== rm.key) return;
        if (matches.length) {
            pick.done = true;
            note("playing your source with the host's file");
            toast("Playing the host's file from your sources");
            playSource(matches[0].href);
        } else if (src.answered && !src.bare) {
            pick.done = true;
            note("no source with the host's file:", links.length, "sources for this title,", src.all, "in all");
            toast(want.length ? "None of your sources has the host's file: pick one to watch along" : "Pick a source to watch along");
            hideCover("none of your sources has the host's file");
        }
    }
    // marks Stremio's cards for sources with the host's file (the host's own are matched but not marked) and moves them up with CSS order
    function markSources(hrefs) {
        const shown = !isHost();
        for (const a of document.querySelectorAll('a[href^="#/player/"]')) {
            const match = hrefs.has(a.getAttribute("href")) && !hasClass(a, "play-button");
            if (!match && !a.hasAttribute("data-stremiosync-match") && !a.__ssItem) continue;
            let item = a.__ssItem;
            if (!item && match) {
                item = a;
                while (item.parentElement && item.parentElement !== document.body && !/flex|grid/.test(getComputedStyle(item.parentElement).display)) item = item.parentElement;
                a.__ssItem = item;
            }
            item = item || a;
            if (match) {
                const val = shown ? "" : "self";
                if (a.getAttribute("data-stremiosync-match") !== val) a.setAttribute("data-stremiosync-match", val);
                if (shown !== item.hasAttribute("data-stremiosync-first")) item.toggleAttribute("data-stremiosync-first", shown);
            } else {
                if (a.hasAttribute("data-stremiosync-match")) a.removeAttribute("data-stremiosync-match");
                if (item.hasAttribute("data-stremiosync-first")) item.removeAttribute("data-stremiosync-first");
            }
        }
    }
    // Stremio's core, as window.core (window.services.core.transport in some builds)
    function stremioCore() {
        const c = window.core && typeof window.core.getState === "function" ? window.core
            : window.services && window.services.core && window.services.core.transport;
        return c && typeof c.getState === "function" ? c : null;
    }
    async function coreState(name) {
        try { const c = stremioCore(); return c ? await c.getState(name) : null; } catch (e) { return null; }
    }
    // the title page's sources as Stremio's core holds them (never the add-ons themselves: their addresses can hold keys)
    let srcState = null;
    async function readSources(key) {
        const md = await coreState("meta_details");
        const sel = md && md.selected, mp = sel && sel.metaPath, sp = sel && sel.streamPath;
        const parts = key.split("/").map(decodeURIComponentSafe);
        const here = !!(mp && sp && sp.type === parts[0] && mp.id === parts[1] && sp.id === (parts[2] || parts[1]));
        const groups = here && Array.isArray(md.streams) ? md.streams : [];
        const all = [];
        for (const g of groups) {
            const c = g && g.content;
            if (!c || c.type !== "Ready" || !Array.isArray(c.content)) continue;
            const m = g.addon && g.addon.manifest, addon = m && typeof m.name === "string" ? m.name : "";
            for (const st of c.content) {
                const href = st && st.deepLinks && st.deepLinks.player;
                if (typeof href === "string" && href.startsWith("#/player/")) all.push({ href, addon, text: [st.name, st.description, st.title].filter((x) => typeof x === "string").join("\n") });
            }
        }
        const links = all.filter((l) => linkKey(l.href) === key);
        srcState = {
            key, links, all: all.length,
            // every add-on has answered (none still loading)
            answered: groups.length > 0 && groups.every((g) => g && g.content && g.content.type !== "Loading"),
            bare: !links.length && all.some((l) => !linkKey(l.href)),
        };
        return srcState;
    }
    // none of your add-ons can show the room's title: you stay where you are, the room doesn't wait, the panel says why
    function titleUnknown(key, byAddons) {
        cantOpen = { key, byAddons, checked: Date.now() };
        note("none of your add-ons can open the room's title → staying here; the room doesn't wait for you");
        if (pick) pick.done = true;
        hideCover("none of your add-ons can open this title");
        lastStatus = 0;
        if (uiBuilt && !S.open) toggle();
        else { lastView = ""; render(); }
    }
    let scanning = false;
    setInterval(() => { if (scanning) return; scanning = true; scanSources().finally(() => { scanning = false; }); }, 400);
    function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
    // the player's title as Stremio's core has it
    let playerTitle = "";
    setInterval(async () => {
        if (!isPlayer()) { playerTitle = ""; return; }
        const p = await coreState("player");
        playerTitle = p && typeof p.title === "string" ? p.title.replace(/\s+/g, " ").trim() : "";
    }, 500);
    const mediaTitle = () => playerTitle.slice(0, 120) || mediaKey();
    function fmt(sec) {
        sec = Math.max(0, Math.floor(sec || 0));
        const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
        return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
    }
    // a scheduled start stays at pos until its time
    function expectedPos(now) {
        const r = S.rs;
        if (!r) return 0;
        if (r.paused || now <= r.at) return r.pos;
        return r.pos + (now - r.at) / 1000 * (r.rate || 1);
    }

    // --- taking control of the start
    let load = null;
    // fresh: decide now; otherwise reuse this load's decision
    function startDecision(fresh) {
        const key = mediaKey(), now = Date.now(), vis = currentVisit();
        if (!fresh && load && load.vis === vis) return load;
        const rk = S.room && S.room.media && S.room.media.key;
        const controlled = !!(key && inRoom() && S.rs && rk && rk === key);
        // a new title in a waiting room starts paused; the room starts it once everyone has loaded
        const show = (k) => String(k || "").split("/").slice(0, 2).join("/");
        const nextOfRoom = !!(rk && key && rk !== key && !key.startsWith("stream:") && show(rk) === show(key));
        const holdStart = !controlled && !!key && roomWaits() && (isHost() || nextOfRoom);
        load = { key, vis, at: now, controlled, holdStart, pos: controlled ? Math.max(0, expectedPos(Clock.mono())) : null, paused: controlled ? !!S.rs.paused : null, intended: null };
        note(controlled ? "Stremio starts the room's title → starting it at " + fmt(load.pos) + (load.paused ? ", paused" : ", playing")
            : holdStart ? "Stremio starts " + (isHost() ? "your new title" : "the show's next episode") + " → at its own start, paused until everyone has loaded"
            : "Stremio starts " + (key || "a stream") + " → left as Stremio intends");
        return load;
    }

    // web player: Stremio sets autoplay, then currentTime, before the stream is attached
    const MEDIA = window.HTMLMediaElement && HTMLMediaElement.prototype;
    const rawTime = MEDIA && Object.getOwnPropertyDescriptor(MEDIA, "currentTime");
    const rawAutoplay = MEDIA && Object.getOwnPropertyDescriptor(MEDIA, "autoplay");
    const startingIn = new WeakSet();
    // not currentSrc: it can still show the previous attempt after an unload
    const preload = (el) => el instanceof HTMLVideoElement && el.id !== "stremio-shell-bridge-video" && isPlayer() &&
        !el.getAttribute("src") && el.readyState === 0;
    if (rawTime && rawTime.set && rawAutoplay && rawAutoplay.set) {
        Object.defineProperty(MEDIA, "autoplay", {
            configurable: true, enumerable: rawAutoplay.enumerable, get: rawAutoplay.get,
            set(on) {
                if (preload(this)) {
                    const d = startDecision();
                    startingIn.add(this);
                    if (d.controlled) on = !d.paused;
                    else if (d.holdStart) on = false;
                }
                rawAutoplay.set.call(this, on);
            },
        });
        Object.defineProperty(MEDIA, "currentTime", {
            configurable: true, enumerable: rawTime.enumerable, get: rawTime.get,
            set(t) {
                if (startingIn.has(this)) { // unloading's "0" comes before autoplay
                    startingIn.delete(this);
                    const d = startDecision();
                    if (d.controlled) { t = d.pos; startApplied(d); } else d.intended = Math.max(0, Number(t) || 0);
                } else if (preload(this)) {
                    // no video attached: Stremio loading or unloading, never a seek
                } else if (ctl && !inStremioCommand && !ourCommand && !ourTimeWrite && this === getVideo() && !otherPluginSeek(Number(t))) return;
                rawTime.set.call(this, t);
            },
        });
    }

    // --- built-in mpv shell channel
    let ourShellMessage = false;
    function noteShellOut(data) {
        if (!mpvShell) return;
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return; }
        if (msg && msg.type === 6 && Array.isArray(msg.args)) mpvShell.noteOut(msg.args[0], msg.args[1]);
    }
    function rewriteShellMessage(data) {
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return data; }
        if (!msg || msg.type !== 6 || !Array.isArray(msg.args)) return data;
        if (inStremioCommand || ourCommand || !ctlActive()) return data;
        const [action, payload] = msg.args;
        const seekTo = action === "mpv-command" && Array.isArray(payload) && payload[0] === "seek" && /absolute/.test(String(payload[2] || "")) ? Number(payload[1])
            : action === "mpv-set-prop" && Array.isArray(payload) && payload[0] === "time-pos" ? Number(payload[1]) : NaN;
        if (isFinite(seekTo)) return otherPluginSeek(seekTo) ? data : null;
        return data;
    }
    // --- Stremio's player controller
    // every player command goes through its dispatch; in a room we wrap it and let commands through, change them or drop them
    let ctl = null, ctlDispatch = null, ourCommand = false, inStremioCommand = false, ourTimeWrite = false;
    let loadedAt = 0, lastInputAt = 0;
    const stremioWants = { speed: null };
    ["pointerdown", "keydown"].forEach((t) => window.addEventListener(t, (e) => { if (e.isTrusted) lastInputAt = Date.now(); }, true));
    const ctlActive = () => !!ctl && isPlayer();
    // from here, falling behind is caught up rather than seeked
    const startApplied = (d) => { if (d && d.controlled && S.rs) positionedSeq = S.rs.seq; };
    function adoptController(obj, fn) {
        // the next episode reuses the controller, already wrapped: keep its wrapper
        if (fn && fn.__stremiosyncOrig) { ctl = obj; ctlDispatch = fn.__stremiosyncOrig; return; }
        ctl = obj; ctlDispatch = fn;
        const wrapped = function (action, options) { return gateCommand(this, action, options, fn); };
        wrapped.__stremiosyncOrig = fn;
        Object.defineProperty(obj, "dispatch", { configurable: true, writable: true, enumerable: true, value: wrapped });
        note("Stremio's player controller found: its commands go through the room's rules in a room");
    }
    const isController = (obj, fn) => !!obj && typeof obj.on === "function" && typeof fn === "function" && /setProp/.test(String(fn)) && /commandName|command/.test(String(fn));
    // set while the player page is open and its controller not yet found
    let disarmTrap = () => {};
    function armControllerTrap() {
        const P = Object.prototype;
        if (Object.getOwnPropertyDescriptor(P, "dispatch")) return;
        const disarm = disarmTrap = () => { disarmTrap = () => {}; const d = Object.getOwnPropertyDescriptor(P, "dispatch"); if (d && d.set === trapSet) delete P.dispatch; };
        function trapSet(fn) {
            // the constructor's dispatch assignment lands here; only Stremio's controller gets wrapped
            Object.defineProperty(this, "dispatch", { configurable: true, writable: true, enumerable: true, value: fn });
            // players built inside a command are the controller's inner ones, not the controller
            if (!inStremioCommand && isController(this, fn)) { disarm(); adoptController(this, fn); }
        }
        Object.defineProperty(P, "dispatch", { configurable: true, enumerable: false, get() { return undefined; }, set: trapSet });
    }
    // a player that was already open: found through React's fiber
    function findController() {
        const root = document.querySelector('[class*="player-container"]');
        if (!root) return null;
        const seen = new Set();
        for (const el of [root, ...root.querySelectorAll("*")]) {
            const k = Object.keys(el).find((x) => x.startsWith("__reactFiber$"));
            if (!k) continue;
            for (let f = el[k]; f && !seen.has(f); f = f.return) {
                seen.add(f);
                for (let h = f.memoizedState; h && typeof h === "object" && "next" in h; h = h.next) {
                    const st = h.memoizedState, c = st && typeof st === "object" && "current" in st ? st.current : null;
                    if (c && typeof c.dispatch === "function" && typeof c.destroy === "function" && typeof c.on === "function") return c;
                }
            }
        }
        return null;
    }
    function syncController() {
        if (!isPlayer()) { ctl = null; ctlDispatch = null; disarmTrap(); return; }
        if (ctl) return;
        const c = findController();
        if (c) adoptController(c, c.dispatch);
    }
    window.addEventListener("hashchange", () => {
        ctl = null; ctlDispatch = null;
        if (!isPlayer()) { disarmTrap(); return; }
        // the next episode keeps the player open, and its controller
        const c = findController();
        if (c && c.dispatch && c.dispatch.__stremiosyncOrig) adoptController(c, c.dispatch);
        else armControllerTrap();
    });
    if (isPlayer()) setTimeout(syncController, 0);
    // our own command, through Stremio so its controls stay in step. false: no controller
    function stremioCommand(propName, propValue) {
        if (!ctlActive() || !ctlDispatch) return false;
        ourCommand = true;
        try { ctlDispatch.call(ctl, { type: "setProp", propName, propValue }); } catch (e) { log("command", e); } finally { ourCommand = false; }
        return true;
    }
    const roomGate = () => inRoom() && !!S.rs && sameMedia();
    function gateCommand(self, action, options, orig) {
        let called = false;
        const pass = (a) => { called = true; inStremioCommand = true; try { return orig.call(self, a, options); } finally { inStremioCommand = false; } };
        if (ourCommand || !action || typeof action !== "object") return pass(action);
        try {
            if (action.type === "command" && action.commandName === "load") { loadedAt = Date.now(); return pass(startCommand(action)); }
            if (action.type !== "setProp") return pass(action);
            const name = action.propName, val = action.propValue;
            if (name === "playbackSpeed") {
                // the first speed after a load is Stremio restoring its saved speed; use the room's pace instead
                const restore = !!loadedAt && lastInputAt < loadedAt;
                loadedAt = 0;
                if (!restore) stremioWants.speed = val;
                if (!roomGate()) return pass(action);
                if (restore) return pass(Object.assign({}, action, { propValue: S.rs.rate || 1 }));
                const r = userRate(val, getVideo());
                if (r === null || r === val) return pass(action);
                return pass(Object.assign({}, action, { propValue: r }));
            }
            if (name !== "paused" && name !== "time") return pass(action);
            if (!roomGate()) return pass(action);
            const v = getVideo();
            if (!v) return pass(action);
            if (name === "paused") {
                const type = val ? "pause" : "play";
                if (waitLocked()) { pulseWait(); note("your", type, "does nothing: the room is waiting"); return undefined; }
                if (!canControl()) { note("your", type, "refused: only the host controls playback"); toast("Only the host controls playback", true); return undefined; }
                const playing = !S.rs.paused || catchingUp();
                if ((type === "play") === playing) return pass(action);
                note("you pressed", type);
                const r = localAction(type, v, { viaStremio: true });
                if (r && r.held) return undefined; // the room's scheduled start plays it
                pending.paused = !!val; pending.pausedAt = Date.now();
                return pass(action);
            }
            if (!canControl()) { note("your seek refused: only the host controls playback"); toast("Only the host controls playback", true); return undefined; }
            const pos = Math.max(0, Number(val) || 0) / 1000; // ms
            note("you skipped to", fmt(pos));
            pending.pos = pos; pending.posAt = Date.now();
            localAction("seek", v, { pos, viaStremio: true });
            return pass(action);
        } catch (e) {
            if (called) throw e; // Stremio's own error: never run its command twice
            log("gate", e); return pass(action);
        }
    }
    // in a room, the load starts at the room's position and play state
    function startCommand(action) {
        const d = startDecision(true);
        const args = action.commandArgs || {};
        if (d.controlled) {
            note("Stremio loads the room's title → starting at " + fmt(d.pos) + (d.paused ? ", paused" : ", playing"));
            startApplied(d);
            return Object.assign({}, action, { commandArgs: Object.assign({}, args, { time: Math.round(d.pos * 1000), autoplay: !d.paused }) });
        }
        if (typeof args.time === "number") d.intended = args.time / 1000;
        if (d.holdStart) { return Object.assign({}, action, { commandArgs: Object.assign({}, args, { autoplay: false }) }); }
        return action;
    }
    // another plugin moving the player (e.g. an intro skipper): treated as your seek. false: refused
    function otherPluginSeek(t) {
        if (!roomGate() || !isFinite(t)) return true;
        if (!canControl()) { note("another plugin's seek refused: only the host controls playback"); return false; }
        const pos = Math.max(0, t);
        note("another plugin skipped to", fmt(pos), "→ sent to the room");
        pending.pos = pos; pending.posAt = Date.now();
        const v = getVideo();
        if (v) localAction("seek", v, { pos, viaStremio: true });
        return true;
    }
    // when the room lets go of the player, restore the speed Stremio asked for
    let gateWas = false;
    function syncHandover() {
        const now = ctlActive() && roomGate();
        if (gateWas && !now && ctlActive() && stremioWants.speed !== null) {
            const v = getVideo();
            if (v && Math.abs(realRate(v) - stremioWants.speed) > 0.001) { note("the room let go: back to the speed Stremio asked for"); stremioCommand("playbackSpeed", stremioWants.speed); }
        }
        gateWas = now;
    }

    function sendShell(action, payload) {
        const ipc = window.ipc;
        if (!ipc || typeof ipc.postMessage !== "function") return;
        if (mpvShell) mpvShell.noteOut(action, payload);
        ourShellMessage = true;
        try { ipc.postMessage(JSON.stringify({ type: 6, args: [action, payload] })); } catch (e) { /* ignore */ } finally { ourShellMessage = false; }
    }
    function wrapShellChannel() {
        [[window.ipc, "postMessage"], [window.qt && window.qt.webChannelTransport, "send"]].forEach(([obj, name]) => {
            if (!obj || typeof obj[name] !== "function" || obj[name].__stremiosync) return;
            const orig = obj[name];
            const wrapped = function (data) {
                if (!ourShellMessage) noteShellOut(data);
                const out = ourShellMessage ? data : rewriteShellMessage(data);
                if (out === null) return undefined;
                return orig.call(this, out);
            };
            wrapped.__stremiosync = true;
            try { obj[name] = wrapped; } catch (e) { /* read-only */ }
        });
    }
    wrapShellChannel();
    setInterval(wrapShellChannel, 2000); // the channel can appear late

    // --- sync engine
    let lastSeekFix = 0, last = null;
    // the room state this player was put in place for; after that, gaps are caught up rather than seeked
    let positionedSeq = null, rdySent = null, lastPicking = false;
    let curKey = "", sentKey = null, warnedKey = null, lastStatus = 0;
    const hooked = new WeakSet();
    let followPending = false, followOnWelcome = false;
    let visit = { key: null, since: 0, joined: false, settled: false };
    let pending = { paused: null, pausedAt: 0, pos: null, posAt: 0 };

    function sameMedia() {
        const rk = S.room && S.room.media && S.room.media.key, key = mediaKey();
        return !!key && (rk === key || (!rk && isHost()));
    }
    // leave the player alone between streams and at the end
    const BRIDGE = "stremio-shell-bridge-video";
    // the bridge always says it's loaded: mpv's own reports on the shell channel say whether it is
    const mpvSays = (v) => v.id === BRIDGE && !!mpvShell && mpvShell.active;
    const readyOf = (v) => !v ? 0 : mpvSays(v) ? mpvShell.readyState : typeof v.readyState === "number" ? v.readyState : 4;
    const seekingOf = (v) => !!v && (!!v.seeking || (mpvSays(v) && mpvShell.seeking));
    const betweenStreams = (v) => !!v && typeof HTMLMediaElement !== "undefined" && v instanceof HTMLMediaElement &&
        v.id !== BRIDGE && (!v.currentSrc || v.readyState === 0);
    const atEnd = (v) => !!v && (v.ended === true ||
        (v.paused && v.duration > 0 && isFinite(v.duration) && (v.currentTime || 0) >= v.duration - 0.5));
    const pastEnd = (v, pos) => !!v && v.duration > 0 && isFinite(v.duration) && pos >= v.duration - 0.5;

    // follow the host to their title
    function maybeFollow() {
        if (!followPending || !settings.autoFollow || isHost() || !S.room || !S.room.media) return;
        const key = S.room.media.key, page = titlePage(key);
        if (!page) return;
        followPending = false;
        if (mediaKey() === key || onTitlePage(key)) return;
        openTitle(key);
    }
    // whether any of your add-ons can show this title, as Stremio decides for its title page; null when it can't be told
    async function addonsKnow(key) {
        try {
            const core = stremioCore();
            if (!core) return null;
            const ctx = await core.getState("ctx");
            const addons = ctx && ctx.profile && ctx.profile.addons;
            if (!Array.isArray(addons)) return null;
            const type = key.split("/")[0], id = decodeURIComponentSafe(key.split("/")[1] || "");
            const fits = (types, prefixes) => Array.isArray(types) && types.includes(type) && (!Array.isArray(prefixes) || prefixes.some((x) => id.startsWith(x)));
            return addons.some((a) => {
                const m = a && a.manifest;
                return !!m && Array.isArray(m.resources) && m.resources.some((r) => r === "meta" ? fits(m.types, m.idPrefixes)
                    : !!r && r.name === "meta" && fits(r.types || m.types, r.idPrefixes || m.idPrefixes));
            });
        } catch (e) { return null; }
    }
    let opening = null, lastFollow = false;
    function openTitle(key) {
        const page = titlePage(key);
        if (!page || opening === key) return; // one at a time: a second would pull you off what the first opened
        opening = key;
        addonsKnow(key).then((known) => {
            opening = null;
            if (!S.room || !S.room.media || S.room.media.key !== key || mediaKey() === key) return; // moved on, or already there
            if (known === false) titleUnknown(key, true);
            else goOpenTitle(key, page);
        });
    }
    function goOpenTitle(key, page) {
        if (S.open) toggle();
        noteVolume(getVideo());
        if (lastVolume) carryVolume = { ...lastVolume, key, until: Date.now() + 120000 };
        pick = settings.autoSource ? { key, since: Date.now(), firstLinkAt: 0, done: false } : null;
        arrivedFromRoom = { key, at: Date.now() };
        goToTitle(key, page);
        const name = (S.room && S.room.media && S.room.media.title) || "the host's title";
        if (settings.autoSource) showCover(key, name);
        else toast("Opening " + name + ": pick a source (the host's file is marked)");
    }

    // the cover hides the title page while we look for the host's file; lifted on play, no match, 20 s, Escape or leaving
    let cover = null;
    function showCover(key, name) {
        if (!uiBuilt) return;
        // moved out of the player, which is about to go
        if (hostEl.parentNode !== document.documentElement) document.documentElement.appendChild(hostEl);
        const el = root.getElementById("cover");
        el.querySelector(".cover-title").textContent = name;
        el.querySelector(".cover-sub").textContent = "Finding the host's file in your sources…";
        el.hidden = false; el.classList.remove("leaving");
        cover = { key, since: Date.now() };
        const b = el.querySelector('[data-a="showsources"]');
        if (!b.__wired) { b.__wired = true; b.addEventListener("click", (e) => { e.stopPropagation(); if (pick) pick.done = true; hideCover("you asked to see the sources"); }); }
    }
    function hideCover(why) {
        if (!cover || !uiBuilt) return;
        cover = null;
        const el = root.getElementById("cover");
        el.classList.add("leaving");
        setTimeout(() => { if (!cover) { el.hidden = true; el.classList.remove("leaving"); } }, 250);
        if (why) note("cover lifted: " + why);
    }
    function syncCover() {
        if (!cover) return;
        if (!inRoom()) return hideCover("you left the room");
        const h = location.hash;
        if (isPlayer()) return hideCover("the host's file is playing");
        if (!(h === "#/" || h === "" || onTitlePage(cover.key))) return hideCover("you went elsewhere");
        if (!pick || pick.key !== cover.key) return hideCover("the room moved on");
        if (Date.now() - cover.since > 20000) { pick.done = true; toast("Your add-ons are taking long: pick a source to watch along"); return hideCover("add-ons too slow"); }
    }
    setInterval(syncCover, 200);
    window.addEventListener("keydown", (e) => { if (cover && e.key === "Escape" && e.isTrusted) { e.stopImmediatePropagation(); e.preventDefault(); if (pick) pick.done = true; hideCover("you asked to see the sources"); } }, true);

    // from the player, go home first: opening a title page straight away can leave its sources loading forever
    let titleNav = 0;
    // Stremio's core has closed the player (or can't be read)
    const playerGone = async () => { if (isPlayer()) return false; const p = await coreState("player"); return !(p && p.selected); };
    let following = null;
    function goToTitle(key, page, retry) {
        const nav = ++titleNav;
        following = { key, since: Date.now() };
        const arrive = () => {
            if (nav !== titleNav) return;
            if (pick && pick.key === key) pick.since = Date.now();
            if (arrivedFromRoom && arrivedFromRoom.key === key) arrivedFromRoom.at = Date.now();
            location.hash = page.slice(1);
            if (retry) return;
            // Stremio sometimes never loads a title page opened right after the player: one more try
            setTimeout(async () => {
                if (nav !== titleNav || !onTitlePage(key)) return;
                const src = await readSources(key);
                if (nav !== titleNav || !onTitlePage(key) || src.links.length || src.answered) return;
                note("title page still without sources after 6 s → opening it again");
                goToTitle(key, page, true);
            }, 6000);
        };
        if (!isPlayer() && !retry) { arrive(); return; }
        note(retry ? "reopening the title page" : "leaving the player first, then opening the title");
        location.hash = "/";
        const wait = async () => {
            if (nav !== titleNav) return;
            if (await playerGone()) { arrive(); return; }
            setTimeout(wait, 100);
        };
        setTimeout(wait, 100);
    }

    // the title open when the plugin loaded, until the first navigation: its load came before us
    let bootKey = null, opened = { key: null, at: 0 };
    window.addEventListener("hashchange", () => { bootKey = null; });
    function currentVisit() {
        const key = mediaKey();
        if (visit.key !== key) {
            const rk = S.room && S.room.media && S.room.media.key;
            // joined: the room was already on this title
            // when the title was opened: a new room's visit starts afresh on the same video
            if (opened.key !== key) opened = { key, at: Date.now() };
            visit = { key, since: Date.now(), openedAt: opened.at, joined: !!(key && inRoom() && S.rs && rk === key), settled: false, atBoot: !!key && key === bootKey };
            pending = { paused: null, pausedAt: 0, pos: null, posAt: 0 };
            appliedRate = null; rateQueue = [];
            if (key) note("entered", key, "→", visit.joined ? "the room's title" : "a title the room isn't on", S.rs ? "(room " + (S.rs.paused ? "paused" : "playing") + ")" : "");
        }
        return visit;
    }
    const isOurSeek = (t) => pending.pos !== null && Math.abs(t - pending.pos) < 3;
    const hostStarting = () => isHost() && !visit.joined && !visit.settled;
    // the host's new title has reached Stremio's start and is playing (or has been steady for 2.5 s)
    function hostStartReady(v, vis) {
        if (betweenStreams(v) || atEnd(v) || seekingOf(v)) return false;
        const t = v.currentTime || 0;
        // Stremio's start in this visit, since the room began: settled once the player is there
        const L = load && load.vis === vis && !load.controlled && load.at >= (S.sessionAt || 0) ? load : null;
        const intended = L && L.intended !== null ? L.intended : 0;
        if (L && L.holdStart) return readyOf(v) >= 3 && Math.abs(t - intended) < 1.5;
        if (L) return (readyOf(v) >= 3 || !v.paused) && t > intended - 1.5;
        // a video already open when the room began, or when the plugin loaded: as soon as it's loaded
        if (vis.openedAt < (S.sessionAt || 0) || vis.atBoot) return readyOf(v) >= 3 || !v.paused;
        // otherwise its load is still to come (the last title's video can still be playing), unless there's no controller to see it
        return !ctl && (readyOf(v) >= 3 || !v.paused);
    }

    // in a paused room, pause any play we didn't start inside its own play event
    function holdPaused(v) {
        const vis = currentVisit(), rk = S.room && S.room.media && S.room.media.key;
        if (v.paused || !vis.joined || !inRoom() || !S.rs || !S.rs.paused || rk !== vis.key) return;
        if (catchingUp() || (pending.paused === false && Date.now() - pending.pausedAt < 3000)) return;
        note("play held (paused)");
        pending.paused = true; pending.pausedAt = Date.now();
        try { v.autoplay = false; v.pause(); } catch (e) { /* ignore */ }
    }
    // new web players start at full volume: carry the volume over when we open the title
    let lastVolume = null, carryVolume = null;
    function noteVolume(v) {
        if (carryVolume || !inRoom() || !v || v.id === BRIDGE || !(v instanceof HTMLMediaElement) || v.readyState < 1) return;
        lastVolume = { volume: v.volume, muted: v.muted };
    }
    function restoreVolume(v) {
        const c = carryVolume;
        if (!c || v.id === BRIDGE || !(v instanceof HTMLMediaElement)) return;
        if (Date.now() > c.until) { carryVolume = null; return; }
        if (mediaKey() !== c.key) return;
        const apply = () => {
            if (carryVolume !== c || mediaKey() !== c.key) return;
            carryVolume = null;
            if (Math.abs(v.volume - c.volume) < 0.005 && v.muted === c.muted) return;
            v.volume = c.volume; v.muted = c.muted;
            note("kept your volume at " + Math.round(c.volume * 100) + "%" + (c.muted ? ", muted" : "") + " (a new player opened for the room's title)");
        };
        if (v.readyState >= 1) apply(); else v.addEventListener("loadedmetadata", apply, { once: true });
    }
    // web player: position from the shown frame, which is more precise than currentTime
    const frames = new WeakMap();
    function watchFrames(v) {
        if (frames.has(v) || typeof v.requestVideoFrameCallback !== "function") return;
        frames.set(v, null);
        const onFrame = (now, md) => {
            frames.set(v, { media: md.mediaTime, at: typeof md.presentationTime === "number" ? md.presentationTime : now });
            try { v.requestVideoFrameCallback(onFrame); } catch (e) { /* gone */ }
        };
        try { v.requestVideoFrameCallback(onFrame); } catch (e) { /* not supported */ }
    }
    // players that report positions in steps (the mpv stand-in): extrapolate from the last report
    const reported = new WeakMap();
    function noteReport(v) {
        try {
            const t = v.currentTime || 0, r = reported.get(v);
            if (!r || t !== r.t) reported.set(v, { t, at: performance.now() });
        } catch (e) { /* ignore */ }
    }
    function posOf(v) {
        const f = frames.get(v);
        if (f && !v.paused && !v.seeking) {
            const age = performance.now() - f.at;
            if (age >= 0 && age < 250) return f.media + age / 1000 * (realRate(v));
        }
        const t = v.currentTime || 0, r = reported.get(v);
        if (r && r.t === t && !v.paused && !seekingOf(v) && readyOf(v) >= 3) {
            const age = performance.now() - r.at;
            if (age >= 0 && age < 1000) return t + age / 1000 * realRate(v);
        }
        return t;
    }
    function hook(v) {
        if (hooked.has(v)) return;
        hooked.add(v);
        watchFrames(v);
        v.addEventListener("timeupdate", () => noteReport(v));
        // no frame callbacks: sample every animation frame instead
        if (v.id === BRIDGE || typeof v.requestVideoFrameCallback !== "function") {
            const sample = () => { if (!v.isConnected) return; noteReport(v); requestAnimationFrame(sample); };
            requestAnimationFrame(sample);
        }
        guardRate(v);
        restoreVolume(v);
        v.addEventListener("play", () => holdPaused(v));
        v.addEventListener("playing", () => holdPaused(v));
        const kick = () => setTimeout(tick, 0);
        ["play", "pause", "seeked"].forEach(e => v.addEventListener(e, kick));
    }
    new MutationObserver((records) => {
        if (!isPlayer()) return;
        for (const r of records) for (const n of r.addedNodes) {
            const vids = n.nodeName === "VIDEO" ? [n] : n.querySelectorAll ? n.querySelectorAll("video") : [];
            for (const v of vids) {
                if (v.id === "stremio-shell-bridge-video") continue;
                const vis = currentVisit();
                if (vis.joined && S.rs && S.rs.paused) { try { v.autoplay = false; } catch (e) { /* ignore */ } }
                holdPaused(v);
                // deferred: the mpv stand-in gets its id right after it's added
                setTimeout(() => { if (v.isConnected && v.id !== "stremio-shell-bridge-video") hook(v); }, 0);
            }
        }
    }).observe(document.documentElement, { childList: true, subtree: true });

    function applyPlay(v, shouldPause) {
        pending.paused = !!shouldPause; pending.pausedAt = Date.now();
        if (stremioCommand("paused", !!shouldPause)) return;
        try {
            if (shouldPause) v.pause();
            else { const p = v.play(); if (p && p.catch) p.catch(() => { }); }
        } catch (e) { /* ignore */ }
    }
    function applySeek(v, pos) {
        note("seeking your player", fmt(v.currentTime || 0), "→", fmt(pos), "(room position)");
        pending.pos = Math.max(0, pos); pending.posAt = Date.now();
        lastSeekFix = Date.now();
        positionedSeq = S.rs ? S.rs.seq : null;
        if (stremioCommand("time", Math.round(Math.max(0, pos) * 1000))) return; // ms
        ourTimeWrite = true;
        try { v.currentTime = Math.max(0, pos); } catch (e) { /* ignore */ } finally { ourTimeWrite = false; }
    }

    function enforce(fromServer) {
        const v = getVideo();
        if (!v || !S.rs || !inRoom() || !sameMedia()) return;
        currentVisit();
        if (hostStarting()) return;
        if (betweenStreams(v) || atEnd(v)) return;
        const now = Clock.mono();
        const exp = expectedPos(now);
        if (pastEnd(v, exp)) return;
        // the room waits for us: play on (faster) up to its position
        if (catchingUp()) { catchUpTo(v, S.rs.pos); return; }
        if (!S.rs.paused && S.rs.at > now + 2) { awaitStart(v, now); return; }
        if (v.paused !== !!S.rs.paused) applyPlay(v, !!S.rs.paused);
        // a seek to this spot is already on its way (the player still shows where it was)
        const seekUnderway = pending.pos !== null && Date.now() - pending.posAt < 5000 && Math.abs(pending.pos - exp) < 1;
        const drift = seekUnderway ? 0 : posOf(v) - exp;
        const buffering = !v.paused && readyOf(v) < 3;
        const bigLimit = S.rs.paused ? pausedLimit(v) : positionedSeq === S.rs.seq ? Math.max(1.0, catchupAt() + 2) : 1.0;
        const base = S.rs.rate || 1;
        // behind only because of loading at this spot: catch up instead of seeking again
        const loadingGap = !S.rs.paused && positionedSeq === S.rs.seq && drift < 0 && -drift <= jumpLimit();
        // too far behind: the room is about to wait for us
        const roomWaitsForMe = !S.rs.paused && positionedSeq === S.rs.seq && drift < 0 && maxDiffNow() > 0 && -drift > maxDiffNow() && !((S.room && S.room.excused) || []).includes(S.you);
        if (roomWaitsForMe) { catchup(v, drift, now, base); return; }
        if (Math.abs(drift) > bigLimit && !loadingGap && (fromServer || Date.now() - lastSeekFix > 2500) && !(buffering && !fromServer)) {
            applySeek(v, exp);
            catchupOff(v);
        } else {
            if (Math.abs(drift) <= bigLimit) positionedSeq = S.rs.seq;
            catchup(v, S.rs.paused || buffering ? 0 : drift, now, base);
        }
        // the room's pace, unless catch-up is adjusting the speed
        const pace = (S.rs && S.rs.rate) || 1;
        if (!nudged && Math.abs(realRate(v) - pace) > 0.001) { note("room speed", pace + "x"); setRate(v, pace); }
    }

    // how far off a paused player may be: 0.4 s (a seek can make a browser player reload); mpv seeks paused cheaply,
    // and its loads start at whole seconds, so it's put exactly in place
    const pausedLimit = (v) => v.id === BRIDGE || v === mpvShell ? 0.1 : 0.4;
    // scheduled start: hold paused at the start and play at the agreed moment
    let startTimer = null;
    function awaitStart(v, now) {
        if (!v.paused) applyPlay(v, true);
        if (Math.abs(posOf(v) - S.rs.pos) > pausedLimit(v)) applySeek(v, S.rs.pos);
        const seq = S.rs.seq, at = S.rs.at;
        if (startTimer && startTimer.seq === seq && Math.abs(startTimer.at - at) < 1) return;
        if (startTimer) clearTimeout(startTimer.id);
        startTimer = { seq, at, id: setTimeout(() => {
            startTimer = null;
            if (!S.rs || S.rs.paused || S.rs.seq !== seq) return;
            const p = getVideo();
            if (p && p.paused) { applyPlay(p, false); note("started together with the room"); settleAfterLoad(); } // a player can take a moment to start
            enforce(false);
        }, Math.max(0, at - now)) };
    }

    const maxDiffNow = () => (inRoom() && S.room && S.room.maxDiff > 0 ? S.room.maxDiff : 0);
    const catchingUp = () => !!(S.rs && S.rs.hold && S.rs.catchup && (S.rs.waiting || []).includes(S.you));
    // play on faster up to where the room waits, then stop there
    function catchUpTo(v, target) {
        const t = posOf(v), gap = target - t, base = S.rs.rate || 1;
        if (gap > 0.3) {
            if (v.paused) applyPlay(v, false);
            setRate(v, base * (gap > 1.5 ? 1.25 : 1.1)); nudged = { v, base };
            catchupOn = true;
            setPace(1, gap, "everyone is waiting for you");
        } else {
            catchupOff();
            if (!v.paused) applyPlay(v, true);
            if (Math.abs(t - target) > 0.4) applySeek(v, target);
        }
    }

    // catch-up after 1.5 s beyond the threshold, at 1.1x (1.25x when far behind) until within 0.06 s.
    // Ahead has no tolerance: eased back at 0.9x from 0.05 s ahead until in step.
    const CATCHUP_DONE = 0.06, CATCHUP_AFTER_MS = 1500, AHEAD_START = 0.05, AHEAD_DONE = 0.02;
    const catchupAt = () => { const n = Number(settings.catchupAt); return isFinite(n) && n > 0 ? n : 1; };
    const jumpLimit = () => { const n = Number(settings.jumpBehind); return isFinite(n) && n > 0 ? n : Infinity; };
    const catchupRate = (drift) => drift > 0 ? 0.9 : drift < -1.5 ? 1.25 : 1.1;
    let catchupOn = false, catchupSince = 0, nudged = null;
    // gap readout: hold to catch up while held, click to jump; both aim for 0
    const MANUAL_DONE = 0.03;
    let holdCatch = false, holdAuto = false, jumpCatch = false, jumpCatchUntil = 0, jumpSettleAt = 0, jumpSteadySince = 0;
    // close what loading after a seek costs, down to 0 (see catchup)
    function settleAfterLoad() { jumpCatch = true; jumpCatchUntil = Date.now() + 30000; jumpSettleAt = Date.now() + 300; jumpSteadySince = 0; }
    function catchup(v, drift, now, base) {
        const a = Math.abs(drift);
        if (jumpCatch && Date.now() > jumpCatchUntil) { jumpCatch = false; note("catching up after the jump: given up after 30 s"); catchupOff(v); return; }
        if (holdCatch || jumpCatch) {
            if (drift === 0 && !S.rs.paused) return; // loading after a jump
            if (jumpCatch && (Date.now() < jumpSettleAt || seekingOf(v) || readyOf(v) < 3)) return; // judge once the jump has loaded
            if (a <= MANUAL_DONE) {
                // after a jump, done once steady for 2 s: a fresh seek often stutters while its buffer fills
                if (jumpCatch && !jumpSteadySince) jumpSteadySince = Date.now();
                if (jumpCatch && Date.now() - jumpSteadySince >= 2000) { jumpCatch = false; note("caught up with the room after the jump"); }
                catchupOff(v);
                return;
            }
            jumpSteadySince = 0;
            catchupOn = true;
            setPace(drift < 0 ? 1 : -1, a);
            setRate(v, base * catchupRate(drift));
            nudged = { v, base };
            return;
        }
        if (catchupOn) {
            if (drift > 0 ? drift <= AHEAD_DONE : a < CATCHUP_DONE || drift === 0) { catchupOff(v); return; }
            setPace(drift < 0 ? 1 : -1, a);
            setRate(v, base * catchupRate(drift));
            nudged = { v, base };
            return;
        }
        // behind within the threshold (or barely ahead) the player is never touched
        if (drift > 0 ? drift <= AHEAD_START : a <= catchupAt()) { catchupSince = 0; if (nudged) restoreRate(); return; }
        if (nudged) restoreRate();
        if (!catchupSince) { catchupSince = now; return; }
        if (now - catchupSince < CATCHUP_AFTER_MS || !uiBuilt) return;
        catchupOn = true;
        setPace(drift < 0 ? 1 : -1, a);
        setRate(v, base * catchupRate(drift));
        nudged = { v, base };
    }
    function restoreRate() {
        if (!nudged) return;
        const n = nudged; nudged = null;
        try { setRate(n.v, n.base, true); } catch (e) { /* ignore */ }
    }
    function catchupOff() { if (catchupOn) { catchupOn = false; setPace(0); } catchupSince = 0; restoreRate(); }
    const gapReady = () => { const v = getVideo(); return v && S.rs && inRoom() && sameMedia() && !catchingUp() ? v : null; };
    function gapJump() {
        const v = gapReady();
        if (!v) return;
        note("your gap clicked: jumping to the room");
        holdCatch = false; jumpCatch = false; catchupOff(v);
        applySeek(v, S.rs.paused ? S.rs.pos : expectedPos(Clock.mono()));
        if (!S.rs.paused) settleAfterLoad();
        paintPace();
    }
    function gapHoldStart() {
        const v = gapReady();
        if (!v || S.rs.paused) return;
        note("your gap held: catching up while held");
        holdAuto = catchupOn && !jumpCatch; // an automatic catch-up was already running
        jumpCatch = false; holdCatch = true;
        enforce(false);
    }
    function gapHoldEnd() {
        if (!holdCatch) return;
        holdCatch = false;
        if (holdAuto && catchupOn) { note("your gap let go: back to the automatic catch-up"); return; } // it finishes as it would have
        note("your gap let go: catching up stopped");
        catchupOff(getVideo());
    }
    const GAP_TIP = "Click: jump to the room. Hold: catch up while held.";
    // click or hold (400 ms, like Stremio) on the gap readout
    function bindGap(el) {
        if (el.__gap) return;
        el.__gap = true;
        let t = null, held = false;
        const stop = (e) => { e.stopPropagation(); };
        const release = () => { clearTimeout(t); t = null; if (held) { held = false; gapHoldEnd(); } };
        el.addEventListener("pointerdown", (e) => {
            stop(e);
            if (e.button !== 0) return;
            held = false; clearTimeout(t);
            try { el.setPointerCapture(e.pointerId); } catch (x) { /* ignore */ } // let go anywhere: still the release
            t = setTimeout(() => { t = null; held = true; gapHoldStart(); }, 400);
        });
        el.addEventListener("pointerup", (e) => {
            stop(e);
            if (t) { clearTimeout(t); t = null; gapJump(); return; }
            release();
        });
        el.addEventListener("pointercancel", release);
        el.addEventListener("lostpointercapture", release);
        ["click", "dblclick", "mousedown", "mouseup"].forEach((ev) => el.addEventListener(ev, stop));
    }

    // --- gap readout
    // white unless catching up, then shading to red as the gap reaches the max
    let pace = null;
    function setPace(dir, gap, why) {
        pace = dir ? { dir, gap, why } : null;
        paintPace();
    }
    const PACE_STOPS = [[255, 255, 255], [255, 214, 51], [255, 140, 26], [235, 59, 59]];
    function paceColor(gap, dir) {
        const from = dir < 0 ? 0 : catchupAt(), far = Math.max(maxDiffNow() || 10, from + 1), t = Math.max(0, Math.min(1, (gap - from) / Math.max(1, far - from)));
        const x = t * (PACE_STOPS.length - 1), i = Math.min(PACE_STOPS.length - 2, Math.floor(x)), f = x - i;
        const c = PACE_STOPS[i].map((a, k) => Math.round(a + (PACE_STOPS[i + 1][k] - a) * f));
        return "rgb(" + c.join(",") + ")";
    }
    // compact: 2.4s, 12s, 1:05, 1:02:05
    function fmtGap(g) {
        g = Math.min(g, 86399);
        if (g < 9.95) return g.toFixed(1) + "s";
        if (g < 59.5) return Math.round(g) + "s";
        const t = Math.round(g), h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, "0");
        return h ? h + ":" + String(m).padStart(2, "0") + ":" + sec : m + ":" + sec;
    }
    function measuredGap() {
        const v = getVideo();
        if (!v || !S.rs || !sameMedia() || hostStarting()) return 0;
        return posOf(v) - expectedPos(Clock.mono());
    }
    function liveGap() {
        const d = measuredGap();
        if (Math.abs(d) < 0.05) return "0.0s";
        return (d < 0 ? "+" : "\u2212") + fmtGap(Math.abs(d)); // + behind (your delay), − ahead
    }
    function paceText() {
        if (!pace) return "Your gap to the room: " + liveGap() + " (+ behind, \u2212 ahead; caught up with speed beyond " + catchupAt() + " s)";
        return (pace.dir > 0 ? "Catching up: " + fmtGap(pace.gap) + " behind the room" : "Easing back: " + fmtGap(pace.gap) + " ahead of the room") + (pace.why ? " (" + pace.why + ")" : "");
    }
    function paintPace() {
        const when = settings.showGap === "never" || settings.showGap === "catchup" ? settings.showGap : "always";
        // nothing to compare while the room is still taking its state from this player
        const shown = inRoom() && sameMedia() && !!getVideo() && !hostStarting() && (when === "always" || (when === "catchup" && !!pace));
        const glyph = pace ? (pace.dir > 0 ? "+" : "\u2212") + fmtGap(pace.gap) : liveGap(), color = pace ? paceColor(pace.gap, pace.dir) : "";
        const d = paceEl && paceEl.isConnected ? paceEl : null;
        if (d) {
            // keep its space while hidden so the bar doesn't shift
            const room = inRoom() && sameMedia() && !!getVideo() && !hostStarting();
            d.style.display = shown || (room && when === "catchup") ? "block" : "none";
            d.style.visibility = shown ? "visible" : "hidden";
            if (d.textContent !== glyph) d.textContent = glyph;
            d.style.color = color;
            d.title = paceText() + "\n" + GAP_TIP;
        }

        const p = uiBuilt && root.getElementById("ppace");
        if (p) {
            p.hidden = !shown;
            if (p.textContent !== glyph) p.textContent = glyph;
            p.style.color = color;
            p.title = paceText();
        }
    }

    // alone, the room's wait is for your own player: silent, and play/pause still work
    const waitLocked = () => !!(S.rs && S.rs.hold && !catchingUp() && ((S.room && S.room.members) || []).some((m) => m.id !== S.you));
    // grey out Stremio's play button while the room waits
    let lockStyle = null;
    function syncLockStyle() {
        const lock = ctlActive() && roomGate() && waitLocked();
        if (!lockStyle) { lockStyle = document.createElement("style"); lockStyle.id = "stremiosync-lock"; }
        const css = lock ? '[class*="control-bar-buttons-container-"]>[class*="control-bar-button-"]:first-child,[class*="control-bar-button-"][title="Play"],[class*="control-bar-button-"][title="Pause"]{opacity:.35!important;cursor:not-allowed!important}' : "";
        if (lockStyle.textContent !== css) lockStyle.textContent = css;
        if (!lockStyle.isConnected) (document.head || document.documentElement).appendChild(lockStyle);
    }

    // --- waiting card
    const HOLD_MS = 30000, HOLD_PICK_MS = 300000; // same as the server
    let waitEl = null, waitShown = [], waitPulseT = null;
    function pulseWait() {
        if (!waitEl || waitEl.hidden) return;
        waitEl.classList.remove("pulse"); void waitEl.offsetWidth; waitEl.classList.add("pulse");
        clearTimeout(waitPulseT); waitPulseT = setTimeout(() => waitEl && waitEl.classList.remove("pulse"), 700);
    }
    function syncWaitCard() {
        if (!uiBuilt) return;
        if (!waitEl) {
            waitEl = root.getElementById("wait");
            waitEl.addEventListener("click", (e) => {
                const b = e.target.closest && e.target.closest("button[data-act]");
                if (!b || !S.rs || !S.rs.hold) return;
                if (b.dataset.act === "go") { note("Start now"); send({ t: "go" }); }
                else { note("Stay paused"); send({ t: "pause", pos: S.rs.pos, at: Clock.mono(), rate: S.rs.rate || 1 }); }
            });
        }
        const ids = waitIds();
        const show = ctlActive() && roomGate() && waitLocked() && ids.length > 0;
        if (!show) {
            if (!waitEl.hidden && !waitEl.classList.contains("leaving")) { waitEl.classList.add("leaving"); setTimeout(() => { if (waitEl.classList.contains("leaving")) { waitEl.hidden = true; waitEl.classList.remove("leaving"); waitShown = []; } }, 220); }
            return;
        }
        waitEl.classList.remove("leaving");
        if (waitEl.hidden) { waitEl.hidden = false; waitShown = []; }
        const members = (S.room && S.room.members) || [];
        const waited = members.filter((m) => ids.includes(m.id));
        const catchup = !!S.rs.catchup, picking = waited.some((m) => m.pick), onlyMe = waited.length === 1 && waited[0].id === S.you;
        const names = waited.map((m) => m.id === S.you ? "you" : m.name);
        const list = names.length > 3 ? names.slice(0, 3).join(", ") + " and " + (names.length - 3) + " more" : names.join(", ").replace(/, ([^,]*)$/, " and $1");
        const title = onlyMe ? (catchup ? "Catching up" : "Loading " + fmt(S.rs.pos) + "…")
            : "Waiting for " + list + (catchup ? " to catch up" : waited.every((m) => m.pick) ? " to pick a source" : " to load");
        // those still waited for, plus those who just finished (with a check)
        const now = Date.now();
        for (const m of waited) if (!waitShown.some((w) => w.id === m.id)) waitShown.push({ id: m.id, done: 0 });
        for (const w of waitShown) if (!ids.includes(w.id) && !w.done) w.done = now;
        waitShown = waitShown.filter((w) => !w.done || now - w.done < 650);
        const people = waitShown.map((w) => {
            const m = members.find((x) => x.id === w.id) || { id: w.id, name: "?" };
            return `<div class="wp${w.done ? " done" : ""}" title="${esc(m.id === S.you ? "You" : m.name)}"><div class="av" style="background:${colorFor(m.id)}33;color:${colorFor(m.id)}">${esc((m.name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(m.avatar))}" alt=""></div><span class="wp-check">${ICON.check}</span></div>`;
        }).join("");
        // time until the room starts without them (none while catching up)
        let left = "", frac = -1;
        if (!catchup) {
            const limit = picking ? HOLD_PICK_MS : HOLD_MS, since = typeof S.rs.at === "number" ? S.rs.at : Clock.mono();
            const ms = Math.max(0, since + limit - Clock.mono());
            frac = Math.max(0, Math.min(1, ms / limit));
            if (!onlyMe) left = "Starts without them in " + fmt(Math.ceil(ms / 1000));
        }
        const may = canControl();
        const sub = left || (!may && !onlyMe ? "The host can start without them" : onlyMe ? "" : catchup ? "Everyone plays on once they're here" : "Everyone starts together once loaded");
        const actions = may && !onlyMe ? `<div class="wait-act"><button class="btn" data-act="go">Start now</button><button class="btn ghost" data-act="stay">Stay paused</button></div>` : "";
        const html = `<div class="wait-people">${people}</div><div class="wait-title">${esc(title)}</div>${sub ? `<div class="wait-sub">${esc(sub)}</div>` : ""}${actions}${frac >= 0 ? `<div class="wait-bar"><i style="transform:scaleX(${frac.toFixed(3)})"></i></div>` : ""}`;
        if (waitEl.__html !== html) { waitEl.__html = html; waitEl.innerHTML = html; }
        // dimmer while Stremio's controls are hidden
        const overlayHidden = !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]');
        waitEl.classList.toggle("idle", overlayHidden);
    }

    // --- playback speed
    // in a room the speed is the room's; guests in Host-only rooms can't change it
    const RATE_MIN = 0.25, RATE_MAX = 4;
    let ourRateWrite = false, appliedRate = null;
    const rateDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "playbackRate");
    const rateGuarded = new WeakSet();
    const realRate = (v) => (rateGuarded.has(v) ? rateDesc.get.call(v) : v.playbackRate) || 1;
    const roomPace = () => inRoom() && !!S.rs && sameMedia();
    function guardRate(v) {
        if (rateGuarded.has(v) || v.id === BRIDGE || !(v instanceof HTMLMediaElement) || !rateDesc || !rateDesc.set) return;
        // only the browser's own <video>, not the mpv stand-in
        let p = v, d;
        while (p && !(d = Object.getOwnPropertyDescriptor(p, "playbackRate"))) p = Object.getPrototypeOf(p);
        if (!d || d.get !== rateDesc.get || d.set !== rateDesc.set) return;
        try {
            Object.defineProperty(v, "playbackRate", {
                configurable: true,
                get() { return roomPace() ? S.rs.rate || 1 : rateDesc.get.call(v); },
                set(x) {
                    if (ourRateWrite || inStremioCommand || ourCommand) { rateDesc.set.call(v, x); return; }
                    const r = userRate(x, v);
                    if (r !== null) { ourRateWrite = true; try { rateDesc.set.call(v, r); } finally { ourRateWrite = false; } }
                },
            });
            rateGuarded.add(v);
        } catch (e) { /* left as it is */ }
    }
    function unguardRate(v) {
        if (!rateGuarded.has(v)) return;
        try { delete v.playbackRate; } catch (e) { /* ignore */ }
        rateGuarded.delete(v);
    }
    // hide the speed button while you can't set the room's speed (found by its icon)
    const SPEED_ICON = "m313 231.21-38.8 61.7";
    let speedStyle = null;
    function syncSpeedButton() {
        const hide = inRoom() && !canControl();
        if (!speedStyle) {
            speedStyle = document.createElement("style");
            speedStyle.id = "stremiosync-speed";
            (document.head || document.documentElement).appendChild(speedStyle);
        }
        const css = hide ? `[class*="button-container-"]:has(svg path[d^="${SPEED_ICON}"]),[class*="speed-menu-container-"]{display:none!important}` : "";
        if (speedStyle.textContent !== css) { speedStyle.textContent = css; if (hide) note("speed button hidden: only the host sets the speed"); }
        if (!speedStyle.isConnected) (document.head || document.documentElement).appendChild(speedStyle);
    }
    // keep catch-up's speed changes from Stremio, so it doesn't announce them
    let rateNudgeAt = 0;
    window.addEventListener("ratechange", (e) => {
        if (rateGuarded.has(e.target) && Date.now() - rateNudgeAt < 1000) e.stopImmediatePropagation();
    }, true);
    let rateQueue = [];
    const same = (a, b) => Math.abs(a - b) < 0.001;
    // the speed your player should get for a speed you picked (null: leave it)
    function userRate(x, v) {
        x = Number(x);
        if (!(x > 0)) return null;
        if (!roomPace()) return x;
        x = Math.min(RATE_MAX, Math.max(RATE_MIN, x));
        const base = S.rs.rate || 1, keep = appliedRate || base;
        if (Math.abs(x - base) < 0.001) return keep;
        if (!canControl()) {
            note("speed", x + "x refused: only the host sets the room's speed");
            toast("Only the host sets the speed", true);
            return keep;
        }
        const now = Clock.mono(), pos = v ? posOf(v) : expectedPos(now);
        note("your player: speed", x + "x → sent to the room");
        send({ t: "rate", pos, at: now, rate: x });
        // adopt it now; the room confirms shortly
        S.rs = Object.assign({}, S.rs, { pos: S.rs.paused ? S.rs.pos : pos, at: S.rs.paused ? S.rs.at : now, rate: x });
        delete S.rs.rat;
        nudged = null;
        catchupOff();
        appliedRate = x;
        return x;
    }

    // hide Stremio's "playback speed" toasts for our own catch-up changes
    const ourRates = [];
    function setRate(v, r, quiet) {
        appliedRate = r;
        const pend = rateQueue.length ? rateQueue[rateQueue.length - 1].r : null;
        if (pend !== null ? same(pend, r) : same(realRate(v), r)) return;
        if (!rateGuarded.has(v)) rateQueue.push({ r, from: pend !== null ? pend : realRate(v), at: Date.now() });
        rateNudgeAt = quiet || Math.abs(r - ((S.rs && S.rs.rate) || 1)) > 0.001 ? Date.now() : 0;
        const num = String(Math.round(r * 1000) / 1000).replace(".", "[.,]");
        ourRates.push({ at: Date.now(), re: new RegExp("(^|[^\\d.,])" + num + "(?:[.,]?0*)(?![\\d.,])") });
        if (ourRates.length > 8) ourRates.shift();
        ourRateWrite = true;
        try { v.playbackRate = r; } finally { ourRateWrite = false; }
    }
    const SPEED_WORDS = /\b(speed|rate)\b|vitez|[x×](?!\w)/i;
    new MutationObserver((muts) => {
        const now = Date.now();
        const recent = ourRates.filter(o => now - o.at < 1500);
        if (!recent.length) return;
        for (const m of muts) for (const n of m.addedNodes) {
            if (n.nodeType !== 1 || (n.closest && n.closest("#stremiosync-root"))) continue;
            const text = (n.textContent || "").trim();
            if (text && text.length < 120 && SPEED_WORDS.test(text) && recent.some(o => o.re.test(text))) n.style.setProperty("display", "none", "important");
        }
    }).observe(document.documentElement, { childList: true, subtree: true });

    // your play, pause or seek: sent to the room and applied here
    function localAction(type, v, opts) {
        const now = Clock.mono(), o = opts || {};
        if (!canControl()) {
            note("your", type, "refused: only the host controls playback");
            toast("Only the host controls playback", true);
            if (type === "seek") enforce(true);
            return;
        }
        const roomPaused = !!(S.rs && S.rs.paused);
        const pos = typeof o.pos === "number" ? o.pos : type === "seek" ? v.currentTime || 0
            : type === "play" && roomPaused && S.rs && Math.abs(posOf(v) - S.rs.pos) < 1 ? S.rs.pos : posOf(v);
        const rate = (S.rs && S.rs.rate) || 1;
        note("your", type, "at", fmt(pos), "→ sent to the room", isHost() ? "(as host)" : "");
        send({ t: type, pos, at: now, rate });
        S.rs = { paused: type === "pause" ? true : type === "play" ? false : roomPaused, pos, at: now, rate, seq: (S.rs && S.rs.seq) || 0 };
        const others = ((S.room && S.room.members) || []).some((m) => m.id !== S.you);
        const othersWatching = ((S.room && S.room.members) || []).some((m) => m.id !== S.you && m.inPlayer);
        // a play starts at the room's scheduled moment: wait for it
        if (type === "play" && othersWatching) { S.rs.paused = true; note("waiting for the room's start, to start together"); }
        // a skip holds until all have loaded (alone: until you have)
        if (type === "seek" && !roomPaused && (roomWaits() || !others)) { S.rs.paused = true; S.rs.hold = true; }
        if (!o.viaStremio) enforce(false);
        return { held: type === "play" && !!S.rs.paused };
    }

    const roomWaits = () => !!(inRoom() && S.room && S.room.wait);
    // loaded and in place for the room's current state
    function inPlaceFor(v, now) {
        if (!v || !S.rs || !sameMedia() || betweenStreams(v) || atEnd(v) || !!v.paused !== !!S.rs.paused) return false;
        if (Math.abs(posOf(v) - expectedPos(now)) > 1.0) return false;
        return !seekingOf(v) && readyOf(v) >= 3;
    }

    let lastTickWall = Date.now(), lastTickMono = Clock.mono(), noCtlNoted = false;
    function tick() {
        const now = Date.now(), rt = Clock.mono(); // now: wall clock; rt: room time
        // woke from sleep or the clock jumped: recheck the room's clock
        const wallStep = now - lastTickWall, monoStep = rt - lastTickMono;
        lastTickWall = now; lastTickMono = rt;
        if (Math.abs(wallStep - monoStep) > 1000 || monoStep > 5000) {
            note("woke up (or the clock jumped): checking the room's clock again");
            resetClock();
            if (inRoom() && !(nl && nl.hosting())) clockBurst();
        }
        clock.update(rt);
        if (S.rs && typeof S.rs.rat === "number") S.rs.at = clock.toLocal(S.rs.rat);
        checkRoomGap(rt);
        trackMySource();
        sendMySource();
        const v = getVideo();
        const key = mediaKey();
        const vis = currentVisit();
        if (key !== curKey) { curKey = key; last = null; sentKey = null; renderSoon(); }
        if (!inRoom() || !S.room || !v || !sameMedia()) { catchupOff(); holdCatch = false; jumpCatch = false; }
        syncController();
        syncHandover();
        if (isPlayer() && !ctl && inRoom() && !noCtlNoted && Date.now() - (currentVisit().since || 0) > 3000) { noCtlNoted = true; note("Stremio's player controller not found: your play, pause and seeks won't reach the room"); }
        if (ctl) noCtlNoted = false;
        syncLockStyle();
        if (!inRoom() || !S.room) { syncWaitCard(); if (v) last = { time: v.currentTime, paused: v.paused, wall: now }; return; }
        if (v) hook(v);

        // a host's new title is announced once it has started where Stremio put it
        if (v && key && isHost() && !vis.joined && !vis.settled) {
            if (hostStartReady(v, vis)) {
                vis.settled = true; sentKey = key;
                note("your new title started at", fmt(v.currentTime || 0), v.paused ? "(paused)" : "(playing)", "→ the room starts from there");
                const media = { key, title: mediaTitle(), src: mySrc.key === key && mySrc.prints ? mySrc.prints : [] };
                sentSrc = media.src.join();
                const held = !!(load && load.key === key && load.holdStart);
                send({ t: "media", ...media, pos: v.currentTime || 0, paused: held ? false : !!v.paused, at: rt });
                // adopt it now so the old room state isn't applied
                S.rs = { paused: !!v.paused, pos: v.currentTime || 0, at: rt, rate: 1, seq: (S.rs && S.rs.seq) || 0 };
                if (held) { S.rs.paused = true; S.rs.hold = true; }
                if (S.room) S.room.media = media;
                last = null;
            }
        } else if (v && key && sentKey !== key && (v.duration > 0 || now > vis.since + 1500)) {
            sentKey = key;
            send({ t: "media", key, title: mediaTitle(), pos: v.currentTime || 0, paused: !!v.paused, at: rt });
        } else if (!key && sentKey !== "") {
            // left the player: send a status right away
            sentKey = "";
            lastStatus = 0;
        }

        // a player we can't control: say so
        if (!v && key && now > vis.since + 6500 && warnedKey !== key) {
            warnedKey = key;
            toast("StremioSync can't control this player. Use Stremio's built-in player or the built-in mpv, then reopen the stream.", true);
        }
        if (v) warnedKey = null;

        let unloaded = false;
        if (v && sameMedia() && S.rs) {
            if (hostStarting()) {
            } else if (betweenStreams(v)) {
                unloaded = true;
            } else if (atEnd(v)) {
                if (!vis.ended) { vis.ended = true; note("reached the end of the title → left as it is; the room follows the host's next title"); }
            } else {
                vis.ended = false;
                if (last) {
                    const elapsed = (now - last.wall) / 1000, t = v.currentTime || 0, rate = realRate(v);
                    const jumped = t < last.time - 0.6 || t > last.time + elapsed * rate * (v.paused ? 0 : 1) + 1.5;
                    if (v.paused !== last.paused) {
                        // a play/pause we didn't command is the player's own
                        if (pending.paused !== !!v.paused) note("player", v.paused ? "paused" : "played", "by itself → room state kept");
                    } else if (jumped) {
                        if (isOurSeek(t, now)) pending.pos = null;
                                        else note("player jumped to", fmt(t), "by itself → room state kept");
                    }
                }
                enforce(false);
            }
        }
        if (v) last = unloaded ? null : { time: v.currentTime || 0, paused: !!v.paused, wall: now };
        if (v && carryVolume) restoreVolume(v);
        if (v && !unloaded) noteVolume(v);

        const inPlace = inPlaceFor(v, rt);
        if (inPlace && S.rs && S.rs.hold && rdySent !== S.rs.seq) { rdySent = S.rs.seq; lastStatus = 0; note("loaded at", fmt(S.rs.pos), "→ told the room"); }
        // still picking a source for the room's title: the room keeps waiting for us
        const rk2 = S.room && S.room.media && S.room.media.key;
        // the trip ends when it gets there (the title page then counts on its own), or goes anywhere but on the way
        if (following && onTitlePage(following.key)) following.arrived = true;
        if (following && (following.key !== rk2 || mediaKey() === following.key || !(onTitlePage(following.key) || (!following.arrived && (location.hash === "#/" || location.hash === ""))))) following = null;
        if (cantOpen && cantOpen.key !== rk2) cantOpen = null; // judged again if the room comes back to it
        const pickingNow = !key && !!(rk2 && (onTitlePage(rk2) || opening === rk2 || (following && following.key === rk2))) && !(cantOpen && cantOpen.key === rk2);
        if (pickingNow !== lastPicking) { lastPicking = pickingNow; lastStatus = 0; }
        const cantNow = !!(cantOpen && cantOpen.key === rk2);
        // we open what the host plays, so a new title waits for us (not one without a page to open)
        const followNow = settings.autoFollow && !isHost() && !(rk2 && !titlePage(rk2));
        if (followNow !== lastFollow) { lastFollow = followNow; lastStatus = 0; }
        // an add-on installed since: the title can be opened after all
        if (cantNow && cantOpen.byAddons && Date.now() - cantOpen.checked > 5000) {
            const c = cantOpen; c.checked = Date.now();
            addonsKnow(c.key).then((known) => { if (known && cantOpen === c) { cantOpen = null; note("one of your add-ons can open the room's title now"); lastStatus = 0; lastView = ""; render(); } });
        }
        syncWaitCard();
        if (!pace) paintPace();
        // status every second (2 s on Nostr), with a clock check
        if (now - lastStatus >= (viaNostr() ? 2000 : 1000)) {
            lastStatus = now;
            const hosting = !!(nl && nl.hosting());
            send({
                t: "status", key, inPlayer: !!key, paused: v ? !!v.paused : true,
                buf: !!v && readyOf(v) < 3,
                pos: v ? posOf(v) : 0, at: rt, c: clockCheck(), d: hosting ? 0 : clock.oneWay(),
                dur: v && v.duration > 0 && isFinite(v.duration) ? v.duration : 0,
                rdy: inPlace ? S.rs.seq : undefined,
                pick: pickingNow,
                cant: cantNow || undefined,
                follow: followNow || undefined,
            });
        }
    }
    setInterval(tick, 250);
    // page type only: player addresses carry stream links
    const pageName = () => (location.hash.split("?")[0].split("/")[1] || "home");
    window.addEventListener("hashchange", () => { note("page:", pageName(), mediaKey() || ""); setTimeout(tick, 50); });

    // --- UI
    // colours and motion follow Stremio's own styles and CSS variables
    const EYE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
    const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const ICON = {
        check: svg(`<path d="M5 12.5l4.5 4.5L19 7.5"/>`),
        play: svg(`<path d="M7 4.5v15l12.5-7.5z"/>`),
        pause: svg(`<path d="M8 5v14M16 5v14"/>`),
        away: svg(`<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/>`),
        same: svg(`<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 14l2 2 4-4"/>`),
        other: svg(`<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M10 12l4 4M14 12l-4 4"/>`),
        wait: svg(`<path d="M6 3h12M6 21h12M8 3v3l4 6 4-6V3M8 21v-3l4-6 4 6v3"/>`),
        ahead: svg(`<path d="M4 6l7 6-7 6zM13 6l7 6-7 6z"/>`),
        pick: svg(`<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>`),
        cant: svg(`<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>`),
    };
    const EYE_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/></svg>`;
    const SERVERS_CSS = `
.ssv{display:flex;flex-direction:column;gap:8px;margin:4px 0 20px;color:var(--primary-foreground-color,#fff)}
.ssv-row{border-radius:14px;background:rgba(255,255,255,.05);border:1px solid transparent;padding:10px 12px}
.ssv-row.on{border-color:var(--primary-accent-color,var(--accent-color,rgb(123,91,245)))}
.ssv-top{display:flex;align-items:center;gap:10px}
.ssv-pick{all:unset;box-sizing:border-box;flex:none;width:18px;height:18px;border-radius:50%;border:2px solid rgba(255,255,255,.45);cursor:pointer}
.ssv-row.locked .ssv-pick{opacity:.3;cursor:not-allowed}
.ssv-row.locked .ssv-name{cursor:default}
.ssv-row.locked .ssv-addr{opacity:.7}
.ssv-row.nudge{animation:ssv-nudge .3s ease}
.ssv-row.checking .ssv-st{opacity:.5}
@keyframes ssv-nudge{25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}
@media (prefers-reduced-motion:reduce){.ssv-row.nudge{animation:none}}
.ssv-row.on .ssv-pick{border-color:var(--primary-accent-color,var(--accent-color,rgb(123,91,245)));background:radial-gradient(circle,var(--primary-accent-color,var(--accent-color,rgb(123,91,245))) 0 4px,transparent 5px)}
.ssv-eye{all:unset;box-sizing:border-box;flex:none;cursor:pointer;width:36px;height:36px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:rgba(255,255,255,.6)}
.ssv-eye:hover{background:rgba(255,255,255,.1);color:#fff}
.ssv-eye svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ssv-pick:focus-visible,.ssv-eye:focus-visible,.ssv-btn:focus-visible{outline:2px solid var(--primary-accent-color,rgb(123,91,245));outline-offset:2px}
.ssv-name{flex:1;min-width:0;cursor:pointer}
.ssv-addr{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ssv-sub{font-size:.85em;color:rgba(255,255,255,.55);margin-top:2px}
.ssv-kind{display:inline-block;font-size:.85em;line-height:1.5;padding:0 7px;margin-right:7px;border-radius:999px;background:rgba(255,255,255,.08);color:rgba(255,255,255,.7)}.ssv-sub.err{color:#ff8a8a}
.ssv-btn{all:unset;box-sizing:border-box;flex:none;cursor:pointer;height:32px;padding:0 12px;border-radius:16px;background:rgba(255,255,255,.08);font-size:.9em;display:inline-flex;align-items:center}
.ssv-btn:hover{background:rgba(255,255,255,.15)}
.ssv-pass{display:flex;gap:8px;align-items:center;margin-top:10px;padding-left:28px}
.ssv input{box-sizing:border-box;flex:1;min-width:0;height:36px;margin:0;border-radius:18px;border:1px solid transparent;background:rgba(255,255,255,.08);color:inherit;padding:0 14px;font-size:.95em;outline:none}
.ssv input:focus{border-color:var(--primary-accent-color,var(--accent-color,rgb(123,91,245)))}
.ssv input::placeholder{color:rgba(255,255,255,.45)}
.ssv-add{display:flex;gap:8px;align-items:center}
.ssv-note{font-size:.85em;color:rgba(255,255,255,.55);line-height:1.4}
`;
    const CSS = `
:host{all:initial;
 --ss-modal:var(--modal-background-color,rgba(15,13,32,1));--ss-fg:var(--foreground-color-primary,rgba(255,255,255,.9));
 --ss-accent:var(--accent-color,rgb(123,91,245));--ss-surface:var(--surface-background-color,rgba(255,255,255,.05));
 --ss-radius:var(--border-radius,.75rem);--ss-glow:var(--outer-glow,0 0 15px color-mix(in srgb,rgb(123,91,245) 37%,transparent));
 --ss-notice:var(--notice-color,rgba(246,199,0,1));--ss-notice-fg:var(--notice-foreground-color,rgb(12,11,17));
 --ss-action:var(--action-color,rgba(34,179,101,1));--ss-warning:var(--warning-color,rgba(255,165,0,1));--ss-danger:var(--danger-color,rgba(220,38,38,1));
 --ss-dim:color-mix(in srgb,var(--ss-fg) 60%,transparent);--ss-faint:color-mix(in srgb,var(--ss-fg) 45%,transparent);
 --ss-line:color-mix(in srgb,var(--ss-fg) 10%,transparent);--ss-ease:150ms ease}
[hidden]{display:none!important}
*{box-sizing:border-box;font-family:"PlusJakartaSans","Plus Jakarta Sans",Inter,"Segoe UI",system-ui,sans-serif}
.pill{position:fixed;z-index:2147483000;display:flex;align-items:center;gap:8px;height:36px;padding:0 14px 0 12px;border-radius:18px;
 background:var(--ss-modal);color:var(--ss-fg);font-size:13px;font-weight:600;cursor:pointer;user-select:none;box-shadow:var(--ss-glow);
 transition:background-color var(--ss-ease),transform var(--ss-ease)}
.pill:hover{background:color-mix(in srgb,var(--ss-modal) 88%,white)} .pill:active{transform:scale(.97)}
.pill.dim{opacity:.22;transition:opacity 200ms} .pill.dim:hover{opacity:1;transition:none} .pill.dim.gone{opacity:0;pointer-events:none}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ss-faint);flex:none}
.pace{font-size:13px;font-weight:700;line-height:1;min-width:5.4em;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;color:var(--ss-fg);transition:color 600ms ease}
.dot.ok{background:var(--ss-action);box-shadow:0 0 8px var(--ss-action)} .dot.wait{background:var(--ss-warning);animation:pulse 1s infinite} .dot.bad{background:var(--ss-danger)}
@keyframes pulse{50%{opacity:.35}}
.panel{position:fixed;z-index:2147483001;width:340px;max-height:min(620px,calc(100vh - 24px));overflow:auto;border-radius:var(--ss-radius);padding:20px 20px 18px;
 background:var(--ss-modal);color:var(--ss-fg);font-size:13.5px;line-height:1.4;box-shadow:var(--ss-glow)}
.panel.inplayer{max-height:calc(100vh - 13rem);box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5));backdrop-filter:blur(15px)}
.panel.ohide{opacity:0;transition:opacity 200ms}
/* opens like Stremio's profile menu */
.panel.opening{animation:rise 350ms ease-in-out}
/* in the player: Stremio's 100 ms menu fade */
.panel.opening.quick{animation:pfade 100ms cubic-bezier(.32,0,.67,0)}
.panel.closing{animation:pfadeout 100ms cubic-bezier(.32,0,.67,0) forwards;pointer-events:none}
/* content fades in once the panel has its new size */
.panel.swap>*{animation:rise 350ms ease-in-out both}
.panel.swap.quick>*{animation:pfade 100ms cubic-bezier(.32,0,.67,0) both}
.panel::-webkit-scrollbar{width:6px}.panel::-webkit-scrollbar-thumb{background:var(--ss-line);border-radius:3px}
.hd{display:flex;align-items:center;gap:6px;margin-bottom:16px}
.hd h3{margin:0;font-size:16px;font-weight:700;flex:1;letter-spacing:.2px}
.x{background:none;border:0;color:var(--ss-dim);font-size:18px;cursor:pointer;line-height:1;padding:4px 6px;border-radius:8px;transition:background-color var(--ss-ease),color var(--ss-ease)}
.x:hover{color:var(--ss-fg);background:var(--ss-surface)}
label{display:block;font-size:11px;font-weight:600;color:var(--ss-dim);margin:16px 0 7px;text-transform:uppercase;letter-spacing:.6px}
input,select{width:100%;height:40px;border-radius:var(--ss-radius);border:1px solid var(--ss-line);background:var(--ss-surface);color:var(--ss-fg);padding:0 12px;font-size:13.5px;outline:none;transition:border-color var(--ss-ease)}
input::placeholder{color:var(--ss-faint)}
input.masked{-webkit-text-security:disc}
input:focus,select:focus{border-color:var(--ss-accent)}
select option{background:var(--ss-modal)}
.seg{display:flex;background:var(--ss-surface);border-radius:var(--ss-radius);padding:3px;gap:3px}
.seg button{flex:1;height:34px;border:0;border-radius:calc(var(--ss-radius) - 3px);background:none;color:var(--ss-dim);font-weight:600;font-size:13px;cursor:pointer;transition:background-color var(--ss-ease),color var(--ss-ease)}
.seg button:hover{background:var(--ss-surface);color:var(--ss-fg)}
.seg button.on{background:var(--ss-surface);color:var(--ss-accent)}
.btn{width:100%;height:42px;margin-top:16px;border:0;border-radius:var(--ss-radius);background:var(--ss-accent);color:var(--ss-fg);font-weight:700;font-size:14px;cursor:pointer;transition:background-color var(--ss-ease),filter var(--ss-ease)}
.btn:hover{filter:brightness(1.12)} .btn:disabled{opacity:.6;cursor:default}
.btn.ghost{background:var(--ss-surface);color:var(--ss-fg)} .btn.ghost:hover{filter:none;background:var(--ss-line)}
.btn.danger{background:color-mix(in srgb,var(--ss-danger) 16%,transparent);color:color-mix(in srgb,var(--ss-danger) 55%,white)}
.btn.danger:hover{filter:none;background:color-mix(in srgb,var(--ss-danger) 26%,transparent)}
.btns{display:flex;gap:10px;margin-top:6px}.btns .btn{margin-top:16px}
.linkbtn{display:block;margin:14px auto 0;background:none;border:0;color:color-mix(in srgb,var(--ss-accent) 60%,white);font-size:12.5px;font-weight:600;cursor:pointer;padding:2px 4px;transition:color var(--ss-ease)}
.linkbtn:hover{color:var(--ss-fg);text-decoration:underline}
.card{background:var(--ss-surface);border-radius:var(--ss-radius);padding:14px;margin-top:14px}
.invite .btn{margin-top:0}
.invite-acts{display:flex;gap:10px}.invite-acts .btn.danger{flex:0 0 auto;width:auto;padding:0 20px}
.code-line{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;font-size:12px;color:var(--ss-faint)}
.code-line .code{font-family:ui-monospace,Consolas,monospace;color:var(--ss-dim);letter-spacing:1px;user-select:text}
.code-line .code.hid{display:inline-block;filter:blur(4px);user-select:none}
.muted{color:var(--ss-dim);font-size:12.5px}
.note{color:var(--ss-dim);font-size:12px;margin-top:10px;line-height:1.45}.note b{color:var(--ss-fg);font-weight:600}
.ic{width:1.15em;height:1.15em;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.note.how{margin-top:4px;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}.how .bit{display:inline-flex;align-items:center;gap:4px}
.addr{display:flex;align-items:center;gap:8px}
.copy{border:0;background:var(--ss-surface);color:var(--ss-fg);border-radius:var(--ss-radius);height:40px;padding:0 14px;cursor:pointer;font-size:12.5px;font-weight:600;white-space:nowrap;flex:none;transition:background-color var(--ss-ease)}
.addr input{flex:1;min-width:0}.copy:hover{background:var(--ss-line)}
.ok{color:var(--ss-action)}.warn{color:var(--ss-warning)}.err{color:color-mix(in srgb,var(--ss-danger) 60%,white)}
.mem{display:flex;align-items:center;gap:12px;padding:7px 0}
.av{position:relative;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px;flex:none}
.av img{position:absolute;inset:0;width:100%;height:100%;border-radius:50%;object-fit:cover}
.mem .nm{flex:1;min-width:0;display:flex;align-items:center;gap:6px;font-weight:600}
.mem .who{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.you{flex:none;font-size:11px;font-weight:600;color:var(--ss-faint)}
.mem.host .av{box-shadow:0 0 0 2px var(--ss-notice)}
.right{min-width:84px;flex:none;position:relative;display:flex;justify-content:flex-end;align-items:center;gap:8px;min-height:28px}
.tag{font-size:12px;color:var(--ss-dim);white-space:nowrap;display:inline-flex;align-items:center;gap:4px;cursor:default}.tag .ic{width:16px;height:16px}.tag.wait{color:var(--ss-notice)}
.mk{display:none;height:28px;padding:0 11px;border-radius:calc(var(--ss-radius) - 3px);border:1px solid color-mix(in srgb,var(--ss-notice) 50%,transparent);background:color-mix(in srgb,var(--ss-notice) 8%,transparent);color:var(--ss-notice);font-size:12px;font-weight:700;white-space:nowrap;cursor:pointer;transition:background-color var(--ss-ease),color var(--ss-ease)}
.mem.can:hover .mk{display:block;order:-1}.mk:hover{background:var(--ss-notice);color:var(--ss-notice-fg)}
.tg{width:36px;height:21px;border-radius:11px;background:var(--ss-line);position:relative;cursor:pointer;border:0;flex:none;transition:background-color var(--ss-ease)}
.tg::after{content:"";position:absolute;top:3px;left:3px;width:15px;height:15px;border-radius:50%;background:var(--ss-fg);transition:left var(--ss-ease)}
.tg.on{background:var(--ss-accent)}.tg.on::after{left:18px}
${SERVERS_CSS}
.pref{margin-top:16px}.pref select,.pref input{margin-top:8px}.pref.row-pref{display:flex;align-items:flex-start;gap:14px}.pref .pl{flex:1}
.now{font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.now.idle{color:var(--ss-dim)}
.rule-label{font-size:12.5px;color:var(--ss-fg);margin:12px 0 6px}.rule-label:first-child{margin-top:0}
.rule-seg button{height:30px;font-size:12.5px}
.rule{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0;font-size:12.5px;color:var(--ss-fg)}
.rule-val{color:var(--ss-dim);white-space:nowrap}
.seg.mini{display:inline-flex;padding:2px;gap:2px}.seg.mini button{flex:none;height:24px;padding:0 10px;font-size:11.5px;border-radius:calc(var(--ss-radius) - 4px)}
.cover{position:fixed;inset:0;z-index:2147483003;display:grid;place-items:center;background:var(--primary-background-color,rgb(12,11,17));animation:coverin 180ms ease-out}
.cover.leaving{animation:coverout 250ms ease-in forwards}
.cover .cover-card{animation:rise 350ms ease-in-out}
.cover.leaving .cover-card{animation:cardout 250ms ease-in forwards}
.cover-card{display:flex;flex-direction:column;align-items:center;gap:12px;width:min(360px,calc(100vw - 32px));text-align:center;color:var(--ss-fg)}
.cover-title{font-size:18px;font-weight:700;line-height:1.3;text-wrap:balance}
.cover-sub{font-size:13px;color:var(--ss-dim)}
.cover-card .btn{width:auto;padding:0 18px;height:36px;margin-top:6px;font-size:13px}
.cover-spin{width:34px;height:34px;border-radius:50%;border:3px solid var(--ss-line);border-top-color:var(--ss-accent);animation:spin 900ms linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.cover,.cover.leaving,.cover.leaving .cover-card{animation:none}.cover .cover-card,.panel.opening:not(.quick),.panel.swap:not(.quick)>*{animation-name:rise-still}.cover-spin{animation-duration:3s}}
.wait{position:fixed;left:50%;top:58%;transform:translate(-50%,-50%);z-index:2147483001;width:min(340px,calc(100vw - 32px));box-sizing:border-box;
 display:flex;flex-direction:column;align-items:center;gap:10px;padding:18px 20px 16px;border-radius:var(--ss-radius);overflow:hidden;text-align:center;
 background:color-mix(in srgb,var(--ss-modal) 82%,transparent);backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);color:var(--ss-fg);
 box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5));border:1px solid var(--ss-line);animation:waitin 200ms ease-out;transition:opacity 300ms ease,border-color 300ms ease}
.wait.leaving{animation:waitout 200ms ease-in forwards}
.wait.idle{opacity:.55}
.wait.pulse{border-color:var(--ss-accent);animation:waitpulse 600ms ease}
@keyframes waitin{from{opacity:0;transform:translate(-50%,calc(-50% + 8px))}to{opacity:1;transform:translate(-50%,-50%)}}
@keyframes coverin{from{opacity:0}to{opacity:1}}
@keyframes coverout{to{opacity:0}}
@keyframes pfade{from{opacity:0}}
@keyframes pfadeout{to{opacity:0}}
@keyframes cardout{to{opacity:0;transform:scale(.97)}}
/* Stremio's fade-in, and its reduced-motion version */
@keyframes rise{0%,40%{opacity:0;transform:translateY(4px)}70%{opacity:.6;transform:translateY(2px)}100%{opacity:1;transform:translateY(0)}}
@keyframes rise-still{0%,40%{opacity:0}70%{opacity:.6}100%{opacity:1}}
@keyframes waitout{to{opacity:0;transform:translate(-50%,calc(-50% + 8px))}}
@keyframes waitpulse{0%,100%{box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5))}35%{box-shadow:0 0 0 3px color-mix(in srgb,var(--ss-accent) 55%,transparent),0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5))}}
.wait-people{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;min-height:34px}
.wp{position:relative;width:34px;flex:none}
.wp .av{width:34px;height:34px;box-shadow:0 0 0 2px color-mix(in srgb,var(--ss-accent) 70%,transparent);animation:breathe 2.2s ease-in-out infinite}
.wp-check{position:absolute;right:-3px;bottom:-3px;width:16px;height:16px;border-radius:50%;display:none;place-items:center;font-size:10px;font-weight:800;
 background:var(--ss-action);color:#fff;box-shadow:0 0 0 2px var(--ss-modal)}
.wp-check .ic{width:11px;height:11px;stroke-width:3.5}
.wp.done{animation:wpout 600ms ease forwards}.wp.done .wp-check{display:grid}.wp.done .av{animation:none;box-shadow:0 0 0 2px var(--ss-action)}
@keyframes wpout{0%,55%{opacity:1;width:34px;margin-left:0;transform:none}100%{opacity:0;width:0;margin-left:-10px;transform:scale(.6)}}
@keyframes breathe{0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,var(--ss-accent) 70%,transparent)}50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--ss-accent) 22%,transparent)}}
.wait-title{font-size:15px;font-weight:700;line-height:1.3;text-wrap:balance}
.wait-sub{font-size:12.5px;color:var(--ss-dim);font-variant-numeric:tabular-nums}
.wait-act{display:flex;gap:8px;width:100%}.wait-act .btn{margin-top:4px;height:38px;font-size:13.5px}
.wait-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--ss-line)}
.wait-bar i{display:block;height:100%;background:var(--ss-accent);transform-origin:left;transition:transform 300ms linear}
@media (prefers-reduced-motion:reduce){.wait,.wait.leaving,.wait.pulse{animation:none}.wp .av{animation:none}.wait-bar i{transition:none}.wp.done{animation:none;display:none}}
.toasts{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:2147483002;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
.toast{background:var(--ss-modal);color:var(--ss-fg);padding:10px 16px;border-radius:var(--ss-radius);font-size:12.5px;font-weight:600;box-shadow:var(--ss-glow);backdrop-filter:blur(10px)}
.sec{font-size:11px;font-weight:700;color:var(--ss-faint);text-transform:uppercase;letter-spacing:.7px;margin:22px 0 8px}
.banner{margin-top:14px;padding:10px 12px;border-radius:var(--ss-radius);font-size:12px;background:color-mix(in srgb,var(--ss-warning) 12%,transparent);color:color-mix(in srgb,var(--ss-warning) 70%,white)}
.err-box{background:color-mix(in srgb,var(--ss-danger) 14%,transparent);color:color-mix(in srgb,var(--ss-danger) 50%,white)}
`;
    let root, pill, panel, toasts, uiBuilt = false, lastView = "";
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const COLORS = ["#7b5bf5", "#3ddc84", "#ff6b9a", "#4cc9f0", "#b388ff", "#2ec4b6", "#a3e635", "#f472b6"]; // no yellow: it marks the host
    const colorFor = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return COLORS[Math.abs(h) % COLORS.length]; };

    // --- the room button, docked in Stremio's bars (or the floating pill)
    let hostEl = null, dock = null;
    const hasClass = (el, prefix) => !!el && !!el.classList && [...el.classList].some((c) => c.startsWith(prefix));
    const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
    function dockTarget() {
        if (isPlayer()) {
            const box = [...document.querySelectorAll('[class*="control-bar-buttons-menu-container-"]')].find((b) => hasClass(b, "control-bar-buttons-menu-container-"));
            if (box) return { box, kind: "player", sample: [...box.children].find((c) => hasClass(c, "control-bar-button-") && c !== dock) };
        }
        for (const nav of document.querySelectorAll('[class*="horizontal-nav-bar-container-"]')) {
            if (!hasClass(nav, "horizontal-nav-bar-container-") || !shown(nav)) continue;
            const box = [...nav.children].find((c) => hasClass(c, "buttons-container-"));
            const before = () => [...box.children].find((c) => c !== dock && (hasClass(c, "menu-button-container-") || hasClass(c, "label-container-"))) || null;
            if (box) return { box, kind: "nav", before, sample: [...box.children].find((c) => hasClass(c, "button-container-") && c !== dock && c !== before()) };
        }
        return null;
    }
    // "group" icon from Material Icons (Apache 2.0)
    const GROUP_ICON = "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z";
    function makeDock(t) {
        const el = document.createElement("div");
        el.id = "stremiosync-dock";
        el.dataset.kind = t.kind;
        el.setAttribute("role", "button");
        el.tabIndex = -1;
        const iconEl = t.sample && t.sample.querySelector("svg");
        const iconCls = iconEl ? iconEl.getAttribute("class") || "" : "";
        if (t.sample) el.className = t.sample.className.split(/\s+/).filter((c) => c && !/^(disabled|active|selected|open)$/.test(c)).join(" ");
        else el.style.cssText = "display:flex;align-items:center;justify-content:center;width:3rem;height:3rem;cursor:pointer;color:#fff;";
        el.style.position = "relative";
        el.innerHTML = `<svg viewBox="0 0 24 24" class="${esc(iconCls)}"${iconCls ? "" : ' style="width:1.5rem;height:1.5rem"'}><path fill="currentColor" d="${GROUP_ICON}"/></svg>`
            + `<span style="position:absolute;top:22%;right:20%;width:7px;height:7px;border-radius:50%;pointer-events:none;display:none"></span>`;
        el.addEventListener("click", (e) => { e.stopPropagation(); toggle(); });
        return el;
    }
    let paceEl = null;
    function makePaceEl() {
        const el = document.createElement("div");
        el.id = "stremiosync-gap";
        el.style.cssText = "display:none;align-self:center;flex:none;min-width:5.4em;padding:0 .35rem;text-align:right;"
            + "font-size:1rem;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;color:inherit;white-space:nowrap;pointer-events:auto;cursor:pointer;user-select:none;transition:color 600ms ease";
        bindGap(el);
        return el;
    }
    function syncDock() {
        const t = settings.dock !== "floating" ? dockTarget() : null;
        if (t && t.kind === "player" && dock && dock.parentNode === t.box) {
            if (!paceEl) paceEl = makePaceEl();
            if (paceEl.parentNode !== t.box || paceEl.nextSibling !== dock) { t.box.insertBefore(paceEl, dock); paintPace(); }
        } else if (paceEl && paceEl.isConnected) paceEl.remove();
        if (!t) {
            if (dock) { dock.remove(); dock = null; }
            if (pill.hidden) { pill.hidden = false; render(); }
            return;
        }
        if (dock && dock.parentNode === t.box && t.before) { const b = t.before(); if (dock.nextSibling !== b) t.box.insertBefore(dock, b); }
        if (!dock || dock.parentNode !== t.box || dock.dataset.kind !== t.kind) {
            if (dock) dock.remove();
            dock = makeDock(t);
            t.box.insertBefore(dock, t.before ? t.before() : t.box.firstChild);
            pill.hidden = true;
            render();
            syncDock();
        }
    }
    const anchor = () => (dock && dock.isConnected ? dock : pill);

    function buildUI() {
        const host = document.createElement("div");
        host.id = "stremiosync-root";
        hostEl = host;
        document.documentElement.appendChild(host);
        root = host.attachShadow({ mode: "open" });
        // Stremio plays at 2x while a mouse button is held anywhere outside its control bar
        host.addEventListener("mousedown", (e) => e.stopPropagation());
        root.innerHTML = `<style>${CSS}</style><div class="pill" id="pill"><span class="dot" id="pdot"></span><span id="plabel">Watch together</span><span class="pace" id="ppace" hidden>0.0s</span></div><div class="panel" id="panel" hidden></div><div class="toasts" id="toasts"></div><div class="wait" id="wait" role="status" aria-live="polite" hidden></div><div class="cover" id="cover" hidden><div class="cover-card" role="status" aria-live="polite"><div class="cover-spin" aria-hidden="true"></div><div class="cover-title"></div><div class="cover-sub"></div><button class="btn ghost" data-a="showsources">Show sources</button></div></div>`;
        pill = root.getElementById("pill");
        panel = root.getElementById("panel");
        panel.addEventListener("animationend", (e) => { if (e.target === panel) panel.classList.remove("opening"); });
        toasts = root.getElementById("toasts");
        placePill();
        makeDraggable();
        uiBuilt = true;
        // fade the pill with Stremio's player controls
        let lastMove = Date.now(), lastKeepAwake = 0;
        document.addEventListener("mousemove", () => { lastMove = Date.now(); syncIdle(); }, true);
        const syncIdle = () => {
            let hide = false;
            if (!S.open && isPlayer()) {
                hide = document.querySelector('[class*="player-container"]')
                    ? !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]')
                    : Date.now() - lastMove > 3000;
            }
            pill.classList.toggle("dim", hide);
            pill.classList.toggle("gone", hide && settings.idleLook === "invisible");
            const overlayHidden = isPlayer() && !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]');
            panel.classList.toggle("ohide", S.open && inPlayerDock() && overlayHidden);
            syncDock();
            // in the player, live inside Stremio's player container and keep its controls up while open, like its menus
            const pc = inPlayerDock() ? [...document.querySelectorAll('[class*="player-container-"]')].find((e) => hasClass(e, "player-container-")) : null;
            const home = pc || document.documentElement;
            if (hostEl.parentNode !== home) home.appendChild(hostEl);
            if (pc && S.open && Date.now() - lastKeepAwake > 1000) {
                lastKeepAwake = Date.now();
                pc.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
            }
        };
        setInterval(syncIdle, 150);
        // don't let the controls hide when the mouse leaves the window while the panel is open
        const leftWindow = (e) => {
            if (S.open && inPlayerDock() && !e.relatedTarget) e.stopImmediatePropagation();
        };
        ["mouseout", "mouseleave", "pointerout", "pointerleave"].forEach((t) => window.addEventListener(t, leftWindow, true));
        window.addEventListener("resize", () => { placePill(); placePanel(); });
        // closes on a click outside; a click on the video that closes it does nothing else
        document.addEventListener("mousedown", (e) => {
            if (!S.open) return;
            const path = e.composedPath();
            if (path.includes(hostEl) || (dock && path.includes(dock))) return;
            const onControls = path.some((el) => el.classList && [...el.classList].some((c) => /^(control-bar-|nav-bar-layer|horizontal-nav-bar-|menu-layer|side-drawer|buttons-container)/.test(c)));
            if (inPlayerDock() && !onControls) swallowNextClick();
            toggle();
        }, true);
        function swallowNextClick() {
            const until = Date.now() + 700;
            const eat = (ev) => {
                if (Date.now() > until) { off(); return; }
                ev.stopPropagation(); ev.preventDefault();
                if (ev.type === "click") setTimeout(off, 350);
            };
            const off = () => ["click", "dblclick"].forEach((t) => window.removeEventListener(t, eat, true));
            ["click", "dblclick"].forEach((t) => window.addEventListener(t, eat, true));
            setTimeout(off, 750);
        }
    }

    function placePill() {
        const p = settings.pill;
        const w = pill.offsetWidth || 150, h = 36;
        let x = p ? p.x : window.innerWidth - w - 24;
        let y = p ? p.y : 76;
        x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
        y = Math.max(8, Math.min(window.innerHeight - h - 8, y));
        pill.style.left = x + "px"; pill.style.top = y + "px";
    }
    const inPlayerDock = () => !!(dock && dock.isConnected && dock.dataset.kind === "player");
    function placePanel() {
        if (!S.open) return;
        const player = inPlayerDock();
        panel.classList.toggle("inplayer", player);
        if (player) {
            // at the height of Stremio's player menus, centred over our button
            const r = dock.getBoundingClientRect(), pw = panel.offsetWidth || 340;
            const x = Math.min(window.innerWidth - pw - 16, Math.max(16, r.left + r.width / 2 - pw / 2));
            panel.style.left = x + "px";
            panel.style.right = panel.style.top = "auto";
            panel.style.bottom = "calc(7.5rem + var(--safe-area-inset-bottom, 0px))";
            return;
        }
        panel.style.right = "auto";
        const r = anchor().getBoundingClientRect();
        const pw = 340;
        let x = Math.min(window.innerWidth - pw - 10, Math.max(10, r.right - pw));
        const below = window.innerHeight - r.bottom;
        panel.style.left = x + "px";
        if (below > 300 || below > r.top) { panel.style.top = (r.bottom + 8) + "px"; panel.style.bottom = "auto"; }
        else { panel.style.bottom = (window.innerHeight - r.top + 8) + "px"; panel.style.top = "auto"; }
    }
    function makeDraggable() {
        let sx, sy, ox, oy, moved = false, down = false;
        pill.addEventListener("pointerdown", (e) => { down = true; moved = false; sx = e.clientX; sy = e.clientY; const r = pill.getBoundingClientRect(); ox = r.left; oy = r.top; pill.setPointerCapture(e.pointerId); });
        pill.addEventListener("pointermove", (e) => {
            if (!down) return;
            const dx = e.clientX - sx, dy = e.clientY - sy;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            moved = true;
            settings.pill = { x: ox + dx, y: oy + dy };
            placePill(); placePanel();
        });
        pill.addEventListener("pointerup", () => { down = false; if (moved) save(); else toggle(); });
    }
    let panelAnim = 0;
    function toggle() {
        pill.classList.remove("dim", "gone"); S.open = !S.open;
        const quick = inPlayerDock(), mine = ++panelAnim;
        panel.classList.remove("opening", "closing");
        if (S.open) {
            panel.hidden = false;
            void panel.offsetWidth; panel.classList.toggle("quick", quick); panel.classList.add("opening");
        } else if (quick && !panel.hidden) {
            panel.classList.add("closing");
            setTimeout(() => { if (mine === panelAnim && !S.open) { panel.hidden = true; panel.classList.remove("closing"); } }, 100);
        } else panel.hidden = true;
        lastView = ""; render(); placePanel();
        note("panel", S.open ? "opened" : "closed", "(" + (dock && dock.isConnected ? "docked in " + dock.dataset.kind : "floating") + ", " + view() + ")");
    }

    // important: shown even with notifications off
    function toast(msg, important) {
        if (!uiBuilt || (!important && settings.toasts === false)) return;
        const t = document.createElement("div");
        t.className = "toast"; t.textContent = msg;
        toasts.appendChild(t);
        while (toasts.children.length > 3) toasts.firstElementChild.remove();
        setTimeout(() => t.remove(), 2800);
    }

    let copied = { text: null, until: 0 };
    // Hide the room code blurs this made-up code, so unblurring a screenshot reveals nothing
    let decoy = "";
    const decoyCode = () => decoy || (decoy = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("").replace(/(.{4})(?=.)/g, "$1-"));
    const copyLabel = (text, label) => copied.text === text && Date.now() < copied.until ? "Copied" : label;
    // with html, apps that take rich paste get that, others the plain text
    function copy(text, html) {
        const done = () => { copied = { text, until: Date.now() + 1500 }; render(); setTimeout(render, 1600); };
        const plain = () => navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
        if (!navigator.clipboard || !navigator.clipboard.writeText) fallbackCopy(text, done);
        else if (html && navigator.clipboard.write && window.ClipboardItem) {
            const item = new ClipboardItem({ "text/plain": new Blob([text], { type: "text/plain" }), "text/html": new Blob([html], { type: "text/html" }) });
            navigator.clipboard.write([item]).then(done, plain);
        } else plain();
    }
    function fallbackCopy(text, done) {
        const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ } ta.remove();
    }

    let renderQueued = false;
    function renderSoon() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); } }

    const BUSY_AFTER = 600;
    function view() {
        if (S.prefsOpen) return "prefs";
        if (inRoom()) return "room";
        // keep the form up for a moment while connecting, so a quick join goes straight to the room
        if (S.session && Date.now() - (S.sessionAt || 0) < BUSY_AFTER && lastView.startsWith("idle")) return lastView;
        if (S.session) return "busy";
        return "idle:" + settings.tab;
    }

    // view change: resize first, then fade the content in
    let swapT = 0;
    function swapIn(from) {
        const quick = inPlayerDock(), still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
        clearTimeout(swapT);
        panel.classList.remove("swap"); void panel.offsetWidth; panel.classList.toggle("quick", quick); panel.classList.add("swap");
        const to = panel.offsetHeight;
        if (!quick && !still && from > 0 && Math.abs(to - from) > 2) {
            panel.style.transition = "none"; panel.style.height = from + "px"; void panel.offsetHeight;
            panel.style.transition = "height 150ms cubic-bezier(.2,0,0,1)"; panel.style.height = to + "px";
        }
        swapT = setTimeout(() => { panel.style.height = ""; panel.style.transition = ""; panel.classList.remove("swap"); }, 400);
    }
    function render() {
        if (!uiBuilt) return;
        // highlighted while open, like Stremio's top-bar menus
        if (dock) dock.classList.toggle("active", !!S.open && dock.dataset.kind === "nav");
        syncSpeedButton(); // hiding it moves the room button
        const dot = root.getElementById("pdot"), label = root.getElementById("plabel");
        let cls = "dot", text = "Watch together";
        if (inRoom() && S.conn === "connected") {
            cls += " ok";
            const n = S.room.members.length, w = S.room.members.filter((m) => m.inPlayer && m.same).length;
            text = n + " in the room" + (w ? ", " + w + " watching" : "");
        }
        else if (S.session) { cls += " wait"; text = S.conn === "reconnecting" ? "Reconnecting…" : "Connecting…"; }
        else if (S.conn === "error") { cls += " bad"; }
        dot.className = cls; label.textContent = text;
        if (dock) {
            const color = { ok: "var(--action-color, rgba(34,179,101,1))", wait: "var(--warning-color, rgba(255,165,0,1))", bad: "var(--danger-color, rgba(220,38,38,1))" }[cls.split(" ")[1]];
            const d = dock.lastElementChild;
            d.style.display = color ? "block" : "none";
            d.style.background = color || "";
            d.style.boxShadow = color ? "0 0 6px " + color : "";
            dock.title = text === "Watch together" ? text : "Watch together: " + text;
        }
        paintPace();
        placePill();
        if (!S.open) return;

        const v = view();
        if (v !== lastView) {
            const swap = lastView !== "" && !panel.hidden, from = panel.offsetHeight;
            lastView = v; buildView(v); updateDynamic(v); placePanel();
            if (swap) swapIn(from);
        }
        updateDynamic(v);
        placePanel();
    }

    // --- preferences (Stremio Enhanced's settings page, or the panel without it)
    const PREFS = [
        { key: "server", type: "input", label: "Server", def: "",
            description: "Where new rooms go. Leave empty to meet through public Nostr relays: end-to-end encrypted, nothing to set up. Or enter your own StremioSync server (e.g. watch.example.org) or your own Nostr relays (e.g. wss://relay.example.com, several separated by commas); the plugin checks which it is. Invites always open their room wherever it is. (Normally this page shows a Servers list here instead, with a password for each server.)" },
        { key: "autoFollow", type: "toggle", label: "Open what the host plays", def: true,
            description: "When you join a room, and when the host starts a title or the next episode, open it here too." },
        { key: "autoSource", type: "toggle", label: "Play the host's file automatically", def: true,
            description: "On the title you open from the room, play the first of your own sources that has the same file as the host's. Turn off to pick yourself: sources with the host's file are marked." },
        { key: "leaveOnClose", type: "toggle", label: "Leave the room when Stremio closes", def: true,
            description: "Turn off to rejoin your last room when Stremio starts again (within 6 hours)." },
        { key: "pauseWhen", type: "select", label: "Pause when someone drops out", def: "anyone",
            options: [{ label: "Anyone", value: "anyone" }, { label: "Only the host", value: "host" }, { label: "Off", value: "off" }],
            description: "For rooms you host: pause everyone when someone who was watching leaves the video, closes Stremio, crashes or loses their connection. People who haven't started watching yet don't count. Applies to your room right away." },
        { key: "waitAll", type: "toggle", label: "Wait for everyone to load", def: false,
            description: "For rooms you host: when the room starts a title, jumps, or someone opens the title, it waits paused until everyone's player has loaded that point, then starts for everyone at once. Anyone still loading after 30 s is left to catch up. Even with this off, pressing play after a skip while paused waits for anyone still loading there. Applies to your room right away." },
        { key: "maxDiff", type: "select", label: "Max time difference", def: "5",
            options: [{ label: "Off", value: "0" }, { label: "2 seconds", value: "2" }, { label: "5 seconds", value: "5" }, { label: "10 seconds", value: "10" }, { label: "30 seconds", value: "30" }],
            description: "For rooms you host: when someone falls further behind than this, everyone else pauses where they are while that person catches up (playing a little faster), then all continue together. Small gaps are caught up without pausing. Start now or play goes on without them until they're back within it. Applies to your room right away." },
        { key: "catchupAt", type: "select", label: "Catch up when behind by more than", def: "1",
            options: [{ label: "0.5 seconds", value: "0.5" }, { label: "1 second", value: "1" }, { label: "2 seconds", value: "2" }, { label: "3 seconds", value: "3" }, { label: "5 seconds", value: "5" }],
            description: "Up to this far behind the room, your player plays normally and is never touched; further behind (for more than a moment), it plays a little faster until it's back in step. Ahead of the room there's no tolerance: it plays a little slower until it's back in step." },
        { key: "jumpBehind", type: "select", label: "Jump ahead when behind by more than", def: "0",
            options: [{ label: "Off (always catch up)", value: "0" }, { label: "10 seconds", value: "10" }, { label: "15 seconds", value: "15" }, { label: "30 seconds", value: "30" }, { label: "60 seconds", value: "60" }],
            description: "When your player falls behind the room (a stall, slow loading), it catches up by playing a little faster. With a limit, it jumps to the room's position instead when you're further behind than that: quicker, but it has to load there. The room moving (a skip, a new title, a pause) always moves you with it." },
        { key: "showGap", type: "select", label: "Show your gap to the room", def: "always",
            options: [{ label: "Always", value: "always" }, { label: "While catching up", value: "catchup" }, { label: "Never", value: "never" }],
            description: "In the player, a number left of the Watch together button shows how far your player is from the room, measured (e.g. +0.2s behind, −0.1s ahead), in white; while it catches up (see the next setting), shading from white through yellow and orange to red the further off you are." },
        { key: "toasts", type: "toggle", label: "Notifications", def: true,
            description: "Pop-ups when others play, pause or seek. Errors always show." },
        { key: "hideCode", type: "toggle", label: "Hide the room code", def: false,
            description: "For streaming or recording: the room code is masked, and room codes and invites typed or pasted into Join show as dots. Copy invite still works." },
        { key: "inviteLine", type: "toggle", label: "Fun line in invites", def: true,
            description: "Copy invite adds a random line after the link, like \"Hope you brought popcorn.\" Turn off for just the text and the link." },
        { key: "dock", type: "select", label: "Watch together button", def: "bars",
            options: [{ label: "In Stremio's bars", value: "bars" }, { label: "Floating (drag to move)", value: "floating" }] },
        { key: "idleLook", type: "select", label: "Floating button while Stremio hides its controls", def: "transparent",
            options: [{ label: "Fade out", value: "transparent" }, { label: "Hide", value: "invisible" }] },
    ];
    const seAPI = (typeof StremioEnhancedAPI !== "undefined" && StremioEnhancedAPI && typeof StremioEnhancedAPI.registerSettings === "function") ? StremioEnhancedAPI : null;
    let prefsInPanel = !seAPI;
    function prefValue(p, v) {
        if (v === undefined || v === null) return undefined;
        if (p.type === "toggle") return v === true || v === "true";
        if (p.type === "input") return String(v).trim();
        return p.options.some((o) => o.value === v) ? v : undefined;
    }
    function applyPrefs(values) {
        let changed = false;
        const ruleBefore = settings.pauseWhen + "/" + settings.waitAll + "/" + settings.maxDiff;
        for (const p of PREFS) {
            const v = prefValue(p, values[p.key]);
            if (v !== undefined && settings[p.key] !== v) { settings[p.key] = v; changed = true; }
        }
        if (!changed) return;
        if (settings.server) addServer(settings.server);
        save();
        redrawServers();
        if (settings.pauseWhen + "/" + settings.waitAll + "/" + settings.maxDiff !== ruleBefore) applyRoomRule();
        if (uiBuilt) { syncDock(); lastView = ""; render(); }
    }
    // room rules for rooms you host; changes apply right away
    const myMaxDiff = () => { const n = Number(settings.maxDiff); return isFinite(n) && n > 0 ? n : 0; };
    function applyRoomRule() {
        if (!isHost() || !inRoom() || !S.room) return;
        if (S.room.pauseWhen !== undefined && S.room.pauseWhen !== settings.pauseWhen) send({ t: "pauseWhen", pauseWhen: settings.pauseWhen });
        if (S.room.wait !== undefined && S.room.wait !== !!settings.waitAll) send({ t: "wait", wait: !!settings.waitAll });
        if (S.room.maxDiff !== undefined && S.room.maxDiff !== myMaxDiff()) send({ t: "maxDiff", maxDiff: myMaxDiff() });
    }

    async function initPrefs() {
        if (!seAPI) return;
        try {
            await seAPI.registerSettings(PREFS.map((p) => {
                const o = { key: p.key, type: p.type, label: p.label, defaultValue: p.def };
                if (p.description) o.description = p.description;
                if (p.options) o.options = p.options;
                return o;
            }));
        } catch (e) {
            // already registered after a reload
            if (!/already/i.test(String((e && e.message) || e))) { log("plugin settings page unavailable:", e); prefsInPanel = true; lastView = ""; render(); return; }
        }
        try {
            const values = {};
            for (const p of PREFS) {
                const v = await seAPI.getSetting(p.key);
                // the settings page only shows stored values, so store the defaults
                if (v === null || v === undefined) await seAPI.saveSetting(p.key, settings[p.key]);
                else values[p.key] = v;
            }
            applyPrefs(values);
            if (typeof seAPI.onSettingsSaved === "function") seAPI.onSettingsSaved((all) => applyPrefs(all || {}));
        } catch (e) { log("couldn't read the plugin settings:", e); }
    }

    // --- servers
    // replaces Stremio Enhanced's plain Server field, which can't hold passwords
    function serversHTML() {
        const rows = [{ addr: "", title: "Public Nostr relays", sub: "End-to-end encrypted, nothing to set up" }].concat(settings.servers.map((x) => ({ addr: x.addr })));
        return `<div class="ssv-note">Pick where new rooms go. Invites open their room wherever it is. A server that needs a password asks for it here, once. It's kept for that server and never sent: the plugin proves it.</div>` + rows.map((r) => {
            const on = (settings.server || "") === r.addr;
            // a server can be picked once it's known to work: open, or with a password it accepted
            let sub = esc(r.sub || ""), bad = false, pass = "", why = "", checking = false;
            if (r.addr) {
                const t = knownTarget(r.addr);
                if (!t) { sub = "Checking…"; why = "Still checking this server"; resolveTarget(r.addr).then(() => redrawServers(), () => redrawServers()); }
                else if (t.err) { sub = esc(t.err); bad = true; why = "Can't be used: see below its name"; }
                else if (t.nostr) sub = "Your Nostr relays, end-to-end encrypted";
                else {
                    const kind = `<span class="ssv-kind">StremioSync server</span>`;
                    let st = serverTests.get(t.url);
                    if (!st || (st.at && Date.now() - st.at > 60000)) { retestServer(t.url, true); st = serverTests.get(t.url); }
                    const field = (ph) => `<div class="ssv-pass"><input type="password" data-ssv-pass="${esc(t.url)}" data-label="${esc(t.label)}" autocomplete="new-password" spellcheck="false" placeholder="${ph}" aria-label="Password for ${esc(t.label)}"><button type="button" class="ssv-eye" data-ssv="eye" aria-pressed="false" aria-label="Show password" title="Show password">${EYE}</button></div>`;
                    const forget = `<div class="ssv-pass"><button class="ssv-btn" data-ssv="forget" data-url="${esc(t.url)}">Forget the password</button></div>`;
                    why = { open: "", ok: "", checking: "Still checking this server", needs: "Enter its password first", wrong: "Enter the right password first",
                        busy: "Enter its password again in a minute" }[st.state] ?? "Can't be used: see below its name";
                    ({
                        checking: () => { sub = kind + "Checking…"; },
                        open: () => { sub = kind + "No password needed"; },
                        ok: () => { sub = kind + "Password saved"; pass = forget; },
                        needs: () => { sub = kind + "Needs a password"; pass = field("Password"); },
                        wrong: () => { sub = kind + "That password didn't work"; bad = true; pass = field("Password"); },
                        busy: () => { sub = kind + "Too many wrong passwords were tried on this server: try again in a minute"; bad = true; pass = field("Password"); },
                        version: () => { sub = kind + "Runs a different StremioSync release: update the plugin or the server"; bad = true; },
                        unsound: () => { sub = kind + "Doesn't log in safely: not trusted"; bad = true; },
                        unreachable: () => { sub = "Can't reach it over wss://: check the address and its HTTPS certificate"; bad = true; },
                    }[st.state === "checking" && st.was ? st.was : st.state] || (() => {}))();
                    checking = st.state === "checking";
                    const tagged = sub.startsWith(kind);
                    sub = (tagged ? kind : "") + `<span class="ssv-st">${tagged ? sub.slice(kind.length) : sub}</span>`;
                }
            }
            const locked = !!why && !on;
            return `<div class="ssv-row${on ? " on" : ""}${locked ? " locked" : ""}${checking ? " checking" : ""}"><div class="ssv-top">`
                + `<button class="ssv-pick" data-ssv="use" data-addr="${esc(r.addr)}" role="radio" aria-checked="${on}"${locked ? ` aria-disabled="true"` : ""} title="${locked ? esc(why) : "Use for new rooms"}"></button>`
                + `<div class="ssv-name" data-ssv="use" data-addr="${esc(r.addr)}"${locked ? ` title="${esc(why)}"` : ""}><div class="ssv-addr">${esc(r.title || r.addr)}</div><div class="ssv-sub${bad ? " err" : ""}">${sub}</div></div>`
                + (r.addr ? `<button class="ssv-btn" data-ssv="remove" data-addr="${esc(r.addr)}">Remove</button>` : "")
                + `</div>${pass}</div>`;
        }).join("") + `<div class="ssv-add"><input data-ssv-new placeholder="Add a server, or wss:// relays" spellcheck="false" autocomplete="off"><button class="ssv-btn" data-ssv="add">Add</button></div>`;
    }
    const serverBoxes = new Set();
    function mountServers(box) {
        box.classList.add("ssv");
        box.innerHTML = serversHTML();
        serverBoxes.add(box);
        box.addEventListener("click", (e) => {
            const b = e.target.closest("[data-ssv]");
            if (!b || !box.contains(b)) return;
            e.preventDefault(); e.stopPropagation();
            const act = b.dataset.ssv;
            if (act === "eye") {
                const f = b.parentElement.querySelector("input"), show = f.type === "password";
                f.type = show ? "text" : "password";
                b.setAttribute("aria-pressed", String(show));
                b.title = show ? "Hide password" : "Show password";
                b.setAttribute("aria-label", b.title);
                b.innerHTML = show ? EYE_OFF : EYE;
                f.focus();
                return;
            }
            if (act === "use") {
                const row = b.closest(".ssv-row");
                // not usable yet: point at what's needed instead
                if (row && row.classList.contains("locked")) {
                    const f = row.querySelector("[data-ssv-pass]");
                    if (f) f.focus();
                    row.classList.remove("nudge"); void row.offsetWidth; row.classList.add("nudge");
                    return;
                }
                useServer(b.dataset.addr);
            }
            else if (act === "remove") { removeServer(b.dataset.addr); redrawServers(); }
            else if (act === "forget") forgetPassword(b.dataset.url).then(() => note("a saved server password was forgotten"));
            else if (act === "add") addTyped(box);
        });
        box.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return;
            if (e.target.matches("[data-ssv-new]")) { e.preventDefault(); addTyped(box); }
            else if (e.target.matches("[data-ssv-pass]")) { e.preventDefault(); savePass(e.target); }
        });
        // the eye keeps the cursor in the field, and moving to it isn't leaving the field
        box.addEventListener("mousedown", (e) => { if (e.target.closest(".ssv-eye")) e.preventDefault(); });
        box.addEventListener("focusout", (e) => {
            if (!e.target.matches("[data-ssv-pass]")) return;
            if (e.relatedTarget && e.relatedTarget.parentElement === e.target.parentElement) return;
            savePass(e.target);
        });
        // keep Stremio's shortcuts out of these inputs
        ["keydown", "keyup", "keypress"].forEach((ev) => box.addEventListener(ev, (e) => { if (e.target && e.target.tagName === "INPUT") e.stopPropagation(); }));
    }
    function savePass(input) {
        const pw = input.value;
        input.value = "";
        if (!pw) return;
        setPassword(input.dataset.ssvPass, pw).then((r) => note("password for", input.dataset.label + ":", r.state), (e) => { log("couldn't check the password", e); retestServer(input.dataset.ssvPass); });
    }
    function addTyped(box) {
        const el = box.querySelector("[data-ssv-new]"), v = el ? el.value.trim() : "";
        if (!v) return;
        el.value = "";
        addServer(v);
        redrawServers();
    }
    // don't redraw under someone typing
    function redrawServers() {
        for (const box of [...serverBoxes]) {
            if (!box.isConnected) { serverBoxes.delete(box); continue; }
            const ae = box.getRootNode().activeElement;
            if (ae && box.contains(ae) && ae.tagName === "INPUT" && ae.value) { setTimeout(redrawServers, 1000); continue; }
            box.innerHTML = serversHTML();
        }
    }
    function enhanceSettingsPage() {
        const field = document.querySelector('input.plugin-setting-input[data-key="server"]');
        if (!field || field.dataset.ssv) return;
        const page = field.closest('[id$="-settings-modal"]');
        if (!page || !page.querySelector('[data-key="autoSource"]')) return;
        const row = field.closest(".enhanced-option");
        if (!row) return;
        field.dataset.ssv = "1";
        if (!document.getElementById("stremiosync-servers-css")) {
            const st = document.createElement("style");
            st.id = "stremiosync-servers-css"; st.textContent = SERVERS_CSS;
            document.head.appendChild(st);
        }
        field.value = settings.server || "";
        const wrap = document.createElement("div");
        wrap.className = "enhanced-option";
        wrap.style.cssText = "display:block;margin-bottom:20px";
        wrap.innerHTML = `<div class="enhanced-option-label" style="font-size:1.1em;line-height:1.4;margin-bottom:8px">Servers</div>`;
        const box = document.createElement("div");
        wrap.appendChild(box);
        mountServers(box);
        row.after(wrap);
        row.style.display = "none";
    }

    // --- panel views
    const header = (title) => `<div class="hd"><h3>${title}</h3>`
        + (prefsInPanel && !S.prefsOpen ? `<button class="x" data-a="prefs" title="Settings">⚙</button>` : "")
        + `</div>`;
    function whereText() {
        const raw = (settings.server || "").trim();
        if (!raw) return "Rooms go through public Nostr relays, end-to-end encrypted.";
        const r = knownTarget(raw);
        if (!r) { resolveTarget(raw).then(renderSoon, renderSoon); return "Checking " + esc(raw) + "…"; }
        if (r.err) return `<span class="err">${esc(r.err)}</span>`;
        if (r.nostr) return `Rooms go through ${r.relays.length === 1 ? "the Nostr relay" : "your Nostr relays"} <b>${esc(r.relays.map((u) => new URL(u).host).join(", "))}</b>, end-to-end encrypted.`;
        return `Rooms are on <b>${esc(r.label)}</b>.`;
    }
    function whereNote() {
        const how = seAPI && !prefsInPanel ? "Change it under Settings → Plugins → StremioSync." : "Change it in ⚙ Settings.";
        return `<div class="note where" title="${how}">${whereText()}</div>`;
    }

    function buildView(v) {
        if (v === "prefs") {
            panel.innerHTML = header("Settings") + PREFS.map((p) => {
                const text = `<div class="pl"><div>${esc(p.label)}</div>${p.description ? `<div class="note" style="margin-top:3px">${esc(p.description)}</div>` : ""}</div>`;
                if (p.type === "toggle") return `<div class="pref row-pref">${text}<button class="tg${settings[p.key] ? " on" : ""}" data-pref="${p.key}"></button></div>`;
                if (p.type === "select") return `<div class="pref">${text}<select data-pref="${p.key}">${p.options.map((o) => `<option value="${esc(o.value)}"${settings[p.key] === o.value ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select></div>`;
                if (p.key === "server") return `<div class="pref"><div class="pl"><div>Servers</div></div><div data-ssv-box></div></div>`;
                return `<div class="pref">${text}<input data-pref="${p.key}" value="${esc(settings[p.key])}" placeholder="Empty: public Nostr relays" spellcheck="false"></div><div class="note where">${whereText()}</div>`;
            }).join("") + `<button class="btn ghost" data-a="prefsdone">Done</button>`;
            panel.querySelectorAll("select[data-pref],input[data-pref]").forEach((el) => el.addEventListener("change", () => applyPrefs({ [el.dataset.pref]: el.value })));
            panel.querySelectorAll("[data-ssv-box]").forEach(mountServers);
        } else if (v === "busy") {
            panel.innerHTML = header("Watch Together") + `<div class="card"><div style="font-weight:700" id="busyText"></div><div class="note" id="busySub"></div></div>
              <button class="btn ghost" data-a="leave">Cancel</button>`;
        } else if (v.startsWith("idle")) {
            const join = settings.tab === "join";
            panel.innerHTML = header("Watch Together") + `
              <label>Your name</label><input id="name" maxlength="24" value="${esc(settings.name)}">
              <div class="seg" style="margin-top:18px"><button data-tab="join" class="${join ? "on" : ""}">Join</button><button data-tab="create" class="${join ? "" : "on"}">Create</button></div>
              ${join ? `
                <label>Invite</label>
                <div class="addr"><input id="invite" placeholder="Paste the invite a friend sent you" value="${settings.hideCode ? "" : esc(S.lastInvite || "")}" spellcheck="false"${settings.hideCode ? ' class="masked"' : ""}><button class="copy" data-a="pasteinvite">Paste</button></div>
                <button class="btn" data-a="joininvite">Join room</button>
                <button class="linkbtn" data-a="showcode">Have a room code instead?</button>
                <div id="codeRow"${S.codeOpen ? "" : " hidden"}>
                  <input id="code" maxlength="24" value="${settings.hideCode ? "" : esc(settings.lastCode)}"${settings.hideCode ? ' class="masked"' : ""} placeholder="e.g. ABCD-EFGH-JKMN-PQRS" spellcheck="false" style="margin-top:8px;text-transform:uppercase;letter-spacing:2px;font-weight:700">
                  ${whereNote()}
                  <button class="btn ghost" data-a="join">Join with code</button>
                </div>` : `
                <label>Who controls playback</label><select id="mode"><option value="shared">Everyone</option><option value="host">Only me (host)</option></select>
                ${whereNote()}
                <button class="btn" data-a="create">Create room</button>`}
              <div id="err"></div>`;
            const sel = root.getElementById("mode");
            if (sel) { sel.value = settings.createMode; sel.addEventListener("change", () => { settings.createMode = sel.value; save(); }); }
            // clearing the name goes back to your Stremio profile's
            const n = root.getElementById("name"); n.addEventListener("change", () => {
                const typed = n.value.trim();
                settings.nameAuto = !typed;
                settings.name = typed || defaultName();
                if (!typed) n.value = settings.name;
                save();
            });
            // a pasted invite joins right away; a bare token only when pasted whole, since typing a room code passes through valid tokens
            ["invite", "code"].forEach((id) => {
                const el = root.getElementById(id); if (!el) return;
                el.addEventListener("input", (e) => {
                    const bare = id === "invite" && /^insertFrom/.test(e.inputType || "");
                    if (readInvite(el.value, bare)) useInvite(el.value);
                });
            });
            panel.querySelectorAll("input").forEach((i) => i.addEventListener("input", clearError));
            const enter = (e) => {
                if (e.key !== "Enter") return;
                const id = e.target.id;
                panel.querySelector(id === "code" ? "[data-a=join]" : "[data-a=joininvite],[data-a=create]").click();
            };
            panel.querySelectorAll("input").forEach((i) => i.addEventListener("keydown", enter));
        } else if (v === "room") {
            panel.innerHTML = header("Watch Together") + `
              <div id="conn"></div>
              <div id="now"><div id="nowTitle"></div><div id="nowHow"></div><div id="nowWhere"></div><div id="nowOpen"></div></div>
              <div id="share"></div>
              <div class="sec">Room</div><div id="rules"></div>
              <div class="sec">People</div><div id="mems"></div>`;
        }
    }

    // only rewrite when changed: replacing a button mid-click loses the click
    function setHTML(el, html) {
        if (!el || el.__html === html) return;
        el.innerHTML = html; el.__html = html;
    }

    function updateDynamic(v) {
        if (v === "prefs") { const w = whereText(); panel.querySelectorAll(".where").forEach((el) => { if (el.innerHTML !== w) el.innerHTML = w; }); return; }
        if (v === "busy") {
            const s = S.session || {};
            root.getElementById("busyText").textContent = (s.code ? (settings.hideCode ? "Joining the room" : "Joining room " + Nostr.showCode(s.code)) : "Creating a room") + "…";
            const rb = s.nostr ? relayNow(s) : null;
            root.getElementById("busySub").textContent = s.nostr ? "via " + (rb.primary ? rb.kind + " " + rb.primary : s.label) : "on " + (s.label || "");
            return;
        }
        if (v.startsWith("idle")) {
            // errors go away after 6 s or when you type
            if (S.conn === "error" && S.connMsg) {
                if (S.errShown !== S.connMsg) { S.errShown = S.connMsg; S.errAt = Date.now(); }
                else if (Date.now() - S.errAt > ERROR_MS) clearError();
            }
            const err = root.getElementById("err");
            if (err) setHTML(err, S.conn === "error" && S.connMsg ? `<div class="banner err-box">${esc(S.connMsg)}</div>` : "");
            const w = whereText(); panel.querySelectorAll(".where").forEach((el) => { if (el.innerHTML !== w) el.innerHTML = w; });
            const busy = !!S.session || !!S.resolving;
            panel.querySelectorAll('[data-a="create"],[data-a="join"],[data-a="joininvite"]').forEach((b) => {
                if (!b.dataset.label) b.dataset.label = b.textContent;
                const mine = busy && S.pressed === b.dataset.a;
                b.disabled = busy;
                const t = mine ? "Connecting…" : b.dataset.label;
                if (b.textContent !== t) b.textContent = t;
            });
            return;
        }
        if (v !== "room") return;
        const sess = S.session || {};
        setHTML(root.getElementById("conn"), S.conn !== "reconnecting" ? ""
            : restarting() ? `<div class="banner" style="margin:0 0 14px">${esc(sess.label)} is restarting, back in a moment…</div>`
            : `<div class="banner" style="margin:0 0 14px">Connection lost, reconnecting to ${esc(sess.nostr ? (sess.relays || []).map(hostOf).join(", ") : sess.label)}…</div>`);

        const rn = sess.nostr ? relayNow(sess) : null;
        const where = sess.nostr
            ? `<div class="note" title="${esc(rn.tip)}">via ${rn.primary ? `${rn.kind} <b>${esc(rn.primary)}</b>` : esc(sess.label)}, E2EE</div>`
            : `<div class="note">on <b>${esc(sess.label)}</b></div>`;
        const rm = S.room && S.room.media;
        const host = ((S.room && S.room.members) || []).find((m) => m.host);
        let what, how;
        if (!rm || !rm.key) {
            what = `<div class="now idle">Nothing playing yet</div>`;
            how = isHost() ? "Open any title: everyone else will follow." : "Waiting for the host to pick something…";
        } else {
            what = `<div class="now" title="${esc(rm.title)}">${esc(rm.title || rm.key)}</div>`;
            const bit = (icon, tip, text = "") => `<span class="bit" title="${tip}" aria-label="${tip}">${icon}${esc(text)}</span>`;
            const at = S.rs ? fmt(expectedPos(Clock.mono())) : "";
            const bits = !S.rs ? [] : S.rs.hold ? [`<span>${S.rs.catchup ? "Waiting for someone to catch up at " : "Waiting for everyone to load at "}${esc(at)}</span>`]
                : [S.rs.paused ? bit(ICON.pause, "Paused", at) : bit(ICON.play, "Playing", at)];
            if (host && !host.inPlayer && host.id !== S.you) bits.push(bit(ICON.away, "The host isn't watching"));
            const same = sameFileAsHost();
            if (same !== null) bits.push(same ? bit(ICON.same, "You're playing the same file as the host") : bit(ICON.other, "You're playing a different file from the host's"));
            how = bits.join("");
        }
        const cant = !!(rm && cantOpen && cantOpen.key === rm.key && mediaKey() !== rm.key);
        let open = rm && titlePage(rm.key) && mediaKey() !== rm.key && (cant || !onTitlePage(rm.key))
            ? `<button class="btn${cant ? " ghost" : ""}" data-a="open"${cant ? " disabled" : ""} title="${cant ? "None of your add-ons can open this title" : "Opens it in your Stremio and plays it from your own sources"}">${isHost() ? "Back to the room's title" : "Open host's title"}</button>` : "";
        if (cant) open += `<div class="note">None of your add-ons can open this title.</div>`;
        if (S.rs && S.rs.hold && canControl() && ((S.room && S.room.waiting) || []).length)
            open += `<button class="btn ghost" data-a="go" title="Start playing now; whoever is still loading catches up">Start now</button>`;
        setHTML(root.getElementById("nowTitle"), what);
        setHTML(root.getElementById("nowHow"), how ? `<div class="note how">${how.startsWith("<") ? how : esc(how)}</div>` : "");
        setHTML(root.getElementById("nowWhere"), where);
        setHTML(root.getElementById("nowOpen"), open);

        const code = roomCode();
        const invite = makeInvite(sess, code), link = INVITE_PAGE + invite;
        // one line per room, so the text holds still between renders
        const msg = inviteMessage(sess);
        const text = [msg.text, link].filter(Boolean).join(" ") + (msg.line ? "\n" + msg.line : "");
        const html = [msg.text && esc(msg.text), `<a href="${esc(link)}">${esc(invite)}</a>`].filter(Boolean).join(" ") + (msg.line ? "<br>" + esc(msg.line) : "");
        setHTML(root.getElementById("share"), `<div class="card invite">
            <div class="invite-acts"><button class="btn" data-copy="${esc(text)}" data-html="${esc(html)}">${copyLabel(text, "Copy invite")}</button><button class="btn danger" data-a="leave">Leave</button></div>
            <div class="code-line"><span>Room code</span>${settings.hideCode ? `<span class="code hid" role="img" aria-label="Room code hidden" title="Hidden. Copy invite still works."><span aria-hidden="true">${decoyCode()}</span></span>` : `<span class="code">${esc(Nostr.showCode(code))}</span>`}</div></div>`);

        const mode = (S.room && S.room.mode) || "shared";
        const seg = (attr, value, opts) => `<div class="seg rule-seg">${opts.map(([k, l]) => `<button data-${attr}="${k}" class="${value === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
        setHTML(root.getElementById("rules"), isHost()
            ? `<div class="rule-label">Playback control</div>${seg("mode", mode, [["shared", "Everyone"], ["host", "Only the host"]])}`
            : `<div class="rule"><span>Playback control</span><span class="rule-val">${mode === "host" ? "Only the host" : "Everyone"}</span></div>`);

        // for the host, hovering someone shows "Make host"
        const list = (S.room && S.room.members) || [];
        setHTML(root.getElementById("mems"), list.map((m) => {
            // an icon per state, explained on hover
            const drift = typeof m.drift === "number" && Math.abs(m.drift) >= 0.15 ? m.drift : null;
            const waited = S.rs && S.rs.hold && ((S.room && S.room.waiting) || []).includes(m.id);
            const [icon, tip, extra, cls] = waited ? (S.rs.catchup ? [ICON.ahead, "Catching up: the room waits for them"] : m.pick ? [ICON.pick, "Choosing a source: the room waits for them"] : [ICON.wait, "Loading: the room waits for them"]).concat("", " wait")
                : m.cant ? [ICON.cant, "None of their add-ons can open this title"]
                : m.pick ? [ICON.pick, "Choosing a source"]
                : !m.inPlayer ? [ICON.away, "Not watching: browsing Stremio"]
                : !m.same ? [ICON.other, "Watching another title"]
                : m.buf ? [ICON.wait, "Loading"]
                : [m.paused ? ICON.pause : ICON.play, (m.paused ? "Paused" : "Playing") + (drift === null ? ", in step with the room" : ", " + Math.abs(drift).toFixed(1) + " s " + (drift > 0 ? "behind" : "ahead of") + " the room"),
                    drift === null ? "" : (drift > 0 ? "+" : "−") + Math.abs(drift).toFixed(1) + "s"];
            const me = m.id === S.you, canPromote = isHost() && !m.host;
            return `<div class="mem${m.host ? " host" : ""}${canPromote ? " can" : ""}">
              <div class="av" style="background:${colorFor(m.id)}33;color:${colorFor(m.id)}"${m.host ? ' title="Host: controls the room"' : ""}>${esc((m.name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(m.avatar))}" alt=""></div>
              <div class="nm"><span class="who">${esc(m.name)}</span>${me ? '<span class="you">you</span>' : ""}</div>
              <div class="right"><span class="tag${cls || ""}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon}${extra ? `<span>${esc(extra)}</span>` : ""}</span>${canPromote ? `<button class="mk" data-promote="${esc(m.id)}" title="Give ${esc(m.name)} control of the room">Make host</button>` : ""}</div></div>`;
        }).join("") || `<div class="muted">Just you so far.</div>`);
    }

    const ERROR_MS = 6000;
    function clearError() {
        if (S.conn !== "error") return;
        S.conn = "idle"; S.connMsg = ""; S.errShown = null;
        const err = root && root.getElementById("err"); if (err) setHTML(err, "");
        render();
    }

    function useInvite(text) {
        const inv = readInvite(text, true);
        if (!inv) { S.conn = "error"; S.connMsg = "That isn't a StremioSync invite"; render(); return false; }
        S.lastInvite = text.trim();
        const nameEl = root.getElementById("name"); if (nameEl && nameEl.value.trim()) settings.name = nameEl.value.trim();
        settings.tab = "join";
        save();
        if (inv.nostr) { startSession(inv); return true; }
        settings.lastCode = inv.code; save();
        startSession({ url: inv.url, label: inv.label, code: inv.code });
        return true;
    }

    // an invite link opens stremio:///?ss=<token>, which Stremio routes to #/?ss=<token>: join right away
    function joinFromLink() {
        const m = /^#\/?\?(?:.*&)?ss=([A-Za-z0-9._-]+)/.exec(location.hash);
        if (!m) return;
        history.replaceState(null, "", location.href.split("#")[0] + "#/");
        const text = INVITE_PAGE + m[1], inv = readInvite(text);
        if (!inv) { toast("That invite link isn't complete", true); return; }
        const s = S.session;
        if (s && s.code === inv.code && (inv.nostr ? s.nostr && [...s.relays].sort().join() === [...inv.relays].sort().join() : s.url === inv.url)) { toast("You're already in this room"); return; }
        log("joining from an invite link");
        toast("Joining the room from the invite");
        useInvite(text);
    }

    function onClick(e) {
        const t = e.target.closest("button");
        note("panel click:", t ? (t.dataset.a || (t.dataset.mode ? "mode " + t.dataset.mode : t.dataset.promote ? "make host" : t.dataset.copy ? "copy" : t.dataset.tab ? "tab " + t.dataset.tab : t.textContent.trim().slice(0, 20))) : "(not a button: " + (e.target.tagName || "?") + ")");
        if (!t) return;
        const val = (id) => { const el = root.getElementById(id); return el ? el.value.trim() : ""; };
        if (t.dataset.tab) { settings.tab = t.dataset.tab; save(); lastView = ""; render(); return; }
        if (t.dataset.copy) { copy(t.dataset.copy, t.dataset.html); return; }
        if (t.dataset.mode) {
            if (isHost()) { send({ t: "mode", mode: t.dataset.mode }); settings.createMode = t.dataset.mode; save(); }
            return;
        }
        if (t.dataset.promote) { send({ t: "promote", id: t.dataset.promote }); return; }
        if (t.dataset.pref) { applyPrefs({ [t.dataset.pref]: !settings[t.dataset.pref] }); return; }
        const readForm = () => {
            const n = val("name"); if (n) settings.name = n;
            save();
        };
        const withTarget = (go) => {
            S.conn = "idle"; S.connMsg = ""; S.resolving = true; render();
            resolveTarget(settings.server).then((u) => {
                S.resolving = false;
                if (u.err) { S.conn = "error"; S.connMsg = u.err; render(); return; }
                go(u);
            });
        };
        if (/^(create|join|joininvite)$/.test(t.dataset.a || "")) S.pressed = t.dataset.a;
        switch (t.dataset.a) {
            case "prefs": S.prefsOpen = true; lastView = ""; render(); break;
            case "prefsdone": S.prefsOpen = false; lastView = ""; render(); break;
            case "showcode": {
                S.codeOpen = !S.codeOpen;
                const row = root.getElementById("codeRow"); if (row) row.hidden = !S.codeOpen;
                if (S.codeOpen) { const c = root.getElementById("code"); if (c) c.focus(); }
                placePanel();
                break;
            }
            case "joininvite": {
                readForm();
                const text = val("invite");
                if (!text) { S.conn = "error"; S.connMsg = "Paste the invite a friend sent you"; render(); return; }
                useInvite(text);
                break;
            }
            case "join": {
                readForm();
                const code = val("code").toUpperCase().replace(/[^A-Z0-9]/g, "");
                if (!code) { S.conn = "error"; S.connMsg = "Enter the room code your friend sent you"; render(); return; }
                settings.lastCode = code; save();
                withTarget((u) => {
                    if (!Nostr.validCode(code)) {
                        S.conn = "error";
                        S.connMsg = "Room codes have 16 characters, like ABCD-EFGH-JKMN-PQRS";
                        render(); return;
                    }
                    startSession(u.nostr ? nostrSession(code, u.relays) : { url: u.url, label: u.label, code });
                });
                break;
            }
            case "create": {
                readForm();
                settings.createMode = val("mode") || "shared"; save();
                withTarget((u) => startSession(u.nostr ? Object.assign(nostrSession("", u.relays), { create: true, mode: settings.createMode, pauseWhen: settings.pauseWhen, wait: !!settings.waitAll, maxDiff: myMaxDiff() })
                    : { url: u.url, label: u.label, code: Nostr.newCode(), create: true, mode: settings.createMode }));
                break;
            }
            case "pasteinvite":
                if (navigator.clipboard && navigator.clipboard.readText) {
                    navigator.clipboard.readText().then((x) => useInvite(x), () => toast("Couldn't read the clipboard: paste with Ctrl+V into the Invite field", true));
                } else toast("Paste with Ctrl+V into the Invite field", true);
                break;
            case "leave": leave(false); break;
            case "go": send({ t: "go" }); break;
            case "open":
                if (S.room && S.room.media && titlePage(S.room.media.key)) openTitle(S.room.media.key);
                else note("Open host's title: the room has nothing to open");
                break;
        }
    }

    function init() {
        bootKey = mediaKey() || null;
        buildUI();
        initPrefs();
        new MutationObserver(enhanceSettingsPage).observe(document.body, { childList: true });
        root.addEventListener("click", onClick);
        // keep Stremio's shortcuts out of our inputs
        ["keydown", "keyup", "keypress"].forEach(ev => root.addEventListener(ev, (e) => { if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) e.stopPropagation(); }));
        render();
        setInterval(() => {
            const av = readAvatar();
            if (av !== null && av !== settings.avatar) {
                settings.avatar = av; save();
                if (inRoom() && S.conn === "connected") { send({ t: "profile", avatar: av }); note("picture changed → sent to the room"); }
            }
            readDefaultPicture();
            const pn = readProfileName();
            if (pn && pn !== settings.profileName) { settings.profileName = pn; save(); }
            if (pn && settings.nameAuto && pn !== settings.name) {
                settings.name = pn; save();
                const box = root.getElementById("name"); if (box && root.activeElement !== box) box.value = pn;
                if (inRoom() && S.conn === "connected") { send({ t: "profile", avatar: myAvatar(), name: pn }); note("name follows your Stremio profile → sent to the room"); }
            }
            // remember the live room so a reload rejoins it
            if (inRoom() && S.conn === "connected" && settings.active) {
                settings.active.at = Date.now();
                // hosting on Nostr: keep what's needed to resume
                settings.active.snap = nl ? nl.snapshot() : null;
                save();
            }
            render();
        }, 1000);
        // sessionStorage tells a reload from a fresh start
        let fresh = true;
        try { fresh = !sessionStorage.getItem("stremiosync:alive"); sessionStorage.setItem("stremiosync:alive", "1"); } catch (e) { /* ignore */ }
        const a = settings.active;
        // reload: rejoin within a minute; fresh start: only if "Leave the room when Stremio closes" is off
        const maxAge = fresh ? (settings.leaveOnClose ? -1 : 6 * 3600 * 1000) : 60000;
        if (a && (a.url || a.nostr) && a.code && Date.now() - a.at < maxAge) {
            log("rejoining room " + a.code + (fresh ? " after restart" : " after reload"));
            if (a.nostr) startSession(Object.assign(nostrSession(a.code, a.relays), { snap: a.snap || null }));
            else startSession({ url: a.url, label: a.label, code: a.code, slot: a.slot });
        } else if (a) { settings.active = null; save(); }
        joinFromLink();
        window.addEventListener("hashchange", joinFromLink);
        log("loaded");
    }
    // run StremioSyncDebug() in the dev tools console
    window.StremioSyncDebug = () => ({
        conn: S.conn, connMsg: S.connMsg, room: S.room ? roomCode() : null, you: S.you, host: isHost(),
        log: timeline.slice(), isHost: isHost(),
        profileName: { using: settings.name, followsProfile: settings.nameAuto, lastSeen: nameSeen.name, where: nameSeen.spot,
            secondsAgo: nameSeen.at ? Math.round((Date.now() - nameSeen.at) / 1000) : null, skipped: nameSeen.skipped,
            spotsNow: document.querySelectorAll(PROFILE_NAME_SPOTS).length, pluginBuild: "profile-name-2" },
        myPicture: { detected: readAvatar(), remembered: settings.avatar, inRoom: ((S.room && S.room.members) || []).filter((m) => m.id === S.you).map((m) => m.avatar)[0] },
        members: ((S.room && S.room.members) || []).map((m) => m.name + (m.id === S.you ? " (you)" : "") + (m.host ? " (host)" : "")), roomVersion: roomRv,
        traffic: nl && nl.traffic ? nl.traffic() : null,
        waitingFor: waitIds().map((id) => { const m = ((S.room && S.room.members) || []).find((x) => x.id === id); return m ? m.name + (id === S.you ? " (you)" : "") : id; }),
        transport: viaNostr() ? "nostr" : S.session ? "server" : null, cantOpen: cantOpen ? cantOpen.key : null, hostingNostr: !!(nl && nl.hosting()), relays: nl ? nl.relays() : null,
        mode: S.room && S.room.mode, roomKey: S.room && S.room.media && S.room.media.key, myKey: curKey,
        sameMedia: sameMedia(), gap: +measuredGap().toFixed(2), rs: S.rs, source: { mine: mySrc.prints, host: S.room && S.room.media && S.room.media.src, sameFile: sameFileAsHost() }, clock: clock.info(), rtt: S.rtt,
        player: (getVideo(), playerKind), playerTime: (() => { const v = getVideo(); return v ? Math.round(v.currentTime * 10) / 10 : null; })(),
        visit: { title: visit.key, joinedRoomTitle: visit.joined, hostSettled: visit.settled, secondsIn: Math.round((Date.now() - visit.since) / 1000) },
    });
    if (document.body) init(); else document.addEventListener("DOMContentLoaded", init);
})();
