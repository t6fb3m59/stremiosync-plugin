    // --- sync engine
    let lastSeekFix = 0, last = null;
    // the room state this player was put in place for; after that, gaps are caught up rather than seeked
    let positionedSeq = null, rdySent = null, lastPicking = false, lastCantPlay = false;
    let curKey = "", sentKey = null, titleSent = "", warnedKey = null, lastStatus = 0;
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
    // not loaded while Stremio's player says this title's stream isn't: what the player had before doesn't count
    const readyOf = (v) => !v || stremioLoaded() === false ? 0 : mpvSays(v) ? mpvShell.readyState : typeof v.readyState === "number" ? v.readyState : 4;
    const seekingOf = (v) => !!v && (!!v.seeking || (mpvSays(v) && mpvShell.seeking));
    const betweenStreams = (v) => !!v && (stremioLoaded() === false || (typeof HTMLMediaElement !== "undefined" && v instanceof HTMLMediaElement &&
        v.id !== BRIDGE && (!v.currentSrc || v.readyState === 0)));
    // Stremio's player says when the title ended; without it, the bridge says ended for any end of a file: only mpv's "eof" is
    function atEnd(v) {
        if (!v) return false;
        const said = stremioEnded(v);
        if (said !== null) return said;
        return (v.ended === true && !(v.id === BRIDGE && mpvShell && mpvShell.endReason !== "eof")) ||
            (v.paused && v.duration > 0 && isFinite(v.duration) && (v.currentTime || 0) >= v.duration - 0.5);
    }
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
    // whether any of your addons can show this title, as Stremio decides for its title page; null when it can't be told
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
    // play: pick the room's file whatever the setting says (Play room's version)
    function openTitle(key, play) {
        const page = titlePage(key);
        if (!page || opening === key) return; // one at a time: a second would pull you off what the first opened
        opening = key;
        addonsKnow(key).then((known) => {
            opening = null;
            if (!S.room || !S.room.media || S.room.media.key !== key || mediaKey() === key) return; // moved on, or already there
            if (known === false) titleUnknown(key, true);
            else goOpenTitle(key, page, play);
        });
    }
    function goOpenTitle(key, page, play) {
        const auto = play || settings.autoSource;
        if (S.open) toggle();
        noteVolume();
        if (lastVolume) carryVolume = { ...lastVolume, key, until: Date.now() + 120000 };
        pick = auto ? { key, since: Date.now(), firstLinkAt: 0, done: false } : null;
        arrivedFromRoom = { key, at: Date.now() };
        goToTitle(key, page);
        const name = (S.room && S.room.media && S.room.media.title) || "the room's title";
        if (auto) showCover(key, name);
        else toast("Opening " + name + ": pick a source (the room's file is marked)");
    }

    // the cover hides the title page while we look for the host's file; lifted on play, no match, 20 s, Escape or leaving
    let cover = null;
    function showCover(key, name) {
        if (!uiBuilt) return;
        // moved out of the player, which is about to go
        if (hostEl.parentNode !== document.documentElement) document.documentElement.appendChild(hostEl);
        const el = root.getElementById("cover");
        el.querySelector(".cover-title").textContent = name;
        el.querySelector(".cover-sub").textContent = "Finding the room's file in your sources…";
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
        if (isPlayer()) return hideCover("the room's file is playing");
        if (!(h === "#/" || h === "" || onTitlePage(cover.key))) return hideCover("you went elsewhere");
        if (!pick || pick.key !== cover.key) return hideCover("the room moved on");
        if (Date.now() - cover.since > 20000) { pick.done = true; toast("Your addons are taking long: pick a source to watch along"); return hideCover("addons too slow"); }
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
            appliedRate = null; askedRate = null;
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
        const L = loadOf(vis) && !load.controlled && load.at >= (S.sessionAt || 0) ? load : null;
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
    // a new web player starts at full volume: carry Stremio's volume over when we open the room's title
    let lastVolume = null, carryVolume = null;
    function noteVolume() {
        if (carryVolume || !inRoom() || !volumeNow || stremioLoaded() !== true) return;
        lastVolume = { ...volumeNow };
    }
    // once Stremio has loaded the title, through Stremio, so its volume control agrees
    function restoreVolume() {
        const c = carryVolume;
        if (!c) return;
        if (Date.now() > c.until) { carryVolume = null; return; }
        if (mediaKey() !== c.key || stremioLoaded() !== true) return;
        carryVolume = null;
        if (volumeNow && volumeNow.volume === c.volume && volumeNow.muted === c.muted) return;
        // a new volume unmutes
        if (!stremioCommand("volume", c.volume)) return;
        if (c.muted) stremioCommand("muted", true);
        if (volumeNow) note("kept your volume at " + c.volume + "%" + (c.muted ? ", muted" : "") + " (a new player opened for the room's title)");
    }
    // web player: position from the shown frame, which is more precise than currentTime
    const frames = new WeakMap();
    function watchFrames(v) {
        if (frames.has(v) || typeof v.requestVideoFrameCallback !== "function") return;
        frames.set(v, null);
        const onFrame = (now, md) => {
            frames.set(v, { media: md.mediaTime, at: typeof md.presentationTime === "number" ? md.presentationTime : now, moving: !v.paused && !v.seeking });
            try { v.requestVideoFrameCallback(onFrame); } catch (e) { /* gone */ }
        };
        try { v.requestVideoFrameCallback(onFrame); } catch (e) { /* not supported */ }
    }
    // players that report positions in steps (the mpv stand-in): extrapolate from the last report
    const reported = new WeakMap();
    function noteReport(v) {
        try {
            // a start counts from the first new position: told to play, the player takes a moment to move
            const t = v.currentTime || 0, r = reported.get(v), going = !v.paused && !seekingOf(v) && readyOf(v) >= 3;
            if (!r || t !== r.t || (r.moving && !going)) reported.set(v, { t, at: performance.now(), moving: going });
        } catch (e) { /* ignore */ }
    }
    // Stremio Enhanced's mpv bridge reports its position in steps, and not at all once paused: ask mpv itself
    // (the page's API: the one handed to plugins has no getProperty)
    const mpvAPI = () => { const a = window.StremioEnhancedAPI; return a && typeof a.getProperty === "function" ? a : null; };
    let mpvPos = null;
    function mpvTime(v) {
        const api = v.id === BRIDGE ? mpvAPI() : null;
        if (!api) return null;
        const now = performance.now(), seeking = seekingOf(v), playing = !v.paused && !seeking && readyOf(v) >= 3;
        const state = (v.paused ? "p" : "") + (seeking ? "s" : "") + (playing ? "r" : "");
        if (!mpvPos || mpvPos.v !== v || mpvPos.state !== state || now - mpvPos.at > (playing ? 50 : 250)) {
            let t = NaN;
            try { t = Number(api.getProperty("time-pos")); } catch (e) { /* no mpv */ }
            mpvPos = Number.isFinite(t) ? { v, t, at: now, playing, state } : null;
            if (!mpvPos) return null;
        }
        return mpvPos.playing ? mpvPos.t + (now - mpvPos.at) / 1000 * realRate(v) : mpvPos.t;
    }
    function posOf(v) {
        const m = mpvTime(v);
        if (m !== null) return m;
        const f = frames.get(v);
        if (f && f.moving && !v.paused && !v.seeking) {
            const age = performance.now() - f.at;
            if (age >= 0 && age < 250) return f.media + age / 1000 * (realRate(v));
        }
        noteReport(v);
        const t = v.currentTime || 0, r = reported.get(v);
        if (r && r.moving && r.t === t) {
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
        for (const n of ["seeked", "loadeddata"]) v.addEventListener(n, () => loaded.add(v));
        v.addEventListener("playing", () => loaded.delete(v));
        if (v.paused) loaded.add(v);
        v.addEventListener("waiting", () => { loadingAt = Clock.mono(); });
        // no frame callbacks: sample every animation frame instead
        if (v.id === BRIDGE || typeof v.requestVideoFrameCallback !== "function") {
            const sample = () => { if (!v.isConnected) return; noteReport(v); requestAnimationFrame(sample); };
            requestAnimationFrame(sample);
        }
        guardRate(v);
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
        if (shouldPause && !v.paused) stopProbe = { v, t0: Clock.mono(), p0: posOf(v), r: realRate(v) || 1 };
        if (stremioCommand("paused", !!shouldPause)) return;
        try {
            if (shouldPause) v.pause();
            else { const p = v.play(); if (p && p.catch) p.catch(() => { }); }
        } catch (e) { /* ignore */ }
    }
    function applySeek(v, pos) {
        note("seeking your player", fmt(v.currentTime || 0), "→", fmt(pos), "(room position)");
        pending.pos = Math.max(0, pos); pending.posAt = Date.now();
        lastSeekFix = Clock.mono();
        positionedSeq = S.rs ? S.rs.seq : null;
        if (stremioCommand("time", Math.round(Math.max(0, pos) * 1000))) return; // ms
        ourTimeWrite = true;
        try { v.currentTime = Math.max(0, pos); } catch (e) { /* ignore */ } finally { ourTimeWrite = false; }
    }

    let still = null; // where the player last moved
    function enforce(fromServer) {
        const v = getVideo();
        if (!v || !S.rs || !inRoom() || !sameMedia()) return;
        currentVisit();
        if (hostStarting()) return;
        if (!clockTrusted()) { catchupOff(); return; } // offline there's no room to catch up with
        if (betweenStreams(v) || atEnd(v)) return;
        const now = Clock.mono();
        const exp = expectedPos(now);
        if (pastEnd(v, exp)) return;
        // the room waits for us: play on (faster) up to its position
        if (catchingUp()) { catchUpTo(v, S.rs.pos); return; }
        catchupHalted = false;
        if (earlyStart(v, now, exp)) return;
        noteFrame(v, now);
        checkLag(v, now);
        checkStartLag(v, now);
        checkStopLag(v, now);
        // the room pauses: we stop on its frame at its moment (in place, up to 0.5 s either side), sent early by our stop time
        if (S.rs.paused && !v.paused) {
            const left = stopMoment(v, now) - stopLagOf(v) - now;
            if (left > 20) { awaitStop(v, now, now + left); return; }
        }
        // a speed change isn't a start
        if (!S.rs.paused && startedSeq !== S.rs.seq && !(S.rs.prev > 0)) {
            const startAt = S.rs.at + (v.paused ? startShift(v) - startLagOf(v) : 0);
            if (startAt > now + 2) { awaitStart(v, now, startAt); return; }
            startedSeq = S.rs.seq;
            if (v.paused) startProbe = { v, k: startKind(v), t0: now, p0: posOf(v) };
        }
        if (v.paused !== !!S.rs.paused) applyPlay(v, !!S.rs.paused);
        // a seek to this spot is already on its way (the player still shows where it was)
        const onItsWay = pending.pos !== null && Date.now() - pending.posAt < 5000, seekUnderway = onItsWay && Math.abs(pending.pos - exp) < 1;
        // or to another one: the room's old spot, when your skip and its last message crossed. It only looks in place
        const leaving = onItsWay && Math.abs(pending.pos - exp) > 5 && Math.abs(posOf(v) - exp) < 1;
        const drift = seekUnderway ? 0 : (leaving ? pending.pos : posOf(v)) - exp;
        const buffering = !v.paused && readyOf(v) < 3;
        // in place since the room last moved: a paused player keeps its own frame, and catches up once playing. Too far
        // ahead (the pause reached us late) it goes back: easing back at 0.9x would take ages
        const bigLimit = S.rs.paused ? (!carried() ? pausedLimit(v) : drift > 0 ? aheadPaused() : maxDiffNow() ? Infinity : jumpLimit()) : positionedSeq === S.rs.seq ? Math.max(1.0, catchupAt() + 2) : 1.0;
        const base = paceNow(v, now);
        // says it's playing but stands still: a seek may get it going, speeding up doesn't
        const at = v.currentTime || 0;
        if (!still || still.v !== v || v.paused || S.rs.paused || readyOf(v) < 3 || seekingOf(v) || Math.abs(at - still.at) > 0.05) still = { v, at, since: now };
        else if (now - still.since > 5000 && now - lastSeekFix > 10000) { note("your player stands still: seeking to the room"); applySeek(v, exp); catchupOff(); return; }
        // behind only because of loading at this spot: catch up instead of seeking again
        const loadingGap = !S.rs.paused && positionedSeq === S.rs.seq && drift < 0 && -drift <= jumpLimit();
        // too far behind: the room is about to wait for us
        const roomWaitsForMe = !S.rs.paused && positionedSeq === S.rs.seq && drift < 0 && maxDiffNow() > 0 && -drift > maxDiffNow() && !((S.room && S.room.excused) || []).includes(S.you);
        if (roomWaitsForMe) { catchup(v, drift, now, base); return; }
        if (Math.abs(drift) > bigLimit && !loadingGap && (fromServer || now - lastSeekFix > 2500) && !(buffering && !fromServer)) {
            applySeek(v, S.rs.paused ? S.rs.pos : exp); // a pause still to come: to where it will be
            catchupOff(v);
        } else {
            if (Math.abs(drift) <= bigLimit && !seekUnderway) positionedSeq = S.rs.seq;
            if (S.rs.paused || !buffering) catchup(v, S.rs.paused ? 0 : drift, now, base); // loading isn't back in step
        }
        // the room's pace, unless catch-up is adjusting the speed
        const pace = paceNow(v, now);
        if (pace !== S.rs.rate) awaitRate(v, now);
        if (!nudged && Math.abs(realRate(v) - pace) > 0.001) roomRate(v, pace, now);
    }

    // loaded ahead of the playing room: paused until the room reaches us, then started on time. Once the room has
    // passed us (the load took longer) or moved, we play and catch up as usual
    let earlyTimer = null;
    function earlyStart(v, now, exp) {
        const L = loadOf(currentVisit()), e = L && L.early;
        if (!e || e.done) return false;
        const gap = posOf(v) - exp;
        if (S.rs.seq !== e.seq || S.rs.paused || !v.paused || gap <= 0.05) {
            e.done = true;
            note("loading ahead: " + (S.rs.seq !== e.seq ? "the room moved" : S.rs.paused ? "the room paused" : !v.paused ? "the player started by itself" : "loaded " + (0.05 - gap).toFixed(2) + " s too late") + ", placed with the room instead");
            return false;
        }
        if (readyOf(v) < 3 || seekingOf(v)) return true;
        const at = now + gap / (S.rs.rate || 1) * 1000 - startLagOf(v);
        if (earlyTimer && Math.abs(earlyTimer.at - at) < 20) return true;
        if (earlyTimer) clearTimeout(earlyTimer.id);
        earlyTimer = { at, id: setTimeout(() => {
            earlyTimer = null;
            if (e.done || !S.rs || S.rs.seq !== e.seq || S.rs.paused) return;
            e.done = true;
            const p = getVideo();
            if (p && p.paused) { positionedSeq = S.rs.seq; startedSeq = S.rs.seq; startProbe = { v: p, k: startKind(p), t0: Clock.mono(), p0: posOf(p) }; applyPlay(p, false); note("the room reached where we loaded: started with it"); }
            enforce(false);
        }, Math.max(0, at - now)) };
        return true;
    }
    // how far off a paused player may be: 0.4 s (a seek can make a browser player reload); mpv seeks paused cheaply,
    // and its loads start at whole seconds, so it's put exactly in place
    const pausedLimit = (v) => v.id === BRIDGE || v === mpvShell ? 0.1 : 0.4;
    // scheduled start: hold paused at the start and play at the agreed moment
    let startTimer = null, startedSeq = null;
    function awaitStart(v, now, at) {
        if (!v.paused) applyPlay(v, true);
        if (!carried() && Math.abs(posOf(v) - S.rs.pos) > pausedLimit(v)) applySeek(v, S.rs.pos);
        const seq = S.rs.seq;
        if (startTimer && startTimer.seq === seq && Math.abs(startTimer.at - at) < 20) return;
        const off = at + startLagOf(v) - S.rs.at;
        if (Math.abs(off) >= 20) note("starting", (Math.abs(off) / 1000).toFixed(2), "s", off > 0 ? "after" : "before", "the room, to close our gap");
        if (startTimer) clearTimeout(startTimer.id);
        startTimer = { seq, at, id: setTimeout(() => {
            startTimer = null;
            if (!S.rs || S.rs.paused || S.rs.seq !== seq) return;
            startedSeq = seq;
            const p = getVideo();
            if (p && p.paused) { const k = startKind(p); applyPlay(p, false); startProbe = { v: p, k, t0: Clock.mono(), p0: posOf(p) }; note("started together with the room"); }
            enforce(false);
        }, Math.max(0, at - now)) };
    }

    // a learned delay per kind of player: the median of its last 5 measurements, so one odd start or stop doesn't move it
    function learned(key) {
        let m = {};
        try { m = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { /* none yet */ }
        const of = (k) => [].concat(m[k] === undefined ? [] : m[k]).filter((n) => typeof n === "number" && isFinite(n) && n >= 0);
        return {
            get(k, def) {
                const a = of(k).sort((x, y) => x - y), h = a.length >> 1;
                return !a.length ? def : Math.round(a.length % 2 ? a[h] : (a[h - 1] + a[h]) / 2);
            },
            // the slowest of the last 5
            max: (k, def) => (of(k).length ? Math.max(...of(k)) : def),
            // the largest median of any kind
            peak(def) { const all = Object.keys(m).map((k) => this.get(k, 0)); return all.length ? Math.max(...all) : def; },
            add(k, n) {
                m[k] = of(k).slice(-4).concat([Math.round(n)]);
                try { localStorage.setItem(key, JSON.stringify(m)); } catch (e) { /* ignore */ }
            },
        };
    }
    // what makes any of the measurements below useless
    const spoiledBy = (p, v, now, limit) => p.v !== v ? "the player was replaced" : seekingOf(v) ? "it was skipping" : loadingAt >= p.t0 ? "it was loading" : now - p.t0 > limit ? "it never settled" : "";
    const oddTime = (ms) => ms < 0 ? "the player reported an old position" : "it took " + Math.round(ms) + " ms";
    const notMeasured = (what, why) => note("this " + what + " wasn't measured: " + why);
    // how late this player starts moving after it's told to play: starts are sent that much early
    const startLags = learned("stremiosync-start-lag");
    let startProbe = null;
    // starts right after a load (a skip, a new title) take longer than starts from a pause: learned apart
    const loaded = new WeakSet();
    const startKind = (v) => lagKind(v) + (loaded.has(v) ? ":load" : "");
    const startLagOf = (v, k = startKind(v)) => startLags.get(k, 0);
    // the room's lead has to cover either
    const startLagMax = (v) => Math.max(startLagOf(v, lagKind(v)), startLagOf(v, lagKind(v) + ":load"));
    function checkStartLag(v, now) {
        const p = startProbe;
        if (!p) return;
        // the mpv bridge says it plays a moment after it's told to
        if (v.paused && now - p.t0 < 1000) return;
        const spoiled = spoiledBy(p, v, now, 5000) || (v.paused ? "it paused" : nudged ? "it was catching up" : "");
        if (spoiled) { startProbe = null; notMeasured("start", spoiled); return; }
        if (now - p.t0 < 1000 || readyOf(v) < 3) return;
        startProbe = null;
        // any jump since (a stall, a seek, a hiccup) spoils it; the first move is the start itself (the web player
        // resumes a few frames on from its paused time), so it's part of the measurement
        const r = realRate(v) || 1, pts = trail.filter((x) => x.v === v && x.t >= p.t0).concat([frameNow(v, now)]);
        let started = false;
        for (let i = 1; i < pts.length; i++) {
            const moved = pts[i].p - pts[i - 1].p, span = pts[i].t - pts[i - 1].t;
            if (!pts[i].ok || moved < -0.02 || (started && moved > span / 1000 * r * 1.05 + 0.03)) { notMeasured("start", "it jumped"); return; }
            if (moved > 0) started = true;
        }
        const raw = (now - p.t0) - (posOf(v) - p.p0) / r * 1000;
        if (!(raw > -50 && raw < 1000)) { notMeasured("start", oddTime(raw)); return; }
        // under 0 is measurement noise
        const lag = Math.max(0, raw), k = p.k;
        startLags.add(k, lag);
        const next = startLagOf(v, k);
        note("starts", k.endsWith(":load") ? "after a load" : "from a pause", "take", Math.round(lag), "ms to reach this player: sent", next, "ms early from now on");
    }

    // how far this player runs on after it's told to stop: timed stops are sent that much early
    const stopLags = learned("stremiosync-stop-lag");
    let stopProbe = null;
    const stopLagOf = (v) => stopLags.get(lagKind(v), 0);
    function checkStopLag(v, now) {
        const p = stopProbe;
        if (!p) return;
        const spoiled = spoiledBy(p, v, now, 3000);
        if (spoiled) { stopProbe = null; notMeasured("stop", spoiled); return; }
        if (!v.paused) return;
        // stopped once two frames 150 ms apart show the same position
        const pts = trail.filter((x) => x.v === v && x.t >= p.t0).concat([frameNow(v, now)]);
        const last = pts[pts.length - 1], prev = [...pts].reverse().find((x) => last.t - x.t >= 150);
        if (!prev || Math.abs(last.p - prev.p) > 0.005) return;
        stopProbe = null;
        const raw = (last.p - p.p0) / p.r * 1000;
        if (!(raw > -20 && raw < 1000)) { notMeasured("stop", oddTime(raw)); return; }
        const lag = Math.max(0, raw);
        stopLags.add(lagKind(v), lag);
        const next = stopLagOf(v);
        note("stops take", Math.round(lag), "ms to reach this player: sent", next, "ms early from now on");
    }

    // our recent frames, to tell a clean measurement from one a jump spoiled
    let trail = [];
    const frameNow = (v, now) => ({ v, t: now, p: posOf(v), play: !v.paused, ok: !seekingOf(v) && readyOf(v) >= 3 });
    function noteFrame(v, now) {
        if (trail.length && trail[trail.length - 1].v !== v) trail = [];
        trail.push(frameNow(v, now));
        while (trail.length > 2 && now - trail[0].t > 3000) trail.shift();
    }
    // when to stop for the room's pause: at its moment, or, in place, when we reach its frame (within 0.5 s of it)
    const SHIFT_LIMIT = 0.5;
    let stopTimer = null;
    function stopMoment(v, now) {
        if (!carried()) return S.rs.at;
        const reach = now + (S.rs.pos - posOf(v)) / (realRate(v) || 1) * 1000, shift = SHIFT_LIMIT * 1000 / (S.rs.rate || 1);
        return Math.max(S.rs.at - shift, Math.min(S.rs.at + shift, reach));
    }
    function awaitStop(v, now, at) {
        const seq = S.rs.seq;
        if (stopTimer && stopTimer.seq === seq && Math.abs(stopTimer.at - at) < 20) return;
        const off = at + stopLagOf(v) - S.rs.at;
        if ((!stopTimer || stopTimer.seq !== seq) && Math.abs(off) >= 20) note("stopping", (Math.abs(off) / 1000).toFixed(2), "s", off > 0 ? "after" : "before", "the room, to close our gap");
        if (stopTimer) clearTimeout(stopTimer.id);
        stopTimer = { seq, at, id: setTimeout(() => { stopTimer = null; enforce(false); }, Math.max(0, at - now)) };
    }
    // at a start, a gap is closed by starting up to 0.5 s later (ahead) or earlier (behind, from when the play reaches us)
    function startShift(v) {
        if (!carried()) return 0;
        const gap = posOf(v) - S.rs.pos;
        // under 0.05 s is within a frame or two
        if (Math.abs(gap) < 0.05) return 0;
        return Math.max(-SHIFT_LIMIT, Math.min(SHIFT_LIMIT, gap)) / (S.rs.rate || 1) * 1000;
    }

    // a speed change is scheduled like a start: the old speed until then, sent early by the time this player takes to change
    const LAG_KEY = "stremiosync-rate-lag";
    // until this player has been measured: what Stremio Enhanced's mpv and the web player typically take
    const LAG_START = { mpv: 250, web: 75 };
    const rateLags = learned(LAG_KEY);
    let loadingAt = 0;
    const lagKind = (v) => (v.id === BRIDGE ? "mpv" : "web");
    const lagOf = (v) => rateLags.get(lagKind(v), LAG_START[lagKind(v)]);
    const paceNow = (v, now) => (S.rs.prev > 0 && now < S.rs.at - lagOf(v) ? S.rs.prev : S.rs.rate || 1);
    let rateTimer = null, lagProbe = null;
    function awaitRate(v, now) {
        const seq = S.rs.seq, at = S.rs.at - lagOf(v);
        if (rateTimer && rateTimer.seq === seq) return;
        if (rateTimer) clearTimeout(rateTimer.id);
        rateTimer = { seq, id: setTimeout(() => { rateTimer = null; enforce(false); }, Math.max(0, at - now)) };
    }
    function roomRate(v, pace, now) {
        const from = realRate(v), probe = !v.paused && !seekingOf(v) && readyOf(v) >= 3 && Math.abs(pace - from) >= 0.2;
        const p0 = probe ? posOf(v) : 0;
        note("room speed", pace + "x");
        setRate(v, pace);
        lagProbe = probe ? { v, from, to: pace, t0: now, p0 } : null;
    }
    // after a speed change: from how far we got, how late the player made it
    function checkLag(v, now) {
        const p = lagProbe;
        if (!p) return;
        // loading at any moment since makes it how long the player loaded, not how late it changed speed
        const spoiled = spoiledBy(p, v, now, Infinity) || (v.paused ? "it paused" : readyOf(v) < 3 ? "it was loading" : nudged ? "it was catching up" : Math.abs(realRate(v) - p.to) > 0.001 ? "the speed changed again" : "");
        if (spoiled) { lagProbe = null; notMeasured("speed change", spoiled); return; }
        if (now - p.t0 < 1000) return;
        lagProbe = null;
        const raw = ((posOf(v) - p.p0) - (now - p.t0) / 1000 * p.to) / (p.from - p.to) * 1000;
        if (!(raw > -50 && raw < 1000)) { notMeasured("speed change", oddTime(raw)); return; }
        // the first measurement replaces the starting value
        const lag = Math.max(0, raw);
        rateLags.add(lagKind(v), lag);
        const next = lagOf(v);
        note("speed changes take", Math.round(lag), "ms to reach this player: sent", next, "ms early from now on");
    }

    const maxDiffNow = () => (inRoom() && S.room && S.room.maxDiff > 0 ? S.room.maxDiff : 0);
    // where a room state puts the room at local time t: a start stays put until then, a speed change runs at the old speed
    // a pause still to come plays until then
    const expectedAt = (rs, t) => rs.paused ? (t < rs.at ? rs.pos - (rs.at - t) / 1000 * (rs.rate || 1) : rs.pos) : t <= rs.at ? rs.pos - (rs.prev > 0 ? (rs.at - t) / 1000 * rs.prev : 0) : rs.pos + (t - rs.at) / 1000 * (rs.rate || 1);
    // only a skip or a new title moves the room: until then, a player in place keeps its own frame
    const carried = () => !!(S.rs && positionedSeq === S.rs.seq);
    const aheadPaused = () => Math.max(1.0, aheadAt());
    // how far behind a player in place may stay through pauses and plays
    const owedLimit = () => maxDiffNow() || jumpLimit();
    // a hold waits for us while we're further behind than the room allows: catch up to it
    const owesHold = () => { const v = getVideo(); return !!(v && maxDiffNow() > 0 && carried() && S.rs.pos - posOf(v) > maxDiffNow()); };
    const catchingUp = () => !!(S.rs && S.rs.hold && (S.rs.waiting || []).includes(S.you) && (S.rs.catchup || owesHold()));
    // the room still starting after a skip (its hold, whichever way Stremio reads the press) or your own play (the
    // player still paused): for you the film was playing, so a press there is a pause. Someone else's play is joined.
    const startPending = (v, type) => !!(S.rs && v && !catchingUp() && (S.rs.hold ? !!S.rs.skip
        : type === "play" && v.paused && S.rs.starting && startedSeq !== S.rs.seq));
    // paused by you while the room waits for you: only your catch-up stops
    let catchupHalted = false;
    // play on faster up to where the room waits, then stop there
    let catchStop = null;
    function catchUpTo(v, target) {
        const t = posOf(v), gap = target - t, base = S.rs.rate || 1;
        if (catchupHalted) {
            catchupOff();
            if (!v.paused) applyPlay(v, true);
            setPace(1, gap, "you paused: everyone is waiting for you");
            return;
        }
        if (gap > 0.05) {
            if (v.paused) applyPlay(v, false);
            setRate(v, base * (gap > 1.5 ? 1.25 : 1.1)); nudged = { v, base };
            catchupOn = true;
            setPace(1, gap, "everyone is waiting for you");
            // the last stretch: stop right on the room's spot
            if (gap <= 0.5 && !v.paused && readyOf(v) >= 3 && !(catchStop && catchStop.target === target)) {
                if (catchStop) clearTimeout(catchStop.id);
                catchStop = { target, id: setTimeout(() => {
                    catchStop = null;
                    const p = getVideo();
                    if (p && !p.paused && catchingUp()) { catchupOff(); applyPlay(p, true); }
                    enforce(false);
                }, Math.max(0, gap / (realRate(v) || 1) * 1000 - stopLagOf(v))) };
            }
        } else {
            if (catchStop) { clearTimeout(catchStop.id); catchStop = null; }
            catchupOff();
            if (!v.paused) applyPlay(v, true);
            if (Math.abs(t - target) > 0.4) applySeek(v, target);
        }
    }

    // catch-up after 1.5 s beyond the room's tolerance, at 1.1x (1.25x when far behind) until within 0.06 s;
    // ahead, at 0.9x until within 0.05 s
    const CATCHUP_DONE = 0.06, CATCHUP_AFTER_MS = 1500, AHEAD_DONE = 0.05;
    const catchupAt = () => (inRoom() && S.room && S.room.catchupAt > 0 ? S.room.catchupAt : myCatchupAt());
    const aheadAt = () => (inRoom() && S.room && S.room.aheadAt > 0 ? S.room.aheadAt : myAheadAt());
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
        // within the room's tolerances the player is never touched
        if (drift > 0 ? drift <= aheadAt() : a <= catchupAt()) { catchupSince = 0; if (nudged) restoreRate(); return; }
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
        try { setRate(n.v, n.base); } catch (e) { /* ignore */ }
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

