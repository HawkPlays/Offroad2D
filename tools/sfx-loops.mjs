// tools/sfx-loops.mjs -- steady engine loops from recordings with baked-in rev sweeps (dev tool, needs ffmpeg).
//   node tools/sfx-loops.mjs analyse <file> [len s = 0.75]   top steady windows: level / brightness spread, f0
//   node tools/sfx-loops.mjs f0 <file> <a> <b>                 firing f0 (Hz) of a stretch
//   node tools/sfx-loops.mjs build                             cut every MAP entry into sfx/engine/loops/*.ogg
// A cut = [a, b] s of the source, b moved to the best period match of the start, the tail crossfaded (equal power) into the
// pre-roll before a, so the file loops seamlessly end -> start at rate 1. Measured f0 + RMS go to loops/loops.json.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
const ROOT = new URL('../', import.meta.url).pathname, SFX = ROOT + 'sfx/';
// out name: [source (sfx/), a, b] -- picked with `analyse` (docs/audio.md, Engine loops)
export const MAP = {
  'engine/loops/brcuda_idle.ogg': ['engine/v8_plymth_brcuda_idle.mp3', 12.56, 13.16],   // lope only (no sweep), f0 ~77
  'engine/loops/brcuda_rev.ogg':  ['engine/v8_plymth_brcuda_rev.mp3', 3.05, 3.6],      // the one held top note (0.1-2.4 = blips)
  'engine/loops/brcuda_rev2.ogg': ['engine/v8_plymth_brcuda_rev2.mp3', 0.74, 1.24],    // before the -20 dB flutter at ~1.3 s
  'engine/loops/brcuda_roar.ogg': ['engine/v8_plymth_brcuda_roar.mp3', 0.07, 0.44],    // already steady (player-cut rev2 stretches)
  'engine/loops/fango_idle.ogg':  ['engine/new_idle.ogg', 1.97, 2.72],                 // new_idle.ogg: steady (level sd 1 dB), f0 ~60
};
const SR = 44100;
function decode(f, sr = SR) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-ac', '1', '-ar', String(sr), '-f', 'f32le', '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}
function fft(re, im) {                    // in place radix-2
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; } }
  for (let len = 2; len <= n; len <<= 1) {
    const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) { let cr = 1, ci = 0; for (let k = 0; k < len / 2; k++) {
      const u = i + k, v = u + len / 2, tr = re[v] * cr - im[v] * ci, ti = re[v] * ci + im[v] * cr;
      re[v] = re[u] - tr; im[v] = im[u] - ti; re[u] += tr; im[u] += ti; const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr; } }
  }
}
/** per 1024-sample frame (hop 512): rms dB, spectral centroid Hz (80 Hz .. 8 kHz) */
function frames(x) {
  const N = 1024, H = 512, out = [], re = new Float64Array(N), im = new Float64Array(N);
  for (let s = 0; s + N <= x.length; s += H) {
    let e = 0; for (let i = 0; i < N; i++) { const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)); re[i] = x[s + i] * w; im[i] = 0; e += x[s + i] ** 2; }
    fft(re, im); let m = 0, mf = 0;
    for (let k = Math.ceil(80 * N / SR); k < 8000 * N / SR; k++) { const a = Math.hypot(re[k], im[k]); m += a; mf += a * k * SR / N; }
    out.push({ t: s / SR, db: 10 * Math.log10(e / N + 1e-12), c: m ? mf / m : 0 });
  }
  return out;
}
/** firing f0 of x[a..b] s: normalised autocorrelation on a 4 kHz copy, lag 1/220 .. 1/28 s; the shortest lag whose peak is
 *  >= 0.9 x the best one (octave guard) */
