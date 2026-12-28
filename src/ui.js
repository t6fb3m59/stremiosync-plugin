    // --- UI
    // colours and motion follow Stremio's own styles and CSS variables
    const EYE = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>`;
    const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
    const ICON = {
        check: svg(`<path d="M5 12.5l4.5 4.5L19 7.5"/>`),
        play: svg(`<path d="M7 4.5v15l12.5-7.5z"/>`),
        pause: svg(`<path d="M8 5v14M16 5v14"/>`),
        away: svg(`<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/>`),
        same: svg(`<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M9 14l2 2 4-4"/>`),
        other: svg(`<path d="M14 3H6v18h12V7z"/><path d="M14 3v4h4"/><path d="M10 12l4 4M14 12l-4 4"/>`),
        wait: svg(`<path d="M6 3h12M6 21h12M8 3v3l4 6 4-6V3M8 21v-3l4-6 4 6v3"/>`),
        ahead: svg(`<path d="M4 6l7 6-7 6zM13 6l7 6-7 6z"/>`),
        pick: svg(`<path d="M9 6h11M9 12h11M9 18h11M4.5 6h.01M4.5 12h.01M4.5 18h.01"/>`),
        cant: svg(`<circle cx="12" cy="12" r="8.5"/><path d="M6 6l12 12"/>`),
    };
    const EYE_OFF = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/></svg>`;
    const SERVERS_CSS = `
