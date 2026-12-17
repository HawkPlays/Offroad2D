// engine/trail.js — lateral trail geometry for the 2.5D layer. Pure math (no planck, no DOM): shared by
// physics.js (per-wheel lane colliders, rut grid) and the renderers (drawn terrain), so both see the same surface.
// World z runs across the trail: +z = truck right = near side of the 2.5D camera, -z = far / left. Units m.
//   half / soft   where the berm push on the nose is full / starts (vehicle.js; not a clamp: a held steer beats it)
//   rim / dropW / dropH  wheel |z| where the trail top ends (renderer slab edge) / drop-off blend width / depth (edgeDrop)
//   edge / bermW / bermH  soft dirt berms: wheel |z| where they start rising, rise width, height
//   bermSurface   surface of the berm slopes (|z| > edge + 0.3·bermW)
//   res           lane-collider resample spacing (m)        win   half-width of the per-step lane refresh window (m)
//   lane / nz     rut-grid lane width (m) / lane count, grid centred on z = 0
//   ramp / zRamp  zone `dy` (height offset) blend width across x0/x1 and across z bounds (m); wallDy / wallCh: tall partial
//                 shelves (isWall) get a chamfer + vertical x face instead
//   lipZ / lipW / lipH   edge lip: a raised ridge on top of each berm, crest at |z| = lipZ, half-width lipW, height lipH. A plain
//                 lip never holds anything (a tyre climbs it or rolls off by geometry, edgeEnv); only a `barrier` edge holds (vehicle.js
//                 _lipCross); its outer foot (lipZ + lipW) is the rim: the lip sits right at the real edge
// Per-level edge types (level `edges`, TUNING.edges): lip (default) | shoulder | barrier | cliff, see buildEdges / edgeOffset
import { TUNING } from './tuning.js';
export const TRAIL = { half: 1.15, soft: 1.0, edge: 1.9, bermW: 0.6, bermH: 0.22, lipZ: 2.68, lipW: 0.17, lipH: 0.14, rim: 2.85, dropW: 0.3, dropH: 8,
  bermSurface: 'berm', res: 0.25, win: 1.6, lane: 0.2, nz: 26, ramp: 0.5, zRamp: 0.15, treadIn: 0.1, wallDy: 0.6, wallCh: 0.06 };
/** Tall partial-width shelf (dy >= wallDy, side / z bounds, not a `climb` formation): a rock WALL. Its x faces = a 45° chamfer
 *  wallCh tall at the foot (cushions a head-on hit over ~0.3 m) then vertical (physics inserts lane vertices at the corners;
 *  tyre grip on the face capped at LOG.faceMu): a tyre meets a face it can't climb. A 0.5 m ramp let a strong truck charge
 *  up and launch; a bare vertical face stopped it dead and grip let the tyre crawl straight up it (r7/r8 'jolts'). */
/** Winch rope anchor row z (the drawn anchors sit just inside the far trail edge; the rope's straight plan-view line runs there). */
export const ropeRowZ = T => -((T.rim ?? T.edge + T.bermW + 0.4) + 0.05) + TUNING.rope.rowIn;
/** The rope's anchor END z: the anchor's ring (post eye bolt / tree-strap shackle), TUNING.rope.ring in front of the row
 *  toward the trail. The physics rope path, the winch angle cost and the drawn rope all end here. */
export const ropeEndZ = T => ropeRowZ(T) + TUNING.rope.ring;

/** Winch rope taut path, shared by the physics pull (physics Winch) and the drawn rope (GL ropePath): N + 1 samples on the
 *  straight mount -> anchor line (u = 0..1); the upper convex hull of the end heights (my, ay) + the tops under the line
 *  (topAt(u): ground / obstacle top + clearance) = the bend points over crests, trail edges, rocks and logs. Returns hu = hull
 *  points [u, y] from the mount to the anchor (hu.n of them); g (optional) gets the per-sample tops (-Infinity at the ends). */
export function ropeHull(my, ay, N, topAt, hu = [], g = null) {
  let n = 0;
  for (let i = 0; i <= N; i++) {
    const u = i / N, y = i === 0 ? my : i === N ? ay : topAt(u);
    if (g) g[i] = i === 0 || i === N ? -Infinity : y;
    if (!Number.isFinite(y)) continue;
    while (n >= 2) { const a = hu[n - 2], b = hu[n - 1]; if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (u - a[0]) >= 0) n--; else break; }
    const q = hu[n] || (hu[n] = [0, 0]); q[0] = u; q[1] = y; n++;
  }
  hu.n = n;                                                          // hull size (hu is reused: entries past n are stale)
  return hu;
}

