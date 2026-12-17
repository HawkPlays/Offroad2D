// engine/render-math.js — render geometry shared by both renderers (renderer.js 2D canvas, renderer-gl.js WebGL) and the
// node tests: the DRAWN terrain surface (_surfY), the ground height index, rock lump meshes and the camera framing.
// No DOM, no physics calls: plain data from PhysicsWorld.getStatic()/getDynamic() + Vehicle.getState().
import { TRAIL, laneOffset, rutAt, edgeNoise } from './trail.js';
import { reliefNoise, reliefAt } from './relief.js';
import { roughAt } from './rough.js';
import { TUNING } from './tuning.js';
import { springStep, omegaForLag, lookAhead, anchorLook, winchAnchor } from './fx.js';

const TAU = Math.PI * 2;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const C30 = Math.cos(Math.PI / 6), S30 = 0.5;

/** The drawn terrain of one level (built from getStatic()): own copy of the ground runs — base = authored run (TRAIL.res
 *  resample), points = 2D side-view profile (re-shaped per frame by profile2d), d = live rut grid (syncRuts). */
export class Terrain {
  constructor(level) {
    this.level = level;
    this.trail = level.trail || TRAIL;
    this.rough = level.rough || null;                                // spec-00 rough zones (rough.js), built by physics
    this.relief = level.relief || null;                              // step 6c relief (relief.js): undulation in the lane noise, patches on top (surfY)
    this.patchNode = false;                                          // canvas renderer: nodeY carries the patch heights too (its slabs are the only rock it draws)
    this.dyZones = (level.zones || []).filter(z => z.dy);
    this.dyZones.camber = level.camber || null;                       // Part 2 per-level cross height (trail.js camberAt)
    this.dyZones.edges = level.edges || null;                         // trail edge types (trail.js edgeOffset)
    this.ground = level.ground.map(r => ({ surface: r.surface, points: r.points.map(p => [p[0], p[1]]), d: null, base: r.points.map(p => [p[0], p[1]]) }));
    this.rutVer = -1;
    this.lumps = new Map();                                          // rock lump meshes (lump()), cached per key
    this.segs = [];
    for (const run of this.ground) for (let i = 1; i < run.points.length; i++) this.segs.push([run.points[i - 1], run.points[i]]);
    {                                                                // groundY index (non-vertical segments, sorted by x0)
      const L = this.segs.filter(([a, b]) => Math.abs(b[0] - a[0]) >= 1e-6).sort((p, q) => Math.min(p[0][0], p[1][0]) - Math.min(q[0][0], q[1][0])), n = L.length;
      const G = this.gIdx = { n, maxLen: 0, x0: new Float64Array(n), x1: new Float64Array(n), ax: new Float64Array(n), ay: new Float64Array(n), bx: new Float64Array(n), by: new Float64Array(n) };
      L.forEach(([a, b], i) => { G.x0[i] = Math.min(a[0], b[0]); G.x1[i] = Math.max(a[0], b[0]); G.ax[i] = a[0]; G.ay[i] = a[1]; G.bx[i] = b[0]; G.by[i] = b[1]; G.maxLen = Math.max(G.maxLen, G.x1[i] - G.x0[i]); });
    }
    // ground-height lookup table (particles collide with it cheaply)
    let x0 = Infinity, x1 = -Infinity;
    for (const [a, b] of this.segs) { x0 = Math.min(x0, a[0], b[0]); x1 = Math.max(x1, a[0], b[0]); }
    if (!isFinite(x0)) { x0 = -10; x1 = 10; }
    this.x0 = x0; this.x1 = x1;
    const n = Math.ceil((x1 - x0) / 0.2) + 1;
    this.gTab = { x0, inv: 5, y: new Float32Array(n) };
    for (let i = 0; i < n; i++) this.gTab.y[i] = this.groundY(x0 + i * 0.2);
  }

