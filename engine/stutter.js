// engine/stutter.js — frame-hitch logger (no DOM; render / debug only, never read by the sim). The glue calls begin() at the
// top of each rAF frame and end() at its bottom with what the frame did; any frame whose rAF gap is over `slowMs` (~25 ms) is
// kept with: gap, JS work time, physics steps + ms, draw ms, contact count, and every event noted during it (first use of a
// texture / material / shader program / effect / sound, level or truck builds, prewarm). perf() = the overlay's half-second
// samples (fps, avg / worst ms, scale, draw calls, triangles). text() = the copyable report of both.
export function createStutter(o = {}) {
  const slowMs = o.slowMs ?? 25, max = o.max ?? 300, maxPerf = o.maxPerf ?? 240;
  const S = {
    slowMs, rows: [], perfs: [], events: [], seen: new Set(), n: 0, frames: 0, last: 0, t0: 0, info: o.info || {},
    /** Event during the current frame (tag text). */
    note(tag) { if (S.events.length < 40) S.events.push(tag); },
    /** First use of kind:name (noted once per session). */
    first(kind, name) { const k = kind + ':' + name; if (S.seen.has(k)) return false; S.seen.add(k); S.note('first ' + k); return true; },
    begin(now) { S.t0 = now; },
    /** End of a frame: f = { now, steps, physMs, drawMs, contacts, dt, scene }. */
    end(f) {
      const gap = S.last ? f.now - S.last : 0; S.last = f.now; S.frames++;
      if (gap > slowMs) {
        S.n++;
        if (S.rows.length >= max) S.rows.shift();
        S.rows.push({ t: +(f.now / 1000).toFixed(2), gap: +gap.toFixed(1), work: +(f.end - S.t0).toFixed(1), steps: f.steps, phys: +(f.physMs || 0).toFixed(1),
          draw: +(f.drawMs || 0).toFixed(1), contacts: f.contacts, scene: f.scene || '', ev: S.events.slice() });
      }
      S.events.length = 0;
    },
    /** Half-second sample: { t, ms, worst, dpr, calls, tris } (the last `maxPerf` = 2 min are kept). */
    perf(p) {
      if (S.perfs.length >= maxPerf) S.perfs.shift();
      S.perfs.push(`${(p.t / 1000).toFixed(1)} ${Math.round(1000 / p.ms)} ${p.ms.toFixed(1)} ${p.worst.toFixed(0)} x${p.dpr.toFixed(2)} ${p.calls} ${Math.round(p.tris / 1000)}k`);
    },
    /** Hidden tab / pause: the next gap is not a stutter. */
    skip() { S.last = 0; S.events.length = 0; },
    text() {
      const I = S.info, head = [`O2D stutter log  ${new Date().toISOString()}`, `ua ${I.ua || ''}`, `renderer ${I.renderer || ''}  dpr ${I.dpr || ''}  level ${I.level || ''}  truck ${I.truck || ''}  atmo ${I.atmo || ''}`,
        `frames ${S.frames}  slow (> ${slowMs} ms) ${S.n}  kept ${S.rows.length}`, 't_s gap_ms work_ms steps phys_ms draw_ms contacts scene | events'];
      return head.concat(S.rows.map(r => `${r.t} ${r.gap} ${r.work} ${r.steps} ${r.phys} ${r.draw} ${r.contacts} ${r.scene} | ${r.ev.join('; ')}`), 't_s fps avg_ms worst_ms scale draw_calls tris', S.perfs).join('\n');
    },
    clear() { S.rows.length = 0; S.perfs.length = 0; S.n = 0; S.frames = 0; },
  };
  return S;
}