export const isWall = (T, q) => q.dy >= (T.wallDy ?? 9) && !q.climb && (q.side === 'L' || q.side === 'R' || q.z0 != null || q.z1 != null);

const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const BIG = 1e8;

/** Per-level cross height (Part 2 two-lane terrain): level `laneOffset` [[x, h], ...] = near-lane minus far-lane height at
 *  z = ±TUNING.terrain.laneZ, piecewise linear in x (0 outside / without it). Binary search, no allocation. */
export function crossAt(C, x) {
  const n = C ? C.length : 0;
  if (!n || x <= C[0][0]) return n ? C[0][1] : 0;
  if (x >= C[n - 1][0]) return C[n - 1][1];
  let i = 0, j = n - 1;
  while (j - i > 1) { const m = (i + j) >> 1; if (C[m][0] <= x) i = m; else j = m; }
  const a = C[i], b = C[j];
  return b[0] > a[0] ? a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) : b[1];
}
/** Height (m) the level cross-slope adds at (x, z): ±h/2 at z = ±laneZ, linear, flat past |z| = camberEdge. */
export function camberAt(C, x, z) {
  if (!C) return 0;
  const T = TUNING.terrain, e = T.camberEdge, zc = z < -e ? -e : z > e ? e : z;
  return 0.5 * crossAt(C, x) * zc / T.laneZ;
}

// ---- edge types ----------------------------------------------------------------------------------------------------------
export const EDGE_TYPES = ['lip', 'shoulder', 'barrier', 'cliff'];
/** Compile level `edges` [{x0, x1, side near|far|both, type}] -> [{x0, x1, sd: 1 near | -1 far | 0 both, type}] (invalid dropped), or null. */
export function buildEdges(list) {
  const out = [];
  for (const e of Array.isArray(list) ? list : []) {
    if (!e || !(e.x1 > e.x0) || !EDGE_TYPES.includes(e.type) || (e.side != null && !['near', 'far', 'both'].includes(e.side))) continue;
    out.push({ x0: +e.x0, x1: +e.x1, sd: e.side === 'near' ? 1 : e.side === 'far' ? -1 : 0, type: e.type });
  }
  return out.length ? out : null;
}
/** Weight 0..1 of edge entry q at x: its type is blended in across TUNING.edges.ramp m at each end (no step in the lanes). */
const edgeW = (q, x) => { const r = TUNING.edges.ramp; return smooth((x - q.x0) / r + 0.5) * smooth((q.x1 - x) / r + 0.5); };
/** First edge entry covering (x, z) (any weight > 0), else null. Entries are listed first-match-wins. */
function edgeAt(E, x, z) {
  for (let i = 0; i < E.length; i++) {
    const q = E[i];
    if (x < q.x0 - 1 || x > q.x1 + 1 || (q.sd && q.sd * z < 0)) continue;
    if (edgeW(q, x) > 0) return q;
  }
  return null;
}
/** Edge type in force at (x, z): the covering entry's type once its blend passes 0.5, else 'lip' (the default). */
export function edgeTypeAt(E, x, z) {
  if (!E) return 'lip';
  const q = edgeAt(E, x, z);
  return q && edgeW(q, x) > 0.5 ? q.type : 'lip';
}
/** Does this type have a berm + lip ridge (lip, barrier) at all? shoulder / cliff are lip-free. */
export const edgeHasLip = type => type === 'lip' || type === 'barrier';
/** Edge-profile height (m) of `type` at |z| (berm + lip ridge, shoulder slope, or flat). */
function edgeShape(T, type, z) {
  const a = Math.abs(z);
  if (type === 'shoulder') return -Math.tan(TUNING.edges.shoulderDeg * Math.PI / 180) * Math.min(Math.max(a - T.edge, 0), (T.rim ?? T.edge + T.bermW + 0.4) - T.edge);
  if (type === 'cliff') return 0;
  return T.bermH * smooth((a - T.edge) / T.bermW) + lipAt(T, z);
}
/** Height (m) of the trail edge at (x, z) on top of the ground run: the default berm + lip, blended to the covering entry's type. */
export function edgeOffset(T, E, x, z) {
  const base = T.bermH * smooth((Math.abs(z) - T.edge) / T.bermW) + lipAt(T, z);
  if (!E) return base;
  const q = edgeAt(E, x, z);
  if (!q || q.type === 'lip' || q.type === 'barrier') return base;
  return base + (edgeShape(T, q.type, z) - base) * edgeW(q, x);
}

