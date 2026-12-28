    // --- waiting card
    const HOLD_MS = 30000, HOLD_PICK_MS = 300000; // same as the server
    let waitEl = null, waitShown = [], waitPulseT = null;
    function pulseWait() {
        if (!waitEl || waitEl.hidden) return;
        waitEl.classList.remove("pulse"); void waitEl.offsetWidth; waitEl.classList.add("pulse");
        clearTimeout(waitPulseT); waitPulseT = setTimeout(() => waitEl && waitEl.classList.remove("pulse"), 700);
    }
    function syncWaitCard() {
        if (!uiBuilt) return;
        if (!waitEl) {
            waitEl = root.getElementById("wait");
            waitEl.addEventListener("click", (e) => {
                const b = e.target.closest && e.target.closest("button[data-act]");
                if (!b || !S.rs || !S.rs.hold) return;
                if (b.dataset.act === "go") { note("you pressed Start now"); send({ t: "go" }); }
                else { note("you pressed Stay paused"); sendPress({ t: "pause", pos: S.rs.pos, at: Clock.mono(), rate: S.rs.rate || 1 }); }
            });
        }
        const ids = waitIds(), away = awayInfo();
        const awayShown = ctlActive() && roomGate() && !!away && away.locked && !isHost();
        const show = awayShown || (ctlActive() && roomGate() && waitLocked() && ids.length > 0);
        if (!show) {
            if (!waitEl.hidden && !waitEl.classList.contains("leaving")) { waitEl.classList.add("leaving"); setTimeout(() => { if (waitEl.classList.contains("leaving")) { waitEl.hidden = true; waitEl.classList.remove("leaving"); waitShown = []; } }, 220); }
            return;
        }
        waitEl.classList.remove("leaving");
        if (waitEl.hidden) { waitEl.hidden = false; waitShown = []; }
        if (awayShown) { awayCard(away); return; }
        const members = (S.room && S.room.members) || [];
        const waited = members.filter((m) => ids.includes(m.id));
        const catchup = !!S.rs.catchup, picking = waited.some((m) => m.pick), onlyMe = waited.length === 1 && waited[0].id === S.you;
        const names = waited.map((m) => m.id === S.you ? "you" : m.name);
        const list = names.length > 3 ? names.slice(0, 3).join(", ") + " and " + (names.length - 3) + " more" : names.join(", ").replace(/, ([^,]*)$/, " and $1");
        const title = onlyMe ? (catchup ? "Catching up" : "Loading " + fmt(S.rs.pos) + "…")
            : "Waiting for " + list + (catchup ? " to catch up" : waited.every((m) => m.pick) ? " to pick a source" : " to load");
        // those still waited for, plus those who just finished (with a check)
        const now = Date.now();
        for (const m of waited) if (!waitShown.some((w) => w.id === m.id)) waitShown.push({ id: m.id, done: 0 });
        for (const w of waitShown) if (!ids.includes(w.id) && !w.done) w.done = now;
        waitShown = waitShown.filter((w) => !w.done || now - w.done < 650);
        const people = waitShown.map((w) => {
            const m = members.find((x) => x.id === w.id) || { id: w.id, name: "?" };
            return `<div class="wp${w.done ? " done" : ""}" title="${esc(m.id === S.you ? "You" : m.name)}"><div class="av" style="background:${colorFor(m.id)}33;color:${colorFor(m.id)}">${esc((m.name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(m.avatar))}" alt=""></div><span class="wp-check">${ICON.check}</span></div>`;
        }).join("");
        // time until the room starts without them (none while catching up)
        let left = "", frac = -1;
        if (!catchup) {
            const limit = picking ? HOLD_PICK_MS : HOLD_MS, since = typeof S.rs.at === "number" ? S.rs.at : Clock.mono();
            const ms = Math.max(0, since + limit - Clock.mono());
            frac = Math.max(0, Math.min(1, ms / limit));
            if (!onlyMe) left = "Starts without them in " + fmt(Math.ceil(ms / 1000));
        }
        const may = canControl();
        const sub = left || (!may && !onlyMe ? "The host can start without them" : onlyMe ? "" : catchup ? "Everyone plays on once they're here" : "Everyone starts together once loaded");
        const actions = may && !onlyMe ? `<div class="wait-act"><button class="btn" data-act="go">Start now</button><button class="btn ghost" data-act="stay">Stay paused</button></div>` : "";
        const html = `<div class="wait-people">${people}</div><div class="wait-title">${esc(title)}</div>${sub ? `<div class="wait-sub">${esc(sub)}</div>` : ""}${actions}${frac >= 0 ? `<div class="wait-bar"><i style="transform:scaleX(${frac.toFixed(3)})"></i></div>` : ""}`;
        if (waitEl.__html !== html) { waitEl.__html = html; waitEl.innerHTML = html; }
        // dimmer while Stremio's controls are hidden
        const overlayHidden = !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]');
        waitEl.classList.toggle("idle", overlayHidden);
    }
    // the room waits for its host: their picture dimmed, and how long the room's video has left
    function awayCard(a) {
        const h = lastHost || { id: S.room.hostId, name: "?" };
        const left = awayLeft(a);
        const title = a.online ? "The host disconnected" : "Waiting for the room";
        const sub = left !== null ? "The room's video ends in " + fmt(Math.ceil(left / 1000)) + " unless the host returns" : a.online ? "The room continues once the host is back" : "Nobody in it can be heard right now";
        const frac = left !== null ? Math.max(0, Math.min(1, left / Nostr.T.hostGone)) : -1;
        const html = `<div class="wait-people"><div class="wp gone" title="${esc(h.name)}"><div class="av" style="background:${colorFor(h.id)}33;color:${colorFor(h.id)}">${esc((h.name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(h.avatar))}" alt=""></div></div></div><div class="wait-title">${esc(title)}</div><div class="wait-sub">${esc(sub)}</div>${frac >= 0 ? `<div class="wait-bar"><i style="transform:scaleX(${frac.toFixed(3)})"></i></div>` : ""}`;
        if (waitEl.__html !== html) { waitEl.__html = html; waitEl.innerHTML = html; }
        const overlayHidden = !!document.querySelector('[class*="player-container"][class*="overlayHidden"],[class*="player-container"][class*="immersed"]');
        waitEl.classList.toggle("idle", overlayHidden);
    }
