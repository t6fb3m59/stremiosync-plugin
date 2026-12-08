    // --- state
    const S = {
        conn: "idle", connMsg: "", // idle | connecting | connected | reconnecting | error
        session: null, // {url, label, code, create, mode} or a Nostr session
        you: null, room: null,
        rs: null, // {paused, pos, at, rate, seq}, at in local ms
        rtt: -1,
        open: false,
        lastCode: "", lastInvite: "", // for the Join form, until Stremio closes
    };
    const isHost = () => !!(S.room && S.you && S.room.hostId === S.you);
    const canControl = () => !!S.room && (isHost() || S.room.mode === "shared");
    const inRoom = () => !!S.session && !!S.room;
    // the room's code as this plugin knows it: a server only ever has its tag
    const roomCode = () => (S.session && S.session.code) || (S.room && S.room.code) || "";

