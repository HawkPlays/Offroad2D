// engine/rough.js — per-section terrain roughness (level `rough`, spec-00). Pure math (no planck, no DOM), shared by physics.js
// (tyre lane colliders) and renderer.js (drawn trail top + stones / roots), so both see the same bumps.
//
//   rough [{x0, x1, amp, wave, laneBias?, style?, seed?}]
//     amp       peak height (m, 0.02-0.30)            wave   dominant spacing (m, 0.4-3.0)
//     laneBias  0 = both lanes identical bumps ... 1 = fully independent far / near lanes (cross-axle articulation); default 0.5
//     style     wave (smooth rolling value noise, +-amp) | lumps (rock-like half-sine bumps 0.3-1.0 x wave wide, random gaps)
//               | roots (narrow 0.15-0.3 m ridges, <= amp) | potholes (half-sine dips, <= amp deep, flat road between);
//               default wave. Preset: `{kind: 'potholes'}` = style potholes with the POTHOLES amp / wave (tuned to the Jeep: no
//               damage at <= 30 km/h, damage from 38 km/h); amp / wave / laneBias given in the zone still win
//     seed      integer; same seed + input = same heights on every run / device (integer PRNG + arithmetic only: no Math.random,
//               no trig)
//   Edges fade in / out over ROUGH.fade (1.5 m): no steps. Every generated face is clamped to <= ROUGH.maxSlope (tan 45° minus a
//   margin for the 1-3 cm micro-noise) along x; across z the lane blend is far gentler. Inside a zone the physics lane vertices
//   are placed ADAPTIVELY (fitKnots / roughBreaks / roughFitAt): a piecewise-linear fit with as few knots as it can, knot
//   heights free (not on the curve), every point within ROUGH.tol (1 cm) of the true shape at every lane z; flat gaps and
//   straight flanks get no vertices (a fixed 0.1 m grid cost ~2x sim step). The renderer draws the true shape (roughAt).
//   Heights apply on the trail top only: full to |z| = edge - zFade, faded to 0 at edge + zFade (berms / lip untouched).
import { TRAIL } from './trail.js';
import { TUNING } from './tuning.js';

// rough zone presets (`kind`): defaults under the zone's own keys
export const ROUGH_PRESETS = { potholes: { style: 'potholes', amp: 0.215, wave: 1.2, laneBias: 0.3 } };
export const ROUGH = { fade: 1.5, maxSlope: 0.9, tol: 0.01, cell: 0.05, zFade: 0.3, crestMin: 0.35, styles: ['wave', 'lumps', 'roots', 'potholes'] };

/** Deterministic 32-bit PRNG (mulberry32) -> [0, 1). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** Integer lattice hash -> [-1, 1] (pure integer math). */
function ihash(i, s) {
  let h = Math.imul((i | 0) ^ Math.imul(s | 0, 0x27d4eb2d), 0x9E3779B1) >>> 0;
  h ^= h >>> 15; h = Math.imul(h, 0x85ebca77) >>> 0; h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae3d) >>> 0; h ^= h >>> 16;
  return (h >>> 0) / 2147483647.5 - 1;
}
const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** 1D value noise in [-1, 1] (quintic-blended lattice hashes). */
function vnoise(x, s) {
  const i = Math.floor(x), u = x - i, f = u * u * u * (u * (u * 6 - 15) + 10);
  const a = ihash(i, s), b = ihash(i + 1, s);
  return a + (b - a) * f;
}
/** Half-sine bump sin(pi t) for t in [0, 1] (Bhaskara: pure arithmetic, < 0.2 % error). */
const hsin = t => (t <= 0 || t >= 1 ? 0 : 16 * t * (1 - t) / (5 - 4 * t * (1 - t)));

const clampNum = (v, lo, hi, d) => (Number.isFinite(+v) ? Math.min(hi, Math.max(lo, +v)) : d);

