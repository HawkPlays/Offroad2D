// engine/gl-rigkit.js — the rig-model kit: what every code-built rig body shares (gl-goat.js, gl-buggy.js, ...; docs/renderer-gl-rigkit.md).
// Material kinds, the atlas layout, 2D outline helpers, the part accumulator (named, toggleable parts), primitives (extrusions,
// tubes, sweeps), the merge into 2 draw calls (opaque body: atlas x vertex colour + per-vertex roughness / metal / lamp kind; glass),
// the atlas paint tools (worn paint, wear / rust / dirt masks, exportable) and the part / attach-point vocabulary. Render only.
import * as THREE from './vendor/three.mjs';

// material kinds: c = vertex colour (sRGB; x the atlas; x = an extra brightness factor when textured), r = roughness x atlas, m = metalness, k = lamp (1 head, 2 tail, 3 amber,
// 4 reverse; tail / reverse k +- 0.3 = glow weight 1 + 2.5 x the offset: the reflector cells), g = grunge atlas
export const MAT = {
  paint: { c: '#ffffff', r: 1, m: 0 },
  well: { c: '#3a3329', r: 1.35, m: 0, g: 1 }, interior: { c: '#2c2c29', r: 1.3, m: 0, g: 1 }, seat: { c: '#3a3832', r: 1.35, m: 0, g: 1 },
  plastic: { c: '#3a3a36', r: 1.15, m: 0, g: 1 }, steel: { c: '#43464a', r: 0.95, m: 0.45, g: 1 }, frame: { c: '#2c2e30', r: 1.05, m: 0.3, g: 1 },
  rubber: { c: '#222221', r: 1.35, m: 0, g: 1 }, chrome: { c: '#9a9ea2', r: 0.55, m: 0.85, g: 1 }, oxide: { c: '#6e3426', r: 1.0, m: 0.25, g: 1 },
  rope: { c: '#6a6d6f', r: 0.75, m: 0.55, g: 1 }, board: { c: '#5e5238', r: 1.25, m: 0, g: 1 }, mirror: { c: '#7d8a92', r: 0.2, m: 0.9, g: 1 },
  head: { c: '#e6e2d4', r: 0.3, m: 0, g: 1, k: 1 }, tail: { c: '#5a0c08', r: 0.2, m: 0, g: 1, k: 2 }, amber: { c: '#7a4410', r: 0.35, m: 0, g: 1, k: 3 },
  reflector: { c: '#d6d6d0', r: 0.22, m: 0.9, g: 1, k: 1 },
  lens: { c: '#9a9a90', r: 0.25, m: 0.1, g: 1 }, cage: { c: '#55575a', r: 0.75, m: 0.5, g: 1 }, bezel: { c: '#1c1c1b', r: 0.45, m: 0.05, g: 1 },
  // tube-chassis rigs: worn dark grey powder-coat tube (cageD; cageW = white), the back of a painted panel, bare armour plate, mesh / radiator core, accents
  cageD: { c: '#5a5c5e', r: 0.8, m: 0.3, g: 1 }, cageW: { c: '#e9e6dc', r: 0.9, m: 0.05, g: 1, x: 1.75 }, panelIn: { c: '#23262c', r: 1.2, m: 0.1, g: 1 }, armor: { c: '#70747a', r: 0.8, m: 0.55, g: 1 },
  mesh: { c: '#141516', r: 1.1, m: 0.2, g: 1 }, red: { c: '#8a2218', r: 0.6, m: 0.05, g: 1 }, alloy: { c: '#8c9096', r: 0.6, m: 0.7, g: 1 },
  // smooth kinds (u: every vertex samples the atlas' clean swatch, K.clean(): no scuffs, flat normal): polished stack pipe, its
  // satin heat shield, a pipe's sooty inside, clean black trim (lamp housings, grille bars), smooth cast steel
  polish: { c: '#f2f4f5', r: 0.24, m: 0.62, g: 1, u: 1 }, shield: { c: '#7c8086', r: 0.55, m: 0.6, g: 1, u: 1 }, soot: { c: '#0c0c0c', r: 1.3, m: 0, g: 1, u: 1 },
  trim: { c: '#1a1a1a', r: 0.6, m: 0.05, g: 1, u: 1 }, satin: { c: '#34363a', r: 0.5, m: 0.35, g: 1, u: 1 }, cast: { c: '#44474c', r: 0.8, m: 0.5, g: 1, u: 1 },
  lampBowl: { c: '#f4f2ea', r: 0.35, m: 0.1, g: 1, u: 1, k: 1 },
};
/** Atlas px of the clean swatch centre (a flat patch in the grunge end region's bottom corner, painted by atlasPainter clean()). */
export const CLEAN = [1010, 1010];
// tail-light lens cells tl0..tl6 (red) / rv0..rv6 (clear reverse): darker -> brighter, glow weight 0.25 -> 1.75
for (let q = 0; q < 7; q++) {
  const t = q / 6, c = (a, b) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
  MAT['tl' + q] = { c: c('#480806', '#8a1a10'), r: 0.16, m: 0.04, g: 1, k: 2 + (q - 3) * 0.1 };
  MAT['rv' + q] = { c: c('#8e8c86', '#dcd8cc'), r: 0.14, m: 0.08, g: 1, k: 4 + (q - 3) * 0.1 };
}

// glass pass kinds: tint (sRGB) + alpha per vertex, bottom -> top of each pane (windows: the ground reflection below, sky above;
// clearer low down, so the seats + cage show through; plain old glass, not a tint: the shader adds the wear); lamp covers:
// clear, glossy, flat
export const GLASS = { glass: { c: new THREE.Color('#0c1110'), c1: new THREE.Color('#29322f'), a: 0.48, a1: 0.7 }, lampGlass: { c: new THREE.Color('#e4ecee'), a: 0.16 } };

// ---- atlas layout (px in a 1024 square, canvas y down; a = horizontal coord, b = vertical, metres) --------------------------
export const LAY = {
  side: { r: [0, 0, 1024, 410], a: [-2.1, 2.1], b: [1.3, -0.25] }, top: { r: [0, 410, 1024, 614], a: [-2.1, 2.1], b: [-0.7, 0.7] },
  endF: { r: [0, 614, 512, 778], a: [-0.7, 0.7], b: [1.3, -0.25] }, endB: { r: [512, 614, 1024, 778], a: [0.7, -0.7], b: [1.3, -0.25] },
  gSide: { r: [0, 778, 512, 1024], a: [-2.1, 2.1], b: [1.3, -0.25] }, gTop: { r: [512, 778, 768, 1024], a: [-2.1, 2.1], b: [-0.7, 0.7] },
  gEnd: { r: [768, 778, 1024, 1024], a: [-0.7, 0.7], b: [1.3, -0.25] },
};
export const PAD = 3;
export const PX = (L, a) => L.r[0] + PAD + (a - L.a[0]) / (L.a[1] - L.a[0]) * (L.r[2] - L.r[0] - 2 * PAD);
export const PY = (L, b) => L.r[1] + PAD + (b - L.b[0]) / (L.b[1] - L.b[0]) * (L.r[3] - L.r[1] - 2 * PAD);
/** The same atlas regions for another rig's size: metre ranges x [x0, x1] (along), y [yTop, yBottom], z [-z, z] (across). */
export const makeLay = (x, y, z) => { const o = {}; for (const k in LAY) { const L = LAY[k], top = k === 'top' || k === 'gTop', end = k.includes('nd');
  o[k] = { r: L.r, a: end ? (k === 'endB' ? [z, -z] : [-z, z]) : x.slice(), b: top ? [-z, z] : y.slice() }; } return o; };