/** Does zone q apply at world z? side L = far half (z < 0), R = near half (z >= 0), optional z0 / z1.
 *  z == null (chassis, logs: no lane) matches only zones without any z restriction. */
export function zoneAtZ(q, z) {
  const zs = q.side === 'L' || q.side === 'R' || q.z0 > -BIG || q.z1 < BIG;
  if (z == null) return !zs;
  if ((q.side === 'L' && z >= 0) || (q.side === 'R' && z < 0)) return false;
  return z >= q.z0 && z <= q.z1;
}

/** Edge-lip height (m) at z: a cosine ridge, crest lipH at |z| = lipZ, 0 beyond lipZ ± lipW. */
export function lipAt(T, z) {
  const u = (Math.abs(z) - (T.lipZ ?? 99)) / (T.lipW || 0.25);
  return u > -1 && u < 1 ? (T.lipH || 0) * 0.5 * (1 + Math.cos(Math.PI * u)) : 0;
}

// ---- rounded cross-sections on the edge profile ---------------------------------------------------------------------------
// A tyre (and the body underside) is not a point: its y-z cross-section is a flat tread / floor of half-width hw − rs, then a
// rounded shoulder + sidewall out to |u| = hw: a quarter ellipse rs wide and rv tall (tyre: rv = its radius, the sidewall bulge up
// to the hub; body: rv = rs, a round corner). Its contact height over the trail edge is the ENVELOPE of the ground's
// cross-profile (berm + lip ridge + rim drop, edgeOffset − edgeDrop) under that whole section: max over u of G(z + u) − lift(u).
// Continuous in z by construction (a max of continuous functions): a tyre climbs onto the ridge on its shoulder, rests flat on the
// crest, and rolls off the rim corner around its shoulder curve -- no height snaps. Its z slope is the ground slope at the touching
// point (envelope theorem): the sideways push of the profile (vehicle.js _edgeSlide).
const SEC_K = 8, SEC_U = new Float64Array(2 * SEC_K + 1), SEC_F = new Float64Array(2 * SEC_K + 1);   // cosine-spaced unit offsets: dense at the shoulders
for (let k = -SEC_K; k <= SEC_K; k++) SEC_U[k + SEC_K] = Math.sin(0.5 * Math.PI * k / SEC_K);
// golden-section refinement of each sampled local maximum within SEC_TOL (m, > the worst sample-grid scallop: 13 mm at the rim
// corner) of the best sample; SEC_IT iterations shrink its bracket to < 0.5 mm
const GOLD = 0.5 * (Math.sqrt(5) - 1), SEC_IT = 10, SEC_TOL = 0.015;
/** Height (m) of a rounded cross-section's underside above its lowest line at lateral offset u: flat to |u| = hw − rs, then a quarter
 *  ellipse (rs wide, rv tall: rv at the side wall |u| = hw). */
export function secLift(u, hw, rs, rv = rs) {
  const d = Math.abs(u) - (hw - rs);
  return d <= 0 ? 0 : rv * (1 - Math.sqrt(Math.max(0, 1 - d * d / (rs * rs))));
}
/** Ground height under section offset u (edgeEnv's objective): berm + lip at the hub line z, rim drop under the flat tread
 *  (|u| <= a) along the heading line zq, under the shoulder at z; minus the section's lift, plus the body tilt. */
