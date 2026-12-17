// Trail-edge dressing for the WebGL renderer (visual only: never read by physics; docs/renderer-gl-props.md).
// Built once per level (setLevel), seeded by the level (same props every run), in x sections (frustum culling):
//   crumble  ragged edge ribbon: crumbled lip over the rim, a slight soil overhang, a ragged bottom down the face (ground material)
//   spills   loose soil fans down the near face (ground material)
//   stones   small stones built in code (jittered icosahedra, rock texture) along the lip and on the face; soil clods at root tops
//   cards    alpha cards from the props atlas (tools/process-props.mjs): grass clumps (sway), hanging / sideways roots, face twigs, stumps
//   decals   flat debris patches + twigs lying on the trail top
// The drawn edge never sits inside the physics rim (|z| = TRAIL.rim) and at most edgeMax past it: it never misleads a fall.
// LOW graphics: the core share of each kind only (drawRange / instance count), no sway.
import * as THREE from './vendor/three.mjs';
import { TUNING } from './tuning.js';
import { edgeDrop } from './trail.js';
import { surfClass, faceClass, groundAttrs } from './gl-ground.js';
import { dressSection, pumpX } from './gl-dress.js';
const PADW = () => { const P = TUNING.render.gl.dress.pad; return P.w + 2 * P.end; };   // pump pad span (gl-dress padGeometry): no far rim dressing on it

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
const isWater = n => /ford|water|river/.test(n || '');
const digs = (name, s) => (s && s.dig != null ? s.dig : /mud|bog/.test(name) ? 1 : /clay/.test(name) ? 0.6 : 0) > 0;   // physics digOf: ruts re-shape it

/** Seeded PRNG (mulberry32) in [0, 1). */
export function prng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/** Level seed: FNV-1a of the level name + its ground extent (two levels never share a layout; one level always does). */
export function levelSeed(level) {
  const g = level.ground || [], x0 = g.length && g[0].points.length ? g[0].points[0][0] : 0, last = g.length ? g[g.length - 1].points : null;
  const s = `${level.name || ''}|${x0.toFixed(2)}|${last && last.length ? last[last.length - 1][0].toFixed(2) : 0}|${g.length}`;
  let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}
// smooth seeded 1D value noise in [-1, 1] (pure function of x: the edge never depends on build order)
const h1 = (i, s) => { const v = Math.sin(i * 127.1 + s * 311.7) * 43758.5453; return v - Math.floor(v); };
const n1 = (x, s) => { const i = Math.floor(x), f = x - i, u = f * f * (3 - 2 * f); return lerp(h1(i, s), h1(i + 1, s), u) * 2 - 1; };

/** Drawn crumb offset past the DRAWN rim (m) at x on side s (+1 near, -1 far): in [edgeMin, edgeMax], ragged at two scales
 *  (~0.35 m bites + ~0.1 m crumbs) on top of the EdgeLine wave. */
export function edgeOffset(x, s, seed) {
  const P = TUNING.render.gl.props, k = (seed % 997) + (s > 0 ? 0 : 501);
  const t = clamp(0.5 + 0.5 * (0.65 * n1(x / 0.35, k) + 0.35 * n1(x / 0.11, k + 3)), 0, 1);
  return P.edgeMin + (P.edgeMax - P.edgeMin) * t;
}

/** The drawn trail edge line (visual only, docs/renderer-gl-props.md): the rim wanders off the physics rim in long irregular
 *  waves (1-4 m) + small notches, inward at most the gap between the widest rig's outer tyre edge in the normal lane range
 *  (TRAIL.half + line.tyreZ) and the rim, minus line.inKeep; outward at most line.out. Never inward near things standing at /
 *  spanning the edge (logs, rock strips, bridges, water, fords, anchors, posts, non-lip edge types): only outward there.
 *  The terrain mesh (rows zA..rim scaled, the face translated), the crumble ribbon and the props all use it. Pure function of
 *  the level (seeded): the same every run, never read by physics. */
export class EdgeLine {
  constructor(level, TR) {
    const L = TUNING.render.gl.props.line, T = TR.trail, rim = T.rim ?? 2.85;
    this.rim = rim; this.seed = levelSeed(level); this.zA = (T.half ?? 1.15) + L.tyreZ;
    this.inMax = Math.max(0, rim - this.zA - L.inKeep); this.outMax = L.out;
    const runs = this.runs = TR.ground.filter(g => g.base.length >= 2); this.TR = TR;
    let x0 = Infinity, x1 = -Infinity; for (const g of runs) { x0 = Math.min(x0, g.base[0][0]); x1 = Math.max(x1, g.base[g.base.length - 1][0]); }
    if (!(x1 > x0)) { x0 = 0; x1 = 1; }
    // no-inward intervals
    const iv = [], add = (a, b, pad) => iv.push([a - pad, b + pad]);
    for (const l of level.logSpans || [...(level.logDefs || []), ...(level.logs || [])]) if (l && l.x != null) add(l.x, l.x, (l.r || 0.3) + L.clear);
    for (const b of level.bridges || []) if (b.from && b.to) add(Math.min(b.from[0], b.to[0]), Math.max(b.from[0], b.to[0]), 2.5);
    for (const q of level.water || []) add(q.x0, q.x1, 0.5);
    for (const g of runs) if (isWater(g.surface)) add(g.base[0][0], g.base[g.base.length - 1][0], 0.6);
    for (const a of [...(level.anchors || []), ...(level.signs || []), ...(level.stages || []), ...(level.checkpoints || []), ...(level.refuel || []).map(q => ({ x: pumpX(q) })), level.finish]) if (a && a.x != null) add(a.x, a.x, L.clear);
    const E = level.edges || (level.zones && level.zones.edges) || [];
    for (const e of Array.isArray(E) ? E : []) if (e && e.type && e.type !== 'lip' && e.x0 != null) add(e.x0, e.x1 ?? e.x0, L.clear);
    // tables at dx (per side): wave in [-1, 1] -> off
    const dx = this.dx = 0.05, n = Math.ceil((x1 - x0) / dx) + 3; this.x0 = x0 - dx;
    this.tab = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const x = this.x0 + i * dx; let m = 0;
      for (const [a, b] of iv) { const d = x < a ? a - x : x > b ? x - b : 0; m = Math.max(m, 1 - clamp(d / L.fade, 0, 1)); }
      const inA = this.inMax * (1 - m * m * (3 - 2 * m));
      for (const s of [0, 1]) {
        const k = (this.seed % 1009) + s * 613;
        const w = 0.45 * n1(x / 1.1, k) + 0.35 * n1(x / 2.2, k + 1) + 0.3 * n1(x / 3.9, k + 2);
        const c = clamp(1.8 * w, -1, 1); let v = c < 0 ? c * inA : c * this.outMax;
        v -= L.notch * clamp((n1(x / 0.55, k + 5) - 0.35) / 0.65, 0, 1) ** 1.5;   // small notches (inward)
        this.tab[s][i] = clamp(v, -inA, this.outMax);
      }
    }
  }
  /** Drawn rim offset (m, + = outward) at x on side s (+1 near, -1 far). */
  off(x, s) { const T = this.tab[s > 0 ? 0 : 1], f = clamp((x - this.x0) / this.dx, 0, T.length - 1.001), i = Math.floor(f); return lerp(T[i], T[i + 1], f - i); }
  /** The offset as the terrain mesh draws it: linear between run g's base columns (exact match to the mesh edge). */
  offMesh(g, x, s) {
    const B = g.base, n = B.length; if (n < 2) return this.off(x, s);
    let lo = 0, hi = n - 1; if (x <= B[0][0]) return this.off(B[0][0], s); if (x >= B[n - 1][0]) return this.off(B[n - 1][0], s);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (B[m][0] <= x) lo = m; else hi = m; }
    const d = B[hi][0] - B[lo][0]; return lerp(this.off(B[lo][0], s), this.off(B[hi][0], s), d > 1e-6 ? (x - B[lo][0]) / d : 0);
  }
  /** The offset the mesh draws at x (the top run there: column interpolation, as offMesh). */
  offD(x, s) {
    let best = null, by = -Infinity;
    for (const g of this.runs) { const b = g.base, n = b.length; if (x < b[0][0] || x > b[n - 1][0]) continue; let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m][0] <= x) lo = m; else hi = m; } const d = b[hi][0] - b[lo][0], y = lerp(b[lo][1], b[hi][1], d > 1e-6 ? (x - b[lo][0]) / d : 0); if (y > by) { by = y; best = g; } }
    return best ? this.offMesh(best, x, s) : this.off(x, s);
  }
  /** Physics row z -> drawn z, given the offset o of its side: |z| <= zA unchanged, zA..rim scaled to zA..rim + o, past it + o. */
  warp(z, o) {
    const az = Math.abs(z), A = this.zA, r = this.rim; if (az <= A) return z;
    return Math.sign(z) * (az <= r ? A + (az - A) * (r + o - A) / (r - A) : az + o);
  }
  /** Drawn z -> physics row z (inverse of warp). */
  unwarp(z, o) {
    const az = Math.abs(z), A = this.zA, r = this.rim, rd = r + o; if (az <= A) return z;
    return Math.sign(z) * (az <= rd ? A + (az - A) * (r - A) / Math.max(1e-4, rd - A) : az - o);
  }
  /** Lip line darkness at x, side s, in [0, 1]: patchy (0 = no dark line there), varied width / darkness. */
  lipDark(x, s) { const k = (this.seed % 787) + (s > 0 ? 0 : 389); return clamp((n1(x / 0.7, k) + 0.15) / 0.6, 0, 1) * (0.55 + 0.45 * (0.5 + 0.5 * n1(x / 0.19, k + 4))); }
  /** Lip top highlight at x, side s, in [0, 1]. */
  lipHi(x, s) { const k = (this.seed % 541) + (s > 0 ? 0 : 271); return clamp(0.5 + 0.7 * n1(x / 0.45, k), 0, 1); }
}

