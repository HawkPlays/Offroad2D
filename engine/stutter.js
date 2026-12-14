// engine/stutter.js — frame-hitch logger (no DOM; render / debug only, never read by the sim). The glue calls begin() at the
// top of each rAF frame and end() at its bottom with what the frame did; any frame whose rAF gap is over `slowMs` (~25 ms) is
// kept with: gap, late (vsync -> callback start), JS work time, physics steps + ms, draw ms, per-system ms (SYS: glue + renderer sections), the unaccounted
// rest, a GC hint (JS heap drop), contact count, and every event noted during it (first use of a texture / material / shader
// program / effect / sound, level or truck builds, prewarm). pin() (run start) keeps the next `pinMs` of slow frames apart, so
// level-start hitches survive the 300-row ring. perf() = the overlay's half-second samples (fps, avg / worst ms, scale, draw
// calls, triangles, mean work / phys / draw / other per frame). text() = the copyable report.
// SYS keys, glue (outside draw): state = car.getState + phys.getDynamic, audio, hud (HUD + DOM writes), logic = run rules /
// stages / tips / pops; renderer (a breakdown of draw_ms): cam = camera follow + shake, rig = truck pose + tyre squash, rope =
// winch rope, chunk = ground chunks re-shaped for ruts + logs / planks, fx = particle emit + step, scene = blobs, backdrop,
// flags, water tick, gl = three render submit, spot. other = work − phys − draw − the glue keys (unaccounted JS).
export const GLUE = ['state', 'audio', 'hud', 'logic'];
export const SYS = [...GLUE, 'cam', 'rig', 'rope', 'chunk', 'fx', 'scene', 'gl', 'spot'];
export function createStutter(o = {}) {
  const slowMs = o.slowMs ?? 25, max = o.max ?? 300, maxPerf = o.maxPerf ?? 240, pinMs = o.pinMs ?? 10000, pinMax = o.pinMax ?? 40;
  const mem = () => (typeof performance !== 'undefined' && performance.memory ? performance.memory.usedJSHeapSize : 0);
  const S = {
    slowMs, rows: [], pinned: [], perfs: [], loads: [], events: [], seen: new Set(), n: 0, frames: 0, last: 0, t0: 0, info: o.info || {}, pinT: -1,
    /** Per-frame system ms (glue + renderer add to it; zeroed by end()). */
    sys: Object.fromEntries(SYS.map(k => [k, 0])),
    acc: { n: 0, late: 0, work: 0, phys: 0, draw: 0, other: 0 }, heap: 0, late: 0,
    /** Event during the current frame (tag text). */
    note(tag) { if (S.events.length < 40) S.events.push(tag); },
    /** Load breakdown line (PLAY / REPLAY / MENU / warm-up: where the time went); the last 12 are kept. */
    load(line) { if (S.loads.length >= 12) S.loads.shift(); S.loads.push(line); S.note(line); },
    /** First use of kind:name (noted once per session). */
    first(kind, name) { const k = kind + ':' + name; if (S.seen.has(k)) return false; S.seen.add(k); S.note('first ' + k); return true; },
    /** Run start: the slow frames of the next pinMs are kept apart (never pushed out of the ring). */
    pin() { S.pinT = -1; S.pinned.length = 0; S._pin = true; },
    /** now = the rAF timestamp (vsync); t = performance.now() at callback start: late = the wait between them (the main thread
     *  was busy: last frame's style / layout / paint / commit, input, GC, or a blocked GPU command buffer). */
    begin(now, t) { S.t0 = t ?? now; S.late = t != null ? Math.max(0, t - now) : 0; },
    /** End of a frame: f = { now, end, steps, physMs, drawMs, contacts, dt, scene }. */
    end(f) {
      const gap = S.last ? f.now - S.last : 0; S.last = f.now; S.frames++;
      const work = f.end - S.t0, sy = S.sys; let known = (f.physMs || 0) + (f.drawMs || 0);
      for (const k of GLUE) known += sy[k];
      const other = Math.max(0, work - known), h = mem(), gc = S.heap && h < S.heap - 262144 ? (S.heap - h) / 1048576 : 0; S.heap = h;
      const A = S.acc; A.n++; A.work += work; A.late += S.late; A.phys += f.physMs || 0; A.draw += f.drawMs || 0; A.other += other;
      if (S._pin && f.scene === 'run') { S._pin = false; S.pinT = f.now; }
      if (gap > slowMs) {
        S.n++;
        const row = { t: +(f.now / 1000).toFixed(2), gap: +gap.toFixed(1), late: +S.late.toFixed(1), work: +work.toFixed(1), steps: f.steps, phys: +(f.physMs || 0).toFixed(1),
          draw: +(f.drawMs || 0).toFixed(1), sys: SYS.map(k => +sy[k].toFixed(1)), other: +other.toFixed(1), gc: +gc.toFixed(1), contacts: f.contacts, scene: f.scene || '', ev: S.events.slice() };
        if (S.pinT >= 0 && f.now - S.pinT < pinMs && S.pinned.length < pinMax) S.pinned.push(row);
        else { if (S.rows.length >= max) S.rows.shift(); S.rows.push(row); }
      }
      for (const k of SYS) sy[k] = 0;
      S.events.length = 0;
    },
    /** Half-second sample: { t, ms, worst, dpr, calls, tris } (the last `maxPerf` = 2 min are kept) + mean work / phys / draw / other. */
    perf(p) {
      if (S.perfs.length >= maxPerf) S.perfs.shift();
      const A = S.acc, n = Math.max(1, A.n), m = v => (v / n).toFixed(1);
      S.perfs.push(`${(p.t / 1000).toFixed(1)} ${Math.round(1000 / p.ms)} ${p.ms.toFixed(1)} ${p.worst.toFixed(0)} x${p.dpr.toFixed(2)} ${p.calls} ${Math.round(p.tris / 1000)}k ${m(A.late)} ${m(A.work)} ${m(A.phys)} ${m(A.draw)} ${m(A.other)}${p.q ? ' ' + p.q : ''}`);
      A.n = A.late = A.work = A.phys = A.draw = A.other = 0;
    },
    /** Hidden tab / pause: the next gap is not a stutter. */
    skip() { S.last = 0; S.events.length = 0; },
    text() {
      const I = S.info, head = [`O2D stutter log  ${new Date().toISOString()}`, `ua ${I.ua || ''}`, `renderer ${I.renderer || ''}  dpr ${I.dpr || ''}  level ${I.level || ''}  truck ${I.truck || ''}  atmo ${I.atmo || ''}  gfx ${I.gfx || ''}`,
        `frames ${S.frames}  slow (> ${slowMs} ms) ${S.n}  kept ${S.rows.length} + run start ${S.pinned.length}`, ...(I.bench ? [I.bench] : []), ...(I.auto ? [I.auto] : []),
        ...(S.loads.length ? ['loads (ms)', ...S.loads] : [])];
      const cols = `t_s gap_ms late_ms work_ms steps phys_ms draw_ms ${SYS.join(' ')} other gc_mb contacts scene | events`;
      const line = r => `${r.t} ${r.gap} ${r.late} ${r.work} ${r.steps} ${r.phys} ${r.draw} ${r.sys.join(' ')} ${r.other} ${r.gc} ${r.contacts} ${r.scene} | ${r.ev.join('; ')}`;
      return head.concat(S.pinned.length ? ['run start (first slow frames)', cols, ...S.pinned.map(line), 'later'] : [], cols, S.rows.map(line),
        't_s fps avg_ms worst_ms scale draw_calls tris late work phys draw other gfx', S.perfs).join('\n');
    },
    clear() { S.loads.length = 0; S.rows.length = 0; S.pinned.length = 0; S.perfs.length = 0; S.n = 0; S.frames = 0; },
  };
  return S;
}
