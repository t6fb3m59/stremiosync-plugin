    // --- servers
    // replaces Stremio Enhanced's plain Server field, which can't hold passwords
    function serversHTML() {
        const rows = [{ addr: "", title: "Public Nostr relays", sub: "End-to-end encrypted, nothing to set up" }].concat(settings.servers.map((x) => ({ addr: x.addr })));
        return `<div class="ssv-note">Pick where new rooms go. Invites open their room wherever it is. A server that needs a password asks for it here, once. It's kept for that server and never sent: the plugin proves it.</div>` + rows.map((r) => {
            const on = (settings.server || "") === r.addr;
            // a server can be picked once it's known to work: open, or with a password it accepted
            let sub = esc(r.sub || ""), bad = false, pass = "", why = "", checking = false;
            if (r.addr) {
                const t = knownTarget(r.addr);
                if (!t) { sub = "Checking…"; why = "Still checking this server"; resolveTarget(r.addr).then(() => redrawServers(), () => redrawServers()); }
                else if (t.err) { sub = esc(t.err); bad = true; why = "Can't be used: see below its name"; }
                else if (t.nostr) sub = "Your Nostr relays, end-to-end encrypted";
                else {
                    const kind = `<span class="ssv-kind">StremioSync server</span>`;
                    let st = serverTests.get(t.url);
                    if (!st || (st.at && Date.now() - st.at > 60000)) { retestServer(t.url, true); st = serverTests.get(t.url); }
                    const field = (ph) => `<div class="ssv-pass"><input type="password" data-ssv-pass="${esc(t.url)}" data-label="${esc(t.label)}" autocomplete="new-password" spellcheck="false" placeholder="${ph}" aria-label="Password for ${esc(t.label)}"><button type="button" class="ssv-eye" data-ssv="eye" aria-pressed="false" aria-label="Show password" title="Show password">${EYE}</button></div>`;
                    const forget = `<div class="ssv-pass"><button class="ssv-btn" data-ssv="forget" data-url="${esc(t.url)}">Forget the password</button></div>`;
                    why = { open: "", ok: "", checking: "Still checking this server", needs: "Enter its password first", wrong: "Enter the right password first",
                        busy: "Enter its password again in a minute" }[st.state] ?? "Can't be used: see below its name";
                    ({
                        checking: () => { sub = kind + "Checking…"; },
                        open: () => { sub = kind + "No password needed"; },
                        ok: () => { sub = kind + "Password saved"; pass = forget; },
                        needs: () => { sub = kind + "Needs a password"; pass = field("Password"); },
                        wrong: () => { sub = kind + "That password didn't work"; bad = true; pass = field("Password"); },
                        busy: () => { sub = kind + "Too many wrong passwords were tried on this server: try again in a minute"; bad = true; pass = field("Password"); },
                        version: () => { sub = kind + "Runs a different StremioSync release: update the plugin or the server"; bad = true; },
                        unsound: () => { sub = kind + "Doesn't log in safely: not trusted"; bad = true; },
                        unreachable: () => { sub = "Can't reach it over wss://: check the address and its HTTPS certificate"; bad = true; },
                    }[st.state === "checking" && st.was ? st.was : st.state] || (() => {}))();
                    checking = st.state === "checking";
                    const tagged = sub.startsWith(kind);
                    sub = (tagged ? kind : "") + `<span class="ssv-st">${tagged ? sub.slice(kind.length) : sub}</span>`;
                }
            }
            const locked = !!why && !on;
            return `<div class="ssv-row${on ? " on" : ""}${locked ? " locked" : ""}${checking ? " checking" : ""}"><div class="ssv-top">`
                + `<button class="ssv-pick" data-ssv="use" data-addr="${esc(r.addr)}" role="radio" aria-checked="${on}"${locked ? ` aria-disabled="true"` : ""} title="${locked ? esc(why) : "Use for new rooms"}"></button>`
                + `<div class="ssv-name" data-ssv="use" data-addr="${esc(r.addr)}"${locked ? ` title="${esc(why)}"` : ""}><div class="ssv-addr">${esc(r.title || r.addr)}</div><div class="ssv-sub${bad ? " err" : ""}">${sub}</div></div>`
                + (r.addr ? `<button class="ssv-btn" data-ssv="remove" data-addr="${esc(r.addr)}">Remove</button>` : "")
                + `</div>${pass}</div>`;
        }).join("") + `<div class="ssv-add"><input data-ssv-new placeholder="Add a server, or wss:// relays" spellcheck="false" autocomplete="off"><button class="ssv-btn" data-ssv="add">Add</button></div>`;
    }
    const serverBoxes = new Set();
    function mountServers(box) {
        box.classList.add("ssv");
        box.innerHTML = serversHTML();
        serverBoxes.add(box);
        box.addEventListener("click", (e) => {
            const b = e.target.closest("[data-ssv]");
            if (!b || !box.contains(b)) return;
            e.preventDefault(); e.stopPropagation();
            const act = b.dataset.ssv;
            if (act === "eye") {
                const f = b.parentElement.querySelector("input"), show = f.type === "password";
                f.type = show ? "text" : "password";
                b.setAttribute("aria-pressed", String(show));
                b.title = show ? "Hide password" : "Show password";
                b.setAttribute("aria-label", b.title);
                b.innerHTML = show ? EYE_OFF : EYE;
                f.focus();
                return;
            }
            if (act === "use") {
                const row = b.closest(".ssv-row");
                // not usable yet: point at what's needed instead
                if (row && row.classList.contains("locked")) {
                    const f = row.querySelector("[data-ssv-pass]");
                    if (f) f.focus();
                    row.classList.remove("nudge"); void row.offsetWidth; row.classList.add("nudge");
                    return;
                }
                useServer(b.dataset.addr);
            }
            else if (act === "remove") { removeServer(b.dataset.addr); redrawServers(); }
            else if (act === "forget") forgetPassword(b.dataset.url).then(() => note("a saved server password was forgotten"));
            else if (act === "add") addTyped(box);
        });
        box.addEventListener("keydown", (e) => {
            if (e.key !== "Enter") return;
            if (e.target.matches("[data-ssv-new]")) { e.preventDefault(); addTyped(box); }
            else if (e.target.matches("[data-ssv-pass]")) { e.preventDefault(); savePass(e.target); }
        });
        // the eye keeps the cursor in the field, and moving to it isn't leaving the field
        box.addEventListener("mousedown", (e) => { if (e.target.closest(".ssv-eye")) e.preventDefault(); });
        box.addEventListener("focusout", (e) => {
            if (!e.target.matches("[data-ssv-pass]")) return;
            if (e.relatedTarget && e.relatedTarget.parentElement === e.target.parentElement) return;
            savePass(e.target);
        });
        // keep Stremio's shortcuts out of these inputs
        ["keydown", "keyup", "keypress"].forEach((ev) => box.addEventListener(ev, (e) => { if (e.target && e.target.tagName === "INPUT") e.stopPropagation(); }));
    }
    function savePass(input) {
        const pw = input.value;
        input.value = "";
        if (!pw) return;
        setPassword(input.dataset.ssvPass, pw).then((r) => note("password for", input.dataset.label + ":", r.state), (e) => { log.warn("couldn't check the password:", e); retestServer(input.dataset.ssvPass); });
    }
    function addTyped(box) {
        const el = box.querySelector("[data-ssv-new]"), v = el ? el.value.trim() : "";
        if (!v) return;
        el.value = "";
        addServer(v);
        redrawServers();
    }
    // don't redraw under someone typing
    function redrawServers() {
        for (const box of [...serverBoxes]) {
            if (!box.isConnected) { serverBoxes.delete(box); continue; }
            const ae = box.getRootNode().activeElement;
            if (ae && box.contains(ae) && ae.tagName === "INPUT" && ae.value) { setTimeout(redrawServers, 1000); continue; }
            box.innerHTML = serversHTML();
        }
    }
    function enhanceSettingsPage() {
        const field = document.querySelector('input.plugin-setting-input[data-key="server"]');
        if (!field || field.dataset.ssv) return;
        const page = field.closest('[id$="-settings-modal"]');
        if (!page || !page.querySelector('[data-key="autoSource"]')) return;
        const row = field.closest(".enhanced-option");
        if (!row) return;
        field.dataset.ssv = "1";
        if (!document.getElementById("stremiosync-servers-css")) {
            const st = document.createElement("style");
            st.id = "stremiosync-servers-css"; st.textContent = SERVERS_CSS;
            document.head.appendChild(st);
        }
        field.value = settings.server || "";
        const wrap = document.createElement("div");
        wrap.className = "enhanced-option";
        wrap.style.cssText = "display:block;margin-bottom:20px";
        wrap.innerHTML = `<div class="enhanced-option-label" style="font-size:1.1em;line-height:1.4;margin-bottom:8px">Servers</div>`;
        const box = document.createElement("div");
        wrap.appendChild(box);
        mountServers(box);
        row.after(wrap);
        row.style.display = "none";
    }

