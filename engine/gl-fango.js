// engine/gl-fango.js — Fango GT (crawler05, look.model 'fango'): a lifted mid-engine wedge coupe. Low pointed nose with two lamp
// pods, a fast screen, a short cab, flying buttresses down to a ducktail, a black louvred engine cover between them, a roof
// scoop (the intake), bolted black arch flares, black rocker + bumpers. Built in code from the rig-model kit (gl-rigkit.js).
// Drawn in its own body frame at the Fango_S ref's proportions (223 px/m: both arch centres on the axles) and stored LIFT
// higher in the chassis frame; the arches are opened round the hub's full-bump position, so the tyre stands ~0.4 m under the
// arch top at rest (sub-frame rail, shock tower, coil-over and liner in the gap) and fills it at full bump.
// Wheel centres, tyre size and track = the physics shape; body width / height are art-vs-physics gaps (docs/rig-models-status.md).
// Art geometry: FANGO_ART (= the truck JSON identity.art). Render only.
import * as THREE from './vendor/three.mjs';
import { makeLay, Acc, extr, box, cyl, pipe, loft, both, sheet, zyPlate, inward, flipWinding, norm2, rrect, assemble, atlasPainter, textureSteps, geometrySteps, drain,
  headLampRect, markerLamp, doorMirror, doorHandle, flareSection } from './gl-rigkit.js';
/** Closed section swept along an arch polyline with a section PER POINT (the kit's sweep() with one section: the flare follows
 *  the body's varying width). secs[i] = [[s along the outward normal, z], ...]. */
function sweepV(pts, secs) {
  const n = pts.length, m = secs[0].length, pos = [], idx = [];
  for (let i = 0; i < n; i++) { const q = norm2(pts, i); for (const [s, z] of secs[i]) pos.push(pts[i][0] + q[0] * s, pts[i][1] + q[1] * s, z); }
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < m; j++) { const a = i * m + j, b = i * m + (j + 1) % m, c = a + m, d = b + m; idx.push(a, c, b, b, c, d); }
  for (let j = 1; j < m - 1; j++) { idx.push(0, j, j + 1); const o = (n - 1) * m; idx.push(o, o + j + 1, o + j); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const h = g.toNonIndexed(), P = h.attributes.position.array; let vol = 0;
  for (let t = 0; t < P.length; t += 9) vol += P[t] * (P[t + 4] * P[t + 8] - P[t + 5] * P[t + 7]) - P[t + 1] * (P[t + 3] * P[t + 8] - P[t + 5] * P[t + 6]) + P[t + 2] * (P[t + 3] * P[t + 7] - P[t + 4] * P[t + 6]);
  if (vol < 0) for (let t = 0; t < P.length; t += 9) for (let k = 0; k < 3; k++) { const i = t + 3 + k, j = t + 6 + k, q = P[i]; P[i] = P[j]; P[j] = q; }
  h.computeVertexNormals(); return h;
}

export const FANGO_PARTS = ['body', 'frame', 'fenders', 'bumpers', 'skid', 'winch', 'mirrors', 'lights', 'lightbar', 'glass', 'interior', 'engine', 'exhaust'];
/** Parts that may leave the art outline in side view (fairlead, mirrors, tail pipes, light bar). */
export const FANGO_ACCESSORIES = ['winch', 'mirrors', 'exhaust', 'lightbar'];
/** Built but not fitted at the start (upgrade): roof light bar. */
export const FANGO_OFF = ['lightbar'];

/** Body lift (m): the body frame's origin over the chassis frame's. HUB: the physics hub at rest, in the body frame. */
const LIFT = 0.14, HUB = -0.39625 - LIFT;
/** Art dimensions (body frame, m). GW = greenhouse at the belt, GR = at the roof (tumblehome), ZL = arch well liners, FLOOR =
 *  the flat floor, BELLY = the skid. The body width varies along x (hwF: nose taper, front fenders, a waist at the cabin, wide
 *  rear haunches); BW = its widest point. */
