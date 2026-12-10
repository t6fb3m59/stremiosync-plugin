    // --- built-in mpv shell channel
    let ourShellMessage = false;
    function noteShellOut(data) {
        if (!mpvShell) return;
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return; }
        if (msg && msg.type === 6 && Array.isArray(msg.args)) mpvShell.noteOut(msg.args[0], msg.args[1]);
    }
    // stremio-video's mpv player ignores autoplay: after loading a file it always says play. A start the room holds paused
    // (set by the load) applies to the next file loaded, and turns that play into a pause (mpv keeps it for the file)
    let pausedLoad = false, pausedFile = false;
    function startsPaused(on) { pausedLoad = on; pausedFile = false; }
    function rewriteShellMessage(data) {
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return data; }
        if (!msg || msg.type !== 6 || !Array.isArray(msg.args)) return data;
        const [action, payload] = msg.args;
        if (action === "mpv-command" && Array.isArray(payload) && payload[0] === "loadfile") { pausedFile = pausedLoad; pausedLoad = false; return data; }
        if (pausedFile && !inStremioCommand && !ourCommand && action === "mpv-set-prop" && Array.isArray(payload) && payload[0] === "pause" && payload[1] === false) {
            pausedFile = false;
            note("Stremio's mpv player plays every file it loads → kept paused, as the room starts it");
            const out = { ...msg, args: [action, ["pause", true]] };
            return typeof data === "string" ? JSON.stringify(out) : out;
        }
        if (inStremioCommand || ourCommand || !ctlActive()) return data;
        const seekTo = action === "mpv-command" && Array.isArray(payload) && payload[0] === "seek" && /absolute/.test(String(payload[2] || "")) ? Number(payload[1])
            : action === "mpv-set-prop" && Array.isArray(payload) && payload[0] === "time-pos" ? Number(payload[1]) : NaN;
        if (isFinite(seekTo)) return otherPluginSeek(seekTo) ? data : null;
        return data;
    }
