// engine/gl-auto.js — GL graphics AUTO (no DOM; render only, never read by the sim). Walks a ladder of steps (TUNING.render.gl.auto
// .steps: [tier, dpr], cheapest first) from the measured frame interval. docs/renderer-gl-perf.md "AUTO".
//   - start: the device's saved step, else its first-launch GPU benchmark pick (renderer-gl bench()), else `start` (never the top);
//   - windows of `win` frame intervals (0.5 s); a window is BAD when its trimmed mean (the `trim` worst intervals dropped: one
//     GC / upload hitch is not a trend) > ref · lag, GOOD when ≤ ref · smooth (ref = the display's draw interval: the lowest window
//     median, clamped to [1/60, 1/minHz] s, or 1/30 s while capped);
//   - down fast: `downAfter` bad window(s) -> one step down, two when the trimmed mean > ref · worse; the failed step becomes the
//     ceiling; `cool` s between two steps down, the first `warm` s after any step (re-tier, compile) only learn;
//   - up slowly: `upAfter` good windows in a row below the ceiling -> one step up;
//   - 30 fps cap only below step 0 and only on a sustained drop: `capAfter` s of windows in a row whose MEDIAN misses vsync (most
//     frames late, not a few hitches); the cap is lifted for a retry after `retry` s (doubling after each failed retry);
//   - CPU lock: the sim + logic + draw JS alone can't fit a 60 fps frame (median `work60` > cpu60 for `lockAfter` s of windows) ->
//     30 fps for good on this device (saved, no retries; the graphics steps still adapt under the cap).
// Memory (per device, glue localStorage): { step, ceil, cap, age, lock, bench }; every `relax` launches without a step down
// undoes one step (cap -> one ceiling step); the lock and the benchmark stay.
export function createGlAuto(P, mem = null) {
  const top = P.steps.length - 1, start = Math.min(top, P.start ?? 2), B = mem && mem.bench && Number.isInteger(mem.bench.pick) ? mem.bench : null;
  const A = { step: start, ceil: top, cap: 0, lock: 0, age: 0, bench: B, ivs: new Float32Array(P.win), wk: new Float32Array(P.win), n: 0, nw: 0, t: 0,
    since: -P.cool, sinceDown: -P.cool, ref: Infinity, bad: 0, good: 0, slow: 0, cpuBad: 0, capT: 0, retries: 0, med: 0, mean: 0, work60: 0, log: [], why: '' };
  if (B) { A.step = Math.min(top, B.pick); A.ceil = Math.min(top, B.pick + 1); }
  if (mem && Number.isInteger(mem.step) && mem.step >= 0) {
    A.step = Math.min(top, mem.step); A.ceil = Math.min(top, Math.max(A.step, mem.ceil | 0)); A.lock = mem.lock ? 1 : 0; A.cap = A.lock || mem.cap === 30 ? 30 : 0; A.age = (mem.age | 0) + 1;
    if (A.age >= P.relax) { A.age = 0; if (A.cap && !A.lock) A.cap = 0; else A.ceil = Math.min(top, A.ceil + 1); }
  }
  /** Saved state (memory). */
  A.mem = () => ({ step: A.step, ceil: A.ceil, cap: A.cap, age: A.age, lock: A.lock, bench: A.bench });
  /** Run start / respawn: the next `warm` s only learn (load hitches, first frames). */
  A.hold = () => { A.since = A.t; A.n = 0; A.nw = 0; A.bad = A.good = A.slow = 0; };
  const note = s => { A.why = s; A.log.push(s); if (A.log.length > 40) A.log.shift(); };
  /** One frame interval (ms) + that frame's CPU work scaled to a 60 fps frame (ms, optional). Returns -1 / +1 when the step or
   *  cap changed this frame (the caller applies steps[A.step] + A.cap), else 0. */
  A.tick = (dt, work60) => {
    if (!(dt > 0 && dt < 100)) return 0;                              // pauses, hidden tab, loads: not a frame
    A.t += dt / 1000; A.ivs[A.n++] = dt;
    if (work60 > 0 && A.nw < P.win) A.wk[A.nw++] = work60;
    if (A.n < P.win) return 0;
    A.n = 0;
    const s = Array.from(A.ivs).sort((a, b) => a - b), m = s[P.win >> 1];
    let sum = 0, span = 0; for (let i = 0; i < P.win; i++) { span += s[i]; if (i < P.win - P.trim) sum += s[i]; } span /= 1000;   // span: this window's s
    const mean = sum / (P.win - P.trim); A.med = m; A.mean = mean;
    const nw = A.nw; A.nw = 0;
    if (A.t - A.since < P.warm) return 0;                             // just after a step / load: learn only
    A.ref = Math.min(A.ref, Math.max(4, m));
    const ref = A.cap ? Math.max(Math.min(A.ref, 1000 / P.minHz), 1000 / A.cap) : Math.max(Math.min(A.ref, 1000 / P.minHz), 1000 / 60);
    if (mean > ref * P.lag) { A.bad++; A.good = 0; } else if (mean <= ref * P.smooth) { A.good++; A.bad = 0; } else { A.bad = 0; A.good = 0; }
    A.slow = !A.cap && m > ref * P.capMed ? A.slow + span : 0;           // sustained: most frames of the window missed vsync
    if (nw >= P.win >> 1) { const w = Array.from(A.wk.subarray(0, nw)).sort((a, b) => a - b); A.work60 = w[nw >> 1]; A.cpuBad = A.work60 > P.cpu60 ? A.cpuBad + span : 0; }
    note(`${A.t.toFixed(1)}s med ${m.toFixed(1)} mean ${mean.toFixed(1)} ref ${ref.toFixed(1)} cpu ${A.work60.toFixed(1)} bad ${A.bad} good ${A.good} slow ${A.slow.toFixed(1)} step ${A.step}${A.cap ? ' cap' : ''}${A.lock ? ' lock' : ''}`);
    if (!A.lock && A.cpuBad >= P.lockAfter) {                         // CPU can't do 60 here: 30 for good (saved), no retries
      A.lock = 1; A.cpuBad = 0; A.since = A.t; A.ref = Infinity; A.bad = A.good = A.slow = 0; const was = A.cap; A.cap = 30;
      note(`lock 30: cpu ${A.work60.toFixed(1)} ms per 60 fps frame > ${P.cpu60}`); return was ? 0 : -1;
    }
    if (A.cap && !A.lock && A.t - A.capT >= P.retry * 2 ** Math.min(3, A.retries)) {   // retry 60 fps (the slowdown may have passed)
      A.cap = 0; A.retries++; A.since = A.t; A.ref = Infinity; A.bad = A.good = A.slow = 0; note(`retry 60 (#${A.retries})`); return 1;
    }
    if (A.bad >= P.downAfter && A.step > 0 && A.t - A.sinceDown >= P.cool) {
      const k = mean > ref * P.worse ? 2 : 1; A.bad = 0; A.since = A.sinceDown = A.t; A.age = 0;
      A.ceil = A.step - 1; A.step = Math.max(0, A.step - k); return -1;
    }
    if (A.step === 0 && !A.cap && A.slow >= P.capAfter) {             // last resort: 30 fps cap
      A.slow = A.bad = 0; A.since = A.sinceDown = A.capT = A.t; A.age = 0; A.cap = 30; A.ref = Infinity; return -1;
    }
    if (A.good >= P.upAfter && A.step < A.ceil) { A.good = 0; A.since = A.t; A.step++; return 1; }
    return 0;
  };
  return A;
}
