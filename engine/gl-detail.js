// engine/gl-detail.js — WebGL detail geometry (no DOM): displacement maps (assets/gl/*_disp.bin) applied ONCE at load, the wood
// log mesh (bark ridges, knots, branch stubs, broken / split ends, mixed bark), the rock-strip lump mesh (varied stones) and the
// bridge parts (plank slab, post). Shapes follow the physics: where a tyre / chassis can touch, the surface stays within
// TOL (−7 % / +2 % of the physics radius / thickness); elsewhere it is free. Used by renderer-gl.js.
import * as THREE from './vendor/three.mjs';
import { groundAttrs, fbm } from './gl-ground.js';   // (gl-ground imports triDisp from here: cycle-safe, functions only)

const TAU = Math.PI * 2;
/** Contact tolerance: drawn radius / physics radius − 1 must stay within [lo, hi] where a tyre or the chassis can touch. */
export const TOL = { lo: -0.07, hi: 0.02 };
const hash = (i, k) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// -- displacement maps --------------------------------------------------------------------------------------------------------
/** Displacement map from the processed bytes (n x n, 0..255): a box-filtered pyramid (lod k = n / 2^k texels), values centred
 *  on the map mean (−0.5..0.5 typical). at(u, v, lod) samples bilinear, wrapped (u, v in tiles). */
export function dispMap(bytes, n) {
  const L = [new Float32Array(n * n)];
  let m = 0; for (let i = 0; i < n * n; i++) m += bytes[i] / 255 / (n * n);
  for (let i = 0; i < n * n; i++) L[0][i] = bytes[i] / 255 - m;
  for (let s = n; s > 4; s >>= 1) {
    const a = L[L.length - 1], h = s >> 1, b = new Float32Array(h * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) b[y * h + x] = (a[2 * y * s + 2 * x] + a[2 * y * s + 2 * x + 1] + a[(2 * y + 1) * s + 2 * x] + a[(2 * y + 1) * s + 2 * x + 1]) / 4;
    L.push(b);
  }
  return {
    n, levels: L,
    /** lod from the sample spacing: spacing (m) / tile (m) x n texels -> the level whose texel ≈ the spacing */
    lodFor(spacing, tile) { return clamp(Math.log2(Math.max(1, spacing / tile * n)), 0, L.length - 1); },
    at(u, v, lod = 0) {
      const k = Math.round(lod), s = n >> k, a = L[k];
      let x = u * s - 0.5, y = v * s - 0.5; const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0;
      const X0 = ((x0 % s) + s) % s, Y0 = ((y0 % s) + s) % s, X1 = (X0 + 1) % s, Y1 = (Y0 + 1) % s;
      return (a[Y0 * s + X0] * (1 - fx) + a[Y0 * s + X1] * fx) * (1 - fy) + (a[Y1 * s + X0] * (1 - fx) + a[Y1 * s + X1] * fx) * fy;
    },
  };
}
/** Triplanar displacement at object point p (m) with normal n: the three projections (zy, xz, xy) / tile, weighted like the
 *  triplanar texture (gl-ground TRI_MAP: (|n| − 0.2)³), so bumps line up with the colour detail. */
export function triDisp(D, px, py, pz, nx, ny, nz, tile, lod) {
  let wx = Math.max(0, Math.abs(nx) - 0.2) ** 3, wy = Math.max(0, Math.abs(ny) - 0.2) ** 3, wz = Math.max(0, Math.abs(nz) - 0.2) ** 3;
  const s = wx + wy + wz || 1; wx /= s; wy /= s; wz /= s;
  return wx * D.at(pz / tile, py / tile, lod) + wy * D.at(px / tile, pz / tile, lod) + wz * D.at(px / tile, py / tile, lod);
}

// -- wood logs ---------------------------------------------------------------------------------------------------------------
/** Wood log mesh (local frame: axis z, physics circle radius r, z0..z1). o: { seed, disp (bark dispMap), tile (bark m), amp
 *  (displacement m off-contact), trail (|z| ≤ trail: tyres / chassis can touch: contact zone = above centre − 0.35 r),
 *  down (local angle of world down at build time) }. Variety (seeded): radius scale, bark roll, furrow count / depth, knots,
 *  branch stubs (underside only), broken or split ends (ends pulled in ≤ 3 % of the length, never past the physics span).
 *  Attributes: position, normal, guv (around m, along m | cap: x y m), gcA = shade, gw = (second-bark weight, rough), cav. */