/** One raw (unfaded) profile of a zone's style on the table grid, rng-driven. */
function profile(Z, n, dx, salt) {
  const h = new Float64Array(n), R = rng((Z.seed * 7919 + salt * 104729 + 12345) >>> 0), A = Z.amp, W = Z.wave, len = (n - 1) * dx;
  if (Z.style === 'wave') {
    const s = (Z.seed * 31 + salt * 977) | 0, o = R() * 64;
    for (let i = 0; i < n; i++) { const x = i * dx; h[i] = A * (0.68 * vnoise(x / W + o, s) + 0.32 * vnoise(x / (W * 0.43) + o * 1.7 + 11, s + 1)); }
    return h;
  }
  // potholes: half-sine DIPS 0.8-1.0 x wave wide and 0.85-1 x amp deep (even: a clear speed threshold), 2-4 x wave of road between (each hole hit on its own)
  if (Z.style === 'potholes') {
    let x = 0.5 * W * R();
    while (x < len) {
      const w = W * (0.95 + 0.05 * R()), D = A;
      const i0 = Math.max(0, Math.floor(x / dx)), i1 = Math.min(n - 1, Math.ceil((x + w) / dx));
      for (let i = i0; i <= i1; i++) { const v = -D * hsin((i * dx - x) / w); if (v < h[i]) h[i] = v; }
      x += w + W * (2 + 2 * R());
    }
    return h;
  }
  // lumps: half-sine rock bumps of random width 0.3-1.0 x wave and height 0.55-1 x amp, with random gaps; roots: narrow ridges
  // 0.15-0.3 m wide, 0.4-1 x amp high, spaced ~0.6-1.4 x wave
  const roots = Z.style === 'roots';
  let x = (roots ? 0.6 : 0.3) * W * R();
  while (x < len) {
    const w = roots ? 0.15 + 0.15 * R() : W * (0.3 + 0.7 * R()), H = A * (roots ? 0.4 + 0.6 * R() : 0.55 + 0.45 * R());
    const i0 = Math.max(0, Math.floor(x / dx)), i1 = Math.min(n - 1, Math.ceil((x + w) / dx));
    for (let i = i0; i <= i1; i++) { const v = H * hsin((i * dx - x) / w); if (v > h[i]) h[i] = v; }
    x += w + (roots ? W * (0.45 + 0.8 * R()) : W * (0.1 + 0.9 * R()));
  }
  return h;
}

/** Largest function <= h with |slope| <= k (two passes): clamps every face to atan(k). */
function lipschitz(h, dx, k) {
  const s = k * dx, n = h.length;
  for (let i = 1; i < n; i++) if (h[i] > h[i - 1] + s) h[i] = h[i - 1] + s;
  for (let i = n - 2; i >= 0; i--) if (h[i] > h[i + 1] + s) h[i] = h[i + 1] + s;
  for (let i = 1; i < n; i++) if (h[i] < h[i - 1] - s) h[i] = h[i - 1] - s;   // (wave dips: no-op after the min passes when
  for (let i = n - 2; i >= 0; i--) if (h[i] < h[i + 1] - s) h[i] = h[i + 1] - s;   // already Lipschitz; kept as a guard)
  return h;
}

/**
 * Build the level's rough zones (null when the level has none): precomputed height tables on a cell grid per zone, three
 * independent sequences C (shared), L (far lane), R (near lane) blended by laneBias, plus crest marks for the renderer.
 */