  /** Authored (static) side-view ground height at x: max over the segments, 0 off the level. */
  groundY(x) {
    const G = this.gIdx;
    let lo = 0, hi = G.n;                                           // first index with x0 > x
    while (lo < hi) { const m = (lo + hi) >> 1; if (G.x0[m] <= x) lo = m + 1; else hi = m; }
    let y = -Infinity;
    for (let i = lo - 1; i >= 0 && G.x0[i] >= x - G.maxLen; i--) {
      if (x > G.x1[i]) continue;
      const v = G.ay[i] + (G.by[i] - G.ay[i]) * (x - G.ax[i]) / (G.bx[i] - G.ax[i]);
      if (v > y) y = v;
    }
    return y === -Infinity ? 0 : y;
  }

  /** groundY from the 0.2 m table (cheap, particles). */
  gy(x) {
    const g = this.gTab, f = (x - g.x0) * g.inv, i = Math.floor(f);
    if (i < 0) return g.y[0];
    if (i >= g.y.length - 1) return g.y[g.y.length - 1];
    return lerp(g.y[i], g.y[i + 1], f - i);
  }

  /** Attach the live rut grids (physics getDynamic().ruts: {nz, runs: [{run, d}]}, vertex-major n·nz). True when they changed. */
  syncRuts(R) {
    if (!R || R.ver === this.rutVer) return false;
    this.rutVer = R.ver;
    for (const r of R.runs) {
      const g = this.ground[r.run];
      if (g && r.d.length === g.base.length * (R.nz || this.trail.nz)) g.d = r.d;
    }
    return true;
  }

  /** Surface height of base vertex i of run g at depth z (berms / zone dy / camber / edges − ruts + rough + lane micro-noise). */
  nodeY(g, i, z) {
    const b = g.base[i];
    return b[1] + laneOffset(this.trail, this.dyZones, b[0], b[1], z) - (g.d ? rutAt(this.trail, g.d, i, z) : 0) + (this.rough ? roughAt(this.rough, b[0], z) : 0) + this.noise(b[0], z) + (this.patchNode && this.relief ? reliefAt(this.relief, b[0], z) : 0);
  }

  /** Lane noise at (x, z): the micro-noise (+ the level relief's per-surface share and undulation), as the physics lanes carry it. */
  noise(x, z) { return this.relief ? reliefNoise(this.relief, this.trail, x, z) : edgeNoise(this.trail, x, z); }

  /** 2D side view: points = the surface under the near (left in 2D) tyres, at trail depth z, for base x in [xl - 2, xr + 2]. */
  profile2d(z, xl, xr) {
    for (const g of this.ground) {
      const b = g.base, p = g.points;
      for (let i = 0; i < b.length; i++) if (b[i][0] >= xl - 2 && b[i][0] <= xr + 2) p[i][1] = this.nodeY(g, i, z) + (this.relief && !this.patchNode ? reliefAt(this.relief, b[i][0], z) : 0);
    }
  }

  /** edgeNoise at a base vertex x, depth z, with a 2-entry cache for the last z (a run of probes at one depth along x reuses
   *  the same two base vertices: tyre squash, blobs). Pure function: same numbers as edgeNoise. */
  _en(T, x, z) {
    const C = this._enC || (this._enC = [NaN, NaN, 0, NaN, 0]);
    if (C[1] !== z) { C[1] = z; C[0] = C[3] = NaN; }
    if (C[0] === x) return C[2];
    if (C[3] === x) return C[4];
    const v = this.noise(x, z); C[3] = C[0]; C[4] = C[2]; C[0] = x; C[2] = v; return v;
  }

