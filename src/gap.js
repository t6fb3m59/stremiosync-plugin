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
        if (!pace) return "Your gap to the room: " + liveGap() + " (+ behind, \u2212 ahead; brought back with speed beyond " + catchupAt() + " s behind or " + aheadAt() + " s ahead)";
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

    // a skip's short hold in a room that doesn't wait isn't shown
    const shownHold = () => !!(S.rs && S.rs.hold && !S.rs.brief);
    // alone, the room's wait is for your own player: silent, and play/pause still work
    const waitLocked = () => !!(shownHold() && !catchingUp() && ((S.room && S.room.members) || []).some((m) => m.id !== S.you));
    // grey out Stremio's play button while the room waits
    let lockStyle = null;
    function syncLockStyle() {
        // a skip's wait isn't locked: a press there pauses
        const lock = ctlActive() && roomGate() && ((waitLocked() && !S.rs.skip) || hostLocked());
        if (!lockStyle) { lockStyle = document.createElement("style"); lockStyle.id = "stremiosync-lock"; }
        const css = lock ? '[class*="control-bar-buttons-container-"]>[class*="control-bar-button-"]:first-child,[class*="control-bar-button-"][title="Play"],[class*="control-bar-button-"][title="Pause"]{opacity:.35!important;cursor:not-allowed!important}' : "";
        if (lockStyle.textContent !== css) lockStyle.textContent = css;
        if (!lockStyle.isConnected) (document.head || document.documentElement).appendChild(lockStyle);
    }

