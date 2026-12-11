// tools/sfx-loops.mjs -- steady engine loops from recordings with baked-in rev sweeps (dev tool, needs ffmpeg).
//   node tools/sfx-loops.mjs analyse <file> [len s = 0.75]   top steady windows: level / brightness spread, f0
//   node tools/sfx-loops.mjs f0 <file> <a> <b>                 firing f0 (Hz) of a stretch
//   node tools/sfx-loops.mjs build [name part]                 cut every (matching) MAP entry into sfx/engine/loops/*.ogg
// A cut = [a, b] s of the source, b moved to the best period match of the start, the tail crossfaded (equal power) into the
// pre-roll before a, so the file loops seamlessly end -> start at rate 1. Measured f0 + RMS go to loops/loops.json.
import { execFileSync } from 'node:child_process';
import { writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { textureLoop, flattenSweep } from '../engine/audio.js';
const ROOT = new URL('../', import.meta.url).pathname, SFX = ROOT + 'sfx/';
// out name: [source (sfx/), a, b, opt] -- opt: norm (target rms dB), f0 (Hz, known note: overrides the measured one), h (measured f0
// x h = the firing note), sweep [fa, fb] (pitch-flatten a glide first), tex [dur s, join Hz] (too short to loop: stitched from random
// grains on multiples of 1 / join Hz), long [dur s] (steady take without a clean repeat: longLoop), drive (soft saturation: the roar layer from the engine's own rev). Picked with `analyse` (docs/audio.md, Engine loops)
export const MAP = {
  'engine/loops/brcuda_idle.ogg': ['engine/v8_plymth_brcuda_idle.mp3', 12.56, 13.16],   // lope only (no sweep), f0 ~77
  'engine/loops/brcuda_rev.ogg':  ['engine/v8_plymth_brcuda_rev.mp3', 3.05, 3.6],      // the one held top note (0.1-2.4 = blips)
  'engine/loops/brcuda_rev2.ogg': ['engine/v8_plymth_brcuda_rev2.mp3', 0.74, 1.24],    // before the -20 dB flutter at ~1.3 s
  'engine/loops/brcuda_roar.ogg': ['engine/v8_plymth_brcuda_roar.mp3', 0.07, 0.44],    // already steady (player-cut rev2 stretches)
  // Fango (crawler05): its own engine only (V8: cycle 14.5 Hz idle / 33.5 Hz rev, 8 firings per cycle)
  // idle: the plain 0.49 s cut beat once per loop (2.5 dB bump at its wrap crossfade): 6 s long loop, pitch + level drift of the take removed
  'engine/loops/fango_idle.ogg':  ['engine/clean/fango_idle.ogg', 0.02, 1.03, { sweep: [119.6, 111.6], long: [6], norm: -16 }],
  'engine/loops/fango_rev.ogg':   ['engine/clean/fango_rev.ogg', 0.07, 0.517, { h: 8, norm: -16 }],
  'engine/loops/fango_roar.ogg':  ['engine/clean/fango_rev.ogg', 0.3, 0.75, { h: 8, norm: -13, drive: 3 }],
  // Buggy (crawler03): new_idle2 + new_rev (a level but gliding top note, 179 -> 209 Hz: flattened), gap filled from the same engine's new_rev.mp3
  'engine/loops/buggy_idle.ogg':  ['engine/new_idle2.ogg', 0.275, 0.808, { norm: -14 }],
  'engine/loops/buggy_mid1.ogg':  ['engine/new_rev.mp3', 3.2, 3.44, { f0: 90.5, tex: [2.4, 45.25], norm: -14 }],
  'engine/loops/buggy_mid2.ogg':  ['engine/new_rev.mp3', 4.9, 5.2, { sweep: [149, 135], tex: [2.4, 47.3], norm: -14 }],
  'engine/loops/buggy_rev.ogg':   ['engine/new_rev.ogg', 0.05, 0.32, { sweep: [179, 209], tex: [2.4, 48.4], norm: -14 }],
  'engine/loops/buggy_roar.ogg':  ['engine/new_rev.ogg', 0.05, 0.32, { sweep: [179, 209], tex: [1.7, 48.4], norm: -12, drive: 2.5 }],
  // Bogger (crawler02): the Dodge Charger V8. idle2 = a cam lope (level sd 2 dB is the lope, ~48 Hz); rev = only 0.23 s: stitched
  'engine/loops/bogger_idle.ogg': ['engine/v8_dodge_chrgr_idle2.ogg', 0.1, 0.597, { f0: 48, norm: -13 }],
  'engine/loops/bogger_rev.ogg':  ['engine/v8_dodge_chrgr_rev.ogg', 0, 0.21, { f0: 148, tex: [2.4, 49.3], norm: -13 }],
  'engine/loops/bogger_roar.ogg': ['engine/v8_dodge_chrgr_rev.ogg', 0, 0.21, { f0: 148, tex: [1.7, 49.3], norm: -11, drive: 2.5 }],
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
/** Gentle denoise (originals stay): out: [src, noise src, a, b] -- noise spectrum from a quiet stretch a..b s; Wiener-style gain per bin,
 *  never more than DN_MAX dB down, smoothed over time + frequency (no musical noise), so highs that stand above the floor stay. */
export const CLEAN = {
  'engine/clean/fango_idle.ogg':  ['engine/fango_idle_new.ogg', 'engine/fango_crank_new.ogg', 0.02, 0.74],
  'engine/clean/fango_rev.ogg':   ['engine/fango_rev_new.ogg', 'engine/fango_crank_new.ogg', 0.02, 0.74],
};
const DN_MAX = 12, DN_OVER = 1.6;
function denoise(x, nz) {
  const N = 2048, H = 512, win = Float64Array.from({ length: N }, (_, i) => Math.sin(Math.PI * (i + 0.5) / N)), K = N / 2 + 1, P = new Float64Array(K), fl = 10 ** (-DN_MAX / 20);
  const spec = (y, s) => { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = (y[s + i] || 0) * win[i]; fft(re, im); return [re, im]; };
  let n = 0; for (let s = 0; s + N <= nz.length; s += H, n++) { const [re, im] = spec(nz, s); for (let k = 0; k < K; k++) P[k] += re[k] ** 2 + im[k] ** 2; }
  const out = new Float32Array(x.length), prev = new Float64Array(K).fill(1);
  for (let s = -N + H; s < x.length; s += H) {
    const [re, im] = spec(x, s), g = new Float64Array(K);
    for (let k = 0; k < K; k++) { let e = 0, c = 0; for (let j = Math.max(0, k - 2); j <= Math.min(K - 1, k + 2); j++, c++) e += re[j] ** 2 + im[j] ** 2; g[k] = Math.max(fl, Math.sqrt(Math.max(0, 1 - DN_OVER * P[k] / n / (e / c + 1e-20)))); }
    for (let k = 0; k < K; k++) { const v = prev[k] = g[k] > prev[k] ? g[k] : 0.6 * prev[k] + 0.4 * g[k]; re[k] *= v; im[k] *= v; if (k && k < N / 2) { re[N - k] = re[k]; im[N - k] = -im[k]; } }
    for (let k = 0; k < N; k++) im[k] = -im[k]; fft(re, im);                                   // inverse via conjugate
    for (let i = 0; i < N; i++) if (s + i >= 0 && s + i < x.length) out[s + i] += re[i] / N * win[i] * 2 * H / N;
  }
  return out;
}
/** Crank takes with a starter far quieter than the engine: out: [src, a, b (fade from starter to catch gain, s), starter rms dB, catch rms dB].
 *  Level only, never denoised: the Fango's faint starter sits close to the noise floor (denoising it distorted the take). */
export const LEVEL = { 'engine/loops/fango_crank.ogg': ['engine/fango_crank_new.ogg', 0.74, 0.8, -23, -16] };
/** Backfire one-shots cut from the player's own rev + overrun take (engine/new_rev_bf.mp3; new_rev_backfire.ogg is its 2.04 s pop, kept as it is):
 *  out: [a, b]. bang = the loud second hit of a pair, tick = the lighter first one. 1.5 ms fade in, smooth tail, peak 0.9. */
export const POPS = {
  'engine/pops/bang_1.ogg': [2.8, 2.955], 'engine/pops/bang_2.ogg': [4.137, 4.335], 'engine/pops/bang_3.ogg': [4.81, 5.03], 'engine/pops/bang_4.ogg': [5.243, 5.36],
  'engine/pops/bang_5.ogg': [5.383, 5.56], 'engine/pops/tick_1.ogg': [1.886, 1.97], 'engine/pops/tick_2.ogg': [3.07, 3.17], 'engine/pops/tick_3.ogg': [4.665, 4.745], 'engine/pops/tick_4.ogg': [5.212, 5.29],
};
function popCut(a, b, out) {
  const x = decode(SFX + 'engine/new_rev_bf.mp3').slice(Math.round(a * SR), Math.round(b * SR)), n = x.length, i = Math.round(0.0015 * SR), o = Math.round(0.45 * n);
  let pk = 0; for (let k = 0; k < n; k++) { x[k] *= Math.min(1, k / i) * (k > n - o ? Math.cos((k - n + o) / o * Math.PI / 2) ** 2 : 1); pk = Math.max(pk, Math.abs(x[k])); }
  encode(x.map(v => v * 0.9 / pk), out); console.log(out, `${((b - a) * 1000).toFixed(0)} ms, rms ${(20 * Math.log10(rmsOf(x) * 0.9 / pk)).toFixed(1)} dB`);
}
/** Tyre loops (audio.js CRUNCH / SCRUB): out: [src, a, b, opt]. Each is ONE clean uncut stretch of a take (varying takes give several variants, never
 *  mixed together), slow level drift (> 0.8 s) evened out within +-8 dB so the crunch itself stays, stray clicks limited, then the wrap crossfaded
 *  120 ms. lp / hp Hz (steep): the rock roll has whistling tones at 17-20 kHz (recorder artefacts) -> lp 7 kHz; its rumble sits < 200 Hz, where a phone
 *  plays nothing -> `grit` saturates it into the mids. */
const TT = 'terrain/tyres/';
export const TYRES = {
  [TT + 'roll_rock_a.ogg']: [TT + 'rock_roll_steer.ogg', 0.13, 3.05, { lp: 7000, hp: 60, grit: 3 }],
  [TT + 'roll_rock_b.ogg']: [TT + 'rock_stopped_steer.ogg', 0.15, 1.98, { lp: 9000, hp: 80 }],
  [TT + 'roll_gravel_a.ogg']: [TT + 'gravel_roll_steer.ogg', 1.14, 3.4, { hp: 80 }],
  [TT + 'roll_gravel_b.ogg']: [TT + 'gravel_stopped_steer.ogg', 1.75, 5.5, { hp: 80 }],
  [TT + 'roll_mud_a.ogg']: [TT + 'mud_roll_steer.ogg', 0.3, 4.4, { hp: 50 }],
  [TT + 'roll_mud_b.ogg']: [TT + 'mud_roll_steer.ogg', 5.0, 10.1, { hp: 50 }],
  [TT + 'roll_dirt_a.ogg']: [TT + 'dirt_stopped_steer.ogg', 1.9, 4.05, { hp: 80, lp: 6000 }],
  [TT + 'scrub_rock.ogg']: [TT + 'rock_stopped_steer.ogg', 0.5, 1.98, { hp: 80, lp: 10000 }],
  [TT + 'scrub_gravel.ogg']: [TT + 'gravel_stopped_steer.ogg', 0.15, 5.5, { hp: 80 }],
  [TT + 'scrub_mud_a.ogg']: [TT + 'mud_stopped_steer.ogg', 0.2, 6.4, { hp: 50 }],
  [TT + 'scrub_mud_b.ogg']: [TT + 'mud_stopped_steer2.ogg', 0.2, 9.8, { hp: 50 }],
  [TT + 'scrub_dirt.ogg']: [TT + 'dirt_stopped_steer.ogg', 0.3, 4.05, { hp: 80 }],
};
/** RBJ biquad, run n times. */
function filt(x, type, f, n = 1, q = 0.707) {
  const w = 2 * Math.PI * f / SR, al = Math.sin(w) / 2 / q, c = Math.cos(w), s = type === 'lp' ? 1 - c : 1 + c, b = [s / 2, type === 'lp' ? s : -s, s / 2], a0 = 1 + al;
  for (; n > 0; n--) { let x1 = 0, x2 = 0, y1 = 0, y2 = 0; x = x.map(v => { const y = (b[0] * v + b[1] * x1 + b[2] * x2 + 2 * c * y1 - (1 - al) * y2) / a0; x2 = x1; x1 = v; y2 = y1; y1 = y; return y; }); }
  return x;
}
function tyreCut(src, a, b, o, out) {
  const X = Math.round(0.12 * SR), s0 = Math.round(a * SR), n = Math.round((b - a) * SR);
  let x = decode(SFX + src).slice(s0 - X, s0 + n);                         // X of pre-roll before a: faded into the tail
  if (x.length < n + X) throw new Error(`${out}: needs ${X / SR} s before a`);
  if (o.hp) x = filt(x, 'hp', o.hp, 2); if (o.lp) x = filt(x, 'lp', o.lp, 4);
  const W = Math.round(0.4 * SR), N = x.length, E = new Float64Array(N + 1), all = rmsOf(x); for (let i = 0; i < N; i++) E[i + 1] = E[i] + x[i] * x[i];
  x = x.map((v, i) => { const p = Math.max(0, i - W), q = Math.min(N, i + W); return v * Math.max(0.4, Math.min(2.5, all / Math.sqrt((E[q] - E[p]) / (q - p) + 1e-12))); });
  if (o.grit) { const k = o.grit / (rmsOf(x) * 3), lo = x, d = filt(x.map(v => Math.tanh(v * k) / k), 'hp', 220, 1); x = lo.map((v, i) => 0.5 * v + 1.6 * d[i]); if (o.lp) x = filt(x, 'lp', o.lp, 2); }
  const y = x.slice(X);
  let c = 0, p = 0, q = 0; for (let i = 0; i < X; i++) { const u = y[n - X + i], v = x[i]; c += u * v; p += u * u; q += v * v; } c /= Math.sqrt(p * q + 1e-12);
  for (let i = 0; i < X; i++) { const [g, h] = xfGain((i + 0.5) / X, c); y[n - X + i] = y[n - X + i] * g + x[i] * h; }
  const R = rmsOf(y), g = 0.07 / R; for (let i = 0; i < n; i++) y[i] *= g;             // -23 dB rms; transients over 0.45 eased (a lone click would repeat every loop)
  for (let i = 0; i < n; i++) { const m = Math.abs(y[i]); if (m > 0.45) y[i] = Math.sign(y[i]) * (0.45 + 0.2 * Math.tanh((m - 0.45) / 0.2)); }
  encode(y, out); let pk = 0; for (const v of y) pk = Math.max(pk, Math.abs(v)); console.log(out, `${(n / SR).toFixed(2)} s, rms ${(20 * Math.log10(rmsOf(y))).toFixed(1)} dB, peak ${pk.toFixed(2)}`);
}
const rmsOf = (y, i0 = 0, i1 = y.length) => { let e = 0; for (let i = i0; i < i1; i++) e += y[i] * y[i]; return Math.sqrt(e / Math.max(1, i1 - i0)); };
const limit = y => { for (let i = 0; i < y.length; i++) { const v = y[i], m = Math.abs(v); if (m > 0.7) y[i] = Math.sign(v) * (0.7 + 0.28 * Math.tanh((m - 0.7) / 0.28)); } return y; };
function encode(y, out) {
  const tmp = '/tmp/sfx-loop.f32'; writeFileSync(tmp, Buffer.from(y.buffer, y.byteOffset, y.byteLength));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '1', '-i', tmp, '-c:a', 'libvorbis', '-q:a', '6', SFX + out]);
}
function level(src, a, b, dbA, dbB, out) {
  const x = decode(SFX + src), i0 = Math.round(a * SR), i1 = Math.round(b * SR), ga = 10 ** (dbA / 20) / rmsOf(x, 0, i0), gb = 10 ** (dbB / 20) / rmsOf(x, i1);
  encode(x.map((v, i) => v * ga * (gb / ga) ** Math.max(0, Math.min(1, (i - i0) / (i1 - i0)))), out); console.log(out, `starter x${ga.toFixed(1)}, catch x${gb.toFixed(1)}`);
}
const fakeCtx = { createBuffer: (n, len, sr) => { const d = Float32Array.from({ length: len }, () => 0); return { numberOfChannels: 1, length: len, sampleRate: sr, duration: len / sr, getChannelData: () => d }; } };
const asBuf = x => ({ numberOfChannels: 1, length: x.length, sampleRate: SR, duration: x.length / SR, getChannelData: () => x });
/** norm / drive post-processing of a finished loop; returns its rms dB. */
function finish(y, o) {
  if (o.drive) { const k = o.drive / (rmsOf(y) * 4); for (let i = 0; i < y.length; i++) y[i] = Math.tanh(y[i] * k); }
  if (o.norm != null) { const k = 10 ** (o.norm / 20) / rmsOf(y); for (let i = 0; i < y.length; i++) y[i] *= k; limit(y); }
  return +(20 * Math.log10(rmsOf(y))).toFixed(2);
}
function stitch(src, a, b, out, o) {
  let buf = asBuf(decode(SFX + src)), f = o.f0, a1 = a, b1 = b;
  if (o.sweep) { const s = flattenSweep(fakeCtx, buf, a, b, ...o.sweep); buf = s.b; f = s.f; a1 = 0; b1 = s.b.duration; }
  const t = textureLoop(fakeCtx, buf, a1, b1, o.tex[1], o.tex[0], 7, 1);
  if (!t) throw new Error(`${src}: too short to stitch`);
  const y = t.b.getChannelData(0), rmsDb = finish(y, o);
  encode(y, out);
  return { src, a, b, dur: o.tex[0], f0: +f.toFixed(2), stitched: true, rmsDb };
}
/** Crossfade gains [out, in] at k 0..1 for two signals with correlation r: equal power whatever r (a plain equal-power fade of two
 *  alike signals swells by up to 3 dB at the middle = a beat once per loop). */
