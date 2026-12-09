    // --- the host's file
    // identified by torrent hash, OpenSubtitles hash, or filename + size; only HMAC fingerprints (keyed by the room code) are sent
    async function decodeStream(seg) {
        try {
            const bin = Uint8Array.from(atob(decodeURIComponentSafe(seg)), (c) => c.charCodeAt(0));
            if (typeof DecompressionStream !== "function") return null;
            const text = await new Response(new Response(bin).body.pipeThrough(new DecompressionStream("deflate"))).text();
            const st = JSON.parse(text);
            return st && typeof st === "object" ? st : null;
        } catch (e) { return null; }
    }
    function sourceSignals(st, key) {
        const out = [], bh = (st && st.behaviorHints) || {};
        const hashes = [];
        if (typeof st.infoHash === "string" && /^[0-9a-f]{40}$/i.test(st.infoHash)) hashes.push(st.infoHash);
        else if (typeof st.url === "string") {
            // 40-hex path segments (debrid links carry the torrent hash)
            let path = ""; try { path = new URL(st.url).pathname; } catch (e) { /* not a URL */ }
            const re = /(?:^|\/)([0-9a-f]{40})(?=\/|$)/gi; let m;
            while ((m = re.exec(path)) && hashes.length < 2) hashes.push(m[1]);
        }
        for (const h of hashes) out.push("torrent|" + h.toLowerCase() + "|" + key);
        if (typeof bh.videoHash === "string" && /^[0-9a-f]{16}$/i.test(bh.videoHash)) out.push("hash|" + bh.videoHash.toLowerCase());
        if (typeof bh.filename === "string" && bh.filename && Number.isFinite(bh.videoSize) && bh.videoSize > 0)
            out.push("file|" + bh.filename.toLowerCase() + "|" + Math.round(bh.videoSize));
        return out.slice(0, 4);
    }
    const printCache = new Map(), macKeys = new Map();
    function macKey(code) {
        if (!macKeys.has(code)) macKeys.set(code, crypto.subtle.importKey("raw", new TextEncoder().encode("stremiosync/source/v1|" + code.toUpperCase()),
            { name: "HMAC", hash: "SHA-256" }, false, ["sign"]));
        return macKeys.get(code);
    }
    function sourcePrints(seg, key) {
        const code = roomCode();
        if (!code || !seg || !key || !(crypto && crypto.subtle)) return Promise.resolve([]);
        const id = code + "\n" + key + "\n" + seg;
        if (!printCache.has(id)) {
            if (printCache.size > 600) printCache.clear();
            printCache.set(id, (async () => {
                const st = await decodeStream(seg);
                if (!st) return [];
                const k = await macKey(code), out = [];
                for (const sig of sourceSignals(st, key)) {
                    const mac = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(sig)));
                    out.push([...mac.slice(0, 8)].map((b) => b.toString(16).padStart(2, "0")).join(""));
                }
                return out;
            })().catch(() => []));
        }
        return printCache.get(id);
    }
    const streamSeg = (hash) => (hash.split("?")[0].split("/")[2] || "");
    const linkKey = (hash) => { const p = hash.split("?")[0].split("/"); return p.length >= 7 && p[5] && p[6] ? p.slice(5, 8).filter(Boolean).join("/") : ""; };

    let mySrc = { key: null, seg: null, code: null, prints: null }, sentSrc = "", srcSentRv = -2;
    function trackMySource() {
        if (!isPlayer() || !inRoom() || !S.room) return;
        const key = mediaKey(), seg = streamSeg(location.hash);
        if (key === mySrc.key && seg === mySrc.seg && roomCode() === mySrc.code) return;
        const want = { key, seg, code: roomCode(), prints: null };
        mySrc = want;
        sourcePrints(seg, key).then((p) => { if (mySrc === want) want.prints = p; });
    }
    function sendMySource() {
        const rm = S.room && S.room.media;
        if (!isHost() || !rm || !rm.key || mySrc.key !== rm.key || !mySrc.prints || !mySrc.prints.length) return;
        const p = mySrc.prints.join();
        if (p === (rm.src || []).join()) { sentSrc = p; return; }
        // resend if the room view still doesn't have it
        if (p === sentSrc && srcSentRv === roomRv) return;
        sentSrc = p; srcSentRv = roomRv;
        send({ t: "media", key: rm.key, title: rm.title || "", src: mySrc.prints });
    }
    function sameFileAsHost() { // null when unknown
        const rm = S.room && S.room.media;
        if (isHost() || !rm || !rm.src || !rm.src.length || mySrc.key !== rm.key || !mySrc.prints || mediaKey() !== rm.key) return null;
        return mySrc.prints.some((f) => rm.src.includes(f));
    }

    // on the room's title page: mark sources with the host's file, and auto-play the first one
    let pick = null;
    let navs = 0;
    window.addEventListener("hashchange", () => { navs++; if (pick && pick.played && isPlayer()) pick.played.reached = true; });
    let cantOpen = null; // { key }: the room's title your add-ons can't open
    let page = null;
    let arrivedFromRoom = null;

    // "Play room's version" button next to Stremio's Resume
    let hostBtn = null;
    const QUALITY = /\b(4320p|2160p|1440p|1080p|720p|576p|480p|360p|8k|4k|uhd)\b/i;
    function sourceLabel(src) {
        // "Comet | ElfHosted" → "Comet"
        const chars = [...src.addon.split("|")[0].replace(/\s+/g, " ").trim()];
        const addon = chars.length > 24 ? chars.slice(0, 23).join("").trim() + "…" : chars.join("");
        const q = (QUALITY.exec(src.text) || [])[1] || "";
        return { addon, q: /^\d/.test(q) ? q.toLowerCase() : q.toUpperCase() };
    }
    // Stremio's own card for a source when it's on screen, so Stremio does what a click does; otherwise its link
    function playSource(href) {
        const a = [...document.querySelectorAll('a[href^="#/player/"]')].find((x) => x.getAttribute("href") === href && !hasClass(x, "play-button"));
        if (a) a.click(); else location.hash = href.slice(1);
    }
    function syncHostButton(rm, first) {
        // found by the row's shape: the home page stays mounted underneath
        const actions = [...document.querySelectorAll('[class*="actions-"]')].reverse()
            .find((e) => hasClass(e, "actions-") && [...e.children].some((c) => hasClass(c, "secondary-")));
        const play = actions && [...actions.querySelectorAll('[class*="play-button"]')].find((e) => hasClass(e, "play-button") && !e.classList.contains("stremiosync-hostver"));
        const own = !play;
        if (!actions || !rm.src || !rm.src.length) { if (hostBtn) { hostBtn.remove(); hostBtn = null; } return; }
        if (hostBtn && hostBtn.classList.contains("ss-own") !== own) { hostBtn.remove(); hostBtn = null; }
        // only shown while a source has the host's file, like Resume
        if (!first) { if (hostBtn) { hostBtn.remove(); hostBtn = null; } return; }
        const state = "ready";
        if (!hostBtn) {
            const childClass = (prefix) => { const el = play && [...play.querySelectorAll("*")].find((e) => hasClass(e, prefix)); return el ? [...el.classList].find((c) => c.startsWith(prefix)) : ""; };
            hostBtn = document.createElement("div");
            hostBtn.setAttribute("role", "button"); hostBtn.tabIndex = 0;
            hostBtn.className = own ? "stremiosync-hostver ss-own" : [...play.classList].filter((c) => c.startsWith("play-button")).concat("stremiosync-hostver").join(" ");
            const icon = play && play.querySelector("svg");
            let ic;
            if (icon) ic = icon.cloneNode(true);
            else {
                ic = document.createElementNS("http://www.w3.org/2000/svg", "svg"); ic.setAttribute("viewBox", "0 0 24 24");
                const path = document.createElementNS("http://www.w3.org/2000/svg", "path"); path.setAttribute("d", "M8 5v14l11-7z"); ic.appendChild(path);
            }
            const label = document.createElement("div"); label.className = childClass("label") + " ss-label";
            const sep = document.createElement("div"); sep.className = childClass("separator") + " ss-sep";
            const sub = document.createElement("div"); sub.className = childClass("sublabel") + " ss-sub";
            const addon = document.createElement("span"); addon.className = "ss-addon";
            const q = document.createElement("span"); q.className = "ss-q";
            sub.append(addon, q);
            hostBtn.append(ic, label, sep, sub);
            const go = () => {
                const m = hostBtn && hostBtn.__src;
                if (!m) return;
                if (m.episode !== undefined) { note("Play room's version: opening the room's episode"); openTitle(S.room.media.key, true); return; }
                note("Play room's version:", "your source from", sourceLabel(m).addon);
                if (pick) pick.done = true;
                playSource(m.href);
            };
            hostBtn.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); go(); });
            hostBtn.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
            hostBtn.__state = "";
        }
        const group = [...actions.children].find((c) => c !== hostBtn && !hasClass(c, "secondary-"));
        if (group) { if (group.nextSibling !== hostBtn) group.after(hostBtn); }
        else if (actions.firstElementChild !== hostBtn) actions.prepend(hostBtn);
        if (own) {
            const peer = [...actions.querySelectorAll('[class*="secondary-"] > *')].find((e) => e.getBoundingClientRect().height > 0);
            const h = peer ? Math.round(peer.getBoundingClientRect().height) + "px" : "";
            if (hostBtn.style.height !== h) hostBtn.style.height = h;
        }
        hostBtn.__src = first;
        const lab = first.episode !== undefined ? { addon: first.episode, q: "" } : sourceLabel(first);
        const key = state + "|" + lab.addon + "|" + lab.q;
        if (hostBtn.__state === key) return;
        hostBtn.__state = key;
        const [, label, sep, sub] = hostBtn.children;
        label.textContent = "Play room's version";
        sub.children[0].textContent = lab.addon; sub.children[1].textContent = lab.q;
        sub.children[0].hidden = !lab.addon; sub.children[1].hidden = !lab.q;
        sub.classList.toggle("ss-noq", !lab.q);
        sep.hidden = sub.hidden = state !== "ready" || (!lab.addon && !lab.q);
        hostBtn.classList.toggle("ss-wait", state !== "ready");
        hostBtn.setAttribute("aria-disabled", state === "ready" ? "false" : "true");
        if (first.episode !== undefined) hostBtn.title = "Opens " + (lab.addon || "the room's episode") + " and plays your source with the room's file";
        else if (lab.addon) hostBtn.title = "Plays " + lab.addon + (lab.q ? " " + lab.q : "") + ", the source of yours with the room's file"; else hostBtn.removeAttribute("title");
    }
    let marksStyled = false;
    function styleMarks() {
        if (marksStyled || !document.head) return;
        marksStyled = true;
        const st = document.createElement("style");
        st.id = "stremiosync-marks";
        // a yellow ring on matching sources; Stremio's "Last used" flag gets Resume's green
        const y = "var(--notice-color,rgba(246,199,0,1))";
        st.textContent = `a[data-stremiosync-match=""],[data-stremiosync-episode]{position:relative;box-shadow:inset 0 0 0 2px ${y};border-radius:var(--border-radius,.75rem)}
[data-stremiosync-first]{order:-1}
a[class*="last-used-"] [class*="flag-"]{background:var(--action-background-color,rgba(34,179,101,1))!important;color:var(--action-foreground-color,#fff)!important}
.stremiosync-hostver{box-shadow:inset 0 0 0 2px ${y};cursor:pointer;min-width:0;max-width:100%}
.stremiosync-hostver svg{color:${y};fill:${y}}
.stremiosync-hostver .ss-sep{flex:none;width:2px;height:1.25rem;border-radius:1px;background:${y}}
.stremiosync-hostver .ss-sub{flex:0 1 auto;display:flex;align-items:baseline;gap:.4rem;min-width:0;max-width:14rem;overflow:hidden;white-space:nowrap}
.stremiosync-hostver .ss-addon{min-width:0;overflow:hidden;text-overflow:ellipsis}
.stremiosync-hostver .ss-q{flex:none}
.stremiosync-hostver.ss-wait{opacity:.6;cursor:default}
.stremiosync-hostver [hidden]{display:none!important}
.stremiosync-hostver.ss-own{flex:none;display:flex;align-items:center;justify-content:center;gap:.75rem;height:3.5rem;max-width:100%;padding:0 1.75rem;
 box-sizing:border-box;border-radius:999px;background:var(--action-background-color,rgba(34,179,101,1));color:var(--action-foreground-color,#fff);
 font:600 .9375rem/1.2 "PlusJakartaSans","Plus Jakarta Sans",Inter,system-ui,sans-serif;transition:background-color .15s ease}
.stremiosync-hostver.ss-own:not(.ss-wait):hover{background:color-mix(in srgb,var(--action-background-color,rgba(34,179,101,1)) 90%,#fff)}
.stremiosync-hostver.ss-own svg{flex:none;width:1.375rem;height:1.375rem}
.stremiosync-hostver.ss-own .ss-sub{font-weight:500;opacity:.85}
.stremiosync-hostver .ss-label{flex:none;white-space:nowrap}
.stremiosync-hostver.ss-wait .ss-label{flex:0 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis}
@media (max-width:640px){.stremiosync-hostver .ss-sub:not(.ss-noq) .ss-addon{display:none}.stremiosync-hostver .ss-sub{max-width:9rem}}
@media (max-width:360px){.stremiosync-hostver .ss-sep,.stremiosync-hostver .ss-sub{display:none}}`;
        document.head.appendChild(st);
    }
    // on the room's series' own page: the button opens the room's episode and plays its file there
    function episodeHere(rm) {
        if (!inRoom() || !rm || !rm.key) return null;
        const parts = rm.key.split("/");
        if (parts.length !== 3 || parts[2] === parts[1]) return null;
        const series = "#/detail/" + parts.slice(0, 2).join("/"), here = location.hash.split("?")[0];
        if (here !== series && here !== series.replace("#/detail/", "#/metadetails/")) return null;
        const n = decodeURIComponentSafe(parts[2]).split(":").slice(-2);
        return { episode: n.length === 2 && n.every((x) => /^\d+$/.test(x)) ? "S" + n[0] + "E" + n[1] : "" };
    }
    // Stremio's row for an episode in a title's list knows its video through React's props
    function rowVideo(el) {
        if (el.__ssVideo !== undefined) return el.__ssVideo;
        const k = Object.keys(el).find((x) => x.startsWith("__reactFiber$"));
        let id = null;
        for (let f = k && el[k], i = 0; f && i < 8 && id === null; f = f.return, i++) {
            const p = f.memoizedProps;
            if (p && p.video && typeof p.video.id === "string") id = p.video.id;
        }
        return (el.__ssVideo = id);
    }
    // the same yellow ring on the room's episode in a title's episode list
    function markEpisode() {
        const rm = S.room && S.room.media;
        const parts = inRoom() && rm && rm.key ? rm.key.split("/").map(decodeURIComponentSafe) : [];
        const want = parts.length === 3 && parts[2] !== parts[1] && /^#\/(detail|metadetails)\//.test(location.hash) ? parts[2] : null;
        if (want) styleMarks();
        for (const el of document.querySelectorAll("[data-stremiosync-episode]")) if (!want || rowVideo(el) !== want) el.removeAttribute("data-stremiosync-episode");
        if (!want) return;
        for (const el of document.querySelectorAll('[class*="video-"][title]')) {
            if (![...el.classList].some((c) => c.startsWith("video-"))) continue;
            if (rowVideo(el) === want && !el.hasAttribute("data-stremiosync-episode")) el.setAttribute("data-stremiosync-episode", "");
        }
    }
    async function scanSources() {
        markEpisode();
        const rm = S.room && S.room.media;
        if (!inRoom() || !rm || !rm.key || !onTitlePage(rm.key)) {
            if (pick && Date.now() - pick.since > 3000) pick = null;
            page = null;
            const ep = episodeHere(rm);
            if (ep) { styleMarks(); syncHostButton(rm, ep); } else if (hostBtn) { hostBtn.remove(); hostBtn = null; }
            return;
        }
        styleMarks();
        const src = await readSources(rm.key);
        // moved on while reading
        if (!S.room || S.room.media !== rm || !onTitlePage(rm.key)) return;
        const want = rm.src || [];
        const links = src.links;
        if (pick && links.length && !pick.firstLinkAt) {
            pick.firstLinkAt = Date.now();
            note("title page: your sources are listed; looking for the host's file (" + (want.length ? want.length + " fingerprints" : "the host's file isn't known") + ")");
        }
        const prints = await Promise.all(links.map((l) => sourcePrints(streamSeg(l.href), rm.key)));
        const matches = want.length ? links.filter((l, i) => prints[i].some((f) => want.includes(f))) : [];
        if (pick && !pick.done && (links.length !== pick.seen || src.answered !== pick.seenAnswered)) {
            pick.seen = links.length; pick.seenAnswered = src.answered;
            note("title page: " + links.length + " sources, " + matches.length + " with the host's file" + (src.answered ? ", every add-on has answered" : ""));
        }
        markSources(new Set(matches.map((l) => l.href)));
        if (!page || page.key !== rm.key) page = { key: rm.key, fromRoom: !!(arrivedFromRoom && arrivedFromRoom.key === rm.key && Date.now() - arrivedFromRoom.at < 5000), scrolled: false };
        syncHostButton(rm, matches[0] || null);
        const firstMark = [...document.querySelectorAll('a[data-stremiosync-match=""]')].find((a) => !hasClass(a, "play-button"));
        if (firstMark && !isHost() && page.fromRoom && !page.scrolled && !(pick && settings.autoSource)) {
            page.scrolled = true;
            try { firstMark.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (e) { /* ignore */ }
        }
        if (links.length && cantOpen && cantOpen.key === rm.key) cantOpen = null;
        // every add-on answered with sources that don't carry the title: none of yours knows it, so it can't be the room's here
        if (src.bare && src.answered && !(cantOpen && cantOpen.key === rm.key)) titleUnknown(rm.key);
        // Stremio's routing put the title page back before the player opened
        const p = pick && pick.key === rm.key && pick.played;
        if (p && !p.reached && p.navs !== navs && p.tries < 3 && matches.length) {
            p.navs = navs; p.tries++;
            note("the title page came back before the player opened: playing your source again");
            playSource(matches[0].href);
            return;
        }
        if (!pick || pick.done || pick.key !== rm.key) return;
        if (matches.length) {
            pick.done = true;
            note("playing your source with the host's file");
            toast("Playing the room's file from your sources");
            pick.played = { navs, tries: 0, reached: false };
            playSource(matches[0].href);
        } else if (src.answered && !src.bare) {
            pick.done = true;
            note("no source with the host's file:", links.length, "sources for this title,", src.all, "in all");
            toast(want.length ? "None of your sources has the room's file: pick one to watch along" : "Pick a source to watch along");
            hideCover("none of your sources has the host's file");
        }
    }
    // marks Stremio's cards for sources with the room's file and moves them up with CSS order
    function markSources(hrefs) {
        for (const a of document.querySelectorAll('a[href^="#/player/"]')) {
            const match = hrefs.has(a.getAttribute("href")) && !hasClass(a, "play-button");
            if (!match && !a.hasAttribute("data-stremiosync-match") && !a.__ssItem) continue;
            let item = a.__ssItem;
            if (!item && match) {
                item = a;
                while (item.parentElement && item.parentElement !== document.body && !/flex|grid/.test(getComputedStyle(item.parentElement).display)) item = item.parentElement;
                a.__ssItem = item;
            }
            item = item || a;
            if (match) {
                if (a.getAttribute("data-stremiosync-match") !== "") a.setAttribute("data-stremiosync-match", "");
                if (!item.hasAttribute("data-stremiosync-first")) item.setAttribute("data-stremiosync-first", "");
            } else {
                if (a.hasAttribute("data-stremiosync-match")) a.removeAttribute("data-stremiosync-match");
                if (item.hasAttribute("data-stremiosync-first")) item.removeAttribute("data-stremiosync-first");
            }
        }
    }
    // Stremio's core, as window.core (window.services.core.transport in some builds)
    function stremioCore() {
        const c = window.core && typeof window.core.getState === "function" ? window.core
            : window.services && window.services.core && window.services.core.transport;
        return c && typeof c.getState === "function" ? c : null;
    }
    async function coreState(name) {
        try { const c = stremioCore(); return c ? await c.getState(name) : null; } catch (e) { return null; }
    }
    // the title page's sources as Stremio's core holds them (never the add-ons themselves: their addresses can hold keys)
    let srcState = null;
    async function readSources(key) {
        const md = await coreState("meta_details");
        const sel = md && md.selected, mp = sel && sel.metaPath, sp = sel && sel.streamPath;
        const parts = key.split("/").map(decodeURIComponentSafe);
        const here = !!(mp && sp && sp.type === parts[0] && mp.id === parts[1] && sp.id === (parts[2] || parts[1]));
        const groups = here && Array.isArray(md.streams) ? md.streams : [];
        const all = [];
        for (const g of groups) {
            const c = g && g.content;
            if (!c || c.type !== "Ready" || !Array.isArray(c.content)) continue;
            const m = g.addon && g.addon.manifest, addon = m && typeof m.name === "string" ? m.name : "";
            for (const st of c.content) {
                const href = st && st.deepLinks && st.deepLinks.player;
                if (typeof href === "string" && href.startsWith("#/player/")) all.push({ href, addon, text: [st.name, st.description, st.title].filter((x) => typeof x === "string").join("\n") });
            }
        }
        const links = all.filter((l) => linkKey(l.href) === key);
        srcState = {
            key, links, all: all.length,
            // every add-on has answered (none still loading)
            answered: groups.length > 0 && groups.every((g) => g && g.content && g.content.type !== "Loading"),
            bare: !links.length && all.some((l) => !linkKey(l.href)),
        };
        return srcState;
    }
    // none of your add-ons can show the room's title: you stay where you are, the room doesn't wait, the panel says why
    function titleUnknown(key, byAddons) {
        cantOpen = { key, byAddons, checked: Date.now() };
        note("none of your add-ons can open the room's title → staying here; the room doesn't wait for you");
        if (pick) pick.done = true;
        hideCover("none of your add-ons can open this title");
        lastStatus = 0;
        if (uiBuilt && !S.open) toggle();
        else { lastView = ""; render(); }
    }
    let scanning = false;
    setInterval(() => { if (scanning) return; scanning = true; scanSources().finally(() => { scanning = false; }); }, 400);
    function decodeURIComponentSafe(s) { try { return decodeURIComponent(s); } catch (e) { return s; } }
    // the player's title as Stremio's core has it
    let playerTitle = "";
    setInterval(async () => {
        if (!isPlayer()) { playerTitle = ""; return; }
        const p = await coreState("player");
        playerTitle = p && typeof p.title === "string" ? p.title.replace(/\s+/g, " ").trim() : "";
    }, 500);
    const mediaTitle = () => playerTitle.slice(0, 120);

    // add-ons' notice videos (debrid still downloading, a limit, an error), known by exact size and length.
    // Not by hash: size and length are cheap to get, a hash means fetching the file
    const NOTICE_VIDEOS = new Map();
    for (const [bytes, dur] of INCLUDE_JSON("assets/notice-videos.json", "bytes seconds")) NOTICE_VIDEOS.set(bytes, (NOTICE_VIDEOS.get(bytes) || []).concat(dur));
    const NOTICE_LENGTHS = [...new Set([].concat(...NOTICE_VIDEOS.values()))];
    const noticeLength = (dur) => NOTICE_LENGTHS.some((d) => Math.abs(d - dur) < 0.05);
    const onList = (bytes, dur) => (NOTICE_VIDEOS.get(bytes) || []).some((d) => Math.abs(d - dur) < 0.05);
    // the open file as mpv has it
    function openFile(v) {
        const api = v && v.id === BRIDGE ? mpvAPI() : null;
        if (!api) return null;
        let bytes = NaN, dur = NaN;
        try { bytes = Number(api.getProperty("file-size")); dur = Number(api.getProperty("duration")); } catch (e) { /* nothing open */ }
        return { bytes: bytes > 0 ? bytes : null, dur: dur > 0 ? Math.round(dur * 1000) / 1000 : null };
    }
    // the web player can't see a file's size: Stremio's streaming server asks the add-on for one byte of it.
    // Only for files as long as a notice video, once per stream, and given up on after 2 s
    const webSizes = new Map(); // stream + length -> bytes, 0 (unknown), or null (asking)
    async function askSize(seg) {
        const st = await decodeStream(seg);
        let u = null;
        try { u = st && typeof st.url === "string" ? new URL(st.url) : null; } catch (e) { /* not a link */ }
        if (!u || u.protocol !== "https:") return 0; // the proxy only reaches https
        const ctx = await coreState("ctx");
        const set = ctx && ctx.profile && ctx.profile.settings;
        const base = String((set && set.streamingServerUrl) || "http://127.0.0.1:11470/").replace(/\/*$/, "/");
        const ac = new AbortController(), t = setTimeout(() => ac.abort(), 2000);
        try {
            const r = await fetch(base + "proxy/d=" + encodeURIComponent(u.origin) + u.pathname + u.search, { headers: { Range: "bytes=0-0" }, signal: ac.signal });
            const m = /\/(\d+)\s*$/.exec(r.headers.get("content-range") || "");
            return m ? Number(m[1]) : r.status === 200 ? Number(r.headers.get("content-length")) || 0 : 0;
        } catch (e) { return 0; } finally { clearTimeout(t); ac.abort(); } // the abort also stops a whole file sent anyway
    }
    // an add-on's notice video playing: true, false, or null while it can't be told yet
    function noticeVideo(v) {
        if (!v || !isPlayer()) return false;
        const f = openFile(v);
        if (f) {
            if (!f.dur) return null;
            return !!f.bytes && onList(f.bytes, f.dur);
        }
        const dur = v.duration;
        if (!(dur > 0 && isFinite(dur))) return null;
        if (!noticeLength(dur)) return false;
        const seg = streamSeg(location.hash), id = seg + "|" + dur;
        if (!webSizes.has(id)) {
            if (webSizes.size > 20) webSizes.clear();
            webSizes.set(id, null);
            askSize(seg).then((n) => webSizes.set(id, n), () => webSizes.set(id, 0));
        }
        const n = webSizes.get(id);
        return n === null ? null : n > 0 && onList(n, dur);
    }
    function fmt(sec) {
        sec = Math.max(0, Math.floor(sec || 0));
        const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
        return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0");
    }
    const expectedPos = (now) => (S.rs ? expectedAt(S.rs, now) : 0);

