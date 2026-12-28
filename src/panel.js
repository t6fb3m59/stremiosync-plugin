    // --- panel views
    const header = (title) => `<div class="hd"><h3>${title}</h3>`
        + (prefsInPanel && !S.prefsOpen ? `<button class="x" data-a="prefs" title="Settings">⚙</button>` : "")
        + `<button class="x close" data-a="close" title="Close" aria-label="Close"><svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>`;
    function whereText() {
        const raw = (settings.server || "").trim();
        if (!raw) return "Rooms go through public Nostr relays, end-to-end encrypted.";
        const r = knownTarget(raw);
        if (!r) { resolveTarget(raw).then(renderSoon, renderSoon); return "Checking " + esc(raw) + "…"; }
        if (r.err) return `<span class="err">${esc(r.err)}</span>`;
        if (r.nostr) return `Rooms go through ${r.relays.length === 1 ? "the Nostr relay" : "your Nostr relays"} <b>${esc(r.relays.map((u) => new URL(u).host).join(", "))}</b>, end-to-end encrypted.`;
        return `Rooms are on <b>${esc(r.label)}</b>.`;
    }
    function whereNote() {
        const how = seAPI && !prefsInPanel ? "Change it under Settings → Plugins → StremioSync." : "Change it in ⚙ Settings.";
        return `<div class="note where" title="${how}">${whereText()}</div>`;
    }

    function buildView(v) {
        if (v === "prefs") {
            panel.innerHTML = header("Settings") + PREFS.map((p) => {
                const text = `<div class="pl"><div>${esc(p.label)}</div>${p.description ? `<div class="note" style="margin-top:3px">${esc(p.description)}</div>` : ""}</div>`;
                if (p.type === "toggle") return `<div class="pref row-pref">${text}<button class="tg${settings[p.key] ? " on" : ""}" data-pref="${p.key}"></button></div>`;
                if (p.type === "select") return `<div class="pref">${text}<select data-pref="${p.key}">${p.options.map((o) => `<option value="${esc(o.value)}"${settings[p.key] === o.value ? " selected" : ""}>${esc(o.label)}</option>`).join("")}</select></div>`;
                if (p.key === "server") return `<div class="pref"><div class="pl"><div>Servers</div></div><div data-ssv-box></div></div>`;
                return `<div class="pref">${text}<input data-pref="${p.key}" value="${esc(settings[p.key])}" placeholder="Empty: public Nostr relays" spellcheck="false"></div><div class="note where">${whereText()}</div>`;
            }).join("") + `<button class="btn ghost" data-a="prefsdone">Done</button>`;
            panel.querySelectorAll("select[data-pref],input[data-pref]").forEach((el) => el.addEventListener("change", () => applyPrefs({ [el.dataset.pref]: el.value })));
            panel.querySelectorAll("[data-ssv-box]").forEach(mountServers);
        } else if (v === "busy") {
            panel.innerHTML = header("Watch Together") + `<div class="card"><div style="font-weight:700" id="busyText"></div><div class="note" id="busySub"></div></div>
              <button class="btn ghost" data-a="leave">Cancel</button>`;
        } else if (v.startsWith("idle")) {
            const join = settings.tab === "join";
            panel.innerHTML = onTv() ? tvIdle() : phone() ? phoneIdle() : header("Watch Together") + `
              <label>Your name</label><input id="name" maxlength="24" value="${esc(settings.name)}">
              <div class="seg" style="margin-top:18px"><button data-tab="join" class="${join ? "on" : ""}">Join</button><button data-tab="create" class="${join ? "" : "on"}">Create</button></div>
              ${join ? `
                <label>Invite</label>
                <div class="addr"><input id="invite" placeholder="Paste the invite a friend sent you" value="${settings.hideCode ? "" : esc(S.lastInvite || "")}" spellcheck="false"${settings.hideCode ? ' class="masked"' : ""}><button class="copy" data-a="pasteinvite">Paste</button></div>
                <button class="btn" data-a="joininvite">Join room</button>
                <button class="linkbtn" data-a="showcode">Have a room code instead?</button>
                <div id="codeRow"${S.codeOpen ? "" : " hidden"}>
                  <input id="code" maxlength="24" value="${settings.hideCode ? "" : esc(S.lastCode)}"${settings.hideCode ? ' class="masked"' : ""} placeholder="e.g. ABCD-EFGH-JKMN-PQRS" spellcheck="false" style="margin-top:8px;text-transform:uppercase;letter-spacing:2px;font-weight:700">
                  ${whereNote()}
                  <button class="btn ghost" data-a="join">Join with code</button>
                </div>` : `
                <label>Who controls playback</label><select id="mode"><option value="shared">Everyone</option><option value="host">Only me (host)</option></select>
                ${whereNote()}
                <button class="btn" data-a="create">Create room</button>`}
              <div id="err"></div>`;
            const sel = root.getElementById("mode");
            if (sel) { sel.value = settings.createMode; sel.addEventListener("change", () => { settings.createMode = sel.value; save(); }); }
            // clearing the name goes back to your Stremio profile's
            const n = root.getElementById("name"); n.addEventListener("change", () => {
                const typed = n.value.trim();
                settings.nameAuto = !typed;
                settings.name = typed || defaultName();
                if (!typed) n.value = settings.name;
                save();
            });
            // a pasted invite joins right away; a bare token only when pasted whole, since typing a room code passes through valid tokens
            ["invite", "code"].forEach((id) => {
                const el = root.getElementById(id); if (!el) return;
                el.addEventListener("input", (e) => {
                    const bare = id === "invite" && /^insertFrom/.test(e.inputType || "");
                    if (readInvite(el.value, bare)) useInvite(el.value);
                });
                // read the invite before the field drops its line breaks, which would run the fun line into the link
                const raw = (e, text) => {
                    const one = String(text || "").trim().replace(/\s*[\r\n]+\s*/g, " ");
                    if (!readInvite(one, id === "invite")) return;
                    e.preventDefault();
                    el.value = id === "invite" ? inviteToken(one) || one : one;
                    useInvite(one);
                };
                el.addEventListener("paste", (e) => raw(e, e.clipboardData && e.clipboardData.getData("text/plain")));
                el.addEventListener("drop", (e) => raw(e, e.dataTransfer && e.dataTransfer.getData("text/plain")));
            });
            panel.querySelectorAll("input").forEach((i) => i.addEventListener("input", clearError));
            const enter = (e) => {
                if (e.key !== "Enter") return;
                const id = e.target.id;
                if (id === "name" && phone()) { e.target.blur(); phoneEditName(false); return; }
                panel.querySelector(id === "code" ? "[data-a=join]" : id === "invite" ? "[data-a=joininvite]" : "[data-a=joininvite],[data-a=create]").click();
            };
            panel.querySelectorAll("input").forEach((i) => i.addEventListener("keydown", enter));
        } else if (v === "room") {
            panel.innerHTML = phone() ? phoneRoom() : header("Watch Together") + `
              <div id="conn"></div>
              <div id="now"><div id="nowTitle"></div><div id="nowHow"></div><div id="nowWhere"></div><div id="nowOpen"></div></div>
              <div id="share"></div>
              <div class="sec">Room</div><div id="rules"></div>
              <div class="sec">People</div><div id="mems"></div>`;
        }
    }

    // only rewrite when changed: replacing a button mid-click loses the click
    function setHTML(el, html) {
        if (!el || el.__html === html) return;
        el.innerHTML = html; el.__html = html;
    }

    function updateDynamic(v) {
        if (v === "prefs") { const w = whereText(); panel.querySelectorAll(".where").forEach((el) => { if (el.innerHTML !== w) el.innerHTML = w; }); return; }
        if (v === "busy") {
            const s = S.session || {};
            const a = awayInfo();
            root.getElementById("busyText").textContent = a && a.joining ? "The host disconnected" : (s.code ? (settings.hideCode ? "Joining the room" : "Joining room " + Nostr.showCode(s.code)) : "Creating a room") + "…";
            const rb = s.nostr ? relayNow(s) : null;
            root.getElementById("busySub").textContent = a && a.joining ? "You'll join once they're back." : s.nostr ? "via " + (rb.primary ? rb.kind + " " + rb.primary : s.label) : "on " + (s.label || "");
            return;
        }
        if (v.startsWith("idle")) {
            // errors go away after 6 s or when you type
            if (S.conn === "error" && S.connMsg) {
                if (S.errShown !== S.connMsg) { S.errShown = S.connMsg; S.errAt = Date.now(); }
                else if (Date.now() - S.errAt > ERROR_MS) clearError();
            }
            const err = root.getElementById("err");
            if (err) setHTML(err, S.conn === "error" && S.connMsg ? `<div class="banner err-box">${esc(S.connMsg)}</div>` : "");
            const w = whereText(); panel.querySelectorAll(".where").forEach((el) => { if (el.innerHTML !== w) el.innerHTML = w; });
            const busy = !!S.session || !!S.resolving;
            panel.querySelectorAll('[data-a="create"],[data-a="join"],[data-a="joininvite"]' + (phone() ? ',[data-a="pasteinvite"]' : "")).forEach((b) => {
                if (!b.dataset.label) b.dataset.label = b.textContent;
                const mine = busy && S.pressed === b.dataset.a;
                b.disabled = busy;
                const t = mine ? "Connecting…" : b.dataset.label;
                if (b.textContent !== t) b.textContent = t;
            });
            return;
        }
        if (v !== "room") return;
        const sess = S.session || {};
        const away = awayInfo();
        setHTML(root.getElementById("conn"), S.conn !== "reconnecting" ? (away ? `<div class="banner" style="margin:0 0 14px">${esc(awayLine(away))}</div>` : "")
            : restarting() ? `<div class="banner" style="margin:0 0 14px">${esc(sess.label)} is restarting, back in a moment…</div>`
            : `<div class="banner" style="margin:0 0 14px">Connection lost, reconnecting to ${esc(sess.nostr ? (sess.relays || []).map(hostOf).join(", ") : sess.label)}…</div>`);

        const rn = sess.nostr ? relayNow(sess) : null;
        const where = sess.nostr
            ? `<div class="note" title="${esc(rn.tip)}">via ${rn.primary ? `${rn.kind} <b>${esc(rn.primary)}</b>` : esc(sess.label)}, E2EE</div>`
            : `<div class="note">on <b>${esc(sess.label)}</b></div>`;
        const rm = S.room && S.room.media;
        const host = ((S.room && S.room.members) || []).find((m) => m.host);
        let what, how;
        if ((!rm || !rm.key) && (roomEnded || (away && away.dropped))) {
            what = `<div class="now idle">No video</div>`;
            how = isHost() ? "The room stopped its video while you were gone. Open any title: everyone else will follow." : "The host was gone for 5 minutes, so the room stopped its video.";
        } else if (!rm || !rm.key) {
            what = `<div class="now idle">Nothing playing yet</div>`;
            how = isHost() ? "Open any title: everyone else will follow." : "Waiting for the host to pick something…";
        } else {
            what = `<div class="now" title="${esc(rm.title)}">${esc(rm.title || "A title")}</div>`;
            const bit = (icon, tip, text = "") => `<span class="bit" title="${tip}" aria-label="${tip}">${icon}${esc(text)}</span>`;
            const at = S.rs ? fmt(expectedPos(Clock.mono())) : "";
            const bits = !S.rs ? [] : shownHold() ? [`<span>${S.rs.catchup ? "Waiting for someone to catch up at " : "Waiting for everyone to load at "}${esc(at)}</span>`]
                : [S.rs.paused ? bit(ICON.pause, "Paused", at) : bit(ICON.play, "Playing", at)];
            if (host && !host.inPlayer && host.id !== S.you && !away) bits.push(bit(ICON.away, "The host isn't watching"));
            const same = sameFileAsHost();
            if (same !== null) bits.push(same ? bit(ICON.same, "You're playing the room's file") : bit(ICON.other, "You're playing a different file from the room's"));
            how = bits.join("");
        }
        const cant = !!(rm && cantOpen && cantOpen.key === rm.key && mediaKey() !== rm.key);
        let open = rm && titlePage(rm.key) && mediaKey() !== rm.key && (cant || !onTitlePage(rm.key))
            ? `<button class="btn${cant ? " ghost" : ""}" data-a="open"${cant ? " disabled" : ""} title="${cant ? "None of your addons can open this title" : "Opens it in your Stremio and plays it from your own sources"}">Open room's title</button>` : "";
        if (cant) open += `<div class="note">None of your addons can open this title.</div>`;
        if (shownHold() && canControl() && ((S.room && S.room.waiting) || []).length)
            open += `<button class="btn ghost" data-a="go" title="Start playing now; whoever is still loading catches up">Start now</button>`;
        setHTML(root.getElementById("nowTitle"), what);
        setHTML(root.getElementById("nowHow"), how ? `<div class="note how">${how.startsWith("<") ? how : esc(how)}</div>` : "");
        setHTML(root.getElementById("nowWhere"), where);
        setHTML(root.getElementById("nowOpen"), open);

        const code = roomCode();
        const invite = makeInvite(sess, code), link = INVITE_PAGE + invite;
        // one line per room, so the text holds still between renders
        const msg = inviteMessage(sess);
        // a bare link, so chat apps show the page's preview card; the code for when the link doesn't open Stremio
        const text = [msg.text, link].filter(Boolean).join(" ") + "\nOr paste this code in StremioSync: " + invite + (msg.line ? "\n" + msg.line : "");
        const small = phone();
        S.inviteText = text;
        if (small) {
            setHTML(root.getElementById("share"), onTv() ? tvCode(code) : phoneShare(text));
            if (!onTv()) setHTML(root.getElementById("codeLine"), `<div class="code-line"><span>Room code</span><span class="code">${settings.hideCode ? "Hidden" : esc(Nostr.showCode(code))}</span></div>`);
        } else setHTML(root.getElementById("share"), `<div class="card invite">
            <div class="invite-acts"><button class="btn" data-copy="${esc(text)}">${copyLabel(text, "Copy invite")}</button><button class="btn danger" data-a="leave">Leave</button></div>
            <div class="code-line"><span>Room code</span>${settings.hideCode ? `<span class="code hid" role="img" aria-label="Room code hidden" title="Hidden. Copy invite still works."><span aria-hidden="true">${decoyCode()}</span></span>` : `<span class="code">${esc(Nostr.showCode(code))}</span>`}</div></div>`);

        const mode = (S.room && S.room.mode) || "shared";
        const seg = (attr, value, opts) => `<div class="seg rule-seg">${opts.map(([k, l]) => `<button data-${attr}="${k}" class="${value === k ? "on" : ""}">${l}</button>`).join("")}</div>`;
        setHTML(root.getElementById("rules"), small ? phoneRules(mode) : isHost()
            ? `<div class="rule-label">Playback control</div>${seg("mode", mode, [["shared", "Everyone"], ["host", "Only the host"]])}`
            : `<div class="rule"><span>Playback control</span><span class="rule-val">${mode === "host" ? "Only the host" : "Everyone"}</span></div>`);

        // for the host, hovering someone shows "Make host" (always there on touch screens)
        let list = (S.room && S.room.members) || [];
        // a server lets the host's slot go: shown as last seen while the room waits for them
        if (away && lastHost && S.room && lastHost.id === S.room.hostId && !list.some((m) => m.id === lastHost.id)) list = [{ ...lastHost, host: true }].concat(list);
        setHTML(root.getElementById("mems"), list.map((m) => {
            const gone = !!(away && m.host);
            // an icon per state, explained on hover
            const drift = typeof m.drift === "number" && Math.abs(m.drift) >= 0.15 ? m.drift : null;
            const waited = shownHold() && ((S.room && S.room.waiting) || []).includes(m.id);
            const [icon, tip, extra, cls] = gone ? [ICON.away, "The host disconnected", "Disconnected", " gone"] : waited ? (S.rs.catchup ? [ICON.ahead, "Catching up: the room waits for them"] : m.pick ? [ICON.pick, "Choosing a source: the room waits for them"] : [ICON.wait, "Loading: the room waits for them"]).concat("", " wait")
                : m.cant === "play" ? [ICON.cant, "Their player can't play this title's stream"]
                : m.cant ? [ICON.cant, "None of their addons can open this title"]
                : m.pick ? [ICON.pick, "Choosing a source"]
                : !m.inPlayer ? [ICON.away, "Not watching: browsing Stremio"]
                : !m.same ? [ICON.other, "Watching another title"]
                : m.buf ? [ICON.wait, "Loading"]
                : [m.paused ? ICON.pause : ICON.play, (m.paused ? "Paused" : "Playing") + (drift === null ? ", in step with the room" : ", " + Math.abs(drift).toFixed(1) + " s " + (drift > 0 ? "behind" : "ahead of") + " the room"),
                    drift === null ? "" : (drift > 0 ? "+" : "−") + Math.abs(drift).toFixed(1) + "s"];
            const me = m.id === S.you, canPromote = isHost() && !m.host;
            if (small) return phoneMember(m, { tip, cls, me, canPromote });
            return `<div class="mem${m.host ? " host" : ""}${gone ? " gone" : ""}${canPromote ? " can" : ""}">
              <div class="av" style="background:${colorFor(m.id)}33;color:${colorFor(m.id)}"${m.host ? ' title="Host: controls the room"' : ""}>${esc((m.name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(m.avatar))}" alt=""></div>
              <div class="nm"><span class="who">${esc(m.name)}</span>${me ? '<span class="you">you</span>' : ""}</div>
              <div class="right"><span class="tag${cls || ""}" title="${esc(tip)}" aria-label="${esc(tip)}">${icon}${extra ? `<span>${esc(extra)}</span>` : ""}</span>${canPromote ? `<button class="mk" data-promote="${esc(m.id)}" title="Give ${esc(m.name)} control of the room">Make host</button>` : ""}</div></div>`;
        }).join("") || `<div class="muted">Just you so far.</div>`);
    }

    const ERROR_MS = 6000;
    function clearError() {
        if (S.conn !== "error") return;
        S.conn = "idle"; S.connMsg = ""; S.errShown = null;
        const err = root && root.getElementById("err"); if (err) setHTML(err, "");
        render();
    }

    function useInvite(text) {
        const inv = readInvite(text, true);
        if (!inv) { S.conn = "error"; S.connMsg = "That's not a valid invite"; render(); return false; }
        S.lastInvite = inviteToken(text) || text.trim();
        const box = root.getElementById("invite"); if (box) box.value = S.lastInvite;
        const nameEl = root.getElementById("name"); if (nameEl && nameEl.value.trim()) settings.name = nameEl.value.trim();
        settings.tab = "join";
        save();
        if (inv.nostr) { startSession(inv); return true; }
        S.lastCode = inv.code;
        startSession({ url: inv.url, label: inv.label, code: inv.code });
        return true;
    }

    // an invite link opens stremio:///?ss=<token>, which Stremio routes to #/?ss=<token>: join right away
    function joinFromLink() {
        const m = /^#\/?\?(?:.*&)?ss=([A-Za-z0-9._-]+)/.exec(location.hash);
        if (!m) return;
        history.replaceState(null, "", location.href.split("#")[0] + "#/");
        const text = INVITE_PAGE + m[1], inv = readInvite(text);
        if (!inv) { toast("That invite link isn't complete", true); return; }
        const s = S.session;
        if (s && s.code === inv.code && (inv.nostr ? s.nostr && [...s.relays].sort().join() === [...inv.relays].sort().join() : s.url === inv.url)) { toast("You're already in this room"); return; }
        log.info("joining from an invite link");
        toast("Joining the room from the invite");
        useInvite(text);
    }

    const pasteHint = () => (onTouch() ? "hold the Invite field and choose Paste" : "paste with Ctrl+V into the Invite field");

    function onClick(e) {
        const t = e.target.closest("button");
        note("panel click:", t ? (t.dataset.a || (t.dataset.mode ? "mode " + t.dataset.mode : t.dataset.promote ? "make host" : t.dataset.copy ? "copy" : t.dataset.tab ? "tab " + t.dataset.tab : t.textContent.trim().slice(0, 20))) : "(not a button: " + (e.target.tagName || "?") + ")");
        if (!t) {
            // no hover on a touch screen: a tap on a state icon says what it means
            const tip = onTouch() && e.target.closest(".tag[title],.bit[title]");
            if (tip) toast(tip.title, true);
            return;
        }
        const val = (id) => { const el = root.getElementById(id); return el ? el.value.trim() : ""; };
        if (t.dataset.tab) { settings.tab = t.dataset.tab; save(); lastView = ""; render(); return; }
        if (t.dataset.copy) { copy(t.dataset.copy); return; }
        if (t.dataset.mode) {
            if (isHost()) { send({ t: "mode", mode: t.dataset.mode }); settings.createMode = t.dataset.mode; save(); }
            return;
        }
        if (t.dataset.mem) { S.openMem = S.openMem === t.dataset.mem ? null : t.dataset.mem; render(); return; }
        if (t.dataset.promote) { S.openMem = null; send({ t: "promote", id: t.dataset.promote }); return; }
        if (t.dataset.pref) { applyPrefs({ [t.dataset.pref]: !settings[t.dataset.pref] }); return; }
        const readForm = () => {
            const n = val("name"); if (n) settings.name = n;
            save();
        };
        const withTarget = (go) => {
            S.conn = "idle"; S.connMsg = ""; S.resolving = true; render();
            resolveTarget(settings.server).then((u) => {
                S.resolving = false;
                if (u.err) { S.conn = "error"; S.connMsg = u.err; render(); return; }
                go(u);
            });
        };
        if (/^(create|join|joininvite|pasteinvite)$/.test(t.dataset.a || "")) S.pressed = t.dataset.a;
        switch (t.dataset.a) {
            case "close": toggle(); break;
            case "prefs": S.prefsOpen = true; lastView = ""; render(); break;
            case "prefsdone": S.prefsOpen = false; lastView = ""; render(); break;
            case "showcode": {
                S.codeOpen = !S.codeOpen;
                const row = root.getElementById("codeRow"); if (row) row.hidden = !S.codeOpen;
                if (S.codeOpen) { const c = root.getElementById("code"); if (c) c.focus(); }
                placePanel();
                break;
            }
            case "joininvite": {
                readForm();
                const text = val("invite");
                if (!text) { S.conn = "error"; S.connMsg = "Paste the invite a friend sent you"; render(); return; }
                useInvite(text);
                break;
            }
            case "join": {
                readForm();
                const code = val("code").toUpperCase().replace(/[^A-Z0-9]/g, "");
                if (!code) { S.conn = "error"; S.connMsg = "Enter the room code your friend sent you"; render(); return; }
                S.lastCode = code;
                withTarget((u) => {
                    if (!Nostr.validCode(code)) {
                        S.conn = "error";
                        S.connMsg = "Room codes have 16 characters, like ABCD-EFGH-JKMN-PQRS";
                        render(); return;
                    }
                    startSession(u.nostr ? nostrSession(code, u.relays) : { url: u.url, label: u.label, code });
                });
                break;
            }
            case "create": {
                readForm();
                settings.createMode = val("mode") || (phone() && settings.createMode) || "shared"; save();
                withTarget((u) => startSession(u.nostr ? Object.assign(nostrSession("", u.relays), { create: true, mode: settings.createMode }, newRoomRules())
                    : { url: u.url, label: u.label, code: Nostr.newCode(), create: true, mode: settings.createMode }));
                break;
            }
            case "share": navigator.share({ text: S.inviteText }).catch((err) => { if (err.name !== "AbortError") copy(S.inviteText); }); break;
            case "tvcode": S.codeShown = true; render(); break;
            case "editname": phoneEditName(true); break;
            case "namedone": phoneEditName(false); break;
            case "pasteinvite":
                if (phone()) { phonePaste(); break; }
                if (navigator.clipboard && navigator.clipboard.readText) {
                    navigator.clipboard.readText().then((x) => useInvite(x), () => toast("Couldn't read the clipboard: " + pasteHint(), true));
                } else toast(pasteHint().replace(/^p/, "P"), true);
                break;
            case "leave": leave(false); break;
            case "go": send({ t: "go" }); break;
            case "open":
                if (S.room && S.room.media && titlePage(S.room.media.key)) openTitle(S.room.media.key);
                else note("Open room's title: the room has nothing to open");
                break;
        }
    }

    // rooms you host that remember you, by code: the last 10, for a day
    function keepHosted(code, snap) {
        const h = settings.hosted && typeof settings.hosted === "object" ? settings.hosted : {};
        if (snap) h[code] = snap; else delete h[code];
        const keep = Object.entries(h).filter(([, s]) => s && Date.now() - s.savedAt < 24 * 3600 * 1000).sort((a, b) => b[1].savedAt - a[1].savedAt).slice(0, 10);
        settings.hosted = Object.fromEntries(keep);
    }

    function init() {
        bootKey = mediaKey() || null;
        buildUI();
        initPrefs();
        new MutationObserver(enhanceSettingsPage).observe(document.body, { childList: true });
        root.addEventListener("click", onClick);
        // keep Stremio's shortcuts out of our inputs
        ["keydown", "keyup", "keypress"].forEach(ev => root.addEventListener(ev, (e) => { if (e.target && /INPUT|SELECT|TEXTAREA/.test(e.target.tagName)) e.stopPropagation(); }));
        render();
        setInterval(() => {
            const av = readAvatar();
            if (av !== null && av !== settings.avatar) {
                settings.avatar = av; save();
                if (inRoom() && S.conn === "connected") { send({ t: "profile", avatar: av }); note("picture changed → sent to the room"); }
            }
            readDefaultPicture();
            const pn = readProfileName();
            if (pn && pn !== settings.profileName) { settings.profileName = pn; save(); }
            if (pn && settings.nameAuto && pn !== settings.name) {
                settings.name = pn; save();
                const box = root.getElementById("name"); if (box && root.activeElement !== box) box.value = pn;
                if (inRoom() && S.conn === "connected") { send({ t: "profile", avatar: myAvatar(), name: pn }); note("name follows your Stremio profile → sent to the room"); }
            }
            // remember the live room so a reload rejoins it
            if (inRoom() && S.conn === "connected" && settings.active) {
                settings.active.at = Date.now();
                // hosting on Nostr: keep what's needed to resume
                const snap = nl ? nl.snapshot() : null;
                if (snap) snap.savedAt = Date.now();
                settings.active.snap = snap;
                // and in a room that remembers its host, to come back to it with the invite
                if (snap && S.session.code) keepHosted(S.session.code, snap.rememberHost ? snap : null);
                save();
            }
            render();
        }, 1000);
        // sessionStorage tells a reload from a fresh start
        let fresh = true;
        try { fresh = !sessionStorage.getItem("stremiosync:alive"); sessionStorage.setItem("stremiosync:alive", "1"); } catch (e) { /* ignore */ }
        const a = settings.active;
        // reload: rejoin within a minute; fresh start: only if "Leave the room when Stremio closes" is off
        const maxAge = fresh ? (settings.leaveOnClose ? -1 : 6 * 3600 * 1000) : 60000;
        if (a && (a.url || a.nostr) && a.code && Date.now() - a.at < maxAge) {
            log.info("rejoining the room after " + (fresh ? "a restart" : "a reload"));
            if (a.nostr) startSession(Object.assign(nostrSession(a.code, a.relays), { snap: a.snap || null }));
            else startSession({ url: a.url, label: a.label, code: a.code, slot: a.slot });
        } else if (a) { settings.active = null; save(); }
        joinFromLink();
        window.addEventListener("hashchange", joinFromLink);
        log.info("loaded");
    }
    // run StremioSyncDebug() in the dev tools console
    window.StremioSyncDebug = () => ({
        conn: S.conn, connMsg: S.connMsg, room: S.room ? roomCode() : null, you: S.you, host: isHost(),
        log: timeline.slice(), isHost: isHost(),
        profileName: { using: settings.name, followsProfile: settings.nameAuto, lastSeen: nameSeen.name, where: nameSeen.spot,
            secondsAgo: nameSeen.at ? Math.round((Date.now() - nameSeen.at) / 1000) : null, skipped: nameSeen.skipped,
            spotsNow: document.querySelectorAll(PROFILE_NAME_SPOTS).length, pluginBuild: "profile-name-2" },
        myPicture: { detected: readAvatar(), remembered: settings.avatar, inRoom: ((S.room && S.room.members) || []).filter((m) => m.id === S.you).map((m) => m.avatar)[0] },
        members: ((S.room && S.room.members) || []).map((m) => m.name + (m.id === S.you ? " (you)" : "") + (m.host ? " (host)" : "")), roomVersion: roomRv,
        traffic: nl && nl.traffic ? nl.traffic() : null,
        waitingFor: waitIds().map((id) => { const m = ((S.room && S.room.members) || []).find((x) => x.id === id); return m ? m.name + (id === S.you ? " (you)" : "") : id; }),
        transport: viaNostr() ? "nostr" : S.session ? "server" : null, cantOpen: cantOpen ? cantOpen.key : null, hostingNostr: !!(nl && nl.hosting()), relays: nl ? nl.relays() : null,
        mode: S.room && S.room.mode, rules: S.room && { pauseWhen: S.room.pauseWhen, wait: S.room.wait, maxDiff: S.room.maxDiff, catchupAt: S.room.catchupAt, aheadAt: S.room.aheadAt, rememberHost: S.room.rememberHost },
        away: awayInfo(), hostLocked: hostLocked(), roomKey: S.room && S.room.media && S.room.media.key, roomTitle: S.room && S.room.media && S.room.media.title, myKey: curKey,
        sameMedia: sameMedia(), gap: +measuredGap().toFixed(2), rs: S.rs, source: { mine: mySrc.prints, host: S.room && S.room.media && S.room.media.src, sameFile: sameFileAsHost() }, clock: clock.info(), rtt: S.rtt,
        player: (getVideo(), playerKind), file: (() => { const v = getVideo(); return openFile(v) || (v && v.duration > 0 ? { bytes: null, dur: v.duration } : null); })(), playerTime: (() => { const v = getVideo(); return v ? Math.round(v.currentTime * 10) / 10 : null; })(),
        visit: { title: visit.key, joinedRoomTitle: visit.joined, hostSettled: visit.settled, secondsIn: Math.round((Date.now() - visit.since) / 1000) },
    });
    if (document.body) init(); else document.addEventListener("DOMContentLoaded", init);
