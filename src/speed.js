    // --- playback speed
    // in a room the speed is the room's; guests can't change it when only the host controls playback
    const RATE_MIN = 0.25, RATE_MAX = 4;
    let ourRateWrite = false, appliedRate = null;
    const rateDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "playbackRate");
    const rateGuarded = new WeakSet();
    const realRate = (v) => (rateGuarded.has(v) ? rateDesc.get.call(v) : v.playbackRate) || 1;
    const roomPace = () => inRoom() && !!S.rs && sameMedia();
    // another plugin setting the web player's speed: through the room's rules, like a speed you picked
    function guardRate(v) {
        if (rateGuarded.has(v) || v.id === BRIDGE || !(v instanceof HTMLMediaElement) || !rateDesc || !rateDesc.set) return;
        // only the browser's own <video>, not the mpv stand-in
        let p = v, d;
        while (p && !(d = Object.getOwnPropertyDescriptor(p, "playbackRate"))) p = Object.getPrototypeOf(p);
        if (!d || d.get !== rateDesc.get || d.set !== rateDesc.set) return;
        try {
            Object.defineProperty(v, "playbackRate", {
                configurable: true,
                get() { return rateDesc.get.call(v); },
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
    // the last speed we set, which the player may not have taken yet
    let askedRate = null;
    const same = (a, b) => Math.abs(a - b) < 0.001;
    // the speed your player should get for a speed you picked (null: leave it)
    function userRate(x, v) {
        x = Number(x);
        if (!(x > 0)) return null;
        if (!roomPace()) return x;
        x = Math.min(RATE_MAX, Math.max(RATE_MIN, x));
        const base = S.rs.rate || 1, keep = appliedRate || base;
        if (Math.abs(x - base) < 0.001) return keep;
        if (hostLocked()) { note("speed", x + "x does nothing: the room waits for its host"); return keep; }
        if (!canControl()) {
            note("speed", x + "x refused: only the host sets the room's speed");
            toast("Only the host sets the speed", true);
            return keep;
        }
        // the room schedules it so everyone changes together, us too: until then, the speed we had
        const now = Clock.mono();
        note("your player: speed", x + "x → sent to the room");
        sendPress({ t: "rate", pos: expectedPos(now), at: now, rate: x });
        return keep;
    }

    function setRate(v, r) {
        appliedRate = r;
        // mpv takes a moment to report a new speed: don't ask again meanwhile (once reported, it's the player's speed again)
        if (askedRate !== null && same(realRate(v), askedRate)) askedRate = null;
        if (askedRate !== null && !rateGuarded.has(v) ? same(askedRate, r) : same(realRate(v), r)) return;
        if (!rateGuarded.has(v)) askedRate = r;
        ourRateWrite = true;
        try { v.playbackRate = r; } finally { ourRateWrite = false; }
    }

    // your play, pause or seek: sent to the room and applied here
    function localAction(type, v, opts) {
        const now = Clock.mono(), o = opts || {};
        if (noticeVideo(v) === true) { note("your", type, "on the addon's notice video → not sent"); return; }
        if (hostLocked()) { note("your", type, "does nothing: the room waits for its host"); if (type === "seek") enforce(true); return; }
        if (!canControl()) {
            note("your", type, "refused: only the host controls playback");
            toast("Only the host controls playback", true);
            if (type === "seek") enforce(true);
            return;
        }
        const pausing = !!(S.rs && S.rs.paused && S.rs.at > now), roomPaused = !!(S.rs && S.rs.paused) && !pausing;
        // a start still to come: a pause cancels it, nobody moves
        const startToCome = !!(S.rs && !S.rs.paused && S.rs.at > now && !(S.rs.prev > 0));
        // already on its way: the room's pause stops us
        if (type === "pause" && pausing) return { held: false, runOn: !v.paused };
        // a pause or play never moves the room: only a skip does
        const pos = typeof o.pos === "number" ? o.pos : type === "seek" ? v.currentTime || 0 : S.rs ? expectedPos(now) : posOf(v);
        const rate = (S.rs && S.rs.rate) || 1;
        note("your", type, "at", fmt(pos), "→ sent to the room", isHost() ? "(as host)" : "");
        sendPress({ t: type, pos, at: now, rate });
        // a pause is scheduled by the room: we play on until it comes
        if (type === "pause" && !roomPaused && !startToCome && S.conn === "connected") {
            const seq = S.rs && S.rs.seq;
            note("playing on until the room's pause, to stop together");
            setTimeout(() => {
                if (!S.rs || S.rs.seq !== seq || S.rs.paused) return;
                note("the room's pause didn't come within 1.5 s: paused here");
                S.rs = { ...S.rs, paused: true, pos: expectedPos(Clock.mono()), at: Clock.mono() };
                enforce(false);
            }, 1500);
            return { held: false, runOn: !v.paused };
        }
        if (type === "seek") positionedSeq = null; // a skip moves the room: everyone is placed again
        S.rs = { paused: type === "pause" ? true : type === "play" ? false : roomPaused, pos, at: now, rate, seq: (S.rs && S.rs.seq) || 0 };
        const others = ((S.room && S.room.members) || []).some((m) => m.id !== S.you);
        // a play starts at the room's scheduled moment: wait for it
        if (type === "play" && S.conn === "connected") { S.rs.paused = true; S.rs.starting = true; note("waiting for the room's start, to start together"); }
        // a skip holds until all have loaded (alone: until you have); in a room that doesn't wait, only briefly
        if (type === "seek" && !roomPaused) { S.rs.paused = true; S.rs.hold = true; S.rs.skip = true; if (roomWait() === "off" && others) S.rs.brief = true; }
        if (!o.viaStremio) enforce(false);
        return { held: type === "play" && !!S.rs.paused, runOn: false };
    }

    // whose loading the room waits for: "everyone", "host" or "off" (only a moment, for whoever pressed)
    const roomWait = () => (inRoom() && S.room && S.room.wait) || "off";
    // loaded and in place for the room's current state
    function inPlaceFor(v, now) {
        const roomPaused = !!S.rs && S.rs.paused && !(S.rs.at > now);
        if (!v || !S.rs || !sameMedia() || !clockTrusted() || betweenStreams(v) || atEnd(v) || !!v.paused !== roomPaused || noticeVideo(v) === true) return false;
        const off = posOf(v) - expectedPos(now);
        // since the room last moved: behind by what it allows, we catch up; ahead, we ease back (further ahead is seeked once playing)
        if (Math.abs(off) > 1.0 && !(carried() && (off < 0 ? -off <= owedLimit() : off <= (roomPaused ? aheadPaused() : Math.max(1.0, catchupAt() + 2))))) return false;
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
        const notice = inRoom() && v && key ? noticeVideo(v) : false;
        if (notice === true && !vis.notice) {
            vis.notice = true;
            note("the stream played the addon's notice video, not the title's file → the room isn't told");
            // not the room's: a start held for the room goes back to Stremio's own
            if (load && load.key === key && load.holdStart) { load.holdStart = false; if (v.paused) stremioCommand("paused", false); }
            toast("This stream played your addon's notice video instead of the file (still downloading on your debrid service, or an error). The room isn't told. Open the stream again once the file is ready.", true);
        }
        if (!inRoom() || !S.room || !v || !sameMedia() || notice === true) { catchupOff(); holdCatch = false; jumpCatch = false; }
        syncController();
        syncHandover();
        if (isPlayer() && !ctl && inRoom() && !noCtlNoted && Date.now() - (currentVisit().since || 0) > 3000) { noCtlNoted = true; note("Stremio's player controller not found: your play, pause and seeks won't reach the room"); }
        if (ctl) noCtlNoted = false;
        syncLockStyle();
        if (!inRoom() || !S.room) { syncWaitCard(); if (v) last = { time: v.currentTime, paused: v.paused, wall: now }; return; }
        if (v) hook(v);
        // how long this stream took to open, for loading ahead next time
        if (v && load && load.key === key && !load.timed && stremioLoaded() === true && readyOf(v) >= 3) {
            load.timed = true;
            const ms = Clock.mono() - load.t0;
            if (ms > 0 && ms < 60000) loadTimes.add("open", ms);
        }

        // a host's new title is announced once it has started where Stremio put it, with its file's fingerprints
        if (v && key && isHost() && !vis.joined && !vis.settled) {
            if ((notice === false || (notice === null && now > vis.since + 5000)) && hostStartReady(v, vis) && mySrc.key === key && mySrc.prints) {
                vis.settled = true; sentKey = key;
                note("your new title started at", fmt(v.currentTime || 0), v.paused ? "(paused)" : "(playing)", "→ the room starts from there");
                const media = { key, title: mediaTitle(), src: mySrc.prints };
                titleSent = media.title;
                sentSrc = media.src.join();
                const held = !!(load && load.key === key && load.holdStart);
                send({ t: "media", ...media, pos: v.currentTime || 0, paused: held ? false : !!v.paused, at: rt });
                // adopt it now so the old room state isn't applied
                S.rs = { paused: !!v.paused, pos: v.currentTime || 0, at: rt, rate: 1, seq: (S.rs && S.rs.seq) || 0 };
                if (held) { S.rs.paused = true; S.rs.hold = true; }
                if (S.room) S.room.media = media;
                last = null;
            }
        } else if (v && key && sentKey !== key && (stremioLoaded() !== null ? stremioLoaded() : v.duration > 0 || now > vis.since + 1500) && (notice === false || (notice === null && now > vis.since + 5000))) {
            sentKey = key; titleSent = mediaTitle();
            send({ t: "media", key, title: titleSent, pos: v.currentTime || 0, paused: !!v.paused, at: rt });
        } else if (!key && sentKey !== "") {
            // left the player: send a status right away
            sentKey = "";
            lastStatus = 0;
        }
        // the title's name once Stremio has it: a title can start before its details load
        const rmT = S.room && S.room.media, name = mediaTitle();
        if (isHost() && rmT && key && rmT.key === key && sentKey === key && name && name !== rmT.title && name !== titleSent) {
            titleSent = name;
            note("the title's name is known now → sent to the room");
            send({ t: "media", key, title: name, src: rmT.src || [], pos: v ? v.currentTime || 0 : 0, paused: v ? !!v.paused : true, at: rt });
        }

        // a player we can't control: say so, as soon as Stremio says which it picked, or once none has shown up
        const cantDrive = !!key && stremioCantDrive();
        if (key && warnedKey !== key && (cantDrive || (!v && now > vis.since + 6500))) {
            warnedKey = key;
            toast("StremioSync can't control this player. Use Stremio's built-in player or the built-in mpv, then reopen the stream.", true);
        }
        if (v && !cantDrive) warnedKey = null;

        let unloaded = false;
        if (v && sameMedia() && S.rs) {
            if (hostStarting()) {
            } else if (betweenStreams(v) || notice === true) {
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
        if (carryVolume) restoreVolume();
        if (v && !unloaded) noteVolume();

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
        const cantPlayNow = !!key && key === rk2 && stremioFailed();
        if (cantPlayNow !== lastCantPlay) { lastCantPlay = cantPlayNow; lastStatus = 0; if (cantPlayNow) note("Stremio's player can't play your stream of the room's title: the room won't wait for you"); }
        // we open what the host plays, so a new title waits for us (not one without a page to open)
        const followNow = settings.autoFollow && !isHost() && !(rk2 && !titlePage(rk2));
        if (followNow !== lastFollow) { lastFollow = followNow; lastStatus = 0; }
        // an addon installed since: the title can be opened after all
        if (cantNow && cantOpen.byAddons && Date.now() - cantOpen.checked > 5000) {
            const c = cantOpen; c.checked = Date.now();
            addonsKnow(c.key).then((known) => { if (known && cantOpen === c) { cantOpen = null; note("one of your addons can open the room's title now"); lastStatus = 0; lastView = ""; render(); } });
        }
        syncWaitCard();
        if (!pace) paintPace();
        // status every second (2 s on Nostr), with a clock check
        if (rt - lastStatus >= (viaNostr() ? 2000 : 1000)) {
            lastStatus = rt;
            const hosting = !!(nl && nl.hosting());
            send({
                t: "status", key, inPlayer: !!key && notice !== true, paused: v ? !!v.paused : true,
                buf: !!v && (readyOf(v) < 3 || notice === true),
                pos: v ? posOf(v) : 0, at: rt, c: clockCheck(), d: hosting ? 0 : clock.oneWay() ?? DEFAULT_DELAY, sl: v ? lagOf(v) : 0, pl: v ? startLagMax(v) : 0, hl: v ? stopLagOf(v) : 0,
                dur: v && notice !== true && v.duration > 0 && isFinite(v.duration) ? v.duration : 0,
                rdy: inPlace ? S.rs.seq : undefined,
                pick: pickingNow,
                cant: cantNow ? "open" : cantPlayNow ? "play" : undefined,
                follow: followNow || undefined,
            });
        }
    }
    setInterval(tick, 250);
    // page type only: player addresses carry stream links
    const pageName = () => (location.hash.split("?")[0].split("/")[1] || "home");
    window.addEventListener("hashchange", () => { note("page:", pageName(), mediaKey() || ""); setTimeout(tick, 50); });