  /** Drawn terrain top at (x, z): max over ground runs. z == null → the 2D side-view profile (points), else the
   *  3D surface (base + berms / zone dy − ruts + rough at z). */
  surfY(x, z) {
    const y = this.surfY0(x, z);
    return z != null && this.relief && y > -Infinity ? y + reliefAt(this.relief, x, z) : y;
  }
  /** surfY without the relief patches: the lane surface the bedded rocks / ledges / roots stand on. */
  surfY0(x, z) {
    const T = this.trail;
    let y = -Infinity;
    for (const g of this.ground) {
      const b = g.base, n = b.length;
      if (n < 2 || x < b[0][0] || x > b[n - 1][0]) continue;
      let lo = 0, hi = n - 1;
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m][0] <= x) lo = m; else hi = m; }
      const dx = b[hi][0] - b[lo][0], t = dx > 1e-6 ? (x - b[lo][0]) / dx : 1;
      let v;
      if (z == null) v = lerp(g.points[lo][1], g.points[hi][1], t);
      else {
        const by = lerp(b[lo][1], b[hi][1], t);
        v = by + laneOffset(T, this.dyZones, x, by, z) - (g.d ? lerp(rutAt(T, g.d, lo, z), rutAt(T, g.d, hi, z), t) : 0) + (this.rough ? roughAt(this.rough, x, z) : 0)
          + lerp(this._en(T, b[lo][0], z), this._en(T, b[hi][0], z), t);   // physics lane micro-noise: per lane vertex (the base points), linear between
      }
      if (v > y) y = v;
    }
    return y;
  }

  /** Rock lump geometry (cached per key; rebuilt only when its log moves): rings x longitudes of an irregular ellipsoid
   *  (rx = ry = r, rz) around (l.x + dx, l.y, cz), rotated with the log, every vertex kept no lower than the drawn terrain
   *  and the bottom rings pulled down onto it (seated). V = xyz per vertex ((NR + 1)·NL), G = 1 where flattened onto the
   *  ground. box: a fractured ledge block (superellipse, flat top, steep sides, ±5 % facets) instead of a boulder (±2 %).
   *  Returns { m, fresh } (fresh: rebuilt this call: the caller re-derives its own shading / buffers). */
  lump(key, l, cz, r, rz, dx = 0, box = false) {
    const C = this.lumps;
    let m = C.get(key);
    const cx = l.x + dx;
    if (m && Math.abs(m.x - cx) < 0.004 && Math.abs(m.y - l.y) < 0.004 && Math.abs(m.a - l.a) < 0.004 && m.cz === cz) return { m, fresh: false };
    const NR = 6, NL = 10, V = new Float64Array((NR + 1) * NL * 3), G = new Uint8Array((NR + 1) * NL), ca = Math.cos(l.a), sa = Math.sin(l.a);
    const ex = box ? 0.85 : 1, sp = (t, e) => Math.sign(t) * Math.abs(t) ** e, j0 = box ? 0.95 : 0.98, j1 = box ? 0.1 : 0.04;
    const rn = (j, k) => { const h = Math.sin(key * 7.13 + j * 3.71 + k * 1.93 + (j === 0 || j === NR ? 99 * j : 0) * (k === 0 ? 1 : 0)) * 15731.7; return h - Math.floor(h); };
    for (let j = 0; j <= NR; j++) {
      const th = -Math.PI / 2 + Math.PI * j / NR, ct = Math.cos(th), st = Math.sin(th);
      for (let k = 0; k < NL; k++) {
        const ph = TAU * (k + (box ? (j & 1) * 0.5 : 0)) / NL, q = j === 0 || j === NR ? 1 : Math.min(box && j >= NR - 1 ? 1 : 9, j0 + j1 * rn(j, k));
        const ce = sp(ct, ex), u = r * ce * sp(Math.cos(ph), ex) * q, v = r * sp(st, ex) * q, w = rz * ce * sp(Math.sin(ph), ex) * q;
        const o = 3 * (j * NL + k);
        V[o] = cx + ca * u - sa * v; V[o + 1] = l.y + sa * u + ca * v; V[o + 2] = cz + w;
        const gy = this.surfY(V[o], V[o + 2]);
        if (Number.isFinite(gy)) {
          if (V[o + 1] < gy - 0.04) { V[o + 1] = gy - 0.04; G[j * NL + k] = 1; }   // buried part: flattened onto the surface
          else if (j <= 1 && V[o + 1] > gy - 0.04 && V[o + 1] - gy < r) { V[o + 1] = gy - 0.04; G[j * NL + k] = 1; }   // hanging bottom: down to it
        }
      }
    }
    m = { x: cx, y: l.y, a: l.a, cz, V, G, NR, NL };
    C.set(key, m);
    return { m, fresh: true };
  }
}

