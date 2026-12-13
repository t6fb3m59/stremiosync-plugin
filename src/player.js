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
            // why the last file ended: only "eof" is the end of the title (leaving it is "stop")
            if (msg.args[0] === "mpv-event-ended") { this.endReason = String(msg.args[1].reason || ""); return; }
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
                this._seekAt = 0; this.endReason = null;
                this._pos = 0; this._at = now; this._duration = 0; this._seeking = false; this._cache = false;
                this.lastUpdate = data ? now : 0; // empty path = stopped
            } else if (name === "seeking") {
                this._pos = this.currentTime; this._at = now; // freeze, or count on from now
                this._seeking = !!data;
                if (data) { this._seekSeen = true; loadingAt = Clock.mono(); } else this._seekAt = 0;
                if (!data) this.dispatchEvent(new Event("seeked"));
            } else if (name === "paused-for-cache") {
                this._pos = this.currentTime; this._at = now;
                this._cache = !!data;
                if (data) loadingAt = Clock.mono();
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
        get ended() { return this.endReason === "eof"; }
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
            log.info("built-in mpv detected: controlling it through the shell transport");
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
        const key = parts.length >= 7 && parts[5] && parts[6] ? parts.slice(5, 8).filter(Boolean).join("/") : "";
        if (titleKey(key)) return key;
        return parts[2] ? "stream:" + fingerprint(parts[2]) : "";
    }
    // a title as Stremio's routes have it (each part percent-encoded), so it can only ever open a title page
    const titleKey = (k) => typeof k === "string" && /^[^/?#\\]+(\/[^/?#\\]+){1,2}$/.test(k) && !k.split("/").some((p) => p === "." || p === "..");
    function fingerprint(str) { // FNV-1a: can't be turned back into the stream
        let h = 0x811c9dc5;
        for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
        return h.toString(36);
    }
    // the title's page, where your own add-ons list sources
    function titlePage(key) {
        if (!titleKey(key)) return null;
        return "#/detail/" + key;
    }
    const onTitlePage = (key) => {
        const page = titlePage(key), here = location.hash.split("?")[0];
        return !!page && (here === page || here === page.replace("#/detail/", "#/metadetails/"));
    };

