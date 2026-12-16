// engine/gl-goat.js — Grandpa's Goat (crawler01, look.model 'goat'): the body built in code (Three.js, no GLB), fitted to the
// physics chassis outline (shape.shapes) in side view. Long 2-door boxy hardtop, worn olive. docs/renderer-gl-goat.md.
// Parts are named (GOAT_PARTS) and kept apart so upgrades / damage can toggle them (setPart); every part is merged into 2 draw
// calls (opaque body: one atlas + normal + roughness map, vertex colour x atlas, per-vertex roughness / metal / lamp kind; glass).
// Lamps light from the renderer's own lamp colours (lampM head / stall-dim, tailM tail). Textures are painted on a canvas (none
// headless: vertex colours only). The renderer puts the group in the truck body via swapBody(), so a GLB can replace it later.
import * as THREE from './vendor/three.mjs';

export const GOAT_PARTS = ['body', 'frame', 'fenders', 'bumpers', 'winch', 'sliders', 'rack', 'ladder', 'snorkel', 'mirrors', 'lights', 'glass', 'interior'];
/** Parts that may leave the physics outline in side view (roof gear, snorkel, mirrors, ladder, winch fairlead at the physics mount). */
export const GOAT_ACCESSORIES = ['winch', 'rack', 'ladder', 'snorkel', 'mirrors'];

// material kinds: c = vertex colour (sRGB; x the atlas), r = roughness x atlas, m = metalness, k = lamp (1 head, 2 tail, 3 amber,
// 4 reverse; tail / reverse k +- 0.3 = glow weight 1 + 2.5 x the offset: the reflector cells), g = grunge atlas
const MAT = {
  paint: { c: '#ffffff', r: 1, m: 0 },
  well: { c: '#3a3329', r: 1.35, m: 0, g: 1 }, interior: { c: '#2c2c29', r: 1.3, m: 0, g: 1 }, seat: { c: '#3a3832', r: 1.35, m: 0, g: 1 },
  plastic: { c: '#3a3a36', r: 1.15, m: 0, g: 1 }, steel: { c: '#43464a', r: 0.95, m: 0.45, g: 1 }, frame: { c: '#2c2e30', r: 1.05, m: 0.3, g: 1 },
  rubber: { c: '#222221', r: 1.35, m: 0, g: 1 }, chrome: { c: '#9a9ea2', r: 0.55, m: 0.85, g: 1 }, oxide: { c: '#6e3426', r: 1.0, m: 0.25, g: 1 },
  rope: { c: '#6a6d6f', r: 0.75, m: 0.55, g: 1 }, board: { c: '#5e5238', r: 1.25, m: 0, g: 1 }, mirror: { c: '#7d8a92', r: 0.2, m: 0.9, g: 1 },
  head: { c: '#e6e2d4', r: 0.3, m: 0, g: 1, k: 1 }, tail: { c: '#5a0c08', r: 0.2, m: 0, g: 1, k: 2 }, amber: { c: '#7a4410', r: 0.35, m: 0, g: 1, k: 3 },
  reflector: { c: '#d6d6d0', r: 0.22, m: 0.9, g: 1, k: 1 },
  lens: { c: '#9a9a90', r: 0.25, m: 0.1, g: 1 }, cage: { c: '#55575a', r: 0.75, m: 0.5, g: 1 }, bezel: { c: '#1c1c1b', r: 0.45, m: 0.05, g: 1 },
};
// tail-light lens cells tl0..tl6 (red) / rv0..rv6 (clear reverse): darker -> brighter, glow weight 0.25 -> 1.75
for (let q = 0; q < 7; q++) {
  const t = q / 6, c = (a, b) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
  MAT['tl' + q] = { c: c('#480806', '#8a1a10'), r: 0.16, m: 0.04, g: 1, k: 2 + (q - 3) * 0.1 };
  MAT['rv' + q] = { c: c('#8e8c86', '#dcd8cc'), r: 0.14, m: 0.08, g: 1, k: 4 + (q - 3) * 0.1 };
}

// glass pass kinds: tint (sRGB) + alpha per vertex, bottom -> top of each pane (windows: the ground reflection below, sky above;
// clearer low down, so the seats + cage show through; plain old glass, not a tint: the shader adds the wear); lamp covers:
// clear, glossy, flat
const GLASS = { glass: { c: new THREE.Color('#0c1110'), c1: new THREE.Color('#29322f'), a: 0.48, a1: 0.7 }, lampGlass: { c: new THREE.Color('#e4ecee'), a: 0.16 } };

// ---- atlas layout (px in a 1024 square, canvas y down; a = horizontal coord, b = vertical, metres) --------------------------
const LAY = {
  side: { r: [0, 0, 1024, 410], a: [-2.1, 2.1], b: [1.3, -0.25] }, top: { r: [0, 410, 1024, 614], a: [-2.1, 2.1], b: [-0.7, 0.7] },
  endF: { r: [0, 614, 512, 778], a: [-0.7, 0.7], b: [1.3, -0.25] }, endB: { r: [512, 614, 1024, 778], a: [0.7, -0.7], b: [1.3, -0.25] },
  gSide: { r: [0, 778, 512, 1024], a: [-2.1, 2.1], b: [1.3, -0.25] }, gTop: { r: [512, 778, 768, 1024], a: [-2.1, 2.1], b: [-0.7, 0.7] },
  gEnd: { r: [768, 778, 1024, 1024], a: [-0.7, 0.7], b: [1.3, -0.25] },
};
const PAD = 3;
const PX = (L, a) => L.r[0] + PAD + (a - L.a[0]) / (L.a[1] - L.a[0]) * (L.r[2] - L.r[0] - 2 * PAD);
const PY = (L, b) => L.r[1] + PAD + (b - L.b[0]) / (L.b[1] - L.b[0]) * (L.r[3] - L.r[1] - 2 * PAD);

// ---- 2D helpers -----------------------------------------------------------------------------------------------------------
function clipHalf(poly, a, b) {                                      // keep the part of poly on the LEFT of a -> b
  const out = [], side = p => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
const leftOf = (p, a, b, tol = 0) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]) >= -tol;
function roundCorner(a, c, b, r, n) {                                 // corner c between a and b replaced by an arc of radius r
  const u = [a[0] - c[0], a[1] - c[1]], v = [b[0] - c[0], b[1] - c[1]], lu = Math.hypot(...u), lv = Math.hypot(...v);
  u[0] /= lu; u[1] /= lu; v[0] /= lv; v[1] /= lv;
  const th = Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1]))), t = r / Math.tan(th / 2);
  const p0 = [c[0] + u[0] * t, c[1] + u[1] * t], p1 = [c[0] + v[0] * t, c[1] + v[1] * t], bis = [u[0] + v[0], u[1] + v[1]], lb = Math.hypot(...bis);
  const d = r / Math.sin(th / 2), O = [c[0] + bis[0] / lb * d, c[1] + bis[1] / lb * d];
  let A0 = Math.atan2(p0[1] - O[1], p0[0] - O[0]), A1 = Math.atan2(p1[1] - O[1], p1[0] - O[0]);
  while (A1 - A0 > Math.PI) A1 -= 2 * Math.PI; while (A0 - A1 > Math.PI) A1 += 2 * Math.PI;
  const out = []; for (let i = 0; i <= n; i++) { const A = A0 + (A1 - A0) * i / n; out.push([O[0] + r * Math.cos(A), O[1] + r * Math.sin(A)]); }
  return out;
}
function rrect(x0, y0, x1, y1, r, n = 3, cw = false) {               // rounded rectangle (CCW; cw = hole winding)
  const P = [], c = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= n; i++) { const a = a0 + Math.PI / 2 * i / n; P.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return cw ? P.reverse() : P;
}

/** Physics outline landmarks (chassis frame) from shape.shapes: frame / hood / cab polygons. */
export function goatOutline(shape) {
  const S = k => (shape.shapes.find(s => s.kind === k) || { points: [] }).points;
  const fr = S('frame'), cab = S('cab'), hood = S('hood'), all = shape.shapes.flatMap(s => s.points);
  const yb = Math.min(...fr.map(p => p[1])), roof = Math.max(...cab.map(p => p[1])), tail = Math.min(...all.map(p => p[0]));
  const tip = fr.reduce((m, p) => (p[0] > m[0] ? p : m)), bot = fr.filter(p => Math.abs(p[1] - yb) < 1e-6);
  const frontBot = bot.reduce((m, p) => (p[0] > m[0] ? p : m)), rearBot = bot.reduce((m, p) => (p[0] < m[0] ? p : m));
  const rearTop = fr.filter(p => p[0] < 0).reduce((m, p) => (p[1] > m[1] ? p : m));
  const ws = cab.filter(p => Math.abs(p[1] - roof) < 1e-6).reduce((m, p) => (p[0] > m[0] ? p : m));
  const cowl = cab.reduce((m, p) => (p[0] > m[0] + 1e-6 || (Math.abs(p[0] - m[0]) < 1e-6 && p[1] > m[1]) ? p : m));
  const hoodF = hood.reduce((m, p) => (p[0] + p[1] > m[0] + m[1] ? p : m)), noseB = hood.reduce((m, p) => (p[0] > m[0] + 1e-6 || (Math.abs(p[0] - m[0]) < 1e-6 && p[1] < m[1]) ? p : m));   // nose bottom (front-most, lowest)
  const wsAt = y => cowl[0] + (ws[0] - cowl[0]) * (y - cowl[1]) / (ws[1] - cowl[1]);
  const slantAt = y => frontBot[0] + (tip[0] - frontBot[0]) * (y - frontBot[1]) / (tip[1] - frontBot[1]);
  const rearAt = y => (y >= rearTop[1] ? tail : rearBot[0] + (rearTop[0] - rearBot[0]) * (y - rearBot[1]) / (rearTop[1] - rearBot[1]));
  const ccw = shape.shapes.map(s => { let A = 0; const P = s.points; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; A += p[0] * q[1] - q[0] * p[1]; } return A >= 0 ? P : P.slice().reverse(); });
  const inside = (x, y, tol = 0) => ccw.some(P => { for (let i = 0; i < P.length; i++) if (!leftOf([x, y], P[i], P[(i + 1) % P.length], tol)) return false; return true; });
  return { yb, roof, tail, tip, frontBot, rearBot, rearTop, ws, cowl, hoodF, noseB, wsAt, slantAt, rearAt, inside };
}

/** Arch opening edge for an axle at x0 (rear bottom -> over the top -> front bottom): a rounded trapezoid that holds the tyre
 *  (radius rt) at every hub height y0 .. y1 (full droop .. full bump). */
export function goatArch(x0, ys, rt, y1, n = 8) {
  const yt = y1 + rt + 0.03, rc = 0.15, ht = 0.27, hb = rt + 0.1, out = [];
  const C = [x0 - ht, yt - rc], P = [x0 - hb, ys], dx = C[0] - P[0], dy = C[1] - P[1], d = Math.hypot(dx, dy), L = Math.sqrt(d * d - rc * rc), phi = Math.atan2(dy, dx), al = Math.asin(rc / d);
  const T = [P[0] + L * Math.cos(phi + al), P[1] + L * Math.sin(phi + al)];   // tangent point on the rear (outer) side of the corner circle
  let A0 = Math.atan2(T[1] - C[1], T[0] - C[0]); if (A0 < Math.PI / 2) A0 += 2 * Math.PI;
  const half = [P]; for (let i = 1; i <= 3; i++) half.push([P[0] + (T[0] - P[0]) * i / 3, P[1] + (T[1] - P[1]) * i / 3]);
  for (let i = 1; i <= n; i++) { const A = A0 + (Math.PI / 2 - A0) * i / n; half.push([C[0] + rc * Math.cos(A), C[1] + rc * Math.sin(A)]); }
  const top = []; for (let i = 1; i < 4; i++) { const u = -1 + i / 2; top.push([x0 + u * ht, yt + 0.008 * (1 - u * u)]); }
  out.push(...half, ...top.slice(0, 1), [x0, yt + 0.008], ...top.slice(2));
  for (let i = half.length - 1; i >= 0; i--) out.push([2 * x0 - half[i][0], half[i][1]]);
  return out;
}

/** Smooth normals of a non-indexed mesh within `deg` of each face (numeric position keys: fast enough for a build on the phone). */
function creaseNormals(geo, deg) {
  const P = geo.attributes.position.array, n = P.length / 3, cosT = Math.cos(deg * Math.PI / 180), N = new Float32Array(3 * n), fn = new Float32Array(n);
  for (let t = 0; t < n; t += 3) {
    const a = 3 * t, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2];
    fn[t] = uy * vz - uz * vy; fn[t + 1] = uz * vx - ux * vz; fn[t + 2] = ux * vy - uy * vx;
  }
  const M = new Map(), q = v => Math.round(v * 1e4) + 40000;
  for (let k = 0; k < n; k++) { const key = (q(P[3 * k]) * 80000 + q(P[3 * k + 1])) * 80000 + q(P[3 * k + 2]); const L = M.get(key); if (L) L.push(k); else M.set(key, [k]); }
  for (const L of M.values()) for (const k of L) {
    const t = k - k % 3, ax = fn[t], ay = fn[t + 1], az = fn[t + 2], al = Math.hypot(ax, ay, az) || 1; let sx = 0, sy = 0, sz = 0;
    for (const m of L) { const u = m - m % 3, bx = fn[u], by = fn[u + 1], bz = fn[u + 2], bl = Math.hypot(bx, by, bz) || 1; if (u === t || (ax * bx + ay * by + az * bz) / (al * bl) >= cosT) { sx += bx; sy += by; sz += bz; } }
    const l = Math.hypot(sx, sy, sz) || 1; N[3 * k] = sx / l; N[3 * k + 1] = sy / l; N[3 * k + 2] = sz / l;
  }
  geo.setAttribute('normal', new THREE.BufferAttribute(N, 3));
}