// ---- 2D helpers -----------------------------------------------------------------------------------------------------------
export function clipHalf(poly, a, b) {                                      // keep the part of poly on the LEFT of a -> b
  const out = [], side = p => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length], sp = side(p), sq = side(q);
    if (sp >= 0) out.push(p);
    if ((sp >= 0) !== (sq >= 0)) { const t = sp / (sp - sq); out.push([p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]); }
  }
  return out;
}
export const leftOf = (p, a, b, tol = 0) => ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / Math.hypot(b[0] - a[0], b[1] - a[1]) >= -tol;
export function roundCorner(a, c, b, r, n) {                                 // corner c between a and b replaced by an arc of radius r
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
export function rrect(x0, y0, x1, y1, r, n = 3, cw = false) {               // rounded rectangle (CCW; cw = hole winding)
  const P = [], c = [[x1 - r, y0 + r, -Math.PI / 2], [x1 - r, y1 - r, 0], [x0 + r, y1 - r, Math.PI / 2], [x0 + r, y0 + r, Math.PI]];
  for (const [cx, cy, a0] of c) for (let i = 0; i <= n; i++) { const a = a0 + Math.PI / 2 * i / n; P.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
  return cw ? P.reverse() : P;
}

/** Smooth normals of a non-indexed mesh within `deg` of each face (numeric position keys: fast enough for a build on the phone). */
export function creaseNormals(geo, deg) {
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
export class Acc {
  /** lift (m): the model is drawn in its own body frame and stored `lift` higher in the chassis frame (a lifted body over the
   *  physics hubs: atlas uv + material fns keep the body frame). */
  constructor(tex, paintHex, parts, lay = LAY, lift = 0) { this.tex = tex; this.paint = paintHex; this.lay = lay; this.lift = lift; this.parts = new Map(parts.map(n => [n, { o: [], g: [] }])); }
  /** Add geometry to part `name`: material kind `mat`, or fn(cx, cy, cz, nx, ny, nz) -> kind per triangle. crease (deg) = smooth normals under it. */
  add(name, geo, mat, crease = 0) {
    let g = geo.index ? geo.toNonIndexed() : geo; if (!g.attributes.normal) g.computeVertexNormals();
    if (crease) creaseNormals(g, crease);
    const P = g.attributes.position.array, N = g.attributes.normal.array, part = this.parts.get(name), LAY = this.lay, n = P.length / 9;
    const up = () => { const q = P.slice(); if (this.lift) for (let i = 1; i < q.length; i += 3) q[i] += this.lift; return q; };
    if (mat === 'glass' || mat === 'lampGlass') { part.g.push({ p: up(), n: N.slice(), k: GLASS[mat] }); return; }
    const uv = new Float32Array(n * 6), col = new Float32Array(n * 9), pbr = new Float32Array(n * 9);
    for (let t = 0; t < n; t++) {
      const a = 9 * t, ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], vx = P[a + 6] - P[a], vy = P[a + 7] - P[a + 1], vz = P[a + 8] - P[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
      const kind = typeof mat === 'function' ? mat((P[a] + P[a + 3] + P[a + 6]) / 3, (P[a + 1] + P[a + 4] + P[a + 7]) / 3, (P[a + 2] + P[a + 5] + P[a + 8]) / 3, nx, ny, nz) : mat;
      const M = MAT[kind] || MAT.paint, ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz);
      const L = az >= ax && az >= ay ? (M.g ? LAY.gSide : LAY.side) : ay >= ax ? (M.g ? LAY.gTop : LAY.top) : (M.g ? LAY.gEnd : nx > 0 ? LAY.endF : LAY.endB);
      const c = colOf(kind === 'paint' && !this.tex ? this.paint : M.c);
      const cx = this.tex ? M.x || 1 : 1;                              // x: brightness over the (mid-grey) grunge atlas (white parts)
      for (let k = 0; k < 3; k++) {
        const x = P[a + 3 * k], y = P[a + 3 * k + 1], z = P[a + 3 * k + 2];
        const A = L === LAY.side || L === LAY.gSide || L === LAY.top || L === LAY.gTop ? x : z, B = L === LAY.top || L === LAY.gTop ? z : y;
        if (M.u) { uv[6 * t + 2 * k] = CLEAN[0] / 1024; uv[6 * t + 2 * k + 1] = 1 - CLEAN[1] / 1024; }   // smooth kinds: the atlas' clean swatch
        else { uv[6 * t + 2 * k] = PX(L, A) / 1024; uv[6 * t + 2 * k + 1] = 1 - PY(L, B) / 1024; }
        col[a + 3 * k] = c.r * cx; col[a + 3 * k + 1] = c.g * cx; col[a + 3 * k + 2] = c.b * cx;
        pbr[a + 3 * k] = M.r; pbr[a + 3 * k + 1] = M.m; pbr[a + 3 * k + 2] = M.k || 0;
      }
    }
    part.o.push({ p: up(), n: N.slice(), uv, col, pbr });
  }
}

// primitive geometry helpers (chassis frame)
export const extr = (pts, z0, z1, bev = 0, seg = 2, holes = []) => {
  const s = new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(p[0], p[1]))));
  const d = Math.max(1e-3, z1 - z0 - 2 * bev);
  const g = new THREE.ExtrudeGeometry(s, bev > 0 ? { depth: d, bevelEnabled: true, bevelThickness: bev, bevelSize: bev, bevelOffset: -bev, bevelSegments: seg, curveSegments: 1 } : { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 });
  return g.translate(0, 0, bev > 0 ? z0 + bev : z0);
};
export const box = (x0, x1, y0, y1, z0, z1) => new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
const UPV = new THREE.Vector3(0, 1, 0);
export function cyl(a, b, r, seg = 8, r2 = r, caps = true) {                  // cylinder from point a to b
  const A = new THREE.Vector3(...a), D = new THREE.Vector3(...b).sub(A), n = D.length();
  return new THREE.CylinderGeometry(r2, r, n, seg, 1, !caps).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(UPV, D.normalize())).translate(A.x + D.x * n / 2, A.y + D.y * n / 2, A.z + D.z * n / 2);
}
export function tubePath(pts, r, seg = 8, per = 6) {                         // bent tube through points (rounded corners)
  const c = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p)), false, 'centripetal', 0.2);
  return new THREE.TubeGeometry(c, per * (pts.length - 1), r, seg, false);
}
export const mirZ = g => g.clone().scale(1, 1, -1);                         // far-side copy (winding fixed by toNonIndexed + flip below)
export function both(acc, name, g, mat, crease = 0) {                       // + the far-side mirror (normals mirrored, not re-creased)
  const h = g.index ? g.toNonIndexed() : g; if (!h.attributes.normal) h.computeVertexNormals(); if (crease) creaseNormals(h, crease);
  acc.add(name, h, mat); acc.add(name, flipWinding(mirZ(h)), mat);
}
export function flipWinding(g) {
  const h = g.index ? g.toNonIndexed() : g, P = h.attributes.position.array, N = h.attributes.normal && h.attributes.normal.array;
  for (let t = 0; t < P.length; t += 9) for (let k = 0; k < 3; k++) { const i = t + 3 + k, j = t + 6 + k, s = P[i]; P[i] = P[j]; P[j] = s; if (N) { const q = N[i]; N[i] = N[j]; N[j] = q; } }
  return h;
}
/** Bent tube through 3D points: straight runs, every inner corner rounded (radius `bend`, n steps), a ring of `seg` sides swept
 *  along it (parallel transport: no twist), smooth normals. Ends are open (bury them in a joint) unless caps. Tube frames. */
