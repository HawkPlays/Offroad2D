// engine/gl-buggy.js — Cage Frog (crawler03, look.model 'buggy'): the body built in code from the rig-model kit (gl-rigkit.js).
// The white tube cage IS the chassis: bent main hoops, rails, braces and cross members; navy panels riveted inside the tubes
// (rear quarter, door triangle, cowl side, bonnet with a scoop, nose, tail corners), two bucket seats, wheel + dash, a rear
// engine bay (block, upright radiator + fan, fuel cell, high air box, centre tail pipe), round head lamps in the nose, tail lamps
// on the rear corners. Wheel centres, tyre size, track and the winch mount come from the physics shape; the body is art
// (BUGGY_ART, recorded in the truck JSON identity.art; art-vs-physics gaps: docs/rig-models-status.md). Render only.
import * as THREE from './vendor/three.mjs';
import { PY, makeLay, Acc, extr, box, cyl, pipe, loft, both, inward, assemble, atlasPainter, textureSteps, geometrySteps, drain } from './gl-rigkit.js';

export const BUGGY_PARTS = ['cage', 'body', 'skid', 'bumpers', 'sliders', 'winch', 'rack', 'lights', 'lightbar', 'glass', 'interior', 'engine'];
/** Parts that may leave the art outline in side view. */
export const BUGGY_ACCESSORIES = ['winch', 'lightbar'];
/** Built but not fitted at the start (upgrades). */
export const BUGGY_OFF = ['lightbar', 'sliders'];

/** Art dimensions (chassis frame, m), drawn at the Buggy_s ref's proportions (255 px/m, roof aligned): the side-view nodes of the
 *  cage [x, y, half-width z] and the panel outlines. The belly hangs ~0.25 m under the physics frame bottom (art leads; step 7
 *  phase C derives the physics from identity.art). */
const ZC = 0.585, ZR = 0.44, ZF = 0.49, ZN = 0.40, ZT = 0.54, ZB = 0.42;
const N = {
  R0: [0.22, 1.30, ZR], R1: [-0.82, 1.32, ZR], H1: [-0.77, 0.62, ZC], H0: [-0.70, -0.13, ZC], HS: [-0.79, 0.90, 0.537],        // roof, main hoop (belt, floor, harness bar)
  A1: [0.67, 0.56, ZC], A0: [0.70, -0.13, ZC], D1: [0.62, 0.01, ZC],                                                             // A post (cowl top, floor), door bar foot
  T1: [-1.79, 0.63, ZT], T0: [-1.74, 0.21, ZT], K1: [-1.11, 0.19, 0.56], K0: [-0.74, -0.13, ZC],                                  // tail top / bottom, rear rail kink
  F2: [0.80, -0.13, ZC], F3: [1.07, 0.03, ZF], F0: [2.00, 0.03, ZN], F4: [1.15, 0.47, 0.51], F1: [1.96, 0.38, ZN],             // front clip
  PR0: [-1.77, 0.45, ZT], PR1: [-1.11, 0.45, 0.56], PR2: [-0.79, 0.0, ZC],                                                        // rail under the rear panel
};
const PANEL = {                                                        // side panels (x, y), flat at z = ZP
  rear: [[-0.775, 0.61], [-1.785, 0.625], [-1.795, 0.45], [-1.11, 0.45], [-0.80, 0.03], [-0.745, -0.12], [-0.71, -0.12]],
  door: [[-0.74, 0.585], [0.60, 0.02], [0.66, -0.12], [-0.69, -0.12]],
  cowl: [[0.69, 0.545], [1.12, 0.455], [0.82, -0.11], [0.71, -0.11]],
};
const ZP = ZC - 0.012, HOOD = [[0.70, 0.70, 0.55, 0.15], [1.15, 0.67, 0.52, 0.20], [1.54, 0.61, 0.46, 0.17], [1.92, 0.42, 0.40, 0.02]];   // x, edge y, half-width, skirt drop
/** Coil-over tops (near side; renderer: lower eye on the axle): front under the hood on the shock hoop, rear on the cross under the belt. */
const SHOCKS = [[1.40, 0.40, 0.42], [-1.38, 0.53, 0.44]];
/** The art body in side view: outline polygons (x, y) every drawn non-accessory part stays inside (+ 2 cm); test + identity.art. */
export const BUGGY_ART = {
  outline: [
    [[-1.86, 0.15], [-1.83, 0.08], [-1.48, 0.02], [-1.15, 0.0], [-0.42, -0.36], [0.62, -0.36], [0.86, -0.17], [1.07, -0.02], [2.11, -0.02], [2.11, 0.50], [1.85, 0.52], [1.54, 0.66], [0.68, 0.76], [0.25, 1.35], [-0.86, 1.37], [-1.86, 0.68]],
  ],
  roofY: 1.35, beltY: 0.63, hoodY: 0.745, bellyY: -0.35, sillY: -0.16, frontX: 2.11, rearX: -1.86, halfBody: ZC + 0.03, halfRoof: ZR + 0.03, halfSliders: 0.726, intakeY: 1.0, lightBarY: 1.40,
};
const BL = makeLay([-2.15, 2.15], [1.45, -0.40], 0.8);                 // atlas regions in this rig's metres

function* buggyAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#30457f', BUGGY_PARTS, BL);
  const sg = lite ? 5 : 8, sg2 = lite ? 4 : 6, bn = lite ? 1 : 3, r1 = 0.03, r2 = 0.022;
  const P = (k, s = 1) => [N[k][0], N[k][1], s * N[k][2]], wm = shape.winchMount || [1.9, 0.32], T = 'cageD';
  const tube = (pts, r = r1, seg = sg) => pipe(pts, r, seg, 0.09, bn);
  const pair = (part, pts, r = r1, mat = T, seg = sg) => both(acc, part, tube(pts, r, seg), mat);
  const cross = (part, k, r = r2, mat = T) => acc.add(part, tube([P(k, 1), P(k, -1)], r), mat);
  const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // ---- cage: the chassis, dark grey powder-coat (the ref). Only the tubes the refs show: side frames (mirrored), cross members,
  // the roof V, the screen V, one rear X; 6 cm main tubes / 4.4 cm braces (thicker than real, so they read at the game camera)
  pair('cage', [P('T0'), P('K1'), P('K0'), P('F2'), P('F3'), P('F0')]);                          // lower rail, tail to nose
  pair('cage', [P('A0'), P('A1'), P('R0'), P('R1'), P('H1'), P('H0')]);                          // A post, screen pillar, roof rail, main hoop
  pair('cage', [P('A1'), P('F4'), P('F1')]);                                                     // hood rail
  pair('cage', [P('T1'), P('H1')]);                                                              // belt rail
  pair('cage', [P('R1'), P('T1')]);                                                              // rear stay
  pair('cage', [P('T1'), P('T0')]);                                                              // tail post
  pair('cage', [P('F1'), P('F0')]);                                                              // nose post
  yield;
  pair('cage', [P('H1'), P('D1')], r2);                                                          // door bar (along the door panel's top edge)
  pair('cage', [P('PR0'), P('PR1'), P('PR2')], r2);                                              // rail under the rear panel
  pair('cage', [[-1.40, 0.45, ZT], [-1.65, 0.205, ZT]], r2); pair('cage', [[-1.40, 0.45, ZT], [-1.15, 0.19, 0.56]], r2);   // rear truss
  pair('cage', [[1.13, 0.46, 0.51], [0.82, -0.12, ZC]], r2);                                     // cowl panel's front edge
  pair('cage', [[1.30, 0.452, 0.495], [1.30, 0.03, ZF]], r2); pair('cage', [[1.60, 0.418, 0.455], [1.68, 0.03, 0.45]], r2);   // front clip posts
  pair('cage', [P('T0'), [-1.48, 0.07, 0.48], [-1.15, 0.05, ZB], [-0.42, -0.32, ZB], [0.62, -0.32, ZB], P('F2')], r2);       // belly rail
  for (const x of [-0.25, 0.10, 0.45]) pair('cage', [[x, -0.32, ZB], [x, -0.13, ZC]], r2);       // belly posts
  for (const k of ['R0', 'R1', 'T1', 'F1', 'F0', 'A1', 'H1']) cross('cage', k, k[0] === 'R' ? r1 : r2);
  cross('cage', 'HS', r2);                                                                       // harness bar (carries the air box)
  acc.add('cage', tube([[1.40, 0.443, 0.475], [1.40, 0.443, -0.475]], r2), T);                   // front shock hoop (under the hood)
  acc.add('cage', tube([[-1.38, 0.60, 0.545], [-1.38, 0.60, -0.545]], r2), T);                   // rear shock cross (under the belt)
  for (const [i, [x, y, z]] of SHOCKS.entries()) for (const s of [1, -1]) {                      // shock brackets: twin tabs from the tube to the top eye
    const yt = i ? 0.60 : 0.443;
    for (const dx of [-0.025, 0.025]) acc.add('cage', box(x + dx - 0.004, x + dx + 0.004, y - 0.03, yt, s * z - 0.03, s * z + 0.03), 'steel');
    acc.add('cage', cyl([x - 0.03, y, s * z], [x + 0.03, y, s * z], 0.012, 6), 'steel');
  }
  for (const s of [1, -1]) {
    acc.add('cage', tube([P('R1', s), [0.22, 1.30, 0]], r2), T);                                 // roof V
    acc.add('cage', tube([[0.22, 1.30, 0], [0.67, 0.56, s * 0.22]], r2), T);                     // screen V
    acc.add('cage', tube([P('R1', s), P('T0', -s)], r2), T);                                     // rear X
  }
  yield;

  // ---- body: navy panels inside the tubes (outer face painted, the back dark), bonnet, nose panel, tail corners
  const skin = (x, y, z, nx, ny, nz) => (nz * z > 0.5 * Math.abs(z) ? 'paint' : 'panelIn');
  for (const k in PANEL) both(acc, 'body', extr(PANEL[k], ZP - 0.008, ZP), skin);
  const hoodRing = ([x, y, w, d]) => { const o = [[x, y - d, w]]; for (const u of [1, 0.6, 0.3, 0.27, 0, -0.27, -0.3, -0.6, -1]) o.push([x, y + 0.015 * (1 - u * u) + (Math.abs(u) < 0.29 ? 0.02 : 0), u * w]); o.push([x, y - d, -w]); return o; };
  const hood = loft(HOOD.map(hoodRing), true);
  acc.add('body', inward(hood.clone().translate(0, -0.006, 0)), 'panelIn'); acc.add('body', hood, 'paint', 35);
  acc.add('body', box(1.927, 1.939, 0.06, 0.40, -0.37, 0.37), (x, y, z, nx) => (nx > 0.5 ? 'paint' : 'panelIn'));                                   // nose panel
  for (const s of [1, -1]) acc.add('body', box(-1.808, -1.799, 0.45, 0.62, s > 0 ? 0.30 : -0.555, s > 0 ? 0.555 : -0.30), (x, y, z, nx) => (nx < -0.5 ? 'paint' : 'panelIn'));   // tail corners
  yield;

  // ---- skid: belly pan between the belly rails, rear ramp under the engine, a plate under the front clip (bare plate)
  acc.add('skid', box(-0.42, 0.62, -0.342, -0.334, -ZB, ZB), 'armor');
  { const ramp = (a, b, w0, w1) => loft([[[a[0], a[1], w0], [a[0], a[1], -w0]], [[b[0], b[1], w1], [b[0], b[1], -w1]]]);
    const rr = ramp([-0.42, -0.338], [-1.15, 0.022], ZB, ZB), fr = ramp([1.07, 0.0], [1.99, 0.0], ZF - 0.02, ZN - 0.02);
    for (const g of [rr, fr]) { acc.add('skid', inward(g.clone()), 'armor'); acc.add('skid', g, 'armor'); } }

  // ---- bumpers: front hoop (legs to the lower nose bar, tie-backs to the hood rails), shackles; rear bar + tow tabs
  acc.add('bumpers', pipe([[2.07, 0.03, 0.18], [2.06, 0.46, 0.18], [2.06, 0.46, -0.18], [2.07, 0.03, -0.18]], 0.024, sg, 0.07, bn), T);
  for (const s of [1, -1]) acc.add('bumpers', pipe([[2.06, 0.46, s * 0.18], [1.96, 0.38, s * ZN]], 0.02, sg2, 0, 0), T);
  acc.add('bumpers', pipe([[2.0, 0.03, 0.40], [2.07, 0.03, 0.18]], 0.022, sg2, 0, 0), T); acc.add('bumpers', pipe([[2.0, 0.03, -0.40], [2.07, 0.03, -0.18]], 0.022, sg2, 0, 0), T);
  for (const s of [1, -1]) acc.add('bumpers', new THREE.TorusGeometry(0.026, 0.009, lite ? 4 : 5, lite ? 6 : 10).rotateY(Math.PI / 2).translate(2.085, 0.05, s * 0.30), 'red');
  acc.add('bumpers', pipe([[-1.74, 0.21, ZT], [-1.79, 0.21, 0.47], [-1.79, 0.21, -0.47], [-1.74, 0.21, -ZT]], 0.026, sg, 0.05, bn), T);
  for (const s of [1, -1]) acc.add('bumpers', box(-1.80, -1.78, 0.10, 0.20, s * 0.30 - 0.02, s * 0.30 + 0.02), 'steel');
  // ---- sliders (an upgrade, built not fitted: the refs show none): nerf bars outboard of the sill, between the tyres
  both(acc, 'sliders', pipe([[0.82, -0.13, 0.60], [0.70, -0.13, 0.70], [-0.66, -0.13, 0.70], [-0.78, -0.13, 0.60]], 0.026, sg, 0.06, bn), T);
  for (const x of [-0.4, 0.3]) both(acc, 'sliders', cyl([x, -0.13, 0.60], [x, -0.13, 0.70], 0.016, sg2, 0.016, false), T);
  // ---- winch: drum behind the nose panel, fairlead through it at the physics mount
  acc.add('winch', cyl([1.86, wm[1], -0.10], [1.86, wm[1], 0.10], 0.042, lite ? 6 : 10), 'rope');
  for (const s of [1, -1]) acc.add('winch', box(1.83, 1.90, wm[1] - 0.05, wm[1] + 0.05, s > 0 ? 0.10 : -0.125, s > 0 ? 0.125 : -0.10), 'steel');
  acc.add('winch', box(1.935, 1.955, wm[1] - 0.035, wm[1] + 0.035, -0.10, 0.10), 'alloy');
  yield;

  // ---- lights: round head lamps in the nose (bucket, chrome ring, lit reflector, clear cover), tail lamps + side markers
  const hy = 0.24, hz = 0.265, hr = 0.06, ls = lite ? 8 : 14, hx = 1.94;
  for (const s of [1, -1]) {
    acc.add('lights', cyl([hx - 0.008, hy, s * hz], [hx + 0.023, hy, s * hz], hr + 0.012, ls, hr + 0.008, false), 'chrome');
    acc.add('lights', cyl([hx - 0.03, hy, s * hz], [hx + 0.012, hy, s * hz], hr + 0.004, ls), 'bezel');
    acc.add('lights', new THREE.CircleGeometry(hr, ls).rotateY(Math.PI / 2).translate(hx + 0.014, hy, s * hz), 'reflector');
    acc.add('glass', new THREE.SphereGeometry(hr * 1.6, ls, lite ? 2 : 3, 0, Math.PI * 2, 0, Math.asin(1 / 1.6)).rotateZ(-Math.PI / 2).translate(hx + 0.018 - hr * 1.6 * Math.cos(Math.asin(1 / 1.6)), hy, s * hz), 'lampGlass');
    acc.add('lights', box(-1.835, -1.806, 0.50, 0.58, s > 0 ? 0.37 : -0.52, s > 0 ? 0.52 : -0.37), (x, y, z, nx) => (nx < -0.5 ? 'tl4' : 'bezel'));
    acc.add('lights', box(-1.74, -1.64, 0.53, 0.56, s > 0 ? ZP : -ZP - 0.008, s > 0 ? ZP + 0.008 : -ZP), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'amber' : 'bezel'));
  }
  // ---- rack (carried gear): a farm jack strapped along the near rear stay
  { const a = at(P('R1'), P('T1'), 0.12), b = at(P('R1'), P('T1'), 0.78); a[2] += 0.05; b[2] += 0.05;
    acc.add('rack', cyl(a, b, 0.017, sg2), 'steel');
    acc.add('rack', cyl(at(a, b, 0.56), at(a, b, 0.72), 0.04, sg2), 'red'); acc.add('rack', cyl(at(a, b, 0.96), at(a, b, 1.0), 0.05, sg2), 'red');
    acc.add('rack', cyl(at(a, b, 0.02), [a[0] + 0.16, a[1] + 0.08, a[2] + 0.02], 0.012, 4, 0.012, false), 'steel'); }
  // ---- lightbar (an upgrade: built, not fitted): six lamps on the roof's front tube
  acc.add('lightbar', box(0.185, 0.245, 1.335, 1.40, -0.37, 0.37), 'bezel');
  for (let i = 0; i < 6; i++) acc.add('lightbar', box(0.245, 0.249, 1.345, 1.39, -0.355 + i * 0.12, -0.245 + i * 0.12), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  for (const s of [1, -1]) acc.add('lightbar', box(0.20, 0.23, 1.315, 1.34, s * 0.30 - 0.02, s * 0.30 + 0.02), 'steel');
  yield;

  // ---- interior: floor, firewall + dash, two bucket seats on pedestals, wheel, shifters, extinguisher
  acc.add('interior', box(-0.70, 0.71, -0.106, -0.10, -0.555, 0.555), 'interior');
  acc.add('interior', box(0.69, 0.702, -0.10, 0.54, -0.555, 0.555), 'interior');
  acc.add('interior', box(-0.745, -0.735, -0.10, 0.50, -0.555, 0.555), 'interior');
  acc.add('interior', extr([[0.42, 0.48], [0.69, 0.48], [0.69, 0.57], [0.48, 0.67]], -0.54, 0.54), 'plastic');
  const seat = [[-0.10, 0.03], [-0.08, 0.15], [-0.42, 0.13], [-0.47, 0.30], [-0.565, 0.82], [-0.60, 1.0], [-0.66, 1.0], [-0.655, 0.80], [-0.59, 0.28], [-0.60, 0.03]];
  for (const s of [1, -1]) {
    const zs = s * 0.275;
    acc.add('interior', extr(seat, zs - 0.165, zs + 0.165, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
    acc.add('interior', box(-0.50, -0.18, -0.10, 0.03, zs - 0.12, zs + 0.12), 'frame');                                                               // pedestal
    for (const q of [1, -1]) acc.add('interior', extr([[-0.12, 0.13], [-0.44, 0.13], [-0.50, 0.42], [-0.575, 0.86], [-0.515, 0.86], [-0.42, 0.34], [-0.14, 0.22]], zs + q * 0.165 - 0.028, zs + q * 0.165 + 0.028), 'seat');   // bolsters
    if (!lite) for (const q of [1, -1]) acc.add('interior', extr([[-0.455, 0.30], [-0.548, 0.84], [-0.556, 0.84], [-0.463, 0.30]], zs + q * 0.07 - 0.022, zs + q * 0.07 + 0.022), 'red');             // harness straps
  }
  for (const z of [0.16, 0.40]) acc.add('interior', cyl([0.475, 0.59, z], [0.445, 0.60, z], 0.04, lite ? 6 : 10), 'bezel');          // gauges
  { const c = new THREE.Vector3(0.24, 0.66, 0.27), d = new THREE.Vector3(-0.9, 0.42, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.15, 0.017, lite ? 4 : 6, lite ? 8 : 14).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.50, 0.56, 0.27], [c.x, c.y, c.z], 0.016, sg2), 'steel');
    if (!lite) for (let k = 0; k < 3; k++) { const a = k * 2.094 + 0.5, e = new THREE.Vector3(Math.cos(a) * 0.145, Math.sin(a) * 0.145, 0).applyQuaternion(q); acc.add('interior', cyl([c.x, c.y, c.z], [c.x + e.x, c.y + e.y, c.z + e.z], 0.009, 4, 0.009, false), 'steel'); } }
  for (const z of [-0.045, 0.045]) { acc.add('interior', cyl([0.16, -0.10, z], [0.10, 0.26, z], 0.01, 4, 0.01, false), 'steel'); acc.add('interior', new THREE.SphereGeometry(0.024, lite ? 5 : 8, lite ? 3 : 5).translate(0.10, 0.27, z), z > 0 ? 'red' : 'rubber'); }
  acc.add('interior', cyl([-0.80, 0.66, -0.30], [-0.84, 0.86, -0.22], 0.045, lite ? 6 : 10), 'red');                                 // extinguisher on the main hoop
  yield;

  // ---- engine bay: block + cover, upright radiator + fan over the fuel cell, air box on the harness bar (the intake), tail pipe
  acc.add('engine', box(-1.32, -0.86, 0.04, 0.40, -0.24, 0.24), 'frame'); acc.add('engine', box(-1.28, -0.90, 0.40, 0.46, -0.20, 0.20), 'oxide');
  acc.add('engine', box(-1.62, -1.55, 0.28, 0.60, -0.31, 0.31), (x, y, z, nx) => (Math.abs(nx) > 0.5 ? 'mesh' : 'alloy'));
  acc.add('engine', cyl([-1.625, 0.44, 0], [-1.655, 0.44, 0], 0.14, lite ? 8 : 14), 'plastic');
  if (!lite) acc.add('engine', new THREE.TorusGeometry(0.145, 0.012, 4, 14).rotateY(Math.PI / 2).translate(-1.655, 0.44, 0), 'steel');
  acc.add('engine', box(-1.70, -1.36, 0.08, 0.26, -0.27, 0.27), 'plastic'); acc.add('engine', cyl([-1.50, 0.26, 0.14], [-1.50, 0.285, 0.14], 0.04, lite ? 6 : 10), 'alloy');
  acc.add('engine', cyl([-0.84, 0.93, -0.11], [-0.84, 0.93, 0.11], 0.075, lite ? 6 : 10), 'bezel');                                   // air box on the harness bar
  acc.add('engine', pipe([[-0.88, 0.90, 0], [-1.00, 0.68, 0], [-1.05, 0.46, 0]], 0.03, sg2, 0.08, bn), 'rubber');
  acc.add('engine', pipe([[-1.26, 0.33, 0.0], [-1.86, 0.33, 0.0]], 0.026, sg2, 0, 0, true), 'oxide');
  acc.add('engine', cyl([-1.74, 0.33, 0], [-1.44, 0.33, 0], 0.058, lite ? 6 : 10), 'steel');

  return { acc, heads: [1, -1].map(s => [hx + 0.02, hy, s * hz]), tails: [1, -1].map(s => [-1.837, 0.54, s * 0.445]), shocks: SHOCKS, smoke: { x: -1.89, y: 0.33, z: 0 },
    attach: { bumperF: [2.07, 0.25, 0], bumperR: [-1.79, 0.21, 0], skid: [0.10, -0.342, 0], sliders: [0, -0.13, 0.70], lightBar: [0.22, 1.335, 0], lightsF: [hx + 0.02, hy, hz],
      snorkel: P('A1'), cage: [P('A0'), P('H0')], winch: [wm[0], wm[1], 0], antenna: [-0.80, 1.345, 0.42], exhaust: [-1.86, 0.33, 0] } };
}

