// engine/gl-dress.js — GL ports of the canvas-only level dressing (render only, no DOM, sim untouched; renderer-gl-dress.md):
// refuel pump (level `refuel`), rock paint marks (level `marks`), level `props` / `propFill` inside the EdgeProps sections (gl-props.js: same atlas cards, stones, LOW core share, wind), and the rig's
// secondary motion spring (antenna whip, cargo bounce; TUNING.fx.sec).
import * as THREE from './vendor/three.mjs';
import { TUNING } from './tuning.js';
import { buildProps, PROP_KINDS } from './levelx.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t, TAU = Math.PI * 2;
const lin = c => new THREE.Color(c);                                  // three's Color(css) = sRGB in, linear stored
const isRock = n => /rock|stone|boulder/.test(n || '');
function mulberry(seed) { let a = seed >>> 0 || 1; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Merge [geometry, css colour] pairs into one non-indexed geometry with vertex colours. */
function mergeCol(parts) {
  let n = 0; const G = parts.map(([g, c]) => { const a = g.index ? g.toNonIndexed() : g; n += a.attributes.position.count; return [a, lin(c)]; });
  const P = new Float32Array(n * 3), N = new Float32Array(n * 3), C = new Float32Array(n * 3); let o = 0;
  for (const [g, c] of G) { const k = g.attributes.position.count; P.set(g.attributes.position.array, o * 3); N.set(g.attributes.normal.array, o * 3); for (let i = 0; i < k; i++) C.set([c.r, c.g, c.b], (o + i) * 3); o += k; }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('color', new THREE.BufferAttribute(C, 3));
  g.computeBoundingSphere(); return g;
}

// -- refuel pump -------------------------------------------------------------------------------------------------------------
/** Pump pad (far side): the trail top carried on past the far rim, flush with the rim top, PAD.w m along x round the pump
 *  (rounded ends) and PAD.d m deep, its outer edge falling into the drop; ground-material attributes like the water banks
 *  (guv = world x / y + |z|, shade gcA / gcB, gw). groundAt(x, z) = the drawn ground. */
export function padGeometry(x, groundAt, rim) {
  const PD = TUNING.render.gl.dress.pad, x0 = x - PD.w / 2 - PD.end, x1 = x + PD.w / 2 + PD.end, nx = Math.max(4, Math.ceil((x1 - x0) / 0.15)), PZ = [-0.06, 0, 0.35, 0.7, 1, 1.12, 1.5];
  const pos = [], sh = [], idx = [], n = PZ.length;
  for (let i = 0; i <= nx; i++) {
    const xx = x0 + (x1 - x0) * i / nx, e = Math.min(xx - x0, x1 - xx), k = Math.min(1, e / PD.end), kk = k * k * (3 - 2 * k), top = groundAt(xx, -rim), D = PD.d * kk;
    PZ.forEach((u, j) => {
      const z = -(rim + (j < 2 ? u : j < 5 ? u * D : D + (u - 1) * 0.6)), g = groundAt(xx, z);
      const y = j < 2 ? top + (j ? 0.004 : 0) : j < 4 ? lerp(g, top + 0.004, kk) : j === 4 ? lerp(g, top - 0.03, kk) : j === 5 ? lerp(g, top - 0.25, kk) : lerp(g, Math.min(g, top - 0.8), kk);
      pos.push(xx, Math.max(y, g), z); sh.push(j < 4 ? 0.95 : j === 4 ? 0.85 : 0.7);
    });
  }
  for (let i = 0; i < nx; i++) for (let j = 0; j + 1 < n; j++) { const a = i * n + j, c = a + n; idx.push(a, c, a + 1, a + 1, c, c + 1); }
  const g = new THREE.BufferGeometry(), nv = pos.length / 3; g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  const gcA = new Float32Array(3 * nv), gw = new Float32Array(2 * nv), guv = new Float32Array(2 * nv);
  for (let k = 0; k < nv; k++) { gcA.fill(sh[k], 3 * k, 3 * k + 3); gw[2 * k] = 0.35; gw[2 * k + 1] = 0.9; guv[2 * k] = pos[3 * k]; guv[2 * k + 1] = pos[3 * k + 1] + Math.abs(pos[3 * k + 2]); }
  g.setAttribute('gcA', new THREE.BufferAttribute(gcA, 3)); g.setAttribute('gcB', new THREE.BufferAttribute(gcA.slice(), 3));
  g.setAttribute('gw', new THREE.BufferAttribute(gw, 2)); g.setAttribute('guv', new THREE.BufferAttribute(guv, 2));
  g.setIndex(idx); g.computeVertexNormals(); g.computeBoundingSphere();
  return g;
}
/** Pump z on its pad (far side, the pad's middle). */
export const pumpZ = rim => -(rim + TUNING.render.gl.dress.pad.d * 0.5);
/** Pump x for a refuel zone: its far end, inside the zone (as 2.5D). */
export const pumpX = q => Math.max(q.x0, q.x1 - 0.8);
/** Fuel pump at foot (x, gy, z), facing the camera (+z): plinth, red body, cream cap, hose + holstered nozzle (one vertex-colour
 *  mesh), a display panel (own material: dark, green + pulsing while filling) and its additive glow card. */
export function buildPump(x, gy, z) {
  const P = TUNING.render.gl.dress.pump, w = 0.56, h = 1.5, d = 0.42, x0 = -w / 2;
  const box = (W, H, D, cx, cy, cz = 0) => new THREE.BoxGeometry(W, H, D).translate(cx, cy, cz);
  const curve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(x0 + w, h - 0.1, d * 0.3), new THREE.Vector3(x0 + w + 0.35, 0.6, d * 0.35), new THREE.Vector3(x0 + w + 0.12, 0.85, d * 0.3));
  const geo = mergeCol([[box(w + 0.24, 0.14, d + 0.2, 0, 0.02), '#55524c'], [box(w, h, d, 0, 0.09 + h / 2), P.body], [box(w + 0.08, 0.14, d + 0.06, 0, 0.09 + h + 0.07), P.cap],
    [new THREE.TubeGeometry(curve, 10, 0.03, 5, false), '#1d1d1d'], [box(0.14, 0.2, 0.08, x0 + w + 0.05, 0.88, d * 0.3), P.nozzle], [box(w - 0.12, 0.38, 0.02, 0, h - 0.27, d / 2 + 0.005), '#2a2a2a']]);
  const g = new THREE.Group(); g.position.set(x, gy, z); g.userData.kind = 'pump';
  const body = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); body.castShadow = body.receiveShadow = true; g.add(body);
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(w - 0.2, 0.3).translate(0, h - 0.27, d / 2 + 0.02), new THREE.MeshBasicMaterial({ color: lin(P.off) }));
  const glow = new THREE.Mesh(new THREE.CircleGeometry(0.3, 20).translate(0, h - 0.27, d / 2 + 0.03), new THREE.MeshBasicMaterial({ color: lin(P.glow), transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.visible = false; g.add(disp, glow); g.userData.disp = disp; g.userData.glow = glow;
  return g;
}
/** Per frame: display dark, or green pulsing (+ glow) while filling. */
export function tickPump(g, on, t) {
  const P = TUNING.render.gl.dress.pump, p = on ? 0.6 + 0.4 * Math.sin(t * 6) : 0, D = g.userData.disp.material.color, L = g.userData.glow;
  if (on) D.copy(lin(P.on)).lerp(lin('#9ad8a8'), p * 0.3); else D.copy(lin(P.off));
  L.visible = on; L.material.opacity = P.glowA * p;
}

// -- rock paint marks --------------------------------------------------------------------------------------------------------
/** One paint mark (trail blaze) as flat strips in the ground plane, local (u = +x, w = +z), centred at the origin: [[u, w], ...]
 *  triangles. kind dot | arrow | x | bar. */
function markTris(kind) {
  const T = [], seg = (a, b, wd) => { const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1, nx = -dz / l * wd / 2, nz = dx / l * wd / 2;
    const p = [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]; T.push(p[0], p[2], p[1], p[0], p[3], p[2]); };
  if (kind === 'arrow') { seg([-0.16, 0.13], [0.08, 0], 0.07); seg([-0.16, -0.13], [0.08, 0], 0.07); seg([-0.2, 0], [0.08, 0], 0.07); }
  else if (kind === 'x') { seg([-0.13, -0.13], [0.13, 0.13], 0.07); seg([-0.13, 0.13], [0.13, -0.13], 0.07); }
  else if (kind === 'bar') seg([0, -0.2], [0, 0.2], 0.1);
  else for (let i = 0; i < 12; i++) { const a = i / 12 * TAU, b = (i + 1) / 12 * TAU; T.push([0, 0], [Math.cos(b) * 0.12, Math.sin(b) * 0.12], [Math.cos(a) * 0.12, Math.sin(a) * 0.12]); }
  return T;
}
/** Mark top y at (m.x, m.z): the drawn surface or a boulder top there (whichever is higher). logs = live logs [{x, y, r}] (same
 *  order as defs = level logDefs) or null. */
export function markY(m, surfY, logs, defs) {
  let y = surfY(m.x, m.z);
  if (logs) for (let i = 0; i < logs.length; i++) {
    const l = logs[i], d = defs[i] || {}, dx = m.x - l.x;
    if (!isRock(d.surface) || Math.abs(dx) >= l.r || m.z < (d.z0 ?? -9) || m.z > (d.z1 ?? 9)) continue;
    y = Math.max(y, l.y + Math.sqrt(l.r * l.r - dx * dx));
  }
  return y;
}
/** All marks of a level: one mesh each (few per level), vertices on the drawn surface at build (ground marks) or flat at the
 *  boulder top (follows it per frame: tickMarks). */
export function buildMarks(level, surfY) {
  const P = TUNING.render.gl.dress.mark, defs = level.logDefs || [], logs = defs.map(d => (d && d.x != null && d.r ? { x: d.x, y: d.y ?? 0, r: d.r } : { x: -1e9, y: 0, r: 0 }));
  const out = [];
  for (const m of level.marks || []) {
    if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) continue;
    const y0 = markY(m, surfY, logs, defs), flat = y0 > surfY(m.x, m.z) + 0.01, T = markTris(m.kind), pos = [];
    for (const [u, w] of T) { const x = m.x + u, z = m.z + w; pos.push(x, (flat ? y0 : surfY(x, z)) + P.lift, z); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3)); g.computeVertexNormals(); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: lin(m.kind === 'x' ? P.red : P.white), polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, side: THREE.DoubleSide }));
    mesh.receiveShadow = true; mesh.renderOrder = 1; mesh.userData = { kind: 'mark', m, y0, flat };
    out.push(mesh);
  }
  return out;
}
/** Per frame: boulder marks ride their boulder's top (logs = frame.dyn.logs). */
export function tickMarks(marks, logs, defs, surfY) {
  if (!logs) return;
  for (const o of marks) { const U = o.userData; if (!U.flat) continue; o.position.y = markY(U.m, surfY, logs, defs) - U.y0; }
}