export function pipe(pts, r, seg = 6, bend = 0.07, n = 2, caps = false) {
  const V = pts.map(p => new THREE.Vector3(p[0], p[1], p[2])), path = [V[0].clone()];
  for (let i = 1; i < V.length - 1; i++) {
    const c = V[i], u = V[i - 1].clone().sub(c), v = V[i + 1].clone().sub(c), lu = u.length(), lv = v.length(); u.normalize(); v.normalize();
    const ang = Math.acos(Math.max(-1, Math.min(1, u.dot(v))));
    if (!(ang < Math.PI - 0.03) || bend <= 0 || n < 1) { path.push(c.clone()); continue; }
    const t = Math.min(bend / Math.tan(ang / 2), lu * 0.45, lv * 0.45), p0 = c.clone().addScaledVector(u, t), p1 = c.clone().addScaledVector(v, t);
    for (let k = 0; k <= n; k++) { const q = k / n; path.push(p0.clone().multiplyScalar((1 - q) * (1 - q)).addScaledVector(c, 2 * q * (1 - q)).addScaledVector(p1, q * q)); }
  }
  path.push(V[V.length - 1].clone());
  const m = path.length, N = new THREE.Vector3(0, 0, 1), T = new THREE.Vector3(), Bn = new THREE.Vector3(), ring = [], pos = [], nor = [];
  for (let i = 0; i < m; i++) {
    if (i === 0) T.copy(path[1]).sub(path[0]); else if (i === m - 1) T.copy(path[i]).sub(path[i - 1]); else T.copy(path[i + 1]).sub(path[i - 1]);
    T.normalize(); if (i === 0 && Math.abs(T.dot(N)) > 0.9) N.set(0, 1, 0);
    N.addScaledVector(T, -N.dot(T)).normalize(); Bn.crossVectors(T, N);
    const R = []; for (let k = 0; k < seg; k++) { const a = k / seg * Math.PI * 2, cx = Math.cos(a), sx = Math.sin(a); R.push([N.x * cx + Bn.x * sx, N.y * cx + Bn.y * sx, N.z * cx + Bn.z * sx]); }
    ring.push(R);
  }
  const put = (i, k) => { const d = ring[i][k % seg], c = path[i]; pos.push(c.x + d[0] * r, c.y + d[1] * r, c.z + d[2] * r); nor.push(d[0], d[1], d[2]); };
  for (let i = 0; i < m - 1; i++) for (let k = 0; k < seg; k++) { put(i, k); put(i, k + 1); put(i + 1, k); put(i, k + 1); put(i + 1, k + 1); put(i + 1, k); }
  if (caps) for (const [i, sg] of [[0, -1], [m - 1, 1]]) { const c = path[i], t = (i ? path[i].clone().sub(path[i - 1]) : path[1].clone().sub(path[0])).normalize().multiplyScalar(sg);
    for (let k = 1; k < seg - 1; k++) for (const q of sg > 0 ? [0, k, k + 1] : [0, k + 1, k]) { const d = ring[i][q]; pos.push(c.x + d[0] * r, c.y + d[1] * r, c.z + d[2] * r); nor.push(t.x, t.y, t.z); } }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); return g;
}
/** Skin over cross-sections: rings = arrays of [x, y, z] (same length, open polylines), joined ring to ring; flip = reverse the
 *  facing (default: outward = ring direction x loft direction). Hoods, scoops, seat shells. */