const secV = (T, E, x, z, zq, u, a, hw, rs, rv, tilt) => {
  const au = Math.abs(u);
  return edgeOffset(T, E, x, z + u) - edgeDrop(T, Math.abs((au <= a ? zq : z) + u)) - secLift(u, hw, rs, rv) + u * tilt;
};
const ENV = { u: 0 }, SEAMS = [-1, 0, 1];
let _gU = 0;
/** Golden-section max of secV over u in [lo, hi] (SEC_IT iterations); the argmax goes to _gU. */
function golden(T, E, x, z, zq, lo, hi, a, hw, rs, rv, tilt) {
  let u1 = hi - GOLD * (hi - lo), u2 = lo + GOLD * (hi - lo);
  let f1 = secV(T, E, x, z, zq, u1, a, hw, rs, rv, tilt), f2 = secV(T, E, x, z, zq, u2, a, hw, rs, rv, tilt);
  for (let it = 0; it < SEC_IT; it++) {
    if (f1 >= f2) { hi = u2; u2 = u1; f2 = f1; u1 = hi - GOLD * (hi - lo); f1 = secV(T, E, x, z, zq, u1, a, hw, rs, rv, tilt); }
    else { lo = u1; u1 = u2; f1 = f2; u2 = lo + GOLD * (hi - lo); f2 = secV(T, E, x, z, zq, u2, a, hw, rs, rv, tilt); }
  }
  _gU = f1 >= f2 ? u1 : u2; return Math.max(f1, f2);
}
/** Edge-profile height (m, on top of the ground run) under a rounded section centred at z: max over |u| <= hw of
 *  edgeOffset(z + u) − edgeDrop − secLift(u) + u·tilt (rv: secLift's sidewall height; tilt = sin(body roll) for the body underside: + = near side lower). The drop
 *  under the flat tread (load-bearing, |u| <= hw − rs) is sampled along the heading line zq, so a returning tyre meets the rim face
 *  as a step in x; under the round shoulder it is sampled about the hub z (a lateral rounding only: a yawed hanging tyre's
 *  shoulder never rubs a fore-aft ramp off the rim corner behind it). `arg` (optional) gets the touching offset u. 0 well inside.
 *  The max is the TRUE one, not the best of the samples: every sampled local maximum is refined (golden section) inside its two
 *  neighbouring sample gaps, and the exact critical points (lip crest, rim corner) are tried directly. A max over a sample grid alone
 *  is scalloped (up to 3 mm under the lip, 13 mm at the rim corner: flat-then-jump steps as the tyre crossed slowly). */
export function edgeEnv(T, E, x, z, zq = z, hw = 0, rs = 0, tilt = 0, arg = ENV, rv = rs) {
  arg.u = 0;
  if (!tilt && Math.abs(z) + hw < T.edge && Math.abs(zq) + hw < (T.rim ?? 9)) return 0;
  // whole section inside the berm foot (a tilted belly mid-trail): every term but −secLift(u) + u·tilt is exactly 0 for any x, z
  // (berm smooth(≤ 0) = 0, lip 0 below lipZ − lipW, drop 0 inside the rim, edge types blend 0 into 0, no critical point within
  // hw), so the search below returns the same numbers for any x, z: reuse the last result for the same section + tilt
  const inner = Math.abs(z) + hw <= T.edge && Math.abs(zq) + hw <= T.edge && T.edge <= (T.lipZ ?? 99) - (T.lipW || 0.25) && T.edge <= (T.rim ?? 9);
  const M = ENV_MEMO;
  if (inner && M.T === T && M.hw === hw && M.rs === rs && M.rv === rv && M.tilt === tilt) { arg.u = M.u; return M.v; }
  const v = edgeEnvSearch(T, E, x, z, zq, hw, rs, tilt, arg, rv);
  if (inner) { M.T = T; M.hw = hw; M.rs = rs; M.rv = rv; M.tilt = tilt; M.v = v; M.u = arg.u; }
  return v;
}
const ENV_MEMO = { T: null, hw: NaN, rs: NaN, rv: NaN, tilt: NaN, v: 0, u: 0 };
function edgeEnvSearch(T, E, x, z, zq, hw, rs, tilt, arg, rv) {
  const a = hw - rs, rim = T.rim ?? 9, N = SEC_U.length, F = SEC_F;
  let best = -Infinity;
  // exact critical points: a lip crest under the section (a flat tread resting on the ridge top) and the rim corner under the tread
  // (heading line) / under the shoulder (hub line)
  for (let k = -3; k < 0; k++) {
    const u = k === -3 ? (z >= 0 ? T.lipZ : -T.lipZ) - z : k === -2 ? (zq >= 0 ? rim : -rim) - zq : (z >= 0 ? rim : -rim) - z;
    const au = Math.abs(u);
    if (!(au < hw) || k === -2 && au > a || k === -1 && au <= a) continue;
    const v = secV(T, E, x, z, zq, u, a, hw, rs, rv, tilt);
    if (v > best) { best = v; arg.u = u; }
  }
  let fm = -Infinity;
  for (let k = 0; k < N; k++) { const f = F[k] = secV(T, E, x, z, zq, SEC_U[k] * hw, a, hw, rs, rv, tilt); if (f > fm) fm = f; if (f > best) { best = f; arg.u = SEC_U[k] * hw; } }
  for (let k = 0; k < N; k++) {
    const f = F[k];
    if (f < fm - SEC_TOL || !(k === 0 || f > F[k - 1]) || !(k === N - 1 || f >= F[k + 1])) continue;   // sampled local max (first of a flat run)
    const lo0 = SEC_U[k > 0 ? k - 1 : 0] * hw, hi0 = SEC_U[k < N - 1 ? k + 1 : N - 1] * hw;
    // refine each side of the tread / shoulder seam |u| = a inside the bracket on its own (the drop switches between heading and
    // hub line there, so the objective may kink): a peak just past the seam is not lost to a sample on the other side
    for (const s of SEAMS) {
      const lo = Math.max(lo0, s === 0 ? -a : s > 0 ? a : -hw), hi = Math.min(hi0, s === 0 ? a : s > 0 ? hw : -a);
      if (!(hi > lo)) continue;
      const r = golden(T, E, x, z, zq, lo, hi, a, hw, rs, rv, tilt);
      if (r > best) { best = r; arg.u = _gU; }
    }
  }
  return best;
}
/** Lateral slope d(edgeEnv)/dz of a section at (x, z) (heading line = hub line): + = the ground rises toward +z. */
export function edgeEnvSlope(T, E, x, z, hw, rs, rv = rs, d = 0.003) {
  return (edgeEnv(T, E, x, z + d, z + d, hw, rs, 0, ENV, rv) - edgeEnv(T, E, x, z - d, z - d, hw, rs, 0, ENV, rv)) / (2 * d);
}