// ---- geometry accumulator -------------------------------------------------------------------------------------------------
const COL = new Map(); const colOf = h => COL.get(h) || COL.set(h, new THREE.Color(h)).get(h);
class Acc {
  constructor(tex, paintHex) { this.tex = tex; this.paint = paintHex; this.parts = new Map(GOAT_PARTS.map(n => [n, { o: [], g: [] }])); }
  /** Add geometry to part `name`: material kind `mat`, or fn(cx, cy, cz, nx, ny, nz) -> kind per triangle. crease (deg) = smooth normals under it. */
  add(name, geo, mat, crease = 0) {
    let g = geo.index ? geo.toNonIndexed() : geo; if (!g.attributes.normal) g.computeVertexNormals();
    if (crease) creaseNormals(g, crease);
    const P = g.attributes.position.array, N = g.attributes.normal.array, part = this.parts.get(name), n = P.length / 9;
    if (mat === 'glass' || mat === 'lampGlass') { part.g.push({ p: P.slice(), n: N.slice(), k: GLASS[mat] }); return; }
    const uv = new Float32Array(n * 6), col = new Float32Array(n * 9), pbr = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const a = 9 * t, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const kind = typeof mat === 'function' ? mat((P[a] + P[a + 3] + P[a + 6]) / 3, (P[a + 1] + P[a + 4] + P[a + 7]) / 3, (P[a + 2] + P[a + 5] + P[a + 8]) / 3, nx, ny, nz) : mat;
      const M = MAT[kind] || MAT.paint, ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      const L = az >= ax && az >= ay ? (M.g ? LAY.gSide : LAY.side) : ay >= ax ? (M.g ? LAY.gTop : LAY.top) : (M.g ? LAY.gEnd : nx > 0 ? LAY.endF : LAY.endB);
      const c = colOf(kind === 'paint' && !this.tex ? this.paint : M.c);
      for (let k = 0; k < 3; k++) {
        const x = P[a + 3 * k], y = P[a + 3 * k + 1], z = P[a + 3 * k + 2];
        const A = L === LAY.side || L === LAY.gSide || L === LAY.top || L === LAY.gTop ? x : z, B = L === LAY.top || L === LAY.gTop ? z : y;
        uv[6 * t + 2 * k] = PX(L, A) / 1024; uv[6 * t + 2 * k + 1] = 1 - PY(L, B) / 1024;
        col[a + 3 * k] = c.r; col[a + 3 * k + 1] = c.g; col[a + 3 * k + 2] = c.b;
        pbr[a + 3 * k] = M.r; pbr[a + 3 * k + 1] = M.m; pbr[a + 3 * k + 2] = M.k || 0;
      }
    }
    part.o.push({ p: P.slice(), n: N.slice(), uv, col, pbr });
  }
}

// primitive geometry helpers (chassis frame)
const extr = (pts, z0, z1, bev = 0, seg = 2, holes = []) => {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))));
  const d = Math.max(1e-3, z1 - z0 - 2 * bev);
  const g = new THREE.ExtrudeGeometry(s, bev > 0 ? { depth: d, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: seg, curveSegments: 1 } : { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 });
  return g.translate(0, 0, bev > 0 ? z0 + bev : z0);
};
const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const UPV = new THREE.Vector3(0, 1, 0);
function cyl(a, b, r, seg = 8, r2 = r, caps = true) {                  // cylinder from point a to b
  const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), n = D.length();
  return new THREE.CylinderGeometry(r2, r, n, seg, 1, !caps).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, D.normalize())).translate(A.x + D.x * n / 2, A.y + D.y * n / 2, A.z + D.z * n / 2);
}
function tubePath(pts, r, seg = 8, per = 6) {                         // bent tube through points (rounded corners)
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal', 0.2);
  return new THREE.TubeGeometry(c, per * (pts.length - 1), r, seg, false);
}
const mirZ = g => g.clone().scale(1, 1, -1);                         // far-side copy (winding fixed by toNonIndexed + flip below)
function both(acc, name, g, mat, crease = 0) {                       // + the far-side mirror (normals mirrored, not re-creased)
  const h = g.index ? g.toNonIndexed() : g; if (!h.attributes.normal) h.computeVertexNormals(); if (crease) creaseNormals(h, crease);
  acc.add(name, h, mat); acc.add(name, flipWinding(mirZ(h)), mat);
}
function flipWinding(g) {
  const h = g.index ? g.toNonIndexed() : g, P = h.attributes.position.array, N = h.attributes.normal && h.attributes.normal.array;
  for (let t = 0; t < P.length; t += 9) for (let k = 0; k < 3; k++) { const i = t + 3 + k, j = t + 6 + k, s = P[i]; P[i] = P[j]; P[j] = s; if (N) { const q = N[i]; N[i] = N[j]; N[j] = q; } }
  return h;
}
/** Seen from inside (a bowl / open tube): winding flipped, normals negated. */
function inward(g) { const h = flipWinding(g), N = h.attributes.normal.array; for (let i = 0; i < N.length; i++) N[i] = -N[i]; return h; }
/** Flat polygon (x-y) as a two-sided-less sheet at z (normal +z), for glass panes. */
const sheet = (pts, z) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])))).translate(0, 0, z);

