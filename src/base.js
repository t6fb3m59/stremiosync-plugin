    "use strict";
    if (window.__stremioSync) return; // already loaded
    window.__stremioSync = true;

    const STORE_KEY = "stremiosync:v1";
    const PROTO = 5;
    const DEFAULT_DELAY = 60; // ms: how long the room's messages take to reach us, until measured (as the server assumes)
    // One log for everything: the last lines are kept for StremioSyncDebug(), and the "Console log" setting says which
    // also go to the console (errors always do). No names, room codes, invites or passwords in it.
    const LOG_LEVELS = { warn: 1, info: 2, debug: 3 };
    const LOG_LINES = 300;
    let logLevel = 1;
    const timeline = [];
    const logAt = (n, k) => (...a) => {
        const text = a.map((x) => (x instanceof Error ? x.message : x)).join(" "), last = timeline[timeline.length - 1];
        const at = new Date().toISOString().slice(11, 23);
        // the same thing again is counted, not repeated
        if (last && last.text === text) { last.times++; last.until = at; return; }
        timeline.push({ at, kind: n < 2 ? k + ": " : "", text, times: 1 });
        if (timeline.length > LOG_LINES) timeline.shift();
        if (n <= logLevel) console[k]("[StremioSync]", ...a);
    };
    const log = { error: logAt(0, "error"), warn: logAt(1, "warn"), info: logAt(2, "info"), debug: logAt(3, "debug") };
    const note = log.debug;
    const logLines = () => timeline.map((l) => l.at + " " + l.kind + l.text + (l.times > 1 ? " (" + l.times + " times, last at " + l.until + ")" : ""));
    const applyLogLevel = () => { logLevel = LOG_LEVELS[settings.logLevel] || 1; };