export function f0Of(x, a, b, fmin = 28) {
  const D = 11, y = []; for (let i = Math.round(a * SR); i + D <= Math.round(b * SR); i += D) { let s = 0; for (let k = 0; k < D; k++) s += x[i + k]; y.push(s / D); }
  const sr = SR / D, lo = Math.floor(sr / 220), hi = Math.ceil(sr / fmin), ac = [];
  let best = 0;
  for (let l = lo; l <= hi && l < y.length / 2; l++) { let c = 0, e1 = 0, e2 = 0; for (let i = 0; i + l < y.length; i++) { c += y[i] * y[i + l]; e1 += y[i] ** 2; e2 += y[i + l] ** 2; } ac[l] = c / Math.sqrt(e1 * e2 + 1e-12); if (ac[l] > best) best = ac[l]; }
  for (let l = lo + 1; l < ac.length - 1; l++) if (ac[l] >= 0.9 * best && ac[l] >= ac[l - 1] && ac[l] >= ac[l + 1]) {
    const p = (ac[l - 1] - ac[l + 1]) / (2 * (ac[l - 1] - 2 * ac[l] + ac[l + 1]) || 1);   // parabolic peak
    return { f0: sr / (l + p), clarity: ac[l] };
  }
  return { f0: 0, clarity: 0 };
}
const sd = a => { const m = a.reduce((s, v) => s + v, 0) / a.length; return Math.sqrt(a.reduce((s, v) => s + (v - m) ** 2, 0) / a.length); };
const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
function analyse(f, len = 0.75) {
  const x = decode(f), fr = frames(x), n = Math.round(len * SR / 512), rows = [];
  for (let i = 0; i + n <= fr.length; i += 2) {
    const w = fr.slice(i, i + n).filter(r => r.db > -45);
    if (w.length < n * 0.9) continue;
    const c = w.map(r => r.c), d = w.map(r => r.db);
    rows.push({ a: fr[i].t, b: fr[i].t + len, score: sd(c) / avg(c) + sd(d) / 6, cv: sd(c) / avg(c), dsd: sd(d), c: avg(c), db: avg(d) });
  }
  rows.sort((p, q) => p.score - q.score);
  const pick = [];
  for (const r of rows) if (pick.length < 4 && pick.every(p => Math.abs(p.a - r.a) >= len)) pick.push(r);
  console.log(`${f.split('/').pop()} ${(x.length / SR).toFixed(2)} s, ${rows.length} windows`);
  for (const r of pick.sort((p, q) => p.a - q.a)) { const z = f0Of(x, r.a, r.b);
    console.log(`  ${r.a.toFixed(2)}-${r.b.toFixed(2)}  score ${r.score.toFixed(3)}  brightness ${r.c.toFixed(0)} Hz cv ${(r.cv * 100).toFixed(0)}%  level ${r.db.toFixed(1)} dB sd ${r.dsd.toFixed(1)}  f0 ${z.f0.toFixed(1)} (${z.clarity.toFixed(2)})`); }
  const all = fr.filter(r => r.db > -45);
  console.log(`  whole file: brightness ${avg(all.map(r => r.c)).toFixed(0)} cv ${(sd(all.map(r => r.c)) / avg(all.map(r => r.c)) * 100).toFixed(0)}%, level sd ${sd(all.map(r => r.db)).toFixed(1)} dB`);
}
function cut(src, a, b, out) {
  const x = decode(SFX + src), { f0 } = f0Of(x, a, b), P = f0 ? SR / f0 : SR * 0.02;
  const s0 = Math.round(a * SR), X = Math.round(0.06 * SR), M = Math.round(0.03 * SR);
  if (s0 < X) throw new Error(`${src}: need ${X / SR} s of pre-roll before a`);
  // end: within +-1 firing period of b, the sample whose following M samples best match those after s0 (phase-aligned wrap)
  let s1 = Math.round(b * SR), best = -2;
  for (let e = Math.round(b * SR - P); e <= Math.round(b * SR + P) && e + M < x.length; e++) {
    let c = 0, e1 = 0, e2 = 0; for (let i = 0; i < M; i++) { c += x[s0 + i] * x[e + i]; e1 += x[s0 + i] ** 2; e2 += x[e + i] ** 2; }
    const v = c / Math.sqrt(e1 * e2 + 1e-12); if (v > best) { best = v; s1 = e; }
  }
  const L = s1 - s0, y = new Float32Array(L);
  for (let i = 0; i < L; i++) y[i] = x[s0 + i];
  for (let i = 0; i < X; i++) { const k = (i + 0.5) / X * Math.PI / 2, j = L - X + i; y[j] = y[j] * Math.cos(k) + x[s0 - X + i] * Math.sin(k); }
  let e = 0; for (const v of y) e += v * v;
  const tmp = '/tmp/sfx-loop.f32'; writeFileSync(tmp, Buffer.from(y.buffer));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', tmp, '-c:a', 'libvorbis', '-q:a', '6', SFX + out]);
  return { src, a, b: +(s1 / SR).toFixed(4), dur: +(L / SR).toFixed(4), f0: +f0.toFixed(2), match: +best.toFixed(3), rmsDb: +(10 * Math.log10(e / L)).toFixed(2) };
}
const [cmd, ...arg] = process.argv.slice(2);
if (cmd === 'analyse') analyse(arg[0], +(arg[1] || 0.75));
else if (cmd === 'f0') { const x = decode(arg[0]); console.log(f0Of(x, +arg[1], +arg[2], +(arg[3] || 28))); }
else if (cmd === 'build') {
  const meta = {};
  for (const [out, [src, a, b]] of Object.entries(MAP)) { meta[out] = cut(src, a, b, out); console.log(out, JSON.stringify(meta[out])); }
  writeFileSync(SFX + 'engine/loops/loops.json', JSON.stringify(meta, null, 1) + '\n');
}
