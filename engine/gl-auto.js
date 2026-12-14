// engine/gl-auto.js — GL graphics AUTO (no DOM; render only, never read by the sim). Walks a ladder of steps (TUNING.render.gl.auto
// .steps: [tier, dpr], cheapest first) from the measured frame interval. docs/renderer-gl-perf.md "AUTO".
//   - start: the device's saved step, else its first-launch GPU benchmark pick (renderer-gl bench()), else `start` (never the top);
//   - windows of `win` frame intervals (0.5 s); a window is BAD when its trimmed mean (the `trim` worst intervals dropped: one
//     GC / upload hitch is not a trend) > ref · lag, GOOD when ≤ ref · smooth (ref = the display's draw interval: the lowest window
//     median, clamped to [1/60, 1/minHz] s, or 1/30 s while capped);
//   - down fast: `downAfter` bad window(s) -> one step down, two when the trimmed mean > ref · worse; the failed step becomes the
//     ceiling; `cool` s between two steps down, the first `warm` s after any step (re-tier, compile) only learn;
//   - up slowly: `upAfter` good windows in a row below the ceiling -> one step up;
//   - quality before frame rate: at 60 fps the ladder never goes below step `floor`. A device that can't hold 60 there runs
//     30 fps (`lock`) with quality instead of 60 with a blurry picture; under the lock the whole ladder adapts to 33 ms:
//       bench `weak` (top step > bench.weak ms) -> 30 from the first run, top step (lock 1);
//       `floorBad` bad windows at the floor (a good one takes back 0.25) -> 30, top step (lock 2);
//       the sim + logic + draw JS alone can't fit a 60 fps frame (median `work60` > cpu60 for `lockAfter` s of windows) -> lock 1.
// Memory (per device, glue localStorage): { step, ceil, cap, age, lock, bench }; every `relax` launches without a step down
// undoes one thing: lock 2 (-> 60 at the floor) or one ceiling step; lock 1 and the benchmark stay.
export function createGlAuto(P, mem = null) {
  const top = P.steps.length - 1, floor = P.floor ?? 0, start = Math.min(top, P.start ?? floor), B = mem && mem.bench && Number.isInteger(mem.bench.pick) ? mem.bench : null;
  const A = { step: start, ceil: top, cap: 0, lock: 0, age: 0, bench: null, ivs: new Float32Array(P.win), wk: new Float32Array(P.win), n: 0, nw: 0, t: 0,
    since: -P.cool, sinceDown: -P.cool, ref: Infinity, bad: 0, good: 0, atFloor: 0, cpuBad: 0, med: 0, mean: 0, work60: 0, log: [], why: '' };
  /** Take a benchmark result: its start step, or (weak device) 30 fps at the top step from the first run. */
  A.useBench = b => {
    A.bench = b; A.lock = b.weak ? 1 : 0; A.cap = b.weak ? 30 : 0; A.age = 0;
    A.step = b.weak ? top : Math.max(floor, Math.min(top, b.pick)); A.ceil = Math.min(top, A.step + 1);
  };
  if (B) A.useBench(B);
  if (mem && Number.isInteger(mem.step) && mem.step >= 0) {
    A.lock = mem.lock | 0; A.cap = A.lock ? 30 : 0; A.age = (mem.age | 0) + 1;
    A.step = Math.min(top, Math.max(A.lock ? 0 : floor, mem.step)); A.ceil = Math.min(top, Math.max(A.step, mem.ceil | 0));
    if (A.age >= P.relax) {
      A.age = 0;
      if (A.lock === 2) { A.lock = A.cap = 0; A.step = A.ceil = floor; } else A.ceil = Math.min(top, A.ceil + 1);
    }
  }
  /** Saved state (memory). */
  A.mem = () => ({ step: A.step, ceil: A.ceil, cap: A.cap, age: A.age, lock: A.lock, bench: A.bench });
  /** Run start / respawn: the next `warm` s only learn (load hitches, first frames). */
  A.hold = () => { A.since = A.t; A.n = 0; A.nw = 0; A.bad = A.good = A.atFloor = 0; };
  const note = s => { A.why = s; A.log.push(s); if (A.log.length > 40) A.log.shift(); };
  const to30 = (lock, why) => { A.lock = lock; A.cap = 30; A.age = 0; A.since = A.sinceDown = A.t; A.ref = Infinity; A.bad = A.good = A.atFloor = A.cpuBad = 0; note(why); };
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
    if (nw >= P.win >> 1) { const w = Array.from(A.wk.subarray(0, nw)).sort((a, b) => a - b); A.work60 = w[nw >> 1]; A.cpuBad = A.work60 > P.cpu60 ? A.cpuBad + span : 0; }
    const lo = A.lock ? 0 : floor;
    if (!A.lock && A.step <= floor) A.atFloor = mean > ref * P.lag ? A.atFloor + 1 : Math.max(0, A.atFloor - 0.25);
    note(`${A.t.toFixed(1)}s med ${m.toFixed(1)} mean ${mean.toFixed(1)} ref ${ref.toFixed(1)} cpu ${A.work60.toFixed(1)} bad ${A.bad} good ${A.good} step ${A.step}${A.cap ? ' cap' : ''}${A.lock ? ' lock' + A.lock : ''}`);
    if (A.lock !== 1 && A.cpuBad >= P.lockAfter) {                    // CPU can't do 60 here: 30 for good (saved)
      const was = A.cap; to30(1, `lock 30: cpu ${A.work60.toFixed(1)} ms per 60 fps frame > ${P.cpu60}`); return was ? 0 : -1;
    }
    if (A.atFloor >= P.floorBad) {                                    // 60 only below the quality floor: 30 with quality instead
      A.step = A.ceil = top; to30(2, `lock 30: 60 fps not held at step ${floor}`); return -1;
    }
    if (A.bad >= P.downAfter && A.step > lo && A.t - A.sinceDown >= P.cool) {
      const k = mean > ref * P.worse ? 2 : 1; A.bad = 0; A.since = A.sinceDown = A.t; A.age = 0;
      A.ceil = Math.max(lo, A.step - 1); A.step = Math.max(lo, A.step - k); return -1;
    }
    if (A.good >= P.upAfter && A.step < A.ceil) { A.good = 0; A.since = A.t; A.step++; return 1; }
    return 0;
  };
  return A;
}
