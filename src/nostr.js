    // --- Nostr rooms (nostr:begin)
    // the host's plugin runs the room; events are encrypted and ephemeral
    const Nostr = (function () {
        const KIND = 20690;
        const DEFAULT_RELAYS = ["wss://nostr.mom", "wss://nos.lol", "wss://relay.snort.social", "wss://relay.ditto.pub", "wss://yabu.me"];
        const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no look-alikes
        const CODE_LEN = 16; // ~79 bits
        const MAX_MEMBERS = 24;
        const PROTO_V = 5;
        const LINK_KIND = 20691; // signed links in a room's line of hosts, never published
        const MAX_LINE = 128; // host changes a room can go through: a welcome carries the whole line
        const T = { // ms
            tick: 500, hello: 3000, join: 10000, relays: 10000,
            hostSilent: 6000, // host silence before the next in line takes over
            hostGone: 300000, // a room that remembers its host drops its title after this long without them
            electStep: 2000,
            resume: 4000,
            lineEvery: 20000, // the host's line goes out again this often, for anyone who missed it
            memberSilent: 12000,
            relayPause: 2000, // doubles up to a minute
            resendFor: 20000,
            relaySilent: 5000,
            // no relay left: the network is down. A fresh attempt this often, at first and later on, and for how long
            redial: 300, redialLater: 1500, hurry: 20000, hurryFor: 120000,
            brief: 900, patient: 8000, // how long one may hang: all but one are brief, so slow networks get through too
            probe: 600, // after sleep, a relay has this long to show its connection survived
            unanswered: 3000, // a relay that says nothing to what we send for this long: its connection may be dead
            beat: 2000,
            maxLead: 500, maxRateLead: 500, startMargin: 30, defaultDelay: 60, // same as the server
            holdMax: 30000, skipHold: 500, // skipHold: in a room that doesn't wait, a play starts this long after whoever pressed has loaded
            holdPickMax: 300000, // while someone is still picking a source
            away: 6000,
            memberRate: 20, // messages a second a member may send in a room with limits against floods, 3 s worth at once
            strangerRate: 30, // signature checks a second for keys the room doesn't know (and as many for answers to us)
            maxAge: 300, // seconds: older events are dropped as replays; clocks can be this far apart
        };
        const enc = new TextEncoder();
        // a token bucket: `burst` at once, then one every `every` ms
        const refill = (b, burst, every, now) => { b.left = Math.min(burst, b.left + (now - b.at) / every); b.at = now; return b.left >= 1; };
        const allow = (b, burst, every, now) => { if (!refill(b, burst, every, now)) return false; b.left--; return true; };

        const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
        const unhex = (s) => Uint8Array.from(String(s).match(/../g) || [], (x) => parseInt(x, 16));
        // Nostr events (ids, BIP-340 signatures, checks) come from nostr-tools, on the audited @noble libraries
        const keyPair = (sk) => ({ sk, pub: getPublicKey(sk) });
        const makeEvent = (kp, topic, content) => finalizeEvent({ created_at: Math.floor(Date.now() / 1000), kind: KIND, tags: [["t", topic]], content }, kp.sk);

        // the code gives the key and topic; seed + topic give our per-room key
        async function roomKeys(code, seedHex) {
            const hk = (info) => ({ name: "HKDF", hash: "SHA-256", salt: enc.encode("stremiosync/nostr/v2"), info: enc.encode(info) });
            const base = await crypto.subtle.importKey("raw", enc.encode(code), "HKDF", false, ["deriveBits"]);
            const key = new Uint8Array(await crypto.subtle.deriveBits(hk("encryption"), base, 256));
            const topic = hex(new Uint8Array(await crypto.subtle.deriveBits(hk("topic"), base, 128)));
            const seed = await crypto.subtle.importKey("raw", unhex(seedHex), "HKDF", false, ["deriveBits"]);
            const kp = keyPair(new Uint8Array(await crypto.subtle.deriveBits(hk("member:" + topic), seed, 256)));
            return { code, key, topic, kp };
        }
        // NIP-44 v2 (nostr-tools), with the room's key as the conversation key
        const seal = (key, obj) => nip44.encrypt(JSON.stringify(obj), key);
        const unseal = (key, s) => JSON.parse(nip44.decrypt(String(s), key));

        // A room's code is a hash of its founder's key, so the code tells who started the room. The founder names
        // the first host, and every host after names the next (a link), so having the code doesn't make you host.
        const HEX64 = /^[0-9a-f]{64}$/;
        async function codeOf(founder) {
            const h = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode("stremiosync/nostr/v5/founder|" + founder)));
            let n = 0n;
            for (const b of h.slice(0, 16)) n = (n << 8n) | BigInt(b);
            let out = "";
            for (let i = 0; i < CODE_LEN; i++) { out += ALPHABET[Number(n % 31n)]; n /= 31n; }
            return out;
        }
        // signed by the host at place n - 1 (the founder for 1): k hosts at place n. "to": handed over;
        // "line": k may take over once that host goes quiet, ahead of a higher rank or an older set
        function signLink(kp, f) {
            const ev = finalizeEvent({ created_at: Math.floor(Date.now() / 1000), kind: LINK_KIND, tags: [], content: JSON.stringify(f) }, kp.sk);
            return readLink(kp.pub, [ev.created_at, ev.content, ev.sig], f.r);
        }
        function readLink(by, c, topic) {
            if (!Array.isArray(c) || c.length !== 3 || !Number.isSafeInteger(c[0]) || typeof c[1] !== "string" || c[1].length > 300 || typeof c[2] !== "string") return null;
            const ev = { kind: LINK_KIND, created_at: c[0], tags: [], content: c[1], pubkey: by, sig: c[2] };
            ev.id = getEventHash(ev);
            if (!verifyEvent(ev)) return null;
            let f;
            try { f = JSON.parse(c[1]); } catch (e) { return null; }
            if (!f || f.r !== topic || !Number.isSafeInteger(f.n) || f.n < 1 || f.n > MAX_LINE || !HEX64.test(f.k)) return null;
            if (f.t === "line" ? !(Number.isSafeInteger(f.set) && f.set >= 0 && Number.isSafeInteger(f.rank) && f.rank >= 0 && f.rank < MAX_MEMBERS) : f.t !== "to") return null;
            return { t: f.t, n: f.n, k: f.k, set: f.set, rank: f.rank, by, c };
        }
        // a room's whole line, checked from its code: { f: founder, links }, the host last
        async function readLine(x, code, topic) {
            if (!x || typeof x !== "object" || !HEX64.test(x.f) || !Array.isArray(x.links) || !x.links.length || x.links.length > MAX_LINE) return null;
            if (await codeOf(x.f) !== code) return null;
            const links = [];
            let by = x.f;
            for (const c of x.links) {
                const l = readLink(by, c, topic);
                if (!l || l.n !== links.length + 1 || (l.n === 1 && l.t !== "to")) return null;
                links.push(l);
                by = l.k;
            }
            return { f: x.f, links };
        }
        const lineOut = (ln) => ({ f: ln.f, links: ln.links.map((l) => l.c) });
        const headOf = (ln) => ln.links[ln.links.length - 1].k;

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
        function pool(urls, topic, onEvent, onCount, onAccepted) {
            // rate-limited relays are skipped with backoff; repeated hard refusals drop them
            const relays = urls.map((url) => ({ url, ws: null, up: false, wait: 1000, dialed: 0, patience: 0, heard: 0, asked: 0, spared: 0, sub: null, rejects: 0, dead: false, timer: null, pauseUntil: 0, pauseMs: T.relayPause, log: [] }));
            const count = (r, what) => { const now = Date.now(); r.log.push([now, what]); while (r.log.length && now - r.log[0][0] > 60000) r.log.shift(); };
            let closed = false, turn = 0, lastUp = 0, subs = 0;
            const hurried = () => !upCount() && Date.now() - lastUp < T.hurryFor;
            const upCount = () => relays.filter((r) => r.up).length;
            // room changes are resent until some relay accepts them; a newer one replaces an older one
            const pending = new Map();
            let resent = 0, lost = 0, unconfirmed = 0, limitedAt = 0;
            const sendTo = (p, rs) => { for (const r of rs) { try { r.ws.send(p.s); r.asked ||= Date.now(); count(r, "sent"); p.out.set(r.url, Date.now()); } catch (e) { /* closing */ } } };
            const retry = setInterval(() => {
                if (closed || !pending.size) return;
                const now = Date.now();
                for (const [id, p] of pending) {
                    // stop waiting on a relay that never answers
                    for (const [u, t] of p.out) if (now - t > T.relaySilent) { p.out.delete(u); p.no.add(u); p.silent = true; }
                    if (now - p.at > T.resendFor) {
                        pending.delete(id);
                        if (p.silent) unconfirmed++;
                        else { lost++; log.warn("a room message couldn't be delivered: the relays kept refusing it for " + T.resendFor / 1000 + " s"); }
                        continue;
                    }
                    if (p.out.size) continue; // out, no answer yet
                    const to = relays.filter((r) => r.up && now >= r.pauseUntil && !p.no.has(r.url));
                    if (to.length) { resent++; sendTo(p, to); }
                }
            }, 250);
            function subscribe(r) {
                const before = r.sub;
                r.sub = "ss" + (++subs);
                r.ws.send(JSON.stringify(["REQ", r.sub, { kinds: [KIND], "#t": [topic], since: Math.floor(Date.now() / 1000) - T.maxAge }]));
                if (before) r.ws.send(JSON.stringify(["CLOSE", before]));
            }
            // not left to onclose: on a dead network that takes seconds
            function gone(r, ws) {
                if (r.ws !== ws) return;
                const was = r.up;
                if (was) lastUp = Date.now();
                r.up = false; r.ws = null;
                // a new connection gets another chance at what this one never answered
                for (const p of pending.values()) { p.out.delete(r.url); p.no.delete(r.url); }
                if (was) onCount(upCount());
                if (closed || r.dead) return;
                // with no relay left, the round below dials
                if (hurried() && !was) return;
                r.timer = setTimeout(() => connect(r), was ? 20 : r.wait);
                r.wait = Math.min(Math.max(r.wait * 2, 1000), 30000);
            }
            let dialedAt = 0, ranAt = 0;
            const round = setInterval(() => {
                if (closed) return;
                const now = Date.now();
                // we didn't run ourselves meanwhile: whatever was said is still to come
                if (now - ranAt > 1500) for (const r of relays) r.asked = 0;
                ranAt = now;
                // some relays never answer: a new connection to one of those at most once a minute
                for (const r of relays) if (r.up && r.asked && now - r.asked > T.unanswered && now > r.spared) { r.spared = now + 60000; drop(r); connect(r); }
                if (!hurried()) return;
                if (now - dialedAt < (now - lastUp < T.hurry ? T.redial : T.redialLater)) return;
                const next = relays.filter((r) => !r.dead && now - r.dialed > (r.ws ? r.patience : 0)).sort((x, y) => x.dialed - y.dialed)[0];
                if (!next) return;
                const before = next.patience;
                drop(next);
                next.patience = before !== T.patient && !relays.some((r) => r.ws && r.patience === T.patient) ? T.patient : T.brief;
                connect(next);
            }, T.redial / 3);
            function drop(r) { const ws = r.ws; if (!ws) return; gone(r, ws); try { ws.close(); } catch (e) { /* ignore */ } }
            function connect(r) {
                clearTimeout(r.timer);
                if (closed || r.dead) return;
                let ws;
                try { ws = new WebSocket(r.url); } catch (e) { r.dead = true; return; }
                r.ws = ws; r.dialed = dialedAt = Date.now();
                ws.onopen = () => {
                    if (r.ws !== ws) return;
                    const first = !upCount();
                    r.up = true; r.wait = 1000; r.asked = 0;
                    // the network is back: the others too
                    if (first) for (const o of relays) if (!o.up && !o.dead && lastUp) { clearTimeout(o.timer); if (!o.ws || Date.now() - o.dialed > T.brief) { drop(o); connect(o); } }
                    r.sub = null;
                    subscribe(r);
                    onCount(upCount());
                };
                ws.onmessage = (m) => {
                    let a;
                    r.heard = Date.now(); r.asked = 0;
                    try { a = JSON.parse(m.data); } catch (e) { return; }
                    if (a[0] === "EVENT" && a[2]) onEvent(a[2], r.url);
                    else if (a[0] === "OK") {
                        const why = String(a[3] || "");
                        count(r, a[2] ? "accepted" : "refused");
                        if (a[2] && onAccepted) onAccepted(a[1]);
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
                                log.info("relay " + r.url + " asks us to send less often: skipping it for " + r.pauseMs / 1000 + " s (" + why + ")");
                                r.pauseMs = Math.min(r.pauseMs * 2, 60000);
                            }
                        } else if (/^duplicate:/i.test(why)) { /* already has it */ }
                        else if (++r.rejects >= 5) { r.dead = true; log.warn("relay " + r.url + " keeps refusing our events: " + why); ws.close(); }
                    } else if (a[0] === "CLOSED" && a[1] === r.sub) { r.dead = true; log.warn("relay " + r.url + " closed our subscription: " + a[2]); ws.close(); }
                };
                ws.onerror = () => { /* onclose follows */ };
                ws.onclose = () => gone(r, ws);
            }
            relays.forEach(connect);
            return {
                upCount,
                // a relay took one of ours lately: our own connection works
                acceptedWithin: (ms) => relays.some((r) => r.log.some(([at, what]) => what === "accepted" && Date.now() - at <= ms)),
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
                    for (const r of to) try { r.ws.send(s); r.asked ||= now; count(r, "sent"); } catch (e) { /* closing */ }
                },
                resends: () => ({ waiting: pending.size, resent, lost, unconfirmed }),
                limited: (ms) => Date.now() - limitedAt < ms,
                traffic: () => relays.map((r) => {
                    const c = { sent: 0, accepted: 0, refused: 0 };
                    for (const [at, what] of r.log) if (Date.now() - at <= 60000) c[what]++;
                    return Object.assign({ relay: r.url, up: r.up, dead: r.dead, benchedFor: Math.max(0, Math.round((r.pauseUntil - Date.now()) / 1000)) }, c);
                }),
                // just woke up: those we lost now, not when their turn comes; the others have to show they're still there
                woke() {
                    if (closed) return;
                    lastUp = Date.now();
                    for (const r of relays) {
                        if (r.dead) continue;
                        r.wait = 1000; r.patience = T.brief;
                        if (!r.up) { drop(r); connect(r); continue; }
                        const ws = r.ws, at = Date.now();
                        try { subscribe(r); } catch (e) { /* closing */ }
                        setTimeout(() => { if (r.ws === ws && r.up && r.heard < at) { drop(r); connect(r); } }, T.probe);
                    }
                },
                // network changed: reconnect everything
                kick() {
                    if (closed) return;
                    for (const r of relays) if (!r.dead) { r.wait = 1000; r.patience = T.brief; drop(r); connect(r); }
                },
                close() { closed = true; clearInterval(retry); clearInterval(round); pending.clear(); for (const r of relays) { clearTimeout(r.timer); if (r.ws) try { r.ws.close(); } catch (e) { /* ignore */ } } },
            };
        }

        // --- the room, when this plugin hosts it (same rules as the server's src/hub/)
        function makeHub(code, self, snap, out, canHandOff) {
            const finite = (x) => typeof x === "number" && isFinite(x);
            const clampStr = (s, n) => String(s == null ? "" : s).slice(0, n);
            const clampPos = (p) => finite(p) ? Math.min(Math.max(p, 0), 1e6) : 0;
            const validRate = (r) => finite(r) && r >= 0.25 && r <= 4;
            const cleanDiff = (d) => finite(d) && d > 0 ? Math.min(d, 300) : 0;
            const cleanCatchup = (d) => finite(d) && d > 0 ? Math.min(d, 300) : 0.75;
            const cleanAhead = (d) => finite(d) && d > 0 ? Math.min(d, 300) : 0.25;
            // the host's choice as given (a server may take more); this room stops at MAX_MEMBERS
            const cleanSize = (n) => Number.isInteger(n) && n >= 2 && n <= 10000 ? n : null;
            const cleanSrc = (a) => Array.isArray(a) ? a.filter((f) => typeof f === "string" && /^[0-9a-f]{16}$/.test(f)).slice(0, 4) : [];
            const cleanName = (s) => { s = String(s || "").replace(/[\u0000-\u001f\u007f]/g, "").trim(); return s ? [...s].slice(0, 24).join("").trim() : "Guest"; };
            const rs = snap.rs || {};
            const R = {
                host: self, mode: snap.mode === "host" ? "host" : "shared", members: new Map(),
                pauseWhen: /^(off|host|anyone)$/.test(snap.pauseWhen) ? snap.pauseWhen : "anyone",
                wait: /^(everyone|host|off)$/.test(snap.wait) ? snap.wait : "off", rememberHost: snap.rememberHost === true, hold: null,
                maxDiff: cleanDiff(snap.maxDiff), catchupAt: cleanCatchup(snap.catchupAt), aheadAt: cleanAhead(snap.aheadAt), excused: [],
                size: cleanSize(snap.size) || 10000, guard: snap.guard !== false,
                media: { key: snap.media && typeof snap.media.key === "string" ? snap.media.key : "", title: snap.media && typeof snap.media.title === "string" ? snap.media.title : "", src: cleanSrc(snap.media && snap.media.src) },
                // the old host went during a wait: it ended with them, and the film was playing
                state: { paused: rs.paused !== false && !rs.hold, pos: clampPos(rs.pos), at: finite(rs.at) && !rs.hold ? rs.at : Clock.mono(), rate: rs.rate > 0 ? rs.rate : 1, seq: (finite(rs.seq) ? rs.seq : 0) + (rs.hold ? 1 : 0), ...(rs.prev > 0 ? { prev: rs.prev } : {}) },
            };
            // a host back in a room that remembers them: paused where the members stopped, without its title once too late
            const quiet = finite(snap.savedAt) ? Date.now() - snap.savedAt : 0;
            if (R.rememberHost && quiet > T.hostSilent) {
                R.state = { paused: true, pos: finite(snap.awayPos) ? clampPos(snap.awayPos) : R.state.pos, at: Clock.mono(), rate: R.state.rate, seq: R.state.seq + 1 };
                if (quiet > T.hostSilent + T.hostGone) { R.media = { key: "", title: "", src: [] }; R.state.pos = 0; }
            }
            R.movedSeq = R.state.seq; // the last skip or new title: statuses from before it are stale for "loaded here"
            let order = 0, dirty = false, lastRoom = 0, lastBeat = 0, rv = 0, lastView = null;
            // a scheduled start stays put until its time; a scheduled speed change runs at the old speed until then
            const expected = (s, now) => s.paused ? (now < s.at ? s.pos - (s.at - now) / 1000 * (s.rate > 0 ? s.rate : 1) : s.pos) : now <= s.at ? s.pos - (finite(s.prev) ? (s.at - now) / 1000 * s.prev : 0) : s.pos + (now - s.at) / 1000 * (s.rate > 0 ? s.rate : 1);
            // a new state time: no speed change left to come
            const settled = (s) => { const { prev, ...st } = s; return st; };
            // 0 under 0.15 s, else tenths
            const shownDrift = (d) => Math.abs(d) < 0.15 ? 0 : Math.round(d * 10) / 10;
            const build = () => ({
                code, mode: R.mode, pauseWhen: R.pauseWhen, wait: R.wait, maxDiff: R.maxDiff, catchupAt: R.catchupAt, aheadAt: R.aheadAt, rememberHost: R.rememberHost, size: R.size, guard: R.guard, excused: R.excused.slice(), waiting: R.hold ? R.hold.waiting.slice() : [], hostId: R.host, media: { ...R.media, src: R.media.src.slice() },
                members: [...R.members.values()].sort((a, b) => a.order - b.order).map((m) => {
                    const e = { id: m.id, name: m.name, host: m.id === R.host, inPlayer: m.inPlayer, pick: !!m.picking, paused: m.paused, buf: m.buf, same: !!m.key && m.key === R.media.key };
                    if (m.cant) e.cant = m.cant;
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
                if (action !== "sync" && action !== "revert") R.changedAt = now;
                const m = Object.assign({ t: "state", state: { ...R.state }, action, by, byId: byId || undefined, srv: now }, R.hold ? { waiting: R.hold.waiting.slice() } : {});
                const d = takeDelta();
                if (d) { m.room = d; lastRoom = now; }
                return m;
            };
            // to one member: marked as answering their latest hello, so they can tell it from an old copy a relay kept
            const emit = (to, m) => { const mem = to && R.members.get(to); out(to, mem && mem.n ? { ...m, n: mem.n } : m); };
            const sendRoom = (now) => { const d = takeDelta(); if (d) { lastRoom = now || 0; emit(null, d); } };
            // schedule plays far enough ahead to reach the slowest member and for their player to start
            function startLead(kind) {
                const w = [...R.members.values()].filter((m) => m.watching || m.inPlayer);
                if (!w.length) return 0;
                // a speed change waits for the slowest player to apply it instead
                const lag = (m) => { const n = kind === "rate" ? m.rateLag : kind === "stop" ? m.stopLag : m.startLag; return finite(n) ? n : 0; };
                const worst = Math.max(...w.map((m) => (m.id === self ? 0 : finite(m.delay) ? m.delay : T.defaultDelay) + lag(m)));
                return Math.min(kind === "rate" ? T.maxRateLead : T.maxLead, Math.ceil(worst + T.startMargin));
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
                // picking another source during a wait: still waited for
                const coming = !R.state.brief && R.members.get(pub)?.picking;
                if (!covered || (R.state.paused && (!R.hold || coming)) || !R.media.key) return;
                const at = (R.changedAt || 0) <= heard ? Math.min(heard, now) : now;
                if (dur > 0 && expected(R.state, at) >= dur - 10) return;
                // a wait becomes a pause
                if (R.hold) { R.hold = null; const { hold, catchup, brief, ...st } = R.state; R.state = st; dirty = true; }
                R.state = { ...settled(R.state), pos: clampPos(expected(R.state, at)), paused: true, at: now, seq: R.state.seq + 1 };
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
                if (R.hold && !R.hold.catchup && (covers(pub) || R.hold.presser || R.members.size <= 1) && (m.picking && !R.hold.presser || w) && !m.cant && m.readySeq !== R.state.seq && !R.hold.waiting.includes(pub)) { R.hold.waiting.push(pub); dirty = true; }
                checkHold(now);
            }
            // whose loading the room's rule waits for
            const covers = (pub) => R.wait === "everyone" || (R.wait === "host" && pub === R.host);
            // hold a new play until those the rule waits for have loaded (alone: always, for your own player);
            // a room that doesn't wait holds only briefly, for whoever pressed
            function beginHold(old, fresh, now, presser) {
                if (R.state.paused) return false;
                const full = R.wait === "everyone" || R.members.size <= 1;
                const pos = clampPos(expected(R.state, now));
                const sameSpot = !fresh && Math.abs(pos - expected(old, now)) < 1;
                // members already loaded at this spot (by a status since the last jump) aren't waited for
                const loadedHere = (m) => m.readySeq === old.seq || (m.driftSeq >= R.movedSeq && finite(m.drift) && Math.abs(m.drift) < 1 && !m.buf);
                // a new title also waits for whoever is following the room there; whoever announced it has loaded it
                let waiting = [...R.members.values()].filter((m) => (m.picking || (fresh ? m.inPlayer || m.follow : m.watching)) && !m.cant && !(sameSpot && loadedHere(m)) && !(fresh && m.id === presser))
                    .sort((a, b) => a.order - b.order).map((m) => m.id);
                const hostOnly = !full && R.wait === "host" && waiting.includes(R.host);
                if (hostOnly) waiting = [R.host];
                const brief = !full && !hostOnly;
                if (!waiting.length || (brief && !waiting.includes(presser))) return false;
                R.state = { ...settled(R.state), pos, at: now, paused: true, hold: true, ...(brief ? { brief: true } : {}) };
                R.hold = { waiting, since: now, catchup: false, presser: brief ? presser : null };
                dirty = true;
                return true;
            }
            function release(now, at) {
                if (!R.hold) return;
                R.hold = null;
                const { hold, catchup, brief, ...st } = settled(R.state);
                R.state = { ...st, paused: false, at: at || now + startLead(), seq: st.seq + 1 };
                dirty = true;
                emit(null, stateMsg("resume", "", now));
            }
            function checkHold(now) {
                if (!R.hold) return;
                const before = R.hold.waiting.length;
                R.hold.waiting = R.hold.waiting.filter((id) => { const m = R.members.get(id); return !!(m && (R.hold.catchup || R.hold.presser ? m.watching : m.inPlayer || m.picking || m.follow) && !m.cant && m.readySeq !== R.state.seq); });
                if (R.hold.waiting.length !== before) dirty = true;
                const picking = R.hold.waiting.some((id) => { const m = R.members.get(id); return !!(m && m.picking); });
                const limit = R.hold.catchup ? Infinity : picking ? T.holdPickMax : T.holdMax;
                if (!R.hold.waiting.length || now - R.hold.since > limit) release(now);
                // whoever pressed has loaded: start shortly, with whoever has loaded by then
                else if (R.hold.presser && !R.hold.waiting.includes(R.hold.presser)) release(now, now + Math.max(startLead(), T.skipHold));
            }
            // "max time difference": wait for anyone too far behind
            function checkDiff(pub, name, at, now) {
                const mem = R.members.get(pub);
                if (!R.maxDiff || !mem || !mem.watching || mem.cant || !finite(mem.drift) || R.members.size <= 1) return;
                const i = R.excused.indexOf(pub);
                if (i >= 0) { if (mem.drift >= -R.maxDiff) R.excused.splice(i, 1); return; }
                if (mem.drift >= -R.maxDiff || R.hold || R.state.paused || at - R.state.at < 1500) return;
                const waiting = [...R.members.values()].filter((m) => m.watching && !m.cant && finite(m.drift) && m.drift < -R.maxDiff && !R.excused.includes(m.id))
                    .sort((a, b) => a.order - b.order).map((m) => m.id);
                // a pause, scheduled like one
                const t = now + startLead("stop");
                R.state = { ...settled(R.state), pos: clampPos(expected(R.state, t)), at: t, paused: true, hold: true, catchup: true, seq: R.state.seq + 1 };
                R.hold = { waiting, since: now, catchup: true };
                dirty = true;
                emit(null, stateMsg("catchup", name, now, pub));
            }
            function holdForNewcomer(pub, name, now) {
                if (!covers(pub) || R.state.paused || R.hold) return;
                const old = R.state;
                R.state = { ...old, seq: old.seq + 1 };
                if (beginHold(old, false, now)) {
                    // a pause, scheduled like one
                    const t = now + startLead("stop");
                    R.state = { ...R.state, at: t, pos: clampPos(expected(old, t)) };
                    emit(null, stateMsg("wait", name, now, pub));
                }
                else R.state = old;
            }

            // against floods: newcomers 10 at once then 6 a minute, and a member's messages (never ours: they don't travel)
            const joins = { left: 10, at: 0 };
            // answers to what we refuse: a few at once, then one a second per key
            const scolds = new Map();
            function scold(pub, now) {
                if (!R.guard) return true;
                let b = scolds.get(pub);
                if (!b) {
                    if (scolds.size >= 256) for (const [k, v] of scolds) if (now - v.at > 5000) scolds.delete(k);
                    b = { left: 5, at: now }; scolds.set(pub, b);
                }
                return allow(b, 5, 1000, now);
            }
            // a member's refused press: answered now, or its latest once they may be answered again
            function deny(pub, mem, msg, ref, revert, now) {
                if (!scold(pub, now)) { mem.owed = { msg, ref, revert: revert || !!(mem.owed && mem.owed.revert) }; return; }
                mem.owed = null;
                emit(pub, { t: "denied", msg, ref });
                // what changed in the room goes to everyone first, not just with this
                if (revert) { sendRoom(now); emit(pub, stateMsg("revert", "", now)); }
            }
            function handle(pub, m, now) {
                if (!m || typeof m.t !== "string") return;
                let mem = R.members.get(pub);
                if (mem && R.guard && pub !== self && m.t !== "hello" && m.t !== "bye") {
                    if (!mem.rate) mem.rate = { left: 3 * T.memberRate, at: now };
                    if (!allow(mem.rate, 3 * T.memberRate, 1000 / T.memberRate, now)) return;
                }
                if (m.t === "hello") {
                    if (m.v !== PROTO_V) { if (scold(pub, now)) emit(pub, { t: "error", code: "version", msg: "This room's host runs a different StremioSync release: update the plugin (both of you need the same release)" }); return; }
                    if (!mem && R.members.size >= Math.min(R.size, MAX_MEMBERS)) { if (scold(pub, now)) emit(pub, { t: "error", code: "full", msg: "This room is full" }); return; }
                    if (!mem && R.guard && pub !== self && !allow(joins, 10, 10000, now)) { if (scold(pub, now)) emit(pub, { t: "error", code: "busy", msg: "Many people joined this room just now: try again in a minute" }); return; }
                    // back in their slot: as they were until their next status
                    mem = { ...(mem || { order: ++order, lastPress: "", key: "", inPlayer: false, paused: false, buf: false, readySeq: -1, driftSeq: -1 }),
                        id: pub, name: cleanName(m.name), n: typeof m.n === "string" ? m.n.slice(0, 32) : "", lastSeen: now,
                        avatar: (Number.isInteger(m.avatar) && m.avatar >= 0 && m.avatar <= 11) || m.avatar === "default" || m.avatar === "anonymous" ? m.avatar : undefined };
                    R.members.set(pub, mem);
                    emit(pub, { t: "welcome", you: pub, room: code, v: PROTO_V, srv: now });
                    dirty = true;
                    sendRoom(now);
                    emit(pub, Object.assign(stateMsg("sync", "", now), { room: fullView() }, mem.lastPress ? { ref: mem.lastPress } : {}));
                    return;
                }
                if (!mem) { if (m.t !== "bye" && scold(pub, now)) emit(pub, { t: "rejoin" }); return; }
                mem.lastSeen = now;
                let at = finite(m.at) ? Math.floor(m.at) : 0;
                if (at <= 0 || at > now || now - at > 10000) at = now;
                const isHost = pub === R.host;
                // a press carries its id, sent back with what it caused
                const press = m.t === "play" || m.t === "pause" || m.t === "seek" || m.t === "rate";
                if (press) { if (typeof m.ref !== "string" || !m.ref || m.ref.length > 16) return; mem.lastPress = m.ref; }
                const pressed = (action) => emit(null, Object.assign(stateMsg(action, mem.name, now, pub), { ref: m.ref }));
                switch (m.t) {
                    case "ping": clockCheck(pub, m.c, now); break;
                    case "play": case "pause": case "seek":
                        if (!isHost && R.mode !== "shared") { deny(pub, mem, "Only the host controls playback", m.ref, true, now); return; }
                    { // a hold: a skip moves it, a play starts now, a pause ends it
                        const old = R.state, prev = R.hold, held = !!prev;
                        // a play before a pause has come: it never happens
                        if (m.t === "play" && old.paused && old.at > now && !held) {
                            R.state = { ...settled(old), pos: clampPos(expected(old, now)), paused: false, at: now, seq: old.seq + 1 };
                            pressed(m.t);
                            break;
                        }
                        // a pause before a start has come (not a speed change, which is already moving): it never starts
                        if (m.t === "pause" && !old.paused && old.at > now && !(old.prev > 0) && !held) {
                            R.state = { ...settled(old), pos: old.pos, paused: true, at: now, seq: old.seq + 1 };
                            pressed(m.t);
                            break;
                        }
                        R.hold = null;
                        R.excused = prev && prev.catchup && m.t === "play" ? prev.waiting.slice() : [];
                        const { hold, catchup, brief, ...st } = settled(old);
                        R.state = { ...st, paused: m.t === "play" ? false : m.t === "pause" ? true : old.paused && !held };
                        if (validRate(m.rate)) R.state.rate = m.rate;
                        R.state.pos = clampPos(m.pos); R.state.at = m.t === "play" ? now + startLead() : at; R.state.seq++;
                        // a pause is scheduled too: from where it was paused, on to that moment
                        if (m.t === "pause" && !old.paused && !held) { const t = now + startLead("stop"); R.state.pos = clampPos(R.state.pos + expected(old, t) - expected(old, R.state.at)); R.state.at = t; }
                        if (held || prev) dirty = true;
                        if (Math.abs(R.state.pos - expected(old, now)) >= 1) R.movedSeq = R.state.seq;
                        if (m.t === "play") { mem.drift = 0; mem.driftSeq = R.state.seq; } // their last status may predate the skip
                        if (!(m.t === "play" && held)) beginHold(old, false, now, pub);
                        pressed(m.t);
                        break;
                    }
                    case "rate":
                        if (!isHost && R.mode !== "shared") { deny(pub, mem, "Only the host sets the speed", m.ref, true, now); return; }
                        if (!validRate(m.rate)) { deny(pub, mem, "That speed isn't possible", m.ref, false, now); break; }
                    { // playing, scheduled like a start so everyone changes together (a start still to come starts at it)
                        const old = R.state;
                        if (!old.paused && !(now < old.at && !finite(old.prev))) {
                            const t = now + startLead("rate");
                            R.state = settled(old);
                            R.state.pos = clampPos(expected(old, t)); R.state.at = t;
                            if (t > now) R.state.prev = t <= old.at && finite(old.prev) ? old.prev : old.rate;
                        }
                        R.state = { ...R.state, rate: m.rate, seq: R.state.seq + 1 };
                        pressed("rate");
                        break;
                    }
                    case "go": if ((isHost || R.mode === "shared") && R.hold) { if (R.hold.catchup) R.excused = R.hold.waiting.slice(); release(now); } break;
                    case "maxDiff": if (isHost && finite(m.maxDiff)) { R.maxDiff = cleanDiff(m.maxDiff); if (!R.maxDiff) { R.excused = []; if (R.hold && R.hold.catchup) release(now); } sendRoom(now); } break;
                    case "catchupAt": if (isHost && finite(m.catchupAt) && m.catchupAt > 0) { R.catchupAt = cleanCatchup(m.catchupAt); sendRoom(now); } break;
                    case "aheadAt": if (isHost && finite(m.aheadAt) && m.aheadAt > 0) { R.aheadAt = cleanAhead(m.aheadAt); sendRoom(now); } break;
                    case "wait":
                        if (isHost && /^(everyone|host|off)$/.test(m.wait)) {
                            R.wait = m.wait;
                            // a wait the rule no longer makes ends now
                            if (R.hold && !R.hold.catchup && !R.hold.presser && m.wait !== "everyone") { R.hold.waiting = R.hold.waiting.filter(covers); checkHold(now); }
                            sendRoom(now);
                        }
                        break;
                    case "rememberHost": if (isHost && typeof m.rememberHost === "boolean") { R.rememberHost = m.rememberHost; sendRoom(now); } break;
                    case "size": if (isHost && cleanSize(m.size)) { R.size = m.size; sendRoom(now); } break;
                    case "guard": if (isHost && typeof m.guard === "boolean") { R.guard = m.guard; sendRoom(now); } break;
                    case "media":
                        mem.key = clampStr(m.key, 512); mem.inPlayer = !!m.key;
                        if (isHost && mem.key && mem.key !== R.media.key) {
                            const old = R.state;
                            R.hold = null; R.excused = [];
                            R.media = { key: mem.key, title: clampStr(m.title, 200), src: cleanSrc(m.src) };
                            R.state = { paused: !!m.paused, pos: clampPos(m.pos), at, rate: 1, seq: R.state.seq + 1 };
                            R.movedSeq = R.state.seq;
                            for (const x of R.members.values()) { x.watching = watchingNow(x); x.dur = 0; }
                            beginHold(old, true, now, pub);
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
                        // the timings are required: a status without them is from another release
                        if (![m.d, m.sl, m.pl, m.hl].every(finite) || (m.cant !== undefined && m.cant !== "open" && m.cant !== "play")) break;
                        const lag = (n) => n >= 0 && n <= 2000 ? n : undefined;
                        mem.delay = lag(m.d) ?? mem.delay; mem.rateLag = lag(m.sl) ?? mem.rateLag; mem.startLag = lag(m.pl) ?? mem.startLag; mem.stopLag = lag(m.hl) ?? mem.stopLag;
                        mem.key = clampStr(m.key, 512); mem.inPlayer = !!m.inPlayer; mem.picking = !!m.pick && !m.inPlayer; mem.cant = m.cant || null; mem.follow = !!m.follow; mem.paused = !!m.paused; mem.buf = !!m.buf;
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
                        if (isHost && m.id !== R.host && R.members.has(m.id) && canHandOff()) { R.host = m.id; sendRoom(now); emit(m.id, { t: "handoff" }); return "handoff"; }
                        break;
                    case "resync": sendRoom(now); emit(pub, Object.assign(stateMsg("sync", "", now), { room: fullView() }, mem.lastPress ? { ref: mem.lastPress } : {})); break;
                    case "profile":
                        mem.avatar = (Number.isInteger(m.avatar) && m.avatar >= 0 && m.avatar <= 11) || m.avatar === "default" || m.avatar === "anonymous" ? m.avatar : undefined;
                        if (typeof m.name === "string" && m.name.trim()) mem.name = cleanName(m.name);
                        dirty = true;
                        break;
                    case "bye": if (pub !== self) { R.members.delete(pub); clk.delete(pub); R.excused = R.excused.filter((e) => e !== pub); dirty = true; if (mem.watching) dropout(pub, mem.name, now, now, mem.dur); checkHold(now); sendRoom(now); } break;
                }
            }
            let ranAt = null;
            function tick(now) {
                // time we didn't run ourselves (asleep) doesn't count against anyone
                const missed = ranAt !== null && now - ranAt > 1500 ? now - ranAt : 0;
                ranAt = now;
                for (const [pub, m] of R.members) {
                    if (pub === self) continue;
                    if (missed) m.lastSeen = Math.min(now, m.lastSeen + missed);
                    if (m.watching && now - m.lastSeen > T.away) { m.watching = false; dropout(pub, m.name, m.lastSeen, now, m.dur); } // crashed, frozen or offline
                    if (now - m.lastSeen > T.memberSilent) { R.members.delete(pub); clk.delete(pub); dirty = true; continue; }
                    if (m.owed) deny(pub, m, m.owed.msg, m.owed.ref, m.owed.revert, now);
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
            const line = () => [...R.members.values()].filter((m) => m.id !== self).sort((a, b) => a.order - b.order).map((m) => m.id);
            // the members stopped hearing us in a room that remembers its host: stop where they did, drop the title when they do
            function unheard(spot, drop, now) {
                if (!R.media.key) return;
                R.hold = null;
                if (drop) {
                    R.media = { key: "", title: "", src: [] };
                    R.state = { paused: true, pos: 0, at: now, rate: R.state.rate, seq: R.state.seq + 1 };
                    R.movedSeq = R.state.seq;
                    emit(null, stateMsg("end", "", now));
                    return;
                }
                if (R.state.paused && !R.state.hold) return;
                const { hold, brief, catchup, ...st } = settled(R.state);
                R.state = { ...st, pos: clampPos(expected(R.state, spot)), paused: true, at: now, seq: R.state.seq + 1 };
                const me = R.members.get(self);
                emit(null, stateMsg("away", me ? me.name : "", now, self));
            }
            return { handle, tick, line, unheard, snapshot: (heardBeat) => ({ mode: R.mode, pauseWhen: R.pauseWhen, wait: R.wait, maxDiff: R.maxDiff, catchupAt: R.catchupAt, aheadAt: R.aheadAt, rememberHost: R.rememberHost, size: R.size, guard: R.guard, media: { ...R.media }, rs: { ...R.state },
                // where the room stops if this host goes quiet now: members pause at the last beat they heard plus their patience
                awayPos: clampPos(expected(R.state, (heardBeat || lastBeat || Clock.mono()) + T.hostSilent)) }), remembers: () => R.rememberHost };
        }

        // --- a client's link to a Nostr room
        function open(sess, h, opts) {
            let closed = false, pl = null, keys = null, hub = null, hubPub = null, epoch = 0, lastHubAt = 0;
            let welcomed = false, hello = null, lastHello = 0, lastSeq = -1, up = false, joinStart = 0, upAt = 0;
            let tickedAt = Clock.mono(), heardUsAt = 0;
            const started = tickedAt, seen = new Map(), firstBy = {}; // seen: event id -> created_at, kept while it could still be accepted
            let staleHost = null; // since when the host's events only arrive too old
            let aheadBy = 0; // joining: how far ahead host events we couldn't check yet were dated
            // a room that remembers its host: without them nobody runs it. Others still heard tell it from our own trouble
            let lastOtherAt = 0, lastBeatS = null, away = false;
            // hosting: when a relay last took one of our messages, and the last beat it took (what the members last heard)
            let outAt = 0, outBeatS = null, unheardStep = 0;
            const sentIds = new Map(); // event id -> beat time, or null
            let named = null;
            // the room's line of hosts as checked (host last), our place in it if the host goes quiet, and a line to resume
            let line = null, token = null, resumeLine = null, issued = null, issuedAt = 0, tokenSet = 0, askedAt = 0;
            // per host key: its newest event time, when we last heard it, and its newest time when we stopped following it
            const lastCreated = new Map(), heardAt = new Map(), marks = new Map();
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
                try {
                    const ev = await makeEvent(keys.kp, keys.topic, await seal(keys.key, payload));
                    if (hub && payload.k === "h") { sentIds.set(ev.id, payload.m.t === "beat" ? payload.m.s : null); if (sentIds.size > 200) sentIds.delete(sentIds.keys().next().value); }
                    pl.publish(ev, wide, wide ? replaces(payload) : null);
                } catch (e) { log.error("couldn't send a room message:", e); }
            }
            function hubOut(to, m) {
                if (m.t === "handoff") m = { ...m, l: signLink(keys.kp, { r: keys.topic, n: epoch + 1, k: to, t: "to" }).c };
                if (to === null || to === keys.kp.pub) later(() => deliver(m));
                const whole = m.t === "welcome" || m.t === "error" ? { c: lineOut(line) } : {};
                if (to !== keys.kp.pub) publish(Object.assign({ k: "h", e: epoch, l: line.links[epoch - 1].c, to: to || undefined, m }, whole));
            }
            function toHub(m) {
                if (!hub) { publish({ k: "c", m }); return; }
                if (Clock.mono() - tickedAt > 3000) { tick(); if (!hub) { publish({ k: "c", m }); return; } }
                later(() => { if (hub && hub.handle(keys.kp.pub, m, Clock.mono()) === "handoff") stepDown(Clock.mono()); });
            }
            // a fresh mark each time: only what answers one of ours counts, not an old copy a relay still has
            const myHellos = new Map(); // mark -> when sent
            function sayHello() {
                if (!hello) return;
                hello.n = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
                lastHello = Clock.mono();
                myHellos.set(hello.n, lastHello);
                if (myHellos.size > 5) myHellos.delete(myHellos.keys().next().value);
                toHub(hello);
            }
            function deliver(m) {
                if (closed || !m) return;
                if (m.t === "beat") { if (!welcomed) return; if (typeof m.s === "number") lastBeatS = m.s; if (m.seq > lastSeq) toHub({ t: "resync" }); h.message(m); return; }
                if (m.t === "rejoin") { welcomed = false; sayHello(); return; }
                if (m.t === "handoff") {
                    const l = readLink(hubPub, m.l, keys.topic);
                    if (l && l.t === "to" && l.n === epoch + 1 && l.k === keys.kp.pub) becomeHost({ f: line.f, links: [...line.links, l] }, null, true);
                    return;
                }
                // the first answer to any of our hellos (one resent before the answer came gets one too)
                if (m.t === "welcome") { if (welcomed || !myHellos.has(m.n)) return; helloAt = myHellos.get(m.n); welcomed = true; lastSeq = -1; }
                else if (!welcomed && m.t !== "error") return;
                if (m.t === "line") { takeToken(m); return; }
                if (m.t === "state" && m.state) {
                    if (m.state.seq < lastSeq && !/^(sync|revert|media)$/.test(m.action)) return; // late copy from a slower relay
                    lastSeq = Math.max(lastSeq, m.state.seq);
                }
                h.message(m);
            }
            const setLine = (ln) => { line = ln; epoch = ln.links.length; token = null; };
            function becomeHost(ln, snap, greet) {
                hub = makeHub(keys.code, keys.kp.pub, snap || h.snapshot() || {}, hubOut, () => epoch < MAX_LINE);
                if (hubPub && hubPub !== keys.kp.pub) marks.set(hubPub, lastCreated.get(hubPub) || 0); // they may come back
                setLine(ln); hubPub = keys.kp.pub; lastHubAt = Clock.mono(); welcomed = false; issued = null;
                outAt = Clock.mono(); outBeatS = null; unheardStep = 0; sentIds.clear();
                h.resetClock(true);
                log.info("hosting the room on Nostr (host " + epoch + " of its line)");
                if (greet) sayHello();
            }
            // we still head the line until whoever we named takes over; heard last at `at`
            // `heard`: when the room last heard us, which can be long before we may take over again (we slept)
            function stepDown(at, heard = at) { hub = null; hubPub = keys.kp.pub; lastHubAt = at; heardUsAt = heard; welcomed = false; }
            function take(ln, greet) {
                if (hubPub && hubPub !== headOf(ln)) marks.set(hubPub, lastCreated.get(hubPub) || 0);
                if (hub) log.info("another member is hosting the room now");
                hub = null; setLine(ln); hubPub = headOf(ln); welcomed = false;
                h.resetClock();
                if (greet) sayHello();
            }
            // our place in the host's line: who takes over if they go quiet
            function takeToken(m) {
                token = null;
                if (!Array.isArray(m.links) || m.links.length > MAX_MEMBERS) return;
                for (const c of m.links) {
                    let f; try { f = JSON.parse(c[1]); } catch (e) { continue; }
                    if (!f || f.k !== keys.kp.pub) continue;
                    const l = readLink(hubPub, c, keys.topic);
                    if (l && l.t === "line" && l.n === epoch + 1) token = l;
                    return;
                }
            }
            const quiet = (pub) => pub === keys.kp.pub ? !hub && Clock.mono() - heardUsAt >= T.hostSilent : !(Clock.mono() - (heardAt.get(pub) || -Infinity) < T.hostSilent);
            // a "line" link counts only once whoever signed it has gone quiet, and never in a room that remembers its host
            const lineOk = (l) => !h.remembersHost() && quiet(l.by);
            // whether a host's line beats ours; alive: its host just showed it's there
            function better(d, alive) {
                if (!line) return true;
                const c = line.links, n = d.links;
                let p = 0;
                while (p < c.length && p < n.length && c[p].c[2] === n[p].c[2]) p++;
                // it goes on from our host
                if (p === c.length && n.length > c.length) return n[p].t === "to" || lineOk(n[p]);
                // someone earlier, who named the next host only in case they went quiet, is back
                if (p === n.length && n.length < c.length) return c[p].t === "line" && alive;
                if (p === c.length || p === n.length) return false;
                // the same host named two: a handoff over a place in line, then the newer set and the lower rank
                const a = c[p], b = n[p];
                if (a.t !== b.t) return b.t === "to";
                if (a.t === "to") return false;
                return (b.set > a.set || (b.set === a.set && b.rank < a.rank)) && lineOk(b);
            }
            // the line a host message claims: the whole of it in a welcome, else one link on from ours
            async function claimed(pub, e, p) {
                if (p.c) {
                    const ln = await readLine(p.c, keys.code, keys.topic);
                    return ln && ln.links.length === e && headOf(ln) === pub ? ln : null;
                }
                if (!line) return null;
                if (e === epoch + 1 || e === epoch) {
                    const l = readLink(e === 1 ? line.f : line.links[e - 2].k, p.l, keys.topic);
                    return l && l.n === e && l.k === pub ? { f: line.f, links: [...line.links.slice(0, e - 1), l] } : null;
                }
                if (e < epoch && line.links[e - 1].k === pub) return { f: line.f, links: line.links.slice(0, e) };
                return null;
            }
            // a host we can't place yet: our hello gets its whole line
            function askLine() {
                const now = Clock.mono();
                if (!hello || now - askedAt < T.join) return;
                askedAt = now;
                sayHello();
            }
            const strangers = { left: T.strangerRate, at: 0 }, toUs = { left: T.strangerRate, at: 0 }, rates = new Map();
            const hostKey = (pub) => pub === hubPub || marks.has(pub) || !!(line && (line.f === pub || line.links.some((l) => l.k === pub)));
            async function onEvent(ev, via) {
                if (closed || !keys || !ev || ev.pubkey === keys.kp.pub || seen.has(ev.id)) return;
                if (ev.kind !== KIND) return;
                if (hub && Clock.mono() - tickedAt > 3000) tick(); // just woke up: still the host?
                // opening it is cheap and stops anyone without the code before the costly signature check
                let p;
                try { p = unseal(keys.key, ev.content); } catch (e) { return; }
                if (!p || typeof p !== "object" || !p.m) return;
                // against floods from someone with the code, unless the room turned its limits off: a host is always checked,
                // a member up to 3 s worth at once, and keys the room doesn't know share a few checks a second (answers to us have their own)
                const pub = ev.pubkey, now = Clock.mono(), free = hostKey(pub) || (h.guarded && !h.guarded());
                let rate = null;
                if (!free && h.members().includes(pub)) {
                    rate = rates.get(pub) || { left: 3 * T.memberRate, at: now };
                    rates.set(pub, rate);
                    if (!refill(rate, 3 * T.memberRate, 1000 / T.memberRate, now)) return;
                } else if (!free && !allow(p.to === keys.kp.pub ? toUs : strangers, T.strangerRate, 1000 / T.strangerRate, now)) return;
                // a relay could pass on anything: only events their key signed, so no one passes for someone else
                if (!verifyEvent(ev)) return;
                // counted once signed, so nobody can use up someone else's share
                if (rate) rate.left--;
                // remembered only once it opens and is signed, so outsiders can't crowd out what we've seen
                seen.set(ev.id, ev.created_at);
                firstBy[via] = (firstBy[via] || 0) + 1;
                // only a lower bound: a replay can't be dated ahead
                const age = Math.floor(Date.now() / 1000) - ev.created_at;
                if (!(age <= T.maxAge)) {
                    // the host is there, but our clocks are too far apart: never a reason to take over
                    if (p.k === "h" && !hub && (hubPub === null || ev.pubkey === hubPub)) {
                        lastHubAt = Clock.mono();
                        staleHost = { since: staleHost ? staleHost.since : lastHubAt, age };
                    }
                    return;
                }
                if (p.k === "c") {
                    if (ev.pubkey !== hubPub) lastOtherAt = Clock.mono();
                    if (hub && hub.handle(ev.pubkey, p.m, Clock.mono()) === "handoff") stepDown(Clock.mono());
                    return;
                }
                if (p.k !== "h" || (p.to && p.to !== keys.kp.pub)) return;
                if (p.to && p.m.n !== undefined && !myHellos.has(p.m.n)) return;
                const e = p.e;
                if (!Number.isSafeInteger(e) || e < 1 || e > MAX_LINE) return;
                // a host we stopped following signs again, well after the last we had from them: they're back
                const fresh = marks.has(ev.pubkey) && ev.created_at >= marks.get(ev.pubkey) + T.hostSilent / 1000;
                if (ev.created_at >= (lastCreated.get(ev.pubkey) || 0)) { lastCreated.set(ev.pubkey, ev.created_at); heardAt.set(ev.pubkey, Clock.mono()); }
                if (!(line && ev.pubkey === hubPub && e === epoch)) {
                    const ln = await claimed(ev.pubkey, e, p);
                    if (closed) return;
                    if (!ln) { if (!line && -age > T.maxAge - 10) aheadBy = -age; if (!hub && (!line || quiet(hubPub))) askLine(); return; }
                    // an answer to one of our hellos: its host is there now
                    if (!better(ln, fresh || p.to === keys.kp.pub)) { if (e < epoch && !marks.has(ev.pubkey) && !hub) askLine(); return; }
                    take(ln, p.m.t !== "welcome");
                }
                staleHost = null;
                // the host would find ours too old
                if (-age > T.maxAge - 10) { fatal(clockOff(-age, "behind")); return; }
                lastHubAt = Clock.mono();
                if (away) { away = false; log.info("the host is back"); h.hostBack(); if (welcomed) toHub({ t: "resync" }); }
                deliver(p.m);
            }
            function tick() {
                if (closed || !keys) return;
                const now = Clock.mono(), slept = now - tickedAt > 3000;
                tickedAt = now;
                if (slept && pl) pl.woke();
                // just woke up: listen for the host first, before judging them gone
                if (slept && !hub && hubPub !== keys.kp.pub) lastHubAt = now;
                // past the age limit an event is dropped anyway
                const oldest = Math.floor(Date.now() / 1000) - T.maxAge - 1;
                for (const [id, c] of seen) if (c < oldest) seen.delete(id);
                if (rates.size > MAX_MEMBERS) { const in_ = new Set(h.members()); for (const k of rates.keys()) if (!in_.has(k)) rates.delete(k); }
                if (hub) {
                    const next = hub.line();
                    // nobody has heard us for a while, so whoever is next in line takes over
                    if (now - outAt > T.hostSilent && next.length && !hub.remembers()) { log.info("nobody has heard us for a while: whoever is next in line takes over"); stepDown(slept ? now : outAt, outAt); return; }
                    // in a room that remembers its host, the members stopped at our last beat plus their patience, and do the same 5 minutes on
                    if (now - outAt > T.hostSilent && hub.remembers() && (unheardStep || next.length)) {
                        const spot = (outBeatS === null ? outAt : outBeatS) + T.hostSilent, drop = now - spot > T.hostGone;
                        if (unheardStep < (drop ? 2 : 1)) { unheardStep = drop ? 2 : 1; log.info(drop ? "unheard for 5 minutes: the room drops its title, as its members did" : "the room's members can't hear us: the room stops where they did"); hub.unheard(spot, drop, now); }
                    }
                    hub.tick(now);
                    // who takes over if we go quiet, in order: nobody in a room that remembers its host
                    const ids = hub.remembers() || epoch >= MAX_LINE ? [] : next, key = ids.join();
                    if (key !== issued || (ids.length && now - issuedAt > T.lineEvery)) {
                        issued = key; issuedAt = now; tokenSet = Math.max(tokenSet + 1, Math.floor(Date.now() / 1000));
                        hubOut(null, { t: "line", links: ids.map((k, rank) => signLink(keys.kp, { r: keys.topic, n: epoch + 1, k, t: "line", set: tokenSet, rank }).c) });
                    }
                    return;
                }
                // never reached one: give up; lost them later: keep trying
                if (!up) { if (!joinStart && now - started > T.relays && !pl.upCount()) fatal("Couldn't reach any public Nostr relay. Check your internet connection, or use your own server."); return; }
                if (staleHost && now - staleHost.since > 2 * T.hostSilent) { fatal(clockOff(staleHost.age, "ahead of")); return; }
                if (!welcomed && hello && now - lastHello >= T.hello) sayHello();
                // we stepped down: whoever we named takes over, or we carry on
                if (hubPub === keys.kp.pub) {
                    if (now - lastHubAt > T.hostSilent + (h.members().length + 1) * T.electStep && !pl.limited(T.hostSilent)) becomeHost(line, null, true);
                    return;
                }
                const othersHeard = now - lastOtherAt < T.hostSilent;
                // a host we heard but who never let us in, and went quiet since we're connected: as good as none
                const sinceUp = now - Math.max(lastHubAt, upAt);
                if (hubPub === null || (!welcomed && sinceUp > T.join)) {
                    if (resumeLine && now - joinStart > T.resume) { becomeHost(resumeLine, sess.snap, true); return; }
                    // members are there but nobody answers: the room's host is gone, and it remembers them
                    if (!welcomed && othersHeard && now - joinStart > T.resume) { if (!away) { away = true; log.info("the room's members are there, its host isn't"); } h.hostAway({ joining: true, online: true }); return; }
                    if (!welcomed && !staleHost && aheadBy && now - Math.max(joinStart, upAt) > T.join) { fatal(clockOff(aheadBy, "behind")); return; }
                    if (!welcomed && !staleHost && now - Math.max(joinStart, upAt) > T.join) fatal("Couldn't find " + (settings.hideCode ? "that room" : "room " + showCode(keys.code)) + ". Check the code, and that whoever created the room still has Stremio open.");
                    return;
                }
                // host went quiet in a room that remembers them: nobody takes over, everyone stops at the same spot
                if (now - lastHubAt > T.hostSilent && h.remembersHost()) {
                    if (!away) { away = true; log.info("the host went quiet: the room waits for them"); }
                    h.hostAway({ lastBeat: lastBeatS, online: othersHeard || pl.acceptedWithin(T.hostSilent) });
                    return;
                }
                // host went quiet: next in line takes over, by the place the host gave us (not while we're rate-limited ourselves)
                if (token && token.by === hubPub && token.n === epoch + 1 && now - lastHubAt > T.hostSilent + token.rank * T.electStep && !pl.limited(T.hostSilent))
                    becomeHost({ f: line.f, links: [...line.links, token] }, null, true);
            }
            function fatal(msg) { close(); h.fatal(msg); }
            const clockOff = (s, way) => "Your clock is " + Math.max(1, Math.round(s / 60)) + " minutes " + way + " the host's. Set it to update automatically, then join again.";
            function close() {
                if (closed) return;
                closed = true;
                clearInterval(timer);
                if (keys) {
                    // a room that remembers its host keeps them: they're back with the invite
                    if (hub) { const s = hub.line()[0]; if (s && !hub.remembers()) hub.handle(keys.kp.pub, { t: "promote", id: s }, Clock.mono()); }
                    else publish({ k: "c", m: { t: "bye" } });
                }
                const p = pl;
                setTimeout(() => p && p.close(), 1500); // let the goodbye go out
            }
            const timer = setInterval(tick, T.tick);

            (async () => {
                // a new room: its founder's key gives the code and names us its first host, then is dropped
                let founded = null, founder = null;
                if (!sess.code) founder = keyPair(generateSecretKey());
                keys = await roomKeys(sess.code || await codeOf(founder.pub), opts.seed);
                if (closed) return;
                if (founder) founded = { f: founder.pub, links: [signLink(founder, { r: keys.topic, n: 1, k: keys.kp.pub, t: "to" })] };
                // a room we hosted, to run again if nobody else does
                if (sess.snap && sess.snap.line) { const ln = await readLine(sess.snap.line, keys.code, keys.topic); if (ln && headOf(ln) === keys.kp.pub) resumeLine = ln; }
                if (closed) return;
                const accepted = (id) => {
                    if (!sentIds.has(id)) return;
                    const s = sentIds.get(id);
                    sentIds.delete(id);
                    outAt = Clock.mono();
                    if (s !== null) outBeatS = outBeatS === null ? s : Math.max(outBeatS, s);
                    if (unheardStep) { unheardStep = 0; log.info("the room's members hear us again"); }
                };
                pl = pool(relays, keys.topic, onEvent, (n) => {
                    if (n > 0 && !up) {
                        up = true; upAt = Clock.mono();
                        if (!joinStart) joinStart = Clock.mono();
                        if (founded && !hub && !hubPub) becomeHost(founded, { mode: sess.mode, pauseWhen: sess.pauseWhen, wait: sess.wait, maxDiff: sess.maxDiff, catchupAt: sess.catchupAt, aheadAt: sess.aheadAt, rememberHost: sess.rememberHost, size: sess.size, guard: sess.guard }, false);
                        h.open();
                    } else if (n === 0 && up) { up = false; welcomed = false; h.status("reconnecting"); } // the hello once back needs its welcome
                }, accepted);
            })().catch((e) => fatal("Couldn't start a Nostr room: " + (e && e.message || e)));

            return {
                send(m) {
                    if (closed || !keys) return;
                    if (m.t === "hello") hello = m;
                    if (m.t === "hello") sayHello(); else toHub(m);
                },
                close,
                kick: () => { if (pl) pl.kick(); },
                woke: () => { if (pl) pl.woke(); },
                traffic: () => {
                    const byKind = {};
                    for (const [at, k] of kinds) if (Date.now() - at <= 60000) byKind[k] = (byKind[k] || 0) + 1;
                    return { sentLastMinute: byKind, relays: pl ? pl.traffic() : [], resends: pl ? pl.resends() : null };
                },
                hosting: () => !!hub,
                // the last beat a relay took: what the members last heard, at most
                snapshot: () => hub ? Object.assign({ line: lineOut(line) }, hub.snapshot(outBeatS)) : null,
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

        return { DEFAULT_RELAYS, T, newCode, normCode, validCode, showCode, validRelay, open, applyRoomDelta, _test: { keyPair, makeEvent, hex, unhex, roomKeys, makeHub } };
    })();
    // (nostr:end)

    // room clock; checks ride on statuses
    const clock = Clock.create();
    // clock checks carry a random per-connection offset, so the system clock can't be fingerprinted
    let clockSalt = 0;
    const newClockSalt = () => { clockSalt = 1e11 + Math.floor(Math.random() * 9e11); };
    newClockSalt();
    const clockCheck = () => Clock.mono() + clockSalt;
    // a clock check has answered since the last reset (the welcome alone is too rough to place a player by)
    let clockChecked = false;
    const clockTrusted = () => clockChecked || !!(nl && nl.hosting());
    // your last play, pause, skip or speed until the room confirms it; a new connection may have lost it
    let unconfirmed = null;
    // a play, pause, skip or speed change: the room sends its id back with what it caused
    function sendPress(m) {
        const ref = [...crypto.getRandomValues(new Uint8Array(6))].map((b) => b.toString(16).padStart(2, "0")).join("");
        send({ ...m, ref });
        unconfirmed = { type: m.t, pos: m.pos, rate: m.rate, ref, at: Clock.mono() };
    }
    const resetClock = () => {
        clock.reset(); newClockSalt(); clockChecked = false;
        if (unconfirmed) { if (Clock.mono() - unconfirmed.at < 10000) unconfirmed.lost = true; else unconfirmed = null; }
    };
    function onPong(m) {
        const t3 = Clock.mono(), r = typeof m.r === "number" ? m.r : m.s, t0 = m.c - clockSalt;
        if (clock.add(t0, r, m.s, t3)) { S.rtt = Math.round(t3 - t0 - (m.s - r)); clockChecked = true; }
    }

    // ID per server and room, the creator's too (so a host gets their room back with the invite): rooms can't be linked
    async function slotId(sess) {
        if (sess.slot) return sess.slot;
        const enc = new TextEncoder(), seed = Uint8Array.from(settings.nostrSeed.match(/../g), (x) => parseInt(x, 16));
        const key = await crypto.subtle.importKey("raw", seed, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
        const where = String(sess.url || "").trim().toLowerCase().replace(/\/+$/, "") + "|" + String(sess.code).toUpperCase().replace(/[^A-Z0-9]/g, "");
        const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode("stremiosync/server-slot/v1|" + where)));
        sess.slot = Array.from(mac.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
        return sess.slot;
    }
    let ws = null, nl = null, retryT = null, burstT = null, retries = 0, lostAt = 0, hung = 0, lastFromServer = 0, restartAt = 0;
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
    // quick at first, for a network that's just coming back, then slower and slower; with jitter
    function scheduleReconnect() {
        if (!retries) lostAt = Clock.mono();
        const away = Clock.mono() - lostAt;
        const delay = restarting() ? 300 + Math.random() * 700
            : retries === 0 ? Math.random() * 250 : away < 15000 ? 150 + Math.random() * 200 : Math.min(10000, away / 5) * (0.8 + Math.random() * 0.4);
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
    // no word from the server in 3 s: reconnect. On the way back in it's half that, or longer where opening took long:
    // a network that's only half there opens connections and then loses them
    let checkedAt = 0, greeting = false, backIn = 1500, mute = 0;
    function askServer() {
        if (!ws || ws.readyState !== 1) return;
        lastFromServer = Clock.mono() - 2400;
        send({ t: "ping", c: clockCheck() });
    }
    setInterval(() => {
        const slept = checkedAt && Clock.mono() - checkedAt > 2500;
        checkedAt = Clock.mono();
        // just woke up: the connection may have survived, so ask first
        if (slept) { askServer(); return; }
        const silent = Clock.mono() - lastFromServer;
        if (ws && ws.readyState === 1 && (S.conn === "connected" ? silent > 3000 : S.conn === "reconnecting" && !greeting && silent > backIn)) reconnectNow("nothing from the server");
    }, 500);
    function onNetworkChange() {
        if (nl && nl.kick) nl.kick();
        if (ws) reconnectNow("the network changed");
    }
    // back in view: the page may have run on behind a dark screen, with its connections dead
    let hiddenAt = 0;
    document.addEventListener("visibilitychange", () => {
        if (document.hidden) { hiddenAt = Clock.mono(); return; }
        if (!hiddenAt || Clock.mono() - hiddenAt < 2000) return;
        hiddenAt = 0;
        if (nl && nl.woke) nl.woke();
        askServer();
    });
    // not navigator.connection's change: it fires whenever the bandwidth estimate moves, as it does while streaming
    window.addEventListener("online", onNetworkChange);

    function closeLinks() {
        clearInterval(burstT); clearTimeout(retryT);
        if (ws) { const w = ws; ws = null; try { w.close(); } catch (e) { /* ignore */ } }
        if (nl) { const l = nl; nl = null; l.close(); }
    }
    function startSession(sess) {
        leave(true);
        // a room you hosted that remembers you: back as its host if nobody else runs it
        const kept = sess.nostr && sess.code && !sess.snap && settings.hosted && settings.hosted[sess.code];
        if (kept) { sess.snap = kept; note("you hosted this room: back as its host unless someone runs it"); }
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
                    nl.send(Object.assign({ t: "hello", v: PROTO, name: settings.name, avatar: myAvatar(), room: sess.code || "", create: !sess.code, mode: sess.mode }, newRoomRules()));
                    clockBurst();
                },
                message: (m) => { if (S.session === sess) onMsg(m); },
                status: (c) => { if (S.session === sess) { S.conn = c; render(); } },
                fatal: (msg) => { if (S.session === sess) { nl = null; fail(msg); } },
                resetClock: (hosting) => { resetClock(); if (!hosting) clockBurst(); },
                hostAway: (info) => { if (S.session === sess) hostAway(info); },
                hostBack: () => { if (S.session === sess) hostBack(); },
                remembersHost: () => !!(S.room && S.room.rememberHost),
                snapshot: () => ({ mode: S.room && S.room.mode, pauseWhen: S.room && S.room.pauseWhen, wait: S.room && S.room.wait, maxDiff: S.room && S.room.maxDiff, catchupAt: S.room && S.room.catchupAt, aheadAt: S.room && S.room.aheadAt, rememberHost: !!(S.room && S.room.rememberHost), size: S.room && S.room.size, guard: !(S.room && S.room.guard === false), media: S.room && S.room.media, rs: S.rs }),
                members: () => ((S.room && S.room.members) || []).map((m) => m.id),
                guarded: () => !(S.room && S.room.guard === false),
            }, { seed: settings.nostrSeed });
            return;
        }
        const slot = slotId(sess);
        let sock;
        try { sock = new WebSocket(sess.url); } catch (e) { fail(e.message || "Can't connect"); return; }
        ws = sock;
        resetClock();
        sentProof = false; expectSig = null; expectRoomSig = null;
        let opened = false, hiT = null, hushT = null;
        const dialed = Clock.mono();
        greeting = false;
        // before a sleeping phone's network is back, an attempt may hang
        const cut = setTimeout(() => { if (!opened && ws === sock && S.conn === "reconnecting") { hung++; ws = null; try { sock.close(); } catch (e) { /* ignore */ } scheduleReconnect(); } }, hung % 3 === 2 ? 8000 : 900); // one in three has the time a slow network needs
        const olderRelease = "This server runs an older StremioSync release. Update the server or the plugin so both are the same release.";
        sock.onopen = () => {
            opened = true; hung = 0; clearTimeout(cut);
            if (ws !== sock) { sock.close(); return; }
            lastFromServer = Clock.mono();
            const took = lastFromServer - dialed;
            backIn = Math.max(1500, 3 * took);
            // the server speaks first, so a dead connection shows sooner than that. After six of them, a slow server gets its time
            hushT = setTimeout(() => { if (ws === sock && S.conn === "reconnecting") { mute++; reconnectNow("the server says nothing"); } }, mute < 6 ? Math.max(500, 3 * took) : backIn);
            hiT = setTimeout(() => { if (ws === sock && S.session === sess && S.conn !== "reconnecting") fail(olderRelease); }, 6000);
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
            const r = await Auth.room(sess.code), cn = Auth.nonce(), am = Auth.roomMessage(r, cn, hi.nonce);
            const room = sess.create ? { roomKeys: { tag: r.tag, stored: Auth.b64(r.stored), server: Auth.b64(r.sk) } }
                : { room: r.tag, roomAuth: { nonce: cn, proof: Auth.b64(await Auth.proof(r.ck, am)) } };
            expectRoomSig = sess.create ? null : Auth.b64(await Auth.serverSig(r.sk, am));
            const id = await slot;
            if (ws !== sock || sock.readyState !== 1) return;
            helloAt = Clock.mono();
            sock.send(JSON.stringify(Object.assign({ t: "hello", v: PROTO, name: settings.name, avatar: myAvatar(), id,
                create: !!sess.create }, sess.create ? Object.assign({ mode: sess.mode }, newRoomRules()) : {}, room, auth ? { auth } : {})));
            clockBurst();
        }
        sock.onmessage = (ev) => {
            if (ws !== sock) return;
            lastFromServer = Clock.mono();
            clearTimeout(hushT); mute = 0;
            let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
            // working out a password's keys can take a slow phone seconds
            if (m.t === "hi") { greeting = true; greet(m).finally(() => { if (ws === sock) { greeting = false; lastFromServer = Clock.mono(); } }); return; }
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
        S.session = null; S.room = null; S.rs = null; S.you = null; nostrAway = null; lastHost = null; roomEnded = false;
        S.conn = "error"; S.connMsg = msg;
        closeLinks();
        render();
    }
    function leave(silent) {
        // hosting a room that remembers its host: keep it as it is now, to come back to with the invite
        const snap = nl && S.session && S.session.code ? nl.snapshot() : null;
        if (snap && snap.rememberHost) { snap.savedAt = Date.now(); keepHosted(S.session.code, snap); if (silent) save(); }
        if (!silent) { settings.active = null; save(); }
        if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify({ t: "bye" })); } catch (e) { /* closing */ } }
        S.session = null; S.room = null; S.rs = null; S.you = null; nostrAway = null; lastHost = null; roomEnded = false;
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
        if (key) roomEnded = false;
        noteHost();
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
                    for (const x of mine) if (Array.isArray(x) && clock.add(x[0] - clockSalt, x[1], m.s, t3)) { S.rtt = Math.round(t3 - (x[0] - clockSalt) - (m.s - x[1])); clockChecked = true; }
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
                if (S.session) { if (viaNostr() && !S.session.code) S.session.code = m.room; S.session.create = false; }
                // a server can say what its invites say
                if (S.session && !viaNostr()) S.session.invite = inviteFrom(m.invite);
                S.lastCode = roomCode();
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
                const wentOn = !!(S.rs && S.rs.catchup && rdySent !== S.rs.seq && (S.rs.waiting || []).includes(S.you) && !m.state.paused && (m.action === "resume" || m.action === "play"));
                // a pause, play, hold or resync leaves the room where it was: whoever was in place stays so
                const keep = !!(carried() && m.action !== "media" && m.action !== "seek" && Math.abs(m.state.pos - expectedAt(S.rs, m.state.at)) < 0.5);
                // a skip's hold, still so when the same state comes again (a resync)
                const skipSeq = S.rs && S.rs.hold && S.rs.skip ? S.rs.seq : null;
                const myStart = !!(S.rs && S.rs.starting);
                S.rs = m.state;
                if (S.rs.hold && (m.action === "seek" || S.rs.seq === skipSeq)) S.rs.skip = true;
                // our own start, or a skip's, still to come: the film was playing for us
                const startToCome = !S.rs.hold && !S.rs.paused && S.rs.at > Clock.mono();
                if (startToCome && ((myStart && (!m.by || m.byId === S.you)) || (skipSeq !== null && m.action === "resume"))) S.rs.starting = true;
                rsAt = ++arrivals;
                if (m.action === "end") { roomEnded = true; note("the host stayed away: the room stopped its video"); }
                if (Array.isArray(m.waiting)) S.rs.waiting = m.waiting;
                if (keep) positionedSeq = m.state.seq;
                if (wentOn) { positionedSeq = m.state.seq; note("the room went on without you: catching up from where you are"); }
                note("room state:", m.action || "?", m.state.paused ? "paused" : "playing", "at", fmt(m.state.pos), m.by ? "by " + (m.byId === S.you ? "you" : "someone") : "");
                const mine = m.byId === S.you;
                if (unconfirmed && m.ref === unconfirmed.ref) unconfirmed = null;
                else if (unconfirmed && unconfirmed.lost && m.action === "sync") {
                    // the sync names your last press the room got; none in a Nostr room: its hub may be new and not know
                    const u = unconfirmed; unconfirmed = null;
                    const what = { pause: "pause", play: "play", seek: "skip", rate: "speed change" }[u.type] || u.type;
                    if (m.ref || !(S.session && S.session.nostr)) { note("your", what, "was lost with the connection: the room never got it"); toast("Your " + what + " didn't reach the room. Try again.", true); }
                }
                // the room waiting for its host says so itself, without a pop-up
                const hostKept = m.action === "away" && S.room && S.room.rememberHost && m.byId === S.room.hostId;
                if (m.by && !mine && !hostKept && m.action && m.action !== "sync" && m.action !== "revert") {
                    const verbs = { play: "pressed play", pause: "paused", left: "left the player", away: "dropped out, paused for everyone", seek: "jumped to " + fmt(m.state.pos), media: "started " + ((S.room && S.room.media && S.room.media.title) || "a new title"), wait: "opened the title: waiting for them to load", catchup: "is behind: waiting for them to catch up", rate: "set the speed to " + (+(m.state.rate || 1).toFixed(2)) + "×" };
                    if (verbs[m.action]) toast(m.by + " " + verbs[m.action]);
                }
                enforce(true);
                break;
            }
            case "denied": if (unconfirmed && m.ref === unconfirmed.ref) unconfirmed = null; toast(m.msg || "Only the host controls playback", true); break;
            case "restart": restartAt = Clock.mono(); note("the server is restarting: reconnecting in a moment"); break;
            case "error":
                if (m.code === "password" && S.session && !S.session.nostr) needPassword(S.session, sentProof);
                // we were in it: the server lost it (a restart that didn't keep rooms), not a mistyped code
                else if (m.code === "noroom" && S.session && !S.session.nostr && S.room) fail("The room is gone: " + S.session.label + " no longer has it, probably after a restart. Create a new room, or ask for a new invite.");
                else if (m.code === "noroom" && S.session && !S.session.nostr) fail("No room with " + (settings.hideCode ? "that code" : "code " + Nostr.showCode(S.session.code)) + " on " + S.session.label + ". Check the code, or ask for the invite again.");
                else if (m.code === "taken") fail("Couldn't create the room. Try again.");
                else if (m.code === "noroom" || m.code === "full" || m.code === "version" || m.code === "password" || m.code === "busy") fail(m.msg); // busy: reconnecting would only add to it
                else toast(m.msg || "Error", true);
                break;
        }
    }