const geoKey = (shape, o) => 'buggy|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Buggy part geometry one section per step. */
export function* buggySteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => buggyAccSteps(shape, opts)); }
/** Build the Buggy body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach }. */
export function buildBuggy(shape, opts = {}) {
  const r = drain(buggySteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'buggy', off: BUGGY_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; G.shocks = r.shocks; G.smoke = r.smoke; return G;
}

// ---- atlas paint: navy panels (seams, rivets, a blank number roundel, fuel cap), bonnet, nose mesh, tail; wear / rust / dirt ----
function* paintBuggy(C, H, R, paintHex, mres, M) {
  const K = atlasPainter(C, H, R, paintHex, BL), { rnd, rr, grey, P, ppm, clipTo, blot, seam, sm, chipAlong, streak } = K, Ls = BL.side, Lt = BL.top, Lf = BL.endF, Lb = BL.endB;
  yield* K.bases();
  yield;
  const edge = (k, close = true) => seam(Ls, PANEL[k], close, 1.4);
  const rivets = (L, pts, close, step = 0.11) => { const n = pts.length; for (let i = 0; i < (close ? n : n - 1); i++) { const a = pts[i], b = pts[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]), m = Math.max(1, Math.round(len / step));
    for (let k = 0; k < m; k++) { const u = (k + 0.5) / m, [x, y] = P(L, a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u), rad = 0.011 * Math.abs(ppm(L));
      C.fillStyle = 'rgba(24,26,30,0.55)'; C.beginPath(); C.arc(x, y, rad * 1.5, 0, 7); C.fill(); C.fillStyle = 'rgba(150,152,150,0.9)'; C.beginPath(); C.arc(x, y, rad, 0, 7); C.fill();
      H.fillStyle = grey(215); H.beginPath(); H.arc(x, y, rad, 0, 7); H.fill(); R.fillStyle = grey(120); R.beginPath(); R.arc(x, y, rad, 0, 7); R.fill(); } } };
  const inset = (pts, d) => { let cx = 0, cy = 0; for (const p of pts) { cx += p[0]; cy += p[1]; } cx /= pts.length; cy /= pts.length; return pts.map(p => { const l = Math.hypot(p[0] - cx, p[1] - cy) || 1; return [p[0] - (p[0] - cx) / l * d, p[1] - (p[1] - cy) / l * d]; }); };
  // masks: rust along the panel bottoms, the rivet lines and the tail; mud low + the spray behind the front tyre and ahead of the
  // rear; wear where the driver climbs in (door bar edge, sill) and on the bonnet edges
  yield* K.masks([
    [Ls, T => {
      T.band(0, -0.12, 0.06, 0.8, 0); for (const k in PANEL) T.line(0, inset(PANEL[k], 0.03).concat([inset(PANEL[k], 0.03)[0]]), 0.035, 0.2);
      T.spot(0, -1.75, 0.5, 0.12, 0.4); T.spot(0, -0.92, 0.42, 0.08, 0.3); T.spot(0, 0.85, -0.05, 0.14, 0.4);
      T.band(1, 0.14, -0.12, 0, 0.75); T.spot(1, 0.55, -0.06, 0.3, 0.6, 1.3); T.spot(1, -0.72, -0.03, 0.25, 0.5); T.spot(1, 0.9, 0.2, 0.2, 0.35);
      T.soft(2, [[-0.74, 0.585], [0.60, 0.02]], 0.07, 0.75); T.soft(2, [[-0.6, -0.11], [0.6, -0.11]], 0.05, 0.45); T.line(2, [[0.72, 0.70], [1.54, 0.61]], 0.03, 0.4);
    }],
    [Lt, T => {
      for (const s of [-1, 1]) { T.line(0, [[0.72, s * 0.54], [1.54, s * 0.45], [1.92, s * 0.39]], 0.04, 0.3); T.line(2, [[0.74, s * 0.16], [1.5, s * 0.14]], 0.03, 0.3); }
      T.fill(1, 0.05); T.soft(1, [[0.74, -0.5], [0.74, 0.5]], 0.12, 0.35); T.spot(2, 1.88, 0, 0.1, 0.35, 2.5);
    }],
    [Lf, T => { T.band(0, 0.06, 0.16, 0.6, 0); T.band(1, 0.20, 0.06, 0, 0.7); T.spot(2, 0, 0.42, 0.2, 0.4, 2); }],
    [Lb, T => { T.band(0, 0.45, 0.55, 0.6, 0); T.band(1, 0.56, 0.45, 0, 0.7); for (const s of [-1, 1]) T.spot(0, s * 0.44, 0.48, 0.07, 0.4); }],
  ], mres, M);
  yield;
  // side: panel edges + rivets, fuel cap, the blank number roundel (a decal slot for later)
  for (const k in PANEL) { edge(k); rivets(Ls, inset(PANEL[k], 0.028), true); }
  { const [fx, fy] = P(Ls, -0.92, 0.42), rad = 0.05 * ppm(Ls); C.fillStyle = 'rgba(40,42,46,0.9)'; C.beginPath(); C.arc(fx, fy, rad * 1.25, 0, 7); C.fill(); C.fillStyle = 'rgba(135,138,140,0.95)'; C.beginPath(); C.arc(fx, fy, rad, 0, 7); C.fill();
    C.strokeStyle = 'rgba(40,42,46,0.8)'; C.lineWidth = 1.2; C.beginPath(); C.arc(fx, fy, rad * 0.55, 0, 7); C.stroke(); H.fillStyle = grey(200); H.beginPath(); H.arc(fx, fy, rad * 1.2, 0, 7); H.fill(); R.fillStyle = grey(110); R.beginPath(); R.arc(fx, fy, rad, 0, 7); R.fill(); }
  { const [nx, ny] = P(Ls, -0.40, 0.14), rad = 0.125 * ppm(Ls); C.fillStyle = 'rgba(205,201,186,0.93)'; C.beginPath(); C.arc(nx, ny, rad, 0, 7); C.fill(); C.strokeStyle = 'rgba(28,30,36,0.7)'; C.lineWidth = 1.3; C.beginPath(); C.arc(nx, ny, rad, 0, 7); C.stroke();
    clipTo(C, Ls); for (let i = 0; i < 26; i++) { const a = rr(0, 6.28), d = rad * Math.sqrt(rnd()); blot(C, nx + Math.cos(a) * d, ny + Math.sin(a) * d, rr(1.5, 6), 'rgba(60,66,84,A)', rr(0.25, 0.6)); } C.restore(); }
  yield;
  for (const k in PANEL) chipAlong(Ls, PANEL[k].concat([PANEL[k][0]]), 0.3, 0.014);
  chipAlong(Ls, [[0.72, 0.70], [1.54, 0.61], [1.92, 0.42]], 0.3); chipAlong(Ls, [[-0.74, 0.585], [0.60, 0.02]], 0.5, 0.02);
  for (const k in PANEL) { const q = inset(PANEL[k], 0.028); for (let i = 0; i < 5; i++) { const p = q[Math.floor(rnd() * q.length)]; streak(Ls, p[0] + rr(-0.05, 0.05), p[1], rr(0.05, 0.16), rr(1.2, 2.2)); } }
  yield;
  // mud: darker toward the bottom on the sides and both ends
  for (const L of [Ls, Lf, Lb]) { clipTo(C, L); clipTo(R, L);
    const g = C.createLinearGradient(0, PY(L, 0.27), 0, PY(L, -0.14)); g.addColorStop(0, 'rgba(74,58,40,0)'); g.addColorStop(0.5, 'rgba(70,54,38,0.2)'); g.addColorStop(1, 'rgba(52,40,28,0.5)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    const gr = R.createLinearGradient(0, PY(L, 0.22), 0, PY(L, -0.14)); gr.addColorStop(0, grey(240, 0)); gr.addColorStop(1, grey(240, 0.85)); R.fillStyle = gr; R.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    for (let i = 0; i < (L === Ls ? 260 : 90); i++) { const x = L === Ls ? rr(-1.82, 1.95) : rr(-0.6, 0.6), y = -0.13 + Math.pow(rnd(), 2.4) * 0.6, [px, py] = P(L, x, y), s = rr(0.6, 3); C.fillStyle = `rgba(${rr(50, 82) | 0},${rr(40, 62) | 0},${rr(28, 42) | 0},${rr(0.35, 0.8)})`; C.beginPath(); C.ellipse(px, py, s, s * 0.7, rr(0, 3), 0, 7); C.fill(); }
    C.restore(); R.restore(); }
  yield;
  // top: bonnet edges, the raised centre, scoop foot, two bonnet pins; front: mesh between the lamps; back: corner panel edges
  for (const s of [-1, 1]) { seam(Lt, [[0.72, s * 0.535], [1.15, s * 0.505], [1.54, s * 0.445], [1.92, s * 0.385]], false, 1.2); seam(Lt, [[0.74, s * 0.16], [1.54, s * 0.135], [1.90, s * 0.11]], false, 1);
    const [px, py] = P(Lt, 1.80, s * 0.30), rad = 0.016 * ppm(Lt); C.fillStyle = 'rgba(160,162,160,0.95)'; C.beginPath(); C.arc(px, py, rad, 0, 7); C.fill(); C.strokeStyle = 'rgba(20,20,22,0.8)'; C.lineWidth = 1; C.stroke(); H.fillStyle = grey(225); H.beginPath(); H.arc(px, py, rad, 0, 7); H.fill(); }
  for (const s of [-1, 1]) chipAlong(Lt, [[0.72, s * 0.535], [1.54, s * 0.445], [1.92, s * 0.385]], 0.35, 0.015);
  for (const [L, a0, b0, a1, b1] of [[Lf, -0.17, 0.33, 0.17, 0.17], [Lt, 1.58, -0.14, 1.76, 0.14]]) { const [a, b] = P(L, a0, b0), [c, d] = P(L, a1, b1); C.fillStyle = 'rgba(18,19,20,0.95)'; C.fillRect(a, b, c - a, d - b); R.fillStyle = grey(200); R.fillRect(a, b, c - a, d - b); H.fillStyle = grey(70); H.fillRect(a, b, c - a, d - b);
    const st = 0.02 * ppm(Lf); H.strokeStyle = grey(195); H.lineWidth = 1; C.strokeStyle = 'rgba(70,72,72,0.9)'; C.lineWidth = 0.8;
    for (const ctx of [H, C]) { ctx.save(); ctx.beginPath(); ctx.rect(a, b, c - a, d - b); ctx.clip(); ctx.beginPath(); for (let x = a - (d - b); x < c; x += st) { ctx.moveTo(x, d); ctx.lineTo(x + (d - b), b); ctx.moveTo(x + (d - b), d); ctx.lineTo(x, b); } ctx.stroke(); ctx.restore(); } }
  for (const s of [-1, 1]) { seam(Lb, [[s * 0.31, 0.455], [s * 0.31, 0.61], [s * 0.545, 0.61], [s * 0.545, 0.455]], true, 1); for (let k = 0; k < 3; k++) streak(Lb, s * 0.445 + rr(-0.06, 0.06), 0.49, rr(0.03, 0.05), rr(1.2, 2)); }
}
/** Generator: paints (or finds) the Buggy atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* buggyTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('buggy', S, paintHex, (C, H, R, mres, M) => paintBuggy(C, H, R, paintHex, mres, M), masks); }
export const buggyTextures = (S, paintHex, shape, masks = false) => drain(buggyTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const BUGGY = { name: 'buggy', parts: BUGGY_PARTS, accessories: BUGGY_ACCESSORIES, off: BUGGY_OFF, art: BUGGY_ART, paint: '#30457f', build: buildBuggy, steps: buggySteps, textures: buggyTextures, textureSteps: buggyTextureSteps };
