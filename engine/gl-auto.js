// engine/gl-auto.js — GL graphics AUTO (no DOM; render only, never read by the sim). Walks a ladder of steps (TUNING.render.gl.auto
// .steps: [tier, dpr], cheapest first) from the measured frame interval, with hysteresis:
//   - windows of `win` frame intervals; a window is BAD when its mean > ref · lag, GOOD when ≤ ref · smooth (ref = the display's
//     draw interval: the lowest window median, clamped to [1/60, 1/minHz] s, or 1/30 s when capped);
//   - `downAfter` bad windows in a row -> one step down (two when the mean is over ref · worse); the step that failed becomes the
//     ceiling (never retried this launch);
//   - `upAfter` good windows in a row below the ceiling -> one step up; `cool` s between any two steps, `warm` s of learning after one;
//   - below step 0: a 30 fps cap (last resort).
// Memory (per device, glue localStorage): { step, ceil, cap, age }; every `relax` launches without a step down undoes one step
// (cap -> one ceiling step), so a device that was hot / throttled once gets retried.
export function createGlAuto(P, mem = null) {
  const top = P.steps.length - 1;
  const A = { step: top, ceil: top, cap: 0, age: 0, ivs: new Float32Array(P.win), n: 0, t: 0, since: -P.cool, ref: Infinity, bad: 0, good: 0, med: 0, mean: 0, log: [] };
  if (mem && Number.isInteger(mem.step) && mem.step >= 0) {
    A.step = Math.min(top, mem.step); A.ceil = Math.min(top, Math.max(A.step, mem.ceil | 0)); A.cap = mem.cap === 30 ? 30 : 0; A.age = (mem.age | 0) + 1;
    if (A.age >= P.relax) { A.age = 0; if (A.cap) A.cap = 0; else A.ceil = Math.min(top, A.ceil + 1); }
  }
  /** Saved state (memory). */
  A.mem = () => ({ step: A.step, ceil: A.ceil, cap: A.cap, age: A.age });
  /** One frame interval (ms). Returns -1 / +1 when the step changed this frame (the caller applies steps[A.step] + A.cap), else 0. */
  A.tick = dt => {
    if (!(dt > 0 && dt < 100)) return 0;                              // pauses, hidden tab, loads: not a frame
    A.t += dt / 1000; A.ivs[A.n++] = dt;
    if (A.n < P.win) return 0;
    A.n = 0;
    const s = Array.from(A.ivs).sort((a, b) => a - b), m = s[P.win >> 1];
    let sum = 0; for (let i = 0; i < P.win; i++) sum += A.ivs[i];
    const mean = sum / P.win; A.med = m; A.mean = mean;
    if (A.t - A.since < P.warm) return 0;                             // just after a step / load: learn only
    A.ref = Math.min(A.ref, Math.max(4, m));
    const ref = A.cap ? Math.max(Math.min(A.ref, 1000 / P.minHz), 1000 / A.cap) : Math.max(Math.min(A.ref, 1000 / P.minHz), 1000 / 60);
    if (mean > ref * P.lag) { A.bad++; A.good = 0; } else if (mean <= ref * P.smooth) { A.good++; A.bad = 0; } else { A.bad = 0; A.good = 0; }
    A.log.push(`${A.t.toFixed(1)}s med ${m.toFixed(1)} mean ${mean.toFixed(1)} ref ${ref.toFixed(1)} bad ${A.bad} good ${A.good} step ${A.step}${A.cap ? ' cap' : ''}`); if (A.log.length > 40) A.log.shift();
    if (A.t - A.since < P.cool) return 0;
    if (A.bad >= P.downAfter) {
      A.bad = 0; A.since = A.t; A.age = 0;
      if (A.step > 0) { const k = mean > ref * P.worse ? 2 : 1; A.ceil = A.step - 1; A.step = Math.max(0, A.step - k); return -1; }
      if (!A.cap) { A.cap = 30; A.ref = Infinity; return -1; }
      return 0;
    }
    if (A.good >= P.upAfter && A.step < A.ceil && !A.cap) { A.good = 0; A.since = A.t; A.step++; return 1; }
    return 0;
  };
  return A;
}