const GW = 0.70, GR = 0.52, ZL = 0.39, BELT = 0.585, ROOF = 1.0, FLOOR = -0.21, BELLY = -0.26, TK = (GW - GR) / (ROOF - BELT);
const arch = (cx, cy, rx, ry, yR, yF, n) => {                          // arch edge rear foot -> over the top -> front foot
  const t0 = Math.PI - Math.asin(Math.max(-1, Math.min(1, (yR - cy) / ry))), t1 = Math.asin(Math.max(-1, Math.min(1, (yF - cy) / ry))), o = [];
  for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; o.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
  return o;
};
/** Arch openings (round the hub at full bump, radius = tyre + 6 cm): cx, cy, rx, ry, rear / front foot y. */
const ARCHF = [1.38, FLOOR, 0.53, 0.53, FLOOR, -0.15], ARCHR = [-1.38, FLOOR, 0.53, 0.53, -0.10, FLOOR];
const AX = 0.93, AY = BELT, RX = 0.258, RY = 0.955, ax = y => AX + (RX - AX) * (y - AY) / (RY - AY);   // fast screen: cowl -> roof front (A pillar line)
const zg = y => GW - TK * (y - BELT);                                  // greenhouse half-width at height y (leaning sides)
/** Greenhouse side + flying buttress as one leaning wall: belt, A pillar, roof, the fastback line down to the ducktail. */
const GH = [[-1.86, 0.57], [0.905, 0.57], [AX, AY], [RX, RY], [0.20, 0.985], [0.08, ROOF], [-0.50, ROOF], [-0.684, 0.969], [-0.886, 0.924], [-1.86, 0.675]];
/** Door glass: one pane, its sill dipping toward the front, a rounded rear edge (no quarter glass: a solid buttress). */
const WIN = [[-0.50, 0.66], [-0.38, 0.625], [0.76, 0.615], [0.30, 0.90], [-0.34, 0.90], [-0.46, 0.85]];
const inset = (P, d) => { const c = P.reduce((a, p) => [a[0] + p[0] / P.length, a[1] + p[1] / P.length], [0, 0]); return P.map(p => { const l = Math.hypot(p[0] - c[0], p[1] - c[1]); return [p[0] + (c[0] - p[0]) * d / l, p[1] + (c[1] - p[1]) * d / l]; }); };
const lin = (T, x) => { if (x <= T[0][0]) return T[0][1]; for (let i = 1; i < T.length; i++) if (x <= T[i][0]) { const a = T[i - 1], b = T[i]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); } return T.at(-1)[1]; };
const curve = T => x => {                                               // Catmull-Rom through [x, v] nodes (x ascending)
  if (x <= T[0][0]) return T[0][1]; if (x >= T.at(-1)[0]) return T.at(-1)[1];
  let i = 0; while (x > T[i + 1][0]) i++;
  const p0 = T[Math.max(0, i - 1)][1], p1 = T[i][1], p2 = T[i + 1][1], p3 = T[Math.min(T.length - 1, i + 2)][1], t = (x - T[i][0]) / (T[i + 1][0] - T[i][0]);
  return 0.5 * (2 * p1 + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t + (-p0 + 3 * p1 - 3 * p2 + p3) * t * t * t);
};
const bell = u => (Math.abs(u) < 1 ? (1 - u * u) ** 2 : 0);
/** Body half-width along x (plan view): the nose tapers, the front fenders swell, the cabin is the waist, the rear haunches are widest. */
const hwF = curve([[-2.19, 0.875], [-1.9, 0.905], [-1.38, 0.92], [-0.95, 0.90], [-0.55, 0.855], [0.0, 0.835], [0.6, 0.85], [1.0, 0.88], [1.38, 0.895], [1.8, 0.88], [2.0, 0.855], [2.12, 0.80], [2.2, 0.72]]);
/** Character line height: high over the front fender, dipping along the door, kicking up into the rear haunch (the hip). */
const CL = curve([[-2.19, 0.45], [-0.95, 0.47], [-0.30, 0.32], [0.45, 0.32], [0.95, 0.40], [2.2, 0.40]]);
const HOOD = [[0.93, BELT], [1.2, 0.575], [1.42, 0.545], [1.65, 0.48], [1.83, 0.41], [2.05, 0.275], [2.15, 0.20]];   // bonnet centre line: x, top y
const hoodY = x => lin(HOOD, x);
const REAR = [[-2.19, 0.70], [-2.03, 0.69], [-1.87, 0.665], [-0.9, 0.60], [-0.70, BELT]];                     // rear deck under the buttresses
/** Top of the lower body: centre line (a valley bonnet in front), the outer shoulder (raised fender blisters over the front
 *  wheels, a haunch crown over the rear ones: the wedge line is broken by both). */
const yMid = x => (x >= AX ? hoodY(x) : x >= -0.70 ? BELT : lin(REAR, x));
const yTop = x => yMid(x) + (x > 0 ? 0.05 * bell((x - 1.38) / 0.6) : 0.035 * bell((x + 1.38) / 0.6));
const circ = (A, x) => { const d = x - A[0]; return Math.abs(d) < A[2] ? A[1] + Math.sqrt(A[2] * A[2] - d * d) : -9; };
/** Bottom edge of the body side (the arches cut up into it). */
const yBot = x => Math.max(x > 1.38 ? (x > 2.10 ? lin([[2.10, -0.15], [2.185, -0.07], [2.2, 0.0]], x) : -0.15) : x < -1.898 ? lin([[-2.2, 0.10], [-2.0, -0.10], [-1.898, -0.10]], x) : FLOOR,
  circ(ARCHF, x), circ(ARCHR, x));
/** Half cross-section of the lower body at x (near side, [x, y, z]): tucked bottom, the character line as a crisp step, the
 *  side rolling in to the shoulder, the top over to the centre line. */
const section = x => {
  const W = hwF(x), yb = yBot(x), yt = yTop(x), y0 = yMid(x), yc = Math.min(CL(x), yb + 0.55 * (yt - yb)), ys = Math.max(yc + 0.012, yt - 0.03);
  return [[x, yb, W - 0.05], [x, yb + 0.4 * (yc - yb), W - 0.016], [x, yc, W], [x, yc + 0.006, W - 0.008], [x, yc + 0.65 * (ys - yc), W - 0.03], [x, ys, W - 0.055], [x, yt, W - 0.10],
    [x, y0 + 0.35 * (yt - y0) + 0.01, 0.5 * W], [x, y0 + 0.012, 0]];
};
/** Body side z at (x, y) (from the cross-section): handles, intakes, decals sit on it. */
const zSide = (x, y) => { const S = section(x); for (let i = 1; i < 6; i++) if (y <= S[i][1]) { const a = S[i - 1], b = S[i], t = Math.max(0, Math.min(1, (y - a[1]) / ((b[1] - a[1]) || 1))); return a[2] + (b[2] - a[2]) * t; } return S[5][2]; };
/** Top surface y at (x, z) (centre -> half-width point): bonnet vents and catches sit on it. */
const yOn = (x, z) => { const S = section(x), a = S[8], b = S[7], t = Math.min(1, Math.abs(z) / b[2]); return a[1] + (b[1] - a[1]) * t; };
let BW = 0; for (let x = -2.19; x <= 2.2; x += 0.01) BW = Math.max(BW, hwF(x)); BW = Math.ceil(BW * 1000) / 1000;
const flareZ = x => Math.min(1.006, hwF(x) - 0.035 + 0.105);                 // flare outer edge (inside the tyre's outer face 1.016)
let FZ = 0; for (const A of [ARCHF, ARCHR]) for (const [x] of arch(...A, 18)) FZ = Math.max(FZ, flareZ(x)); FZ = Math.ceil(FZ * 1000) / 1000;
const DECK = [[-0.78, 0.815], [-1.82, 0.68]], deckY = x => DECK[0][1] + (DECK[1][1] - DECK[0][1]) * (x - DECK[0][0]) / (DECK[1][0] - DECK[0][0]);   // engine cover top
/** Coil-over tops (near side, body frame; renderer: lower eye on the axle): on a shock tower high in each arch, in view. */
const SHOCKS = [[1.38, 0.235, 0.56], [-1.38, 0.235, 0.56]];
/** Link brackets under the floor (near side, body frame). */
const LINKS = [[0.55, -0.245, 0.46], [-0.55, -0.245, 0.46]];
const r3 = v => Math.round(v * 1000) / 1000, up = p => [p[0], r3(p[1] + LIFT), p[2]];
/** Side outline in the BODY frame (every drawn non-accessory part stays inside, + 2 cm). */
const OUT = [[-2.02, -0.13], [-2.23, 0.09], [-2.25, 0.22], [-2.245, 0.70], [-2.25, 0.77], [-2.04, 0.75], [-1.87, 0.70], [-0.886, 0.935], [-0.684, 0.98], [-0.50, 1.015],
  [-0.44, 1.02], [-0.40, 1.085], [-0.06, 1.085], [-0.02, 1.06], [0.0, 1.012], [0.20, 0.997], [0.27, 0.967], [0.96, 0.625],
  ...[1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7].map(x => [x, r3(yTop(x) + 0.02)]), [1.80, 0.445], [2.09, 0.445], [2.10, 0.27], [2.17, 0.235], [2.215, 0.215],
  [2.215, 0.06], [2.27, 0.05], [2.33, 0.0], [2.33, -0.09], [2.26, -0.14], [2.09, -0.18], [1.0, -0.275], [-1.0, -0.275]];