export function buildRough(defs) {
  if (!Array.isArray(defs) || !defs.length) return null;
  const out = [];
  for (const d0 of defs) {
    const d = d0 && ROUGH_PRESETS[d0.kind] ? { ...ROUGH_PRESETS[d0.kind], ...d0 } : d0;
    const x0 = +d.x0, x1 = +d.x1;
    if (!(x1 > x0)) continue;
    const Z = { x0, x1, amp: clampNum(d.amp, 0, 0.3, 0.1), wave: clampNum(d.wave, 0.4, 3, 1.2), b: clampNum(d.laneBias, 0, 1, 0.5),
      style: ROUGH.styles.includes(d.style) ? d.style : 'wave', seed: (d.seed | 0) >>> 0 };
    const dx = Math.min(ROUGH.cell, Z.wave / 12), n = Math.max(2, Math.ceil((x1 - x0) / dx) + 1);
    Z.dx = (x1 - x0) / (n - 1); Z.n = n;
    const F = ROUGH.fade, fadeAt = i => { const x = i * Z.dx; return smooth(Math.min(x, x1 - x0 - x) / F); };
    const seq = [0, 1, 2].map(k => {
      const h = profile(Z, n, Z.dx, k);
      for (let i = 0; i < n; i++) h[i] *= fadeAt(i);
      return Float32Array.from(lipschitz(h, Z.dx, ROUGH.maxSlope));
    });
    [Z.C, Z.L, Z.R] = seq;
    fitKnots(Z, ROUGH.tol);
    // crest marks (renderer stones / roots): local maxima above crestMin x amp at the far lane, centre and near lane
    Z.crests = [];
    if (Z.style !== 'wave') for (const zq of [-TUNING.terrain.laneZ, 0, TUNING.terrain.laneZ]) {
      let prev = -1, cur = heightIn(Z, 0, zq);
      for (let i = 1; i < n - 1; i++) {
        const nx = heightIn(Z, i + 1, zq);
        if (cur > prev && cur >= nx && cur > ROUGH.crestMin * Z.amp) Z.crests.push({ x: x0 + i * Z.dx, z: zq, h: cur, k: (Z.seed * 131 + i * 7 + (zq > 0 ? 3 : zq < 0 ? 1 : 2)) | 0 });
        prev = cur; cur = nx;
      }
    }
    out.push(Z);
  }
  out.sort((a, b) => a.x0 - b.x0);
  return out.length ? out : null;
}
/** Lane blend weight of the near (R) sequence at z: 0 at the far lane centre (-laneZ), 1 at the near one. */
const wNear = z => smooth((z / TUNING.terrain.laneZ + 1) / 2);
function heightIn(Z, i, z) {
  const w = wNear(z), b = Z.b;
  return (1 - b) * Z.C[i] + b * ((1 - w) * Z.L[i] + w * Z.R[i]);
}

/** Rough height offset (m) at (x, z): 0 outside every zone and off the trail top (|z| faded edge - zFade .. edge + zFade). */
export function roughAt(R, x, z) {
  if (!R) return 0;
  const az = Math.abs(z), T = TRAIL, zf = ROUGH.zFade;
  if (az >= T.edge + zf) return 0;
  for (let k = 0; k < R.length; k++) {
    const Z = R[k];
    if (x < Z.x0) return 0;
    if (x > Z.x1) continue;
    const f = (x - Z.x0) / Z.dx, i = Math.min(Z.n - 2, Math.floor(f)), t = f - i;
    const w = wNear(z), b = Z.b, C = Z.C, L = Z.L, Rr = Z.R;
    const a = (1 - b) * C[i] + b * ((1 - w) * L[i] + w * Rr[i]), c = (1 - b) * C[i + 1] + b * ((1 - w) * L[i + 1] + w * Rr[i + 1]);
    const zk = az <= T.edge - zf ? 1 : 1 - smooth((az - (T.edge - zf)) / (2 * zf));
    return (a + (c - a) * t) * zk;
  }
  return 0;
}

/**
 * Physics fit of a zone (Z.kx knot x, Z.kF / Z.kN knot heights of the far / near lane combos F = (1-b)C + bL, N = (1-b)C + bR):
 * at any z the rough height is (1-w)F + wN (w = wNear(z)), so F and N each within tol = every lane z within tol. The table is
 * linear between cells, so checking cell nodes is exact. Cone greedy (swing filter): from each knot keep the interval of
 * slopes that pass within tol of every node so far (and |slope| <= maxSlope), for F and N together; extend while both stay
 * non-empty, then end the segment at the last node with the mid slope (its height is within tol, not on the curve). Zone ends
 * stay exactly on the curve (= 0: no step). O(n), deterministic.
 */