export function logGeometry(r, z0, z1, o = {}) {
  const S = (o.seed || 1) % 997 + 1, len = z1 - z0, D = o.disp, tile = o.tile || 1.2, trail = o.trail ?? Infinity, down = o.down ?? -Math.PI / 2;
  const NA = o.seg || 40, dz = 0.07;
  const scale = 1 - 0.035 * hash(S, 1);                                  // per-log radius (−0 .. −3.5 %)
  const furN = 9 + Math.floor(hash(S, 2) * 8), furD = 0.012 + 0.012 * hash(S, 3), furP = hash(S, 4) * TAU;
  // ends: broken (ragged) or split (2-3 radial cracks); pulled in ≤ 3 % of the length each
  const ends = [0, 1].map(e => ({ split: hash(S, 5 + e) < 0.5, cut: len * 0.012 * (1 + hash(S, 7 + e)), cracks: [0, 1, 2].slice(0, 2 + (hash(S, 9 + e) < 0.5 ? 1 : 0)).map(c => hash(S, 20 + 3 * e + c) * TAU) }));
  const knots = []; const nk = 2 + Math.floor(hash(S, 11) * 4);
  for (let k = 0; k < nk; k++) knots.push({ a: hash(S, 30 + k) * TAU, z: z0 + len * (0.08 + 0.84 * hash(S, 40 + k)), s: 0.035 + 0.045 * hash(S, 50 + k) });
  const zA = z0 + ends[0].cut, zB = z1 - ends[1].cut;
  const NZ = Math.max(3, Math.round((zB - zA) / dz)) + 1, pos = [], guv = [], sh = [], gw = [], cav = [], idx = [];
  const lodB = D ? D.lodFor(TAU * r / NA, tile) : 0, amp = o.amp ?? 0.03;
  const ring0 = [];
  for (let j = 0; j < NZ; j++) {
    const t = j / (NZ - 1), z = zA + (zB - zA) * t, ej = j === 0 ? 0 : j === NZ - 1 ? 1 : -1;
    for (let i = 0; i <= NA; i++) {
      const a = i / NA * TAU, ca = Math.cos(a), sa = Math.sin(a);
      const worldS = -Math.cos(a - down);                                 // world sin of this direction at build: +1 top, −1 bottom
      const contact = worldS > -0.35 && Math.abs(z) <= trail;
      // bark: furrows along the axis (wavy with z), the bark displacement map, knots (raised ring + dimple)
      const wav = 0.6 * fbm(Math.cos(a) * 0.8, Math.sin(a) * 0.8, z * 0.7, S, 2);
      let d = -furD * Math.pow(0.5 + 0.5 * Math.cos(furN * a + furP + wav * 3), 3);
      if (D) d += D.at(a * r / tile, (z - z0) / tile, lodB) * amp;
      let kn = 0;
      for (const K of knots) {
        const da = Math.atan2(Math.sin(a - K.a), Math.cos(a - K.a)) * r, q = Math.hypot(da, z - K.z) / K.s;
        if (q < 1.6) { kn = Math.max(kn, 1 - q / 1.6); d += (q < 0.45 ? -0.35 + q * 0.6 : 1) * 0.022 * Math.exp(-((q - 0.8) ** 2) * 4); }
      }
      let R = r * scale * (1 + d / r);
      // ends: the last ~6 cm taper in a little (bark lip) and the break line wanders along z (inward only)
      let zz = z;
      if (ej >= 0) {
        const E = ends[ej], sg = ej === 0 ? 1 : -1;
        let inset = (0.5 + 0.5 * fbm(ca * 2.2, sa * 2.2, ej * 5, S + 3, 2)) * len * 0.012;
        if (E.split) for (const c of E.cracks) { const g = Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))); if (g < 0.22) inset += (1 - g / 0.22) * len * 0.01; }
        zz = z + sg * inset; R *= 0.97;
      }
      if (contact) R = clamp(R, r * (1 + TOL.lo), r * (1 + TOL.hi));
      pos.push(ca * R, sa * R, zz); guv.push(a * r, z - z0);
      const c = clamp((R / (r * scale) - 1) / 0.03, -1, 1);
      cav.push(c); sh.push((0.86 + 0.14 * (c * 0.5 + 0.5)) * (1 - 0.35 * kn));
      // second bark: soft world-ish patches (mixed barks)
      gw.push(clamp(0.5 + 0.9 * fbm(ca * 1.1 + S, sa * 1.1, z * 0.45, S + 17, 2) - 0.25, 0, 0.75), 1);
      if (j === 0 || j === NZ - 1) ring0.push(pos.length / 3 - 1);
    }
  }
  const band = pos.length / 3;                                         // bark band vertices (tests: contact-zone fit)
  for (let j = 0; j < NZ - 1; j++) for (let i = 0; i < NA; i++) { const a = j * (NA + 1) + i, b = a + 1, c = a + NA + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
  // end caps: rings in to a centre, growth rings in the shade, split cracks = dark grooves pushed into the face
  for (const [ej, j] of [[0, 0], [1, NZ - 1]]) {
    const E = ends[ej], sg = ej === 0 ? -1 : 1, NRc = 7, start = pos.length / 3, rim = j * (NA + 1);
    for (let q = 1; q <= NRc; q++) {
      const f = 1 - q / (NRc + 1);
      for (let i = 0; i <= NA; i++) {
        const a = i / NA * TAU, k = rim + i, x = pos[3 * k] * f, y = pos[3 * k + 1] * f;
        let zz = pos[3 * k + 2];                                          // cap rings stay in the end's (ragged) break plane
        let crack = 0; if (E.split) for (const c of E.cracks) { const g = Math.abs(Math.atan2(Math.sin(a - c), Math.cos(a - c))) * f * r; if (g < 0.012) crack = Math.max(crack, 1 - g / 0.012); }
        zz -= sg * crack * 0.03 * f;                                      // crack: a groove into the end grain
        pos.push(x, y, zz); guv.push(x, y);
        const ringsShade = 0.9 + 0.1 * Math.cos(f * r * 95 + hash(S, 60 + ej) * 6);
        sh.push(-(ringsShade * (1 - 0.6 * crack) * (0.85 + 0.15 * f))); gw.push(0, 1); cav.push(-crack);
      }
    }
    pos.push(0, 0, ej === 0 ? zA : zB); guv.push(0, 0); sh.push(-0.8); gw.push(0, 1); cav.push(0);
    const ctr = pos.length / 3 - 1;
    for (let q = 0; q < NRc; q++) {
      const A = q === 0 ? rim : start + (q - 1) * (NA + 1), B = start + q * (NA + 1);
      for (let i = 0; i < NA; i++) { if (sg > 0) idx.push(A + i, A + i + 1, B + i, A + i + 1, B + i + 1, B + i); else idx.push(A + i, B + i, A + i + 1, A + i + 1, B + i, B + i + 1); }
    }
    const B = start + (NRc - 1) * (NA + 1);
    for (let i = 0; i < NA; i++) { if (sg > 0) idx.push(B + i, B + i + 1, ctr); else idx.push(B + i, ctr, B + i + 1); }
  }
  // branch stubs: 1-3 on the underside / lower sides (never the contact zone), broken tips, bark continues
  const ns = 1 + Math.floor(hash(S, 70) * 3);
  for (let k = 0; k < ns; k++) {
    const a = down + (hash(S, 73 + k) < 0.5 ? 1 : -1) * (0.45 + 0.6 * hash(S, 74 + k));   // 26-60 deg off straight down
    const z = z0 + len * (0.15 + 0.7 * hash(S, 75 + k)), br = r * (0.18 + 0.14 * hash(S, 76 + k)), bl = r * (0.35 + 0.5 * hash(S, 77 + k));
    stub(pos, guv, sh, gw, cav, idx, r * scale * 0.97, a, z, br, bl, (hash(S, 78 + k) - 0.5) * 0.9, S + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); groundAttrs(g, pos.length / 3);
  g.attributes.guv.array.set(guv);
  const n = pos.length / 3, A = g.attributes;
  for (let k = 0; k < n; k++) { const s = Math.abs(sh[k]); A.gcA.setXYZ(k, s, s, s); A.gcB.setXYZ(k, s, s, s); A.gw.setXY(k, gw[2 * k], gw[2 * k + 1]); }
  g.setAttribute('cav', new THREE.Float32BufferAttribute(cav, 1));
  g.setAttribute('cap', new THREE.Float32BufferAttribute(sh.map(v => (v < 0 ? 1 : 0)), 1));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  g.userData = { r, z0, z1, zA, zB, scale, trail, down, band };
  return g;
}
/** A tapered branch stub on a log (base on the bark at angle a, z), pointing out radially (tilted along z by tz), broken tip. */
function stub(pos, guv, sh, gw, cav, idx, R, a, z, br, bl, tz, S) {
  const N = 8, base = pos.length / 3, ca = Math.cos(a), sa = Math.sin(a);
  const ax = [ca, sa, tz], L = Math.hypot(...ax); ax[0] /= L; ax[1] /= L; ax[2] /= L;
  const u = [-sa, ca, 0], w = [ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]];
  const rows = 4;
  for (let q = 0; q <= rows; q++) {
    const t = q / rows, rr = br * (1 - 0.45 * t) * (q === 0 ? 1.35 : 1), d = R * 0.9 + bl * t;
    for (let i = 0; i <= N; i++) {
      const p = i / N * TAU, cp = Math.cos(p), sp = Math.sin(p), jag = q === rows ? (hash(S, 90 + i) - 0.5) * br * 0.9 : 0;
      const x = ax[0] * (d + jag) + (u[0] * cp + w[0] * sp) * rr, y = ax[1] * (d + jag) + (u[1] * cp + w[1] * sp) * rr, zz = z + ax[2] * (d + jag) + (u[2] * cp + w[2] * sp) * rr;
      pos.push(x, y, zz); guv.push(p * br, t * bl); sh.push(0.8 - 0.15 * t); gw.push(0.3, 1); cav.push(0);
    }
  }
  for (let q = 0; q < rows; q++) for (let i = 0; i < N; i++) { const A = base + q * (N + 1) + i, B = A + N + 1; idx.push(A, A + 1, B, A + 1, B + 1, B); }
  // broken tip: a fan to a recessed centre (end-grain shade)
  const tip = base + rows * (N + 1); pos.push(ax[0] * (R * 0.9 + bl * 0.93), ax[1] * (R * 0.9 + bl * 0.93), z + ax[2] * (R * 0.9 + bl * 0.93)); guv.push(0, 0); sh.push(-0.55); gw.push(0, 1); cav.push(-0.5);
  const c = pos.length / 3 - 1; for (let i = 0; i < N; i++) idx.push(tip + i, tip + i + 1, c);
}

