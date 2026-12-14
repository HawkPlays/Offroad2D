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

// material kinds: c = vertex colour (sRGB; x the atlas), r = roughness x atlas, m = metalness, k = lamp (1 head, 2 tail, 3 amber), g = grunge atlas
const MAT = {
  paint: { c: '#ffffff', r: 1, m: 0 },
  well: { c: '#3a3329', r: 1.35, m: 0, g: 1 }, interior: { c: '#2c2c29', r: 1.3, m: 0, g: 1 }, seat: { c: '#3a3832', r: 1.35, m: 0, g: 1 },
  plastic: { c: '#3a3a36', r: 1.15, m: 0, g: 1 }, steel: { c: '#43464a', r: 0.95, m: 0.45, g: 1 }, frame: { c: '#2c2e30', r: 1.05, m: 0.3, g: 1 },
  rubber: { c: '#222221', r: 1.35, m: 0, g: 1 }, chrome: { c: '#9a9ea2', r: 0.55, m: 0.85, g: 1 }, oxide: { c: '#6e3426', r: 1.0, m: 0.25, g: 1 },
  rope: { c: '#c8b48a', r: 1.35, m: 0, g: 1 }, board: { c: '#5e5238', r: 1.25, m: 0, g: 1 }, mirror: { c: '#7d8a92', r: 0.2, m: 0.9, g: 1 },
  head: { c: '#e6e2d4', r: 0.3, m: 0, g: 1, k: 1 }, tail: { c: '#5a0c08', r: 0.35, m: 0, g: 1, k: 2 }, amber: { c: '#7a4410', r: 0.35, m: 0, g: 1, k: 3 },
  lens: { c: '#9a9a90', r: 0.25, m: 0.1, g: 1 },
};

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
  const hoodF = hood.reduce((m, p) => (p[0] + p[1] > m[0] + m[1] ? p : m)), noseB = hood.reduce((m, p) => (p[0] > m[0] + 1e-6 || (Math.abs(p[0] - m[0]) < 1e-6 && p[1] > m[1]) ? p : m));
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
    if (mat === 'glass') { part.g.push({ p: P.slice(), n: N.slice() }); return; }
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
function both(acc, name, g, mat, crease = 0) { acc.add(name, g, mat, crease); const m = flipWinding(mirZ(g)); acc.add(name, m, mat, crease); }
function flipWinding(g) {
  const h = g.index ? g.toNonIndexed() : g, P = h.attributes.position.array, N = h.attributes.normal && h.attributes.normal.array;
  for (let t = 0; t < P.length; t += 9) for (let k = 0; k < 3; k++) { const i = t + 3 + k, j = t + 6 + k, s = P[i]; P[i] = P[j]; P[j] = s; if (N) { const q = N[i]; N[i] = N[j]; N[j] = q; } }
  return h;
}
/** Flat polygon (x-y) as a two-sided-less sheet at z (normal +z), for glass panes. */
const sheet = (pts, z) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])))).translate(0, 0, z);

// ---- the build --------------------------------------------------------------------------------------------------------------
/** Build the Goat body for a physics shape. opts: { lite, tex (goatTextures() or null), lampM, tailM, paint (hex) }.
 *  Returns { group, parts (Map name -> on), setPart(name, on), tris, materials: { body, glass } }. */