export function loft(rings, flip = false) {
  const pos = [], P = (i, k) => { const q = rings[i][k]; pos.push(q[0], q[1], q[2]); };
  for (let i = 0; i < rings.length - 1; i++) for (let k = 0; k < rings[i].length - 1; k++) {
    if (flip) { P(i, k); P(i + 1, k); P(i, k + 1); P(i, k + 1); P(i + 1, k); P(i + 1, k + 1); } else { P(i, k); P(i, k + 1); P(i + 1, k); P(i, k + 1); P(i + 1, k + 1); P(i + 1, k); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals(); return g;
}
/** Seen from inside (a bowl / open tube): winding flipped, normals negated. */
export function inward(g) { const h = flipWinding(g), N = h.attributes.normal.array; for (let i = 0; i < N.length; i++) N[i] = -N[i]; return h; }
/** Flat polygon (x-y) as a two-sided-less sheet at z (normal +z), for glass panes. */
export const sheet = (pts, z) => new THREE.ShapeGeometry(new THREE.Shape(pts.map(p => new THREE.Vector2(p[0], p[1])))).translate(0, 0, z);

export function norm2(A, i) {                                                 // outward (left) normal of a CW-over-the-top arch polyline at i
  const a = A[Math.max(0, i - 1)], b = A[Math.min(A.length - 1, i + 1)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
  return [-dy / l, dx / l];
}
export function sweep(pts, sec) {                                              // closed section (s along the outward normal, z) swept along pts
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
export function assemble(acc, tex, opts, lite) {
  const group = new THREE.Group(); group.name = opts.name || 'rig';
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
  body.customProgramCacheKey = () => 'rig-body' + (tex ? '-tex' : '');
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
  glass.customProgramCacheKey = () => 'rig-glass';
  const mBody = new THREE.Mesh(new THREE.BufferGeometry(), body), mGlass = new THREE.Mesh(new THREE.BufferGeometry(), glass);
  mBody.name = 'rig-body'; mGlass.name = 'rig-glass'; mGlass.renderOrder = 1; group.add(mBody, mGlass);
  const off = new Set(opts.off || []), on = new Map([...acc.parts.keys()].map(n => [n, !off.has(n)]));   // opts.off: parts built but not fitted (upgrades)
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
    mGlass.geometry.dispose(); mGlass.geometry = gg; mGlass.visible = tri.length > 0;
    G.tris = (gb.attributes.position.count + gg.attributes.position.count) / 3;
  };
  rebuild();
  return G;
}

// value noise (seeded lattice, smooth) + fbm, metre-space inputs (every layout shares the scale); render-only (atlas paint)
export const NZ = (() => {
  const N = 256, P = new Float32Array(N * N); let s = 1234567;
  for (let i = 0; i < P.length; i++) { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; P[i] = s / 4294967296; }
  const v = (x, y) => { const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi, u = fx * fx * (3 - 2 * fx), w = fy * fy * (3 - 2 * fy), x0 = xi & 255, x1 = (xi + 1) & 255, y0 = (yi & 255) * N, y1 = ((yi + 1) & 255) * N;
    const a = P[y0 + x0], b = P[y0 + x1], c = P[y1 + x0], d = P[y1 + x1]; return a + (b - a) * u + (c - a) * w + (a - b - c + d) * u * w; };
  const fbm = (x, y, o = 4) => { let t = 0, amp = 0.5, f = 1, n = 0; for (let i = 0; i < o; i++) { t += amp * v(x * f + i * 19.1, y * f + i * 7.3); n += amp; amp *= 0.5; f *= 2.07; } return t / n; };
  return { v, fbm };
})();

export function* normalFromHeight(cH, S, k) {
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

// ---- shared parts (lifted out of the Goat; every rig builds its lamps, mirrors, handles, flares, stacks from these) ----------
/** Plate in the z-y plane (outline + holes, [z, y] points) extruded along x from x0 to x1, its face toward -x. */
export const zyPlate = (outer, holes, x0, x1) => { const sh = new THREE.Shape(outer.map(p => new THREE.Vector2(...p))); for (const h of holes) sh.holes.push(new THREE.Path(h.map(p => new THREE.Vector2(...p))));
  return new THREE.ExtrudeGeometry(sh, { depth: x1 - x0, bevelEnabled: false, curveSegments: 1 }).rotateY(-Math.PI / 2).translate(x1, 0, 0); };
/** Tail-light cluster on a tail face at x (facing -x), centre z, half-width hw, y0 .. y1: a tall rounded-rect housing 1.9 cm
 *  proud, a dark glossy bezel frame on its face, the lens 1 cm inside the bezel: red tail / brake on top (k 2), clear reverse
 *  below (k 4; `split` = its share of the height), split by a housing bar. Each lens = a reflector grid: fine vertical ridges
 *  (sawtooth, 2 mm deep) in cells, each cell its own glow weight (brighter at the centre + jitter). Returns the red lens centre. */
export function tailLamp(acc, part, x, z, hw, y0, y1, lite, split = 0.3) {
  const xT = x - 0.019, xH = x - 0.013, xL = x - 0.009, cn = lite ? 2 : 4, li = 0.016, lz = hw - li, yS = y0 + li + (y1 - y0 - 2 * li) * split;
  const lensGrid = (yA, yB, nc, nr, pre) => {                           // ridged lens surface facing -x at xL (crests 2 mm further out)
    const pos = [], z0 = z - lz, dz = 2 * lz / nc, dy = (yB - yA) / nr, d = 0.002;
    for (let i = 0; i < nc; i++) for (let j = 0; j < nr; j++) {
      const za = z0 + i * dz, zm = za + dz / 2, zb = za + dz, ya = yA + j * dy, yb = ya + dy;
      for (const [p, q] of [[[xL, za], [xL - d, zm]], [[xL - d, zm], [xL, zb]]]) pos.push(p[0], ya, p[1], q[0], ya, q[1], q[0], yb, q[1], p[0], ya, p[1], q[0], yb, q[1], p[0], yb, p[1]);
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    const yc = (yA + yB) / 2, hh = (yB - yA) / 2;
    return [g, (cx, cy, cz, nx, ny, nz) => {                           // per-cell glow: centre bright, edges dim, cell jitter, ridge side
      const i = Math.floor((cz - z0) / dz), j = Math.floor((cy - yA) / dy), r2 = ((cz - z) / lz) ** 2 + ((cy - yc) / hh) ** 2;
      const h = Math.sin(i * 12.9898 + j * 78.233 + (z > 0 ? 3.1 : 0)) * 43758.5453, jit = (h - Math.floor(h)) - 0.5;
      return pre + Math.max(0, Math.min(6, Math.round(5.2 - 3.4 * r2 + jit * 1.6 + (nz > 0 ? 0.5 : -0.5))));
    }];
  };
  const zo = [z - hw, z + hw], hR = rrect(z - lz, yS + 0.004, z + lz, y1 - li, 0.01, cn, true), hC = rrect(z - lz, y0 + li, z + lz, yS - 0.004, 0.008, cn, true);
  acc.add(part, zyPlate(rrect(zo[0], y0, zo[1], y1, 0.024, cn + 1), [hR, hC], xH, x + 0.004), 'plastic');              // housing (two openings, the split bar)
  acc.add(part, zyPlate(rrect(zo[0] - 0.002, y0 - 0.002, zo[1] + 0.002, y1 + 0.002, 0.026, cn + 1),                        // bezel frame (lip over the openings)
    [rrect(z - lz + 0.003, y0 + li + 0.003, z + lz - 0.003, y1 - li - 0.003, 0.012, cn, true)], xT, xH), 'bezel');
  acc.add(part, box(xH - 0.0015, xL, yS - 0.004, yS + 0.004, z - lz, z + lz), 'bezel');                                                // split bar face (recess depth)
  for (const [yA, yB, nr, pre] of [[yS + 0.004, y1 - li, lite ? 3 : 7, 'tl'], [y0 + li, yS - 0.004, lite ? 1 : 2, 'rv']]) {
    const [g, kind] = lensGrid(yA, yB, lite ? 5 : 9, nr, pre); acc.add(part, g, kind);
  }
  return [xL - 0.002, (yS + y1 - li) / 2, z];
}
/** Round sealed-beam head lamp in a panel whose face is at x (facing +x; the panel `depth` thick, its hole cut by the model):
 *  bucket, chrome reflector bowl + bulb (lit: k 1), a chrome bezel ring, a domed clear cover (glass pass) 1.6 cm proud.
 *  Returns the lens centre. */
export function headLampRound(acc, part, x, y, z, r, depth, lite) {
  const hn = lite ? 12 : 24;
  acc.add(part, cyl([x - depth - 0.05, y, z], [x - 0.03, y, z], r + 0.004, hn), 'steel');                            // bucket (in the hole)
  acc.add(part, inward(cyl([x - 0.045, y, z], [x + 0.001, y, z], 0.028, hn, r, false)), 'reflector');            // reflector bowl (seen from inside)
  acc.add(part, new THREE.SphereGeometry(0.016, lite ? 6 : 10, lite ? 4 : 6).translate(x - 0.03, y, z), 'head');   // bulb
  acc.add(part, new THREE.TorusGeometry(r + 0.002, 0.011, 6, hn).rotateY(Math.PI / 2).translate(x + 0.004, y, z), 'chrome');   // bezel ring
  acc.add(part, new THREE.SphereGeometry(0.3, hn, 3, 0, Math.PI * 2, 0, Math.asin(r / 0.3)).rotateZ(-Math.PI / 2).translate(x + 0.016 - 0.3, y, z), 'lampGlass');   // domed cover
  return [x + 0.016, y, z];
}
/** Rectangular sealed-beam head lamp standing off a panel: the lens plane at x (facing +x), centre y / z, half-width hw,
 *  half-height hh; a dark bucket `d` deep behind it (its walls show: set x = the panel face + d), a bright reflector bowl
 *  (back plate + four slanted walls, lit: k 1) + bulb, a bezel frame `proud` of the lens plane (kind `frame`), a flat clear
 *  cover (glass pass). Returns the lens centre. */
export function headLampRect(acc, part, x, y, z, hw, hh, lite, frame = 'trim', proud = 0.022, d = 0.05) {
  const iw = hw * 0.55, ih = hh * 0.5, P = (dx, zz, yy) => [x + dx, y + yy, z + zz], pos = [], n = lite ? 1 : 2;
  const quad = (a, b, c, e) => pos.push(...a, ...b, ...c, ...a, ...c, ...e);
  const F = [P(0, -hw, -hh), P(0, hw, -hh), P(0, hw, hh), P(0, -hw, hh)], K = [P(-d + 0.004, -iw, -ih), P(-d + 0.004, iw, -ih), P(-d + 0.004, iw, ih), P(-d + 0.004, -iw, ih)];
  quad(K[0], K[3], K[2], K[1]); for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(F[i], K[i], K[j], F[j]); }   // seen from the front (+x)
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  const ring = (o, x0, x1) => zyPlate(rrect(z - hw - o, y - hh - o, z + hw + o, y + hh + o, 0.012, n), [rrect(z - hw, y - hh, z + hw, y + hh, 0.008, n, true)], x0, x1);
  acc.add(part, ring(0.012, x - d, x), 'bezel');                                                        // bucket walls
  acc.add(part, g, 'lampBowl');
  acc.add(part, new THREE.SphereGeometry(0.018, lite ? 6 : 10, lite ? 4 : 6).translate(x - d + 0.022, y, z), 'head');
  acc.add(part, ring(0.022, x - 0.004, x + proud), frame);
  const X = x + proud * 0.6, lens = new THREE.BufferGeometry();
  lens.setAttribute('position', new THREE.Float32BufferAttribute([X, y - hh, z + hw, X, y - hh, z - hw, X, y + hh, z - hw, X, y - hh, z + hw, X, y + hh, z - hw, X, y + hh, z + hw], 3)); lens.computeVertexNormals();
  acc.add(part, lens, 'lampGlass');
  return [X, y, z];
}
/** Small lamp flush on a front face at x: a lens (kind, lit by its k) y0 .. y1, half-width hw at z, in a frame 6 mm larger. */
export function markerLamp(acc, part, x, y0, y1, z, hw, kind = 'amber', frame = 'chrome') {
  acc.add(part, box(x - 0.004, x + 0.006, y0, y1, z - hw, z + hw), kind);
  acc.add(part, box(x - 0.002, x + 0.003, y0 - 0.006, y1 + 0.006, z - hw - 0.006, z + hw + 0.006), frame);
}
/** Door mirror, side s (+1 near): a stalk from the body side (half-width B) at foot [x, y] out to the head; the head (x0 .. x1
 *  at its bottom, x1 + 0.01 at the top, y0 .. y1, from `near` to `far` outboard of B), the glass on its rear face. `brace` =
 *  [x, y]: a second stalk from the door up to the head's bottom (truck mirrors). */
export function doorMirror(acc, part, s, B, o) {
  const { foot, arm, x0, x1, y0, y1, near = 0.07, far = 0.19, r = 0.012, kind = 'plastic', brace = null } = o;
  acc.add(part, cyl([foot[0], foot[1], s * (B - 0.01)], [arm[0], arm[1], s * (B + near + 0.03)], r, 6), kind);
  acc.add(part, extr([[x0, y0], [x1, y0], [x1 + 0.01, y1], [x0, y1]], s > 0 ? B + near : -B - far, s > 0 ? B + far : -B - near, 0.012, 1), kind, 40);
  acc.add(part, box(x0 - 0.008, x0, y0 + 0.01, y1 - 0.01, s > 0 ? B + near + 0.01 : -B - far + 0.01, s > 0 ? B + far - 0.01 : -B - near - 0.01), 'mirror');
  if (brace) acc.add(part, cyl([brace[0], brace[1], s * (B - 0.01)], [(x0 + x1) / 2, y0 + 0.01, s * (B + near + 0.03)], r, 6), kind);
}
/** Door pull handle on the body side (half-width B, both sides): a recess plate x0 .. x0 + len at height y, a chrome pull bar,
 *  a lock barrel behind it. */
export function doorHandle(acc, part, x0, y, B, len = 0.12, bar = 'chrome') {
  both(acc, part, box(x0, x0 + len, y - 0.02, y + 0.02, B - 0.001, B + 0.002), 'plastic');
  both(acc, part, cyl([x0 + 0.016, y, B - 0.0005], [x0 + len - 0.016, y, B - 0.0005], 0.0045, 6), bar);
  both(acc, part, cyl([x0 + len + 0.035, y, B - 0.002], [x0 + len + 0.035, y, B + 0.004], 0.009, 8), 'chrome');
}
/** The Jeep's stepped flare section (s = out from the arch edge, z): a flange bolted flat on the body side (half-width B,
 *  k x 7.2 cm tall), a step out, a thin flat shelf over the tread to z = ZO, a slim lip. */
export const flareSection = (B, ZO, k = 1) => [[-0.006 * k, B - 0.01], [0.072 * k, B - 0.01], [0.072 * k, B + 0.01], [0.042 * k, B + 0.012], [0.036 * k, ZO - 0.004], [0.03 * k, ZO], [-0.006 * k, ZO]];
/** Arch flare, both sides: section `sec` swept round the arch polyline `pts`; bolt = { s, z0, z1, r, kind } = a bolt head on
 *  the flange at every second point (null: none). */
export function archFlare(acc, part, pts, sec, bolt = null, kind = 'plastic') {
  both(acc, part, sweep(pts, sec), kind, 35);
  if (bolt) for (let i = 1; i < pts.length - 1; i += 2) { const q = norm2(pts, i), p = pts[i]; both(acc, part, cyl([p[0] + q[0] * bolt.s, p[1] + q[1] * bolt.s, bolt.z0], [p[0] + q[0] * bolt.s, p[1] + q[1] * bolt.s, bolt.z1], bolt.r, 6), bolt.kind || 'chrome'); }
}
/** Exhaust stack: a smooth polished pipe (radius r, `seg` sides) rising from [x, y0, z], bent back (-x) over the top `bend`
 *  metres by `lean` rad, ending in a slash cut (the opening faces up and back) with a rolled lip and a sooty inside; a satin
 *  heat shield sleeve y `shield` [a, b] with clamp bands; a boot at `boot` (y). Smooth kinds (the atlas' clean swatch). Returns
 *  the outlet centre [x, y, z]. */
export function exhaustStack(acc, part, o) {
  const { x, z, y0, y1, r = 0.06, lite = false, lean = 0.6, bend = 0.3, shield = null, boot = null } = o, seg = lite ? 8 : 14;
  const yc = y1 - bend * 0.55, L = bend * 0.55 / Math.cos(lean), tip = [x - Math.sin(lean) * L, y1, z], T = new THREE.Vector3(-Math.sin(lean), Math.cos(lean), 0);
  const cut = new THREE.Vector3(-Math.sin(lean * 0.8), Math.cos(lean * 0.8), 0), E = new THREE.Vector3(...tip);   // cut plane: a touch flatter than square
  const slash = g => { const P = g.attributes.position, v = new THREE.Vector3();                            // the end ring onto the cut plane (along the pipe)
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i).sub(E); if (v.dot(T) > -1e-4) { const t = -v.dot(cut) / T.dot(cut); P.setXYZ(i, P.getX(i) + T.x * t, P.getY(i) + T.y * t, P.getZ(i)); } }
    return g; };
  const back = d => [tip[0] - T.x * d, tip[1] - T.y * d, z];
  acc.add(part, slash(pipe([[x, y0, z], [x, yc, z], tip], r, seg, 1, lite ? 3 : 7)), 'polish');
  acc.add(part, inward(slash(pipe([back(0.16), tip], r - 0.007, seg, 0, 0))), 'soot');                     // the bore
  acc.add(part, slash(pipe([back(0.03), tip], r + 0.008, seg, 0, 0)), 'polish');                           // rolled lip
  if (shield) { const [a, b] = shield; acc.add(part, cyl([x, a, z], [x, b, z], r + 0.016, seg, r + 0.016, false), 'shield');
    for (const y of lite ? [a, b] : [a, (a + b) / 2, b]) acc.add(part, cyl([x, y - 0.014, z], [x, y + 0.014, z], r + 0.022, seg), 'polish'); }
  if (boot != null) acc.add(part, cyl([x, boot - 0.012, z], [x, boot + 0.02, z], r + 0.04, seg, r + 0.02), 'trim');
  return [tip[0], tip[1], tip[2]];
}
// suspension pieces (the renderer poses them every frame from the physics hubs, for every rig): a unit tube (axle tubes, links,
// dampers, driveshafts: scaled to length + radius), the diff housing, the coil spring round a damper
export const suspTube = () => new THREE.CylinderGeometry(1, 1, 1, 8, 1);
/** Diff housing: a ball (radius r); pinion > 0: a real housing = the ball + a pinion snout toward +x (the driveshaft side, with
 *  its yoke) + a bolted cover on the other side (a rig turns it by pi for the front axle). */
export function suspDiff(r, pinion = 0) {
  const ball = new THREE.SphereGeometry(r, 10, 8); if (!pinion) return ball;
  const parts = [ball.toNonIndexed(), cyl([r * 0.5, 0.03, 0], [r + pinion, 0.05, 0], r * 0.42, 8, r * 0.3).toNonIndexed(), cyl([r + pinion, 0.05, 0], [r + pinion + 0.05, 0.05, 0], r * 0.4, 8).toNonIndexed(),
    cyl([-r * 0.55, 0, 0], [-r * 1.0, 0, 0], r * 0.8, 10, r * 0.66).toNonIndexed()];
  let n = 0; for (const g of parts) n += g.attributes.position.count; const P = new Float32Array(3 * n), N = new Float32Array(3 * n); let o = 0;
  for (const g of parts) { P.set(g.attributes.position.array, o); N.set(g.attributes.normal.array, o); o += g.attributes.position.array.length; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); return g;
}
/** Coil spring along y (unit length -0.5 .. 0.5): `turns` of wire (radius `wire`) on radius R. */
export const suspCoil = (R = 0.075, wire = 0.014, turns = 7, segs = 84, sides = 4) => new THREE.TubeGeometry(new (class extends THREE.Curve { getPoint(t, o = new THREE.Vector3()) { const a = t * turns * Math.PI * 2; return o.set(Math.cos(a) * R, t - 0.5, Math.sin(a) * R); } })(), segs, wire, sides, false);

// ---- part + attach-point vocabulary ---------------------------------------------------------------------------------------
/** Part names a model may use (a model lists its own subset, in draw order). Upgrades / damage toggle them with setPart():
 *  body (panels), frame (rails under a body), cage (tube chassis / roll cage), fenders, bumpers, skid (skid plates, belly armour),
 *  sliders (rock sliders / nerf bars), winch, rack, ladder, snorkel, mirrors, lights, lightbar, glass, interior, engine. */
export const KIT_PARTS = ['body', 'frame', 'cage', 'fenders', 'bumpers', 'skid', 'sliders', 'winch', 'rack', 'ladder', 'snorkel', 'mirrors', 'lights', 'lightbar', 'glass', 'interior', 'engine', 'exhaust'];
/** Attach points every model returns in `attach` (chassis frame, near side z > 0; the far side mirrors): where an upgrade or a
 *  damage state bolts on. bumperF / bumperR (mount centre), skid (belly centre), sliders (sill, outer face), lightBar (roof front
 *  edge, centre), lightsF (head lamp, near side), snorkel (intake side of the cowl / A pillar), cage (roll-cage feet: a list),
 *  winch (the physics winch mount), antenna, exhaust (outlet). Each = [x, y, z] (cage: [[x, y, z], ...]). */
export const KIT_ATTACH = ['bumperF', 'bumperR', 'skid', 'sliders', 'lightBar', 'lightsF', 'snorkel', 'cage', 'winch', 'antenna', 'exhaust'];

// ---- atlas paint tools ------------------------------------------------------------------------------------------------------
/** Paint tools on the three atlas canvases (C colour, H height -> normal map, R roughness; drawn in 1024-px layout space `lay`):
 *  seeded random (one stream per atlas: call order = the look), the worn-paint base (`bases`: paint regions in the muted body
 *  colour + mottling + sun fade + grain, grunge regions for trim x vertex colour), panel seams, raised plates, edge chips, rust
 *  streaks / spots, and the wear / rust / dirt mask stage (`masks`). A rig's own paint function draws its panels with them. */
export function atlasPainter(C, H, R, paintHex, lay = LAY) {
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
  const PAINT = ['side', 'top', 'endF', 'endB'].map(k => lay[k]), GR = ['gSide', 'gTop', 'gEnd'].map(k => lay[k]);
  const pc = new THREE.Color(paintHex), lum = 0.3 * pc.r + 0.55 * pc.g + 0.15 * pc.b, mute = v => Math.round(255 * Math.pow(0.7 * (v * 0.72 + lum * 0.28), 1 / 2.2));   // linear -> muted sRGB
  const pr = mute(pc.r), pg = mute(pc.g), pb = mute(pc.b), base = `rgb(${pr},${pg},${pb})`;
  const shade = f => `rgba(${Math.round(pr * f)},${Math.round(pg * f)},${Math.round(pb * f)},A)`;
  const Ls = lay.side, Lt = lay.top;
  const path = (ctx, L, pts, close = false) => { ctx.beginPath(); pts.forEach((p, i) => { const [x, y] = P(L, p[0], p[1]); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }); if (close) ctx.closePath(); };
  const seam = (L, pts, close = false, w = 1.6) => {
    path(C, L, pts, close); C.strokeStyle = 'rgba(38,32,20,0.14)'; C.lineWidth = w * 4; C.stroke();   // grime in the gap
    path(H, L, pts, close); H.strokeStyle = grey(40); H.lineWidth = w; H.stroke();
    path(C, L, pts, close); C.strokeStyle = 'rgba(20,22,14,0.55)'; C.lineWidth = w * 0.8; C.stroke();
    path(R, L, pts, close); R.strokeStyle = grey(215); R.lineWidth = w; R.stroke();
  };
  const raised = (L, x0, y0, x1, y1, v = 190) => { const [a, b] = P(L, x0, y1), [c, d] = P(L, x1, y0); H.fillStyle = grey(v); H.fillRect(a, b, c - a, d - b); C.fillStyle = 'rgba(40,42,36,0.5)'; C.fillRect(a, b, c - a, d - b); };
  const rectM = (ctx, L, a0, b0, a1, b1, st) => { const [x0, y0] = P(L, a0, b0), [x1, y1] = P(L, a1, b1); ctx.fillStyle = st; ctx.fillRect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)); };
  const sm = (e0, e1, x) => { const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  const tmp = document.createElement('canvas');
  const blit = (ctx, L, img) => { tmp.width = img.width; tmp.height = img.height; tmp.getContext('2d').putImageData(img, 0, 0); ctx.save(); ctx.imageSmoothingEnabled = true; ctx.drawImage(tmp, L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); ctx.restore(); };
  /** Stage 1 + 2: flat bases, then mottling, sun fade and grain on the paint regions, scuffs / specks / low grime on the grunge regions. */
  function* bases() {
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
      if (L === lay.top) { C.fillStyle = 'rgba(150,148,125,0.1)'; C.fillRect(L.r[0], L.r[1], w, hh); }
      if (L === lay.side) { const g = C.createLinearGradient(0, PY(L, 1.25), 0, PY(L, 0.6)); g.addColorStop(0, 'rgba(160,158,135,0.1)'); g.addColorStop(1, 'rgba(175,170,140,0)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], w, hh); }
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
      if (L !== lay.gTop) { const g = C.createLinearGradient(0, PY(L, 0.45), 0, PY(L, -0.25)); g.addColorStop(0, 'rgba(70,56,40,0)'); g.addColorStop(1, 'rgba(70,56,40,0.55)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], w, hh); }
      C.restore();
    }
  }
  /** Wear / rust / dirt mask stage. MASKS = [[layout, T => { ... }], ...]: per layout WHERE each belongs, painted with the tools T
   *  (line / soft / spot / band / fill; channel 0 rust, 1 dirt, 2 wear; metres) into a small propensity canvas, x fbm noise in
   *  metre space -> paint layers at 1 / mres of the atlas, scaled up: sun fade (chalky), wear-through (primer -> bare steel), rust
   *  (stain -> blisters -> rust-through), mud (dried edge, wet core) or top dust. M = a mask atlas canvas context to fill
   *  (R wear, G rust, B dirt) for export, or null. opt = { rust, fade }: factors on the rust that the noise alone starts (0 = rust
   *  only where the propensity says) and on the base sun fade; default 1 / 1. */
  function* masks(MASKS, mres = 2, M = null, opt = null) {
    const rk = opt && opt.rust != null ? opt.rust : 1, fk = opt && opt.fade != null ? opt.fade : 1;   // opt: scale the noise-born rust / the base sun fade (alloy panels: Fango)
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
          oc(168, 168, 140, fade * 0.42 * fk); og(4, 205, fade * 0.7 * fk);                                         // sun fade (chalky)
          const wv = pW * 0.9 + nh * 0.7 + n * 0.3, primer = sm(0.32, 0.4, wv), bare = sm(0.5, 0.58, wv);
          oc(118, 118, 108, primer * 0.9); og(6, 112, primer * 0.5);                                         // wear: primer
          oc(108 + nh * 40, 106 + nh * 40, 100 + nh * 36, bare); og(4, 100, bare); og(6, 104, bare * 0.6);   // -> bare steel
          const rv = pR * 0.8 + n * 1.0 * rk + nh * 0.55 * rk, stain = sm(0.26, 0.38, rv), core = sm(0.44, 0.5, rv), deep = sm(0.56, 0.7, rv);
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
  }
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
  /** The clean swatch (smooth kinds `u`: polished pipe, clean trim): a flat patch round CLEAN, the grunge base tone, no scuffs, flat normal. */
  const clean = () => { for (const [ctx, st] of [[C, '#bdbcb6'], [H, grey(128)], [R, grey(180)]]) { ctx.fillStyle = st; ctx.fillRect(CLEAN[0] - 13, CLEAN[1] - 13, 27, 27); } };
  /** Graded grime on a paint region: amount(a, b) -> 0..1 (metres: where the mud belongs, smooth) x fbm noise (stretched along
   *  dir(a, b) -> [dx, dy] when given: spray streaks) -> a continuous film: thin = dried dust (light, matte), thick = caked mud
   *  (dark, a touch of relief). No hard edge, no flecks. mres = paint at 1 / mres. */
  function* grime(L, amount, dir = null, mres = 2) {
    const W = Math.ceil((L.r[2] - L.r[0]) / mres), Hh = Math.ceil((L.r[3] - L.r[1]) / mres), oC = new ImageData(W, Hh), oR = new ImageData(W, Hh), oH = new ImageData(W, Hh);
    const sx = (L.a[1] - L.a[0]) / (L.r[2] - L.r[0] - 2 * PAD), sy = (L.b[1] - L.b[0]) / (L.r[3] - L.r[1] - 2 * PAD);
    for (let j = 0; j < Hh; j++) {
      if (j && j % 24 === 0) yield;
      const b = L.b[0] + ((j + 0.5) * mres - PAD) * sy;
      for (let i = 0; i < W; i++) {
        const a = L.a[0] + ((i + 0.5) * mres - PAD) * sx, g = amount(a, b); if (!(g > 0.004)) continue;
        let u = a, v = b; if (dir) { const d = dir(a, b); if (d) { u = (a * d[0] + b * d[1]) * 0.3; v = (-a * d[1] + b * d[0]) * 1.6; } }   // long along the throw, fine across it
        const n = NZ.fbm(a * 2.6 + 11.3, b * 2.6 + 4.1, 4), ns = NZ.fbm(u * 9 + 3.3, v * 9 + 7.7, 3), nf = NZ.v(a * 60 + 2.2, b * 60 + 9.4);
        const t = Math.max(0, Math.min(1, g * (0.35 + 1.1 * n + 0.55 * ns) - 0.08 + (nf - 0.5) * 0.12 * g)), th = t * t * (3 - 2 * t), cake = sm(0.5, 0.95, th);
        const o = 4 * (j * W + i);
        oC.data[o] = 128 - 58 * cake + 14 * (ns - 0.5); oC.data[o + 1] = 110 - 54 * cake + 12 * (ns - 0.5); oC.data[o + 2] = 84 - 46 * cake; oC.data[o + 3] = 255 * Math.min(0.94, th * (0.72 + 0.3 * cake));
        oR.data[o] = oR.data[o + 1] = oR.data[o + 2] = 236 - 26 * cake; oR.data[o + 3] = 255 * Math.min(1, th * 1.2);
        oH.data[o] = oH.data[o + 1] = oH.data[o + 2] = 128 + 60 * cake * nf; oH.data[o + 3] = 255 * cake * 0.6;
      }
    }
    yield; blit(C, L, oC); blit(R, L, oR); blit(H, L, oH);
  }
  /** Chalky oxidation on a paint region (old single-stage paint left in the sun): amount(a, b) -> 0..1 (metres: heaviest on what
   *  faces the sky) x fbm noise (big soft patches + a fine mottle) -> the paint bleached toward `tone` (rgb: a pale, greyed
   *  version of the body colour) and fully matte. No hard edge. Uses no random stream (call order free). */
  function* chalk(L, amount, tone = [196, 176, 160], mres = 2) {
    const W = Math.ceil((L.r[2] - L.r[0]) / mres), Hh = Math.ceil((L.r[3] - L.r[1]) / mres), oC = new ImageData(W, Hh), oR = new ImageData(W, Hh);
    const sx = (L.a[1] - L.a[0]) / (L.r[2] - L.r[0] - 2 * PAD), sy = (L.b[1] - L.b[0]) / (L.r[3] - L.r[1] - 2 * PAD);
    for (let j = 0; j < Hh; j++) {
      if (j && j % 24 === 0) yield;
      const b = L.b[0] + ((j + 0.5) * mres - PAD) * sy;
      for (let i = 0; i < W; i++) {
        const a = L.a[0] + ((i + 0.5) * mres - PAD) * sx, g = amount(a, b); if (!(g > 0.004)) continue;
        const n = NZ.fbm(a * 1.9 + 31.7, b * 1.9 + 12.9, 4), nh = NZ.fbm(a * 11 + 6.1, b * 11 + 23.3, 3), nf = NZ.v(a * 70 + 4.4, b * 70 + 1.3);
        const t = Math.max(0, Math.min(1, g * (0.3 + 1.25 * n + 0.45 * nh) - 0.06)), o = 4 * (j * W + i), k = 1 + (nf - 0.5) * 0.07;
        oC.data[o] = tone[0] * k; oC.data[o + 1] = tone[1] * k; oC.data[o + 2] = tone[2] * k; oC.data[o + 3] = 255 * Math.min(0.8, t * 0.85);
        oR.data[o] = oR.data[o + 1] = oR.data[o + 2] = 240; oR.data[o + 3] = 255 * Math.min(1, 0.35 + t);
      }
    }
    yield; blit(C, L, oC); blit(R, L, oR);
  }
  /** A worn number roundel (a decal slot for a later number): a dirty off-white disc, a faint ring round the number area,
   *  its edge chipped back to the paint, dirt heavier toward the bottom, matte. Draw it before the model's grime pass. */
  const roundel = (L, x, y, rM) => {
    const [cx, cy] = P(L, x, y), r = rM * Math.abs(ppm(L));
    clipTo(C, L); C.fillStyle = 'rgba(146,138,120,0.88)'; C.beginPath(); C.arc(cx, cy, r, 0, 7); C.fill();
    C.strokeStyle = 'rgba(62,58,50,0.3)'; C.lineWidth = Math.max(1, r * 0.045); C.beginPath(); C.arc(cx, cy, r * 0.78, 0, 7); C.stroke();
    for (let i = 0; i < 24; i++) { const a = rr(0, 6.28), d = r * rr(0.88, 1.02); blot(C, cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr(1.5, Math.max(2, r * 0.17)), shade(0.92), rr(0.5, 0.9)); }
    const g = C.createLinearGradient(0, cy - r, 0, cy + r); g.addColorStop(0, 'rgba(98,82,60,0.14)'); g.addColorStop(1, 'rgba(80,64,44,0.58)'); C.fillStyle = g; C.beginPath(); C.arc(cx, cy, r, 0, 7); C.fill();
    for (let i = 0; i < 30; i++) { const a = rr(0, 6.28), d = r * Math.sqrt(rnd()); blot(C, cx + Math.cos(a) * d, cy + Math.sin(a) * d, rr(2, Math.max(3, r * 0.3)), 'rgba(88,74,54,A)', rr(0.15, 0.4)); }
    C.restore(); clipTo(R, L); R.fillStyle = grey(198); R.beginPath(); R.arc(cx, cy, r, 0, 7); R.fill(); R.restore();
  };
  return { rnd, rr, rgba, grey, fillR, P, ppm, clipTo, grain, blot, PAINT, GR, base, shade, pr, pg, pb, Ls, Lt, path, seam, raised, rectM, sm, blit, chipAlong, streak, rustSpot, bases, masks, clean, grime, chalk, roundel };
}

// ---- shared build harness -----------------------------------------------------------------------------------------------------
const TEXC = new Map();
/** Generator: paints (or finds) a model's atlas a section per step. paint = function* (C, H, R, mres, M) drawing with
 *  atlasPainter(); returns { map, normal, rough } (+ masks / colour canvases when masks: tools only, not cached); null without a DOM. */
export function* textureSteps(model, S, paintHex, paint, masks = false, bump = 3.2) {
  if (typeof document === 'undefined') return null;
  const key = model + '|' + S + '|' + paintHex; if (!masks && TEXC.has(key)) return TEXC.get(key);
  const mk = (n = S) => { const c = document.createElement('canvas'); c.width = c.height = n; const x = c.getContext('2d', { willReadFrequently: true }); x.setTransform(n / 1024, 0, 0, n / 1024, 0, 0); return [c, x]; };
  const [cC, C] = mk(), [cH, H] = mk(), [cR, R] = mk(), [cM, M] = masks ? mk(S / 2) : [null, null];
  yield* paint(C, H, R, S >= 1024 ? 2 : 4, M);
  const nC = yield* normalFromHeight(cH, S, bump);
  const T = (c, srgb) => { const t = new (THREE.CanvasTexture)(c); t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.needsUpdate = true; return t; };
  const out = { map: T(cC, true), normal: T(nC, false), rough: T(cR, false) };
  if (masks) return { ...out, masks: cM, colour: cC };
  TEXC.set(key, out); return out;
}
const GEO = new Map();
/** Generator: a model's part geometry, built once per key (gen = the sliced build generator), then cached. */
export function* geometrySteps(key, gen) {
  if (!GEO.has(key)) { const it = gen(); let r; while (!(r = it.next()).done) yield; GEO.set(key, r.value); }
  return GEO.get(key);
}
/** Drain a generator, return its value. */
export const drain = it => { let r; while (!(r = it.next()).done); return r.value; };