/** Rock lump layout of one log def (2.5D look): a partial boulder = a row of round lumps across [z0, z1] (ending at the edge
 *  lip), a full-width ridge = a row of irregular blocks. Calls out(key, cz, rz, box) per lump. */
/** Gorge rivers under the bridges (both renderers): a deck >= 0.8 m over the gorge floor gets water at the floor + min(0.5 m,
 *  35 % of the drop), over the x where the ground lies below it. groundY(x): the drawn ground at z 0. -> [{x0, x1, y, lo}] */
export function gorgeRivers(bridges, groundY) {
  const out = [];
  for (const br of bridges || []) {
    if (!br.from || !br.to) continue;
    let lo = Infinity; const xa = br.from[0], xb = br.to[0];
    for (let x = xa; x <= xb; x += 0.1) lo = Math.min(lo, groundY(x));
    const deck = Math.min(br.from[1], br.to[1]);
    if (!(deck - lo > 0.8)) continue;
    const wl = lo + Math.min(0.5, (deck - lo) * 0.35);
    let a = xa, b = xb;
    while (a < xb && groundY(a) > wl) a += 0.05;
    while (b > a && groundY(b) > wl) b -= 0.05;
    if (b - a > 0.3) out.push({ x0: a - 0.05, x1: b + 0.05, y: wl, lo });
  }
  return out;
}
export function lumpLayout(T, d, i, l, out) {
  const part = d.z0 != null || d.z1 != null, LW = T.rim ?? T.edge + T.bermW + 0.4;
  const RW = T.lipZ ? T.lipZ - T.lipW * 0.4 : LW;
  const za = part ? Math.max(-RW, d.z0 ?? -RW) : -LW * 0.8, zb = part ? Math.min(RW, d.z1 ?? RW) : LW * 0.8;
  const span = zb - za, n = part ? Math.max(1, Math.round(span / (0.95 * l.r))) : Math.max(3, Math.round(span / (1.8 * l.r)));
  const WZ = [];
  let wsum = 0;
  for (let c = 0; c < n; c++) { WZ[c] = part ? 1 : 0.55 + 0.9 * h01(i * 7 + c, 41); wsum += WZ[c]; }
  let z0 = za;
  for (let c = 0; c < n; c++) {
    const dz = span * WZ[c] / wsum, cz = z0 + dz / 2, rz = part ? Math.min(l.r * 1.1, dz * 0.62) : dz * 0.5 - 0.025;
    z0 += dz;
    out(i * 31 + c, cz, rz, !part, za, zb);
  }
}
export const h01 = (i, k) => { const h = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453; return h - Math.floor(h); };

// -- camera framing (both renderers: the same truck spot on screen) -------------------------------------------------------
/** Pitch the camera look-ahead uses: the drawn chassis pitch (render pitchGain on the axle-relative part). */
export function camPitch(v) {
  const g = TUNING.render.pitchGain;
  return (v.angle || 0) + (v.pitchDyn && g > 1 ? (g - 1) * clamp(v.pitchDyn, -0.5, 0.5) : 0);
}

/** Speed zoom (S.zoom eased toward TUNING.render zoomMin at zoomAtKmh). */
export function zoomStep(S, v, dt) {
  const Z = TUNING.render, u = clamp(Math.abs(v.speed || 0) * 3.6 / Z.zoomAtKmh, 0, 1), zt = 1 - (1 - Z.zoomMin) * u * u * (3 - 2 * u);
  S.zoom += (zt - S.zoom) * (1 - Math.exp(-clamp(dt || 0, 0, 0.05) / Z.zoomTau));
}

/** Camera follow (state on S: cam {x, y, vx, vy, ready}, _revK, _ancK, _ancA, _camSx, _camSy): look-ahead target (reverse
 *  eases the forward bias off, slope look up / down, winch anchor bias), then a critically damped spring (lag ~0.15 s).
 *  viewW / viewH: m visible; z3: 2.5D trail depth follow (0 in the side view). Returns true when the camera was (re)seated. */
