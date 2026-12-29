    // --- preferences (Stremio Enhanced's settings page, or the panel without it)
    const PREFS = [
        { key: "pauseWhen", type: "select", label: "Room: Pause when someone drops out", def: "anyone",
            options: [{ label: "Anyone", value: "anyone" }, { label: "Only the host", value: "host" }, { label: "Off", value: "off" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. Pause everyone when someone who was watching leaves the video, closes Stremio, crashes or loses their connection. People who haven't started watching yet don't count." },
        { key: "waitFor", type: "select", label: "Room: Wait for clients to load", def: "everyone",
            options: [{ label: "Everyone", value: "everyone" }, { label: "Only the host", value: "host" }, { label: "Off", value: "off" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. When the room starts a title, jumps, or plays from a pause, it waits paused until those players have loaded that point, then starts them together. Everyone: every player, and anyone opening the title while it plays; whoever is still loading after 30 s is left to catch up. Only the host: just the host's player. Off: only a moment, for whoever pressed. Players that load later start where the room is." },
        { key: "rememberHost", type: "toggle", label: "Room: Remember the host", def: false,
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. When the host leaves or disconnects, nobody else becomes host. Where nobody else can control playback (rooms without a server, and rooms where only the host controls it), the room pauses until the host is back, and after 5 minutes it stops its video. The host gets the room back by joining again with the invite. WARNING: in rooms without a server, this is only secure if it was on before anyone else joined, and stayed on. Otherwise, while the host is away, someone who was in the room earlier can show people joining for the first time a room they run instead." },
        { key: "maxDiff", type: "select", label: "Room: Max time difference", def: "5",
            options: [{ label: "Off", value: "0" }, { label: "2 seconds", value: "2" }, { label: "5 seconds", value: "5" }, { label: "10 seconds", value: "10" }, { label: "30 seconds", value: "30" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. When someone falls further behind than this, everyone else pauses where they are while that person catches up (playing a little faster), then all continue together. Small gaps are caught up without pausing. Start now or play goes on without them until they're back within it." },
        { key: "catchupAt", type: "select", label: "Room: Catch up when behind by more than", def: "0.75",
            options: [{ label: "0.5 seconds", value: "0.5" }, { label: "0.75 seconds", value: "0.75" }, { label: "1 second", value: "1" }, { label: "2 seconds", value: "2" }, { label: "3 seconds", value: "3" }, { label: "5 seconds", value: "5" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. Up to this far behind the room, players play normally; further behind (for more than a moment), a player plays a little faster until it's back in step, and your gap turns from white to colour while it does. After you click your gap to jump to the room, your player also closes smaller gaps this way." },
        { key: "aheadAt", type: "select", label: "Room: Slow down when ahead by more than", def: "0.25",
            options: [{ label: "0.1 seconds", value: "0.1" }, { label: "0.25 seconds", value: "0.25" }, { label: "0.5 seconds", value: "0.5" }, { label: "1 second", value: "1" }, { label: "2 seconds", value: "2" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. Up to this far ahead of the room, players play normally; further ahead (for more than a moment), a player plays a little slower until it's back in step, and your gap turns from white to colour while it does." },
        { key: "server", type: "input", label: "Server", def: "",
            description: "Just for you. Where new rooms go. Leave empty to meet through public Nostr relays: end-to-end encrypted, nothing to set up. Or enter your own StremioSync server (e.g. watch.example.org) or your own Nostr relays (e.g. wss://relay.example.com, several separated by commas); the plugin checks which it is. Invites always open their room wherever it is. (Normally this page shows a Servers list here instead, with a password for each server.)" },
        { key: "autoFollow", type: "toggle", label: "Open what the host plays", def: true,
            description: "Just for you. When you join a room, and when the host starts a title or the next episode, open it here too." },
        { key: "autoSource", type: "toggle", label: "Play the room's file automatically", def: true,
            description: "Just for you. On the title you open from the room, play the first of your own sources that has the room's file. Turn off to pick yourself: sources with the room's file are marked." },
        { key: "leaveOnClose", type: "toggle", label: "Leave the room when Stremio closes", def: true,
            description: "Just for you. Turn off to rejoin your last room when Stremio starts again (within 6 hours)." },
        { key: "jumpBehind", type: "select", label: "Jump ahead when behind by more than", def: "0",
            options: [{ label: "Off (always catch up)", value: "0" }, { label: "10 seconds", value: "10" }, { label: "15 seconds", value: "15" }, { label: "30 seconds", value: "30" }, { label: "60 seconds", value: "60" }],
            description: "Just for you. When your player falls behind the room (a stall, slow loading), it catches up by playing a little faster. With a limit, it jumps to the room's position instead when you're further behind than that: quicker, but it has to load there. The room moving (a skip, a new title, a pause) always moves you with it." },
        { key: "showGap", type: "select", label: "Show your gap to the room", def: "always",
            options: [{ label: "Always", value: "always" }, { label: "While catching up", value: "catchup" }, { label: "Never", value: "never" }],
            description: "Just for you. In the player, a number left of the Watch together button shows how far your player is from the room, measured (e.g. +0.2s behind, −0.1s ahead), in white; while it catches up (see Room: Catch up when behind by more than), shading from white through yellow and orange to red the further off you are." },
        { key: "toasts", type: "toggle", label: "Notifications", def: true,
            description: "Just for you. Pop-ups when others play, pause or seek. Errors always show." },
        { key: "hideCode", type: "toggle", label: "Hide the room code", def: false,
            description: "Just for you. For streaming or recording: the room code is masked, and room codes and invites typed or pasted into Join show as dots. Copy invite still works." },
        { key: "inviteLine", type: "toggle", label: "Fun line in invites", def: true,
            description: "Just for you. Copy invite adds a random line after the link, like \"Hope you brought popcorn.\" Turn off for just the text and the link." },
        { key: "dock", type: "select", label: "Watch together button", def: "bars",
            options: [{ label: "In Stremio's bars", value: "bars" }, { label: "Floating (drag to move)", value: "floating" }],
            description: "Just for you." },
        { key: "idleLook", type: "select", label: "Floating button while Stremio hides its controls", def: "transparent",
            options: [{ label: "Fade out", value: "transparent" }, { label: "Hide", value: "invisible" }],
            description: "Just for you." },
        { key: "logLevel", type: "select", label: "Console log", def: "warn",
            options: [{ label: "Problems only", value: "warn" }, { label: "What it does", value: "info" }, { label: "Everything (for troubleshooting)", value: "debug" }],
            description: "Just for you. How much StremioSync writes to the developer tools console. Errors always show. Never includes room codes, invites or passwords." },
        // advanced: details most people never need
        { key: "roomSize", type: "select", label: "Advanced room: Room size", def: "max",
            options: [{ label: "Largest allowed", value: "max" }, { label: "2 people", value: "2" }, { label: "4 people", value: "4" }, { label: "6 people", value: "6" }, { label: "8 people", value: "8" }, { label: "12 people", value: "12" }, { label: "16 people", value: "16" }],
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. The most people the room lets in. Rooms without a server take up to 24; on a server, never more than that server allows, whatever is chosen here. Making it smaller never removes anyone already in the room." },
        { key: "floodGuard", type: "toggle", label: "Advanced room: Limits against floods", def: true,
            description: "The host's choice applies to everyone in the room; yours, to rooms you host. Slows down someone trying to flood the room. Without a server: up to 10 people join at once, then 6 a minute, and anyone sending more than 20 messages a second has the rest ignored. On a server: at most 8 people from one network (an IPv6 /64 counts as one). A server that sets its own limit always applies it, whatever is chosen here." },
    ];
    const seAPI = (typeof StremioEnhancedAPI !== "undefined" && StremioEnhancedAPI && typeof StremioEnhancedAPI.registerSettings === "function") ? StremioEnhancedAPI : null;
    let prefsInPanel = !seAPI;
    function prefValue(p, v) {
        if (v === undefined || v === null) return undefined;
        if (p.type === "toggle") return v === true || v === "true";
        if (p.type === "input") return String(v).trim();
        return p.options.some((o) => o.value === v) ? v : undefined;
    }
    function applyPrefs(values) {
        let changed = false;
        const ruleBefore = roomRules();
        for (const p of PREFS) {
            const v = prefValue(p, values[p.key]);
            if (v !== undefined && settings[p.key] !== v) { settings[p.key] = v; changed = true; }
        }
        if (!changed) return;
        applyLogLevel();
        if (settings.server) addServer(settings.server);
        save();
        redrawServers();
        if (roomRules() !== ruleBefore) applyRoomRule();
        if (uiBuilt) { syncDock(); lastView = ""; render(); }
    }
    // room rules for rooms you host; changes apply right away
    const myMaxDiff = () => { const n = Number(settings.maxDiff); return isFinite(n) && n > 0 ? n : 0; };
    const myCatchupAt = () => { const n = Number(settings.catchupAt); return isFinite(n) && n > 0 ? n : 0.75; };
    const myAheadAt = () => { const n = Number(settings.aheadAt); return isFinite(n) && n > 0 ? n : 0.25; };
    const myWait = () => (/^(everyone|host|off)$/.test(settings.waitFor) ? settings.waitFor : "everyone");
    // "max": the largest a server takes; rooms without one stop at their own limit
    const mySize = () => { const n = Number(settings.roomSize); return Number.isInteger(n) && n >= 2 ? n : 10000; };
    // a new room's rules, all of them
    const newRoomRules = () => ({ pauseWhen: settings.pauseWhen, wait: myWait(), maxDiff: myMaxDiff(), catchupAt: myCatchupAt(), aheadAt: myAheadAt(), rememberHost: !!settings.rememberHost, size: mySize(), guard: settings.floodGuard !== false });
    const roomRules = () => JSON.stringify(newRoomRules());
    function applyRoomRule() {
        if (!isHost() || !inRoom() || !S.room) return;
        for (const [k, v] of Object.entries(newRoomRules())) if (S.room[k] !== v) send({ t: k, [k]: v });
    }

    async function initPrefs() {
        if (!seAPI) return;
        try {
            await seAPI.registerSettings(PREFS.map((p) => {
                const o = { key: p.key, type: p.type, label: p.label, defaultValue: p.def };
                if (p.description) o.description = p.description;
                if (p.options) o.options = p.options;
                return o;
            }));
        } catch (e) {
            // already registered after a reload
            if (!/already/i.test(String((e && e.message) || e))) { log.warn("Stremio Enhanced's settings page is unavailable, settings are in the menu instead:", e); prefsInPanel = true; lastView = ""; render(); return; }
        }
        try {
            const values = {};
            for (const p of PREFS) {
                const v = await seAPI.getSetting(p.key);
                // the settings page only shows stored values, so store the defaults
                if (v === null || v === undefined || (p.key in movedPrefs && v === movedPrefs[p.key])) await seAPI.saveSetting(p.key, settings[p.key]);
                else values[p.key] = v;
            }
            applyPrefs(values);
            if (typeof seAPI.onSettingsSaved === "function") seAPI.onSettingsSaved((all) => applyPrefs(all || {}));
        } catch (e) { log.warn("couldn't read the plugin settings:", e); }
    }