function fitKnots(Z, tol) {
  const n = Z.n, b = Z.b, F = new Float64Array(n), N = new Float64Array(n), dx = Z.dx, S = ROUGH.maxSlope;
  for (let i = 0; i < n; i++) { F[i] = (1 - b) * Z.C[i] + b * Z.L[i]; N[i] = (1 - b) * Z.C[i] + b * Z.R[i]; }
  const K = [0], VF = [F[0]], VN = [N[0]];
  let s = 0, vf = F[0], vn = N[0];
  while (s < n - 1) {
    let fl = -S, fh = S, nl = -S, nh = S, e = s, bf = 0, bn = 0;
    for (let j = s + 1; j < n; j++) {
      const d = (j - s) * dx, t = j === n - 1 ? 0 : tol;            // the zone end must land on the curve
      const a1 = Math.max(fl, (F[j] - t - vf) / d), a2 = Math.min(fh, (F[j] + t - vf) / d);
      const c1 = Math.max(nl, (N[j] - t - vn) / d), c2 = Math.min(nh, (N[j] + t - vn) / d);
      if (a1 > a2 + 1e-12 || c1 > c2 + 1e-12) break;
      fl = a1; fh = a2; nl = c1; nh = c2; e = j;
      bf = j === n - 1 ? (F[j] - vf) / d : (fl + fh) / 2; bn = j === n - 1 ? (N[j] - vn) / d : (nl + nh) / 2;
    }
    if (e === s) { e = s + 1; bf = (F[e] - vf) / dx; bn = (N[e] - vn) / dx; }   // (cannot happen: the next node always fits)
    vf += bf * (e - s) * dx; vn += bn * (e - s) * dx;
    if (e === n - 1) { vf = F[e]; vn = N[e]; }
    K.push(e); VF.push(vf); VN.push(vn); s = e;
  }
  Z.kx = Float64Array.from(K, i => (i === n - 1 ? Z.x1 : Z.x0 + i * dx));
  Z.kF = Float64Array.from(VF); Z.kN = Float64Array.from(VN);
}

/** Knot x positions of every zone strictly inside (a, b): the extra physics lane vertices there ([] when none). */
export function roughBreaks(R, a, b) {
  const out = [];
  if (R && b > a) for (const Z of R) {
    if (Z.x1 <= a || Z.x0 >= b) continue;
    for (let k = 0; k < Z.kx.length; k++) { const x = Z.kx[k]; if (x > a + 1e-9 && x < b - 1e-9) out.push(x); }
  }
  return out;
}

/** Physics rough height at (x, z): the knot fit (within ROUGH.tol of roughAt), same z fades as roughAt. */
export function roughFitAt(R, x, z) {
  if (!R) return 0;
  const az = Math.abs(z), T = TRAIL, zf = ROUGH.zFade;
  if (az >= T.edge + zf) return 0;
  for (let q = 0; q < R.length; q++) {
    const Z = R[q];
    if (x < Z.x0) return 0;
    if (x > Z.x1) continue;
    const X = Z.kx;
    let i = 0, hi = X.length - 1;
    while (hi - i > 1) { const m = (i + hi) >> 1; if (X[m] <= x) i = m; else hi = m; }
    const t = (x - X[i]) / (X[hi] - X[i]), w = wNear(z);
    const f = Z.kF[i] + (Z.kF[hi] - Z.kF[i]) * t, nn = Z.kN[i] + (Z.kN[hi] - Z.kN[i]) * t;
    const zk = az <= T.edge - zf ? 1 : 1 - smooth((az - (T.edge - zf)) / (2 * zf));
    return ((1 - w) * f + w * nn) * zk;
  }
  return 0;
}

/** Zone at x (or null). */
export function roughZoneAt(R, x) {
  if (R) for (const Z of R) if (x >= Z.x0 && x <= Z.x1) return Z;
  return null;
}