export function buildGoat(shape, opts = {}) {
  const lite = !!opts.lite, tex = opts.tex || null, O = goatOutline(shape);
  const r = shape.wheelRadius, h = shape.halfTrack || 0.78, tw = shape.tyreWidth || 0.37, B = Math.max(0.3, h - tw / 2), F = (h - tw / 2 - 0.1) * 0.62;
  const ZO = h + tw * 0.3;                                             // flares cover most of the tyre tread (lugs stand past them)
  const acc = new Acc(tex, opts.paint || '#5f6e3d'), seg = lite ? 5 : 10, bevS = lite ? 1 : 3, arcN = lite ? 4 : 9;
  const { tail, roof, cowl, ws, hoodF, noseB, tip, frontBot, rearBot, rearTop, yb, wsAt, slantAt, rearAt } = O;
  const ys = -0.13, belt = 0.66, gT = B - 0.025;                     // sill, belt line, greenhouse outer face (tumblehome)
  const axles = (shape.axles || [{ x: 1.3, y0: -0.42, y1: -0.06 }, { x: -1.3, y0: -0.42, y1: -0.06 }]).slice().sort((p, q) => p.x - q.x);
  const arches = axles.map(a => goatArch(a.x, ys, r + 0.04, a.y1, arcN));
  const clipO = poly => clipHalf(clipHalf(poly, frontBot, tip), rearTop, rearBot);
  const inArch = (x, y) => axles.some(a => Math.abs(x - a.x) < r + 0.16 && y < a.y1 + r + 0.07);

  // body tub: sill with arches -> front -> nose -> hood -> cowl -> belt -> tail (CCW), clipped to the frame's nose slant + tail edge
  const tubTop = [];
  tubTop.push([noseB[0] - 0.004, noseB[1] - 0.08], [noseB[0] - 0.003, noseB[1]]);
  tubTop.push(...roundCorner(noseB, hoodF, cowl, 0.045, lite ? 2 : 4));
  tubTop.push([cowl[0] + 0.02, cowl[1] - 0.001], [cowl[0] - 0.012, belt], [tail + 0.004, belt], [tail + 0.004, rearTop[1]]);
  const tub = clipO([[rearAt(ys) + 0.002, ys], ...arches.flat(), [noseB[0] - 0.004, ys], ...tubTop]);
  const tubMat = (x, y, z, nx, ny, nz) => {
    if (ny < -0.6) return 'well';                                       // underside
    if (Math.abs(nz) < 0.35 && inArch(x, y) && y < belt - 0.1) return 'well';   // arch tunnels
    if (ny > 0.6 && x < cowl[0] - 0.02 && Math.abs(y - belt) < 0.02 && Math.abs(z) < gT - 0.002) return 'interior';   // floor seen through the glass
    return 'paint';
  };
  acc.add('body', extr(tub, -B, B, 0.022, bevS), tubMat, 40);

  // greenhouse: side panels with the window holes, roof slab, windscreen frame, rear panel (hollow: the cabin shows through the glass)
  const yW0 = 0.715, yW1 = 1.085, gb = belt - 0.005, gtop = roof - 0.04;
  const side = [[tail + 0.004, gb], [wsAt(gb), gb], [wsAt(gtop), gtop], [tail + 0.004, gtop]];
  const bPil = -0.40;                                                  // door rear edge (B pillar)
  const doorWin = [[bPil + 0.08, yW0], [wsAt(yW0) - 0.085, yW0], [wsAt(yW1) - 0.085, yW1], [bPil + 0.08, yW1]];
  const dw = [...roundCorner(doorWin[3], doorWin[0], doorWin[1], 0.03, 2), ...roundCorner(doorWin[0], doorWin[1], doorWin[2], 0.02, 2), ...roundCorner(doorWin[1], doorWin[2], doorWin[3], 0.02, 2), ...roundCorner(doorWin[2], doorWin[3], doorWin[0], 0.03, 2)];
  const qWin = rrect(tail + 0.2, yW0, bPil - 0.1, yW1, 0.05, lite ? 2 : 3);
  const holes = [dw.slice().reverse(), qWin.slice().reverse()];
  both(acc, 'body', extr(side, gT - 0.022, gT, 0, 1, holes), 'paint');
  const roofP = [[tail + 0.004, gtop - 0.006], [wsAt(gtop - 0.006), gtop - 0.006], ...roundCorner([wsAt(gtop - 0.006), gtop - 0.006], ws, [tail, roof], 0.02, 2), ...roundCorner([ws[0] - 0.1, roof], [tail + 0.004, roof], [tail + 0.004, gtop - 0.006], 0.04, lite ? 2 : 4)];
  acc.add('body', extr(roofP, -gT, gT, 0.02, bevS), (x, y, z, nx, ny) => (ny < -0.6 ? 'interior' : 'paint'), 40);
  const nWs = (() => { const dx = ws[0] - cowl[0], dy = ws[1] - cowl[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; })();   // windscreen outward normal
  const off = (p, d) => [p[0] - nWs[0] * d, p[1] - nWs[1] * d];
  const wsTop = [wsAt(gtop), gtop], wsBot = [wsAt(belt + 0.02), belt + 0.02];
  const pillar = [wsBot, wsTop, off(wsTop, 0.04), off(wsBot, 0.04)].reverse();
  both(acc, 'body', extr(pillar.reverse(), gT - 0.085, gT, 0.008, 1), 'paint', 40);
  const dWs = [(ws[0] - cowl[0]) / Math.hypot(ws[0] - cowl[0], ws[1] - cowl[1]), (ws[1] - cowl[1]) / Math.hypot(ws[0] - cowl[0], ws[1] - cowl[1])], along = (p, d) => [p[0] + dWs[0] * d, p[1] + dWs[1] * d];
  acc.add('body', extr([wsBot, along(wsBot, 0.05), off(along(wsBot, 0.05), 0.045), off(wsBot, 0.045)], -gT, gT, 0.006, 1), 'paint', 40);   // cowl bar
  acc.add('body', extr([along(wsTop, -0.05), wsTop, off(wsTop, 0.04), off(along(wsTop, -0.05), 0.04)], -gT, gT, 0.006, 1), 'paint', 40);   // header
  // rear panel (z-y shape extruded along -x) with the rear window
  const rw = rrect(-0.43, 0.74, 0.43, 1.07, 0.05, lite ? 2 : 3).reverse();
  const rs = new THREE.Shape([[-gT, gb], [gT, gb], [gT, gtop], [-gT, gtop]].map(p => new THREE.Vector2(...p))); rs.holes.push(new THREE.Path(rw.map(p => new THREE.Vector2(...p))));
  const rpG = new THREE.ExtrudeGeometry(rs, { depth: 0.022, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(tail + 0.026, 0, 0);
  acc.add('body', rpG, 'paint');

  // door hardware (hinges, handle: <= 5 mm proud), tail-light housings
  for (const yh of [0.06, 0.44]) both(acc, 'body', box(cowl[0] - 0.075, cowl[0] - 0.02, yh, yh + 0.065, B - 0.004, B + 0.004), 'steel');
  both(acc, 'body', box(bPil + 0.1, bPil + 0.24, 0.5, 0.53, B - 0.004, B + 0.004), 'plastic');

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

  // fenders / flares: a swept band round every arch (body side -> over the tyre's outer face), clipped to the outline
  const sec = [[-0.008, B - 0.012], [0.105, B - 0.012], [0.1, ZO - 0.035], [0.075, ZO], [0.01, ZO], [-0.008, ZO - 0.025]];
  for (const A of arches) {
    const pts = A.filter((p, i) => { const q = norm2(A, i); return O.inside(p[0] + q[0] * 0.105, p[1] + q[1] * 0.105, 0.012) && O.inside(p[0], p[1], 0.012); });
    both(acc, 'fenders', sweep(pts, sec), 'plastic', 50);
    if (!lite) for (let i = 1; i < pts.length - 1; i += 2) { const q = norm2(pts, i), p = pts[i]; both(acc, 'fenders', cyl([p[0] + q[0] * 0.055, p[1] + q[1] * 0.055, ZO - 0.004], [p[0] + q[0] * 0.055, p[1] + q[1] * 0.055, ZO + 0.004], 0.009, 6), 'chrome'); }
  }

  // bumpers: front wedge wings + a low centre beam (the winch sits in the gap), rear bar + hitch, D-rings
  const fw = [[1.84, 0.23], [Math.min(tip[0], noseB[0] + (tip[0] - noseB[0]) * (noseB[1] - 0.23) / (noseB[1] - tip[1])) - 0.003, 0.23], [tip[0] - 0.003, tip[1]], [slantAt(-0.04) - 0.003, -0.04], [1.84, -0.04]];
  both(acc, 'bumpers', extr(fw, 0.3, B, 0.012, 1), 'steel', 40);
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

  // rock sliders: rail along the rocker (outer face flush with the body side), struts to the frame
  const sx0 = axles[0].x + r + 0.12, sx1 = axles[1].x - r - 0.12, sy = yb + 0.035, sz = B - 0.035;
  both(acc, 'sliders', cyl([sx0, sy, sz], [sx1, sy, sz], 0.035, seg), 'steel');
  for (const x of [sx0 + 0.08, 0, sx1 - 0.08]) both(acc, 'sliders', box(x - 0.03, x + 0.03, sy - 0.025, sy + 0.025, F, sz), 'steel');
  both(acc, 'sliders', box(sx0, sx1, sy + 0.02, ys + 0.02, sz - 0.07, sz + 0.012), 'steel');

  // lights: round heads in the grille face (nose slant), amber parkers, red tails on the rear corners, rack pods (unlit)
  const nf = (() => { const dx = hoodF[0] - noseB[0], dy = hoodF[1] - noseB[1], l = Math.hypot(dx, dy); return [dy / l, -dx / l]; })();
  const onNose = y => [noseB[0] + (hoodF[0] - noseB[0]) * (y - noseB[1]) / (hoodF[1] - noseB[1]), y];
  for (const s of [-1, 1]) {
    const c = onNose(noseB[1] + 0.155), z = s * B * 0.7;
    acc.add('lights', cyl([c[0] - nf[0] * 0.02, c[1] - nf[1] * 0.02, z], [c[0] + nf[0] * 0.012, c[1] + nf[1] * 0.012, z], 0.092, lite ? 10 : 20), 'chrome');
    acc.add('lights', cyl([c[0] + nf[0] * 0.006, c[1] + nf[1] * 0.006, z], [c[0] + nf[0] * 0.016, c[1] + nf[1] * 0.016, z], 0.074, lite ? 10 : 20), 'head');
    const a = onNose(noseB[1] + 0.06); acc.add('lights', box(a[0] - 0.006, a[0] + 0.012, a[1] - 0.022, a[1] + 0.022, s * (B - 0.07) - 0.035, s * (B - 0.07) + 0.035), 'amber');
    acc.add('lights', box(tail - 0.012, tail + 0.01, 0.29, 0.52, s * (B - 0.12) - 0.055, s * (B - 0.12) + 0.055), 'tail');
    acc.add('lights', box(tail - 0.006, tail + 0.01, 0.275, 0.535, s * (B - 0.12) - 0.07, s * (B - 0.12) + 0.07), 'plastic');
  }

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

  // roof rack: feet, base + upper frame, cross bars, front hoop; cargo (hi-lift jack, 2 recovery boards); 2 lamp pods
  const rz = gT - 0.06, rx0 = tail + 0.1, rx1 = ws[0] - 0.06, y0 = roof + 0.06, y1 = roof + 0.17, tr = 0.018;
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
    const c = [rx1 - 0.02, y1 + 0.07, s * (rz - 0.04)];
    acc.add('rack', cyl([c[0] - 0.05, c[1], c[2]], [c[0] + 0.03, c[1], c[2]], 0.05, lite ? 10 : 16, 0.065), 'steel');
    acc.add('rack', cyl([c[0] + 0.03, c[1], c[2]], [c[0] + 0.036, c[1], c[2]], 0.058, lite ? 10 : 16), 'lens');
    acc.add('rack', box(c[0] - 0.03, c[0], y1 - 0.005, c[1] - 0.05, c[2] - 0.015, c[2] + 0.015), 'steel');
  }

  // ladder on the tail: rails from the rear bumper up into the rack, rungs, standoffs
  const lx = tail - 0.02;
  for (const s of [-1, 1]) {
    acc.add('ladder', tubePath([[lx, 0.125, s * 0.25], [lx, y0 - 0.06, s * 0.25], [lx + 0.02, y0, s * 0.25], [rx0 + 0.08, y0, s * 0.25]], 0.017, seg, 4), 'steel');
    for (const y of [0.62, 1.02]) acc.add('ladder', box(lx, tail + 0.03, y - 0.015, y + 0.015, s * 0.25 - 0.012, s * 0.25 + 0.012), 'steel');
  }
  for (let y = 0.32; y < y0 - 0.12; y += 0.21) acc.add('ladder', cyl([lx, y, -0.25], [lx, y, 0.25], 0.012, seg), 'steel');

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
    acc.add('interior', cyl([hx, belt, s * cz], [hx, cy, s * cz], cg, seg), 'frame');
    acc.add('interior', cyl([tail + 0.12, belt, s * cz], [tail + 0.12, cy, s * cz], cg, seg), 'frame');
    acc.add('interior', cyl([tail + 0.12, cy, s * cz], [wsAt(cy) - 0.06, cy, s * cz], cg, seg), 'frame');
    acc.add('interior', cyl([wsAt(cy) - 0.06, cy, s * cz], [wsAt(belt + 0.05) - 0.06, belt + 0.05, s * cz], cg, seg), 'frame');
  }
  acc.add('interior', cyl([hx, cy, -cz], [hx, cy, cz], cg, seg), 'frame');
  acc.add('interior', cyl([tail + 0.12, cy, -cz], [tail + 0.12, cy, cz], cg, seg), 'frame');
  acc.add('interior', cyl([hx, cy, cz], [tail + 0.12, belt + 0.06, cz], cg, seg), 'frame');
  acc.add('interior', cyl([hx, cy, -cz], [tail + 0.12, belt + 0.06, -cz], cg, seg), 'frame');

  // glass: far side first (sorted at merge), windscreen, rear window
  for (const s of [1, -1]) for (const H of [dw, qWin]) acc.add('glass', sheet(H, s * (gT - 0.011)), 'glass');
  const g0 = off(wsBot, 0.022), g1 = off(wsTop, 0.022), gz = gT - 0.085;
  const wsG = new THREE.BufferGeometry(); wsG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([g0[0], g0[1] + 0.03, -gz, g0[0], g0[1] + 0.03, gz, g1[0], g1[1], gz, g0[0], g0[1] + 0.03, -gz, g1[0], g1[1], gz, g1[0], g1[1], -gz]), 3)); wsG.computeVertexNormals();
  acc.add('glass', wsG, 'glass');
  acc.add('glass', new THREE.ShapeGeometry(new THREE.Shape(rw.map(p => new THREE.Vector2(...p)))).rotateY(-Math.PI / 2).translate(tail + 0.015, 0, 0), 'glass');

  return assemble(acc, tex, opts, lite);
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
  const U = { uHead: { value: opts.lampM ? opts.lampM.color : new THREE.Color(1, 1, 1) }, uTail: { value: opts.tailM ? opts.tailM.color : new THREE.Color(1, 0.05, 0.02) } };
  body.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, U);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 pbr; varying vec3 vPbr;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvPbr = pbr;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vPbr; uniform vec3 uHead, uTail;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vPbr.x, 0.05, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = vPbr.y;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  { float k = vPbr.z; totalEmissiveRadiance += (1.0 - step(0.5, abs(k - 1.0))) * uHead * 1.5 + (1.0 - step(0.5, abs(k - 2.0))) * uTail * 0.85 + (1.0 - step(0.5, abs(k - 3.0))) * uHead * vec3(0.8, 0.4, 0.06); }`);
  };
  body.customProgramCacheKey = () => 'goat-body' + (tex ? '-tex' : '');
  const glass = new THREE.MeshStandardMaterial({ color: 0x080c0f, roughness: 0.18, metalness: 0, transparent: true, opacity: 0.8, side: THREE.DoubleSide, envMapIntensity: 1.1 });
  const mBody = new THREE.Mesh(new THREE.BufferGeometry(), body), mGlass = new THREE.Mesh(new THREE.BufferGeometry(), glass);
  mBody.name = 'goat-body'; mGlass.name = 'goat-glass'; mGlass.renderOrder = 1; group.add(mBody, mGlass);
  const on = new Map(GOAT_PARTS.map(n => [n, true]));
  const G = { group, parts: on, materials: { body, glass }, lite, tris: 0, acc,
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
    const tri = []; for (const e of Gl) for (let t = 0; t < e.p.length; t += 9) tri.push({ z: (e.p[t + 2] + e.p[t + 5] + e.p[t + 8]) / 3, p: e.p.subarray(t, t + 9), n: e.n.subarray(t, t + 9) });
    tri.sort((a, b) => a.z - b.z);
    const gp = new Float32Array(tri.length * 9), gn = new Float32Array(tri.length * 9); tri.forEach((t, i) => { gp.set(t.p, 9 * i); gn.set(t.n, 9 * i); });
    const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(gp, 3)); gg.setAttribute('normal', new THREE.BufferAttribute(gn, 3)); gg.computeBoundingSphere();
    mGlass.geometry.dispose(); mGlass.geometry = gg;
    G.tris = (gb.attributes.position.count + gg.attributes.position.count) / 3;
  };
  rebuild();
  return G;
}

// ---- procedural textures ----------------------------------------------------------------------------------------------------
const TEXC = new Map();
/** Atlas textures (colour, normal, roughness) at size S (1024 full, 512 lite); null without a DOM. Cached per size + paint. */
export function goatTextures(S, paintHex, shape) {
  if (typeof document === 'undefined') return null;
  const key = S + paintHex; if (TEXC.has(key)) return TEXC.get(key);
  const mk = () => { const c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d', { willReadFrequently: true }); x.setTransform(S / 1024, 0, 0, S / 1024, 0, 0); return [c, x]; };
  const [cC, C] = mk(), [cH, H] = mk(), [cR, R] = mk();
  paintAtlas(C, H, R, paintHex, shape ? goatOutline(shape) : null, shape);
  const nC = normalFromHeight(cH, S, 3.2);
  const T = (c, srgb) => { const t = new (THREE.CanvasTexture)(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const out = { map: T(cC, true), normal: T(nC, false), rough: T(cR, false) };
  TEXC.set(key, out); return out;
}

function normalFromHeight(cH, S, k) {
  const src = cH.getContext('2d').getImageData(0, 0, S, S).data, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d'), img = x.createImageData(S, S), d = img.data, hs = (i, j) => src[4 * (Math.min(S - 1, Math.max(0, j)) * S + Math.min(S - 1, Math.max(0, i)))] / 255;
  const s = k * S / 1024;
  for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
    const dx = (hs(i + 1, j) - hs(i - 1, j)) * s, dy = (hs(i, j + 1) - hs(i, j - 1)) * s;   // canvas y down = -v
    let nx = -dx, ny = dy, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const o = 4 * (j * S + i); d[o] = (nx * 0.5 + 0.5) * 255; d[o + 1] = (ny * 0.5 + 0.5) * 255; d[o + 2] = (nz * 0.5 + 0.5) * 255; d[o + 3] = 255;
  }
  x.putImageData(img, 0, 0); return c;
}

function paintAtlas(C, H, R, paintHex, O, shape) {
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
  // 2. mottling + sun fade + grain
  for (const L of PAINT) {
    clipTo(C, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1];
    for (let i = 0; i < w * hh / 900; i++) blot(C, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(8, 60), rnd() < 0.5 ? shade(1.18) : shade(0.82), rr(0.05, 0.14));
    if (L === LAY.top) { C.fillStyle = 'rgba(150,148,125,0.1)'; C.fillRect(L.r[0], L.r[1], w, hh); }
    if (L === LAY.side) { const g = C.createLinearGradient(0, PY(L, 1.25), 0, PY(L, 0.6)); g.addColorStop(0, 'rgba(160,158,135,0.1)'); g.addColorStop(1, 'rgba(175,170,140,0)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], w, hh); }
    C.globalAlpha = 0.07; C.fillStyle = grain(C); C.fillRect(L.r[0], L.r[1], w, hh); C.globalAlpha = 1; C.restore();
    clipTo(H, L); H.globalAlpha = 0.05; H.fillStyle = grain(H); H.fillRect(L.r[0], L.r[1], w, hh); H.globalAlpha = 1; H.restore();
  }
  for (const L of GR) {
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
    path(H, L, pts, close); H.strokeStyle = grey(40); H.lineWidth = w; H.stroke();
    path(C, L, pts, close); C.strokeStyle = 'rgba(20,22,14,0.55)'; C.lineWidth = w * 0.8; C.stroke();
    path(R, L, pts, close); R.strokeStyle = grey(215); R.lineWidth = w; R.stroke();
  };
  const raised = (L, x0, y0, x1, y1, v = 190) => { const [a, b] = P(L, x0, y1), [c, d] = P(L, x1, y0); H.fillStyle = grey(v); H.fillRect(a, b, c - a, d - b); C.fillStyle = 'rgba(40,42,36,0.5)'; C.fillRect(a, b, c - a, d - b); };
  // 3. side: panel lines, door, hinges, fuel door, body crease, window rubbers, tail-light housing
  const wsAt = O.wsAt, cw = O.cowl;
  seam(Ls, [[bPil, -0.085], [bPil, gtop - 0.01]]); seam(Ls, [[bPil, -0.085], [cw[0] - 0.01, -0.085], [cw[0] - 0.01, belt]]);
  seam(Ls, [[bPil, gtop - 0.035], [wsAt(gtop - 0.035) - 0.05, gtop - 0.035]]);
  seam(Ls, [[cw[0] + 0.04, belt + 0.01], [O.hoodF[0] - 0.03, O.hoodF[1] - 0.07]]);                       // hood / fender seam
  seam(Ls, [[cw[0] + 0.03, belt], [cw[0] + 0.03, 0.2]]);                                                   // cowl / fender seam
  seam(Ls, [[O.tail, 0.53], [bPil - 0.02, 0.53]], false, 1.1);                                               // tub crease
  for (const yh of [0.06, 0.44]) raised(Ls, cw[0] - 0.075, yh, cw[0] - 0.02, yh + 0.065);
  { const [fx, fy] = P(Ls, -1.6, 0.36), rad = 0.055 * ppm(Ls); H.beginPath(); H.arc(fx, fy, rad, 0, 7); H.strokeStyle = grey(50); H.lineWidth = 1.6; H.stroke(); C.beginPath(); C.arc(fx, fy, rad, 0, 7); C.strokeStyle = 'rgba(25,25,18,0.6)'; C.lineWidth = 1.2; C.stroke(); }
  for (const win of [[bPil + 0.08, 0.715, wsAt(0.715) - 0.085, 1.085], [O.tail + 0.2, 0.715, bPil - 0.1, 1.085]]) {
    const [a, b] = P(Ls, win[0] - 0.02, win[3] + 0.02), [c, d] = P(Ls, win[2] + 0.02, win[1] - 0.02);
    C.strokeStyle = 'rgba(18,18,16,0.9)'; C.lineWidth = 3.5; C.strokeRect(a, b, c - a, d - b); H.strokeStyle = grey(165); H.lineWidth = 3; H.strokeRect(a, b, c - a, d - b);
  }
  // 4. dents (height) on the lower panels
  for (let i = 0; i < 26; i++) { const x = rr(O.tail + 0.1, 1.8), y = rr(-0.05, 0.5), [px, py] = P(Ls, x, y), rad = rr(0.02, 0.08) * ppm(Ls); blot(H, px, py, rad, 'rgba(70,70,70,A)', rr(0.3, 0.7)); blot(H, px - rad * 0.3, py - rad * 0.3, rad * 0.6, 'rgba(200,200,200,A)', 0.25); }
  // 5. edge wear: chips along the outlines (more low down and round the door), a lighter rub band
  const chipAlong = (L, pts, dens, band = 0.012) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(len * 140);
      for (let k = 0; k < n; k++) {
        const u = k / n, x = a[0] + (b[0] - a[0]) * u, y = a[1] + (b[1] - a[1]) * u, low = L === Ls ? Math.max(0, Math.min(1, (0.4 - y) / 0.5)) : 0.5;
        if (rnd() > dens * (0.35 + 0.9 * low)) continue;
        const [px, py] = P(L, x + rr(-band, band), y + rr(-band, band)), s = rr(1, rnd() < 0.1 ? 6 : 3), bare = rnd() < 0.3;
        C.fillStyle = bare ? `rgba(150,146,135,${rr(0.6, 0.95)})` : `rgba(118,116,98,${rr(0.5, 0.9)})`; C.beginPath(); C.ellipse(px, py, s, s * rr(0.4, 1), rr(0, 3), 0, 7); C.fill();
        R.fillStyle = grey(bare ? 120 : 200); R.beginPath(); R.ellipse(px, py, s, s * 0.7, 0, 0, 7); R.fill();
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
  // 6. rust: streaks from hinges, door corners, window corners, the drip rail; blotches at the sill and round the arches
  const streak = (L, x, y, len, w = 2.2) => {
    const [px, py] = P(L, x, y), l = len * ppm(L), g = C.createLinearGradient(px, py, px, py + l); g.addColorStop(0, `rgba(110,52,20,${rr(0.6, 0.95)})`); g.addColorStop(0.6, 'rgba(100,50,22,0.35)'); g.addColorStop(1, 'rgba(100,50,22,0)');
    C.fillStyle = g; C.fillRect(px - w / 2, py, w, l); R.fillStyle = grey(225, 0.7); R.fillRect(px - w / 2, py, w, l * 0.6);
  };
  const rustSpot = (L, x, y, s) => { const [px, py] = P(L, x, y); blot(C, px, py, s * 1.8, 'rgba(95,52,24,A)', 0.55); blot(C, px, py, s, 'rgba(60,30,14,A)', 0.8); blot(R, px, py, s * 1.5, 'rgba(235,235,235,A)', 0.8); blot(H, px, py, s, 'rgba(90,90,90,A)', 0.4); };
  for (const yh of [0.06, 0.44]) for (let k = 0; k < 3; k++) streak(Ls, cw[0] - rr(0.03, 0.07), yh, rr(0.06, 0.2));
  for (const x of [bPil + 0.08, wsAt(0.715) - 0.085, O.tail + 0.2, bPil - 0.1]) for (let k = 0; k < 3; k++) streak(Ls, x + rr(-0.02, 0.02), 0.71, rr(0.08, 0.3), rr(1.4, 2.8));
  for (let i = 0; i < 34; i++) streak(Ls, rr(O.tail + 0.05, O.ws[0]), gtop - 0.005, rr(0.05, 0.3), rr(1.2, 2.6));
  for (let i = 0; i < 40; i++) rustSpot(Ls, rr(O.tail + 0.05, 1.9), rr(ys + 0.01, 0.06), rr(2, 7));
  rustSpot(Ls, bPil + 0.03, -0.07, 4); rustSpot(Ls, cw[0] - 0.03, -0.07, 4); rustSpot(Ls, -1.6, 0.31, 3); for (let k = 0; k < 4; k++) streak(Ls, -1.6 + rr(-0.04, 0.04), 0.31, rr(0.05, 0.15));
  for (let i = 0; i < 18; i++) rustSpot(Lt, rr(O.tail, O.hoodF[0]), (rnd() < 0.5 ? -1 : 1) * rr(B - 0.08, B), rr(1, 3.5));
  for (const L of [LAY.endF, LAY.endB]) for (let i = 0; i < 8; i++) rustSpot(L, rr(-B, B), rr(ys, 0.25), rr(1.5, 4));
  // 7. mud: darker toward the bottom, splatter + drips round the arches, dust on the top
  for (const L of [Ls, LAY.endF, LAY.endB]) {
    clipTo(C, L); clipTo(R, L);
    const g = C.createLinearGradient(0, PY(L, 0.42), 0, PY(L, ys - 0.02)); g.addColorStop(0, 'rgba(74,58,40,0)'); g.addColorStop(0.35, 'rgba(74,58,40,0.45)'); g.addColorStop(0.7, 'rgba(62,48,32,0.78)'); g.addColorStop(1, 'rgba(48,37,25,0.95)');
    C.fillStyle = g; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    const gr = R.createLinearGradient(0, PY(L, 0.4), 0, PY(L, ys)); gr.addColorStop(0, grey(240, 0)); gr.addColorStop(1, grey(240, 0.9)); R.fillStyle = gr; R.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    for (let i = 0; i < 420; i++) { const x = L === Ls ? rr(-2.05, 2.05) : rr(-0.7, 0.7), y = ys + Math.pow(rnd(), 2.2) * 0.75, [px, py] = P(L, x, y), s = rr(0.8, 4.2); C.fillStyle = `rgba(${rr(55, 85) | 0},${rr(44, 64) | 0},${rr(30, 44) | 0},${rr(0.4, 0.85)})`; C.beginPath(); C.ellipse(px, py, s, s * rr(0.5, 1), rr(0, 3), 0, 7); C.fill(); }
    for (let i = 0; i < 40; i++) { const x = L === Ls ? rr(-2.05, 2.05) : rr(-0.7, 0.7), y = rr(0.0, 0.35), [px, py] = P(L, x, y), l = rr(4, 18); const g2 = C.createLinearGradient(px, py, px, py + l); g2.addColorStop(0, 'rgba(58,46,32,0.6)'); g2.addColorStop(1, 'rgba(58,46,32,0)'); C.fillStyle = g2; C.fillRect(px - 0.7, py, 1.4, l); }
    C.restore(); R.restore();
  }
  for (const ax of (shape && shape.axles) || []) {                                                       // spray fan above + behind each arch
    for (let i = 0; i < 420; i++) { const a = rr(0.15, Math.PI - 0.15), d = rr(0.5, 0.95), x = ax.x + Math.cos(a) * d * 1.05 - (rnd() < 0.6 ? rr(0, 0.25) : 0), y = -0.06 + Math.sin(a) * d * 0.75; if (y > belt) continue;
      const [px, py] = P(Ls, x, y), s = rr(0.7, 3.2); C.fillStyle = `rgba(${rr(50, 80) | 0},${rr(40, 60) | 0},${rr(28, 40) | 0},${rr(0.35, 0.8)})`; C.beginPath(); C.ellipse(px, py, s, s * 0.7, a, 0, 7); C.fill(); }
  }
  clipTo(C, Lt); { const w = Lt.r[2] - Lt.r[0], hh = Lt.r[3] - Lt.r[1]; for (let i = 0; i < 160; i++) blot(C, Lt.r[0] + rnd() * w, Lt.r[1] + rnd() * hh, rr(6, 40), 'rgba(150,138,110,A)', rr(0.05, 0.16));
    const [cx] = P(Lt, cw[0] + 0.05, 0); const g = C.createLinearGradient(cx, 0, cx + 0.25 * ppm(Lt), 0); g.addColorStop(0, 'rgba(120,108,82,0.45)'); g.addColorStop(1, 'rgba(120,108,82,0)'); C.fillStyle = g; C.fillRect(cx, Lt.r[1], 0.25 * ppm(Lt), hh); }
  C.restore();
  { clipTo(C, Ls); const g = C.createLinearGradient(0, PY(Ls, belt + 0.06), 0, PY(Ls, belt - 0.06)); g.addColorStop(0, 'rgba(20,22,14,0)'); g.addColorStop(0.5, 'rgba(20,22,14,0.35)'); g.addColorStop(1, 'rgba(20,22,14,0)'); C.fillStyle = g; C.fillRect(Ls.r[0], PY(Ls, belt + 0.06), Ls.r[2] - Ls.r[0], PY(Ls, belt - 0.06) - PY(Ls, belt + 0.06));
    for (let i = 0; i < 60; i++) { const x = rr(O.tail, 1.9), [px, py] = P(Ls, x, rr(-0.1, 0.45)); blot(C, px, py, rr(8, 30), 'rgba(80,62,40,A)', rr(0.15, 0.35)); } C.restore(); }
  // 8. top: hood seams + vents, cowl, roof ribs + drip rails
  for (const s of [-1, 1]) seam(Lt, [[cw[0] + 0.04, s * (B - 0.06)], [O.hoodF[0] - 0.02, s * (B - 0.06)]]);
  seam(Lt, [[cw[0] + 0.04, -B + 0.06], [cw[0] + 0.04, B - 0.06]]);
  for (const s of [-1, 1]) for (let i = 0; i < 6; i++) { const x = 1.25 + i * 0.045, z = s * 0.26; seam(Lt, [[x, z - 0.1], [x, z + 0.1]], false, 2); const [a, b] = P(Lt, x + 0.012, z - 0.1), [c, d] = P(Lt, x + 0.02, z + 0.1); H.fillStyle = grey(175); H.fillRect(a, b, c - a, d - b); }
  for (const z of [-0.3, -0.1, 0.1, 0.3]) { const [a, b] = P(Lt, O.tail + 0.15, z - 0.025), [c, d] = P(Lt, O.ws[0] - 0.12, z + 0.025); H.fillStyle = grey(150); H.fillRect(a, b, c - a, d - b); }
  for (const s of [-1, 1]) seam(Lt, [[O.tail + 0.02, s * (B - 0.06)], [O.ws[0] - 0.02, s * (B - 0.06)]], false, 1.2);
  // 9. front: mesh grille (no slots) + bezels; back: tailgate seams, hinges, blank plate
  const Lf = LAY.endF, Lb = LAY.endB, gy0 = O.noseB[1] + 0.03, gy1 = O.hoodF[1] - 0.06, gzz = B * 0.48;
  { const [a, b] = P(Lf, -gzz, gy1), [c, d] = P(Lf, gzz, gy0); C.fillStyle = 'rgba(22,22,20,0.95)'; C.fillRect(a, b, c - a, d - b); R.fillStyle = grey(190); R.fillRect(a, b, c - a, d - b);
    H.fillStyle = grey(70); H.fillRect(a, b, c - a, d - b); const st = 0.022 * ppm(Lf);
    H.strokeStyle = grey(200); H.lineWidth = 1.1; C.strokeStyle = 'rgba(70,72,70,0.9)'; C.lineWidth = 0.8;
    for (let x = a - (d - b); x < c; x += st) { for (const ctx of [H, C]) { ctx.save(); ctx.beginPath(); ctx.rect(a, b, c - a, d - b); ctx.clip(); ctx.beginPath(); ctx.moveTo(x, d); ctx.lineTo(x + (d - b), b); ctx.moveTo(x + (d - b), d); ctx.lineTo(x, b); ctx.stroke(); ctx.restore(); } }
    C.strokeStyle = 'rgba(30,30,26,0.9)'; C.lineWidth = 3; C.strokeRect(a - 2, b - 2, c - a + 4, d - b + 4); H.strokeStyle = grey(190); H.lineWidth = 3; H.strokeRect(a - 2, b - 2, c - a + 4, d - b + 4); }
  seam(Lb, [[-B + 0.08, 0.02], [-B + 0.08, belt - 0.02], [B - 0.08, belt - 0.02], [B - 0.08, 0.02]], true);
  for (const y of [0.12, 0.5]) raised(Lb, B - 0.1, y, B - 0.04, y + 0.06);
  { const [a, b] = P(Lb, -0.15, 0.3), [c, d] = P(Lb, 0.15, 0.17); C.fillStyle = 'rgba(30,30,28,0.85)'; C.fillRect(a, b, c - a, d - b); H.fillStyle = grey(100); H.fillRect(a, b, c - a, d - b); }
}