export function camFollow(S, v, pitch, dt, anchors, viewW, viewH, an0, z3 = 0) {
  const cam = S.cam, Cc = TUNING.fx.camera, cdt0 = clamp(dt || 0, 0, 0.05);
  pitch = clamp(pitch, -0.6, 0.6);
  const R = v.gear === 'R', bk = R || (v.speed || 0) < -0.4 ? 1 : 0;
  S._revK = (S._revK || 0) + (bk - (S._revK || 0)) * (1 - Math.exp(-cdt0 / Cc.revTau));
  // reverse (R selected or rolling back): the look-ahead swings behind the truck (lookBase back, eased by revTau)
  let tx = v.x + lookAhead(v.speed) - 2 * Cc.lookBase * S._revK + z3 * C30, ty = v.y + 0.3 + 1.6 * Math.sin(pitch) - z3 * S30;
  {                                                                 // winch framing: a capped nudge toward the anchor (fx.anchorLook)
    // R: only an anchor behind the truck pulls the look (backward); ahead of it the look stays behind. The weight ramps linearly
    // at anchorRate /s and is applied through smoothstep (eases in AND out); the nudge is capped (anchorCapX / Y m, soft
    // tanh): the anchor may stay off screen, the camera never re-centres on it
    let A = winchAnchor(v, anchors, R);
    if (A && R && A.x > v.x) A = null;
    const k0 = S._ancK || 0, step = cdt0 * Cc.anchorRate;
    S._ancK = A ? Math.min(1, k0 + step) : Math.max(0, k0 - step);
    if (A) S._ancA = A;
    if (S._ancK > 1e-3 && S._ancA) {
      const d = anchorLook(tx, ty, v.x, v.y, S._ancA.x, S._ancA.y, viewW, viewH, an0 ? an0[0] : 0.46, an0 ? an0[1] : 0.5, Cc);
      const k = S._ancK * S._ancK * (3 - 2 * S._ancK), cap = (x, c) => c * Math.tanh(x / c);
      tx += cap(d[0], Cc.anchorCapX) * k; ty += cap(d[1], Cc.anchorCapY) * k;
    }
  }
  let seated = false;
  if (!cam.ready) { cam.x = tx; cam.y = ty; cam.vx = cam.vy = 0; cam.ready = true; seated = true; }
  const om = omegaForLag(Cc.lag, Cc.zeta), cdt = clamp(dt || 0.016, 0, 0.05);
  const sx = S._camSx || (S._camSx = { x: 0, v: 0 }), sy = S._camSy || (S._camSy = { x: 0, v: 0 });
  sx.x = cam.x; sx.v = cam.vx; sy.x = cam.y; sy.v = cam.vy;
  springStep(sx, tx, cdt, om, Cc.zeta); springStep(sy, ty, cdt, om, Cc.zeta);
  cam.x = sx.x; cam.vx = sx.v; cam.y = sy.x; cam.vy = sy.v;
  return seated;
}

/** Landing weight (S._heave): a hard stop of the chassis' fall throws the camera on down, a damped ~1.6 Hz spring brings it back. */
export function camHeave(S, v, fdt, shakeScale = 1) {
  const hv = S._heave || (S._heave = { y: 0, v: 0, py: v.y, vy: 0 });
  if (fdt > 0) {
    const vy = (v.y - hv.py) / fdt;
    if (Math.abs(v.y - hv.py) > 2) { hv.y = hv.v = 0; hv.vy = 0; }  // respawn / recover jump
    else {
      const dv = vy - hv.vy;
      if (dv > 1.4 && hv.vy < -0.8) hv.v -= Math.min(1.6, (dv - 0.9) * 0.4) * shakeScale;
      hv.vy += (vy - hv.vy) * Math.min(1, fdt * 30);              // light smoothing: one landing = one kick
    }
    hv.py = v.y;
    const w = TAU * 1.6, z = 0.42;
    hv.v += (-w * w * hv.y - 2 * z * w * hv.v) * fdt; hv.y = clamp(hv.y + hv.v * fdt, -0.35, 0.2);
  }
  return hv;
}