// -- rock-strip lumps -----------------------------------------------------------------------------------------------------------
/** One rock-strip stone (local frame of the log: physics circle radius r at the origin, stone centred at cz, half depth rz).
 *  Variety (seeded by key): depth scale, yaw, squareness, front / back lean, lumps; the rock displacement map (triplanar) off
 *  the contact band. Contact band = the top (above centre − 0.35 r, where a tyre rides the physics circle): radius within TOL.
 *  Returns { pos: Float32Array, idx: [], cav } (local metres). gy(x, z) = drawn ground in the same local frame (or null). */
export function lumpStone(key, r, cz, rz, o = {}) {
  const NR = o.NR || 12, NL = o.NL || 22, D = o.disp, tile = o.tile || 3, amp = o.amp ?? 0.05, box = o.box !== false;
  // variety: depth (overlapping neighbours), length along x, yaw, squareness (rounded .. blocky), lean, tilt across, front /
  // back bulge, 3-5 flat fracture facets; rubble (o.sub: a small stone at (cx, cy)) uses its own radius
  const S = key % 991 + 1, rs = r * (o.scale || 1), cx = o.cx || 0, cy = o.cy || 0;
  const zs = rz * (1.05 + 0.6 * hash(S, 1)), xs = 0.85 + 0.45 * hash(S, 6), yaw = (hash(S, 2) - 0.5) * 1.2, ex = box ? 0.55 + 0.55 * hash(S, 3) : 0.8 + 0.3 * hash(S, 3);
  const lean = (hash(S, 4) - 0.5) * 0.5, fl = 0.8 + 0.35 * hash(S, 5), tilt = (hash(S, 7) - 0.5) * 0.5, lod = D ? D.lodFor(TAU * rs / NL, tile) : 0;
  const cuts = []; for (let c = 0, nc = 3 + Math.floor(hash(S, 8) * 3); c < nc; c++) {
    const a = hash(S, 20 + c) * TAU, el = (hash(S, 30 + c) - 0.2) * 1.2, n = [Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)];
    cuts.push({ n, d: 1 - (0.1 + 0.18 * hash(S, 40 + c)) });         // plane at (1 − depth) of the stone's own extent along n
  }
  const sp = (t, e) => Math.sign(t) * Math.abs(t) ** e, pos = new Float32Array((NR + 1) * NL * 3), cav = new Float32Array((NR + 1) * NL), idx = [];
  const cy0 = cy, cyw = Math.cos(yaw), sy = Math.sin(yaw);
  for (let j = 0; j <= NR; j++) {
    const th = -Math.PI / 2 + Math.PI * j / NR, ct = Math.cos(th), st = Math.sin(th);
    for (let k = 0; k < NL; k++) {
      const ph = TAU * k / NL, ce = sp(ct, ex);
      let u = rs * xs * ce * sp(Math.cos(ph), ex) * (Math.cos(ph) > 0 ? fl : 1 / fl), v = rs * sp(st, ex), w = zs * (o.scale || 1) * ce * sp(Math.sin(ph), ex);
      // facets: points beyond a cut plane (in the unit stone frame) pulled back onto it
      for (const C of cuts) { const q = (u / (rs * xs)) * C.n[0] + (v / rs) * C.n[1] + (w / zs) * C.n[2]; if (q > C.d) { const e = q - C.d; u -= C.n[0] * e * rs * xs; v -= C.n[1] * e * rs; w -= C.n[2] * e * zs; } }
      u += lean * v * 0.5; v += tilt * w * 0.3;                          // leans fore / aft, tilts across
      // yaw about the vertical (local y): stones sit at varied angles across the strip
      let x = u * cyw - w * sy * 0.6 + cx, z = w * cyw + u * sy * 0.3; v += cy0;
      const nl = Math.hypot((x - cx) / rs, (v - cy0) / rs, z / Math.max(0.05, zs)) || 1, nx = (x - cx) / rs / nl, ny = (v - cy0) / rs / nl, nz = z / Math.max(0.05, zs) / nl;
      let d = fbm(x * 3.1 + S, v * 3.1, z * 3.1, S, 3) * 0.08 * rs;
      if (D) d += triDisp(D, x, v, z + cz, nx, ny, nz, tile, lod) * amp * 2;
      let X = x + nx * d, Y = v + ny * d, Z = z + nz * d;
      const top = Y > -0.35 * r;
      if (top) {                                                         // contact band: the distance from the circle centre in x-y within TOL
        const q = Math.hypot(X, Y), lo = r * (1 + TOL.lo), hi = r * (1 + TOL.hi);
        if (q > hi) { X *= hi / q; Y *= hi / q; }
        else if (!o.sub && j >= NR - 2 && q < lo && Math.abs(Z) < zs * 0.5) { X *= lo / q; Y *= lo / q; }   // only the crown must meet the tyre
      }
      const g = o.gy ? o.gy(X, Z + cz) : null;
      if (g != null && Y < g - 0.04) Y = g - 0.04;                       // buried part: flattened onto the surface
      const p = 3 * (j * NL + k); pos[p] = X; pos[p + 1] = Y; pos[p + 2] = Z + cz;
      cav[j * NL + k] = clamp(d / (0.06 * r), -1, 1);
    }
  }
  for (let j = 0; j < NR; j++) for (let k = 0; k < NL; k++) { const k1 = (k + 1) % NL, a = j * NL + k, b = j * NL + k1, c = (j + 1) * NL + k1, d = (j + 1) * NL + k; idx.push(a, d, c, a, c, b); }
  return { pos, idx, cav, NR, NL };
}