export class EdgeProps {
  /** R: the RendererGL (terrain, art, ground materials, tints). */
  constructor(R) {
    this.R = R; this.group = new THREE.Group(); this.group.name = 'props';
    this.u = { uTime: { value: 0 }, uWind: { value: 0 } };
    this.low = false; this.items = { grass: [], roots: [], twigs: [], stumps: [], debris: [], stones: [], clods: [], spills: 0, bushes: [], objects: [], lvProps: [] };
    this.cores = [];                                                   // [mesh, core count, full count, instanced]
  }
  /** Build every section of the level (level: setLevel's static level; atlas: the props texture or null). */
  build(level, atlas, man) {
    const R = this.R, TR = R.terrain, T = TR.trail, P = TUNING.render.gl.props, rim = T.rim ?? 2.85;
    this.seed = levelSeed(level); this.atlas = atlas || null; const EL = this.EL = R.edgeL || new EdgeLine(level, TR);
    const rnd = prng(this.seed), runs = TR.ground.filter(g => g.base.length >= 2);
    let x0 = Infinity, x1 = -Infinity; for (const g of runs) { x0 = Math.min(x0, g.base[0][0]); x1 = Math.max(x1, g.base[g.base.length - 1][0]); }
    if (!(x1 > x0)) return this;
    // keep-outs: water bands, bridge spans (+ abutments), fords
    const out = [];
    for (const q of level.water || []) out.push([q.x0 - 0.5, q.x1 + 0.5]);
    for (const b of level.bridges || []) if (b.from && b.to) out.push([Math.min(b.from[0], b.to[0]) - 2.5, Math.max(b.from[0], b.to[0]) + 2.5]);
    const blocked = x => out.some(o => x >= o[0] && x <= o[1]);
    const pads = (level.refuel || []).map(q => [pumpX(q) - PADW() / 2, pumpX(q) + PADW() / 2]); this.padAt = x => pads.some(o => x >= o[0] && x <= o[1]);
    const runAt = x => { let best = null, by = -Infinity; for (const g of runs) { const b = g.base, n = b.length; if (x < b[0][0] || x > b[n - 1][0]) continue; let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m][0] <= x) lo = m; else hi = m; } const dx = b[hi][0] - b[lo][0], y = lerp(b[lo][1], b[hi][1], dx > 1e-6 ? (x - b[lo][0]) / dx : 0); if (y > by) { by = y; best = g; } } return best; };
    // depth below the rim top -> face z offset past the rim (inverse of edgeDrop, as the rock face)
    const dW = T.dropW || 0.3, ZD = []; for (let i = 0; i <= 60; i++) { const d = i * 0.025; let lo = 0, hi = 1; for (let k = 0; k < 20; k++) { const t = (lo + hi) / 2; if (edgeDrop(T, rim + t * dW) < d) lo = t; else hi = t; } ZD.push((lo + hi) / 2 * dW); }
    const faceZ = (d, o = 0) => { const f = clamp(d / 0.025, 0, 59.999), i = Math.floor(f); return rim + o + lerp(ZD[i], ZD[i + 1], f - i); };   // o: drawn edge offset
    this.faceZ = faceZ;
    const info = x => {                                                // surface + density class at x
      const g = runAt(x); if (!g) return null;
      const s = g.surface, cls = surfClass(s)[0], fc = faceClass(s), water = isWater(s);
      return { g, s, cls, fc, water, o: sd => EL.offMesh(g, x, sd), dens: water ? 0 : (P.dens[cls] ?? 1), soil: fc === 'dirt', dig: digs(s, R.surfaces && R.surfaces[s]) };
    };
    // bushes + objects: their own stream (the older dressing keeps its placement); keep-outs: logs / rocks, bridges, water,
    // signs, anchors, posts, pumps (pad = clear m round each)
    const rndB = prng((this.seed ^ 0x5bd1e995) >>> 0), rndO = prng((this.seed ^ 0x9e3779b9) >>> 0), things = []; this._nb = 0;
    for (const l of level.logSpans || [...(level.logDefs || []), ...(level.logs || [])]) if (l && l.x != null) things.push([l.x - (l.r || 0.3), l.x + (l.r || 0.3)]);
    for (const b of level.bridges || []) if (b.from && b.to) things.push([Math.min(b.from[0], b.to[0]) - 2.5, Math.max(b.from[0], b.to[0]) + 2.5]);
    for (const q of level.water || []) things.push([q.x0 - 0.5, q.x1 + 0.5]);
    for (const g of runs) if (isWater(g.surface)) things.push([g.base[0][0] - 0.6, g.base[g.base.length - 1][0] + 0.6]);
    for (const a of [...(level.anchors || []), ...(level.signs || []), ...(level.stages || []), ...(level.checkpoints || []), ...(level.refuel || []).map(q => ({ x: pumpX(q), w: PADW() })), level.finish]) if (a && a.x != null) things.push([a.x - (a.w || 0) / 2, a.x + (a.w || 0) / 2]);
    const near = (x, pad) => things.some(([a, b]) => x > a - pad && x < b + pad);
    const sc = level.scenery || {}, pal = sc.pal || 'forest';
    this._silBuild(R);
    const SEC = P.section;
    for (let xa = x0; xa < x1; xa += SEC) this._section(xa, Math.min(x1, xa + SEC), { TR, T, P, rim, rnd, rndB, rndO, x0, x1, info, blocked, near, pal, faceZ, atlas, man, EL, level });
    return this;
  }

  _section(xa, xb, C) {
    const { TR, T, P, rim, rnd, info, blocked, faceZ, EL } = C, R = this.R, seed = this.seed;
    const sec = new THREE.Group(); sec.name = 'props-sec'; this.group.add(sec);
    // -- crumble ribbon + spills (ground material per face class + surface tint) --------------------------------------------
    const buckets = new Map();
    const bucket = (I) => { let b = buckets.get(I.s); if (!b) buckets.set(I.s, b = { cls: I.cls, fc: I.fc, s: I.s, pos: [], sh: [], w: [], uv: [], idx: [] }); return b; };
    const NP = 6, quad = (b, a, c, s) => { for (let k = 0; k < NP - 1; k++) { const p = a + k, q = c + k; if (s > 0) b.idx.push(p, p + 1, q, q, p + 1, q + 1); else b.idx.push(p, q, p + 1, q, q + 1, p + 1); } };
    for (const s of [1, -1]) {
      let prev = null;
      for (let x = xa; x <= xb + 1e-6; x += P.crumbleDx) {
        const I = blocked(x) || (s < 0 && this.padAt(x)) ? null : info(x);   // far rim: none across a pump pad
        if (!I || I.water) { prev = null; continue; }
        const ci = Math.round(x / P.crumbleDx), hj = h1(ci, seed + (s > 0 ? 5 : 9)) * 2 - 1;   // per-column crumbs
        const o = I.o(s), lD = EL.lipDark(x, s), lH = EL.lipHi(x, s);   // drawn edge offset; patchy dark lip line; lip top highlight
        const yTop = TR.surfY(x, s * rim), e = clamp(edgeOffset(x, s, seed) + 0.004 * hj, P.edgeMin, P.edgeMax), j1 = n1(x / 0.21, seed + 11), j2 = n1(x / 0.47, seed + 17);
        const zIn = 0.06 + 0.04 * (0.5 + 0.5 * j2);                       // ribbon start on the lip's outer slope
        // crumbled notches: the rim breaks down a few cm in places (height only: the edge stays where the physics rim is)
        const rk = I.fc === 'rock' ? P.rockK : 1, bite = rk * P.bite * clamp((n1(x / 0.28, seed + 23) - 0.15) / 0.85, 0, 1) ** 0.7 + 0.008 * (0.5 + 0.5 * hj);
        const dB = rk * (P.crumbleD * (0.6 + 0.8 * (0.5 + 0.5 * j1)) + P.crumbleJag * hj);   // ragged, jagged crumble bottom (depth below the rim top)
        // (offset past the rim, height above the rim top, shade, face blend): lip slope -> crumbled rim (overhang tip) -> under the tip -> face
        const pts = [
          [-zIn, TR.surfY(x, s * (rim - zIn)) - yTop + 0.004, P.shTop, 0],
          [-0.02, TR.surfY(x, s * (rim - 0.02)) - yTop + 0.006, P.shTop * lerp(1, P.shHi, lH), 0.15],   // lip top highlight (the notch never cuts into the trail top)
          [Math.max(e, faceZ(bite) - rim + 0.006), 0.004 + 0.003 * j1 - bite, P.shRim * lerp(1, 1.12, lH), 0.6],   // (in front of the face where notched)
          [Math.max(e - 0.006, faceZ(0.01 + 0.03 * lD + bite) - rim + 0.002), -(0.01 + 0.03 * lD) - bite, lerp(P.shFace * 1.1, P.shUnder, lD), 1],   // dark under-tip: patchy, varied width
          [Math.max(faceZ(0.06 * rk + bite) - rim, e - P.overhang) + 0.01, -0.06 * rk - bite, P.shFace * 1.15 * rk, 1],
          [faceZ(dB + bite) - rim + 0.012, -dB - bite, P.shFace * rk, 1],
        ];
        // uv: (trail-top arc, z) on the lip like the top mesh, then on by the cross-section's length (no stretched streaks)
        const b = bucket(I), n0 = b.pos.length / 3, u = this._arcAt(I.g, x);
        let v = s * (rim + pts[0][0]), py = 0, pz = 0;
        pts.forEach(([ofs, dy, sh, w], k) => {
          const y = yTop + dy, z = EL.warp(s * (rim + ofs), o);
          if (k) v += s * Math.hypot(y - py, z - pz); py = y; pz = z;
          b.pos.push(x, y, z); b.sh.push(sh); b.w.push(w); b.uv.push(u, v);
        });
        if (prev && prev.b === b) quad(b, prev.n, n0, s);
        if (prev && prev.b !== b) {                                      // surface change: repeat this column into the old bucket (no gap)
          const ob = prev.b, m0 = ob.pos.length / 3;
          for (let k = 0; k < NP; k++) { const q = n0 + k; ob.pos.push(b.pos[3 * q], b.pos[3 * q + 1], b.pos[3 * q + 2]); ob.sh.push(b.sh[q]); ob.w.push(b.w[q]); ob.uv.push(b.uv[2 * q], b.uv[2 * q + 1]); }
          quad(ob, prev.n, m0, s);
        }
        prev = { b, n: n0 };
      }
    }
    // soil spills down the near face: loose fans tapering out downward, a little proud of the face; the centre is lighter (fresh
    // soil), the sides take the face's own shade (they blend into it, no hard outline)
    for (let x = xa + rnd() * 2; x < xb; x += this._gap(rnd, P.rate.spill)) {
      const I = blocked(x) ? null : info(x); if (!I || I.water || I.fc === 'rock') continue;
      const L = lerp(0.25, 0.8, rnd()), W = lerp(0.12, 0.35, rnd()), d0 = 0.012, rows = 7, so = I.o(1);   // starts at the rim: over the lip line
      if (!info(x - W - 0.05) || !info(x + W + 0.05)) continue;   // whole fan on the ground (level ends)
      const b = bucket(I), n0 = b.pos.length / 3, lean = (rnd() - 0.5) * 0.15;
      for (let r = 0; r <= rows; r++) {
        const t = r / rows, d = d0 + L * t, w = W * Math.sin(Math.PI * (0.12 + 0.88 * t) * 0.55) * (0.75 + 0.5 * rnd()) * (1 - 0.6 * t * t), bulge = 0.01 * Math.sin(Math.PI * t) + 0.005;
        for (const u of [-1, 0, 1]) {
          const xx = x + lean * t + u * w / 2 + (rnd() - 0.5) * 0.03, dd = d + (u ? 0.02 * rnd() : 0), yy = TR.surfY(xx, rim) - dd;
          b.pos.push(xx, yy, faceZ(dd, so) + (u ? 0.006 : bulge) + 0.004); b.w.push(1); b.uv.push(xx, yy);
          b.sh.push(u ? this.R._faceShade ? this.R._faceShade(dd) : 0.6 : lerp(P.shSpill, this.R._faceShade ? this.R._faceShade(dd) : 0.6, t * t));
        }
        if (r) for (let k = 0; k < 2; k++) { const a = n0 + (r - 1) * 3 + k, c = a + 3; b.idx.push(a, c, a + 1, a + 1, c, c + 1); }
      }
      this.items.spills++;
    }
    for (const b of buckets.values()) if (b.idx.length) sec.add(this._groundMesh(b));
    // -- stones + soil clods (instanced) ------------------------------------------------------------------------------------
    // stones in groups of 3-6 (5-15 cm, small ones mixed in), along the lip outside the tyre track (|z| - r >= EdgeLine.zA) and
    // down the face (rock face: top 20 cm only, it is displaced below)
    const stones = [], clods = [], G = P.stoneGroup;
    const stone = (I, big) => { const r = big ? lerp(G.r[0], G.r[1], rnd() ** G.skew) : lerp(G.small[0], G.small[1], rnd()); return { r, k: I.cls, core: rnd() < P.lowShare }; };
    for (const s of [1, -1]) {
      for (let xc = xa + rnd() * 0.6; xc < xb; xc += this._gap(rnd, P.rate.stoneLip * this._dAt(info, xc, 'stone'))) {
        const n = G.n[0] + Math.floor(rnd() * (G.n[1] - G.n[0] + 1)), spread = lerp(0.15, 0.4, rnd());
        for (let i = 0; i < n; i++) {
          const x = xc + (rnd() - 0.5) * 2 * spread, I = blocked(x) ? null : info(x); if (!I || I.water) continue;
          const st = stone(I, rnd() > G.smallShare), o = I.o(s), ofs = lerp(-0.07, 0.03, rnd());
          const z = EL.warp(s * (rim + ofs), o); if (Math.abs(z) - st.r < EL.zA) continue;   // never inside the tyre track
          stones.push({ ...st, x, y: TR.surfY(x, s * (rim + Math.min(ofs, 0))) - 0.3 * st.r, z });
        }
      }
    }
    for (let xc = xa + rnd() * 0.8; xc < xb; xc += this._gap(rnd, P.rate.stoneFace * this._dAt(info, xc, 'stone'))) {
      const I0 = blocked(xc) ? null : info(xc); if (!I0 || I0.water) continue;
      const dMax = I0.fc === 'rock' ? 0.2 : 1.4, dc = lerp(0.04, dMax, rnd() ** 1.5), n = G.n[0] + Math.floor(rnd() * (G.n[1] - G.n[0] + 1)), spread = lerp(0.12, 0.35, rnd());
      for (let i = 0; i < n; i++) {
        const x = xc + (rnd() - 0.5) * 2 * spread, I = blocked(x) ? null : info(x); if (!I || I.water) continue;
        const st = stone(I, rnd() > G.smallShare), d = clamp(dc + (rnd() - 0.5) * spread * 0.6, 0.03, dMax);
        stones.push({ ...st, x, y: TR.surfY(x, rim) - d, z: faceZ(d, I.o(1)) + 0.4 * st.r });
      }
    }
    // -- cards: grass (sway), roots, face twigs, stumps --------------------------------------------------------------------
    const cards = [], items = C.man ? C.man.items : [], pick = kind => { const L = items.filter(i => i.kind === kind); return L.length ? L[Math.floor(rnd() * L.length)] : null; };
    const card = (it, o) => { if (!it) return; cards.push({ it, ...o }); };
    // grass: clusters of grassN clumps at the rims (bare gaps of random length between), mixed sizes, some leaning; a few tufts
    // on the far bank 0.3-1.5 m behind the rim. Never on the trail top or a tyre's path (|z| >= drawn rim), the face, or rock.
    // Count kept: clusters at rate / mean cluster size.
    const gN = P.grassN, gMean = (gN[0] + gN[1]) / 2;
    for (const s of [1, -1]) for (let xc = xa + this._gap(rnd, P.rate.grass * this._dAt(info, xa, 'grass') / gMean); xc < xb; xc += this._gap(rnd, P.rate.grass * this._dAt(info, xc, 'grass') / gMean)) {   // (first cluster: a full gap in, as the rest)
      const bank = s < 0 && rnd() < 2 * P.bankShare, n = gN[0] + Math.floor(rnd() * (gN[1] - gN[0] + 1));   // bank clusters scatter wider
      let x = xc;
      for (let i = 0; i < n; i++, x += bank ? lerp(0.25, 0.9, rnd()) : lerp(0.08, 0.3, rnd())) {
        const I = blocked(x) ? null : info(x); if (!I || I.water || I.cls === 'rock' || I.fc === 'rock') continue;
        const it = pick('grass') || pick('tussock'), sc = lerp(P.grassS[0], P.grassS[1], rnd()), w = (it && it.kind === 'grass' ? 0.62 : P.grassW) * sc * (bank ? 0.8 : 1), yTop = TR.surfY(x, s * rim), o = I.o(s), e = edgeOffset(x, s, seed);
        const d = bank ? lerp(0.0, 0.04, rnd()) : lerp(0.02, 0.06, rnd()), z = bank ? -(rim + o + lerp(P.bankZ[0], P.bankZ[1], rnd())) : s > 0 ? rim + o + e + 0.015 + 0.03 * rnd() : -(rim + o + e + 0.03 + 0.04 * rnd());
        const lean = rnd() < 0.4 ? (rnd() - 0.5) * 2 * P.grassLean : 0;
        card(it, { kind: 'grass', x, y: s < 0 ? this.baseY(x, z, TR) - d : yTop - d, z, w, tilt: s < 0 ? this._tiltS(TR, x, w) : this._tilt(TR, x, s, w), pin: s < 0 ? -d : null, lean, bank, flip: rnd() < 0.5, tint: this._grassTint(rnd, I), sway: [lerp(0, 6.28, rnd()), lerp(0.7, 1.3, rnd())], core: rnd() < P.lowShare, sink: 0.04 });
        this.items.grass.push(cards[cards.length - 1]);
      }
    }
    // roots: soil faces only, rootW (35-70 cm); hanging ones from the lip (clod on top), sideways ones just under it
    for (const [kind, rate] of [['rootHang', P.rate.rootHang], ['rootSide', P.rate.rootSide]]) for (let x = xa + rnd() * 2; x < xb; x += this._gap(rnd, rate * this._dAt(info, x, 'root'))) {
      const I = blocked(x) ? null : info(x); if (!I || I.water || !I.soil) continue;
      const it = pick(kind), w = lerp(P.rootW[0], P.rootW[1], rnd()), yTop = TR.surfY(x, rim), d = kind === 'rootHang' ? lerp(0.02, 0.05, rnd()) : lerp(0.06, 0.14, rnd());
      const o = { kind, x, yTop, d0: d, w, flip: rnd() < 0.5, tint: this._rootTint(rnd), core: rnd() < P.lowShare, face: true, o: I.o(1) };
      card(it, o); this.items.roots.push(o);
      if (kind === 'rootHang') clods.push({ x: x + (rnd() - 0.5) * w * 0.4, y: yTop - 0.015, z: faceZ(0.02, o.o) + 0.02, r: lerp(0.025, 0.045, rnd()), k: 'dirt', core: o.core });
    }
    // twigs scattered on the near face (not on rock)
    for (let x = xa + rnd() * 2; x < xb; x += this._gap(rnd, P.rate.twigFace * this._dAt(info, x, 'twig'))) {
      const I = blocked(x) ? null : info(x); if (!I || I.water || I.fc === 'rock') continue;
      const it = pick('twig'); if (!it) continue;
      const w = lerp(0.2, 0.45, rnd()) * (0.6 + it.len), d = lerp(0.12, 1.2, rnd()), yTop = TR.surfY(x, rim);
      const o = { kind: 'twig', x, yTop, d0: Math.max(0.08, d - w * 0.3), w, flip: rnd() < 0.5, tint: this._rootTint(rnd, 0.75), core: rnd() < P.lowShare, face: true, o: I.o(1) };
      card(it, o); this.items.twigs.push(o);
    }
    // a stump now and then beside the trail (far side, past the rim), never on rock
    if (rnd() < P.rate.stump * (xb - xa)) {
      const x = lerp(xa + 1, xb - 1, rnd()), I = blocked(x) ? null : info(x);
      const ys = [-0.45, -0.2, 0, 0.2, 0.45].map(d => TR.surfY(x + d, -rim)), flat = Math.max(...ys) - Math.min(...ys) < 0.12;   // flat far rim only (no floating)
      if (I && flat && !I.water && I.cls !== 'rock' && I.fc !== 'rock') {
        const w = lerp(0.7, 1.0, rnd()), it = pick('stump'), h = it ? w * it.rect[3] / it.rect[2] : w;   // sunk stumpSink x height: its roots in the ground (no upright floating root ball)
        const o = { kind: 'stump', x, y: Math.min(...ys) - Math.max(0.12, h * TUNING.render.gl.dress.lv.stumpSink), z: -(rim + I.o(-1) + 0.28), w, flip: rnd() < 0.5, tint: this._rootTint(rnd, 0.72), core: true };
        card(it, o); this.items.stumps.push(o);
      }
    }
    this._bushes(xa, xb, C, cards);
    dressSection(this, xa, xb, C, cards, sec);                       // level props (gl-dress.js, own stream)
    // -- decals on the trail top: debris patches + lying twigs (not on digging / water ground: ruts re-shape it) -------------
    const decals = [];
    for (const [kind, rate] of [['debris', P.rate.debris], ['twig', P.rate.twigTop]]) for (let x = xa + rnd() * 3; x < xb; x += this._gap(rnd, rate * this._dAt(info, x, kind))) {
      const I = blocked(x) ? null : info(x); if (!I || I.water || I.dig) continue;
      const it = pick(kind); if (!it) continue;
      const size = kind === 'debris' ? lerp(0.6, 1.2, rnd()) : lerp(0.2, 0.45, rnd()) * (0.6 + it.len), ext = size * 0.75 * Math.max(1, it.rect[3] / it.rect[2]);
      const oMin = sd => { let m = I.o(sd); for (let k = -4; k <= 4; k++) m = Math.min(m, EL.off(x + ext * k / 4, sd)); return m; }, zN = rim + oMin(1) - 0.05 - ext, zF = rim + oMin(-1) - 0.05 - ext;   // every corner on the drawn trail top
      const z = kind === 'debris' && rnd() < P.debrisRim ? (rnd() < 0.5 ? zN : -zF) : lerp(-zF, zN, rnd());   // some reach the rim: under its grass
      const end = info(x - size * 0.75), end2 = info(x + size * 0.75); if (!end || !end2 || end.water || end.dig || end2.water || end2.dig) continue;   // its whole patch off digging / water ground
      const o = { kind, x, z, size, rot: rnd() * 6.283, flip: rnd() < 0.5, tint: this._decalTint(rnd, I), core: rnd() < P.lowShare };
      decals.push({ it, ...o }); (kind === 'debris' ? this.items.debris : this.items.twigs).push(o);
    }
    if (stones.length) sec.add(this._stoneMesh(stones, 'stone'));
    if (clods.length) sec.add(this._stoneMesh(clods, 'clod'));
    if (cards.length && C.man) sec.add(this._cardMesh(cards, C.man, faceZ));
    if (decals.length && C.man) sec.add(this._decalMesh(decals, C.man, (x, z) => TR.surfY(x, EL.unwarp(z, EL.off(x, z > 0 ? 1 : -1)))));
    for (const s of stones) this.items.stones.push(s);
    for (const s of clods) this.items.clods.push(s);
  }
  /** Bushes (sway) + objects (static) from the keyed photo art (TUNING props.bush / props.obj; renderer-gl-props.md). Own seeded
   *  stream C.rndB. Far side: clusters just behind the drawn rim, base sunk under the rim top (any height). Near side (foreground):
   *  low kinds only, just past the drawn rim, their top kept under the rig line (the near lane's tyre bottoms as the camera sees
   *  them). Never on the trail top. Ferns on forest levels only; dry scrub / dead bushes weigh more on dry palettes and rock /
   *  gravel / clay. Objects: a few per level, far side, flat ground, clear of logs, bridges, signs, water. */
  _bushes(xa, xb, C, cards) {
    const { TR, T, rim, info, blocked, near, pal, man } = C, rnd = C.rndB, B = TUNING.render.gl.props.bush, O = TUNING.render.gl.props.obj;
    if (!man) return;
    const items = man.items, of = k => items.filter(i => i.kind === k), mix = B.mix[pal] || B.mix.forest;
    const pickW = W => { let t = 0; for (const k in W) t += W[k]; let r = rnd() * t; for (const k in W) { r -= W[k]; if (r <= 0) return k; } return Object.keys(W)[0]; };
    const zRig = T.half ?? 1.15, cY = x => TR.surfY(x, 0);
    const flatAt = (x, z, half) => { const ys = [-1, -0.5, 0, 0.5, 1].map(k => TR.surfY(x + k * half, z)); return [Math.max(...ys) - Math.min(...ys), Math.min(...ys)]; };
    const tint = k => { const j = B.tint, a = B.shade * (1 + (rnd() - 0.5) * 2 * j), h = (rnd() - 0.5) * j; return [a * (1 + h), a, a * (1 - h)]; };
    for (const s of [-1, 1]) {
      const rate = (s < 0 ? B.rate : B.nearRate) / ((B.n[0] + B.n[1]) / 2);
      for (let xc = xa + this._gap(rnd, rate); xc < xb; xc += this._gap(rnd, rate)) {
        const n = B.n[0] + Math.floor(rnd() * (B.n[1] - B.n[0] + 1));
        for (let i = 0, x = xc; i < n; i++, x += lerp(B.step[0], B.step[1], rnd())) {
          const I = blocked(x) || near(x, B.clear) ? null : info(x); if (!I || I.water) continue;
          const dry = I.cls === 'rock' || I.cls === 'gravel' || I.cls === 'clay', W = {};
          for (const k in mix) { if (s > 0 && !B.low.includes(k)) continue; W[k] = mix[k] * (dry ? (B.dryK[k] ?? 1) : 1); }
          if (I.cls === 'rock' && rnd() > B.rockDens) continue;
          const kind = pickW(W), L = of(kind); if (!L.length) continue;
          const it = L[Math.floor(rnd() * L.length)], asp = it.rect[3] / it.rect[2];
          let sc = lerp(B.s[0], B.s[1], rnd()), h = it.metres * sc;
          const o = I.o(s), rimY = TR.surfY(x, s * rim);
          let z, y;
          if (s < 0) { const dz = lerp(B.farZ[0], B.farZ[1], rnd()); z = -(rim + o + dz); y = this.baseY(x, z, TR) - lerp(B.sink[0], B.sink[1], rnd()) * Math.max(0.6, h); }
          else {
            z = rim + o + lerp(B.nearZ[0], B.nearZ[1], rnd()); y = rimY - lerp(B.sink[0], B.sink[1], rnd()) * 0.5;
            // rig line: the near lane's tyre bottoms on screen (oblique: screen y = y - z sin30) minus a pad; the bush top stays under it
            const yMax = cY(x) - zRig * 0.5 - B.rigPad + z * 0.5; h = Math.min(h, B.nearMax, yMax - y); if (h < it.metres * B.s[0] * 0.6) continue;
            sc = h / it.metres;
          }
          const w = h / asp, stiff = B.stiff[kind] ?? 0.4;
          const c = { kind: 'bush', bk: kind, x, y, z, w, h, tilt: s < 0 ? this._tiltS(TR, x, w) : this._tilt(TR, x, s, w), pin: s < 0 ? y - this.baseY(x, z, TR) : null, side: s, flip: rnd() < 0.5, tint: tint(), sway: [lerp(0, 6.28, rnd()), stiff * lerp(0.8, 1.2, rnd())], core: this._lowPick() };
          cards.push({ it, ...c }); this.items.bushes.push(c);
        }
      }
    }
    // objects: far side, flat ground, a few per level: one try per slot of 1 / rate m (slots starting in this section; up to
    // `tries` random spots in the slot until one fits). Own stream: bush tuning never moves them
    const ro = C.rndO, pickO = W => { let t = 0; for (const k in W) t += W[k]; let r = ro() * t; for (const k in W) { r -= W[k]; if (r <= 0) return k; } return Object.keys(W)[0]; };
    const SL = 1 / O.rate;
    for (let x0 = C.x0 + Math.ceil((xa - C.x0) / SL) * SL; x0 < xb; x0 += SL) for (let k = 0; k < O.tries; k++) {
      const x = x0 + ro() * SL, kind = pickO(O.mix), L = of(kind); if (!L.length || x > C.x1 - 1) continue;
      const I = blocked(x) || near(x, O.clear) ? null : info(x); if (!I || I.water) continue;
      const it = L[Math.floor(ro() * L.length)], asp = it.rect[3] / it.rect[2], sc = lerp(B.s[0], B.s[1], ro());
      const long = kind === 'branch', w = long ? it.metres * sc : it.metres * sc / asp, h = long ? w * asp : it.metres * sc;
      const z = -(rim + I.o(-1) + lerp(O.z[0], O.z[1], ro())), [bump] = flatAt(x, -rim, Math.max(0.3, w / 2));
      if (bump > O.flat || near(x, O.clear + w / 2)) continue;
      const c = { kind: 'object', bk: kind, x, y: this.baseY(x, z, TR) - O.sink * (long ? 0.4 : 1) * h, z, w, h, tilt: this._tiltS(TR, x, w), pin: -O.sink * (long ? 0.4 : 1) * h, side: -1, flip: ro() < 0.5, tint: [1, 1, 1].map(() => lerp(0.92, 1.06, ro())), core: true };
      cards.push({ it, ...c }); this.items.objects.push(c); break;
    }
  }
  /** Ground tilt (rad) under a card of width w at x along the rim line of side s (the drawn ground it stands on): the card is
   *  rotated by it about its base centre, so its base follows an up / downhill rim instead of a flat base standing on a slope. */
  _tilt(TR, x, s, w) { const T = TUNING.render.gl.props, r = TR.trail.rim ?? 2.85, hw = Math.max(0.15, w / 2); return clamp(Math.atan2(TR.surfY(x + hw, s * r) - TR.surfY(x - hw, s * r), 2 * hw), -T.tiltMax, T.tiltMax); }
  /** Far screen silhouette of the DRAWN trail top, measured from the built terrain meshes (displacement, lip ridge, rock, edge line,
   *  camber, rough... whatever any level / future feature draws): per vertex column x, S = max over its far-half vertices of
   *  y - z sin30 (the oblique view: screen height in metres). Between columns: linear (the mesh is linear between columns, so
   *  this is an upper bound: never under the drawn rim line). */
  _silBuild(R) {
    const M = new Map();
    for (const c of R.chunks || []) { const m = c.mesh; if (!m || !m.geometry) continue; m.updateMatrixWorld(true); const P = m.geometry.attributes.position, e = m.matrixWorld.elements;
      for (let i = 0; i < P.count; i++) { const lx = P.getX(i), ly = P.getY(i), lz = P.getZ(i), x = e[0] * lx + e[4] * ly + e[8] * lz + e[12], y = e[1] * lx + e[5] * ly + e[9] * lz + e[13], z = e[2] * lx + e[6] * ly + e[10] * lz + e[14];
        if (z > 0.01) continue; const k = Math.fround(x), v = y - z * 0.5; if (!(M.get(k) >= v)) M.set(k, v); } }   // k: exact column x (a ledge's columns can be < 0.1 mm apart)
    const K = [...M.keys()].sort((a, b) => a - b); this.silX = new Float64Array(K); this.silS = new Float64Array(K.map(k => M.get(k)));
  }
  /** The silhouette S at x (null off the built ground). */
  silAt(x) {
    const X = this.silX, S = this.silS; if (!X || X.length < 2 || x < X[0] - 1e-3 || x > X[X.length - 1] + 1e-3) return null; x = clamp(x, X[0], X[X.length - 1]);
    let lo = 0, hi = X.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (X[m] <= x) lo = m; else hi = m; }
    const d = X[hi] - X[lo]; return d > 1e-9 ? lerp(S[lo], S[hi], (x - X[lo]) / d) : Math.max(S[lo], S[hi]);
  }
  /** World y for a far card's base at (x, z < 0) that shows exactly hideM under the drawn far rim line on screen (fallback: the
   *  physics rim + the oblique lift). */
  baseY(x, z, TR) { const S = this.silAt(x), P = TUNING.render.gl.props; if (S != null) return S + z * 0.5 - P.hideM; const r = TR.trail.rim ?? 2.85; return TR.surfY(x, -r) - this._hide(-z - r); }
  /** Far tilt: the slope of the drawn rim line on screen under a card w wide (≤ tiltMax). */
  _tiltS(TR, x, w) { const hw = Math.max(0.15, w / 2), a = this.silAt(x - hw), b = this.silAt(x + hw), T = TUNING.render.gl.props;
    return a == null || b == null ? this._tilt(TR, x, -1, w) : clamp(Math.atan2(b - a, 2 * hw), -T.tiltMax, T.tiltMax); }
  /** Extra sink (m) for a far-side card dz m behind the drawn rim: the oblique view lifts it by dz sin30 on screen, so its base
   *  would show above the far rim line (a strip of sky / haze under it); + hideM keeps the base under the rim line. */
  _hide(dz) { return Math.max(0, dz) * 0.5 + TUNING.render.gl.props.hideM; }
  /** LOW core pick for bushes: exactly every 1 / lowShare-th one (evenly spread, no random clumping of a small count). */
  _lowPick() { const k = this._nb = (this._nb || 0) + 1, q = TUNING.render.gl.props.lowShare; return Math.floor(k * q) !== Math.floor((k - 1) * q); }
  /** Trail-top u (arc length along run g's base, as the top mesh: renderer _arcOf) at x. */
  _arcAt(g, x) {
    const B = g.base, A = this.R._arcOf ? this.R._arcOf(g) : null; if (!A) return x;
    let lo = 0, hi = B.length - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (B[m][0] <= x) lo = m; else hi = m; }
    const dx = B[hi][0] - B[lo][0]; return lerp(A[lo], A[hi], dx > 1e-6 ? clamp((x - B[lo][0]) / dx, 0, 1) : 0);
  }
  /** Poisson gap (m) for rate per metre (0: none in this section). */
  _gap(rnd, rate) { return rate > 1e-6 ? -Math.log(1 - rnd() * 0.999) / rate : 1e9; }
  /** Surface density multiplier at x for a kind (TUNING props.dens per class; stones: props.stoneDens). */
  _dAt(info, x, kind) {
    const I = info(x), P = TUNING.render.gl.props; if (!I || I.water) return 0.3;
    if (kind === 'stone') return P.stoneDens[I.cls] ?? 1;
    return Math.max(0.05, I.dens);
  }
  _grassTint(rnd, I) { const k = lerp(0.72, 0.95, rnd()), dry = I.cls === 'gravel' || I.cls === 'clay' ? 0.15 : 0; return [k * (1 + dry * 0.3), k, k * (0.92 - dry * 0.2)]; }
  _rootTint(rnd, m = 1) { const P = TUNING.render.gl.props.rootTints, c = P[Math.floor(rnd() * P.length)], k = m * lerp(0.85, 1.1, rnd()); return [c[0] * k, c[1] * k, c[2] * k]; }
  _decalTint(rnd, I) { const c = this.R._surfCol ? this.R._surfCol(I.s, new THREE.Color()) : new THREE.Color(1, 1, 1), k = lerp(0.85, 1.05, rnd()), m = TUNING.render.gl.props.decal.tint; return [k * lerp(1, c.r * 2.2, m), k * lerp(1, c.g * 2.2, m), k * lerp(1, c.b * 2.2, m)]; }

  /** Crumble / spill bucket -> mesh: the ground material of its face class (world uv = (x, y), tint x shade), or vertex colours. */
  _groundMesh(b) {
    const R = this.R, n = b.pos.length / 3, geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3));
    let mat;
    if (R.art) {
      groundAttrs(geo, n); const A = geo.attributes, ta = R._tint(b.s, b.cls), tb = R._tint(b.s, b.fc), rough = R._rough ? R._rough(b.s) : 1;
      for (let i = 0; i < n; i++) {
        const k = b.sh[i]; A.guv.setXY(i, b.uv[2 * i], b.uv[2 * i + 1]);
        A.gcA.setXYZ(i, ta.r * k, ta.g * k, ta.b * k); A.gcB.setXYZ(i, tb.r * k, tb.g * k, tb.b * k); A.gw.setXY(i, b.w[i], rough);
      }
      geo.setAttribute('gsh', new THREE.BufferAttribute(new Float32Array(n).fill(0.4), 1));
      mat = R._gmat(b.cls, b.fc);
    } else {
      const c = new Float32Array(3 * n), col = new THREE.Color(); (R._surfCol ? R._surfCol(b.s, col) : col.set(0x7a6a55));
      for (let i = 0; i < n; i++) { c[3 * i] = col.r * b.sh[i]; c[3 * i + 1] = col.g * b.sh[i]; c[3 * i + 2] = col.b * b.sh[i]; }
      geo.setAttribute('color', new THREE.BufferAttribute(c, 3));
      mat = this._vcMat || (this._vcMat = new THREE.MeshLambertMaterial({ vertexColors: true }));
    }
    geo.setIndex(b.idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.userData.kind = 'crumble'; m.userData.fc = b.fc;
    return m;
  }
  /** Stones / clods: one jittered icosahedron (flat facets) instanced, non-uniform scale + random turn, per-instance tone. Core first. */
  _stoneMesh(list, kind) {
    const R = this.R, P = TUNING.render.gl.props;
    if (!this._stoneGeo) {
      const g = new THREE.IcosahedronGeometry(1, 0), p = g.attributes.position, r = prng(7);
      const seen = new Map();                                          // shared corners move together (no cracks)
      for (let i = 0; i < p.count; i++) { const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`; let k = seen.get(key); if (k == null) seen.set(key, k = 0.75 + 0.45 * r()); p.setXYZ(i, p.getX(i) * k, p.getY(i) * k * 0.7, p.getZ(i) * k); }
      g.computeVertexNormals(); this._stoneGeo = g;
    }
    const tex = R.art && R.art.T && (kind === 'clod' ? R.art.T.tex_dirt : R.art.T.tex_boulder);
    const key = '_mat_' + kind; const mat = this[key] || (this[key] = new THREE.MeshLambertMaterial({ map: tex || null, flatShading: true }));
    list.sort((a, b) => (b.core ? 1 : 0) - (a.core ? 1 : 0));
    const m = new THREE.InstancedMesh(this._stoneGeo, mat, list.length), M = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), S = new THREE.Vector3(), V = new THREE.Vector3(), c = new THREE.Color();
    const r = prng(list.length * 31 + Math.round(list[0].x * 100));
    list.forEach((o, i) => {
      e.set((r() - 0.5) * 0.6, r() * 6.283, (r() - 0.5) * 0.6); q.setFromEuler(e);
      S.set(o.r * lerp(0.8, 1.3, r()), o.r * lerp(0.7, 1.1, r()), o.r * lerp(0.8, 1.3, r())); V.set(o.x, o.y, o.z);
      m.setMatrixAt(i, M.compose(V, q, S));
      const tc = kind === 'clod' ? P.clodCol : (P.stoneCol[o.k] || P.stoneCol.dirt), k = lerp(0.8, 1.15, r());
      m.setColorAt(i, c.setRGB(tc[0] * k, tc[1] * k, tc[2] * k));
    });
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere(); m.receiveShadow = true; m.userData.kind = kind;
    const core = list.filter(o => o.core).length; this.cores.push([m, core, list.length, true]);
    return m;
  }
  /** Alpha cards (x-y plane, facing the camera) from the atlas: rows conform to the face (face cards), grass bends at its rows
   *  (sway attribute: height share, phase, stiffness). Core cards first (LOW: drawRange). */
  _cardMesh(list, man, faceZ) {
    const R = this.R, A = man.w, B = man.h; list.sort((a, b) => (b.core ? 1 : 0) - (a.core ? 1 : 0));
    const pos = [], uv = [], col = [], sw = [], nrm = [], idx = []; let coreIdx = 0;
    for (const c of list) {
      const crop = c.it.kind === 'grass' ? TUNING.render.gl.props.grassCrop : 0;   // painted grass art (retired): its soil patch at the bottom is cut off
      const bend = c.kind === 'grass' || c.kind === 'bush';
      const [rx, ry, rw, rh] = c.it.rect, asp = rh / rw * (1 - crop), w = c.w, h = c.h || w * asp, rows = bend ? 4 : 3, n0 = pos.length / 3;
      const u0 = (rx + 1) / A, u1 = (rx + rw - 1) / A, v1 = 1 - (ry + 1) / B, v0 = lerp(1 - (ry + rh - 1) / B, v1, crop);
      // far cards (pin = base offset from the drawn rim line): NC columns, each column shifted so its base point (on the tilted
      // base chord) lands at baseY + pin: the base follows the drawn rim's real shape (bumps, rock, displacement), never above it
      // ANY card standing behind the far rim (bush, grass, object, stump, future kinds) is pinned: its own pin, else its current depth
      // under the rim line (never lifted)
      if (c.pin == null && !c.face && c.z < -(R.terrain.trail.rim ?? 2.85) + 0.05) c.pin = Math.min(0, c.y - (c.sink || 0) - this.baseY(c.x, c.z, R.terrain));
      const NC = c.pin != null ? (c.kind === 'grass' ? 2 : 4) : 1;
      let pinD = null;
      if (c.pin != null) { pinD = []; const ct = Math.cos(c.tilt || 0), st = Math.sin(c.tilt || 0), b = c.y - (c.sink || 0);
        for (let q = 0; q <= NC; q++) { const px0 = (q / NC - 0.5) * w, bx = c.x + px0 * ct, by = b + px0 * st; pinD.push(Math.min(0, this.baseY(bx, c.z, R.terrain) + c.pin - by)); } }
      for (let r = 0; r <= rows; r++) {
        const t = r / rows; let y, z;
        if (c.face) { const dep = c.d0 + h * (1 - t); y = c.yTop - dep; z = faceZ(Math.max(0.005, dep), c.o || 0) + 0.03; }   // rows follow the face's lean
        else { y = c.y - (c.sink || 0) + h * t * (c.lean ? Math.cos(c.lean) : 1); z = c.z + (c.kind === 'grass' ? 0.03 * t : 0); }
        const lx = c.lean ? Math.sin(c.lean) * h * t : 0;                  // leaning clump: rows shear sideways
        for (let q = 0; q <= NC; q++) {
          const tu = q / NC, px0 = (tu - 0.5) * w; let px = lx + px0, py = y;
          if (c.tilt && !c.face) { const b = c.y - (c.sink || 0), dy = py - b, ct = Math.cos(c.tilt), st = Math.sin(c.tilt); py = b + px * st + dy * ct; px = px * ct - dy * st; }   // rotated about the base centre: base on the slope
          if (pinD) py += pinD[q];                                         // far card: each column's base pinned under the drawn rim line
          pos.push(c.x + px, py, z);
          uv.push(lerp(c.flip ? u1 : u0, c.flip ? u0 : u1, tu), lerp(v0, v1, t));
          col.push(c.tint[0], c.tint[1], c.tint[2]);
          sw.push(t, c.sway ? c.sway[0] : 0, bend ? h * c.sway[1] : 0);
          nrm.push(0, bend ? 0.55 : 0.3, 1);
        }
        if (r) for (let q = 0; q < NC; q++) { const a = n0 + (r - 1) * (NC + 1) + q, b = a + NC + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
      }
      if (c.core) coreIdx = idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); geo.setAttribute('sway', new THREE.BufferAttribute(new Float32Array(sw), 3));
    const N = new Float32Array(nrm); for (let i = 0; i < N.length; i += 3) { const l = Math.hypot(N[i], N[i + 1], N[i + 2]); N[i] /= l; N[i + 1] /= l; N[i + 2] /= l; }
    geo.setAttribute('normal', new THREE.BufferAttribute(N, 3)); geo.setIndex(idx); geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, this._cardMat()); m.receiveShadow = true; m.userData.kind = 'cards';
    this.cores.push([m, coreIdx, idx.length, false]);
    return m;
  }
  _cardMat() {
    if (this._cm) return this._cm;
    const tex = this.atlas || null, U = this.u;
    const m = new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, alphaTest: 0.22, side: THREE.DoubleSide });
    m.onBeforeCompile = sh => {
      Object.assign(sh.uniforms, U);
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 sway; uniform float uTime, uWind;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
  { float hs = sway.x * sway.x, b = 0.55 * sin(uTime * 1.9 + sway.y) + 0.3 * sin(uTime * 0.71 + sway.y * 1.7) + 0.15 * sin(uTime * 3.7 + sway.y * 0.6);
    float dx = uWind * sway.z * hs * (0.35 + b) * 0.16; transformed.x += dx; transformed.y -= 0.5 * dx * dx / max(sway.z, 0.05) * sway.x; }`);
    };
    m.customProgramCacheKey = () => 'o2d-props-card';
    return (this._cm = m);
  }
  /** Flat decals lying on the drawn trail top (3x3 grid conforming to surfY), blended, polygon offset. Core first. */
  _decalMesh(list, man, topY) {
    const A = man.w, B = man.h; list.sort((a, b) => (b.core ? 1 : 0) - (a.core ? 1 : 0));
    const pos = [], uv = [], col = [], idx = [], G = 3; let coreIdx = 0;
    for (const d of list) {
      const [rx, ry, rw, rh] = d.it.rect, asp = rh / rw, w = d.size, h = d.size * asp, c = Math.cos(d.rot), s = Math.sin(d.rot), n0 = pos.length / 3;
      const u0 = (rx + 1) / A, u1 = (rx + rw - 1) / A, v0 = 1 - (ry + rh - 1) / B, v1 = 1 - (ry + 1) / B;
      for (let j = 0; j <= G; j++) for (let i = 0; i <= G; i++) {
        const a = (i / G - 0.5) * w, b = (j / G - 0.5) * h, x = d.x + a * c - b * s, z = d.z + a * s + b * c;
        pos.push(x, topY(x, z) + 0.006, z); uv.push(lerp(d.flip ? u1 : u0, d.flip ? u0 : u1, i / G), lerp(v0, v1, j / G)); col.push(d.tint[0], d.tint[1], d.tint[2]);
      }
      for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) { const a = n0 + j * (G + 1) + i, b = a + G + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      if (d.core) coreIdx = idx.length;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uv), 2));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(col), 3)); geo.setIndex(idx); geo.computeVertexNormals(); geo.computeBoundingSphere();
    const mat = this._dm || (this._dm = this._decalMat());
    const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.renderOrder = 1; m.userData.kind = 'decals';
    this.cores.push([m, coreIdx, idx.length, false]);
    return m;
  }

  /** Decal material: the atlas art desaturated (sat) + its contrast squeezed toward mid (con; a warm earth colour, linear) and faded (alpha): the raw debris
   *  art read as dark, saturated reddish-brown spots on the trail. TUNING props.decal. */
  _decalMat() {
    const D = TUNING.render.gl.props.decal, m = new THREE.MeshLambertMaterial({ map: this.atlas || null, vertexColors: true, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    m.onBeforeCompile = sh => {
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  { float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)); diffuseColor.rgb = mix(vec3(l), diffuseColor.rgb, ${D.sat.toFixed(3)});
    diffuseColor.rgb = mix(vec3(${D.mid.map(v => v.toFixed(3)).join(', ')}), diffuseColor.rgb, ${D.con.toFixed(3)}); diffuseColor.a *= ${D.alpha.toFixed(3)}; }`);
    };
    m.customProgramCacheKey = () => 'o2d-props-decal';
    return m;
  }
  /** LOW graphics: core share only, no sway. */
  setLow(low) {
    this.low = !!low;
    for (const [m, core, all, inst] of this.cores) { if (inst) m.count = low ? core : all; else m.geometry.setDrawRange(0, low ? core : all); }
  }
  /** Per frame: wind time + strength per atmosphere (TUNING props.wind), none on LOW. */
  tick(dt, atmo) {
    const P = TUNING.render.gl.props, w = this.low ? 0 : P.wind[atmo] ?? 1;
    this.u.uTime.value = (this.u.uTime.value + dt) % 1000; this.u.uWind.value += (w - this.u.uWind.value) * Math.min(1, dt * 2);
  }
}
