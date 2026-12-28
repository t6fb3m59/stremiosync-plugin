    // --- the panel on a phone: the same room, made for touch. A small desktop window keeps its own contents
    const onMobile = () => !!window.StremioEnhancedAPI && window.StremioEnhancedAPI.platform === "android";
    const phone = () => onMobile() && (phoneSide() || phoneUpright()) || onTv();
    const PHONE_ICON = {
        share: svg(`<circle cx="18" cy="5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M8.2 10.8l7.6-4.5M8.2 13.2l7.6 4.5"/>`),
        copy: svg(`<rect x="8.5" y="8.5" width="11.5" height="11.5" rx="2.5"/><path d="M15.5 8.5V6.5A2.5 2.5 0 0 0 13 4H6.5A2.5 2.5 0 0 0 4 6.5V13a2.5 2.5 0 0 0 2.5 2.5h2"/>`),
        edit: svg(`<path d="M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19z"/>`),
        more: svg(`<path d="M6 9.5l6 6 6-6"/>`),
    };
    const PHONE_CSS = `
.ph{font-size:15px}.ph .hd h3{font-size:20px}.ph.side .hd h3{font-size:18px}
.ph .lead{margin:0 0 18px;font-size:15px;line-height:1.45;color:var(--ss-dim)}
.ph button{-webkit-tap-highlight-color:transparent}
.ph .btn{display:flex;align-items:center;justify-content:center;gap:10px;height:52px;margin-top:12px;border-radius:26px;font-size:16px}.ph .btn .ic{width:20px;height:20px}
.ph .btn:active,.ph .row:active{filter:brightness(1.15)}
.ph .acts{display:flex;gap:10px}.ph .acts .btn{flex:1;min-width:0}.ph .acts .sq{flex:0 0 52px;padding:0}
.ph .field{display:flex;gap:10px;margin-top:12px}.ph .field[hidden]{display:none}.ph .field input{flex:1;min-width:0;height:52px;font-size:16px;padding:0 18px;border-radius:26px}.ph .field .btn{flex:none;width:auto;margin:0;padding:0 22px}
.ph .row{display:flex;align-items:center;gap:14px;width:100%;min-height:60px;padding:6px 0;border:0;background:none;color:inherit;font:inherit;text-align:left}button.row{cursor:pointer}
.ph .row .av{width:40px;height:40px;font-size:16px}.ph .row .tx{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.ph .row b{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ph .row small{font-size:13.5px;line-height:1.35;color:var(--ss-dim)}.ph .row small.wait{color:var(--ss-notice)}
.ph .row>.ic{width:22px;height:22px;color:var(--ss-dim);transition:transform 200ms}.ph .row[aria-expanded=true]>.ic{transform:rotate(180deg)}
.ph .row.host .av{box-shadow:0 0 0 2px var(--ss-notice)}.ph .row.gone .av{opacity:.45;filter:grayscale(1);box-shadow:none}
.ph .extra{padding:0 0 10px 54px}.ph .extra .btn{height:46px;margin-top:4px;font-size:15px}.ph .extra .note{margin-top:8px}
.ph .sw{flex:none;position:relative;width:52px;height:32px;border-radius:16px;box-sizing:border-box;border:2px solid var(--ss-faint);background:var(--ss-surface);transition:background-color 150ms,border-color 150ms}
.ph .sw::after{content:"";position:absolute;top:50%;left:6px;width:16px;height:16px;margin-top:-8px;border-radius:50%;background:var(--ss-dim);transition:transform 150ms,background-color 150ms}
.ph [aria-checked=true] .sw{background:var(--ss-accent);border-color:var(--ss-accent)}.ph [aria-checked=true] .sw::after{transform:translateX(18px) scale(1.35);background:var(--ss-accent-fg)}
.ph .quiet{display:block;width:100%;min-height:48px;margin-top:4px;border:0;background:none;color:var(--ss-fg);font:inherit;font-weight:600;cursor:pointer}
.ph .sec{margin:20px 0 4px;font-size:14px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--ss-dim)}
.ph .now{font-size:17px}.ph .note{font-size:14px}.ph .note.how{margin-top:4px}.ph .rules{margin-top:6px;border-top:1px solid var(--ss-line);padding-top:6px}
.ph .foot{margin-top:10px;font-size:13px;color:var(--ss-dim)}.ph .foot .code-line{margin:0;font-size:13px;color:var(--ss-dim)}.ph .foot .note{margin-top:6px;font-size:13px}
.ph .banner{margin-top:12px;font-size:14px}.ph .me{margin-top:14px;padding-top:4px;border-top:1px solid var(--ss-line)}
.ph.side .lead{margin-bottom:6px;font-size:14px}.ph.side .btn{height:46px;margin-top:10px;font-size:15px}.ph.side .acts .sq{flex-basis:46px}.ph.side .field input{height:46px}.ph.side .field .btn{margin:0}.ph.side .row{min-height:54px}.ph.side .sec{margin-top:14px}
`;
    const face = (id, name, avatar) => `<span class="av" style="background:${colorFor(id)}33;color:${colorFor(id)}">${esc((name || "?")[0].toUpperCase())}<img src="${esc(pictureFor(avatar))}" alt=""></span>`;

    const nameRow = () => `
          <div class="me">
            <button class="row" id="nameRow" data-a="editname" title="Change your name">${face("me", settings.name, myAvatar())}<span class="tx"><b id="nameNow">${esc(settings.name)}</b><small>The name others see</small></span>${PHONE_ICON.edit}</button>
            <div class="field" id="nameEdit" hidden><input id="name" maxlength="24" value="${esc(settings.name)}" aria-label="Your name" autocomplete="off" enterkeyhint="done"><button class="btn ghost" data-a="namedone">Done</button></div>
          </div>`;

    function phoneIdle() {
        const masked = settings.hideCode ? ' class="masked"' : "";
        return header("Watch Together") + `
          <p class="lead">Play, pause and skip together. Everyone watches in their own Stremio.</p>
          <button class="btn" data-a="create">Create a room</button>
          <button class="btn ghost" data-a="pasteinvite">Paste an invite</button>
          <div class="field" id="inviteRow"${S.pasteByHand ? "" : " hidden"}><input id="invite" placeholder="Hold here, then Paste" aria-label="Invite" spellcheck="false" autocomplete="off"${masked}><button class="btn ghost" data-a="joininvite">Join</button></div>
          <div id="err"></div>
          <button class="quiet" data-a="showcode">Use a room code</button>
          <div class="field" id="codeRow"${S.codeOpen ? "" : " hidden"}><input id="code" maxlength="24" value="${settings.hideCode ? "" : esc(S.lastCode)}" placeholder="ABCD-EFGH-JKMN-PQRS" aria-label="Room code" spellcheck="false" autocomplete="off" autocapitalize="characters" style="text-transform:uppercase"${masked}><button class="btn ghost" data-a="join">Join</button></div>
          ${(settings.server || "").trim() ? whereNote() : ""}` + nameRow();
    }
    const phoneRoom = () => header("Watch Together") + `
          <div id="conn"></div>
          <div id="now"><div id="nowTitle"></div><div id="nowHow"></div><div id="nowOpen"></div></div>
          <div id="share"></div>
          <div class="sec">People</div><div id="mems"></div>
          <div class="rules" id="rules"></div>
          <div class="foot"><div id="codeLine"></div><div id="nowWhere"></div></div>
          <button class="btn danger" data-a="leave">Leave room</button>`;

    const phoneShare = (text) => {
        const did = copyLabel(text, "") === "Copied";
        return navigator.share
            ? `<div class="acts"><button class="btn" data-a="share">${PHONE_ICON.share}Share invite</button><button class="btn ghost sq" data-copy="${esc(text)}" title="Copy invite" aria-label="${did ? "Copied" : "Copy invite"}">${did ? ICON.check : PHONE_ICON.copy}</button></div>`
            : `<button class="btn" data-copy="${esc(text)}">${did ? ICON.check + "Copied" : PHONE_ICON.copy + "Copy invite"}</button>`;
    };
    const phoneRules = (mode) => (isHost()
        ? `<button class="row" role="switch" aria-checked="${mode === "host"}" data-mode="${mode === "host" ? "shared" : "host"}"><span class="tx"><b>Only I control playback</b><small>${mode === "host" ? "Others can't play, pause or skip" : "Now everyone can play, pause and skip"}</small></span><span class="sw"></span></button>`
        : `<div class="row"><span class="tx"><small>${mode === "host" ? "Only the host can play, pause and skip" : "Everyone can play, pause and skip"}</small></span></div>`);
    // someone in the room: their state in words; the host can open them to hand over the room
    function phoneMember(m, { tip, cls, me, canPromote }) {
        const state = tip.replace(", in step with the room", "");
        const says = !m.host ? tip : /^The host/.test(tip) ? tip : "Host, " + state[0].toLowerCase() + state.slice(1);
        const inside = face(m.id, m.name, m.avatar) + `<span class="tx"><b>${esc(m.name)}${me ? " (you)" : ""}</b><small class="${(cls || "").trim()}">${esc(says)}</small></span>`;
        const c = `row${m.host ? " host" : ""}${cls === " gone" ? " gone" : ""}`, open = S.openMem === m.id;
        if (!canPromote) return `<div class="${c}">${inside}</div>`;
        return `<button class="${c}" data-mem="${esc(m.id)}" aria-expanded="${open}">${inside}${PHONE_ICON.more}</button>`
            + (open ? `<div class="extra"><button class="btn ghost" data-promote="${esc(m.id)}">Make host</button><div class="note">They'll be the host instead of you.</div></div>` : "");
    }

    function phoneError(text) { S.conn = "error"; S.connMsg = text; S.errShown = null; render(); }
    // one tap from the chat to the room: the invite is read from the clipboard
    function phonePaste() {
        const byHand = () => {
            S.pasteByHand = true;
            const row = root.getElementById("inviteRow"), box = root.getElementById("invite");
            if (row) row.hidden = false;
            if (box) box.focus();
            placePanel();
        };
        if (!navigator.clipboard || !navigator.clipboard.readText) { byHand(); return; }
        navigator.clipboard.readText().then((x) => {
            if (!x.trim()) phoneError("Nothing is copied yet. Copy the invite in your chat, then come back.");
            else if (!readInvite(x, true)) phoneError("What you copied isn't an invite. Copy the whole message in your chat, then come back.");
            else useInvite(x);
        }, byHand);
    }
    function phoneEditName(on) {
        const row = root.getElementById("nameRow"), edit = root.getElementById("nameEdit"), box = root.getElementById("name");
        if (!row) return;
        row.hidden = on; row.style.display = on ? "none" : ""; edit.hidden = !on;
        if (on) { box.focus(); box.select(); } else { root.getElementById("nameNow").textContent = settings.name; if (onTv()) tvFocus(row); }
        placePanel();
    }