// -- level props (EdgeProps sections) ----------------------------------------------------------------------------------------
/** Level props (buildProps) for one EdgeProps section [xa, xb): cards go into `cards` (the section's card mesh: bush / fern /
 *  grass / stump = atlas photos, stumps sunk to their roots), branch / log = flat decals lying on the trail top, rocks -> own stone mesh. `pine` props and generated pines (scenery.pine) are not
 *  drawn: no photo pine art yet (a code-built cone tree read as cartoonish). Own seeded stream: the older dressing keeps its placement. */
export function dressSection(EP, xa, xb, C, cards, sec) {
  const { TR, T, rim, info, man } = C, D = TUNING.render.gl.dress, B = TUNING.render.gl.props.bush, R = EP.R;
  const level = C.level || R.level || {}, stones = [], lying = [], low = Math.max(1, Math.round(1 / TUNING.render.gl.props.lowShare));
  const items = man ? man.items : [], of = k => items.filter(i => i.kind === k), zRig = T.half ?? 1.15;
  // level props: authored `props` + `propFill` (levelx buildProps), mapped onto the GL art
  const L = EP._lv || (EP._lv = buildProps(level)), rndL = EP._rndL || (EP._rndL = mulberry((EP.seed ^ 0x7f4a7c15) >>> 0));
  for (const p of L) {
    if (p.x < xa || p.x >= xb) continue;
    const K = PROP_KINDS[p.kind], hz = (Math.sin(p.seed * 91.7 + p.x * 12.9) * 43758.5) % 1, zo = Math.abs(hz) * (p.layer === 'far' ? 0.45 : 0.3);
    const I = info(p.x); if (!I) continue;
    const z = p.layer === 'far' ? -(rim + I.o(-1) + D.lv.farZ + zo) : p.layer === 'edgeFar' ? -((T.edge ?? 1.9) + 0.12 + zo) : p.layer === 'edgeNear' ? (T.edge ?? 1.9) + 0.12 + zo : rim + I.o(1) + D.lv.nearZ;
    const far = z < -rim + 0.05, gy = far ? EP.baseY(p.x, z, TR) : TR.surfY(p.x, Math.min(z, rim));
    let H = K.h * p.s;
    if (p.layer === 'near') { const yMax = TR.surfY(p.x, 0) - zRig * 0.5 - B.rigPad + z * 0.5; H = Math.min(H, yMax - gy); if (H < 0.12) continue; }   // foreground: top under the rig line
    const core = (EP._nl = (EP._nl || 0) + 1) % low === 0 || p.kind.startsWith('rock') || p.kind === 'log' || p.kind === 'stump';
    if (p.kind === 'pine') continue;                                   // no pine art (see above)
    if (p.kind.startsWith('rock')) { const r = (p.kind === 'rock_s' ? 0.22 : p.kind === 'rock_m' ? 0.45 : 0.85) * p.s * D.lv.rockR; stones.push({ x: p.x, y: gy + H * 0.25, z, r, k: 'rock', core: true }); continue; }
    const kind = { bush: 'bushKnee', fern: 'fern', grass: 'tussock', stump: 'stump', branch: 'branch', log: 'branch' }[p.kind], A = of(kind); if (!A.length) continue;
    const it = p.kind === 'log' ? A.find(i => /thick/.test(i.name)) || A[0] : p.kind === 'branch' ? A.find(i => /thin/.test(i.name)) || A[0] : A[Math.floor(Math.abs(hz) * 7 * A.length) % A.length];
    if (kind === 'branch') {                                           // lying wood: a flat decal on the drawn trail top (never an upright card),
      const size = (p.kind === 'log' ? 2.4 : 1.4) * p.s, ext = size * 0.5 * Math.max(1, it.rect[3] / it.rect[2]) * 0.5;   // pulled inside the rim on far / near layers
      const zd = Math.sign(z || 1) * Math.min(Math.abs(z), rim - 0.15 - ext), rot = (rndL() - 0.5) * 0.7;
      const d = { kind: 'lying', x: p.x, z: zd, size, rot, flip: p.flip, tint: [1, 1, 1].map(() => lerp(0.85, 1, rndL())), core: true, lvl: p.kind };
      lying.push({ it, ...d }); EP.items.lvProps.push(d); continue;
    }
    const asp = it.rect[3] / it.rect[2], long = false, w = long ? (p.kind === 'log' ? 2.4 : 1.4) * p.s * (H / (K.h * p.s)) : H / asp, h = long ? w * asp : H;
    const bend = p.kind === 'bush' || p.kind === 'fern' || p.kind === 'grass';
    const c = { kind: bend ? 'bush' : 'object', bk: kind, x: p.x, y: gy - (p.kind === 'stump' ? D.lv.stumpSink : D.lv.sink) * h, z, w, h, tilt: far ? EP._tiltS(TR, p.x, w) : 0, pin: far ? -(p.kind === 'stump' ? D.lv.stumpSink : D.lv.sink) * h : null, side: z < 0 ? -1 : 1, flip: p.flip,
      tint: [1, 1, 1].map(() => B.shade * lerp(0.92, 1.04, rndL())), sway: bend ? [rndL() * 6.283, (B.stiff[kind] ?? 0.5) * lerp(0.8, 1.2, rndL())] : null, core, lvl: p.kind };
    cards.push({ it, ...c }); EP.items.lvProps.push(c);
  }
  if (lying.length && man) sec.add(EP._decalMesh(lying, man, (x, z) => TR.surfY(x, z)));
  if (stones.length) { sec.add(EP._stoneMesh(stones, 'stone')); for (const s of stones) EP.items.lvProps.push({ kind: 'rock', ...s }); }
}

