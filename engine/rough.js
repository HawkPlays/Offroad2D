// engine/rough.js — per-section terrain roughness (level `rough`, spec-00). Pure math (no planck, no DOM), shared by physics.js
// (tyre lane colliders) and renderer.js (drawn trail top + stones / roots), so both see the same bumps.
//
//   rough [{x0, x1, amp, wave, laneBias?, style?, seed?}]
//     amp       peak height (m, 0.02-0.30)            wave   dominant spacing (m, 0.4-3.0)
//     laneBias  0 = both lanes identical bumps ... 1 = fully independent far / near lanes (cross-axle articulation); default 0.5
//     style     wave (smooth rolling value noise, +-amp) | lumps (rock-like half-sine bumps 0.3-1.0 x wave wide, random gaps)
//               | roots (narrow 0.15-0.3 m ridges, <= amp); default wave
//     seed      integer; same seed + input = same heights on every run / device (integer PRNG + arithmetic only: no Math.random,
//               no trig)
//   Edges fade in / out over ROUGH.fade (1.5 m): no steps. Every generated face is clamped to <= ROUGH.maxSlope (tan 45° minus a
//   margin for the 1-3 cm micro-noise) along x; across z the lane blend is far gentler. Inside a zone the physics lane vertices
//   are resampled to <= min(ROUGH.res, wave / 6) (rough.resOf).
//   Heights apply on the trail top only: full to |z| = edge - zFade, faded to 0 at edge + zFade (berms / lip untouched).
import { TRAIL } from './trail.js';
import { TUNING } from './tuning.js';

export const ROUGH = { fade: 1.5, maxSlope: 0.9, res: 0.1, cell: 0.05, zFade: 0.3, crestMin: 0.35, styles: ['wave', 'lumps', 'roots'] };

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
  for (const d of defs) {
    const x0 = +d.x0, x1 = +d.x1;
    if (!(x1 > x0)) continue;
    const Z = { x0, x1, amp: clampNum(d.amp, 0, 0.3, 0.1), wave: clampNum(d.wave, 0.4, 3, 1.2), b: clampNum(d.laneBias, 0, 1, 0.5),
      style: ROUGH.styles.includes(d.style) ? d.style : 'wave', seed: (d.seed | 0) >>> 0 };
    const dx = Math.min(ROUGH.cell, Z.wave / 12), n = Math.max(2, Math.ceil((x1 - x0) / dx) + 1);
    Z.dx = (x1 - x0) / (n - 1); Z.n = n; Z.res = Math.min(ROUGH.res, Z.wave / 6);
    const F = ROUGH.fade, fadeAt = i => { const x = i * Z.dx; return smooth(Math.min(x, x1 - x0 - x) / F); };
    const seq = [0, 1, 2].map(k => {
      const h = profile(Z, n, Z.dx, k);
      for (let i = 0; i < n; i++) h[i] *= fadeAt(i);
      return Float32Array.from(lipschitz(h, Z.dx, ROUGH.maxSlope));
    });
    [Z.C, Z.L, Z.R] = seq;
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

/** Finest lane-vertex spacing any rough zone overlapping [a, b] needs (Infinity if none). */
export function roughRes(R, a, b) {
  let r = Infinity;
  if (R) for (const Z of R) if (b >= Z.x0 && a <= Z.x1) r = Math.min(r, Z.res);
  return r;
}

/** Zone at x (or null). */
export function roughZoneAt(R, x) {
  if (R) for (const Z of R) if (x >= Z.x0 && x <= Z.x1) return Z;
  return null;
}