/** Deterministic hash in [-1, 1] of an integer lattice point. */
const hash2 = (i, j) => { const v = Math.sin(i * 127.1 + j * 311.7) * 43758.5453; return 2 * (v - Math.floor(v)) - 1; };
/** Smooth 2D value noise in [-1, 1] (smoothstep-blended lattice hashes), no allocation. */
export function valueNoise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = hash2(i, j), b = hash2(i + 1, j), c = hash2(i, j + 1), d = hash2(i + 1, j + 1);
  return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv;
}
/** Terrain micro-noise height (m) at (x, z) (TUNING.variance; physics tyre lanes only). */
export function microNoise(x, z) {
  const V = TUNING.variance, W = V.noiseWave, zz = z / V.noiseZ;
  return V.noiseAmp * (0.7 * valueNoise(x / W[0], zz) + 0.3 * valueNoise(x / W[1] + 17.3, zz + 5.1));
}
/** Micro-noise on the trail top at (x, z) (m): eased out over TUNING.variance.noiseFade inside the trail edge (a hard cut at the
 *  edge stepped a tyre up to 2.5 cm). Physics lanes sample it per lane vertex; render-math draws it the same way. */
export function edgeNoise(T, x, z) {
  const a = Math.abs(z); if (a >= T.edge) return 0;
  const t = (T.edge - a) / TUNING.variance.noiseFade, f = t >= 1 ? 1 : t * t * (3 - 2 * t);
  return microNoise(x, z) * f;
}

/** Zone z-weight at u for a zone spanning [lo, hi] with z ramp zr (hoisted: laneOffset runs per lane vertex per step). */
const wzAt = (lo, hi, zr, u) => smooth((u - lo) / zr + 0.5) * smooth((hi - u) / zr + 0.5);