// -- secondary motion (antenna whip, cargo bounce) --------------------------------------------------------------------------
/** Second-order springs driven by the low-passed chassis acceleration (TUNING.fx.sec, as 2.5D): e.aX / e.aY = antenna tip (chassis
 *  x / y, m), e.cY = cargo vertical offset (m). Returns the state (created on first use; pass null to reset). Render only. */
export function secStep(e, v, dt) {
  const S = TUNING.fx.sec;
  if (!e) e = { ax: 0, ay: 0, pvx: v.vx || 0, pvy: v.vy || 0, aX: { x: 0, v: 0 }, aY: { x: 0, v: 0 }, cY: { x: 0, v: 0 } };
  if (!(dt > 0)) return e;
  const c = Math.cos(v.angle || 0), sn = Math.sin(v.angle || 0), vx = v.vx || 0, vy = v.vy || 0;
  let wx = (vx - e.pvx) / dt, wy = (vy - e.pvy) / dt; e.pvx = vx; e.pvy = vy;
  if (Math.abs(wx) > 60 || Math.abs(wy) > 60) wx = wy = 0;              // respawn / recover jump
  const k = 1 - Math.exp(-dt / S.accTau);
  e.ax += ((c * wx + sn * wy) - e.ax) * k; e.ay += ((-sn * wx + c * wy) - e.ay) * k;
  const wa = TAU * S.antHz, wc = TAU * S.cargoHz, n = Math.max(1, Math.ceil(dt / 0.008)), h = dt / n;
  for (let i = 0; i < n; i++) {
    e.aX.v += (-S.antGain * e.ax - wa * wa * e.aX.x - 2 * S.antZeta * wa * e.aX.v) * h; e.aX.x = clamp(e.aX.x + e.aX.v * h, -S.antMax, S.antMax);
    e.aY.v += (-S.antGain * e.ay - wa * wa * e.aY.x - 2 * S.antZeta * wa * e.aY.v) * h; e.aY.x = clamp(e.aY.x + e.aY.v * h, -S.antMax * 0.4, S.antMax * 0.4);
    e.cY.v += (-S.cargoGain * e.ay - wc * wc * e.cY.x - 2 * S.cargoZeta * wc * e.cY.v) * h; e.cY.x = clamp(e.cY.x + e.cY.v * h, -S.cargoMax, S.cargoMax);
  }
  return e;
}
const ANT_N = 6, ANT_S = 5;                                            // antenna tube: rings, sides
/** Antenna whip mesh (chassis frame), base (bx, by, bz), length L: a thin tapered tube, re-bent per frame (poseAntenna). */
export function buildAntenna(bx, by, bz, L) {
  const g = new THREE.BufferGeometry(), P = new Float32Array(ANT_N * ANT_S * 3), N = new Float32Array(ANT_N * ANT_S * 3), idx = [];
  for (let i = 0; i < ANT_N - 1; i++) for (let j = 0; j < ANT_S; j++) { const a = i * ANT_S + j, b = i * ANT_S + (j + 1) % ANT_S; idx.push(a, a + ANT_S, b, b, a + ANT_S, b + ANT_S); }
  g.setAttribute('position', new THREE.BufferAttribute(P, 3).setUsage(THREE.DynamicDrawUsage)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3).setUsage(THREE.DynamicDrawUsage)); g.setIndex(idx);
  const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: lin('#1a1b1e') })); m.name = 'antenna'; m.userData = { bx, by, bz, L }; m.frustumCulled = false;
  poseAntenna(m, 0, 0); return m;
}
/** Bend the whip: tip offset (tx, ty) along a cantilever curve (u² share), as the 2.5D antenna. */
export function poseAntenna(m, tx, ty) {
  const { bx, by, bz, L } = m.userData, P = m.geometry.attributes.position, N = m.geometry.attributes.normal;
  for (let i = 0; i < ANT_N; i++) {
    const u = i / (ANT_N - 1), c = u * u, x = bx - 0.05 * u + tx * c, y = by + L * u * (1 - 0.18 * Math.abs(tx) * u) + ty * c * 0.5, r = lerp(0.014, 0.006, u);
    for (let j = 0; j < ANT_S; j++) { const a = j / ANT_S * TAU, cx = Math.cos(a), cz = Math.sin(a), k = i * ANT_S + j; P.setXYZ(k, x + cx * r, y, bz + cz * r); N.setXYZ(k, cx, 0, cz); }
  }
  P.needsUpdate = true; N.needsUpdate = true; m.geometry.computeBoundingSphere();
}
/** Jerry can (cargo, chassis frame) centred at (x, y0 bottom, z): olive body, handle, cap. */
export function buildCan(x, y0, z) {
  const geo = mergeCol([[new THREE.BoxGeometry(0.34, 0.32, 0.17).translate(0, 0.16, 0), '#3e4630'], [new THREE.BoxGeometry(0.2, 0.04, 0.05).translate(-0.04, 0.34, 0), '#30361f'], [new THREE.CylinderGeometry(0.025, 0.025, 0.05, 6).translate(0.11, 0.345, 0), '#2b2b2b']]);
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true })); m.position.set(x, y0, z); m.name = 'cargo'; m.userData.y0 = y0;
  return m;
}