/** The art record in the CHASSIS frame (heights include the lift): test + identity.art. */
export const FANGO_ART = {
  outline: [OUT.map(([x, y]) => [x, r3(y + LIFT)])],
  lift: LIFT, roofY: r3(ROOF + LIFT), beltY: r3(BELT + LIFT), hoodY: r3(0.575 + LIFT), deckY: r3(0.68 + LIFT), bellyY: r3(BELLY + LIFT), sillY: r3(FLOOR + LIFT), frameY: r3(-0.11 + LIFT),
  frontX: 2.285, rearX: -2.235, cabBackX: -0.70, archTopY: r3(0.32 + LIFT), archR: 0.53,
  halfBody: BW, halfRoof: GR, halfDeck: BW, halfFlares: FZ, intakeY: r3(ROOF + 0.04 + LIFT), lightBarY: r3(ROOF + 0.07 + LIFT),
};
const FGL = makeLay([-2.35, 2.40], [1.20, -0.35], 1.0);              // atlas regions in this rig's metres (body frame)

function* fangoAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#6b2bbd', FANGO_PARTS, FGL, LIFT);
  const sg = lite ? 6 : 10, sg2 = lite ? 4 : 6, an = lite ? 10 : 18, bev = lite ? 0 : 0.03, bs = lite ? 1 : 3, bn = lite ? 1 : 3;
  const wmP = shape.winchMount || [2.3, 0.12], wm = [wmP[0], wmP[1] - LIFT];     // the physics winch mount in the body frame
  const lean = g => { const h = g.index ? g.toNonIndexed() : g, P = h.attributes.position; for (let i = 0; i < P.count; i++) P.setZ(i, P.getZ(i) - TK * (P.getY(i) - BELT)); h.deleteAttribute('normal'); h.computeVertexNormals(); return h; };   // tumblehome (near side)
  const quad = (a, b, c, d) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3)); g.computeVertexNormals(); return g; };

  // ---- body: the lower body lofted through cross-sections nose -> tail (variable width, crisp character line + shoulder,
  // the arches cut up into its bottom edge, a nose cap and a flat Kamm tail), dark tunnels round each arch, a side skirt; the
  // leaning greenhouse + buttress walls with deep window reveals, roof + scoop, cab back wall, a black engine cover with chevron
  // vents, a ducktail lip, the fast windscreen in a proud frame
  const AF = arch(...ARCHF, an), AR = arch(...ARCHR, an);
  const XS = (() => { const S = [...AF, ...AR].map(p => p[0]), inA = x => (x > 0.84 && x < 1.915) || (x < -0.84 && x > -1.905);
    for (let x = -2.19; x < 2.19; x += lite ? 0.22 : 0.11) if (!inA(x)) S.push(x);
    S.push(2.195, 2.17, 2.14, 2.10, AX, -0.70, -2.0, -2.10, -2.19); S.sort((a, b) => b - a);
    return S.filter((x, k) => !k || S[k - 1] - x > 0.012); })();
  const facing = (g, ref) => { const P = g.attributes.position.array, N = g.attributes.normal.array; let d = 0;
    for (let t = 0; t < P.length; t += 9) { const r = ref((P[t] + P[t + 3] + P[t + 6]) / 3, (P[t + 1] + P[t + 4] + P[t + 7]) / 3, (P[t + 2] + P[t + 5] + P[t + 8]) / 3); d += N[t] * r[0] + N[t + 1] * r[1] + N[t + 2] * r[2]; } return d; };
  const outward = (make, ref) => { const g = make(false); return facing(g, ref) >= 0 ? g : make(true); };
  const rings = XS.map(section);
  both(acc, 'body', outward(f => loft(rings, f), (x, y, z) => [0, y - 0.25, z]), 'paint', 32);
  const capPoly = S => [...S.map(p => [p[2], p[1]]), ...S.slice(0, -1).reverse().map(p => [-p[2], p[1]])];
  acc.add('body', zyPlate(capPoly(rings[0]), [], XS[0] - 0.004, XS[0]), 'paint');                                                // nose cap
  acc.add('body', zyPlate(capPoly(rings.at(-1)), [], XS.at(-1), XS.at(-1) + 0.004), 'paint');                                     // tail face
  for (const [A, c] of [[AF, ARCHF], [AR, ARCHR]]) {                                                                              // arch tunnels
    const pos = []; for (let k = 0; k < A.length - 1; k++) { const [x0, y0] = A[k], [x1, y1] = A[k + 1], z0 = hwF(x0) - 0.048, z1 = hwF(x1) - 0.048;
      pos.push(x0, y0, ZL, x1, y1, ZL, x1, y1, z1, x0, y0, ZL, x1, y1, z1, x0, y0, z0); }
    const make = f => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos.slice(), 3)); if (f) flipWinding(g); g.computeVertexNormals(); return g; };
    both(acc, 'body', outward(make, (x, y) => [c[0] - x, c[1] - y, 0]), 'well');
  }
  both(acc, 'body', zyPlate([[0.79, -0.245], [0.838, -0.245], [0.848, -0.205], [0.848, -0.06], [0.818, -0.022], [0.79, -0.022]], [], -0.80, 0.80), 'paint');   // side skirt
  acc.add('interior', quad([-0.68, 0.603, GW - 0.03], [0.90, 0.59, GW - 0.03], [0.90, 0.59, -GW + 0.03], [-0.68, 0.603, -GW + 0.03]), 'interior');   // cabin floor on the shell top
  for (const s of [1, -1]) { const x = 1.17, y = yOn(x, 0.28) - 0.02; acc.add('body', box(1.08, 1.26, y, y + 0.035, s > 0 ? 0.18 : -0.38, s > 0 ? 0.38 : -0.18), (xx, yy, z, nx, ny) => (ny > 0.5 ? 'mesh' : 'trim'));   // bonnet vents in the valley
    if (!lite) { const y2 = yOn(1.95, 0.30); acc.add('body', cyl([1.95, y2 - 0.005, s * 0.30], [1.95, y2 + 0.012, s * 0.30], 0.024, 8), 'satin'); } }               // bonnet catches
  yield;
  both(acc, 'body', lean(extr(GH, GW - 0.035, GW, 0, 1, [WIN])), 'paint');                                                                    // greenhouse + buttress walls (leaning)
  if (!lite) both(acc, 'body', lean(extr(WIN, GW - 0.03, GW + 0.012, lite ? 0 : 0.004, 1, [inset(WIN, 0.03)])), 'trim');                    // proud black window frame (deep reveal)
  acc.add('body', extr([[ax(0.90), 0.90], [RX, RY], [0.20, 0.985], [0.08, ROOF], [-0.50, ROOF], [-0.684, 0.969], [-0.70, 0.93], [-0.66, 0.93], [-0.50, 0.965], [0.07, 0.965], [0.19, 0.95], [ax(0.90) - 0.04, 0.90]], -GR - 0.005, GR + 0.005, lite ? 0 : 0.02, 2), 'paint');   // roof
  acc.add('body', extr([[-0.42, ROOF - 0.005], [-0.05, ROOF - 0.005], [-0.04, ROOF + 0.05], [-0.08, ROOF + 0.068], [-0.36, ROOF + 0.068]], -0.19, 0.19, lite ? 0 : 0.015, 2), (x, y, z, nx) => (nx > 0.7 ? 'mesh' : 'paint'));   // roof scoop, open mouth (the intake)
  acc.add('body', zyPlate([[-GW, 0.57], [GW, 0.57], [zg(0.96), 0.96], [-zg(0.96), 0.96]], [[[-0.46, 0.84], [-0.40, 0.92], [0.40, 0.92], [0.46, 0.84]]], -0.70, -0.67), (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint'));   // cab back wall, rear window
  // engine cover: a black lid sloping from under the rear window to the ducktail, a raised centre spine and chevron vents
  // pointing forward (V slats either side of the spine)
  acc.add('body', extr([[-0.70, 0.60], [-0.70, 0.80], DECK[0], DECK[1], [-1.86, 0.62]], -0.60, 0.60, 0, 1), 'rubber');
  { const sl = Math.atan2(DECK[0][1] - DECK[1][1], DECK[0][0] - DECK[1][0]), L = DECK[0][0] - DECK[1][0] - 0.12, xm = (DECK[0][0] + DECK[1][0]) / 2;
    acc.add('body', box(-L / 2, L / 2, -0.012, 0.016, -0.035, 0.035).rotateZ(sl).translate(xm, deckY(xm) + 0.008, 0), 'plastic');
    const a = 0.70, len = 0.34;
    for (let k = 0; k < (lite ? 3 : 5); k++) { const x = -0.92 - k * (lite ? 0.30 : 0.19), cx = x - 0.5 * len * Math.sin(a), cz = 0.06 + 0.5 * len * Math.cos(a);
      both(acc, 'body', extr([[-0.032, -0.01], [0.032, -0.01], [0.026, 0.012], [-0.026, 0.012]], -len / 2, len / 2, 0, 1).rotateY(-a).rotateZ(sl).translate(cx, deckY(cx) + 0.006, cz), 'plastic'); } }
  acc.add('body', extr([[-2.11, 0.70], [-2.19, 0.695], [-2.235, 0.725], [-2.225, 0.745], [-2.11, 0.716]], -hwF(-2.19) + 0.10, hwF(-2.19) - 0.10, lite ? 0 : 0.008, 1), 'paint');   // ducktail lip
  // windscreen: the glass set back in the A pillar plane between proud body-colour pillars, a black cowl, a wiper
  { const yb = 0.605, yt = 0.945, zi = y => zg(y) - 0.036, o = 0.022, P = (y, s) => [ax(y) - o, y - o * 0.5, s * zi(y)];
    acc.add('glass', quad(P(yb, -1), P(yb, 1), P(yt, 1), P(yt, -1)), 'glass');
    acc.add('body', box(0.86, 0.95, 0.575, 0.60, -zg(0.59), zg(0.59)), 'trim');
    for (const s of [1, -1]) acc.add('body', pipe([[ax(0.59) + 0.004, 0.59, s * (zg(0.59) - 0.018)], [ax(0.965) + 0.004, 0.965, s * (zg(0.965) - 0.018)]], 0.022, lite ? 4 : 6, 0, 0, true), 'paint');   // A pillars
    if (!lite) { acc.add('body', box(ax(yb) - 0.01, ax(yb) + 0.002, yb + 0.012, yb + 0.022, -0.30, 0.34), 'rubber'); acc.add('body', box(ax(yb) - 0.016, ax(yb), yb - 0.008, yb + 0.02, 0.0, 0.014), 'bezel'); } }
  doorHandle(acc, 'body', -0.36, 0.45, zSide(-0.30, 0.45), 0.13, 'satin');
  if (!lite) both(acc, 'body', cyl([-1.03, 0.74, zg(0.74) - 0.004], [-1.03, 0.74, zg(0.74) + 0.006], 0.07, 14), 'satin');                           // fuel filler cap on the buttress
  yield;

  // ---- fenders: the kit's stepped flare section (chunky, bolted) swept round both arches, following the body's width; dark
  // well liners inboard of the rails. Side intake: a low gill ahead of each rear wheel (a dark slot in a lipped surround, three
  // horizontal fins)
  for (const A of [AF, AR]) {
    const secs = A.map(([x]) => flareSection(hwF(x) - 0.035, flareZ(x), 1.2));
    both(acc, 'fenders', sweepV(A, secs), 'trim', 35);
    if (!lite) for (let k = 1; k < A.length - 1; k += 2) { const q = norm2(A, k), p = A[k], B = hwF(p[0]) - 0.035; both(acc, 'fenders', cyl([p[0] + q[0] * 0.066, p[1] + q[1] * 0.066, B + 0.006], [p[0] + q[0] * 0.066, p[1] + q[1] * 0.066, B + 0.02], 0.011, 6), 'steel'); }
    both(acc, 'body', sheet(A, ZL), 'mesh');
  }
  { const G = [[-0.79, 0.05], [-0.40, 0.05], [-0.46, 0.22], [-0.73, 0.22]], zs = Math.min(zSide(-0.79, 0.05), zSide(-0.40, 0.22)) - 0.006;
    both(acc, 'body', extr(G, zs - 0.02, zs + 0.004, 0, 1), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'mesh' : 'trim'));
    if (!lite) both(acc, 'body', extr([[-0.81, 0.035], [-0.37, 0.035], [-0.44, 0.235], [-0.75, 0.235]], zs - 0.01, zs + 0.012, 0.004, 1, [inset(G, 0.006)]), 'paint');   // lipped surround
    for (const y of lite ? [0.135] : [0.09, 0.135, 0.18]) both(acc, 'body', box(-0.77 + (y - 0.05) * 0.35, -0.42 - (y - 0.05) * 0.35, y - 0.008, y + 0.008, zs - 0.01, zs + 0.012), 'paint'); }
  // ---- frame: a sub-frame rail each side through both arch gaps, a shock tower hoop high in each arch (the coil-over top),
  // bump stops, link brackets under the floor
  both(acc, 'frame', extr([[-1.92, -0.11], [1.95, -0.11], [1.95, 0.01], [-1.92, 0.01]], 0.41, 0.49, 0, 1), 'cast');
  for (const S of SHOCKS) { const x = S[0];
    both(acc, 'frame', pipe([[x - 0.17, -0.05, 0.46], [x - 0.14, 0.262, 0.56], [x + 0.14, 0.262, 0.56], [x + 0.17, -0.05, 0.46]], 0.026, sg2, 0.07, bn), 'cast');
    both(acc, 'frame', box(x - 0.045, x + 0.045, S[1] - 0.04, S[1] + 0.03, 0.525, 0.54), 'steel');
    both(acc, 'frame', cyl([x + 0.26 * Math.sign(x), -0.11, 0.45], [x + 0.26 * Math.sign(x), -0.19, 0.45], 0.04, sg2, 0.028), 'rubber'); }
  for (const L of LINKS) both(acc, 'frame', extr([[L[0] - 0.09, FLOOR], [L[0] + 0.09, FLOOR], [L[0] + 0.04, BELLY], [L[0] - 0.04, BELLY]], 0.42, 0.50, 0, 1), 'steel');
  yield;

  // ---- engine (mid, under the louvres: only what hangs under the floor shows): transfer case with both outputs toward the
  // near side (offset diffs), output yokes; a belly skid plate under it
  acc.add('engine', extr([[-0.74, FLOOR + 0.01], [-0.24, FLOOR + 0.01], [-0.21, -0.25], [-0.72, -0.25]], -0.10, 0.28, 0, 1), 'cast');
  for (const [x, d] of [[-0.215, 1], [-0.735, -1]]) acc.add('engine', cyl([x, -0.232, 0.16], [x + d * 0.06, -0.232, 0.16], 0.022, sg2), 'steel');
  acc.add('skid', box(-0.82, -0.14, BELLY, -0.248, -0.18, 0.36), 'armor');
  // ---- bumpers: a chunky black front bumper carrying the fairlead (black in the atlas: wear + grime), intake meshes, red tow
  // hooks; the rear bumper is the shell's black lower tail: shackles on it
  acc.add('bumpers', extr([[2.08, -0.165], [2.25, -0.125], [2.285, -0.06], [2.285, 0.0], [2.26, 0.035], [2.17, 0.04], [2.17, -0.05]], -0.80, 0.80, lite ? 0 : 0.014, 1), 'paint');
  both(acc, 'bumpers', box(2.28, 2.291, -0.10, -0.01, 0.24, 0.72), 'mesh');
  for (const s of [1, -1]) {
    acc.add('bumpers', pipe([[2.27, -0.02, s * 0.17], [2.305, -0.02, s * 0.17], [2.312, -0.07, s * 0.17], [2.28, -0.088, s * 0.17]], 0.012, sg2, 0.02, lite ? 1 : 2), 'red');
    if (!lite) acc.add('bumpers', new THREE.TorusGeometry(0.035, 0.011, 5, 10).rotateY(Math.PI / 2).translate(-2.225, 0.13, s * 0.42), 'steel');
  }
  // ---- winch: fairlead at the physics mount, in the bumper's face
  acc.add('winch', box(wm[0] - 0.014, wm[0] - 0.004, wm[1] - 0.04, wm[1] + 0.04, -0.11, 0.11), 'alloy');
  for (const s of [1, -1]) acc.add('winch', cyl([wm[0] - 0.012, wm[1] - 0.035, s * 0.075], [wm[0] - 0.012, wm[1] + 0.035, s * 0.075], 0.014, sg2), 'steel');   // fairlead rollers
  yield;

  // ---- lights: a kit rectangular head lamp in a rounded pod on each nose corner (the pod's tail buried in the bonnet), amber
  // strips on the nose face; tail: a slanted "ladder" lamp on each corner (two red bars over a clear reverse bar in a black
  // trapezoid housing), a clear strip under the ducktail
  const heads = [], tails = [], hy = 0.335, pz = 0.62, pw = 0.13, ph = 0.072;
  for (const s of [1, -1]) {
    const R = rrect(pz - pw, hy - ph, pz + pw, hy + ph, 0.062, lite ? 3 : 6).map(([z, y]) => [s * z, y]);
    acc.add('lights', zyPlate(R, [], 1.84, 2.046), 'paint', 40);                                                                       // pod (rounded section)
    acc.add('lights', zyPlate(R, [[[s * (pz - 0.112), hy - 0.056], [s * (pz + 0.112), hy - 0.056], [s * (pz + 0.112), hy + 0.056], [s * (pz - 0.112), hy + 0.056]]], 2.046, 2.06), 'paint');   // its front ring
    heads.push(headLampRect(acc, 'lights', 2.06, hy, s * pz, 0.10, 0.044, lite, 'trim', 0.012, 0.05));
    markerLamp(acc, 'lights', 2.199, 0.06, 0.09, s * 0.42, 0.11, 'amber', 'trim');
    const T = [[0.40, 0.40], [0.835, 0.40], [0.80, 0.585], [0.45, 0.585]].map(([z, y]) => [s * z, y]);
    acc.add('lights', zyPlate(T, [], -2.204, -2.188), 'trim');                                                                         // housing
    for (const [y0, y1, k] of [[0.535, 0.57, 'tl4'], [0.48, 0.515, 'tl3'], [0.42, 0.455, 'rv3']]) {
      const zi = 0.44 + (y0 - 0.40) * 0.19, zo = 0.80 - (y0 - 0.40) * 0.19;
      acc.add('lights', box(-2.211, -2.203, y0, y1, s > 0 ? zi : -zo, s > 0 ? zo : -zi), (x, y, z, nx) => (nx < -0.5 ? k : 'bezel')); }
    tails.push([-2.212, 0.525, s * 0.62]);
  }
  acc.add('lights', box(-2.198, -2.186, 0.62, 0.65, -0.16, 0.16), (x, y, z, nx) => (nx < -0.5 ? 'rv3' : 'bezel'));
  acc.add('body', box(-2.199, -2.18, 0.285, 0.40, -0.34, 0.34), 'mesh');                                                                          // tail mesh panel between the lamps
  // ---- lightbar (an upgrade: built, not fitted): on the roof's front edge, ahead of the scoop
  acc.add('lightbar', box(0.04, 0.12, ROOF - 0.01, ROOF + 0.07, -0.42, 0.42), 'bezel');
  for (let i = 0; i < 4; i++) acc.add('lightbar', box(0.12, 0.124, ROOF + 0.005, ROOF + 0.06, -0.40 + i * 0.205, -0.215 + i * 0.205), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  // ---- mirrors (kit): a black head on a short stalk at the front of each door glass
  for (const s of [1, -1]) doorMirror(acc, 'mirrors', s, zg(0.66) - 0.01, { foot: [0.60, 0.64], arm: [0.58, 0.69], x0: 0.52, x1: 0.58, y0: 0.66, y1: 0.75, near: 0.05, far: 0.19, r: 0.012, kind: 'trim' });
  // ---- exhaust: twin polished tips high in the tail's mesh panel
  const smoke = [];
  for (const s of [1, -1]) {
    acc.add('exhaust', cyl([-2.15, 0.34, s * 0.20], [-2.24, 0.34, s * 0.20], 0.05, lite ? 8 : 12, 0.05, false), 'polish');
    acc.add('exhaust', inward(cyl([-2.15, 0.34, s * 0.20], [-2.238, 0.34, s * 0.20], 0.043, lite ? 8 : 12, 0.043, false)), 'soot');
    if (!lite) acc.add('exhaust', new THREE.TorusGeometry(0.047, 0.006, 5, 12).rotateY(Math.PI / 2).translate(-2.24, 0.34, s * 0.20), 'polish');
    smoke.push([-2.26, 0.34, s * 0.20]);
  }
  // ---- interior: floor at the belt (the shell top), two bucket seats, dash, wheel
  both(acc, 'interior', extr([[-0.60, 0.52], [-0.16, 0.52], [-0.14, 0.66], [-0.40, 0.69], [-0.50, 0.90], [-0.60, 0.92], [-0.64, 0.70]], 0.12, 0.50, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
  acc.add('interior', extr([[0.50, 0.57], [0.86, 0.58], [0.84, 0.63], [0.66, 0.68], [0.50, 0.64]], -0.64, 0.64), 'plastic');
  { const c = new THREE.Vector3(0.40, 0.73, 0.32), d = new THREE.Vector3(-0.9, 0.42, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.15, 0.015, lite ? 4 : 6, lite ? 10 : 16).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.62, 0.65, 0.32], [c.x, c.y, c.z], 0.018, sg2), 'plastic'); }
  // ---- glass: door windows set deep in their reveals (leaning), rear window (the windscreen is with the body)
  both(acc, 'glass', lean(sheet(inset(WIN, lite ? 0 : 0.03), GW - 0.032)), 'glass');
  acc.add('glass', sheet([[-0.46, 0.84], [0.46, 0.84], [0.40, 0.92], [-0.40, 0.92]], 0).rotateY(-Math.PI / 2).translate(-0.675, 0, 0), 'glass');

  // everything the renderer reads is in the CHASSIS frame (body frame + LIFT)
  return { acc, heads: heads.map(up), tails: tails.map(up), shocks: SHOCKS.map(up), lift: LIFT,
    drive: { tc: up([-0.80, -0.232, 0.16]), tcF: up([-0.15, -0.232, 0.16]) },
    // suspension pieces sized for this rig (kit suspTube / suspDiff / suspCoil, posed by the renderer): slim alloy-grey axles,
    // offset diffs with a real housing, long coil-overs with many fine turns, link arms from the brackets under the floor
    susp: { color: '#63676d', axleR: 0.06, diffR: 0.15, pinion: 0.11, diffZ: 0.16, coilR: 0.07, wire: 0.013, turns: 11, damperR: 0.03, linkR: 0.03, shaftR: 0.035, links: LINKS.map(up) },
    smoke: { x: smoke[0][0], y: r3(smoke[0][1] + LIFT), z: smoke[0][2], xFar: smoke[1][0], yFar: r3(smoke[1][1] + LIFT), twin: true },
    attach: { bumperF: up([2.23, -0.04, 0]), bumperR: up([-2.21, 0.13, 0]), skid: up([-0.48, BELLY, 0]), sliders: up([0, -0.12, 0.848]), lightBar: up([0.08, ROOF, 0]), lightsF: up([2.07, hy, pz]),
      snorkel: up([-0.22, ROOF + 0.03, 0]), cage: [[0.30, 0.93, 0.5], [-0.62, ROOF, 0.48], [-1.7, 0.70, 0.62]].map(up), winch: [wmP[0], wmP[1], 0], antenna: up([-0.60, ROOF, 0.40]),
      exhaust: up(smoke[0]) } };
}