/** Side-view screen mapping (device px): screen = (ox + x·ppm, oy − y·ppm). */
export function viewOrigin(w, h, ppm, cam, heaveY, an, sk0 = 0, sk1 = 0) {
  return [w * (an ? an[0] : 0.46) - cam.x * ppm + sk0, h * (an ? an[1] : 0.5) + (cam.y + heaveY) * ppm + sk1];
}

/** Chassis-local hub of wheel o (state hx/hy, pitched about the chassis origin): [lx, ly] in the un-yawed body frame. */
export function hubLocal(v, o, out = [0, 0]) {
  const ca = Math.cos(v.angle), sa = Math.sin(v.angle), dx = (o.hx ?? o.x) - v.x, dy = (o.hy ?? o.y) - v.y;
  out[0] = dx * ca + dy * sa; out[1] = -dx * sa + dy * ca;
  return out;
}

/** Body frame of the truck in its heading frame (yawed, before the edge roll): out = [fx, fy, fz, nx, ny, nz, rx, ry, rz] =
 *  forward (body +x), up (body +y), lateral (body +z), all unit. The physics is a 2D x-y pose over a z-invariant trail, so
 *  the chassis lies on the PLANE y = x·tan(angle) (any z). A yawed body is laid on that plane: its forward axis keeps the
 *  heading and climbs tan(angle)·cos(yaw) along it, its lateral axis climbs −tan(angle)·sin(yaw) (a cross roll: the wheels of
 *  one side sit further up a slope). The old order (pitch along the heading, then yaw) overstated the heading slope by
 *  1/cos(yaw): the body's low end sank |s|·sin(angle)·(1 − cos yaw) below the physics body (0.5 m at 65° yaw on 25°). */
export function bodyBasis(v, out = new Array(9)) {
  const ca = Math.cos(v.angle || 0), sa = Math.sin(v.angle || 0), cy = Math.cos(v.yaw || 0), sy = Math.sin(v.yaw || 0);
  const a = cy * sa, b = sy * sa;                                   // heading / lateral slope x cos(angle) (homogeneous: flips stay finite)
  let fx = ca, fy = a, fz = 0, k = 1 / Math.hypot(fx, fy);
  out[0] = fx * k; out[1] = fy * k; out[2] = fz;
  let nx = -a, ny = ca, nz = b; k = 1 / Math.hypot(nx, ny, nz);
  out[3] = nx * k; out[4] = ny * k; out[5] = nz * k;
  const rx = out[1] * out[5] - out[2] * out[4], ry = out[2] * out[3] - out[0] * out[5], rz = out[0] * out[4] - out[1] * out[3];   // f x n
  k = 1 / Math.hypot(rx, ry, rz); out[6] = rx * k; out[7] = ry * k; out[8] = rz * k;
  return out;
}

/** Body pose of the truck (physics, no render gain): world point of chassis-local (lx, ly, lz) = translate(x, y + rollDy, z) ·
 *  yaw (about +y: heading toward +z for yaw > 0) · edge roll (+ = near / +z side down) · body basis (bodyBasis: the physics
 *  chassis plane) — the GL renderer's root (quaternion = Euler 'YXZ' (x = roll, y = −yaw, z = 0) · basis). */
const _BB = new Array(9);
export function bodyPoint(v, lx, ly, lz, out = [0, 0, 0]) {
  const B = bodyBasis(v, _BB);
  const x1 = lx * B[0] + ly * B[3] + lz * B[6], y1 = lx * B[1] + ly * B[4] + lz * B[7], z1 = lx * B[2] + ly * B[5] + lz * B[8];
  const r = v.roll || 0, cr = Math.cos(r), sr = Math.sin(r), y2 = y1 * cr - z1 * sr, z2 = y1 * sr + z1 * cr;   // edge roll
  const cy = Math.cos(v.yaw || 0), sy = Math.sin(v.yaw || 0);
  out[0] = v.x + cy * x1 - sy * z2; out[1] = v.y + (v.rollDy || 0) + y2; out[2] = (v.z || 0) + sy * x1 + cy * z2;
  return out;
}