/** Trail height offset (m) at (x, z) on top of the ground run (base height y): berm rise + every zone's `dy`, blended. */
export function laneOffset(T, zones, x, y, z, zq = z, hw = 0, edge = true) {   // zq: z the zones (shelves, steps) are sampled at (steered footprint); edge false: no berm / lip (physics lanes add edgeEnv)
  // hw (physics tyre lanes): raised zones are also sampled at the tread edges z ± hw (hw = half width − T.treadIn): a tyre whose
  // tread overlaps a shelf / step by more than ~treadIn rides on it or meets its face (r13: centre-line-only let a tyre drive
  // along 0.2 m INSIDE a 0.9 m wall shelf; the renderer, rightly, hid it behind the rock = 'transparent boulder clipping')
  let off = (edge ? edgeOffset(T, zones.edges, x, z) : 0) + (zones.camber ? camberAt(zones.camber, x, z) : 0);
  for (let i = 0; i < zones.length; i++) {
    const q = zones[i];
    if (!q.dy || y < q.y0 || y > q.y1) continue;
    let wx;
    if (isWall(T, q)) {                                // wall shelf: 45° chamfer (wallCh m tall) at the foot, then a vertical face
      const d = Math.min(x - q.x0, q.x1 - x), c = T.wallCh;
      wx = d > 0 ? 1 : d <= -c ? 0 : Math.min(1, (d + c) / q.dy);
    } else wx = smooth((x - q.x0) / T.ramp + 0.5) * smooth((q.x1 - x) / T.ramp + 0.5);
    if (!(wx > 0)) continue;
    const lo = q.side === 'R' ? 0 : q.z0, hi = q.side === 'L' ? 0 : q.z1, zr = T.zRamp;
    // r16: a WALL shelf is never sampled along the heading (a yawed + steered tyre, e.g. creeping back in reverse turned, had its
    // footprint swung ~0.5 m off the shelf = the tyre drove straight through the wall); steps / ledges stay lenient
    const zz = zq !== z && isWall(T, q) ? z : zq;
    let wz;
    if (hw > 0 && isWall(T, q)) {                      // physics tyre vs wall shelf: a solid block, not a ramp. Any tread edge inside its z span
      wz = wzAt(lo, hi, zr, z - hw) > 0.5 || wzAt(lo, hi, zr, z) > 0.5 || wzAt(lo, hi, zr, z + hw) > 0.5 ? 1 : 0;   // = the face is there (head-on, alongside, reversing: no creeping up it
    } else wz = zz === z ? wzAt(lo, hi, zr, z) : Math.min(wzAt(lo, hi, zr, z), wzAt(lo, hi, zr, zz));   // from the side, no passing through); steps stay lenient: least of centre / footprint
    if (hw > 0 && q.dy > 0 && wz < 1 && !isWall(T, q)) for (let e = -1; e <= 1; e += 2) { const s = e * hw; wz = Math.max(wz, zz === z ? wzAt(lo, hi, zr, z + s) : Math.min(wzAt(lo, hi, zr, z + s), wzAt(lo, hi, zr, zz + s))); }
    off += q.dy * wx * wz;
  }
  return off;
}

/** Depth (m, >= 0) of the edge drop-off under a wheel at z: 0 on the trail, dropH past rim + dropW (smooth lip). Physics lanes
 *  only (renderer slabs stop at the rim): a tyre rolling past the rim loses its ground and falls -- no wall, no clamp. */
export const edgeDrop = (T, z) => (T.dropH || 0) * smooth((Math.abs(z) - (T.rim ?? T.edge + T.bermW + 0.4)) / (T.dropW || 0.3));

/** Centre z of rut-grid lane l. */
export const laneZ = (T, l) => (l + 0.5 - T.nz / 2) * T.lane;

/** Rut depth at vertex i, linear across lane centres at z (d: vertex-major n·nz array). */
export function rutAt(T, d, i, z) {
  const f = z / T.lane + T.nz / 2 - 0.5, l = Math.floor(f), t = f - l, nz = T.nz, b = i * nz;
  const a0 = l >= 0 && l < nz ? d[b + l] : 0, a1 = l + 1 >= 0 && l + 1 < nz ? d[b + l + 1] : 0;
  return a0 + (a1 - a0) * t;
}

/** Mean rut depth under a tyre footprint [z - w/2, z + w/2] at vertex i (lane overlap weighted): what the tyre rests on. */
export function rutUnder(T, d, i, z, w) {
  const L = T.lane, nz = T.nz, h = nz / 2, a = z - w / 2, b = z + w / 2, b0 = i * nz;
  let s = 0;
  for (let l = Math.max(0, Math.floor(a / L + h)), l1 = Math.min(nz - 1, Math.floor(b / L + h)); l <= l1; l++) {
    const lo = (l - h) * L, ov = Math.min(b, lo + L) - Math.max(a, lo);
    if (ov > 0) s += ov * d[b0 + l];
  }
  return s / w;
}