// ---- the build --------------------------------------------------------------------------------------------------------------
/** The part geometry (Acc), one section per generator step (warm-up slicing); returns { acc, heads }. */
function* goatAccSteps(shape, opts) {
  const lite = !!opts.lite, tex = opts.tex || null, O = goatOutline(shape);
  const r = shape.wheelRadius, h = shape.halfTrack || 0.78, tw = shape.tyreWidth || 0.37, B = Math.max(0.3, h - tw / 2), F = (h - tw / 2 - 0.1) * 0.62;
  const ZO = h + tw * 0.05;                                            // flares: a slim stepped shelf over the inner half of the tread
  const acc = new Acc(tex, opts.paint || '#5f6e3d'), seg = lite ? 5 : 10, bevS = lite ? 1 : 3, arcN = lite ? 4 : 9;
  const { tail, roof, cowl, ws, hoodF, noseB, tip, frontBot, rearBot, rearTop, yb, wsAt, slantAt, rearAt } = O;
  const ys = -0.13, belt = 0.66, gT = B - 0.045;                     // sill, belt line, greenhouse outer face (the beltline step)
  const axles = (shape.axles || [{ x: 1.3, y0: -0.42, y1: -0.06 }, { x: -1.3, y0: -0.42, y1: -0.06 }]).slice().sort((p, q) => p.x - q.x);
  const arches = axles.map(a => goatArch(a.x, ys, r + 0.04, a.y1, arcN));
  const clipO = poly => clipHalf(clipHalf(poly, frontBot, tip), rearTop, rearBot);
  const inArch = (x, y) => axles.some(a => Math.abs(x - a.x) < r + 0.16 && y < a.y1 + r + 0.07);

  // ---- body: a classic 1980s-90s utility. Rear tub (sill, rear arch, door, belt), separate flat-topped front fenders standing
  // proud of a flat bonnet, a flat vertical grille panel (mesh + round heads), a separate upright windscreen frame, a step at the
  // beltline (greenhouse inset), drip rails, exposed hinges, door handles, recessed glass in rubber seals. Side view = the outline.
  const gx = noseB[0], fTop = x => cowl[1] + (hoodF[1] - cowl[1]) * (x - cowl[0]) / (hoodF[0] - cowl[0]);   // grille face x, fender top line
  const xF = cowl[0] + 0.012, xD = cowl[0] - 0.008, fw = 0.16, gp = 0.03, bon = 0.05;   // fender rear edge, door front edge, fender top width, grille panel depth, bonnet drop
  const tubMat = (x, y, z, nx, ny, nz) => {
    if (ny < -0.6) return 'well';                                       // underside
    if (Math.abs(nz) < 0.35 && inArch(x, y) && y < belt - 0.1) return 'well';   // arch tunnels
    if (ny > 0.6 && x < cowl[0] - 0.02 && Math.abs(y - belt) < 0.02 && Math.abs(z) < gT - 0.002) return 'interior';   // floor seen through the glass
    return 'paint';
  };
  // rear tub: sill + arches, the door, up to the belt; cut at the fender's rear edge
  const T0 = [[rearAt(ys) + 0.002, ys], ...arches.flat(), [gx, ys], [gx, belt], [tail + 0.004, belt], [tail + 0.004, rearTop[1]]];
  acc.add('body', extr(clipO(clipHalf(T0, [xF, -9], [xF, 9])), -B, B, 0.022, bevS), tubMat, 40);
  yield;
  // front fenders (wings): flat tops on the outline's hood line, the front arch cut out, standing proud of the bonnet
  const F0 = [[xF - 0.1, ys], ...arches[arches.length - 1], [gx - gp, ys], ...roundCorner([gx - gp, ys], [gx - gp, fTop(gx - gp)], [xF - 0.1, fTop(xF - 0.1)], 0.035, lite ? 2 : 4), [xF - 0.1, fTop(xF - 0.1)]];
  both(acc, 'body', extr(clipO(clipHalf(F0, [xF, 9], [xF, -9])), B - fw, B, 0.014, bevS), tubMat, 40);
  yield;
  // flat bonnet between the wings (top `bon` below them), cowl panel behind it (under the windscreen frame)
  const bz = B - fw - 0.006;
  acc.add('body', extr([[xF + 0.016, fTop(xF) - bon - 0.045], [gx - gp - 0.006, fTop(gx) - bon - 0.045], ...roundCorner([gx - gp - 0.006, fTop(gx) - bon - 0.045], [gx - gp - 0.006, fTop(gx) - bon], [xF + 0.016, fTop(xF) - bon], 0.012, 2), [xF + 0.016, fTop(xF) - bon]], -bz, bz, 0.01, bevS), 'paint', 40);
  acc.add('body', box(cowl[0] - 0.07, xF + 0.03, belt - 0.06, cowl[1] - 0.002, -bz, bz), 'paint');
  acc.add('body', box(xF, gx - gp, fTop(xF) - bon - 0.3, fTop(xF) - bon - 0.04, -bz, bz), 'well');   // engine bay (dark, under the bonnet)
  yield;
  // grille panel: flat, vertical, full width; mesh opening + 2 round headlight holes (mesh = the atlas front grille)
  const gy0 = noseB[1] + 0.03, gy1 = hoodF[1] - 0.06, gzz = B * 0.48, hy = (gy0 + gy1) / 2 + 0.005, hz = B - 0.13, hr = 0.088;
  { const sh = new THREE.Shape(rrect(-B + 0.004, noseB[1] - 0.03, B - 0.004, hoodF[1] - 0.006, 0.025, lite ? 2 : 3).map(p => new THREE.Vector2(p[0], p[1])));
    sh.holes.push(new THREE.Path(rrect(-gzz, gy0, gzz, gy1, 0.02, 2, true).map(p => new THREE.Vector2(p[0], p[1]))));
    for (const s of [-1, 1]) { const c = []; for (let i = lite ? 11 : 19; i >= 0; i--) { const a = i / (lite ? 12 : 20) * Math.PI * 2; c.push(new THREE.Vector2(s * hz + Math.cos(a) * (hr + 0.006), hy + Math.sin(a) * (hr + 0.006))); } sh.holes.push(new THREE.Path(c)); }
    acc.add('body', new THREE.ExtrudeGeometry(sh, { depth: gp, bevelEnabled: false, curveSegments: 1 }).rotateY(Math.PI / 2).translate(gx - gp, 0, 0), 'paint'); }
  acc.add('body', box(gx - gp - 0.012, gx - gp + 0.004, gy0 - 0.01, gy1 + 0.01, -gzz - 0.01, gzz + 0.01), 'paint');   // mesh (atlas grille) set back in the opening
  yield;
  // greenhouse: side panels (inset = the beltline step) with recessed, rubber-sealed windows; roof with drip rails
  const yW0 = 0.715, yW1 = 1.085, gb = belt - 0.005, gtop = roof - 0.04, fd = 0.055;   // fd: windscreen frame depth (side view = the A pillar)
  const nWs = (() => { const dx = ws[0] - cowl[0], dy = ws[1] - cowl[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; })();   // windscreen outward normal
  const off = (p, d) => [p[0] - nWs[0] * d, p[1] - nWs[1] * d], fAt = y => wsAt(y) - fd / Math.abs(nWs[0]);
  const side = [[tail + 0.004, gb], [fAt(gb) + 0.004, gb], [fAt(gtop) + 0.004, gtop], [tail + 0.004, gtop]];
  const bPil = -0.40;                                                  // door rear edge (B pillar)
  const doorWin = i => { const q = [[bPil + 0.08 + i, yW0 + i], [fAt(yW0 + i) - 0.06 - i, yW0 + i], [fAt(yW1 - i) - 0.06 - i, yW1 - i], [bPil + 0.08 + i, yW1 - i]];
    return [...roundCorner(q[3], q[0], q[1], 0.03, 2), ...roundCorner(q[0], q[1], q[2], 0.02, 2), ...roundCorner(q[1], q[2], q[3], 0.02, 2), ...roundCorner(q[2], q[3], q[0], 0.03, 2)]; };
  const qWin = i => rrect(tail + 0.2 + i, yW0 + i, bPil - 0.1 - i, yW1 - i, 0.05 - i, lite ? 2 : 3);
  const dw = doorWin(0), seal = 0.013;
  both(acc, 'body', extr(side, gT - 0.022, gT, 0, 1, [dw.slice().reverse(), qWin(0).slice().reverse()]), 'paint');
  for (const W of [doorWin, qWin]) both(acc, 'body', extr(W(0), gT - 0.02, gT - 0.007, 0, 1, [W(seal).slice().reverse()]), 'rubber');   // rubber seals, set in
  const roofP = [[tail + 0.004, gtop - 0.006], [wsAt(gtop - 0.006), gtop - 0.006], ...roundCorner([wsAt(gtop - 0.006), gtop - 0.006], ws, [tail, roof], 0.012, 2), ...roundCorner([ws[0] - 0.1, roof], [tail + 0.004, roof], [tail + 0.004, gtop - 0.006], 0.03, lite ? 2 : 4)];
  acc.add('body', extr(roofP, -gT, gT, 0.012, bevS), (x, y, z, nx, ny) => (ny < -0.6 ? 'interior' : 'paint'), 40);
  both(acc, 'body', box(tail + 0.02, fAt(gtop) - 0.01, gtop - 0.006, gtop + 0.008, gT - 0.004, gT + 0.014), 'paint');   // drip rail
  both(acc, 'body', box(tail + 0.006, xF - 0.004, belt - 0.009, belt + 0.006, B - fw * 0.4, B + 0.002), 'paint', 30);   // belt capping (the step)
  yield;
  // windscreen: a separate upright frame on the cowl (posts, header, bottom rail), glass set back in a rubber seal, 2 wipers
  { const wsBot = [wsAt(fTop(cowl[0])), fTop(cowl[0])], dx = ws[0] - wsBot[0], dy = roof - wsBot[1], Lw = Math.hypot(dx, dy);
    const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx / Lw, dy / Lw, 0), new THREE.Vector3(-nWs[0], -nWs[1], 0)).setPosition(wsBot[0], wsBot[1], 0);
    const W = g => g.applyMatrix4(M), zo = gT + 0.006, zi = gT - 0.06, rb = 0.06;   // local: x = truck z, y = up the screen, z = inward
    for (const s of [-1, 1]) acc.add('body', W(box(s > 0 ? zi : -zo, s > 0 ? zo : -zi, 0, Lw, 0, fd)), 'paint', 30);
    acc.add('body', W(box(-zo, zo, Lw - rb, Lw, 0, fd)), 'paint', 30); acc.add('body', W(box(-zo, zo, 0, rb, 0, fd)), 'paint', 30);
    acc.add('body', W(extr(rrect(-zi, rb, zi, Lw - rb, 0.02, 2), 0.018, 0.03, 0, 1, [rrect(-zi + seal, rb + seal, zi - seal, Lw - rb - seal, 0.012, 2, true)])), 'rubber');
    acc.add('glass', W(sheet(rrect(-zi + seal, rb + seal, zi - seal, Lw - rb - seal, 0.012, 2), 0.026)), 'glass');
    for (const [a, b] of [[-0.44, -0.08], [0.02, 0.38]]) { acc.add('body', W(box(a, b, rb + 0.01, rb + 0.018, 0.013, 0.021)), 'rubber'); acc.add('body', W(box(b - 0.01, b, rb - 0.004, rb + 0.016, 0.008, 0.02)), 'frame'); }
    for (const s of [-1, 1]) acc.add('body', W(cyl([s * 0.34 - 0.03, 0.004, 0.004], [s * 0.34 + 0.03, 0.004, 0.004], 0.011, 8)), 'steel');   // frame hinges at the cowl (outside)
  }
  yield;
  // rear panel (z-y shape extruded along -x) with the rear window (sealed, set in)
  const rwR = i => rrect(-0.43 + i, 0.74 + i, 0.43 - i, 1.07 - i, 0.05 - i, lite ? 2 : 3), rw = rwR(0).reverse();
  const rs = new THREE.Shape([[-gT, gb], [gT, gb], [gT, gtop], [-gT, gtop]].map(p => new THREE.Vector2(...p))); rs.holes.push(new THREE.Path(rw.map(p => new THREE.Vector2(...p))));
  const rpG = new THREE.ExtrudeGeometry(rs, { depth: 0.022, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(tail + 0.026, 0, 0);
  acc.add('body', rpG, 'paint');
  acc.add('body', extr(rwR(0), 0, 0.013, 0, 1, [rwR(seal).reverse()]).rotateY(-Math.PI / 2).translate(tail + 0.023, 0, 0), 'rubber');

  yield;
  // door + tailgate hardware: exposed hinges (strap, knuckle, body leaf), pull handles + lock barrels (<= 5 mm proud of the body side)
  for (const yh of [0.1, 0.47]) {
    both(acc, 'body', box(xD - 0.13, xD - 0.003, yh, yh + 0.046, B - 0.001, B + 0.004), 'steel');
    both(acc, 'body', box(xD + 0.006, xD + 0.05, yh + 0.006, yh + 0.04, B - 0.001, B + 0.004), 'steel');
    both(acc, 'body', cyl([xD + 0.002, yh - 0.008, B - 0.0025], [xD + 0.002, yh + 0.054, B - 0.0025], 0.0065, 8), 'steel');
  }
  for (const yh of [0.34, 0.57]) {                                     // tailgate hinges (far side, on the flat tail face above the frame, inboard of the tail light)
    acc.add('body', box(tail - 0.001, tail + 0.006, yh, yh + 0.046, -B + 0.16, -B + 0.28), 'steel');
    acc.add('body', cyl([tail + 0.0, yh - 0.008, -B + 0.16], [tail + 0.0, yh + 0.054, -B + 0.16], 0.0065, 8), 'steel');
  }
  both(acc, 'body', box(bPil + 0.08, bPil + 0.2, 0.502, 0.542, B - 0.001, B + 0.002), 'plastic');
  both(acc, 'body', cyl([bPil + 0.096, 0.522, B - 0.0005], [bPil + 0.184, 0.522, B - 0.0005], 0.0045, 6), 'chrome');
  both(acc, 'body', cyl([bPil + 0.235, 0.522, B - 0.002], [bPil + 0.235, 0.522, B + 0.004], 0.009, 8), 'chrome');
  acc.add('body', box(tail - 0.004, tail + 0.006, 0.49, 0.53, 0.18, 0.3), 'plastic');                                     // tailgate handle

  yield;
  // wheel-well liners: the arch openings closed inboard (dark), clipped to the outline
  for (const A of arches) both(acc, 'frame', extr(clipO([...A, [A.at(-1)[0], yb], [A[0][0], yb]]), B - 0.075, B - 0.062), 'well');

  // frame: rails, kick-up to the bumper, cross-members, skid, tail pipe
  const xr0 = rearBot[0], xr1 = frontBot[0];
  both(acc, 'frame', box(xr0, xr1, yb, yb + 0.16, F - 0.035, F + 0.035), 'frame');
  const ku = [[xr1, yb], [slantAt(-0.045) - 0.004, -0.045], [slantAt(-0.045) - 0.03, 0.03], [xr1, yb + 0.16]];
  both(acc, 'frame', extr(ku, F - 0.035, F + 0.035), 'frame');
  for (const x of [-1.85, -0.7, 0.7, 1.55]) acc.add('frame', box(x - 0.04, x + 0.04, yb + 0.03, yb + 0.13, -F, F), 'frame');
  acc.add('frame', extr([[xr1 - 0.1, yb + 0.004], [slantAt(-0.05) - 0.004, -0.05], [slantAt(-0.05) - 0.02, -0.03], [xr1 - 0.1, yb + 0.03]], -F - 0.03, F + 0.03), 'steel');
  acc.add('frame', cyl([-1.5, yb + 0.07, B * 0.6], [rearAt(yb + 0.07) + 0.015, yb + 0.07, B * 0.6], 0.03, seg), 'steel');

  yield;
  // flares (part 'fenders'): a classic stepped flare swept round every arch: a flange bolted flat on the body side, a step out,
  // a thin flat shelf over the tread, a slim lip; clipped to the outline. Section (s = out from the arch edge, z):
  const sec = [[-0.006, B - 0.01], [0.072, B - 0.01], [0.072, B + 0.01], [0.042, B + 0.012], [0.036, ZO - 0.004], [0.03, ZO], [-0.006, ZO]];
  for (const A of arches) {
    yield;
    const pts = A.filter((p, i) => { const q = norm2(A, i); return O.inside(p[0] + q[0] * 0.072, p[1] + q[1] * 0.072, 0.012) && O.inside(p[0], p[1], 0.012); });
    both(acc, 'fenders', sweep(pts, sec), 'plastic', 35);
    if (!lite) for (let i = 1; i < pts.length - 1; i += 2) { const q = norm2(pts, i), p = pts[i]; both(acc, 'fenders', cyl([p[0] + q[0] * 0.058, p[1] + q[1] * 0.058, B + 0.006], [p[0] + q[0] * 0.058, p[1] + q[1] * 0.058, B + 0.016], 0.008, 6), 'chrome'); }
  }

  yield;
  // bumpers: front flat steel bar (wings to the frame's top-front corner) + dark under-plate + a low centre beam (the winch sits in
  // the gap), rear bar + hitch, D-rings
  const frP = (shape.shapes.find(s => s.kind === 'frame') || { points: [] }).points, fyT = Math.max(...frP.map(p => p[1]));
  const frTF = frP.filter(p => Math.abs(p[1] - fyT) < 1e-6).reduce((m, p) => (p[0] > m[0] ? p : m), [-9, fyT]);   // frame top-front corner
  const fbar = [[1.86, 0.07], [slantAt(0.07) - 0.003, 0.07], [tip[0] - 0.003, tip[1]], [frTF[0] - 0.003, frTF[1] - 0.003], [1.86, frTF[1] - 0.003]];   // flat steel bar
  both(acc, 'bumpers', extr(fbar, 0.3, B, 0.01, 1), 'steel', 40);
  both(acc, 'bumpers', extr([[1.84, -0.04], [slantAt(-0.04) - 0.004, -0.04], [slantAt(0.075) - 0.006, 0.075], [1.84, 0.075]], 0.32, B - 0.05), 'frame');   // under-plate
  acc.add('bumpers', extr([[1.84, -0.04], [slantAt(-0.04) - 0.003, -0.04], [slantAt(0.045) - 0.003, 0.045], [1.84, 0.045]], -0.3, 0.3, 0.01, 1), 'steel', 40);
  const rb = [[rearAt(-0.12) + 0.003, -0.12], [-1.8, -0.12], [-1.8, 0.12], [rearAt(0.12) + 0.003, 0.12]];
  acc.add('bumpers', extr(rb, -B, B, 0.012, 1), 'steel', 40);
  acc.add('bumpers', box(rearAt(-0.03) + 0.004, -1.78, -0.075, 0.0, -0.045, 0.045), 'steel');
  const ring = (x, y, z, axis) => { const g = new THREE.TorusGeometry(0.036, 0.011, 6, lite ? 8 : 14); if (axis === 'x') g.rotateY(Math.PI / 2); return g.translate(x, y, z); };
  for (const s of [-1, 1]) {
    acc.add('bumpers', box(tip[0] - 0.05, tip[0] - 0.004, 0.105, 0.17, s * 0.45 - 0.012, s * 0.45 + 0.012), 'steel');
    acc.add('bumpers', ring(tip[0] - 0.012, 0.115, s * 0.45, 'x'), 'oxide');
    acc.add('bumpers', ring(rearAt(0.0) - 0.004, 0.0, s * 0.42, 'x'), 'oxide');
  }

  yield;
  // winch: drum (rope wraps) between the wings, motor + gearbox ends, tie bars, fairlead at the physics winch mount, rope drum -> fairlead
  const wm = shape.winchMount || [tip[0], tip[1] - 0.03], dR = 0.056, dc = [wm[0] - 0.1, wm[1] + dR + 0.006];
  acc.add('winch', cyl([dc[0], dc[1], -0.13], [dc[0], dc[1], 0.13], dR + 0.008, seg), 'rope');
  for (const s of [-1, 1]) acc.add('winch', cyl([dc[0], dc[1], s * 0.13], [dc[0], dc[1], s * 0.15], dR + 0.03, seg), 'steel');
  acc.add('winch', cyl([dc[0], dc[1], 0.15], [dc[0], dc[1], 0.29], 0.07, seg), 'steel');
  acc.add('winch', box(dc[0] - 0.065, dc[0] + 0.065, dc[1] - 0.07, dc[1] + 0.07, -0.29, -0.15), 'steel');
  for (const dx of [-0.045, 0.045]) acc.add('winch', cyl([dc[0] + dx, dc[1] + 0.07, -0.29], [dc[0] + dx, dc[1] + 0.07, 0.29], 0.009, 6), 'steel');
  acc.add('winch', box(wm[0] - 0.022, wm[0] - 0.004, wm[1] - 0.04, wm[1] + 0.045, -0.11, 0.11), 'steel');
  acc.add('winch', cyl([dc[0], dc[1] - dR - 0.004, 0], [wm[0], wm[1], 0], 0.007, 6), 'rope');
  acc.add('winch', cyl([wm[0] - 0.004, wm[1] - 0.012, 0], [wm[0] + 0.01, wm[1] - 0.03, 0], 0.012, 6), 'steel');   // hook stub

  yield;
  // rock sliders: rail along the rocker (outer face flush with the body side), struts to the frame
  const sx0 = axles[0].x + r + 0.12, sx1 = axles[1].x - r - 0.12, sy = yb + 0.035, sz = B - 0.035;
  both(acc, 'sliders', cyl([sx0, sy, sz], [sx1, sy, sz], 0.035, seg), 'steel');
  for (const x of [sx0 + 0.08, 0, sx1 - 0.08]) both(acc, 'sliders', box(x - 0.03, x + 0.03, sy - 0.025, sy + 0.025, F, sz), 'steel');
  both(acc, 'sliders', box(sx0, sx1, sy + 0.02, ys + 0.02, sz - 0.07, sz + 0.012), 'steel');

  yield;
  // headlights: classic round sealed beams in the grille panel: bucket, chrome reflector bowl + bulb (lit: k 1), a domed clear
  // glass cover (glass pass) in a chrome bezel ring standing 1.5 cm proud (<= 2 cm: side-view fit); amber parkers under them.
  // The lenses face +x: this 2.5D view (from behind-right) shows the front only past ~41° of right yaw, the proud bezel + dome
  // rim from ~20°; the renderer's glows follow the same facing (no light through the body).
  for (const s of [-1, 1]) {
    const z = s * hz, hn = lite ? 12 : 24;
    acc.add('lights', cyl([gx - gp - 0.05, hy, z], [gx - 0.03, hy, z], hr + 0.004, hn), 'steel');                            // bucket (in the hole)
    acc.add('lights', inward(cyl([gx - 0.045, hy, z], [gx + 0.001, hy, z], 0.028, hn, hr, false)), 'reflector');            // reflector bowl (seen from inside)
    acc.add('lights', new THREE.SphereGeometry(0.016, lite ? 6 : 10, lite ? 4 : 6).translate(gx - 0.03, hy, z), 'head');   // bulb
    acc.add('lights', new THREE.TorusGeometry(hr + 0.002, 0.011, 6, hn).rotateY(Math.PI / 2).translate(gx + 0.004, hy, z), 'chrome');   // bezel ring
    acc.add('lights', new THREE.SphereGeometry(0.3, hn, 3, 0, Math.PI * 2, 0, Math.asin(hr / 0.3)).rotateZ(-Math.PI / 2).translate(gx + 0.016 - 0.3, hy, z), 'lampGlass');   // domed cover
    acc.add('lights', box(gx - 0.004, gx + 0.006, gy0 - 0.005, gy0 + 0.035, z - 0.04, z + 0.04), 'amber');
    acc.add('lights', box(gx - 0.002, gx + 0.003, gy0 - 0.011, gy0 + 0.041, z - 0.046, z + 0.046), 'chrome');
  }
  // tail lights (classic utility clusters): a tall rounded-rect housing on each rear corner of the tail face, 1.9 cm proud
  // (side-view fit <= 2 cm, outer edge flush with the body side), a dark glossy bezel frame on its face, and the lens 1 cm inside
  // the bezel: red tail / brake on top (70 %, k 2: lamps on + brake brightening), clear reverse below (k 4: lit in R only), split
  // by a housing bar. Each lens = an inner reflector grid: fine vertical ridges (sawtooth, ~1.1 cm pitch, 2 mm deep) in cells,
  // each cell its own glow weight (brighter at the lens centre + cell jitter: the red glows from inside at night), glossy (low
  // roughness: the ridges break the sun into streaks). All in the lights part: no extra draw call.
  const tw2 = 0.066, ty0 = 0.3, ty1 = 0.585, tz = B - 0.003 - tw2, xT = tail - 0.019, xH = tail - 0.013, xL = tail - 0.009;
  const zyPlate = (outer, holes, x0, x1) => { const sh = new THREE.Shape(outer.map(p => new THREE.Vector2(...p))); for (const h of holes) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(...p))));
    return new THREE.ExtrudeGeometry(sh, { depth: x1 - x0, bevelEnabled: false, curveSegments: 1 }).rotateY(-Math.PI / 2).translate(x1, 0, 0); };
  const cn = lite ? 2 : 4, li = 0.016, lz = tw2 - li, yS = ty0 + li + (ty1 - ty0 - 2 * li) * 0.3;   // lens opening (inside the bezel lip), red / clear split
  const lensGrid = (z, y0, y1, nc, nr, pre) => {                       // ridged lens surface facing -x at xL (crests 2 mm further out)
    const pos = [], z0 = z - lz, dz = 2 * lz / nc, dy = (y1 - y0) / nr, d = 0.002;
    for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) {
      const za = z0 + i * dz, zm = za + dz / 2, zb = za + dz, ya = y0 + j * dy, yb = ya + dy;
      for (const [p, q] of [[[xL, za], [xL - d, zm]], [[xL - d, zm], [xL, zb]]]) pos.push(p[0], ya, p[1], q[0], ya, q[1], q[0], yb, q[1], p[0], ya, p[1], q[0], yb, q[1], p[0], yb, p[1]);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const yc = (y0 + y1) / 2, hh = (y1 - y0) / 2;
    return [g, (cx, cy, cz, nx, ny, nz) => {                           // per-cell glow: centre bright, edges dim, cell jitter, ridge side
      const i = Math.floor((cz - z0) / dz), j = Math.floor((cy - y0) / dy), r2 = ((cz - z) / lz) ** 2 + ((cy - yc) / hh) ** 2;
      const h = Math.sin(i * 12.9898 + j * 78.233 + (z > 0 ? 3.1 : 0)) * 43758.5453, jit = (h - Math.floor(h)) - 0.5;
      return pre + Math.max(0, Math.min(6, Math.round(5.2 - 3.4 * r2 + jit * 1.6 + (nz > 0 ? 0.5 : -0.5))));
    }];
  };
  for (const s of [-1, 1]) {
    const z = s * tz, zo = [z - tw2, z + tw2], hR = rrect(z - lz, yS + 0.004, z + lz, ty1 - li, 0.01, cn, true), hC = rrect(z - lz, ty0 + li, z + lz, yS - 0.004, 0.008, cn, true);
    acc.add('lights', zyPlate(rrect(zo[0], ty0, zo[1], ty1, 0.024, cn + 1), [hR, hC], xH, tail + 0.004), 'plastic');              // housing (two openings, the split bar)
    acc.add('lights', zyPlate(rrect(zo[0] - 0.002, ty0 - 0.002, zo[1] + 0.002, ty1 + 0.002, 0.026, cn + 1),                        // bezel frame (lip over the openings)
      [rrect(z - lz + 0.003, ty0 + li + 0.003, z + lz - 0.003, ty1 - li - 0.003, 0.012, cn, true)], xT, xH), 'bezel');
    acc.add('lights', box(xH - 0.0015, xL, yS - 0.004, yS + 0.004, z - lz, z + lz), 'bezel');                                                // split bar face (recess depth)
    for (const [y0, y1, nr, pre] of [[yS + 0.004, ty1 - li, lite ? 3 : 7, 'tl'], [ty0 + li, yS - 0.004, lite ? 1 : 2, 'rv']]) {
      const [g, kind] = lensGrid(z, y0, y1, lite ? 5 : 9, nr, pre); acc.add('lights', g, kind);
    }
  }

  yield;
  // mirrors (door front-top corner, inside the outline in side view), snorkel (near side, up the A pillar)
  const mx = wsAt(0.78) - 0.12;
  for (const s of [-1, 1]) {
    acc.add('mirrors', cyl([mx, 0.72, s * (B - 0.01)], [mx, 0.81, s * (B + 0.1)], 0.012, 6), 'plastic');
    acc.add('mirrors', extr([[mx - 0.05, 0.76], [mx + 0.02, 0.76], [mx + 0.03, 0.9], [mx - 0.05, 0.9]], s > 0 ? B + 0.07 : -B - 0.19, s > 0 ? B + 0.19 : -B - 0.07, 0.012, 1), 'plastic', 40);
    acc.add('mirrors', box(mx - 0.058, mx - 0.05, 0.77, 0.89, s > 0 ? B + 0.08 : -B - 0.18, s > 0 ? B + 0.18 : -B - 0.08), 'mirror');
  }
  const zS = B + 0.05, sn = [[cowl[0] + 0.2, 0.6, zS - 0.012], [cowl[0] + 0.1, 0.66, zS], [wsAt(0.8) + 0.07, 0.8, zS], [wsAt(1.0) + 0.07, 1.0, zS], [wsAt(1.17) + 0.07, 1.17, zS]];
  acc.add('snorkel', tubePath(sn, 0.042, seg, lite ? 3 : 6), 'plastic');
  acc.add('snorkel', box(sn[0][0] - 0.06, sn[0][0] + 0.06, 0.59, 0.665, B - 0.003, B + 0.012), 'plastic');
  acc.add('snorkel', extr([[sn[4][0] - 0.06, 1.16], [sn[4][0] + 0.1, 1.17], [sn[4][0] + 0.12, 1.28], [sn[4][0] - 0.04, 1.29]], zS - 0.055, zS + 0.055, 0.02, bevS), 'plastic', 50);

  yield;
  // roof rack: feet, base + upper frame, cross bars, front hoop; cargo (hi-lift jack, 2 recovery boards); 2 lamp pods
  // the rack top = the physics collision strip (shape.collide kind 'rack'): upside down the truck rests on it
  const rk = (shape.collide || []).find(c => c.kind === 'rack'), rkX = rk ? rk.points.map(p => p[0]) : [tail + 0.1, ws[0] - 0.08], rkY = rk ? Math.max(...rk.points.map(p => p[1])) : roof + 0.188;
  const tr = 0.018, rz = gT - 0.06, rx0 = Math.min(...rkX), rx1 = Math.max(...rkX) + 0.02, y0 = roof + 0.06, y1 = rkY - tr;
  for (const x of [rx0 + 0.15, (rx0 + rx1) / 2, rx1 - 0.08]) for (const s of [-1, 1]) acc.add('rack', box(x - 0.035, x + 0.035, roof - 0.005, y0, s * rz - 0.03, s * rz + 0.03), 'steel');
  for (const s of [-1, 1]) {
    acc.add('rack', tubePath([[rx0, y1, s * rz], [rx0, y0, s * rz], [rx1, y0, s * rz], [rx1 + 0.08, y0 + 0.06, s * rz], [rx1 - 0.02, y1, s * rz]], tr, seg, 4), 'steel');
    acc.add('rack', cyl([rx0, y1, s * rz], [rx1 - 0.02, y1, s * rz], tr, seg), 'steel');
    for (let x = rx0 + 0.35; x < rx1 - 0.1; x += 0.35) acc.add('rack', cyl([x, y0, s * rz], [x, y1, s * rz], 0.012, seg), 'steel');
  }
  for (let x = rx0; x <= rx1 + 1e-6; x += (rx1 - rx0) / 7) acc.add('rack', cyl([x, y0, -rz], [x, y0, rz], 0.013, seg), 'steel');
  for (const x of [rx0, rx1 - 0.02]) acc.add('rack', cyl([x, y1, -rz], [x, y1, rz], tr, seg), 'steel');
  acc.add('rack', box(-1.5, -0.25, y0 + 0.015, y0 + 0.045, 0.27, 0.32), 'steel');                   // hi-lift jack
  acc.add('rack', box(-0.75, -0.55, y0 + 0.015, y0 + 0.09, 0.25, 0.34), 'steel');
  acc.add('rack', cyl([-0.65, y0 + 0.09, 0.3], [-1.25, y0 + 0.07, 0.3], 0.011, 6), 'steel');
  for (let i = 0; i < 2; i++) acc.add('rack', extr([[-1.55, y0 + 0.014 + i * 0.026], [-0.45, y0 + 0.014 + i * 0.026], [-0.45, y0 + 0.036 + i * 0.026], [-1.55, y0 + 0.036 + i * 0.026]], -0.47, -0.08, 0.006, 1), 'board', 40);
  for (const s of [-1, 1]) {
    const c = [rx1 - 0.02, rkY - 0.066, s * (rz - 0.04)];                   // pods hang off the front bar, tops at the rack top
    acc.add('rack', cyl([c[0] - 0.05, c[1], c[2]], [c[0] + 0.03, c[1], c[2]], 0.05, lite ? 10 : 16, 0.065), 'steel');
    acc.add('rack', cyl([c[0] + 0.03, c[1], c[2]], [c[0] + 0.036, c[1], c[2]], 0.058, lite ? 10 : 16), 'lens');
    acc.add('rack', box(c[0] - 0.03, c[0], c[1], y1, c[2] - 0.015, c[2] + 0.015), 'steel');
  }

  yield;
  // ladder on the tail: rails from the rear bumper up into the rack, rungs, standoffs
  const lx = tail - 0.02;
  for (const s of [-1, 1]) {
    acc.add('ladder', tubePath([[lx, 0.125, s * 0.25], [lx, y0 - 0.06, s * 0.25], [lx + 0.02, y0, s * 0.25], [rx0 + 0.08, y0, s * 0.25]], 0.017, seg, 4), 'steel');
    for (const y of [0.62, 1.02]) acc.add('ladder', box(lx, tail + 0.03, y - 0.015, y + 0.015, s * 0.25 - 0.012, s * 0.25 + 0.012), 'steel');
  }
  for (let y = 0.32; y < y0 - 0.12; y += 0.21) acc.add('ladder', cyl([lx, y, -0.25], [lx, y, 0.25], 0.012, seg), 'steel');

  yield;
  // interior hint: dash, wheel, seats, rear bench, roll cage (hoops, roof bars, the diagonal seen through the quarter glass)
  acc.add('interior', extr([[cowl[0] - 0.28, belt], [cowl[0] - 0.03, belt], [wsAt(belt + 0.12) - 0.04, belt + 0.12], [cowl[0] - 0.28, belt + 0.12]], -gT + 0.03, gT - 0.03), 'interior');
  if (!lite) { const sw = new THREE.TorusGeometry(0.16, 0.016, 6, 18).rotateY(Math.PI / 2).rotateZ(-0.45).translate(cowl[0] - 0.33, belt + 0.22, -0.3); acc.add('interior', sw, 'rubber'); }
  for (const s of [-1, 1]) {
    const z = s * 0.29;
    acc.add('interior', box(-0.33, 0.12, belt, belt + 0.1, z - 0.2, z + 0.2), 'seat');
    acc.add('interior', extr([[-0.36, belt], [-0.26, belt], [-0.2, belt + 0.36], [-0.3, belt + 0.36]], z - 0.19, z + 0.19, lite ? 0 : 0.02, 1), 'seat', 40);
    acc.add('interior', box(-0.29, -0.21, belt + 0.38, belt + 0.47, z - 0.11, z + 0.11), 'seat');
  }
  acc.add('interior', extr([[-1.35, belt], [-1.25, belt], [-1.2, belt + 0.3], [-1.3, belt + 0.3]], -gT + 0.08, gT - 0.08, lite ? 0 : 0.02, 1), 'seat', 40);
  const cz = gT - 0.06, cy = gtop - 0.05, cg = 0.022, hx = bPil - 0.06;
  for (const s of [-1, 1]) {
    acc.add('interior', cyl([hx, belt, s * cz], [hx, cy, s * cz], cg, seg), 'cage');
    acc.add('interior', cyl([tail + 0.12, belt, s * cz], [tail + 0.12, cy, s * cz], cg, seg), 'cage');
    acc.add('interior', cyl([tail + 0.12, cy, s * cz], [wsAt(cy) - 0.06, cy, s * cz], cg, seg), 'cage');
    acc.add('interior', cyl([wsAt(cy) - 0.06, cy, s * cz], [wsAt(belt + 0.05) - 0.06, belt + 0.05, s * cz], cg, seg), 'cage');
  }
  acc.add('interior', cyl([hx, cy, -cz], [hx, cy, cz], cg, seg), 'cage');
  acc.add('interior', cyl([tail + 0.12, cy, -cz], [tail + 0.12, cy, cz], cg, seg), 'cage');
  acc.add('interior', cyl([hx, cy, cz], [tail + 0.12, belt + 0.06, cz], cg, seg), 'cage');
  acc.add('interior', cyl([hx, cy, -cz], [tail + 0.12, belt + 0.06, -cz], cg, seg), 'cage');

  yield;
  // glass: recessed in the seals (side panes 1.6 cm in from the greenhouse face, rear 2 cm), far side first (sorted at merge); windscreen above
  for (const s of [1, -1]) for (const W of [doorWin, qWin]) acc.add('glass', sheet(W(seal), s * (gT - 0.016)), 'glass');
  acc.add('glass', new THREE.ShapeGeometry(new THREE.Shape(rwR(seal).map(p => new THREE.Vector2(...p)))).rotateY(-Math.PI / 2).translate(tail + 0.024, 0, 0), 'glass');

  return { acc, heads: [1, -1].map(s => [gx + 0.016, hy, s * hz]), tails: [1, -1].map(s => [xL - 0.002, (yS + ty1 - li) / 2, s * tz]) };   // lens centres (renderer beams / glows)
}
// built part geometry per (shape, lite, textured, paint): the build is sliced (goatSteps: one section per step, the warm-up drains
// it between frames) and cached, so a rig swap / tier switch / second renderer only re-merges (assemble)
const GEO = new Map();
const geoKey = (shape, o) => JSON.stringify([shape.shapes, shape.collide || null, shape.axles || null, shape.wheelRadius, shape.halfTrack, shape.tyreWidth, shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Goat part geometry one section per step; returns { acc, heads }. */
export function* goatSteps(shape, opts = {}) {
  const k = geoKey(shape, opts);
  if (!GEO.has(k)) { const it = goatAccSteps(shape, opts); let r; while (!(r = it.next()).done) yield; GEO.set(k, r.value); }
  return GEO.get(k);
}
/** Build the Goat body for a physics shape. opts: { lite, tex (goatTextures() or null), lampM, tailM, revC (reverse lens colour), paint (hex) }.
 *  Returns { group, parts (Map name -> on), setPart(name, on), tris, materials: { body, glass }, heads }. */
export function buildGoat(shape, opts = {}) {
  const it = goatSteps(shape, opts); let r; while (!(r = it.next()).done);
  const G = assemble(r.value.acc, opts.tex || null, opts, !!opts.lite); G.heads = r.value.heads; G.tails = r.value.tails; return G;
}

function norm2(A, i) {                                                 // outward (left) normal of a CW-over-the-top arch polyline at i
  const a = A[Math.max(0, i - 1)], b = A[Math.min(A.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}
function sweep(pts, sec) {                                              // closed section (s along the outward normal, z) swept along pts
  const n = pts.length, m = sec.length, pos = [], idx = [];
  for (let i = 0; i < n; i++) { const q = norm2(pts, i); for (const [s, z] of sec) pos.push(pts[i][0] + q[0] * s, pts[i][1] + q[1] * s, z); }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m, c = a + m, d = b + m; idx.push(a, c, b, b, c, d); }
  for (let j = 1; j < m - 1; j++) { idx.push(0, j, j + 1); const o = (n - 1) * m; idx.push(o, o + j + 1, o + j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const h = g.toNonIndexed(), P = h.attributes.position.array; let vol = 0;   // closed: orient outward by the signed volume
  for (let t = 0; t < P.length; t += 9) vol += P[t] * (P[t + 4] * P[t + 8] - P[t + 5] * P[t + 7]) - P[t + 1] * (P[t + 3] * P[t + 8] - P[t + 5] * P[t + 6]) + P[t + 2] * (P[t + 3] * P[t + 7] - P[t + 4] * P[t + 6]);
  if (vol < 0) for (let t = 0; t < P.length; t += 9) for (let k = 0; k < 3; k++) { const i = t + 3 + k, j = t + 6 + k, q = P[i]; P[i] = P[j]; P[j] = q; }
  h.computeVertexNormals(); return h;
}

// ---- merge into draw calls ----------------------------------------------------------------------------------------------
function assemble(acc, tex, opts, lite) {
  const group = new THREE.Group(); group.name = 'goat';
  const body = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: tex ? 1 : 0.7, metalness: 1, map: tex && tex.map, normalMap: tex && tex.normal, roughnessMap: tex && tex.rough, envMapIntensity: 0.35 });
  if (tex) body.normalScale.set(1, 1);
  const U = { uHead: { value: opts.lampM ? opts.lampM.color : new THREE.Color(1, 1, 1) }, uTail: { value: opts.tailM ? opts.tailM.color : new THREE.Color(1, 0.05, 0.02) }, uRev: { value: opts.revC || new THREE.Color(0, 0, 0) } };
  body.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 pbr; varying vec3 vPbr;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPbr; uniform vec3 uHead, uTail, uRev;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vPbr.x, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vPbr.y;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float k = vPbr.z; totalEmissiveRadiance += (1.0 - step(0.5, abs(k - 1.0))) * uHead * 1.5 + (1.0 - step(0.5, abs(k - 2.0))) * uTail * 0.85 * (1.0 + (k - 2.0) * 2.5)
    + (1.0 - step(0.5, abs(k - 3.0))) * uHead * vec3(0.8, 0.4, 0.06) + (1.0 - step(0.5, abs(k - 4.0))) * uRev * (1.0 + (k - 4.0) * 2.5); }`);
  };
  body.customProgramCacheKey = () => 'goat-body' + (tex ? '-tex' : '');
  const glass = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.12, metalness: 0, transparent: true, opacity: 1, side: THREE.DoubleSide, envMapIntensity: 1.1 });
  const UG = { uGDirt: { value: opts.glassDirt ?? 0.3 } };
  glass.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, UG);                                    // per-vertex alpha (GLASS kinds)
    // windows (vGa > 0.4) get worn utility glass: a dust film (thicker toward the seals and the bottom, blotchy), dried water
    // spots, fine scratches, wiper arcs on the windscreen (cleaner inside, a dirt ridge at the sweep edge), a faint broken
    // sheen; dust is matte (roughness up). gq = pane metres (u along, v up, width (< 0: windscreen), height). uGDirt = dirt
    // level (G.setGlassDirt): opts.glassDirt at the start (slight dust), 1 = a long dirty run (later: procedural dirt step).
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float galpha; attribute vec4 gq; varying float vGa; varying vec3 vLp; varying vec4 vGq;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvGa = galpha; vLp = position; vGq = gq;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying float vGa; varying vec3 vLp; varying vec4 vGq; uniform float uGDirt; float gDust = 0.0;
float gH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float gN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(gH(i), gH(i + vec2(1.0, 0.0)), f.x), mix(gH(i + vec2(0.0, 1.0)), gH(i + vec2(1.0, 1.0)), f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
  diffuseColor.a *= vGa;
  if (vGa > 0.4) {
    vec2 p = vGq.xy; float W = abs(vGq.z), Hh = vGq.w, e = min(min(p.x, W - p.x), min(p.y, Hh - p.y));
    float n = gN(p * 7.0) * 0.6 + gN(p * 19.0 + 3.7) * 0.4;
    float d = (0.2 + 0.6 * smoothstep(0.07, 0.0, e) + 0.45 * smoothstep(0.2, 0.0, p.y) + 0.2 * smoothstep(0.1, 0.0, Hh - p.y)) * (0.45 + 1.0 * n);
    if (vGq.z < 0.0) { float r1 = length(p - vec2(W * 0.28, -0.03)), r2 = length(p - vec2(W * 0.72, -0.03)), R = Hh * 0.92;
      float in1 = smoothstep(R, R - 0.03, r1) * smoothstep(0.08, 0.12, r1), in2 = smoothstep(R, R - 0.03, r2) * smoothstep(0.08, 0.12, r2);
      float rid = max(smoothstep(0.04, 0.0, abs(r1 - R + 0.01)), smoothstep(0.04, 0.0, abs(r2 - R + 0.01)));
      d = d * (1.0 - 0.7 * max(in1, in2)) + 0.35 * rid * n; }
    d += smoothstep(0.9, 0.97, gN(p * 70.0)) * 0.35;                                                // dried water spots
    gDust = clamp(d * uGDirt + smoothstep(0.985, 1.0, gN(vec2(p.x * 3.0, p.y * 160.0))) * (0.1 + 0.15 * uGDirt), 0.0, 1.0);   // x dirt level, + scratches
    float q = sin((vLp.x + vLp.z * 0.35 + vLp.y * 1.5) * 6.5), sh = smoothstep(0.93, 1.0, q) * (1.0 - gDust) * smoothstep(0.35, 0.7, n);
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.26, 0.18), gDust * 0.7) + vec3(0.06, 0.07, 0.07) * sh;
    diffuseColor.a = min(1.0, mix(diffuseColor.a, 0.93, gDust * 0.55) + 0.05 * sh);
  }`).replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.85, gDust);');
  };
  glass.customProgramCacheKey = () => 'goat-glass';
  const mBody = new THREE.Mesh(new THREE.BufferGeometry(), body), mGlass = new THREE.Mesh(new THREE.BufferGeometry(), glass);
  mBody.name = 'goat-body'; mGlass.name = 'goat-glass'; mGlass.renderOrder = 1; group.add(mBody, mGlass);
  const on = new Map(GOAT_PARTS.map(n => [n, true]));
  const G = { group, parts: on, materials: { body, glass }, lite, tris: 0, acc,
    /** Glass dirt level: 0 clean .. 1 heavy (dust film, wiper arcs, spots). */
    setGlassDirt(k) { UG.uGDirt.value = Math.max(0, Math.min(1, k)); },
    setPart(name, v) { if (!on.has(name) || on.get(name) === !!v) return; on.set(name, !!v); rebuild(); },
    /** Triangle positions per part (tests: side-view fit). */
    partPositions(name) { const p = acc.parts.get(name); return [...p.o, ...p.g].map(e => e.p); } };
  const rebuild = () => {
    const O = [], Gl = [];
    for (const [n, p] of acc.parts) if (on.get(n)) { O.push(...p.o); Gl.push(...p.g); }
    const cat = (L, k, w) => { let s = 0; for (const e of L) s += e[k].length; const out = new Float32Array(s); let o = 0; for (const e of L) { out.set(e[k], o); o += e[k].length; } return new THREE.BufferAttribute(out, w); };
    const gb = new THREE.BufferGeometry(); gb.setAttribute('position', cat(O, 'p', 3)); gb.setAttribute('normal', cat(O, 'n', 3)); gb.setAttribute('uv', cat(O, 'uv', 2)); gb.setAttribute('color', cat(O, 'col', 3)); gb.setAttribute('pbr', cat(O, 'pbr', 3));
    gb.computeBoundingSphere(); mBody.geometry.dispose(); mBody.geometry = gb;
    // glass: far side (-z) first, so the near panes blend over the cabin and the far panes
    const tri = []; for (const e of Gl) { let y0 = 1e9, y1 = -1e9; for (let t = 1; t < e.p.length; t += 3) { y0 = Math.min(y0, e.p[t]); y1 = Math.max(y1, e.p[t]); }
      let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; for (let t = 0; t < e.p.length; t += 3) { x0 = Math.min(x0, e.p[t]); x1 = Math.max(x1, e.p[t]); z0 = Math.min(z0, e.p[t + 2]); z1 = Math.max(z1, e.p[t + 2]); }
      const alz = z1 - z0 > x1 - x0, q = { ax: alz ? 2 : 0, a0: alz ? z0 : x0, w: Math.max(1e-4, alz ? z1 - z0 : x1 - x0) * (alz && x0 + x1 > 0 ? -1 : 1) };   // along z + front = windscreen
      for (let t = 0; t < e.p.length; t += 9) tri.push({ z: (e.p[t + 2] + e.p[t + 5] + e.p[t + 8]) / 3, p: e.p.subarray(t, t + 9), n: e.n.subarray(t, t + 9), k: e.k, y0, dy: Math.max(1e-4, y1 - y0), q }); }
    tri.sort((a, b) => a.z - b.z);
    const gp = new Float32Array(tri.length * 9), gn = new Float32Array(tri.length * 9), gc = new Float32Array(tri.length * 9), ga = new Float32Array(tri.length * 3), gq = new Float32Array(tri.length * 12);
    tri.forEach((t, i) => { gp.set(t.p, 9 * i); gn.set(t.n, 9 * i); const K = t.k, c1 = K.c1 || K.c, a1 = K.a1 ?? K.a;
      for (let v = 0; v < 3; v++) { const u = (t.p[3 * v + 1] - t.y0) / t.dy, w = u * u; gc[9 * i + 3 * v] = K.c.r + (c1.r - K.c.r) * w; gc[9 * i + 3 * v + 1] = K.c.g + (c1.g - K.c.g) * w; gc[9 * i + 3 * v + 2] = K.c.b + (c1.b - K.c.b) * w; ga[3 * i + v] = K.a + (a1 - K.a) * u;
        gq.set([t.p[3 * v + t.q.ax] - t.q.a0, t.p[3 * v + 1] - t.y0, t.q.w, t.dy], 12 * i + 4 * v); } });
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gg.setAttribute('normal', new THREE.BufferAttribute(gn, 3));
    gg.setAttribute('color', new THREE.BufferAttribute(gc, 3)); gg.setAttribute('galpha', new THREE.BufferAttribute(ga, 1)); gg.setAttribute('gq', new THREE.BufferAttribute(gq, 4)); gg.computeBoundingSphere();
    mGlass.geometry.dispose(); mGlass.geometry = gg;
    G.tris = (gb.attributes.position.count + gg.attributes.position.count) / 3;
  };
  rebuild();
  return G;
}

