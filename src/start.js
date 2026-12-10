    // --- taking control of the start
    let load = null;
    // how long opening a stream takes here (ms, the last 5): a late player loads ahead of the room by the slowest, plus
    // how long its player takes to start, so it's ready before the room gets there
    const loadTimes = learned("stremiosync-load-time");
    const MAX_EARLY_MS = 10000;
    // a load belongs to one opening of a title, which a reconnect's new visit keeps
    const loadOf = (vis) => (load && load.key === vis.key && load.opened === vis.openedAt ? load : null);
    function startDecision() {
        const key = mediaKey(), now = Date.now(), vis = currentVisit();
        const rk = S.room && S.room.media && S.room.media.key;
        const controlled = !!(key && inRoom() && S.rs && rk && rk === key);
        // a new title in a room that waits for everyone starts paused; the room starts it once everyone has loaded
        const show = (k) => String(k || "").split("/").slice(0, 2).join("/");
        const nextOfRoom = !!(rk && key && rk !== key && !key.startsWith("stream:") && show(rk) === show(key));
        const holdStart = !controlled && !!key && roomWait() === "everyone" && (isHost() || nextOfRoom);
        load = { key, opened: vis.openedAt, at: now, t0: Clock.mono(), controlled, holdStart, pos: controlled ? Math.max(0, expectedPos(Clock.mono())) : null, paused: controlled ? !!S.rs.paused : null, intended: null };
        // joining a playing room: load where it will be once we've loaded, and start when it gets there
        const lead = controlled && !S.rs.paused && !S.rs.hold && clockTrusted() ? Math.min(loadTimes.max("open", 0) + startLags.peak(0), MAX_EARLY_MS) : 0;
        // up to a whole second: Stremio's mpv starts a load at one, dropping the rest
        if (lead > 0) { load.pos = Math.ceil(load.pos + lead / 1000 * (S.rs.rate || 1)); load.paused = true; load.early = { seq: S.rs.seq }; }
        note(load.early ? "Stremio starts the room's title → loading it at " + fmt(load.pos) + ", " + (load.pos - expectedPos(Clock.mono())).toFixed(1) + " s ahead of the room (how long your loads take, to the next whole second), to start when the room gets there"
            : controlled ? "Stremio starts the room's title → starting it at " + fmt(load.pos) + (load.paused ? ", paused" : ", playing")
            : holdStart ? "Stremio starts " + (isHost() ? "your new title" : "the show's next episode") + " → at its own start, paused until everyone has loaded"
            : "Stremio starts " + (key || "a stream") + " → left as Stremio intends");
        return load;
    }

    // web player: another plugin's seeks, and the streaming library's own moves, are seen at the video (the start is
    // Stremio's load command's)
    const MEDIA = window.HTMLMediaElement && HTMLMediaElement.prototype;
    const rawTime = MEDIA && Object.getOwnPropertyDescriptor(MEDIA, "currentTime");
    // not currentSrc: it can still show the previous attempt after an unload
    const preload = (el) => el instanceof HTMLVideoElement && el.id !== "stremio-shell-bridge-video" && isPlayer() &&
        !el.getAttribute("src") && el.readyState === 0;
    if (rawTime && rawTime.set) {
        Object.defineProperty(MEDIA, "currentTime", {
            configurable: true, enumerable: rawTime.enumerable, get: rawTime.get,
            set(t) {
                if (preload(this)) {
                    // no video attached: Stremio loading or unloading, never a seek
                } else if (inPlayerFix) {
                    if (this === getVideo()) note("the player moved itself", fmt(rawTime.get.call(this)), "→", fmt(Number(t)), "to get past a stall: not a skip");
                } else if (ctl && !inStremioCommand && !ourCommand && !ourTimeWrite && this === getVideo() && !otherPluginSeek(Number(t))) return;
                rawTime.set.call(this, t);
            },
        });
    }
    // the web player's streaming library (hls.js) moves the video itself to get going after a stall, from its gap controller's
    // poll: caught as it's created, like Stremio's player controller, so its moves are known to be the player's own
    let inPlayerFix = 0;
    function wrapGapController(gc) {
        const proto = gc && typeof gc === "object" ? Object.getPrototypeOf(gc) : null;
        if (!proto || typeof proto.poll !== "function" || proto.poll.__stremiosync) return false;
        const poll = proto.poll;
        const wrapped = function () { inPlayerFix++; try { return poll.apply(this, arguments); } finally { inPlayerFix--; } };
        wrapped.__stremiosync = true;
        proto.poll = wrapped;
        return true;
    }
    (function armGapTrap() {
        const P = Object.prototype;
        if (Object.getOwnPropertyDescriptor(P, "gapController")) return;
        Object.defineProperty(P, "gapController", { configurable: true, enumerable: false, get() { return undefined; }, set(first) {
            // the player's own property from here on; we only look at what's put there
            let cur = first;
            Object.defineProperty(this, "gapController", { configurable: true, enumerable: true, get() { return cur; },
                set(x) { cur = x; if (wrapGapController(x)) delete P.gapController; } });
            if (wrapGapController(first)) delete P.gapController;
        } });
    })();