export const xfGain = (k, r) => { const c = Math.cos(k * Math.PI / 2), s = Math.sin(k * Math.PI / 2), g = 1 / Math.sqrt(1 + 2 * Math.max(0, r) * c * s); return [c * g, s * g]; };
/** `dur` s loop from a short steady take x (mono): slow level drift levelled out, then 0.16-0.32 s pieces joined where the waveforms match
 *  best (normalised correlation over the 30 ms crossfade, xfGain), never the spot just used; the wrap is joined the same way. */
export function longLoop(x, dur, seed = 5) {
  const N = x.length, W = Math.round(0.12 * SR), X = Math.round(0.03 * SR), y = new Float32Array(N), all = rmsOf(x);
  const E = new Float64Array(N + 1); for (let i = 0; i < N; i++) E[i + 1] = E[i] + x[i] * x[i];
  for (let i = 0; i < N; i++) { const p = Math.max(0, i - W), q = Math.min(N, i + W); y[i] = x[i] * all / Math.sqrt((E[q] - E[p]) / (q - p)); }
  const ncc = (A, i, B, j, st = 2) => { let c = 0, p = 0, q = 0; for (let k = 0; k < X; k += st) { c += A[i + k] * B[j + k]; p += A[i + k] ** 2; q += B[j + k] ** 2; } return c / Math.sqrt(p * q + 1e-12); };
  let r = seed * 9301 + 49297; const rnd = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  const L = Math.round(dur * SR), out = new Float32Array(L + SR), used = [];
  let pos = 0, src = 0, first = true;
  const join = (o, B, j) => { const c = ncc(out, o, B, j, 1); for (let k = 0; k < X; k++) { const [a, b] = xfGain((k + 0.5) / X, c); out[o + k] = out[o + k] * a + B[j + k] * b; } };
  while (pos < L + SR / 2) {
    const len = Math.round((0.16 + 0.16 * rnd()) * SR);
    if (!first) {
      let best = -9; for (let s = 0; s + len + X < N; s += 3) { let v = ncc(out, pos, y, s, 4); for (let u = 0; u < used.length; u++) if (Math.abs(used[u] - s) < 0.05 * SR) v -= 0.3 / (used.length - u); if (v > best) { best = v; src = s; } }
      join(pos, y, src);
    }
    used.push(src); if (used.length > 5) used.shift();
    const i0 = first ? 0 : X; for (let k = i0; k < len + X && pos + k < out.length; k++) out[pos + k] = y[src + k];
    pos += len; first = false;
  }
  let e0 = L, best = -9; for (let e = L - Math.round(0.1 * SR); e < L + Math.round(0.1 * SR); e++) { const v = ncc(out, e, out, 0, 4); if (v > best) { best = v; e0 = e; } }
  const c = ncc(out, e0, out, 0, 1), z = out.slice(0, e0);                  // wrap: the loop's first X s = what followed the end, faded into the start
  for (let k = 0; k < X; k++) { const [a, b] = xfGain((k + 0.5) / X, c); z[k] = out[e0 + k] * a + out[k] * b; }
  return { y: z, match: best };
}
function long(src, a, b, out, o) {
  let x = decode(SFX + src).slice(Math.round(a * SR), Math.round(b * SR)), f = o.f0 || 0;
  if (o.sweep) { const s = flattenSweep(fakeCtx, asBuf(x), 0, x.length / SR, ...o.sweep); x = s.b.getChannelData(0); f = s.f; }
  const r = longLoop(x, o.long[0]), rmsDb = finish(r.y, o);
  encode(r.y, out);
  return { src, a, b, dur: +(r.y.length / SR).toFixed(4), f0: +(f || f0Of(x, 0, x.length / SR).f0).toFixed(2), match: +r.match.toFixed(3), long: true, rmsDb };
}
function cut(src, a, b, out, o = {}) {
  if (o.long) return long(src, a, b, out, o);
  if (o.tex) return stitch(src, a, b, out, o);
  const x = decode(SFX + src), f0 = o.f0 || f0Of(x, a, b).f0 * (o.h || 1), P = f0 ? SR / f0 : SR * 0.02;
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
  const rmsDb = finish(y, o);
  encode(y, out);
  return { src, a, b: +(s1 / SR).toFixed(4), dur: +(L / SR).toFixed(4), f0: +f0.toFixed(2), match: +best.toFixed(3), rmsDb };
}
const [cmd, ...arg] = process.argv.slice(2);
if (cmd === 'analyse') analyse(arg[0], +(arg[1] || 0.75));
else if (cmd === 'f0') { const x = decode(arg[0]); console.log(f0Of(x, +arg[1], +arg[2], +(arg[3] || 28))); }
else if (cmd === 'build') {
  for (const [out, [src, ns, a, b]] of Object.entries(CLEAN)) if (out.includes(arg[0] || '')) {
    mkdirSync(SFX + 'engine/clean', { recursive: true });
    encode(denoise(decode(SFX + src), decode(SFX + ns).slice(Math.round(a * SR), Math.round(b * SR))), out); console.log(out);
  }
  const only = arg[0] || '', J = SFX + 'engine/loops/loops.json', meta = only ? JSON.parse(readFileSync(J, 'utf8')) : {};
  for (const [out, [src, a, b, o]] of Object.entries(MAP)) if (out.includes(only)) { meta[out] = cut(src, a, b, out, o); console.log(out, JSON.stringify(meta[out])); }
  mkdirSync(SFX + 'engine/pops', { recursive: true });
  for (const [out, r] of Object.entries(POPS)) if (out.includes(only)) popCut(...r, out);
  for (const [out, r] of Object.entries(TYRES)) if (out.includes(only)) tyreCut(...r, out);
  for (const [out, r] of Object.entries(LEVEL)) if (out.includes(only)) level(...r, out);
  writeFileSync(J, JSON.stringify(meta, null, 1) + '\n');
}