// -- bridge parts -------------------------------------------------------------------------------------------------------------
/** Bridge deck plank slab (local: x along the plank, y up, z across; physics box half len hw x half thickness hh, deck half width W).
 *  Top = boards laid across the trail (plank_h art: boards run along u -> u = z): the plank displacement only cuts board gaps
 *  DOWN (≤ grooveM), never above the physics top (tyres drive on it). Sides / bottom: rougher. Subdivided for the grooves. */
export function plankGeometry(hw, hh, W, o = {}) {
  const D = o.disp, tile = o.tile || 2, groove = o.groove ?? 0.012, nx = Math.max(4, Math.round(hw * 2 / 0.05)), nz = Math.max(8, Math.round(W * 2 / 0.12));
  const pos = [], guv = [], gw = [], sh = [], idx = [];
  const lod = D ? D.lodFor(0.05, tile) : 0;
  // top grid (x, z); boards across the trail: u = z (board length), v = x (boards side by side along the deck); o.vert = a pack
  // whose boards run along v in the art (grey planks): u = x, v = z
  const V = !!o.vert, at = (x, z) => (V ? D.at((x + 50) / tile, z / tile, lod) : D.at(z / tile, (x + 50) / tile, lod));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = -hw + 2 * hw * i / nx, z = -W + 2 * W * j / nz;
    let y = hh;
    if (D) y -= groove * clamp(0.5 - at(x, z) * 2.2, 0, 1);   // light = board top, dark = gap (down only)
    pos.push(x, y, z); if (V) guv.push(x, z); else guv.push(z, x); gw.push(0, 1); sh.push(1);
  }
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  // sides + bottom: a plain box shell (shade darker), uv planar (z, y) / (x, y)
  const box = (corners, uvf, s) => { const b = pos.length / 3; for (const c of corners) { pos.push(...c); guv.push(...uvf(c)); gw.push(0, 1); sh.push(s); } idx.push(b, b + 1, b + 2, b, b + 2, b + 3); };
  const y0 = -hh, y1 = hh * (1 - 0.02);
  box([[hw, y0, -W], [hw, y0, W], [hw, y1, W], [hw, y1, -W]], c => [c[2], c[1]], 0.62);
  box([[-hw, y0, W], [-hw, y0, -W], [-hw, y1, -W], [-hw, y1, W]], c => [c[2], c[1]], 0.62);
  box([[-hw, y0, W], [hw, y0, W], [hw, y1, W], [-hw, y1, W]], c => [c[0] + 3, c[1]], 0.5);    // near end grain
  box([[hw, y0, -W], [-hw, y0, -W], [-hw, y1, -W], [hw, y1, -W]], c => [c[0], c[1]], 0.5);
  box([[-hw, y0, -W], [hw, y0, -W], [hw, y0, W], [-hw, y0, W]], c => [c[2], c[0]], 0.45);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); groundAttrs(g, pos.length / 3);
  g.attributes.guv.array.set(guv); g.attributes.gw.array.set(gw);
  for (let k = 0; k < sh.length; k++) { g.attributes.gcA.setXYZ(k, sh[k], sh[k], sh[k]); g.attributes.gcB.setXYZ(k, sh[k], sh[k], sh[k]); }
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
/** Square timber post (local: centred, x half w, y half h, z half d): plank_v art, grain along the post (v = y). */
export function postGeometry(hx, hy, hz, seed = 1) {
  const g = new THREE.BoxGeometry(2 * hx, 2 * hy, 2 * hz, 1, Math.max(1, Math.round(hy * 2 / 0.25)), 1);
  const P = g.attributes.position, N = g.attributes.normal, n = P.count; groundAttrs(g, n);
  const A = g.attributes;
  for (let k = 0; k < n; k++) {
    const x = P.getX(k), y = P.getY(k), z = P.getZ(k), side = Math.abs(N.getX(k)) > 0.5 ? z : x;
    A.guv.setXY(k, side + seed * 0.37, y + seed * 1.3);
    const s = Math.abs(N.getY(k)) > 0.5 ? 0.55 : Math.abs(N.getZ(k)) > 0.5 ? 0.95 : 0.8; A.gcA.setXYZ(k, s, s, s); A.gcB.setXYZ(k, s, s, s); A.gw.setXY(k, 0, 1);
  }
  return g;
}
