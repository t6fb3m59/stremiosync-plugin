    // --- taking control of the start
    let load = null;
    // a load belongs to one opening of a title, which a reconnect's new visit keeps
    const loadOf = (vis) => (load && load.key === vis.key && load.opened === vis.openedAt ? load : null);
    // fresh: decide now; otherwise reuse this load's decision
    function startDecision(fresh) {
        const key = mediaKey(), now = Date.now(), vis = currentVisit();
        if (!fresh && loadOf(vis)) return load;
        const rk = S.room && S.room.media && S.room.media.key;
        const controlled = !!(key && inRoom() && S.rs && rk && rk === key);
        // a new title in a waiting room starts paused; the room starts it once everyone has loaded
        const show = (k) => String(k || "").split("/").slice(0, 2).join("/");
        const nextOfRoom = !!(rk && key && rk !== key && !key.startsWith("stream:") && show(rk) === show(key));
        const holdStart = !controlled && !!key && roomWaits() && (isHost() || nextOfRoom);
        load = { key, opened: vis.openedAt, at: now, controlled, holdStart, pos: controlled ? Math.max(0, expectedPos(Clock.mono())) : null, paused: controlled ? !!S.rs.paused : null, intended: null };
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

