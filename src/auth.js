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

