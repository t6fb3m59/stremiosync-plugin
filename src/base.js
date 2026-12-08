    "use strict";
    if (window.__stremioSync) return; // already loaded
    window.__stremioSync = true;

    const STORE_KEY = "stremiosync:v1";
    const PROTO = 2;
    const log = (...a) => console.log("[StremioSync]", ...a);
    const timeline = [];
    const note = (...a) => { timeline.push(new Date().toISOString().slice(11, 23) + " " + a.join(" ")); if (timeline.length > 60) timeline.shift(); };