// ---- procedural textures ----------------------------------------------------------------------------------------------------
const TEXC = new Map();
/** Atlas textures (colour, normal, roughness) at size S (1024 full, 512 lite); null without a DOM. Cached per size + paint.
 *  masks: also out.masks = the wear / rust / dirt mask atlas (canvas, R wear, G rust, B dirt; same layout, S / 2) for a later
 *  GLB bake (tools only: not cached, not kept by the game). */
export function goatTextures(S, paintHex, shape, masks = false) { const it = goatTextureSteps(S, paintHex, shape, masks); let r; while (!(r = it.next()).done); return r.value; }
/** Generator: paints (or finds) the atlas a section per step (warm-up slicing); returns goatTextures' result. */
export function* goatTextureSteps(S, paintHex, shape, masks = false) {
  if (typeof document === 'undefined') return null;
  const key = S + paintHex; if (!masks && TEXC.has(key)) return TEXC.get(key);
  const mk = (n = S) => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', { willReadFrequently: true }); x.setTransform(n / 1024, 0, 0, n / 1024, 0, 0); return [c, x]; };
  const [cC, C] = mk(), [cH, H] = mk(), [cR, R] = mk(), [cM, M] = masks ? mk(S / 2) : [null, null];
  yield* paintAtlas(C, H, R, paintHex, shape ? goatOutline(shape) : null, shape, S >= 1024 ? 2 : 4, M);
  const nC = yield* normalFromHeight(cH, S, 3.2);
  const T = (c, srgb) => { const t = new (THREE.CanvasTexture)(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const out = { map: T(cC, true), normal: T(nC, false), rough: T(cR, false) };
  if (masks) return { ...out, masks: cM, colour: cC };
  TEXC.set(key, out); return out;
}

// value noise (seeded lattice, smooth) + fbm, metre-space inputs (every layout shares the scale); render-only (atlas paint)
const NZ = (() => {
  const N = 256, P = new Float32Array(N * N); let s = 1234567;
  for (let i = 0; i < P.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; P[i] = s / 4294967296; }
  const v = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy), x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) * N, y1 = ((yi + 1) & 255) * N;
    const a = P[y0 + x0], b = P[y0 + x1], c = P[y1 + x0], d = P[y1 + x1]; return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w; };
  const fbm = (x, y, o = 4) => { let t = 0, amp = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { t += amp * v(x * f + i * 19.1, y * f + i * 7.3); n += amp; amp *= 0.5; f *= 2.07; } return t / n; };
  return { v, fbm };
})();

