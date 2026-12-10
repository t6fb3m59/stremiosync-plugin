    "use strict";
    if (window.__stremioSync) return; // already loaded
    window.__stremioSync = true;

    const STORE_KEY = "stremiosync:v1";
    const PROTO = 4;
    const DEFAULT_DELAY = 60; // ms: how long the room's messages take to reach us, until measured (as the server assumes)
    // console output: errors always, the rest by the "Console log" setting
    const LOG_LEVELS = { warn: 1, info: 2, debug: 3 };
    let logLevel = 1;
    const logAt = (n, k) => (...a) => { if (n <= logLevel) console[k]("[StremioSync]", ...a); };
    const log = { error: logAt(0, "error"), warn: logAt(1, "warn"), info: logAt(2, "info"), debug: logAt(3, "debug") };
    const applyLogLevel = () => { logLevel = LOG_LEVELS[settings.logLevel] || 1; };
    // what StremioSyncDebug() shows; also in the console at the debug level
    const timeline = [];
    const note = (...a) => { timeline.push(new Date().toISOString().slice(11, 23) + " " + a.join(" ")); if (timeline.length > 60) timeline.shift(); log.debug(...a); };