.ssv{--ssv-fg:var(--foreground-color-primary,#fff);display:flex;flex-direction:column;gap:8px;margin:4px 0 20px;color:var(--ssv-fg)}
.ssv-row{border-radius:14px;background:color-mix(in srgb,var(--ssv-fg) 5%,transparent);border:1px solid transparent;padding:10px 12px}
.ssv-row.on{border-color:var(--accent-background-color,rgb(123,91,245))}
.ssv-top{display:flex;align-items:center;gap:10px}
.ssv-pick{all:unset;box-sizing:border-box;flex:none;width:18px;height:18px;border-radius:50%;border:2px solid color-mix(in srgb,var(--ssv-fg) 45%,transparent);cursor:pointer}
.ssv-row.locked .ssv-pick{opacity:.3;cursor:not-allowed}
.ssv-row.locked .ssv-name{cursor:default}
.ssv-row.locked .ssv-addr{opacity:.7}
.ssv-row.nudge{animation:ssv-nudge .3s ease}
.ssv-row.checking .ssv-st{opacity:.5}
@keyframes ssv-nudge{25%{transform:translateX(-3px)}75%{transform:translateX(3px)}}
@media (prefers-reduced-motion:reduce){.ssv-row.nudge{animation:none}}
.ssv-row.on .ssv-pick{border-color:var(--accent-background-color,rgb(123,91,245));background:radial-gradient(circle,var(--accent-background-color,rgb(123,91,245)) 0 4px,transparent 5px)}
.ssv-eye{all:unset;box-sizing:border-box;flex:none;cursor:pointer;width:36px;height:36px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;color:color-mix(in srgb,var(--ssv-fg) 60%,transparent)}
.ssv-eye:hover{background:color-mix(in srgb,var(--ssv-fg) 10%,transparent);color:var(--ssv-fg)}
.ssv-eye svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.ssv-pick:focus-visible,.ssv-eye:focus-visible,.ssv-btn:focus-visible{outline:2px solid var(--accent-background-color,rgb(123,91,245));outline-offset:2px}
.ssv-name{flex:1;min-width:0;cursor:pointer}
.ssv-addr{font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ssv-sub{font-size:.85em;color:color-mix(in srgb,var(--ssv-fg) 55%,transparent);margin-top:2px}
.ssv-kind{display:inline-block;font-size:.85em;line-height:1.5;padding:0 7px;margin-right:7px;border-radius:999px;background:color-mix(in srgb,var(--ssv-fg) 8%,transparent);color:color-mix(in srgb,var(--ssv-fg) 70%,transparent)}.ssv-sub.err{color:var(--danger-color,#ff8a8a)}
.ssv-btn{all:unset;box-sizing:border-box;flex:none;cursor:pointer;height:32px;padding:0 12px;border-radius:16px;background:color-mix(in srgb,var(--ssv-fg) 8%,transparent);font-size:.9em;display:inline-flex;align-items:center}
.ssv-btn:hover{background:color-mix(in srgb,var(--ssv-fg) 15%,transparent)}
.ssv-pass{display:flex;gap:8px;align-items:center;margin-top:10px;padding-left:28px}
.ssv input{box-sizing:border-box;flex:1;min-width:0;height:36px;margin:0;border-radius:18px;border:1px solid transparent;background:color-mix(in srgb,var(--ssv-fg) 8%,transparent);color:inherit;padding:0 14px;font-size:.95em;outline:none}
.ssv input:focus{border-color:var(--accent-background-color,rgb(123,91,245))}
.ssv input::placeholder{color:color-mix(in srgb,var(--ssv-fg) 45%,transparent)}
.ssv-add{display:flex;gap:8px;align-items:center}
.ssv-note{font-size:.85em;color:color-mix(in srgb,var(--ssv-fg) 55%,transparent);line-height:1.4}
`;
    const CSS = `
:host{all:initial;
 --ss-modal:var(--modal-background-color,rgba(15,13,32,1));--ss-fg:var(--foreground-color-primary,rgba(255,255,255,.9));
 --ss-accent:var(--accent-background-color,rgb(123,91,245));--ss-accent-fg:var(--accent-foreground-color,#fff);--ss-surface:var(--surface-background-color,rgba(255,255,255,.05));
 --ss-radius:var(--border-radius,.75rem);--ss-glow:var(--outer-glow,0 0 15px color-mix(in srgb,rgb(123,91,245) 37%,transparent));
 --ss-notice:var(--notice-color,rgba(246,199,0,1));--ss-notice-fg:var(--notice-foreground-color,rgb(12,11,17));
 --ss-action:var(--success-color,rgba(34,179,101,1));--ss-warning:var(--warning-color,rgba(255,165,0,1));--ss-danger:var(--danger-color,rgba(220,38,38,1));
 --ss-dim:color-mix(in srgb,var(--ss-fg) 60%,transparent);--ss-faint:color-mix(in srgb,var(--ss-fg) 45%,transparent);
 --ss-line:color-mix(in srgb,var(--ss-fg) 10%,transparent);--ss-ease:150ms ease}
[hidden]{display:none!important}
*{box-sizing:border-box;font-family:"PlusJakartaSans","Plus Jakarta Sans",Inter,"Segoe UI",system-ui,sans-serif}
.pill{position:fixed;z-index:2147483000;display:flex;align-items:center;gap:8px;height:36px;padding:0 14px 0 12px;border-radius:18px;
 background:var(--ss-modal);color:var(--ss-fg);font-size:13px;font-weight:600;cursor:pointer;user-select:none;box-shadow:var(--ss-glow);
 transition:background-color var(--ss-ease),transform var(--ss-ease)}
.pill:hover{background:color-mix(in srgb,var(--ss-modal) 88%,var(--ss-fg))} .pill:active{transform:scale(.97)}
.pill.dim{opacity:.22;transition:opacity 200ms} .pill.dim:hover{opacity:1;transition:none} .pill.dim.gone{opacity:0;pointer-events:none}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ss-faint);flex:none}
.pace{font-size:13px;font-weight:700;line-height:1;min-width:5.4em;white-space:nowrap;text-align:right;font-variant-numeric:tabular-nums;color:var(--ss-fg);transition:color 600ms ease}
.dot.ok{background:var(--ss-action);box-shadow:0 0 8px var(--ss-action)} .dot.wait{background:var(--ss-warning);animation:pulse 1s infinite} .dot.bad{background:var(--ss-danger)}
@keyframes pulse{50%{opacity:.35}}
.panel{position:fixed;z-index:2147483001;width:min(340px,calc(100vw - 20px));max-height:min(620px,calc(100vh - 24px));overflow:auto;border-radius:var(--ss-radius);padding:20px 20px 18px;
 background:var(--ss-modal);color:var(--ss-fg);font-size:13.5px;line-height:1.4;box-shadow:var(--ss-glow)}
.panel.inplayer{max-height:calc(100vh - 13rem);box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5));backdrop-filter:blur(15px)}
/* a phone on its side: the same sheet as Stremio's own player menus there */
.panel.side{top:0;right:0;bottom:0;left:auto;width:min(361px,60vw);max-height:none;border-radius:1.5rem 0 0 1.5rem;padding:0 calc(1rem + var(--safe-area-inset-right,0px)) 1rem 1rem;box-shadow:none;backdrop-filter:none;overscroll-behavior:contain}
.panel.side.opening{animation:sidein 300ms cubic-bezier(0,0,.2,1)}
.panel.side.closing{animation:sideout 200ms cubic-bezier(.32,0,.67,0) forwards}
/* a phone held upright: a sheet at the bottom */
.panel.sheet{left:0;right:0;bottom:0;top:auto;width:100%;max-height:calc(100vh - 56px);border-radius:2rem 2rem 0 0;padding:0 24px 24px;box-shadow:none;backdrop-filter:none;overscroll-behavior:contain}
.panel.sheet.opening{animation:sheetin 250ms cubic-bezier(0,0,.2,1)}
.panel.sheet.closing{animation:sheetout 200ms cubic-bezier(.32,0,.67,0) forwards}
.panel.side::-webkit-scrollbar,.panel.sheet::-webkit-scrollbar{width:0}
.scrim{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.5);animation:coverin 200ms ease-out}
.scrim.closing{animation:coverout 200ms ease-in forwards;pointer-events:none}
@keyframes sidein{from{transform:translateX(100%)}}
@keyframes sideout{to{transform:translateX(100%)}}
@keyframes sheetin{from{transform:translateY(100%)}}
@keyframes sheetout{to{transform:translateY(100%)}}
.panel.ohide{opacity:0;transition:opacity 200ms}
/* opens like Stremio's profile menu */
.panel.opening{animation:rise 350ms ease-in-out}
/* in the player: Stremio's 100 ms menu fade */
.panel.opening.quick{animation:pfade 100ms cubic-bezier(.32,0,.67,0)}
.panel.closing{animation:pfadeout 100ms cubic-bezier(.32,0,.67,0) forwards;pointer-events:none}
/* content fades in once the panel has its new size */
.panel.swap>*{animation:rise 350ms ease-in-out both}
.panel.swap.quick>*{animation:pfade 100ms cubic-bezier(.32,0,.67,0) both}
.panel::-webkit-scrollbar{width:6px}.panel::-webkit-scrollbar-thumb{background:var(--ss-line);border-radius:3px}
.hd{display:flex;align-items:center;gap:6px;margin-bottom:16px}
.hd h3{margin:0;font-size:16px;font-weight:700;flex:1;letter-spacing:.2px}
.x{background:none;border:0;color:var(--ss-dim);font-size:18px;cursor:pointer;line-height:1;padding:4px 6px;border-radius:8px;transition:background-color var(--ss-ease),color var(--ss-ease)}
.x.close{display:none}.panel.side .x.close{display:grid;place-items:center;color:var(--ss-fg);margin-right:-10px}.x.close .ic{width:22px;height:22px}
/* a mouse can't swipe the sheet away */
@media (hover:hover){.panel.sheet .x.close{display:grid;place-items:center;color:var(--ss-fg)}}
.panel.side .hd,.panel.sheet .hd{position:sticky;top:0;z-index:1;background:var(--ss-modal);margin:0}
.panel.side .hd{min-height:52px}.panel.side .hd h3{font-size:17px}
.panel.sheet .hd{min-height:76px;padding-top:24px}.panel.sheet .hd h3{font-size:20px}
.panel.sheet .hd::before{content:"";position:absolute;top:12px;left:calc(50% - 16px);width:32px;height:4px;border-radius:2px;background:var(--ss-faint)}
.x:hover{color:var(--ss-fg);background:var(--ss-surface)}
label{display:block;font-size:11px;font-weight:600;color:var(--ss-dim);margin:16px 0 7px;text-transform:uppercase;letter-spacing:.6px}
input,select{width:100%;height:40px;border-radius:var(--ss-radius);border:1px solid var(--ss-line);background:var(--ss-surface);color:var(--ss-fg);padding:0 12px;font-size:13.5px;outline:none;transition:border-color var(--ss-ease)}
input::placeholder{color:var(--ss-faint)}
input.masked{-webkit-text-security:disc}
input:focus,select:focus{border-color:var(--ss-accent)}
select option{background:var(--ss-modal)}
.seg{display:flex;background:var(--ss-surface);border-radius:var(--ss-radius);padding:3px;gap:3px}
.seg button{flex:1;height:34px;border:0;border-radius:calc(var(--ss-radius) - 3px);background:none;color:var(--ss-dim);font-weight:600;font-size:13px;cursor:pointer;transition:background-color var(--ss-ease),color var(--ss-ease)}
.seg button:hover{background:var(--ss-surface);color:var(--ss-fg)}
.seg button.on{background:var(--ss-surface);color:var(--ss-accent)}
.btn{width:100%;height:42px;margin-top:16px;border:0;border-radius:var(--ss-radius);background:var(--ss-accent);color:var(--ss-accent-fg);font-weight:700;font-size:14px;cursor:pointer;transition:background-color var(--ss-ease),filter var(--ss-ease)}
.btn:hover{filter:brightness(1.12)} .btn:disabled{opacity:.6;cursor:default}
.btn.ghost{background:var(--ss-surface);color:var(--ss-fg)} .btn.ghost:hover{filter:none;background:var(--ss-line)}
.btn.danger{background:color-mix(in srgb,var(--ss-danger) 16%,transparent);color:color-mix(in srgb,var(--ss-danger) 55%,var(--ss-fg))}
.btn.danger:hover{filter:none;background:color-mix(in srgb,var(--ss-danger) 26%,transparent)}
.btns{display:flex;gap:10px;margin-top:6px}.btns .btn{margin-top:16px}
.linkbtn{display:block;margin:14px auto 0;background:none;border:0;color:color-mix(in srgb,var(--ss-accent) 60%,var(--ss-fg));font-size:12.5px;font-weight:600;cursor:pointer;padding:2px 4px;transition:color var(--ss-ease)}
.linkbtn:hover{color:var(--ss-fg);text-decoration:underline}
.card{background:var(--ss-surface);border-radius:var(--ss-radius);padding:14px;margin-top:14px}
.invite .btn{margin-top:0}
.invite-acts{display:flex;gap:10px}.invite-acts .btn.danger{flex:0 0 auto;width:auto;padding:0 20px}
.code-line{display:flex;justify-content:space-between;align-items:baseline;margin-top:12px;font-size:12px;color:var(--ss-faint)}
.code-line .code{font-family:ui-monospace,Consolas,monospace;color:var(--ss-dim);letter-spacing:1px;user-select:text}
.code-line .code.hid{display:inline-block;filter:blur(4px);user-select:none}
.muted{color:var(--ss-dim);font-size:12.5px}
.note{color:var(--ss-dim);font-size:12px;margin-top:10px;line-height:1.45}.note b{color:var(--ss-fg);font-weight:600}
.ic{width:1.15em;height:1.15em;flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.note.how{margin-top:4px;display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px}.how .bit{display:inline-flex;align-items:center;gap:4px}
.addr{display:flex;align-items:center;gap:8px}
.copy{border:0;background:var(--ss-surface);color:var(--ss-fg);border-radius:var(--ss-radius);height:40px;padding:0 14px;cursor:pointer;font-size:12.5px;font-weight:600;white-space:nowrap;flex:none;transition:background-color var(--ss-ease)}
.addr input{flex:1;min-width:0}.copy:hover{background:var(--ss-line)}
.ok{color:var(--ss-action)}.warn{color:var(--ss-warning)}.err{color:color-mix(in srgb,var(--ss-danger) 60%,var(--ss-fg))}
.mem{display:flex;align-items:center;gap:12px;padding:7px 0}
.av{position:relative;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:13px;flex:none}
.av img{position:absolute;inset:0;width:100%;height:100%;border-radius:50%;object-fit:cover}
.mem .nm{flex:1;min-width:0;display:flex;align-items:center;gap:6px;font-weight:600}
.mem .who{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.you{flex:none;font-size:11px;font-weight:600;color:var(--ss-faint)}
.mem.host .av{box-shadow:0 0 0 2px var(--ss-notice)}
.mem.gone .av{opacity:.45;filter:grayscale(1);box-shadow:none}.mem.gone .who{opacity:.6}
.right{min-width:84px;flex:none;position:relative;display:flex;justify-content:flex-end;align-items:center;gap:8px;min-height:28px}
.tag{font-size:12px;color:var(--ss-dim);white-space:nowrap;display:inline-flex;align-items:center;gap:4px;cursor:default}.tag .ic{width:16px;height:16px}.tag.wait{color:var(--ss-notice)}
.mk{display:none;height:28px;padding:0 11px;border-radius:calc(var(--ss-radius) - 3px);border:1px solid color-mix(in srgb,var(--ss-notice) 50%,transparent);background:color-mix(in srgb,var(--ss-notice) 8%,transparent);color:var(--ss-notice);font-size:12px;font-weight:700;white-space:nowrap;cursor:pointer;transition:background-color var(--ss-ease),color var(--ss-ease)}
.mem.can:hover .mk{display:block;order:-1}.mk:hover{background:var(--ss-notice);color:var(--ss-notice-fg)}
.tg{width:36px;height:21px;border-radius:11px;background:var(--ss-line);position:relative;cursor:pointer;border:0;flex:none;transition:background-color var(--ss-ease)}
.tg::after{content:"";position:absolute;top:3px;left:3px;width:15px;height:15px;border-radius:50%;background:var(--ss-fg);transition:left var(--ss-ease)}
.tg.on{background:var(--ss-accent)}.tg.on::after{left:18px;background:var(--ss-accent-fg)}
${SERVERS_CSS}
.pref{margin-top:16px}.pref select,.pref input{margin-top:8px}.pref.row-pref{display:flex;align-items:flex-start;gap:14px}.pref .pl{flex:1}
.now{font-weight:700;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.now.idle{color:var(--ss-dim)}
.rule-label{font-size:12.5px;color:var(--ss-fg);margin:12px 0 6px}.rule-label:first-child{margin-top:0}
.rule-seg button{height:30px;font-size:12.5px}
.rule{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:4px 0;font-size:12.5px;color:var(--ss-fg)}
.rule-val{color:var(--ss-dim);white-space:nowrap}
.seg.mini{display:inline-flex;padding:2px;gap:2px}.seg.mini button{flex:none;height:24px;padding:0 10px;font-size:11.5px;border-radius:calc(var(--ss-radius) - 4px)}
.cover{position:fixed;inset:0;z-index:2147483003;display:grid;place-items:center;background:var(--background-color-primary,rgb(12,11,17));animation:coverin 180ms ease-out}
.cover.leaving{animation:coverout 250ms ease-in forwards}
.cover .cover-card{animation:rise 350ms ease-in-out}
.cover.leaving .cover-card{animation:cardout 250ms ease-in forwards}
.cover-card{display:flex;flex-direction:column;align-items:center;gap:12px;width:min(360px,calc(100vw - 32px));text-align:center;color:var(--ss-fg)}
.cover-title{font-size:18px;font-weight:700;line-height:1.3;text-wrap:balance}
.cover-sub{font-size:13px;color:var(--ss-dim)}
.cover-card .btn{width:auto;padding:0 18px;height:36px;margin-top:6px;font-size:13px}
.cover-spin{width:34px;height:34px;border-radius:50%;border:3px solid var(--ss-line);border-top-color:var(--ss-accent);animation:spin 900ms linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
@media (prefers-reduced-motion:reduce){.panel.sheet,.panel.side,.scrim{animation:none!important}.cover,.cover.leaving,.cover.leaving .cover-card{animation:none}.cover .cover-card,.panel.opening:not(.quick),.panel.swap:not(.quick)>*{animation-name:rise-still}.cover-spin{animation-duration:3s}}
.wait{position:fixed;left:50%;top:58%;transform:translate(-50%,-50%);z-index:2147483001;width:min(340px,calc(100vw - 32px));box-sizing:border-box;
 display:flex;flex-direction:column;align-items:center;gap:10px;padding:18px 20px 16px;border-radius:var(--ss-radius);overflow:hidden;text-align:center;
 background:color-mix(in srgb,var(--ss-modal) 82%,transparent);backdrop-filter:blur(15px);-webkit-backdrop-filter:blur(15px);color:var(--ss-fg);
 box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5));border:1px solid var(--ss-line);animation:waitin 200ms ease-out;transition:opacity 300ms ease,border-color 300ms ease}
.wait.leaving{animation:waitout 200ms ease-in forwards}
.wait.idle{opacity:.55}
.wait.pulse{border-color:var(--ss-accent);animation:waitpulse 600ms ease}
@keyframes waitin{from{opacity:0;transform:translate(-50%,calc(-50% + 8px))}to{opacity:1;transform:translate(-50%,-50%)}}
@keyframes coverin{from{opacity:0}to{opacity:1}}
@keyframes coverout{to{opacity:0}}
@keyframes pfade{from{opacity:0}}
@keyframes pfadeout{to{opacity:0}}
@keyframes cardout{to{opacity:0;transform:scale(.97)}}
/* Stremio's fade-in, and its reduced-motion version */
@keyframes rise{0%,40%{opacity:0;transform:translateY(4px)}70%{opacity:.6;transform:translateY(2px)}100%{opacity:1;transform:translateY(0)}}
@keyframes rise-still{0%,40%{opacity:0}70%{opacity:.6}100%{opacity:1}}
@keyframes waitout{to{opacity:0;transform:translate(-50%,calc(-50% + 8px))}}
@keyframes waitpulse{0%,100%{box-shadow:0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5))}35%{box-shadow:0 0 0 3px color-mix(in srgb,var(--ss-accent) 55%,transparent),0 0 2.7rem var(--drop-shadow-color,rgba(0,0,0,.5))}}
.wait-people{display:flex;justify-content:center;gap:10px;flex-wrap:wrap;min-height:34px}
.wp{position:relative;width:34px;flex:none}
.wp .av{width:34px;height:34px;box-shadow:0 0 0 2px color-mix(in srgb,var(--ss-accent) 70%,transparent);animation:breathe 2.2s ease-in-out infinite}
.wp-check{position:absolute;right:-3px;bottom:-3px;width:16px;height:16px;border-radius:50%;display:none;place-items:center;font-size:10px;font-weight:800;
 background:var(--ss-action);color:var(--ss-modal);box-shadow:0 0 0 2px var(--ss-modal)}
.wp-check .ic{width:11px;height:11px;stroke-width:3.5}
.wp.gone .av{opacity:.45;filter:grayscale(1);animation:none;box-shadow:0 0 0 2px var(--ss-line)}
.wp.done{animation:wpout 600ms ease forwards}.wp.done .wp-check{display:grid}.wp.done .av{animation:none;box-shadow:0 0 0 2px var(--ss-action)}
@keyframes wpout{0%,55%{opacity:1;width:34px;margin-left:0;transform:none}100%{opacity:0;width:0;margin-left:-10px;transform:scale(.6)}}
@keyframes breathe{0%,100%{box-shadow:0 0 0 2px color-mix(in srgb,var(--ss-accent) 70%,transparent)}50%{box-shadow:0 0 0 5px color-mix(in srgb,var(--ss-accent) 22%,transparent)}}
.wait-title{font-size:15px;font-weight:700;line-height:1.3;text-wrap:balance}
.wait-sub{font-size:12.5px;color:var(--ss-dim);font-variant-numeric:tabular-nums}
.wait-act{display:flex;gap:8px;width:100%}.wait-act .btn{margin-top:4px;height:38px;font-size:13.5px}
.wait-bar{position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--ss-line)}
.wait-bar i{display:block;height:100%;background:var(--ss-accent);transform-origin:left;transition:transform 300ms linear}
@media (prefers-reduced-motion:reduce){.wait,.wait.leaving,.wait.pulse{animation:none}.wp .av{animation:none}.wait-bar i{transition:none}.wp.done{animation:none;display:none}}
.panel.sheet~.toasts{bottom:auto;top:24px}.panel.side:not([hidden])~.toasts{left:calc((100vw - min(361px,60vw))/2)}
.toasts{position:fixed;left:50%;bottom:110px;transform:translateX(-50%);z-index:2147483002;display:flex;flex-direction:column;align-items:center;gap:6px;pointer-events:none}
.toast{background:var(--ss-modal);color:var(--ss-fg);padding:10px 16px;border-radius:var(--ss-radius);font-size:12.5px;font-weight:600;box-shadow:var(--ss-glow);backdrop-filter:blur(10px)}
.sec{font-size:11px;font-weight:700;color:var(--ss-faint);text-transform:uppercase;letter-spacing:.7px;margin:22px 0 8px}
.banner{margin-top:14px;padding:10px 12px;border-radius:var(--ss-radius);font-size:12px;background:color-mix(in srgb,var(--ss-warning) 12%,transparent);color:color-mix(in srgb,var(--ss-warning) 70%,var(--ss-fg))}
.err-box{background:color-mix(in srgb,var(--ss-danger) 14%,transparent);color:color-mix(in srgb,var(--ss-danger) 50%,var(--ss-fg))}
/* touch: nothing waits for a hover, and everything is big enough for a finger */
@media (hover:none){.mem.can .mk{display:block;order:-1;height:40px;padding:0 16px;border-radius:20px;font-size:13px}.mk:hover{background:color-mix(in srgb,var(--ss-notice) 8%,transparent);color:var(--ss-notice)}
 .mem{min-height:56px;gap:16px}.av{width:40px;height:40px;font-size:16px}.mem .nm{font-size:15px}.you{font-size:13px}
 .tag{min-width:40px;min-height:40px;font-size:13px;justify-content:flex-end}.tag .ic{width:20px;height:20px}.x{min-width:48px;min-height:48px}.linkbtn{min-height:48px;font-size:14px;margin-top:8px}
 input,select{height:52px;font-size:16px;padding:0 16px;border-radius:14px}label,.sec{font-size:14px;font-weight:500;text-transform:none;letter-spacing:0;color:var(--ss-dim)}
 select{appearance:none;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(-45deg,transparent 50%,currentColor 50%);background-size:6px 6px;background-position:calc(100% - 24px) 24px,calc(100% - 18px) 24px;background-repeat:no-repeat}
 .seg{border-radius:26px;padding:4px}.seg button,.rule-seg button{height:44px;font-size:15px;border-radius:22px}.seg button.on{background:var(--ss-line)}
 .btn{height:52px;font-size:16px;border-radius:26px}.copy{height:52px;padding:0 20px;font-size:15px;border-radius:26px}
 .note,.muted{font-size:14px}.rule-label,.rule{font-size:15px}.now{font-size:17px}.code-line{font-size:13px}.card{border-radius:20px;padding:16px}
 .panel.side input,.panel.side select,.panel.side .copy,.panel.side .btn{height:46px}.panel.side select{background-position:calc(100% - 24px) 21px,calc(100% - 18px) 21px}
 .panel.side .seg{padding:3px;margin-top:12px!important}.panel.side .seg button{height:40px}
 .panel.side label{margin:10px 0 5px}.panel.side .btn{margin-top:12px}.panel.side .invite .btn{margin-top:0}.panel.side .note{font-size:13px;margin-top:8px;line-height:1.35}.panel.side .linkbtn{margin-top:0}.panel.side .sec{margin-top:16px}
 .tg{margin:6px 0}.tg::before{content:"";position:absolute;inset:-12px -6px}}
`;
    let root, pill, panel, scrim, toasts, uiBuilt = false, lastView = "", lastPhone = false;
    const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    const COLORS = ["#7b5bf5", "#3ddc84", "#ff6b9a", "#4cc9f0", "#b388ff", "#2ec4b6", "#a3e635", "#f472b6"]; // no yellow: it marks the host
    const colorFor = (id) => { let h = 0; for (const c of String(id)) h = (h * 31 + c.charCodeAt(0)) | 0; return COLORS[Math.abs(h) % COLORS.length]; };

