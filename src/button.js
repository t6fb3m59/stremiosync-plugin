    // --- the room button, docked in Stremio's bars (or the floating pill)
    let hostEl = null, dock = null, noBarSince = 0;
    const hasClass = (el, prefix) => !!el && !!el.classList && [...el.classList].some((c) => c.startsWith(prefix));
    const shown = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden"; };
    function dockTarget() {
        if (isPlayer()) {
            const box = [...document.querySelectorAll('[class*="control-bar-buttons-menu-container-"]')].find((b) => hasClass(b, "control-bar-buttons-menu-container-"));
            if (box) return { box, kind: "player", sample: [...box.children].find((c) => hasClass(c, "control-bar-button-") && c !== dock) };
        }
        for (const nav of document.querySelectorAll('[class*="horizontal-nav-bar-container-"]')) {
            if (!hasClass(nav, "horizontal-nav-bar-container-") || !shown(nav)) continue;
            const box = [...nav.children].find((c) => hasClass(c, "buttons-container-"));
            const before = () => [...box.children].find((c) => c !== dock && (hasClass(c, "menu-button-container-") || hasClass(c, "label-container-"))) || null;
            if (box) return { box, kind: "nav", before, sample: [...box.children].find((c) => hasClass(c, "button-container-") && c !== dock && c !== before()) };
        }
        return null;
    }
    // "group" icon from Material Icons (Apache 2.0)
    const GROUP_ICON = "M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z";
    function makeDock(t) {
        const el = document.createElement("div");
        el.id = "stremiosync-dock";
        el.dataset.kind = t.kind;
        el.setAttribute("role", "button");
        el.tabIndex = onTv() ? 0 : -1;
        const iconEl = t.sample && t.sample.querySelector("svg");
        const iconCls = iconEl ? iconEl.getAttribute("class") || "" : "";
        if (t.sample) el.className = t.sample.className.split(/\s+/).filter((c) => c && !/^(disabled|active|selected|open)$/.test(c)).join(" ");
        else el.style.cssText = "display:flex;align-items:center;justify-content:center;width:3rem;height:3rem;cursor:pointer;color:#fff;";
        el.style.position = "relative";
        el.innerHTML = `<svg viewBox="0 0 24 24" class="${esc(iconCls)}"${iconCls ? "" : ' style="width:1.5rem;height:1.5rem"'}><path fill="currentColor" d="${GROUP_ICON}"/></svg>`
            + `<span style="position:absolute;top:22%;right:20%;width:7px;height:7px;border-radius:50%;pointer-events:none;display:none"></span>`;
        el.addEventListener("click", (e) => { e.stopPropagation(); toggle(); });
        return el;
    }
    let paceEl = null;
    function makePaceEl() {
        const el = document.createElement("div");
        el.id = "stremiosync-gap";
        el.style.cssText = "display:none;align-self:center;flex:none;min-width:5.4em;padding:0 .35rem;text-align:right;"
            + "font-size:1rem;font-weight:600;line-height:1;font-variant-numeric:tabular-nums;color:inherit;white-space:nowrap;pointer-events:auto;cursor:pointer;user-select:none;transition:color 600ms ease";
        bindGap(el);
        return el;
    }
    function syncDock() {
        const t = settings.dock !== "floating" ? dockTarget() : null;
        if (t && t.kind === "player" && dock && dock.parentNode === t.box) {
            if (!paceEl) paceEl = makePaceEl();
            if (paceEl.parentNode !== t.box || paceEl.nextSibling !== dock) { t.box.insertBefore(paceEl, dock); paintPace(); }
        } else if (paceEl && paceEl.isConnected) paceEl.remove();
        if (t) noBarSince = 0;
        else {
            if (dock) { dock.remove(); dock = null; }
            // Stremio's bars take a moment at the start and between pages: the pill is for when there are none
            if (settings.dock !== "floating") {
                if (!document.querySelector('[class*="route-container"]')) noBarSince = 0;
                else if (!noBarSince) noBarSince = Date.now();
                if (!noBarSince || Date.now() - noBarSince < 3000) { pill.hidden = true; return; }
            }
            if (pill.hidden) { pill.hidden = false; render(); }
            return;
        }
        if (dock && dock.parentNode === t.box && t.before) { const b = t.before(); if (dock.nextSibling !== b) t.box.insertBefore(dock, b); }
        if (!dock || dock.parentNode !== t.box || dock.dataset.kind !== t.kind) {
            if (dock) dock.remove();
            dock = makeDock(t);
            t.box.insertBefore(dock, t.before ? t.before() : t.box.firstChild);
            pill.hidden = true;
            render();
            syncDock();
        }
        // on narrow screens Stremio hides its own buttons here, and ours looks just like them
        if (getComputedStyle(dock).display === "none") dock.style.cssText += "display:flex;align-items:center;justify-content:center;flex:none;width:3rem;height:3rem;margin:0 -1rem 0 .75rem";
    }
    const anchor = () => (dock && dock.isConnected ? dock : pill);

    function buildUI() {
        const host = document.createElement("div");
        host.id = "stremiosync-root";
        hostEl = host;
        document.documentElement.appendChild(host);
        root = host.attachShadow({ mode: "open" });
        // Stremio plays at 2x while a mouse button is held anywhere outside its control bar
        host.addEventListener("mousedown", (e) => e.stopPropagation());
        root.innerHTML = `<style>${CSS}${PHONE_CSS}${TV_CSS}</style><div class="pill" id="pill" hidden><span class="dot" id="pdot"></span><span id="plabel">Watch together</span><span class="pace" id="ppace" hidden>0.0s</span></div><div class="scrim" id="scrim" hidden></div><div class="panel" id="panel" hidden></div><div class="toasts" id="toasts"></div><div class="wait" id="wait" role="status" aria-live="polite" hidden></div><div class="cover" id="cover" hidden><div class="cover-card" role="status" aria-live="polite"><div class="cover-spin" aria-hidden="true"></div><div class="cover-title"></div><div class="cover-sub"></div><button class="btn ghost" data-a="showsources">Show sources</button></div></div>`;
        pill = root.getElementById("pill");
        panel = root.getElementById("panel");
        panel.addEventListener("animationend", (e) => { if (e.target === panel) panel.classList.remove("opening"); });
        scrim = root.getElementById("scrim");
        scrim.addEventListener("click", () => { if (S.open) toggle(); });
        swipeToClose();
        startTv();
        toasts = root.getElementById("toasts");
        placePill();
        makeDraggable();
        uiBuilt = true;
        // fade the pill with Stremio's player controls
        let lastMove = Date.now(), lastKeepAwake = 0;
        document.addEventListener("mousemove", () => { lastMove = Date.now(); syncIdle(); }, true);
        const syncIdle = () => {
            let hide = false;
            if (!S.open && isPlayer()) {
                hide = document.querySelector('[class*="player-container"]')
                    ? !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]')
                    : Date.now() - lastMove > 3000;
            }
            pill.classList.toggle("dim", hide);
            pill.classList.toggle("gone", hide && settings.idleLook === "invisible");
            const overlayHidden = isPlayer() && !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]');
            panel.classList.toggle("ohide", S.open && inPlayerDock() && overlayHidden);
            syncDock();
            // in the player, live inside Stremio's player container and keep its controls up while open, like its menus
            const pc = inPlayerDock() ? [...document.querySelectorAll('[class*="player-container-"]')].find((e) => hasClass(e, "player-container-")) : null;
            const home = pc || document.documentElement;
            if (hostEl.parentNode !== home) home.appendChild(hostEl);
            if (pc && S.open && Date.now() - lastKeepAwake > 1000) {
                lastKeepAwake = Date.now();
                pc.dispatchEvent(new MouseEvent("mousemove", { bubbles: true }));
            }
        };
        setInterval(syncIdle, 150);
        syncIdle();
        // every page of Stremio has a header of its own: ours goes in before it's drawn, so the search box doesn't jump
        const BARS = '[class*="horizontal-nav-bar-container-"],[class*="control-bar-buttons-menu-container-"]';
        new MutationObserver((records) => {
            const added = records.some((r) => [...r.addedNodes].some((n) => n.nodeType === 1 && (n.matches(BARS) || n.querySelector(BARS))));
            if (added || dock && !dock.isConnected) syncDock();   // Board is kept, and only shown again
        }).observe(document.getElementById("app") || document.body, { childList: true, subtree: true });
        // don't let the controls hide when the mouse leaves the window while the panel is open
        const leftWindow = (e) => {
            if (S.open && inPlayerDock() && !e.relatedTarget) e.stopImmediatePropagation();
        };
        ["mouseout", "mouseleave", "pointerout", "pointerleave"].forEach((t) => window.addEventListener(t, leftWindow, true));
        // the device's back button closes the panel first
        window.addEventListener("enhanced-android-back", (e) => { if (S.open && !e.defaultPrevented) { e.preventDefault(); toggle(); } });
        window.addEventListener("resize", () => { placePill(); placePanel(); if (S.open && phone() !== lastPhone) render(); });
        // closes on a click outside; a click on the video that closes it does nothing else
        document.addEventListener("mousedown", (e) => {
            if (!S.open) return;
            const path = e.composedPath();
            if (path.includes(hostEl) || (dock && path.includes(dock))) return;
            const onControls = path.some((el) => el.classList && [...el.classList].some((c) => /^(control-bar-|nav-bar-layer|horizontal-nav-bar-|menu-layer|side-drawer|buttons-container)/.test(c)));
            if (inPlayerDock() && !onControls) swallowNextClick();
            toggle();
        }, true);
        function swallowNextClick() {
            const until = Date.now() + 700;
            const eat = (ev) => {
                if (Date.now() > until) { off(); return; }
                ev.stopPropagation(); ev.preventDefault();
                if (ev.type === "click") setTimeout(off, 350);
            };
            const off = () => ["click", "dblclick"].forEach((t) => window.removeEventListener(t, eat, true));
            ["click", "dblclick"].forEach((t) => window.addEventListener(t, eat, true));
            setTimeout(off, 750);
        }
    }

    function placePill() {
        const p = settings.pill;
        const w = pill.offsetWidth || 150, h = 36;
        let x = p ? p.x : window.innerWidth - w - 24;
        let y = p ? p.y : 76;
        x = Math.max(8, Math.min(window.innerWidth - w - 8, x));
        y = Math.max(8, Math.min(window.innerHeight - h - 8, y));
        pill.style.left = x + "px"; pill.style.top = y + "px";
    }
    // where Stremio itself switches to its phone layouts: on its side, and upright
    const media = (q) => !!window.matchMedia && matchMedia(q).matches;
    const phoneSide = () => media("(max-width: 1000px) and (max-height: 500px) and (orientation: landscape)");
    const phoneUpright = () => media("(max-width: 640px)");
    const onTouch = () => media("(hover: none)");
    const inPlayerDock = () => !!(dock && dock.isConnected && dock.dataset.kind === "player");
    function placePanel() {
        if (!S.open) return;
        const player = inPlayerDock();
        panel.classList.toggle("inplayer", player);
        const side = phoneSide() || onTv();
        const sheet = !side && phoneUpright();
        panel.classList.toggle("side", side);
        panel.classList.toggle("sheet", sheet);
        panel.classList.toggle("ph", phone());
        panel.classList.toggle("tv", onTv());
        if (!panel.hidden) scrim.hidden = !(sheet || side && !player);
        if (side || sheet) { ["left", "right", "top", "bottom"].forEach((k) => { panel.style[k] = ""; }); return; }
        if (player) {
            // at the height of Stremio's player menus, centred over our button
            const r = dock.getBoundingClientRect(), pw = panel.offsetWidth || 340;
            const x = Math.min(window.innerWidth - pw - 16, Math.max(16, r.left + r.width / 2 - pw / 2));
            panel.style.left = x + "px";
            panel.style.right = panel.style.top = "auto";
            panel.style.bottom = "calc(7.5rem + var(--safe-area-inset-bottom, 0px))";
            return;
        }
        panel.style.right = "auto";
        const r = anchor().getBoundingClientRect();
        const pw = panel.offsetWidth || 340;
        let x = Math.min(window.innerWidth - pw - 10, Math.max(10, r.right - pw));
        const below = window.innerHeight - r.bottom;
        panel.style.left = x + "px";
        if (below > 300 || below > r.top) { panel.style.top = (r.bottom + 8) + "px"; panel.style.bottom = "auto"; }
        else { panel.style.bottom = (window.innerHeight - r.top + 8) + "px"; panel.style.top = "auto"; }
    }
    function makeDraggable() {
        let sx, sy, ox, oy, moved = false, down = false;
        pill.addEventListener("pointerdown", (e) => { down = true; moved = false; sx = e.clientX; sy = e.clientY; const r = pill.getBoundingClientRect(); ox = r.left; oy = r.top; pill.setPointerCapture(e.pointerId); });
        pill.addEventListener("pointermove", (e) => {
            if (!down) return;
            const dx = e.clientX - sx, dy = e.clientY - sy;
            if (!moved && Math.hypot(dx, dy) < 5) return;
            moved = true;
            settings.pill = { x: ox + dx, y: oy + dy };
            placePill(); placePanel();
        });
        pill.addEventListener("pointerup", () => { down = false; if (moved) save(); else toggle(); });
    }
    // a bottom sheet follows the finger down, and closes when it's pulled far or fast enough
    function swipeToClose() {
        let y0 = null, t0 = 0, dy = 0;
        panel.addEventListener("touchstart", (e) => {
            y0 = panel.classList.contains("sheet") && panel.scrollTop <= 0 && e.touches.length === 1 ? e.touches[0].clientY : null;
            t0 = e.timeStamp; dy = 0;
        }, { passive: true });
        panel.addEventListener("touchmove", (e) => {
            if (y0 === null) return;
            const d = e.touches[0].clientY - y0;
            if (!dy && d < 8) { if (d < -8) y0 = null; return; }   // scrolling the list, or just a tap
            e.preventDefault();
            dy = Math.max(1, d);
            panel.style.transform = `translateY(${dy}px)`;
        }, { passive: false });
        const end = (e) => {
            if (y0 === null || !dy) return;
            y0 = null;
            const close = e.type === "touchend" && (dy > panel.offsetHeight / 3 || dy / (e.timeStamp - t0) > 0.6);
            const slide = panel.animate([{ transform: `translateY(${dy}px)` }, { transform: close ? "translateY(100%)" : "none" }], { duration: 150, easing: "ease-out" });
            panel.style.transform = "";
            if (close) { scrim.hidden = true; slide.onfinish = () => { if (S.open) toggle(true); }; }
        };
        panel.addEventListener("touchend", end);
        panel.addEventListener("touchcancel", end);
    }
    let panelAnim = 0;
    function toggle(gone) {   // gone: already swiped away
        pill.classList.remove("dim", "gone"); S.open = !S.open;
        placePanel();   // which kind of panel it is, for how it moves
        const slides = panel.classList.contains("sheet") || panel.classList.contains("side"), quick = inPlayerDock() && !slides, mine = ++panelAnim;
        panel.classList.remove("opening", "closing"); scrim.classList.remove("closing");
        if (S.open) {
            panel.hidden = false; placePanel();
            void panel.offsetWidth; panel.classList.toggle("quick", quick); panel.classList.add("opening");
        } else if ((quick || slides) && !panel.hidden && gone !== true) {
            panel.classList.add("closing"); scrim.classList.add("closing");
            setTimeout(() => { if (mine === panelAnim && !S.open) { panel.hidden = scrim.hidden = true; panel.classList.remove("closing"); } }, slides ? 200 : 100);
        } else panel.hidden = scrim.hidden = true;
        if (S.open && phone()) { S.codeOpen = S.pasteByHand = S.codeShown = false; S.openMem = null; }   // starts simple again
        lastView = ""; render(); placePanel();
        if (onTv()) { if (S.open) { tvLast = ""; tvKeep(); } else if (dock) dock.focus(); }
        note("panel", S.open ? "opened" : "closed", "(" + (dock && dock.isConnected ? "docked in " + dock.dataset.kind : "floating") + ", " + view() + ")");
    }

    // important: shown even with notifications off
    function toast(msg, important) {
        if (!uiBuilt || (!important && settings.toasts === false)) return;
        const t = document.createElement("div");
        t.className = "toast"; t.textContent = msg;
        toasts.appendChild(t);
        while (toasts.children.length > 3) toasts.firstElementChild.remove();
        setTimeout(() => t.remove(), 2800);
    }

    let copied = { text: null, until: 0 };
    // Hide the room code blurs this made-up code, so unblurring a screenshot reveals nothing
    let decoy = "";
    const decoyCode = () => decoy || (decoy = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => "ABCDEFGHJKMNPQRSTUVWXYZ23456789"[b % 31]).join("").replace(/(.{4})(?=.)/g, "$1-"));
    const copyLabel = (text, label) => copied.text === text && Date.now() < copied.until ? "Copied" : label;
    function copy(text) {
        const done = () => { copied = { text, until: Date.now() + 1500 }; render(); setTimeout(render, 1600); };
        if (!navigator.clipboard || !navigator.clipboard.writeText) fallbackCopy(text, done);
        else navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    }
    function fallbackCopy(text, done) {
        const ta = document.createElement("textarea"); ta.value = text; document.body.appendChild(ta); ta.select();
        try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ } ta.remove();
    }

    let renderQueued = false;
    function renderSoon() { if (!renderQueued) { renderQueued = true; requestAnimationFrame(() => { renderQueued = false; render(); }); } }

    const BUSY_AFTER = 600;
    function view() {
        if (S.prefsOpen) return "prefs";
        if (inRoom()) return "room";
        // keep the form up for a moment while connecting, so a quick join goes straight to the room
        if (S.session && Date.now() - (S.sessionAt || 0) < BUSY_AFTER && lastView.startsWith("idle")) return lastView;
        if (S.session) return "busy";
        return "idle:" + (phone() ? "" : settings.tab);
    }

    // view change: resize first, then fade the content in
    let swapT = 0;
    function swapIn(from) {
        const quick = inPlayerDock(), still = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)").matches;
        clearTimeout(swapT);
        panel.classList.remove("swap"); void panel.offsetWidth; panel.classList.toggle("quick", quick); panel.classList.add("swap");
        const to = panel.offsetHeight;
        if (!quick && !still && from > 0 && Math.abs(to - from) > 2) {
            panel.style.transition = "none"; panel.style.height = from + "px"; void panel.offsetHeight;
            panel.style.transition = "height 150ms cubic-bezier(.2,0,0,1)"; panel.style.height = to + "px";
        }
        swapT = setTimeout(() => { panel.style.height = ""; panel.style.transition = ""; panel.classList.remove("swap"); }, 400);
    }
    function render() {
        if (!uiBuilt) return;
        // highlighted while open, like Stremio's top-bar menus
        if (dock) dock.classList.toggle("active", !!S.open && dock.dataset.kind === "nav");
        syncSpeedButton(); // hiding it moves the room button
        const dot = root.getElementById("pdot"), label = root.getElementById("plabel");
        let cls = "dot", text = "Watch together";
        if (inRoom() && S.conn === "connected") {
            cls += " ok";
            const n = S.room.members.length, w = S.room.members.filter((m) => m.inPlayer && m.same).length;
            text = n + " in the room" + (w ? ", " + w + " watching" : "");
        }
        else if (S.session) { cls += " wait"; text = S.conn === "reconnecting" ? "Reconnecting…" : "Connecting…"; }
        else if (S.conn === "error") { cls += " bad"; }
        dot.className = cls; label.textContent = text;
        if (dock) {
            const color = { ok: "var(--success-color, rgba(34,179,101,1))", wait: "var(--warning-color, rgba(255,165,0,1))", bad: "var(--danger-color, rgba(220,38,38,1))" }[cls.split(" ")[1]];
            const d = dock.lastElementChild;
            d.style.display = color ? "block" : "none";
            d.style.background = color || "";
            d.style.boxShadow = color ? "0 0 6px " + color : "";
            dock.title = text === "Watch together" ? text : "Watch together: " + text;
        }
        paintPace();
        placePill();
        if (!S.open) return;

        const v = view();
        if (v !== lastView || phone() !== lastPhone) {
            const swap = lastView !== "" && !panel.hidden, from = panel.offsetHeight;
            lastView = v; lastPhone = phone(); buildView(v); updateDynamic(v); placePanel();
            if (swap) swapIn(from);
        }
        updateDynamic(v);
        placePanel();
        tvKeep();
    }

