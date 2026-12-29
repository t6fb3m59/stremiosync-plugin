    // --- room clock (clock:begin)
    // NTP-style offset on a monotonic clock, filtered and slewed
    const Clock = (function () {
        // performance.now() stands still while a phone sleeps, and the room doesn't: the wall clock says for how long.
        // Elsewhere a leap of the wall clock is just someone setting it
        const sleeps = () => typeof window !== "undefined" && !!window.StremioEnhancedAPI && window.StremioEnhancedAPI.platform === "android";
        let slept = 0, lag = null;
        const mono = () => {
            const p = performance.now(), l = Date.now() - p;
            if (lag !== null && l - lag > 300 && sleeps()) slept += l - lag;
            lag = l;
            return performance.timeOrigin + p + slept;
        };
        const WINDOW = 64, RECENT = 16, SLEW = 0.005, STEP_MS = 50, SKEW_SPAN_MS = 20000, MAX_SKEW = 500e-6;
        const median = (a) => { const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
        function create() {
            let samples = [], offset = 0, ready = false, lastSlew = 0, target = 0, odd = 0;
            function stats() {
                const recent = samples.slice(-RECENT);
                const minDelay = Math.min(...recent.map((x) => x.delay));
                const jitter = median(recent.map((x) => x.delay - minDelay));
                return { minDelay, jitter };
            }
            function estimate(now) {
                if (!samples.length) return null;
                const { minDelay, jitter } = stats();
                const good = samples.filter((x) => x.delay <= minDelay + Math.max(4, 3 * jitter));
                if (good.length >= 6 && good[good.length - 1].t - good[0].t >= SKEW_SPAN_MS) {
                    const tm = good.reduce((a, x) => a + x.t, 0) / good.length, om = good.reduce((a, x) => a + x.off, 0) / good.length;
                    let sxx = 0, sxy = 0;
                    for (const x of good) { sxx += (x.t - tm) ** 2; sxy += (x.t - tm) * (x.off - om); }
                    const b = sxx > 0 ? sxy / sxx : 0;
                    if (Math.abs(b) <= MAX_SKEW) return om + b * (now - tm);
                }
                const best = samples.slice(-RECENT).sort((a, b) => a.delay - b.delay).slice(0, 4);
                return median(best.map((x) => x.off));
            }
            function update(now) {
                const est = estimate(now);
                if (est === null) return;
                target = est;
                if (!ready || Math.abs(target - offset) > STEP_MS) { offset = target; ready = true; lastSlew = now; return; }
                const max = SLEW * Math.max(0, now - lastSlew);
                lastSlew = now;
                offset += Math.max(-max, Math.min(max, target - offset));
            }
            return {
                // t0 sent, t1/t2 at the room, t3 received
                add(t0, t1, t2, t3) {
                    if (![t0, t1, t2, t3].every(Number.isFinite) || t2 < t1) return false;
                    const delay = (t3 - t0) - (t2 - t1);
                    if (delay < 0 || delay > 10000) return false;
                    const off = ((t1 - t0) + (t2 - t3)) / 2;
                    // a reading is off by half its delay at most: beyond that, twice in a row, one of the clocks jumped
                    if (ready && Math.abs(off - offset) > (delay + stats().minDelay) / 2 + 100) { if (++odd < 2) return false; samples = []; ready = false; }
                    odd = 0;
                    samples.push({ t: t3, off, delay });
                    if (samples.length > WINDOW) samples.shift();
                    update(t3);
                    return true;
                },
                update,
                reset() { samples = []; ready = false; offset = 0; odd = 0; },
                get offset() { return offset; },
                get ready() { return ready; },
                toRoom: (t) => t + offset,
                toLocal: (t) => t - offset,
                // half the best round trip, plus jitter
                oneWay() { if (!samples.length) return undefined; const { minDelay, jitter } = stats(); return Math.round(minDelay / 2 + 2 * jitter); },
                info() { if (!samples.length) return { samples: 0 }; const { minDelay, jitter } = stats(); return { samples: samples.length, offsetMs: +offset.toFixed(2), targetMs: +target.toFixed(2), minRttMs: +minDelay.toFixed(2), jitterMs: +jitter.toFixed(2) }; },
            };
        }
        return { mono, create };
    })();
    // (clock:end)