const geoKey = (shape, o) => 'fango|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Fango part geometry one section per step. */
export function* fangoSteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => fangoAccSteps(shape, opts)); }
/** Build the Fango body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach, shocks, drive, susp, lift, smoke }. */
export function buildFango(shape, opts = {}) {
  const r = drain(fangoSteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'fango', off: FANGO_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; G.shocks = r.shocks; G.drive = r.drive; G.susp = r.susp; G.lift = r.lift; G.smoke = r.smoke; return G;
}

// ---- atlas paint (body frame): dark aubergine, matte (the ref), a light chalky bloom on the bonnet / roof / shoulders; black
// rocker band, bumpers and lower nose / tail painted in (they wear and take mud); seams (doors, bonnet, cover), the filler cap,
// the ghost of a number roundel on the door (decal slot); wear on edges, almost no rust (alloy panels: only on the steel sills);
// graded grime: a film heavier toward the sills, a fan thrown up and back by each tyre ----
const TINT = 'rgb(134,124,140)', WASH = 'rgba(66,60,74,0.24)', CHALK = [128, 112, 136];   // paint multiply over the kit's muted base, a grey-violet wash over it; the bleached paint tone
function* paintFango(C, H, R, paintHex, mres, M) {
  const K = atlasPainter(C, H, R, paintHex, FGL), { rnd, rr, grey, P, clipTo, seam, path, blot, sm } = K, Ls = FGL.side, Lt = FGL.top, Lf = FGL.endF, Lb = FGL.endB;
  yield* K.bases(); K.clean();
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(C, L); C.globalCompositeOperation = 'multiply'; C.fillStyle = TINT; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    C.globalCompositeOperation = 'source-over'; C.fillStyle = WASH; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); C.restore(); }   // greyed aubergine, never a clean saturated purple
  // dead flat old paint (no sheen)
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(R, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1]; R.fillStyle = grey(200); R.fillRect(L.r[0], L.r[1], w, hh);
    for (let i = 0; i < w * hh / 700; i++) blot(R, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(10, 50), rnd() < 0.5 ? 'rgba(182,182,182,A)' : 'rgba(228,228,228,A)', rr(0.08, 0.2)); R.restore(); }
  // black regions: rocker band, lower nose + front bumper, lower tail (the rear bumper), the bumper's top
  const black = (ctx, L, pts, a = 0.93) => { clipTo(ctx, L); path(ctx, L, pts, true); ctx.fillStyle = `rgba(34,34,37,${a})`; ctx.fill(); ctx.restore(); };
  const rock = [[-0.98, -0.32], [0.98, -0.32], [0.98, -0.03], [-0.98, -0.03]], noseS = [[1.80, -0.32], [2.40, -0.32], [2.40, 0.05], [2.10, 0.05], [1.90, -0.03], [1.80, -0.03]],
    tailS = [[-2.40, 0.25], [-2.19, 0.25], [-1.88, -0.03], [-1.70, -0.03], [-1.70, -0.32], [-2.40, -0.32]], bumpT = [[2.19, -1], [2.40, -1], [2.40, 1], [2.19, 1]],
    noseF = [[-1, -0.32], [1, -0.32], [1, 0.045], [-1, 0.045]], tailB = [[-1, -0.32], [1, -0.32], [1, 0.26], [-1, 0.26]];
  const blacks = (a, t) => { for (const q of [rock, noseS, tailS]) black(C, Ls, q, a); black(C, Lt, bumpT, t); black(C, Lf, noseF, a); black(C, Lb, tailB, a); };
  blacks(0.93, 0.93);
  yield;
  // masks: rust only on the steel sills + the arch lips' lower ends; top dust; wear on the edges (arch lips, door edges, belt,
  // bonnet line + centre, roof edge, ducktail, handle)
  const archLine = (A, d) => arch(...A, 14).map(([x, y]) => { const dx = x - A[0], dy = y - A[1], l = Math.hypot(dx, dy); return [x + dx / l * d, y + dy / l * d]; });
  yield* K.masks([
    [Ls, T => {
      T.band(0, -0.22, -0.02, 0.22, 0); T.spot(0, 0.80, -0.08, 0.10, 0.35); T.spot(0, -0.80, -0.08, 0.10, 0.35);
      for (const A of [ARCHF, ARCHR]) T.line(2, archLine(A, 0.03), 0.014, 0.4);
      T.soft(2, [[0.74, -0.02], [0.74, 0.55]], 0.03, 0.27); T.soft(2, [[-0.33, -0.02], [-0.57, 0.585]], 0.03, 0.24); T.soft(2, [[-0.9, 0.59], [0.9, 0.58]], 0.03, 0.24);
      T.line(2, HOOD.map(([x, y]) => [x, y - 0.012]), 0.025, 0.24); T.spot(2, -0.36, 0.44, 0.08, 0.30); T.soft(2, [[0.08, 0.99], [-0.5, 0.99]], 0.03, 0.21); T.soft(2, [[AX - 0.03, 0.60], [RX - 0.02, 0.94]], 0.03, 0.21);
      T.soft(2, [[-0.70, 0.96], [-1.86, 0.67]], 0.03, 0.24); T.soft(2, [[-2.2, 0.69], [-1.9, 0.67]], 0.03, 0.27);
    }],
    [Lt, T => { T.fill(1, 0.08); for (const s of [-1, 1]) { T.line(2, [[0.97, s * 0.78], [2.10, s * 0.78]], 0.025, 0.21); T.line(2, [[-2.1, s * (BW - 0.03)], [2.1, s * (BW - 0.03)]], 0.035, 0.24); T.line(2, [[-0.5, s * GR], [0.2, s * GR]], 0.03, 0.21); }
      T.line(2, [[2.13, -0.9], [2.13, 0.9]], 0.03, 0.27); T.line(2, [[-2.2, -0.9], [-2.2, 0.9]], 0.03, 0.27); T.soft(2, [[1.0, -0.44], [2.03, -0.32], [2.03, 0.32], [1.0, 0.44]], 0.03, 0.24); }],
    [Lf, T => { T.line(2, [[-0.9, 0.13], [0.9, 0.13]], 0.02, 0.21); }],
    [Lb, T => { T.line(2, [[-0.9, 0.60], [0.9, 0.60]], 0.03, 0.24); }],
  ], mres, M, { rust: 0.45, fade: 0.25 });
  // a light chalky bloom (kit chalk()): the bonnet, the roof and the shoulders, graded down the sides
  yield* K.chalk(Lt, () => 0.10, CHALK, mres);
  yield* K.chalk(Ls, (a, b) => (b > 0.60 ? 0.05 + 0.05 * sm(0.62, 1.0, b) : 0.01 + 0.06 * sm(0.0, 0.58, b) * sm(0.0, 0.58, b)), CHALK, mres);
  yield* K.chalk(Lb, (a, b) => 0.03 + 0.07 * sm(0.25, 0.9, b), CHALK, mres); yield* K.chalk(Lf, (a, b) => 0.03 + 0.06 * sm(0.0, 0.4, b), CHALK, mres);
  blacks(0.5, 0.55);                                                                                                  // black stays black: the bloom only shows through
  yield;
  // side: door gaps (upright front edge, raked rear edge), rocker line, bonnet / fender shut line, bumper joints, the filler
  // cap, the faint ghost of a number roundel on the door (decal slot)
  const circ = (x, y, r, n = 20) => Array.from({ length: n }, (_, i) => [x + r * Math.cos(i / n * 2 * Math.PI), y + r * Math.sin(i / n * 2 * Math.PI)]);
  for (const [pts, cl, w] of [[[[0.74, -0.03], [0.75, 0.56]], false, 2.0], [[[-0.325, -0.03], [-0.57, 0.585]], false, 2.0], [[[-0.95, -0.03], [0.95, -0.03]], false, 1.4],
    [[[0.75, 0.545], [1.2, 0.535], [1.42, 0.505], [1.65, 0.44], [1.80, 0.375]], false, 1.2], [[[1.90, -0.03], [2.10, 0.05], [2.2, 0.05]], false, 1.2], [[[-1.88, -0.03], [-2.19, 0.25]], false, 1.2],
    [[[-0.57, 0.585], [0.92, 0.575]], false, 1.0], [[[-2.16, 0.60], [-1.86, 0.585], [-0.72, 0.585]], false, 1.0], [circ(-1.03, 0.74, 0.085), true, 1.2]]) seam(Ls, pts, cl, w);
  { const [a, b] = P(Ls, 0.20, 0.27), r = Math.abs(P(Ls, 0.40, 0.27)[0] - a); clipTo(C, Ls); C.beginPath(); C.arc(a, b, r, 0, 7); C.fillStyle = 'rgba(150,142,150,0.07)'; C.fill(); C.strokeStyle = 'rgba(30,26,34,0.14)'; C.lineWidth = 1; C.stroke(); C.restore(); }
  // top: bonnet gaps, roof seam, the ducktail joint; ends: the bumper joint
  for (const s of [-1, 1]) seam(Lt, [[0.97, s * 0.78], [2.10, s * 0.78]], false, 1.6);
  seam(Lt, [[0.97, -0.78], [0.97, 0.78]], false, 1.6); seam(Lt, [[2.10, -0.78], [2.10, 0.78]], false, 1.4); seam(Lt, [[-1.88, -0.9], [-1.88, 0.9]], false, 1.2); seam(Lt, [[-0.46, -0.5], [-0.46, 0.5]], false, 1.0);
  seam(Lf, [[-0.9, 0.045], [0.9, 0.045]], false, 1.2); seam(Lb, [[-0.9, 0.26], [0.9, 0.26]], false, 1.2);
  yield;
  // graded grime (kit grime()): a film heavier toward the sills, a fan thrown up and back by each tyre (the rear one onto the
  // tail corner), dust on the tops
  const fanAt = (hx, a, b) => { const dx = hx - a, dy = b - HUB, r = Math.hypot(dx, dy), an = Math.atan2(dy, dx);   // an: 0 straight back, pi / 2 up
    const g = (0.38 * Math.exp(-(((an - 0.95) / 0.42) ** 2)) + 0.10 * Math.exp(-(((an - 2.2) / 0.3) ** 2))) * Math.exp(-Math.max(0, r - 0.7) / 0.45) * sm(0.5, 0.72, r);
    return [g, [-dx / r, dy / r]]; };
  const fan = (a, b) => { const f = fanAt(1.38, a, b), g = fanAt(-1.38, a, b); return f[0] > g[0] ? f : g; };
  const low = b => Math.pow(sm(0.42, -0.2, b), 1.5);
  yield* K.grime(Ls, (a, b) => Math.min(1, 0.5 * low(b) + fan(a, b)[0] + 0.04), (a, b) => { const f = fan(a, b); return f[0] > 0.25 ? f[1] : [1, 0]; }, mres);
  yield* K.grime(Lb, (a, b) => Math.min(1, 0.6 * low(b) + 0.4 * sm(0.3, 0.9, Math.abs(a)) * sm(0.7, 0.1, b) + 0.06), () => [0, 1], mres);
  yield* K.grime(Lf, (a, b) => Math.min(1, 0.5 * sm(0.3, -0.1, b) + 0.04), () => [0, 1], mres);
  yield* K.grime(Lt, () => 0.1, () => [1, 0], mres);
}
/** Generator: paints (or finds) the Fango atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* fangoTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('fango', S, paintHex, (C, H, R, mres, M) => paintFango(C, H, R, paintHex, mres, M), masks); }
export const fangoTextures = (S, paintHex, shape, masks = false) => drain(fangoTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const FANGO = { name: 'fango', parts: FANGO_PARTS, accessories: FANGO_ACCESSORIES, off: FANGO_OFF, art: FANGO_ART, paint: '#6b2bbd', build: buildFango, steps: fangoSteps, textures: fangoTextures, textureSteps: fangoTextureSteps };
