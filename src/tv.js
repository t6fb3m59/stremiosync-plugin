    // --- the panel on a TV: a sheet you walk through with the remote, built around the room code. Nobody pastes on a TV
    const onTv = () => !!window.StremioEnhancedAPI && window.StremioEnhancedAPI.device === "tv";
    const TV_CSS = `
.panel.tv{width:min(420px,60vw);scroll-padding:80px 0 24px}.panel.tv .hd .x.close{display:none}
.tv :focus{outline:3px solid var(--ss-fg);outline-offset:2px}.tv .row{border-radius:14px}.tv .row:focus{outline-offset:4px}
.tv .code-big{margin:14px 0 6px;padding:16px 0;border-radius:18px;background:var(--ss-surface);text-align:center;font:600 27px/1.2 ui-monospace,monospace;letter-spacing:.02em;color:var(--ss-fg)}
.tv .sec+.field{margin-top:6px}.tv .field input{text-transform:uppercase;font-size:17px;letter-spacing:.02em}.tv #nameEdit input{text-transform:none;letter-spacing:0}
`;
    const tvIdle = () => header("Watch Together") + `
          <p class="lead">Play, pause and skip together with friends, everyone on their own device.</p>
          <button class="btn" data-a="create">Create a room</button>
          <div id="err"></div>
          <div class="sec">Or join with a room code</div>
          <div class="field"><input id="code" maxlength="24" value="${settings.hideCode ? "" : esc(S.lastCode && Nostr.showCode(S.lastCode))}" placeholder="ABCD-EFGH-JKMN-PQRS" aria-label="Room code" spellcheck="false" autocomplete="off" autocapitalize="characters" enterkeyhint="go"${settings.hideCode ? ' class="masked"' : ""}><button class="btn ghost" data-a="join">Join</button></div>
          ${(settings.server || "").trim() ? whereNote() : ""}` + nameRow();
    const tvCode = (code) => (settings.hideCode && !S.codeShown
        ? `<button class="btn" data-a="tvcode">Show the room code</button>`
        : `<div class="code-big">${esc(Nostr.showCode(code))}</div>`)
        + `<div class="note">Friends open Watch Together and join with this code.</div>`;

    const TV_KEYS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
    const tvStops = () => [...panel.querySelectorAll("button,input,select")].filter((e) => e.offsetParent && !e.disabled);
    let tvLast = "";   // what had the focus, for when the panel is drawn anew
    const tvName = (e) => e.id || Object.entries(e.dataset).map(([k, v]) => k + (k === "mode" ? "" : v)).join();
    function tvFocus(e) { if (!e) return; e.focus({ preventScroll: true }); e.scrollIntoView({ block: "nearest" }); }
    function tvKeep(asked) {
        if (!onTv() || !S.open || root.activeElement) return;
        const all = tvStops(), first = all[0];
        // a second OK after joining shouldn't leave the room
        tvFocus(all.find((e) => tvName(e) === tvLast) || (asked || (first && first.dataset.a !== "leave") ? first : null));
    }
    function startTv() {
        if (!onTv()) return;
        panel.addEventListener("focusin", ({ target: t }) => {
            tvLast = tvName(t);
            if (t.id === "code" && t.value === Nostr.showCode(S.lastCode || "")) t.select();   // typing replaces the last room's code
        });
        window.addEventListener("keydown", (e) => {
            if (e.key === "Enter" && dock && document.activeElement === dock) { e.preventDefault(); e.stopImmediatePropagation(); toggle(); return; }
            const way = TV_KEYS[e.key];
            if (!S.open || !way) return;
            e.preventDefault(); e.stopImmediatePropagation();
            const from = root.activeElement;
            if (!from) { tvKeep(true); return; }
            const mid = (x) => { const r = x.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, a = mid(from);
            let best = null, least = Infinity;
            for (const x of tvStops()) {
                const b = mid(x), ahead = (b[0] - a[0]) * way[0] + (b[1] - a[1]) * way[1], off = Math.abs((b[0] - a[0]) * way[1]) + Math.abs((b[1] - a[1]) * way[0]);
                if (x === from || ahead < 12 || (way[0] && off > 20)) continue;
                if (ahead + off * 0.2 < least) { least = ahead + off * 0.2; best = x; }
            }
            if (best) tvFocus(best); else if (way[1]) panel.scrollBy({ top: way[1] * 120 });
        }, true);
    }
