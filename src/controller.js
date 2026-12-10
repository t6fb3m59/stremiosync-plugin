    // --- Stremio's player controller
    // every player command goes through its dispatch; in a room we wrap it and let commands through, change them or drop them
    let ctl = null, ctlDispatch = null, ourCommand = false, inStremioCommand = false, ourTimeWrite = false;
    let loadedAt = 0;
    const stremioWants = { speed: null };
    // the speed Stremio saved for this stream, which it restores after a load (none: it doesn't)
    const savedSpeed = async () => { const p = await coreState("player"); const x = p && p.streamState && p.streamState.playbackSpeed; return typeof x === "number" ? x : null; };
    const ctlActive = () => !!ctl && isPlayer();
    // from here, falling behind is caught up rather than seeked; a paused load is checked like any paused player
    // (mpv starts at whole seconds)
    const startApplied = (d) => { if (d && d.controlled && !d.paused && S.rs && clockTrusted()) positionedSeq = S.rs.seq; };
    // what Stremio's player says of its stream, per controller, and the opening of the title that's about (a new room
    // starts a new visit on the same video)
    const playerSays = new WeakMap();
    const openedNow = () => { currentVisit(); return opened; };
    // in a room, Stremio hears the room's speed, never catch-up's: no speed note, and its menu and saved speed stay the room's.
    // Its listeners come after the object is built, when we've caught it (an inner player forwards to the controller)
    function tellRoomSpeed(obj) {
        const on = obj.on;
        obj.on = function (name, fn) {
            if ((name === "propChanged" || name === "propValue") && typeof fn === "function") {
                const heard = fn;
                fn = function (prop, val) { return heard.call(this, prop, prop === "playbackSpeed" && roomPace() ? S.rs.rate || 1 : val); };
            }
            return on.call(this, name, fn);
        };
    }
    // Stremio's player volume (0-100), as it reports it
    let volumeNow = null;
    function listenTo(obj, fn) {
        if (playerSays.has(obj)) return;
        // a controller first seen now was mounted for this title; a reused one counts again from its next load
        const s = { opened: openedNow(), loaded: null, ended: null, player: null };
        playerSays.set(obj, s);
        // an inner player forwards the same events to the controller: told once, by the controller
        const prop = (name, val) => {
            if (name === "loaded") { s.loaded = val === true; if (!s.loaded) s.ended = null; else s.failed = null; }
            if (obj !== ctl) return;
            if (name === "volume" && typeof val === "number" && isFinite(val)) volumeNow = { volume: val, muted: !!(volumeNow && volumeNow.muted) };
            if (name === "muted" && typeof val === "boolean") volumeNow = { volume: volumeNow ? volumeNow.volume : 100, muted: val };
        };
        try {
            tellRoomSpeed(obj);
            obj.on("propValue", prop);
            obj.on("propChanged", prop);
            obj.on("ended", () => { const v = getVideo(); s.ended = { pos: v ? posOf(v) : 0 }; if (obj === ctl) note("Stremio's player says the title ended"); });
            // said only when a load picks a different player: kept until then
            obj.on("implementationChanged", (m) => { s.player = m && typeof m.name === "string" ? m.name : null; if (obj === ctl && s.player) note("Stremio plays this stream with its " + s.player); });
            obj.on("error", (e) => { if (e && e.critical) s.failed = s.opened; if (obj === ctl) note("Stremio's player couldn't play the stream" + (e && e.message ? ": " + e.message : "") + (e && e.critical ? " (it gave up)" : "")); });
        } catch (e) { log.error("couldn't listen to Stremio's player:", e); return; }
        // already loaded before we came: ask (nothing answers while there's no stream)
        for (const name of ["loaded", "volume", "muted"]) try { fn.call(obj, { type: "observeProp", propName: name }); } catch (e) { /* nothing loaded */ }
    }
    // Stremio's word on the stream of this opening of the title: loaded or not (yet); null when its player can't be heard
    function stremioLoaded() {
        if (!isPlayer()) return null;
        const o = openedNow(), s = ctl && playerSays.get(ctl);
        if (s && s.opened === o) return s.loaded === true;
        // no controller after a while: it isn't coming
        return !ctl && Date.now() - o.at > 3000 ? null : false;
    }
    // the players Stremio can pick that we can't drive (the cast sender, YouTube's)
    const UNDRIVABLE = /^(ChromecastSenderVideo|YouTubeVideo|YouTubeIFrameVideo)$/;
    function stremioCantDrive() {
        const s = isPlayer() && ctl && playerSays.get(ctl);
        return !!(s && s.player && UNDRIVABLE.test(s.player));
    }
    // Stremio's player gave up on this opening's stream; a stream that loads clears it
    function stremioFailed() {
        const s = isPlayer() && ctl && playerSays.get(ctl);
        return !!(s && s.failed && s.failed === openedNow() && !s.loaded);
    }
    // Stremio's player said the title ended, and it's still there
    function stremioEnded(v) {
        const s = ctl && playerSays.get(ctl);
        if (!s || s.opened !== openedNow()) return null;
        return !!s.ended && posOf(v) >= s.ended.pos - 1;
    }
    function adoptController(obj, fn) {
        // the next episode reuses the controller, already wrapped: keep its wrapper
        if (fn && fn.__stremiosyncOrig) { ctl = obj; ctlDispatch = fn.__stremiosyncOrig; listenTo(obj, ctlDispatch); return; }
        listenTo(obj, fn);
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
        // the controller React holds for the player is the one: the trap can catch an inner player built by a load
        // before the controller itself was caught, which dies when Stremio loads again
        const c = findController();
        if (c && c !== ctl) { disarmTrap(); adoptController(c, c.dispatch); }
    }
    window.addEventListener("hashchange", () => {
        ctl = null; ctlDispatch = null;
        if (!isPlayer()) { disarmTrap(); return; }
        // the next episode keeps the player open, and its controller; another title mounts a new player, while the old
        // one is still on the page here: the trap catches the new controller as it's built, before its first load
        const c = findController();
        if (c && c.dispatch && c.dispatch.__stremiosyncOrig) adoptController(c, c.dispatch);
        armControllerTrap();
    });
    if (isPlayer()) setTimeout(syncController, 0);
    // our own command, through Stremio so its controls stay in step. false: no controller
    function stremioCommand(propName, propValue) {
        if (!ctlActive() || !ctlDispatch) return false;
        ourCommand = true;
        try { ctlDispatch.call(ctl, { type: "setProp", propName, propValue }); } catch (e) { log.error("a player command failed:", e); } finally { ourCommand = false; }
        return true;
    }
    const roomGate = () => inRoom() && !!S.rs && sameMedia();
    function gateCommand(self, action, options, orig) {
        let called = false;
        const pass = (a) => { called = true; const was = inStremioCommand; inStremioCommand = true; try { return orig.call(self, a, options); } finally { inStremioCommand = was; } };
        // already through the room's rules: the controller handing it to its inner player
        if (ourCommand || inStremioCommand || !action || typeof action !== "object") return pass(action);
        try {
            // a load replaces any seek still on its way, and where it put the player
            if (action.type === "command" && action.commandName === "load") {
                const s = playerSays.get(self);
                if (s) { s.opened = openedNow(); s.loaded = false; s.ended = null; }
                volumeNow = null; // the new stream's player says its own
                loadedAt = Date.now(); pending.pos = null; positionedSeq = null;
                return pass(startCommand(action));
            }
            if (action.type !== "setProp") return pass(action);
            const name = action.propName, val = action.propValue;
            if (name === "playbackSpeed") {
                const first = !!loadedAt;
                loadedAt = 0;
                if (!first) {
                    stremioWants.speed = val;
                    if (!roomGate()) return pass(action);
                    const r = userRate(val, getVideo());
                    return pass(r === null || r === val ? action : Object.assign({}, action, { propValue: r }));
                }
                // the first after a load may be Stremio restoring this stream's saved speed: core says which
                const restored = savedSpeed().then((x) => x !== null && Math.abs(x - val) < 0.001, () => false);
                if (!roomGate()) { restored.then((r) => { if (!r) stremioWants.speed = val; }); return pass(action); }
                restored.then((r) => {
                    if (!roomGate()) { stremioCommand("playbackSpeed", val); return; }
                    // a restore gets the room's pace; your own change goes through the room's rules
                    if (!r) stremioWants.speed = val;
                    const x = r ? S.rs.rate || 1 : userRate(val, getVideo());
                    stremioCommand("playbackSpeed", x === null ? val : x);
                });
                return undefined;
            }
            if (name !== "paused" && name !== "time") return pass(action);
            if (!roomGate()) return pass(action);
            const v = getVideo();
            if (!v || noticeVideo(v) === true) return pass(action); // an add-on's notice video: yours alone
            if (hostLocked()) { note("your", name === "time" ? "seek" : val ? "pause" : "play", "does nothing: the room waits for its host"); return undefined; }
            if (name === "paused") {
                const type = val ? "pause" : "play";
                if (startPending(v, type)) {
                    if (!canControl()) { note("your pause refused: only the host controls playback"); toast("Only the host controls playback", true); return undefined; }
                    note("you pressed pause while the room was still starting" + (S.rs.hold ? " after the skip" : ""));
                    localAction("pause", v, { pos: S.rs.pos, viaStremio: true });
                    pending.paused = true; pending.pausedAt = Date.now();
                    // Stremio's own pause goes through, so its controls agree; its play doesn't
                    return type === "pause" ? pass(action) : undefined;
                }
                if (waitLocked()) { pulseWait(); note("your", type, "does nothing: the room is waiting"); return undefined; }
                if (catchingUp()) {
                    catchupHalted = type === "pause";
                    note(catchupHalted ? "you paused your catch-up: the room keeps waiting for you" : "you went on with your catch-up");
                    return pass(action);
                }
                // someone else's play still to come: its start plays us, together
                if (type === "play" && v.paused && !S.rs.paused && !S.rs.hold && S.rs.at > Clock.mono() && !(S.rs.prev > 0)) { note("you pressed play: the room is starting anyway"); return undefined; }
                if (!canControl()) { note("your", type, "refused: only the host controls playback"); toast("Only the host controls playback", true); return undefined; }
                const playing = !S.rs.paused || catchingUp();
                if ((type === "play") === playing) return pass(action);
                note("you pressed", type);
                const r = localAction(type, v, { viaStremio: true });
                if (r && (r.held || r.runOn)) return undefined; // the room's scheduled start plays it, or we pause once caught up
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
            log.error("couldn't check a player action, letting it through:", e); return pass(action);
        }
    }
    // in a room, the load starts at the room's position and play state
    function startCommand(action) {
        const d = startDecision();
        const args = action.commandArgs || {};
        startsPaused((d.controlled && d.paused) || d.holdStart);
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
        if (!canControl() || hostLocked()) { note("another plugin's seek refused:", hostLocked() ? "the room waits for its host" : "only the host controls playback"); return false; }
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
        // Stremio Enhanced's bridge offers three doors to mpv; Stremio Web 5.1 uses chrome.webview
        [[window.ipc, "postMessage"], [window.qt && window.qt.webChannelTransport, "send"], [window.chrome && window.chrome.webview, "postMessage"]].forEach(([obj, name]) => {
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

