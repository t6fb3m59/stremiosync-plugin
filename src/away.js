    // --- the host disconnected
    // a room that remembers its host waits for them. On Nostr nobody runs the room meanwhile: every player stops at the
    // same spot (the host's last beat, carried on by the silence we allow) and the room drops its title 5 minutes on.
    // A server does the same itself, in rooms only the host controls.
    let nostrAway = null; // { at, dropAt, online, joining, dropped }, local ms
    let lastHost = null; // the host as last seen, shown while they're gone
    let roomEnded = false; // the room dropped its title for want of its host (a server says so with "end")
    function hostAway(info) {
        const a = nostrAway;
        if (info.joining) { if (!a) { nostrAway = { joining: true, online: true }; render(); } return; }
        if (a && !a.joining) { if (a.online !== info.online) { a.online = info.online; render(); } checkDrop(); return; }
        const now = Clock.mono();
        const at = typeof info.lastBeat === "number" && clock.ready ? Math.min(now, clock.toLocal(info.lastBeat + Nostr.T.hostSilent)) : now;
        nostrAway = { at, dropAt: at + Nostr.T.hostGone, online: info.online };
        if (S.rs && S.room && S.room.media && S.room.media.key) {
            const { hold, brief, catchup, skip, starting, waiting, prev, ...st } = S.rs;
            S.rs = { ...st, paused: true, pos: Math.max(0, expectedAt(S.rs, at)), at, rate: S.rs.rate || 1 };
            positionedSeq = null; // our player went on past that spot meanwhile: back to it
            note("the host disconnected: the room stopped at", fmt(S.rs.pos));
            enforce(true);
        }
        render();
    }
    function hostBack() {
        if (!nostrAway) return;
        nostrAway = null;
        note("the host is back");
        render();
    }
    function checkDrop() {
        const a = nostrAway;
        if (!a || a.joining || a.dropped || Clock.mono() < a.dropAt) return;
        a.dropped = true;
        if (S.room && S.room.media && S.room.media.key) {
            S.room = { ...S.room, media: { key: "", title: "", src: [] } };
            if (S.rs) S.rs = { paused: true, pos: 0, at: Clock.mono(), rate: 1, seq: S.rs.seq };
            note("the host stayed away for 5 minutes: the room stopped its video");
        }
        render();
    }
    setInterval(checkDrop, 1000);
    // the host is gone: { dropAt: when the room's title goes (local ms), locked: playback waits for them, online: our own
    // connection works, joining: never let in }
    function awayInfo() {
        if (!S.session) return null;
        if (viaNostr()) return nostrAway && { ...nostrAway, locked: !nostrAway.dropped };
        const r = S.room;
        if (!r || typeof r.hostGone !== "number") return null;
        return { dropAt: typeof r.dropAt === "number" ? clock.toLocal(r.dropAt) : null, locked: !!r.rememberHost && r.mode === "host" && !!(r.media && r.media.key), online: true };
    }
    // nothing you press moves the room while it waits for its host
    const hostLocked = () => { const a = awayInfo(); return !!(a && a.locked && !isHost()); };
    // the countdown, where the room's title will actually go
    function awayLeft(a) {
        if (!a || a.dropped || typeof a.dropAt !== "number" || !(S.room && S.room.media && S.room.media.key)) return null;
        return Math.max(0, a.dropAt - Clock.mono());
    }
    function awayLine(a) {
        if (a.joining) return "The host disconnected. You'll join once they're back.";
        if (!a.online) return "Waiting for the room: nobody in it can be heard right now.";
        const left = awayLeft(a);
        return "The host disconnected." + (left !== null ? " The room's video ends in " + fmt(Math.ceil(left / 1000)) + " unless the host returns." : "");
    }
    function noteHost() {
        const h = ((S.room && S.room.members) || []).find((m) => m.host);
        if (h) lastHost = h;
    }
