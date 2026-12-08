    // --- built-in mpv shell channel
    let ourShellMessage = false;
    function noteShellOut(data) {
        if (!mpvShell) return;
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return; }
        if (msg && msg.type === 6 && Array.isArray(msg.args)) mpvShell.noteOut(msg.args[0], msg.args[1]);
    }
    function rewriteShellMessage(data) {
        let msg;
        try { msg = typeof data === "string" ? JSON.parse(data) : data; } catch (e) { return data; }
        if (!msg || msg.type !== 6 || !Array.isArray(msg.args)) return data;
        if (inStremioCommand || ourCommand || !ctlActive()) return data;
        const [action, payload] = msg.args;
        const seekTo = action === "mpv-command" && Array.isArray(payload) && payload[0] === "seek" && /absolute/.test(String(payload[2] || "")) ? Number(payload[1])
            : action === "mpv-set-prop" && Array.isArray(payload) && payload[0] === "time-pos" ? Number(payload[1]) : NaN;
        if (isFinite(seekTo)) return otherPluginSeek(seekTo) ? data : null;
        return data;
    }