function* normalFromHeight(cH, S, k) {
  const src = cH.getContext('2d').getImageData(0, 0, S, S).data, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), img = x.createImageData(S, S), d = img.data, hs = (i, j) => src[4 * (Math.min(S - 1, Math.max(0, j)) * S + Math.min(S - 1, Math.max(0, i)))] / 255;
  const s = k * S / 1024;
  for (let j = 0; j < S; j++) {
    if (j && j % 128 === 0) yield;
    for (let i = 0; i < S; i++) {
      const dx = (hs(i + 1, j) - hs(i - 1, j)) * s, dy = (hs(i, j + 1) - hs(i, j - 1)) * s;   // canvas y down = -v
      let nx = -dx, ny = dy, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
      const o = 4 * (j * S + i); d[o] = (nx * 0.5 + 0.5) * 255; d[o + 1] = (ny * 0.5 + 0.5) * 255; d[o + 2] = (nz * 0.5 + 0.5) * 255; d[o + 3] = 255;
    }
  }
  x.putImageData(img, 0, 0); return c;
}

function* paintAtlas(C, H, R, paintHex, O, shape, mres = 2, M = null) {
  let seed = 90210; const rnd = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296, rr = (a, b) => a + (b - a) * rnd();
  const rgba = (hex, a) => { const c = new THREE.Color(hex); return `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a})`; };
  const grey = (v, a = 1) => `rgba(${v},${v},${v},${a})`;
  const fillR = (ctx, L, st) => { ctx.fillStyle = st; ctx.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); };
  const P = (L, a, b) => [PX(L, a), PY(L, b)], ppm = L => (L.r[2] - L.r[0]) / (L.a[1] - L.a[0]);
  const clipTo = (ctx, L) => { ctx.save(); ctx.beginPath(); ctx.rect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); ctx.clip(); };
  // noise tile (grain) as a pattern
  const nt = document.createElement('canvas'); nt.width = nt.height = 128; const nx = nt.getContext('2d'), ni = nx.createImageData(128, 128);
  for (let i = 0; i < ni.data.length; i += 4) { const v = 128 + (rnd() - 0.5) * 255; ni.data[i] = ni.data[i + 1] = ni.data[i + 2] = v; ni.data[i + 3] = 255; } nx.putImageData(ni, 0, 0);
  const grain = ctx => ctx.createPattern(nt, 'repeat');
  const blot = (ctx, x, y, rad, col, a) => { const g = ctx.createRadialGradient(x, y, 0, x, y, rad); g.addColorStop(0, col.replace('A', a)); g.addColorStop(1, col.replace('A', 0)); ctx.fillStyle = g; ctx.fillRect(x - rad, y - rad, 2 * rad, 2 * rad); };
  const PAINT = ['side', 'top', 'endF', 'endB'].map(k => LAY[k]), GR = ['gSide', 'gTop', 'gEnd'].map(k => LAY[k]);
  const pc = new THREE.Color(paintHex), lum = 0.3 * pc.r + 0.55 * pc.g + 0.15 * pc.b, mute = v => Math.round(255 * Math.pow(0.7 * (v * 0.72 + lum * 0.28), 1 / 2.2));   // linear -> muted sRGB
  const pr = mute(pc.r), pg = mute(pc.g), pb = mute(pc.b), base = `rgb(${pr},${pg},${pb})`;
  const shade = f => `rgba(${Math.round(pr * f)},${Math.round(pg * f)},${Math.round(pb * f)},A)`;

  // 1. bases
  fillR(C, { r: [0, 0, 1024, 1024] }, '#808080'); fillR(H, { r: [0, 0, 1024, 1024] }, grey(128)); fillR(R, { r: [0, 0, 1024, 1024] }, grey(160));
  for (const L of PAINT) { fillR(C, L, base); fillR(R, L, grey(150)); }
  for (const L of GR) { fillR(C, L, '#bdbcb6'); fillR(R, L, grey(180)); }
  yield;
  // 2. mottling + sun fade + grain
  for (const L of PAINT) {
    yield;
    clipTo(C, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1];
    for (let i = 0; i < w * hh / 900; i++) blot(C, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(8, 60), rnd() < 0.5 ? shade(1.18) : shade(0.82), rr(0.05, 0.14));
    if (L === LAY.top) { C.fillStyle = 'rgba(150,148,125,0.1)'; C.fillRect(L.r[0], L.r[1], w, hh); }
    if (L === LAY.side) { const g = C.createLinearGradient(0, PY(L, 1.25), 0, PY(L, 0.6)); g.addColorStop(0, 'rgba(160,158,135,0.1)'); g.addColorStop(1, 'rgba(175,170,140,0)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], w, hh); }
    C.globalAlpha = 0.07; C.fillStyle = grain(C); C.fillRect(L.r[0], L.r[1], w, hh); C.globalAlpha = 1; C.restore();
    clipTo(H, L); H.globalAlpha = 0.05; H.fillStyle = grain(H); H.fillRect(L.r[0], L.r[1], w, hh); H.globalAlpha = 1; H.restore();
  }
  for (const L of GR) {
    yield;
    clipTo(C, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1];
    for (let i = 0; i < w * hh / 500; i++) blot(C, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(4, 30), rnd() < 0.6 ? 'rgba(70,62,50,A)' : 'rgba(230,228,220,A)', rr(0.06, 0.2));
    C.globalAlpha = 0.16; C.fillStyle = grain(C); C.fillRect(L.r[0], L.r[1], w, hh); C.globalAlpha = 1;
    for (let i = 0; i < w * hh / 700; i++) { const x = L.r[0] + rnd() * w, y = L.r[1] + rnd() * hh, a = rr(0, Math.PI), l = rr(3, 18); C.strokeStyle = `rgba(225,222,215,${rr(0.1, 0.3)})`; C.lineWidth = rr(0.4, 0.9); C.beginPath(); C.moveTo(x, y); C.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); C.stroke();
      R.strokeStyle = grey(110, 0.6); R.lineWidth = 1; R.beginPath(); R.moveTo(x, y); R.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); R.stroke();
      H.strokeStyle = grey(100, 0.5); H.lineWidth = 0.8; H.beginPath(); H.moveTo(x, y); H.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); H.stroke(); }
    for (let i = 0; i < w * hh / 1400; i++) blot(C, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(2, 7), 'rgba(120,70,40,A)', rr(0.25, 0.5));
    H.globalAlpha = 0.25; H.fillStyle = grain(H); H.fillRect(L.r[0], L.r[1], w, hh); H.globalAlpha = 1;
    if (L !== LAY.gTop) { const g = C.createLinearGradient(0, PY(L, 0.45), 0, PY(L, -0.25)); g.addColorStop(0, 'rgba(70,56,40,0)'); g.addColorStop(1, 'rgba(70,56,40,0.55)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], w, hh); }
    C.restore();
  }
  if (!O) return;
  const B = shape ? shape.halfTrack - shape.tyreWidth / 2 : 0.6, belt = 0.66, ys = -0.13, gtop = O.roof - 0.04, bPil = -0.40;
  const Ls = LAY.side, Lt = LAY.top;
  const path = (ctx, L, pts, close = false) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = P(L, p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (close) ctx.closePath(); };
  const seam = (L, pts, close = false, w = 1.6) => {
    path(C, L, pts, close); C.strokeStyle = 'rgba(38,32,20,0.14)'; C.lineWidth = w * 4; C.stroke();   // grime in the gap
    path(H, L, pts, close); H.strokeStyle = grey(40); H.lineWidth = w; H.stroke();
    path(C, L, pts, close); C.strokeStyle = 'rgba(20,22,14,0.55)'; C.lineWidth = w * 0.8; C.stroke();
    path(R, L, pts, close); R.strokeStyle = grey(215); R.lineWidth = w; R.stroke();
  };
  const raised = (L, x0, y0, x1, y1, v = 190) => { const [a, b] = P(L, x0, y1), [c, d] = P(L, x1, y0); H.fillStyle = grey(v); H.fillRect(a, b, c - a, d - b); C.fillStyle = 'rgba(40,42,36,0.5)'; C.fillRect(a, b, c - a, d - b); };
  yield;
  const wsAt = O.wsAt, cw = O.cowl;
  const xD = cw[0] - 0.008, xF = cw[0] + 0.012;                       // door front edge, fender rear edge (= the geometry)
  const axl = (shape && shape.axles) || [], arches = axl.map(a => goatArch(a.x, ys, (shape ? shape.wheelRadius : 0.46) + 0.04, a.y1));
  const wins = [[bPil + 0.08, 0.715, wsAt(0.715) - 0.085, 1.085], [O.tail + 0.2, 0.715, bPil - 0.1, 1.085]];
  // 2b. panel tones: replaced / resprayed panels sit a shade off (door darker + greener, hardtop chalkier, front fenders warmer,
  // the bonnet more sun)
  const rectM = (ctx, L, a0, b0, a1, b1, st) => { const [x0, y0] = P(L, a0, b0), [x1, y1] = P(L, a1, b1); ctx.fillStyle = st; ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); };
  rectM(C, Ls, bPil, -0.085, xD, gtop - 0.035, 'rgba(52,64,40,0.16)');
  rectM(C, Ls, O.tail, belt, O.ws[0] + 0.2, O.roof + 0.1, 'rgba(176,174,150,0.09)');
  rectM(C, Ls, xF, -0.3, 2.1, cw[1], 'rgba(120,110,70,0.08)');
  rectM(C, Lt, cw[0], -B + 0.16, 2.1, B - 0.16, 'rgba(172,170,142,0.08)');
  // 2c. wear / rust / dirt masks. Per layout: WHERE each belongs, painted with canvas tools into a small propensity canvas
  // (R rust, G dirt, B wear; 'lighter' adds up), x fbm noise in metre space -> paint layers at 1 / mres of the atlas, scaled up
  // (soft edges ~1 cm): sun fade (chalky, mostly the top + upper cab), wear-through (grey primer -> bare steel: handle, step,
  // arm rest, grab corners), rust (orange stain + paint blisters -> rust-through, dark + pitted: sill, arches, door corners,
  // window corners, drip rails, cowl, tailgate bottom), mud (dried light crust edge, dark wet core: low sides, round + behind
  // the arches, the tail), dust on the top (cowl, gutters, drip rails). M = the mask atlas (R wear, G rust, B dirt) when asked.
  const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const tmp = document.createElement('canvas');
  const blit = (ctx, L, img) => { tmp.width = img.width; tmp.height = img.height; tmp.getContext('2d').putImageData(img, 0, 0); ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(tmp, L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); ctx.restore(); };
  const gy0e = O.noseB[1] + 0.03, gy1e = O.hoodF[1] - 0.06, gzze = B * 0.48;
  const MASKS = [
    [Ls, T => {
      T.band(0, ys, 0.12, 0.85, 0); for (const A of arches) T.soft(0, A, 0.4, 0.55);   // wide: the flares hide the lip                       // rust
      T.spot(0, bPil, -0.085, 0.12, 0.45); T.spot(0, xD, -0.085, 0.12, 0.4);
      for (const w of wins) for (const [a, b] of [[w[0], w[1]], [w[2], w[1]], [w[0], w[3]], [w[2], w[3]]]) T.spot(0, a, b, 0.06, 0.32);
      T.line(0, [[O.tail, gtop], [O.ws[0], gtop]], 0.05, 0.28); T.line(0, [[wsAt(belt), belt], [wsAt(gtop), gtop]], 0.04, 0.22);
      T.line(0, [[O.tail, belt], [cw[0], belt]], 0.035, 0.18); T.line(0, [[O.tail, ys], [O.tail, belt]], 0.07, 0.22);
      for (const yh of [0.1, 0.47]) T.spot(0, xD - 0.06, yh + 0.02, 0.08, 0.3);
      T.spot(0, -1.6, 0.36, 0.09, 0.3);
      T.band(1, 0.25, ys, 0, 0.75); for (const A of arches) T.soft(1, A, 0.3, 0.3);                       // dirt
      for (const a of axl) T.spot(1, a.x - 0.6, 0.0, 0.35, 0.25, 1.6);
      T.line(1, [[O.tail, belt], [cw[0], belt]], 0.025, 0.3);
      T.spot(2, bPil + 0.14, 0.52, 0.09, 0.75); T.spot(2, (bPil + xD) / 2, -0.07, 0.14, 0.6, 2.2); T.spot(2, bPil + 0.05, 0, 0.08, 0.45);   // wear
      T.line(2, [[bPil + 0.06, belt - 0.005], [xD - 0.06, belt - 0.005]], 0.05, 0.42);
      T.spot(2, O.tail + 0.05, belt - 0.02, 0.1, 0.5); T.spot(2, O.hoodF[0] - 0.05, O.hoodF[1] - 0.03, 0.08, 0.35);
    }],
    [Lt, T => {
      for (const s of [-1, 1]) {
        T.line(0, [[O.tail, s * (B - 0.01)], [O.ws[0], s * (B - 0.01)]], 0.05, 0.2); T.line(0, [[cw[0], s * (B - 0.01)], [O.hoodF[0], s * (B - 0.01)]], 0.06, 0.26);
        T.line(0, [[O.tail + 0.02, s * (B - 0.06)], [O.ws[0] - 0.02, s * (B - 0.06)]], 0.035, 0.25);
        T.line(0, [[xF + 0.016, s * (B - 0.16)], [O.hoodF[0] - 0.03, s * (B - 0.16)]], 0.035, 0.22);
        T.line(1, [[O.tail + 0.02, s * (B - 0.06)], [O.ws[0] - 0.02, s * (B - 0.06)]], 0.04, 0.3);
        T.line(1, [[xF + 0.016, s * (B - 0.16)], [O.hoodF[0] - 0.03, s * (B - 0.16)]], 0.05, 0.35);
        T.spot(2, cw[0] + 0.16, s * (B - 0.08), 0.12, 0.5, 1.4); T.spot(2, O.tail + 0.04, s * (B - 0.04), 0.07, 0.45);
      }
      T.soft(0, [[cw[0] + 0.03, -B], [cw[0] + 0.03, B]], 0.12, 0.45); T.line(0, [[O.hoodF[0] - 0.02, -B], [O.hoodF[0] - 0.02, B]], 0.05, 0.25);
      T.fill(1, 0.16); T.soft(1, [[cw[0] + 0.05, -B], [cw[0] + 0.05, B]], 0.2, 0.55);
      T.spot(2, O.hoodF[0] - 0.04, 0, 0.22, 0.4, 0.4);
    }],
    [LAY.endF, T => {
      T.band(0, ys, 0.15, 0.7, 0); for (const s of [-1, 1]) { T.spot(0, s * gzze, gy0e, 0.06, 0.3); T.spot(0, s * gzze, gy1e, 0.05, 0.22); }
      T.band(1, 0.25, ys, 0, 0.7);
      T.spot(2, 0, O.hoodF[1] - 0.02, 0.2, 0.3, 2.5);
    }],
    [LAY.endB, T => {
      T.band(0, ys, 0.15, 0.75, 0); T.soft(0, [[-B + 0.155, 0.03], [B - 0.155, 0.03]], 0.06, 0.4);
      T.line(0, [[-B + 0.155, 0.02], [-B + 0.155, belt - 0.02], [B - 0.155, belt - 0.02], [B - 0.155, 0.02]], 0.03, 0.15);
      for (const s of [-1, 1]) T.spot(0, s * (B - 0.07), 0.29, 0.06, 0.28);
      for (const y of [0.15, 0.53]) T.spot(0, B - 0.235, y, 0.05, 0.3);
      T.band(1, 0.5, ys, 0, 0.95);
      T.spot(2, 0.24, 0.51, 0.08, 0.65); T.line(2, [[-0.3, belt - 0.02], [0.3, belt - 0.02]], 0.04, 0.35);
      for (const s of [-1, 1]) T.spot(2, s * 0.25, 0.62, 0.05, 0.35);
    }],
  ];
  const CH = ['255,0,0', '0,255,0', '0,0,255'], st = new Float32Array(8);   // over-composite state: C rgb a, R v a, H v a
  const oc = (r, g, b, a) => { if (a <= 0.002) return; const A = st[3], na = a + A * (1 - a), w = A * (1 - a); st[0] = (r * a + st[0] * w) / na; st[1] = (g * a + st[1] * w) / na; st[2] = (b * a + st[2] * w) / na; st[3] = na; };
  const og = (i, v, a) => { if (a <= 0.002) return; const A = st[i + 1], na = a + A * (1 - a); st[i] = (v * a + st[i] * A * (1 - a)) / na; st[i + 1] = na; };
  for (const [L, prop] of MASKS) {
    yield;
    const W = Math.ceil((L.r[2] - L.r[0]) / mres), Hh = Math.ceil((L.r[3] - L.r[1]) / mres), k = 1 / mres, pm = Math.abs(ppm(L)) * k;
    const pc = document.createElement('canvas'); pc.width = W; pc.height = Hh; const g = pc.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#000'; g.fillRect(0, 0, W, Hh); g.globalCompositeOperation = 'lighter';
    const Q = (a, b) => [(PX(L, a) - L.r[0]) * k, (PY(L, b) - L.r[1]) * k];
    const T = {
      line: (ch, pts, wM, al) => { g.beginPath(); pts.forEach((q, i) => { const [x, y] = Q(q[0], q[1]); i ? g.lineTo(x, y) : g.moveTo(x, y); }); g.strokeStyle = `rgba(${CH[ch]},${al})`; g.lineWidth = Math.max(1, wM * pm); g.lineCap = g.lineJoin = 'round'; g.stroke(); },
      soft: (ch, pts, wM, al) => { for (const f of [1, 0.6, 0.3]) T.line(ch, pts, wM * f, al / 3); },   // falloff across the line
      spot: (ch, a, b, rM, al, asp = 1) => { const [x, y] = Q(a, b), rad = rM * pm; g.save(); g.translate(x, y); g.scale(asp, 1); const gr = g.createRadialGradient(0, 0, 0, 0, 0, rad); gr.addColorStop(0, `rgba(${CH[ch]},${al})`); gr.addColorStop(1, `rgba(${CH[ch]},0)`); g.fillStyle = gr; g.fillRect(-rad, -rad, 2 * rad, 2 * rad); g.restore(); },
      band: (ch, b0, b1, a0, a1) => { const y0 = Q(0, b0)[1], y1 = Q(0, b1)[1], gr = g.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, `rgba(${CH[ch]},${a0})`); gr.addColorStop(1, `rgba(${CH[ch]},${a1})`); g.fillStyle = gr; g.fillRect(0, 0, W, Hh); },
      fill: (ch, al) => { g.fillStyle = `rgba(${CH[ch]},${al})`; g.fillRect(0, 0, W, Hh); },
    };
    prop(T);
    const src = g.getImageData(0, 0, W, Hh).data, top = L === Lt, end = L !== Ls && !top;
    const oC = new ImageData(W, Hh), oR = new ImageData(W, Hh), oH = new ImageData(W, Hh), oM = M ? new ImageData(W, Hh) : null;
    const sx = (L.a[1] - L.a[0]) / (L.r[2] - L.r[0] - 2 * PAD), sy = (L.b[1] - L.b[0]) / (L.r[3] - L.r[1] - 2 * PAD);
    for (let j = 0; j < Hh; j++) {
      if (j && j % 24 === 0) yield;
      const b = L.b[0] + ((j + 0.5) * mres - PAD) * sy;
      for (let i = 0; i < W; i++) {
        const a = L.a[0] + ((i + 0.5) * mres - PAD) * sx, o = 4 * (j * W + i), pR = src[o] / 255, pD = src[o + 1] / 255, pW = src[o + 2] / 255;
        const n = NZ.fbm(a * 3.1, b * 3.1, 4) - 0.5, nh = NZ.fbm(a * 13 + 5.3, b * 13 + 2.9, 3) - 0.5, nb = NZ.v(a * 55 + 1.7, b * 55 + 8.1);
        st.fill(0);
        const fz = top ? 1 : end ? 0.1 + 0.6 * sm(0.4, 1.2, b) : 0.15 + 0.85 * sm(0.5, 1.25, b), fade = Math.max(0, Math.min(1, fz * (0.3 + n * 2.2 + nh * 0.6)));
        oc(168, 168, 140, fade * 0.42); og(4, 205, fade * 0.7);                                         // sun fade (chalky)
        const wv = pW * 0.9 + nh * 0.7 + n * 0.3, primer = sm(0.32, 0.4, wv), bare = sm(0.5, 0.58, wv);
        oc(118, 118, 108, primer * 0.9); og(6, 112, primer * 0.5);                                         // wear: primer
        oc(108 + nh * 40, 106 + nh * 40, 100 + nh * 36, bare); og(4, 100, bare); og(6, 104, bare * 0.6);   // -> bare steel
        const rv = pR * 0.8 + n * 1.0 + nh * 0.55, stain = sm(0.26, 0.38, rv), core = sm(0.44, 0.5, rv), deep = sm(0.56, 0.7, rv);
        oc(118, 64, 34, stain * (0.3 + 0.5 * (nh + 0.5))); og(4, 200, stain * 0.5);                      // rust stain under the paint
        const bl = stain * (1 - core) * sm(0.72, 0.82, nb); oc(132, 100, 66, bl * 0.6); og(6, 178, bl);   // paint blisters
        const pit = nb < 0.3 ? 1 : 0;
        oc(112 - 54 * deep - pit * 14, 58 - 26 * deep - pit * 7, 30 - 12 * deep, core * 0.95); og(4, 242, core); og(6, 128 + nh * 110 - deep * 25 - pit * 22, core * 0.85);   // rust-through
        const dv = pD * 0.95 + n * 0.6 + nh * 0.35, dirt = top ? sm(0.12, 0.55, dv) : sm(0.42, 0.5, dv), wet = sm(0.6, 0.85, dv);
        if (top) { oc(150, 138, 108, dirt * 0.5); og(4, 222, dirt * 0.6); }                                // dust
        else { oc(112 - 54 * wet, 98 - 52 * wet, 76 - 44 * wet, dirt * 0.78); og(4, 246, dirt); og(6, 140 + nh * 90, dirt * 0.6); }   // mud: dried edge, wet core
        oC.data[o] = st[0]; oC.data[o + 1] = st[1]; oC.data[o + 2] = st[2]; oC.data[o + 3] = st[3] * 255;
        oR.data[o] = oR.data[o + 1] = oR.data[o + 2] = st[4]; oR.data[o + 3] = st[5] * 255;
        oH.data[o] = oH.data[o + 1] = oH.data[o + 2] = st[6]; oH.data[o + 3] = st[7] * 255;
        if (oM) { oM.data[o] = 255 * Math.max(primer * 0.5, bare); oM.data[o + 1] = 255 * Math.max(stain * 0.5, core); oM.data[o + 2] = 255 * dirt; oM.data[o + 3] = 255; }
      }
    }
    yield; blit(C, L, oC); yield; blit(R, L, oR); yield; blit(H, L, oH); if (oM) blit(M, L, oM);   // a slice each (scaled draws into the CPU canvases)
  }
  yield;
  // 3. side: panel lines, door, hinges, fuel door, body crease, window rubbers
  seam(Ls, [[bPil, -0.085], [bPil, gtop - 0.01]]); seam(Ls, [[bPil, -0.085], [xD, -0.085], [xD, belt]]);
  seam(Ls, [[bPil, gtop - 0.035], [wsAt(gtop - 0.035) - 0.05, gtop - 0.035]]);
  seam(Ls, [[xF, cw[1] - 0.01], [xF, 0.2]]);                                                               // fender rear edge
  seam(Ls, [[O.tail, 0.53], [bPil - 0.02, 0.53]], false, 1.1);                                               // tub crease
  for (const yh of [0.1, 0.47]) raised(Ls, xD - 0.13, yh, xD + 0.05, yh + 0.046);                           // under the hinges
  { const [fx, fy] = P(Ls, -1.6, 0.36), rad = 0.055 * ppm(Ls); H.beginPath(); H.arc(fx, fy, rad, 0, 7); H.strokeStyle = grey(50); H.lineWidth = 1.6; H.stroke(); C.beginPath(); C.arc(fx, fy, rad, 0, 7); C.strokeStyle = 'rgba(25,25,18,0.6)'; C.lineWidth = 1.2; C.stroke(); }
  for (const win of wins) {
    const [a, b] = P(Ls, win[0] - 0.02, win[3] + 0.02), [c, d] = P(Ls, win[2] + 0.02, win[1] - 0.02);
    C.strokeStyle = 'rgba(18,18,16,0.9)'; C.lineWidth = 3.5; C.strokeRect(a, b, c - a, d - b); H.strokeStyle = grey(165); H.lineWidth = 3; H.strokeRect(a, b, c - a, d - b);
  }
  yield;
  // 4. dents (height) on the lower panels
  for (let i = 0; i < 26; i++) { const x = rr(O.tail + 0.1, 1.8), y = rr(-0.05, 0.5), [px, py] = P(Ls, x, y), rad = rr(0.02, 0.08) * ppm(Ls); blot(H, px, py, rad, 'rgba(70,70,70,A)', rr(0.3, 0.7)); blot(H, px - rad * 0.3, py - rad * 0.3, rad * 0.6, 'rgba(200,200,200,A)', 0.25); }
  yield;
  // 5. edge wear: chips along the outlines (more low down and round the door), a lighter rub band
  const chipAlong = (L, pts, dens, band = 0.012) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len * 140);
      for (let k = 0; k < n; k++) {
        const u = k / n, x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u, low = L === Ls ? Math.max(0, Math.min(1, (0.4 - y) / 0.5)) : 0.5;
        if (rnd() > dens * (0.35 + 0.9 * low)) continue;
        const [px, py] = P(L, x + rr(-band, band), y + rr(-band, band)), s = rr(1, rnd() < 0.1 ? 6 : 3), rust = rnd() < 0.45, e = rr(0.4, 1), an = rr(0, 3);
        C.fillStyle = `rgba(124,122,110,${rr(0.6, 0.9)})`; C.beginPath(); C.ellipse(px, py, s * 1.25, s * e * 1.25, an, 0, 7); C.fill();   // primer ring
        C.fillStyle = rust ? `rgba(${rr(80, 120) | 0},${rr(40, 56) | 0},20,${rr(0.75, 0.95)})` : `rgba(${rr(100, 125) | 0},${rr(98, 120) | 0},${rr(94, 112) | 0},0.92)`;
        C.beginPath(); C.ellipse(px, py, s * 0.75, s * e * 0.75, an, 0, 7); C.fill();                                                 // bare steel / rusted core
        R.fillStyle = grey(rust ? 235 : 115); R.beginPath(); R.ellipse(px, py, s, s * 0.7, 0, 0, 7); R.fill();
        H.fillStyle = grey(110, 0.6); H.beginPath(); H.ellipse(px, py, s * 0.8, s * 0.5, 0, 0, 7); H.fill();
      }
    }
  };
  const tubEdge = [[O.tail, belt], [O.tail, ys], [O.noseB[0], ys]], doorE = [[bPil, -0.085], [bPil, gtop - 0.01]], doorB = [[bPil, -0.085], [cw[0], -0.085]];
  chipAlong(Ls, [[O.tail, gtop], [O.ws[0], gtop], [cw[0], belt + 0.02], [O.hoodF[0], O.hoodF[1]], O.noseB], 0.22);
  chipAlong(Ls, tubEdge, 0.4, 0.02); chipAlong(Ls, doorE, 0.35); chipAlong(Ls, doorB, 0.4); chipAlong(Ls, [[O.tail, belt], [cw[0], belt]], 0.25);
  chipAlong(Ls, [[bPil + 0.08, -0.05], [bPil + 0.3, 0.6]], 0.08, 0.04);
  for (const s of [-1, 1]) { chipAlong(Lt, [[O.tail, s * (B - 0.03)], [O.ws[0], s * (B - 0.03)]], 0.3, 0.015); chipAlong(Lt, [[cw[0], s * (B - 0.01)], [O.hoodF[0], s * (B - 0.01)]], 0.35, 0.015); }
  chipAlong(Lt, [[O.hoodF[0], -B], [O.hoodF[0], B]], 0.4); chipAlong(Lt, [[O.tail, -B], [O.tail, B]], 0.3);
  for (const L of [LAY.endF, LAY.endB]) chipAlong(L, [[-B, ys], [-B, 0.66], [B, 0.66], [B, ys]], 0.3, 0.02);
  yield;
  // 6. rust: streaks from hinges, door corners, window corners, the drip rail; blotches at the sill and round the arches
  const streak = (L, x, y, len, w = 2.2) => {                        // wobbly drip, thinning + fading down, a stain at the source
    const [px, py] = P(L, x, y), l = len * ppm(L), n = Math.max(3, Math.round(l / 6)), a0 = rr(0.55, 0.9); let cx = px;
    blot(C, px, py, w * 1.8, 'rgba(92,44,18,A)', a0 * 0.6);
    for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n, nx = cx + rr(-0.6, 0.6), ww = w * (1 - t0 * 0.7), al = a0 * Math.pow(1 - t0, 1.4);
      for (const [ctx, st2] of [[C, `rgba(${108 + 24 * t0 | 0},${50 + 12 * t0 | 0},20,${al})`], [R, grey(225, al * 0.8)]]) {
        ctx.strokeStyle = st2; ctx.lineWidth = ww; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(cx, py + t0 * l); ctx.lineTo(nx, py + t1 * l); ctx.stroke(); }
      cx = nx;
    }
  };
  const rustSpot = (L, x, y, s) => { const [px, py] = P(L, x, y); blot(C, px, py, s * 1.8, 'rgba(95,52,24,A)', 0.55); blot(C, px, py, s, 'rgba(60,30,14,A)', 0.8); blot(R, px, py, s * 1.5, 'rgba(235,235,235,A)', 0.8); blot(H, px, py, s, 'rgba(90,90,90,A)', 0.4); };
  for (const yh of [0.1, 0.47]) for (let k = 0; k < 3; k++) streak(Ls, xD - rr(0.01, 0.12), yh, rr(0.06, 0.2));
  for (const x of [bPil + 0.08, wsAt(0.715) - 0.085, O.tail + 0.2, bPil - 0.1]) for (let k = 0; k < 3; k++) streak(Ls, x + rr(-0.02, 0.02), 0.71, rr(0.08, 0.3), rr(1.4, 2.8));
  for (let i = 0; i < 10; i++) streak(Ls, rr(O.tail + 0.05, O.ws[0]), gtop - 0.005, rr(0.04, 0.22), rr(1.2, 2.4));
  for (const w of wins) for (const x of [w[0], w[2]]) streak(Ls, x + rr(-0.01, 0.01), w[1] - 0.025, rr(0.1, 0.25), rr(1.4, 2.4));   // window corners
  rustSpot(Ls, -1.6, 0.31, 3); for (let k = 0; k < 4; k++) streak(Ls, -1.6 + rr(-0.04, 0.04), 0.31, rr(0.05, 0.15));
  for (const s of [-1, 1]) for (let k = 0; k < 3; k++) streak(LAY.endB, s * (B - 0.07) + rr(-0.03, 0.03), 0.29, rr(0.06, 0.16), rr(1.2, 2));   // under the tail lights
  yield;
  // 7. mud: darker toward the bottom, splatter + drips round the arches, dust on the top
  for (const L of [Ls, LAY.endF, LAY.endB]) {
    clipTo(C, L); clipTo(R, L);
    const g = C.createLinearGradient(0, PY(L, 0.42), 0, PY(L, ys - 0.02)); g.addColorStop(0, 'rgba(74,58,40,0)'); g.addColorStop(0.35, 'rgba(74,58,40,0.16)'); g.addColorStop(0.7, 'rgba(62,48,32,0.32)'); g.addColorStop(1, 'rgba(48,37,25,0.5)');
    C.fillStyle = g; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    const gr = R.createLinearGradient(0, PY(L, 0.4), 0, PY(L, ys)); gr.addColorStop(0, grey(240, 0)); gr.addColorStop(1, grey(240, 0.9)); R.fillStyle = gr; R.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    for (let i = 0; i < (L === Ls ? 300 : 140); i++) { const x = L === Ls ? rr(-2.05, 2.05) : rr(-0.7, 0.7), y = ys + Math.pow(rnd(), 2.6) * 0.7, [px, py] = P(L, x, y), s = rr(0.6, 3.4), d = rnd() < 0.4; C.fillStyle = d ? `rgba(${rr(110, 135) | 0},${rr(95, 115) | 0},${rr(70, 86) | 0},${rr(0.4, 0.8)})` : `rgba(${rr(55, 85) | 0},${rr(44, 64) | 0},${rr(30, 44) | 0},${rr(0.4, 0.85)})`; C.beginPath(); C.ellipse(px, py, s, s * rr(0.5, 1), rr(0, 3), 0, 7); C.fill(); }
    for (let i = 0; i < 40; i++) { const x = L === Ls ? rr(-2.05, 2.05) : rr(-0.7, 0.7), y = rr(0.0, 0.35), [px, py] = P(L, x, y), l = rr(4, 18); const g2 = C.createLinearGradient(px, py, px, py + l); g2.addColorStop(0, 'rgba(58,46,32,0.6)'); g2.addColorStop(1, 'rgba(58,46,32,0)'); C.fillStyle = g2; C.fillRect(px - 0.7, py, 1.4, l); }
    C.restore(); R.restore();
  }
  for (const ax of (shape && shape.axles) || []) {                                                       // spray fan above + behind each arch
    for (let i = 0; i < 420; i++) { const a = rr(0.15, Math.PI - 0.15), d = rr(0.5, 0.95), x = ax.x + Math.cos(a) * d * 1.05 - (rnd() < 0.6 ? rr(0, 0.25) : 0), y = -0.06 + Math.sin(a) * d * 0.75; if (y > belt) continue;
      const [px, py] = P(Ls, x, y), s = rr(0.7, 3.2); C.fillStyle = `rgba(${rr(50, 80) | 0},${rr(40, 60) | 0},${rr(28, 40) | 0},${rr(0.35, 0.8)})`; C.beginPath(); C.ellipse(px, py, s, s * 0.7, a, 0, 7); C.fill(); }
  }
  clipTo(C, Lt); { const w = Lt.r[2] - Lt.r[0], hh = Lt.r[3] - Lt.r[1]; for (let i = 0; i < 90; i++) blot(C, Lt.r[0] + rnd() * w, Lt.r[1] + rnd() * hh, rr(6, 40), 'rgba(150,138,110,A)', rr(0.05, 0.16));
    const [cx] = P(Lt, cw[0] + 0.05, 0); const g = C.createLinearGradient(cx, 0, cx + 0.25 * ppm(Lt), 0); g.addColorStop(0, 'rgba(120,108,82,0.45)'); g.addColorStop(1, 'rgba(120,108,82,0)'); C.fillStyle = g; C.fillRect(cx, Lt.r[1], 0.25 * ppm(Lt), hh); }
  C.restore();
  { clipTo(C, Ls); const g = C.createLinearGradient(0, PY(Ls, belt + 0.06), 0, PY(Ls, belt - 0.06)); g.addColorStop(0, 'rgba(20,22,14,0)'); g.addColorStop(0.5, 'rgba(20,22,14,0.35)'); g.addColorStop(1, 'rgba(20,22,14,0)'); C.fillStyle = g; C.fillRect(Ls.r[0], PY(Ls, belt + 0.06), Ls.r[2] - Ls.r[0], PY(Ls, belt - 0.06) - PY(Ls, belt + 0.06));
    for (let i = 0; i < 60; i++) { const x = rr(O.tail, 1.9), [px, py] = P(Ls, x, rr(-0.1, 0.45)); blot(C, px, py, rr(8, 30), 'rgba(80,62,40,A)', rr(0.15, 0.35)); } C.restore(); }
  yield;
  // 8. top: bonnet seams, cowl, roof ribs + drip rails
  for (const s of [-1, 1]) seam(Lt, [[xF + 0.016, s * (B - 0.16)], [O.hoodF[0] - 0.03, s * (B - 0.16)]]);   // bonnet edges (the fender step)
  seam(Lt, [[xF + 0.016, -B + 0.16], [xF + 0.016, B - 0.16]]);
  for (const z of [-0.3, -0.1, 0.1, 0.3]) { const [a, b] = P(Lt, O.tail + 0.15, z - 0.025), [c, d] = P(Lt, O.ws[0] - 0.12, z + 0.025); H.fillStyle = grey(150); H.fillRect(a, b, c - a, d - b); }
  for (const s of [-1, 1]) seam(Lt, [[O.tail + 0.02, s * (B - 0.06)], [O.ws[0] - 0.02, s * (B - 0.06)]], false, 1.2);
  yield;
  // 9. front: mesh grille (no slots) + bezels; back: tailgate seams, hinges, blank plate
  const Lf = LAY.endF, Lb = LAY.endB, gy0 = O.noseB[1] + 0.03, gy1 = O.hoodF[1] - 0.06, gzz = B * 0.48;
  { const [a, b] = P(Lf, -gzz, gy1), [c, d] = P(Lf, gzz, gy0); C.fillStyle = 'rgba(22,22,20,0.95)'; C.fillRect(a, b, c - a, d - b); R.fillStyle = grey(190); R.fillRect(a, b, c - a, d - b);
    H.fillStyle = grey(70); H.fillRect(a, b, c - a, d - b); const st = 0.022 * ppm(Lf);
    H.strokeStyle = grey(200); H.lineWidth = 1.1; C.strokeStyle = 'rgba(70,72,70,0.9)'; C.lineWidth = 0.8;
    for (let x = a - (d - b); x < c; x += st) { for (const ctx of [H, C]) { ctx.save(); ctx.beginPath(); ctx.rect(a, b, c - a, d - b); ctx.clip(); ctx.beginPath(); ctx.moveTo(x, d); ctx.lineTo(x + (d - b), b); ctx.moveTo(x + (d - b), d); ctx.lineTo(x, b); ctx.stroke(); ctx.restore(); } }
    C.strokeStyle = 'rgba(30,30,26,0.9)'; C.lineWidth = 3; C.strokeRect(a - 2, b - 2, c - a + 4, d - b + 4); H.strokeStyle = grey(190); H.lineWidth = 3; H.strokeRect(a - 2, b - 2, c - a + 4, d - b + 4); }
  seam(Lb, [[-B + 0.155, 0.02], [-B + 0.155, belt - 0.02], [B - 0.155, belt - 0.02], [B - 0.155, 0.02]], true);   // tailgate between the tail lights
  for (const y of [0.12, 0.5]) raised(Lb, B - 0.27, y, B - 0.2, y + 0.06);
  { const [a, b] = P(Lb, -0.15, 0.3), [c, d] = P(Lb, 0.15, 0.17); C.fillStyle = 'rgba(30,30,28,0.85)'; C.fillRect(a, b, c - a, d - b); H.fillStyle = grey(100); H.fillRect(a, b, c - a, d - b); }
}
