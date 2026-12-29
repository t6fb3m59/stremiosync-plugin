    // --- settings
    // your Stremio profile name until you type one (never read from the account)
    function defaultName() {
        return settings.profileName || "Guest-" + Math.floor(Math.random() * 9000 + 1000);
    }
    const settings = Object.assign({
        name: "", tab: "join", server: "",
        servers: [], // [{addr}] as typed
        passwords: {}, // server URL -> its password
        passKeys: {}, // server URL -> keys for the salt it last used
        createMode: "shared", autoFollow: true, autoSource: true, leaveOnClose: true, idleLook: "transparent", pill: null,
        toasts: true, // errors always show
        hideCode: false, // for streaming
        inviteLine: true, // a random line after the invite's link
        dock: "bars", // "bars" or "floating"
        pauseWhen: "anyone", // "anyone", "host" or "off"
        waitFor: "everyone", // "everyone", "host" or "off"
        rememberHost: false,
        roomSize: "max", floodGuard: true,
        maxDiff: "5", // seconds; "0" = off
        showGap: "always", // "always", "catchup" or "never"
        catchupAt: "0.75", // seconds
        aheadAt: "0.25", // seconds
        jumpBehind: "0", // seconds; "0" = never
        logLevel: "warn" // "warn", "info" or "debug"
    }, safeParse(localStorage.getItem(STORE_KEY)));
    applyLogLevel();
    delete settings.lastCode; // older versions kept the last room code across restarts
    // old defaults are saved for everyone: moved to the new ones once (the old value, by setting)
    const movedPrefs = {};
    if (!settings.tolerances) { if (settings.catchupAt === "1") { settings.catchupAt = "0.75"; movedPrefs.catchupAt = "1"; } settings.tolerances = 1; save(); }
    if (!settings.untrusted) {
        // the toggle before 1.3: on waited for everyone
        if (settings.waitAll === true) settings.waitFor = "everyone";
        delete settings.waitAll;
        settings.untrusted = 1; save();
    }
    // 1.3 to 1.4.4 had defaults for rooms with strangers; these are for people who know each other
    if (!settings.trusted) {
        if (settings.waitFor === "off") { settings.waitFor = "everyone"; movedPrefs.waitFor = "off"; }
        if (settings.maxDiff === "0") { settings.maxDiff = "5"; movedPrefs.maxDiff = "0"; }
        settings.trusted = 1; save();
    }
    if (settings.nameAuto === undefined) settings.nameAuto = true;
    if (!settings.name || (settings.nameAuto && settings.profileName)) settings.name = defaultName();
    if (!Array.isArray(settings.servers)) settings.servers = [];
    settings.servers = settings.servers.filter((x) => x && typeof x.addr === "string" && x.addr.trim());
    if (!settings.passwords || typeof settings.passwords !== "object") settings.passwords = {};
    if (!settings.passKeys || typeof settings.passKeys !== "object") settings.passKeys = {};
    for (const [u, k] of Object.entries(settings.passKeys)) if (!k || typeof k !== "object" || typeof k.ck !== "string") delete settings.passKeys[u];
    if (settings.server && !settings.servers.some((x) => x.addr === settings.server)) settings.servers.push({ addr: settings.server });
    // seed for the per-room keys; never leaves the plugin
    if (!/^[0-9a-f]{64}$/.test(settings.nostrSeed || "")) settings.nostrSeed = Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) => b.toString(16).padStart(2, "0")).join("");
    // only the avatar's number is shared, never a picture URL
    const AVATAR_URL = (n) => "https://www.stremio.com/images/avatars/avatar-" + n + ".png";
    // read from what Stremio shows, never from account data
    const CURRENT_AVATAR_SPOTS = [
        '[class*="trigger-avatar-"] img',
        '[class*="menu-button-container-"] img',
        '[class*="user-info-container-"] [class*="avatar-container-"] img',
        '[class*="profile-header-"] [class*="profile-avatar-"] img',
        '[class*="profile-row-selected-"] img',
    ].join(",");
    const STREMIO_PICTURE = /^https:\/\/web\.stremio\.com\/(?:[0-9a-f]{6,64}\/)?images\/(default_avatar|anonymous)\.png$/;
    function readAvatar() {
        for (const img of document.querySelectorAll(CURRENT_AVATAR_SPOTS)) {
            const src = img.getAttribute("src") || "";
            const m = /^https:\/\/www\.stremio\.com\/images\/avatars\/avatar-(\d{1,2})\.png$/.exec(src);
            if (m && +m[1] <= 11) return +m[1];
            const d = STREMIO_PICTURE.exec(src);
            if (d) return d[1] === "anonymous" ? "anonymous" : "default";
        }
        return null;
    }
    const stremioPictures = {
        default: "https://web.stremio.com/images/default_avatar.png",
        anonymous: "https://web.stremio.com/images/anonymous.png",
    };
    function readDefaultPicture() {
        for (const img of document.querySelectorAll('img[src*="/images/default_avatar.png"],img[src*="/images/anonymous.png"]')) {
            const src = img.getAttribute("src") || "", d = STREMIO_PICTURE.exec(src);
            if (d) stremioPictures[d[1] === "anonymous" ? "anonymous" : "default"] = src;
        }
    }
    function pictureFor(code) {
        if (Number.isInteger(code) && code >= 0 && code <= 11) return AVATAR_URL(code);
        return code === "anonymous" ? stremioPictures.anonymous : stremioPictures.default;
    }
    // the profile name from Stremio's menu (emails are skipped)
    const PROFILE_NAME_SPOTS = '[class*="account-row"] [class*="text-"] > [class*="title-"], [class*="user-info"] [class*="email-label"]';
    const nameSeen = { name: null, at: 0, spot: "", skipped: [] };
    function readProfileName() {
        const skipped = [];
        let found = null;
        for (const el of document.querySelectorAll(PROFILE_NAME_SPOTS)) {
            const cls = [...el.classList].find((c) => c.startsWith("title-") || c.startsWith("email-label"));
            if (!cls) continue;
            const t = (el.textContent || "").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim();
            if (!t) { skipped.push(cls + ": empty"); continue; }
            if (t.includes("@")) { skipped.push(cls + ": an email"); continue; }
            if (readAvatar() === "anonymous") { skipped.push(cls + ": signed out"); continue; }
            found = { name: [...t].slice(0, 24).join("").trim(), spot: cls };
            break;
        }
        if (found && found.name) {
            if (found.name !== nameSeen.name) note("found your profile name in Stremio's menu (" + found.spot + ")");
            Object.assign(nameSeen, found, { at: Date.now(), skipped });
            return found.name;
        }
        if (skipped.length) nameSeen.skipped = skipped;
        return null;
    }
    const myAvatar = () => (Number.isInteger(settings.avatar) || settings.avatar === "default" || settings.avatar === "anonymous" ? settings.avatar : undefined);
    function safeParse(s) { try { return JSON.parse(s) || {}; } catch (e) { return {}; } }
    function save() { try { localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* ignore */ } }
    save();

