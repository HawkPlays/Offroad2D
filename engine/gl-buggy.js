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
export const BUGGY_OFF = ['lightbar'];

/** Art dimensions (chassis frame, m): the side-view nodes of the cage [x, y, half-width z] and the panel outlines. */
const ZC = 0.585, ZR = 0.44;
const N = {
  L0: [1.78, 0.27, 0.40], L1: [1.47, -0.055, 0.47], L2: [0.85, -0.06, ZC], L3: [-0.9, -0.06, ZC], L4: [-1.54, -0.035, 0.56], L5: [-1.855, 0.255, 0.54],
  U0: [1.80, 0.41, 0.40], U1: [1.58, 0.655, 0.47], US: [1.0, 0.735, 0.555], U2: [0.74, 0.745, ZC], U3: [-0.72, 0.62, ZC], UT: [-1.25, 0.60, 0.57], U4: [-1.865, 0.575, 0.54],
  R0: [0.20, 1.32, ZR], R1: [-0.95, 1.32, ZR], SR: [-1.0, 0.78, 0.555], HB: [-0.822, 0.93, 0.521], BB: [-0.70, -0.055, ZC], AB: [0.71, -0.05, ZC], SM: [-1.41, 0.95, 0.49],
};
const PANEL = {                                                        // side panels (x, y), flat at z = ZP
  rear: [[-0.745, 0.60], [-1.84, 0.555], [-1.845, 0.40], [-1.22, 0.355], [-0.96, -0.035], [-0.725, -0.035]],
  door: [[-0.72, 0.545], [0.675, -0.005], [0.70, -0.035], [-0.72, -0.035]],
  cowl: [[0.76, 0.715], [1.0, 0.705], [0.99, 0.33], [0.87, -0.03], [0.73, -0.03]],
};
const ZP = ZC - 0.012, HOOD = [[0.76, 0.745, 0.55, 0.25], [1.15, 0.71, 0.52, 0.22], [1.56, 0.66, 0.45, 0.20], [1.79, 0.44, 0.385, 0.02]];   // x, edge y, half-width, skirt drop
/** The art body in side view: outline polygons (x, y) every drawn non-accessory part stays inside (+ 2 cm); test + identity.art. */
export const BUGGY_ART = {
  outline: [
    [[-1.6, -0.1], [1.55, -0.1], [1.9, 0.3], [1.85, 0.4], [1.6, 0.7], [0.75, 0.79], [0.2, 1.35], [-1.0, 1.35], [-1.9, 0.62], [-1.95, 0.25]],
    [[1.0, 0.72], [1.48, 0.68], [1.48, 0.76], [1.1, 0.8]],          // bonnet scoop
  ],
  roofY: 1.35, beltY: 0.62, hoodY: 0.76, bellyY: -0.09, sillY: -0.06, halfBody: ZC + 0.03, halfRoof: ZR + 0.03, halfSliders: 0.726, intakeY: 1.0, lightBarY: 1.42,
};
const BL = makeLay([-2.1, 2.1], [1.5, -0.25], 0.8);                    // atlas regions in this rig's metres

function* buggyAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#30457f', BUGGY_PARTS, BL);
  const sg = lite ? 5 : 8, sg2 = lite ? 4 : 6, bn = lite ? 1 : 3, r1 = 0.03, r2 = 0.022, r3 = 0.015;
  const P = (k, s = 1) => [N[k][0], N[k][1], s * N[k][2]], wm = shape.winchMount || [1.9, 0.32];
  const tube = (pts, r = r1, seg = sg) => pipe(pts, r, seg, 0.09, bn);
  const pair = (part, pts, r = r1, mat = 'cageW', seg = sg) => both(acc, part, tube(pts, r, seg), mat);
  const cross = (part, k, r = r2, mat = 'cageW') => acc.add(part, tube([P(k, 1), P(k, -1)], r), mat);

  // ---- cage: the chassis. Side frames (mirrored), then cross members and the diagonals between the sides
  pair('cage', [P('L0'), P('L1'), P('L2'), P('L3'), P('L4'), P('L5')]);                          // lower rail, nose to tail
  pair('cage', [P('AB'), P('U2'), P('R0'), P('R1'), P('U3'), P('BB')]);                          // A post, screen pillar, roof rail, main hoop
  pair('cage', [P('U0'), P('U1'), P('US'), P('U2')]);                                            // bonnet rail (carries the front shock top)
  pair('cage', [P('U3'), P('UT'), P('U4')]);                                                     // belt rail to the tail
  pair('cage', [P('R1'), P('SM'), P('U4')]);                                                     // rear stay
  pair('cage', [P('U4'), P('L5')]);                                                              // tail post
  yield;
  pair('cage', [P('U0'), P('L0')], r2); pair('cage', [P('U1'), P('L1')], r2); pair('cage', [P('US'), P('L1')], r2);   // nose post, front braces
  pair('cage', [[-0.72, 0.56, ZC], [0.69, -0.01, ZC]], r2);                                      // door bar (along the panel's top edge)
  pair('cage', [P('UT'), P('L4')], r2); pair('cage', [P('UT'), P('SR'), P('HB')], r2);           // rear brace, rear shock tower
  pair('cage', [P('SM'), P('UT')], r2);
  for (const k of ['U0', 'L5', 'U4', 'U2', 'R0', 'R1']) cross('cage', k, r1);
  for (const k of ['L0', 'L1', 'L2', 'L3', 'L4', 'U1', 'U3', 'HB']) cross('cage', k, r2);
  for (const s of [1, -1]) {
    acc.add('cage', tube([P('R0', s), P('R1', -s)], r2), 'cageW');                               // roof X
    acc.add('cage', tube([[0.20, 1.32, 0], [0.74, 0.745, s * 0.22]], r2), 'cageW');              // screen V
    acc.add('cage', tube([P('U3', s), P('R1', -s)], r2), 'cageW');                               // main hoop X
    acc.add('cage', tube([P('U4', s), P('L5', -s)], r2), 'cageW');                               // tail X
    acc.add('cage', tube([[-0.95, 1.32, s * 0.17], [-1.865, 0.575, s * 0.27]], r2), 'cageW');        // inner rear stays
  }
  if (!lite) for (const [a, b, c] of [['U2', 'R0', 'U1'], ['U3', 'R1', 'UT'], ['R1', 'R0', 'U4']]) for (const s of [1, -1]) {   // gusset plates at the main joints
    const A = P(a, s), u = P(b, s), v = P(c, s), q = (p, t) => [A[0] + (p[0] - A[0]) * t, A[1] + (p[1] - A[1]) * t, A[2] + (p[2] - A[2]) * t];
    const lu = Math.hypot(u[0] - A[0], u[1] - A[1], u[2] - A[2]), lv = Math.hypot(v[0] - A[0], v[1] - A[1], v[2] - A[2]), g = new THREE.BufferGeometry(), p1 = q(u, 0.13 / lu), p2 = q(v, 0.13 / lv);
    g.setAttribute('position', new THREE.Float32BufferAttribute([...A, ...p1, ...p2, ...A, ...p2, ...p1], 3)); g.computeVertexNormals(); acc.add('cage', g, 'cageW');
  }
  yield;

  // ---- body: navy panels inside the tubes (outer face painted, the back dark), bonnet with a scoop, nose, tail corners
  const skin = (x, y, z, nx, ny, nz) => (nz * z > 0.5 * Math.abs(z) ? 'paint' : 'panelIn');
  for (const k in PANEL) both(acc, 'body', extr(PANEL[k], ZP - 0.008, ZP), skin);
  const hoodRing = ([x, y, w, d]) => { const o = [[x, y - d, w]]; for (const u of [1, 0.6, 0.3, 0.27, 0, -0.27, -0.3, -0.6, -1]) o.push([x, y + 0.015 * (1 - u * u) + (Math.abs(u) < 0.29 ? 0.02 : 0), u * w]); o.push([x, y - d, -w]); return o; };
  const hood = loft(HOOD.map(hoodRing), true);
  acc.add('body', inward(hood.clone().translate(0, -0.006, 0)), 'panelIn'); acc.add('body', hood, 'paint', 35);
  acc.add('body', extr([[1.05, 0.74], [1.45, 0.70], [1.45, 0.745], [1.13, 0.775]], -0.15, 0.15), (x, y, z, nx) => (nx > 0.6 ? 'mesh' : 'paint'));   // scoop, mesh mouth
  acc.add('body', box(1.782, 1.794, 0.25, 0.43, -0.385, 0.385), (x, y, z, nx) => (nx > 0.5 ? 'paint' : 'panelIn'));                                 // nose panel
  for (const s of [1, -1]) acc.add('body', box(-1.877, -1.868, 0.40, 0.60, s > 0 ? 0.30 : -0.555, s > 0 ? 0.555 : -0.30), (x, y, z, nx) => (nx < -0.5 ? 'paint' : 'panelIn'));   // tail corners
  yield;

  // ---- skid: belly pan, front + rear ramps (bare plate)
  acc.add('skid', box(-1.5, 0.85, -0.092, -0.084, -0.55, 0.55), 'armor');
  { const ramp = (a, b, w0, w1) => loft([[[a[0], a[1], w0], [a[0], a[1], -w0]], [[b[0], b[1], w1], [b[0], b[1], -w1]]]);
    const f = ramp([1.79, 0.245], [1.46, -0.088], 0.37, 0.44), rr = ramp([-1.5, -0.088], [-1.85, 0.225], 0.52, 0.5);
    for (const g of [f, rr]) { acc.add('skid', inward(g.clone()), 'armor'); acc.add('skid', g, 'armor'); } }

  // ---- bumpers: front bar + hoop, shackles; rear bar
  acc.add('bumpers', pipe([[1.80, 0.285, 0.40], [1.855, 0.275, 0.33], [1.855, 0.275, -0.33], [1.80, 0.285, -0.40]], 0.028, sg, 0.06, bn), 'cageW');
  acc.add('bumpers', pipe([[1.855, 0.275, 0.15], [1.715, 0.515, 0.13], [1.715, 0.515, -0.13], [1.855, 0.275, -0.15]], 0.024, sg, 0.07, bn), 'cageW');
  acc.add('bumpers', pipe([[-1.855, 0.30, 0.54], [-1.89, 0.30, 0.47], [-1.89, 0.30, -0.47], [-1.855, 0.30, -0.54]], 0.026, sg, 0.05, bn), 'cageW');
  for (const s of [1, -1]) acc.add('bumpers', new THREE.TorusGeometry(0.026, 0.009, lite ? 4 : 5, lite ? 6 : 10).rotateY(Math.PI / 2).translate(1.87, 0.302, s * 0.24), 'red');
  // ---- sliders: nerf bars outboard of the sill, between the tyres
  both(acc, 'sliders', pipe([[0.80, -0.045, 0.60], [0.70, -0.045, 0.70], [-0.72, -0.045, 0.70], [-0.84, -0.045, 0.60]], 0.026, sg, 0.06, bn), 'cageW');
  for (const x of [-0.4, 0.3]) both(acc, 'sliders', cyl([x, -0.045, 0.60], [x, -0.045, 0.70], 0.016, sg2, 0.016, false), 'cageW');
  // ---- winch: drum behind the bar, fairlead at the physics mount
  acc.add('winch', cyl([1.822, 0.335, -0.10], [1.822, 0.335, 0.10], 0.042, lite ? 6 : 10), 'rope');
  for (const s of [1, -1]) acc.add('winch', box(1.80, 1.845, 0.29, 0.38, s > 0 ? 0.10 : -0.125, s > 0 ? 0.125 : -0.10), 'steel');
  acc.add('winch', box(wm[0] - 0.022, wm[0] - 0.006, wm[1] - 0.035, wm[1] + 0.035, -0.10, 0.10), 'alloy');
  yield;

  // ---- lights: round head lamps in the nose (bucket, chrome ring, lit reflector, clear cover), tail lamps + side markers
  const hy = 0.36, hz = 0.265, hr = 0.06, ls = lite ? 8 : 14;
  for (const s of [1, -1]) {
    acc.add('lights', cyl([1.775, hy, s * hz], [1.806, hy, s * hz], hr + 0.012, ls, hr + 0.008, false), 'chrome');
    acc.add('lights', cyl([1.76, hy, s * hz], [1.80, hy, s * hz], hr + 0.004, ls), 'bezel');
    acc.add('lights', new THREE.CircleGeometry(hr, ls).rotateY(Math.PI / 2).translate(1.802, hy, s * hz), 'reflector');
    acc.add('glass', new THREE.SphereGeometry(hr * 1.6, ls, lite ? 2 : 3, 0, Math.PI * 2, 0, Math.asin(1 / 1.6)).rotateZ(-Math.PI / 2).translate(1.806 - hr * 1.6 * Math.cos(Math.asin(1 / 1.6)), hy, s * hz), 'lampGlass');
    acc.add('lights', box(-1.905, -1.872, 0.455, 0.535, s > 0 ? 0.37 : -0.52, s > 0 ? 0.52 : -0.37), (x, y, z, nx) => (nx < -0.5 ? 'tl4' : 'bezel'));
    acc.add('lights', box(-1.76, -1.68, 0.485, 0.515, s > 0 ? ZP : -ZP - 0.008, s > 0 ? ZP + 0.008 : -ZP), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'amber' : 'bezel'));
  }
  // ---- rack (carried gear): a farm jack strapped along the near rear stay
  { const a = [-1.05, 1.215, 0.50], b = [-1.72, 0.675, 0.555];
    acc.add('rack', cyl(a, b, 0.017, sg2), 'steel');
    const at = t => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    acc.add('rack', cyl(at(0.56), at(0.72), 0.04, sg2), 'red'); acc.add('rack', cyl(at(0.96), at(1.0), 0.05, sg2), 'red');
    acc.add('rack', cyl(at(0.02), [a[0] + 0.16, a[1] + 0.08, a[2] + 0.02], 0.012, 4, 0.012, false), 'steel'); }
  // ---- lightbar (an upgrade: built, not fitted): six lamps on the roof's front tube
  acc.add('lightbar', box(0.165, 0.225, 1.355, 1.42, -0.37, 0.37), 'bezel');
  for (let i = 0; i < 6; i++) acc.add('lightbar', box(0.225, 0.229, 1.365, 1.41, -0.355 + i * 0.12, -0.245 + i * 0.12), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  for (const s of [1, -1]) acc.add('lightbar', box(0.18, 0.21, 1.335, 1.36, s * 0.30 - 0.02, s * 0.30 + 0.02), 'steel');
  yield;

  // ---- interior: floor, firewall + dash, two bucket seats, wheel, shifters, extinguisher
  acc.add('interior', box(-0.71, 0.715, -0.036, -0.03, -0.555, 0.555), 'interior');
  acc.add('interior', box(0.70, 0.712, -0.03, 0.62, -0.555, 0.555), 'interior');
  acc.add('interior', box(-0.745, -0.735, -0.03, 0.50, -0.555, 0.555), 'interior');
  acc.add('interior', extr([[0.52, 0.60], [0.71, 0.60], [0.71, 0.74], [0.60, 0.735]], -0.54, 0.54), 'plastic');
  const seat = [[-0.10, 0.03], [-0.08, 0.15], [-0.42, 0.13], [-0.47, 0.30], [-0.565, 0.82], [-0.60, 1.0], [-0.66, 1.0], [-0.655, 0.80], [-0.59, 0.28], [-0.60, 0.03]];
  for (const s of [1, -1]) {
    const zs = s * 0.275;
    acc.add('interior', extr(seat, zs - 0.165, zs + 0.165, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
    for (const q of [1, -1]) acc.add('interior', extr([[-0.12, 0.13], [-0.44, 0.13], [-0.50, 0.42], [-0.575, 0.86], [-0.515, 0.86], [-0.42, 0.34], [-0.14, 0.22]], zs + q * 0.165 - 0.028, zs + q * 0.165 + 0.028), 'seat');   // bolsters
    if (!lite) for (const q of [1, -1]) acc.add('interior', extr([[-0.455, 0.30], [-0.548, 0.84], [-0.556, 0.84], [-0.463, 0.30]], zs + q * 0.07 - 0.022, zs + q * 0.07 + 0.022), 'red');             // harness straps
  }
  for (const z of [0.16, 0.40]) acc.add('interior', cyl([0.585, 0.70, z], [0.555, 0.715, z], 0.045, lite ? 6 : 10), 'bezel');         // gauges
  { const c = new THREE.Vector3(0.40, 0.765, 0.27), d = new THREE.Vector3(-0.9, 0.42, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.155, 0.017, lite ? 4 : 6, lite ? 8 : 14).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.62, 0.665, 0.27], [c.x, c.y, c.z], 0.016, sg2), 'steel');
    if (!lite) for (let k = 0; k < 3; k++) { const a = k * 2.094 + 0.5, e = new THREE.Vector3(Math.cos(a) * 0.15, Math.sin(a) * 0.15, 0).applyQuaternion(q); acc.add('interior', cyl([c.x, c.y, c.z], [c.x + e.x, c.y + e.y, c.z + e.z], 0.009, 4, 0.009, false), 'steel'); } }
  for (const z of [-0.045, 0.045]) { acc.add('interior', cyl([0.16, -0.03, z], [0.10, 0.30, z], 0.01, 4, 0.01, false), 'steel'); acc.add('interior', new THREE.SphereGeometry(0.024, lite ? 5 : 8, lite ? 3 : 5).translate(0.10, 0.31, z), z > 0 ? 'red' : 'rubber'); }
  acc.add('interior', cyl([-0.80, 0.66, -0.30], [-0.865, 0.92, -0.20], 0.045, lite ? 6 : 10), 'red');                                // extinguisher on the main hoop
  yield;

  // ---- engine bay: block + cover, upright radiator + fan, fuel cell, high air box (the intake), centre tail pipe
  acc.add('engine', box(-1.28, -0.86, 0.0, 0.40, -0.24, 0.24), 'frame'); acc.add('engine', box(-1.24, -0.90, 0.40, 0.46, -0.20, 0.20), 'oxide');
  acc.add('engine', box(-1.50, -1.43, 0.40, 0.78, -0.31, 0.31), (x, y, z, nx) => (Math.abs(nx) > 0.5 ? 'mesh' : 'alloy'));
  acc.add('engine', cyl([-1.505, 0.59, 0], [-1.535, 0.59, 0], 0.17, lite ? 8 : 14), 'plastic');
  if (!lite) acc.add('engine', new THREE.TorusGeometry(0.175, 0.012, 4, 14).rotateY(Math.PI / 2).translate(-1.535, 0.59, 0), 'steel');
  acc.add('engine', box(-1.72, -1.40, 0.04, 0.27, -0.27, 0.27), 'plastic'); acc.add('engine', cyl([-1.56, 0.27, 0.14], [-1.56, 0.295, 0.14], 0.04, lite ? 6 : 10), 'alloy');
  acc.add('engine', cyl([-0.86, 0.93, -0.11], [-0.86, 0.93, 0.11], 0.075, lite ? 6 : 10), 'bezel');                                   // air box on the shoulder bar
  acc.add('engine', pipe([[-0.90, 0.90, 0], [-1.02, 0.70, 0], [-1.06, 0.46, 0]], 0.03, sg2, 0.08, bn), 'rubber');
  acc.add('engine', pipe([[-1.26, 0.33, 0.0], [-1.92, 0.35, 0.0]], 0.026, sg2, 0, 0, true), 'oxide');
  acc.add('engine', cyl([-1.74, 0.345, 0], [-1.46, 0.337, 0], 0.058, lite ? 6 : 10), 'steel');

  return { acc, heads: [1, -1].map(s => [1.81, hy, s * hz]), tails: [1, -1].map(s => [-1.907, 0.495, s * 0.445]),
    attach: { bumperF: [1.855, 0.275, 0], bumperR: [-1.89, 0.30, 0], skid: [0, -0.092, 0], sliders: [0, -0.045, 0.70], lightBar: [0.20, 1.35, 0], lightsF: [1.81, hy, hz],
      snorkel: P('U2'), cage: [P('AB'), P('BB')], winch: [wm[0], wm[1], 0], antenna: [-0.93, 1.345, 0.42], exhaust: [-1.92, 0.35, 0] } };
}

const geoKey = (shape, o) => 'buggy|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Buggy part geometry one section per step. */
export function* buggySteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => buggyAccSteps(shape, opts)); }
/** Build the Buggy body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach }. */
export function buildBuggy(shape, opts = {}) {
  const r = drain(buggySteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'buggy', off: BUGGY_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; return G;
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
      T.band(0, -0.04, 0.14, 0.8, 0); for (const k in PANEL) T.line(0, inset(PANEL[k], 0.03).concat([inset(PANEL[k], 0.03)[0]]), 0.035, 0.2);
      T.spot(0, -1.8, 0.5, 0.12, 0.4); T.spot(0, -0.95, 0.40, 0.08, 0.3); T.spot(0, 0.9, 0.05, 0.14, 0.4);
      T.band(1, 0.22, -0.04, 0, 0.75); T.spot(1, 0.55, 0.02, 0.3, 0.6, 1.3); T.spot(1, -0.72, 0.05, 0.25, 0.5); T.spot(1, 0.9, 0.3, 0.2, 0.35);
      T.soft(2, [[-0.72, 0.545], [0.675, -0.005]], 0.07, 0.75); T.soft(2, [[-0.6, -0.03], [0.6, -0.03]], 0.05, 0.45); T.line(2, [[0.78, 0.74], [1.56, 0.66]], 0.03, 0.4);
    }],
    [Lt, T => {
      for (const s of [-1, 1]) { T.line(0, [[0.78, s * 0.54], [1.56, s * 0.45], [1.78, s * 0.38]], 0.04, 0.3); T.line(2, [[0.78, s * 0.16], [1.5, s * 0.14]], 0.03, 0.3); }
      T.fill(1, 0.05); T.soft(1, [[0.8, -0.5], [0.8, 0.5]], 0.12, 0.35); T.spot(2, 1.74, 0, 0.1, 0.35, 2.5);
    }],
    [Lf, T => { T.band(0, 0.24, 0.34, 0.6, 0); T.band(1, 0.36, 0.24, 0, 0.7); T.spot(2, 0, 0.42, 0.2, 0.4, 2); }],
    [Lb, T => { T.band(0, 0.40, 0.5, 0.6, 0); T.band(1, 0.52, 0.40, 0, 0.7); for (const s of [-1, 1]) T.spot(0, s * 0.44, 0.44, 0.07, 0.4); }],
  ], mres, M);
  yield;
  // side: panel edges + rivets, fuel cap, the blank number roundel (a decal slot for later)
  for (const k in PANEL) { edge(k); rivets(Ls, inset(PANEL[k], 0.028), true); }
  { const [fx, fy] = P(Ls, -0.95, 0.40), rad = 0.05 * ppm(Ls); C.fillStyle = 'rgba(40,42,46,0.9)'; C.beginPath(); C.arc(fx, fy, rad * 1.25, 0, 7); C.fill(); C.fillStyle = 'rgba(135,138,140,0.95)'; C.beginPath(); C.arc(fx, fy, rad, 0, 7); C.fill();
    C.strokeStyle = 'rgba(40,42,46,0.8)'; C.lineWidth = 1.2; C.beginPath(); C.arc(fx, fy, rad * 0.55, 0, 7); C.stroke(); H.fillStyle = grey(200); H.beginPath(); H.arc(fx, fy, rad * 1.2, 0, 7); H.fill(); R.fillStyle = grey(110); R.beginPath(); R.arc(fx, fy, rad, 0, 7); R.fill(); }
  { const [nx, ny] = P(Ls, -0.40, 0.14), rad = 0.125 * ppm(Ls); C.fillStyle = 'rgba(205,201,186,0.93)'; C.beginPath(); C.arc(nx, ny, rad, 0, 7); C.fill(); C.strokeStyle = 'rgba(28,30,36,0.7)'; C.lineWidth = 1.3; C.beginPath(); C.arc(nx, ny, rad, 0, 7); C.stroke();
    clipTo(C, Ls); for (let i = 0; i < 26; i++) { const a = rr(0, 6.28), d = rad * Math.sqrt(rnd()); blot(C, nx + Math.cos(a) * d, ny + Math.sin(a) * d, rr(1.5, 6), 'rgba(60,66,84,A)', rr(0.25, 0.6)); } C.restore(); }
  yield;
  for (const k in PANEL) chipAlong(Ls, PANEL[k].concat([PANEL[k][0]]), 0.3, 0.014);
  chipAlong(Ls, [[0.78, 0.74], [1.56, 0.66], [1.78, 0.44]], 0.3); chipAlong(Ls, [[-0.72, 0.545], [0.675, -0.005]], 0.5, 0.02);
  for (const k in PANEL) { const q = inset(PANEL[k], 0.028); for (let i = 0; i < 5; i++) { const p = q[Math.floor(rnd() * q.length)]; streak(Ls, p[0] + rr(-0.05, 0.05), p[1], rr(0.05, 0.16), rr(1.2, 2.2)); } }
  yield;
  // mud: darker toward the bottom on the sides and both ends
  for (const L of [Ls, Lf, Lb]) { clipTo(C, L); clipTo(R, L);
    const g = C.createLinearGradient(0, PY(L, 0.35), 0, PY(L, -0.06)); g.addColorStop(0, 'rgba(74,58,40,0)'); g.addColorStop(0.5, 'rgba(70,54,38,0.2)'); g.addColorStop(1, 'rgba(52,40,28,0.5)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    const gr = R.createLinearGradient(0, PY(L, 0.3), 0, PY(L, -0.06)); gr.addColorStop(0, grey(240, 0)); gr.addColorStop(1, grey(240, 0.85)); R.fillStyle = gr; R.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    for (let i = 0; i < (L === Ls ? 260 : 90); i++) { const x = L === Ls ? rr(-1.9, 1.85) : rr(-0.6, 0.6), y = -0.05 + Math.pow(rnd(), 2.4) * 0.6, [px, py] = P(L, x, y), s = rr(0.6, 3); C.fillStyle = `rgba(${rr(50, 82) | 0},${rr(40, 62) | 0},${rr(28, 42) | 0},${rr(0.35, 0.8)})`; C.beginPath(); C.ellipse(px, py, s, s * 0.7, rr(0, 3), 0, 7); C.fill(); }
    C.restore(); R.restore(); }
  yield;
  // top: bonnet edges, the raised centre, scoop foot, two bonnet pins; front: mesh between the lamps; back: corner panel edges
  for (const s of [-1, 1]) { seam(Lt, [[0.78, s * 0.535], [1.15, s * 0.505], [1.56, s * 0.44], [1.78, s * 0.375]], false, 1.2); seam(Lt, [[0.80, s * 0.16], [1.55, s * 0.135], [1.76, s * 0.11]], false, 1);
    const [px, py] = P(Lt, 1.64, s * 0.30), rad = 0.016 * ppm(Lt); C.fillStyle = 'rgba(160,162,160,0.95)'; C.beginPath(); C.arc(px, py, rad, 0, 7); C.fill(); C.strokeStyle = 'rgba(20,20,22,0.8)'; C.lineWidth = 1; C.stroke(); H.fillStyle = grey(225); H.beginPath(); H.arc(px, py, rad, 0, 7); H.fill(); }
  seam(Lt, [[1.05, -0.15], [1.05, 0.15], [1.45, 0.15], [1.45, -0.15]], true, 1);
  for (const s of [-1, 1]) chipAlong(Lt, [[0.78, s * 0.535], [1.56, s * 0.44], [1.78, s * 0.375]], 0.35, 0.015);
  { const [a, b] = P(Lf, -0.17, 0.40), [c, d] = P(Lf, 0.17, 0.28); C.fillStyle = 'rgba(18,19,20,0.95)'; C.fillRect(a, b, c - a, d - b); R.fillStyle = grey(200); R.fillRect(a, b, c - a, d - b); H.fillStyle = grey(70); H.fillRect(a, b, c - a, d - b);
    const st = 0.02 * ppm(Lf); H.strokeStyle = grey(195); H.lineWidth = 1; C.strokeStyle = 'rgba(70,72,72,0.9)'; C.lineWidth = 0.8;
    for (const ctx of [H, C]) { ctx.save(); ctx.beginPath(); ctx.rect(a, b, c - a, d - b); ctx.clip(); ctx.beginPath(); for (let x = a - (d - b); x < c; x += st) { ctx.moveTo(x, d); ctx.lineTo(x + (d - b), b); ctx.moveTo(x + (d - b), d); ctx.lineTo(x, b); } ctx.stroke(); ctx.restore(); } }
  for (const s of [-1, 1]) { seam(Lb, [[s * 0.31, 0.41], [s * 0.31, 0.59], [s * 0.545, 0.59], [s * 0.545, 0.41]], true, 1); for (let k = 0; k < 3; k++) streak(Lb, s * 0.445 + rr(-0.06, 0.06), 0.45, rr(0.03, 0.05), rr(1.2, 2)); }
}
/** Generator: paints (or finds) the Buggy atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* buggyTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('buggy', S, paintHex, (C, H, R, mres, M) => paintBuggy(C, H, R, paintHex, mres, M), masks); }
export const buggyTextures = (S, paintHex, shape, masks = false) => drain(buggyTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const BUGGY = { name: 'buggy', parts: BUGGY_PARTS, accessories: BUGGY_ACCESSORIES, off: BUGGY_OFF, art: BUGGY_ART, paint: '#30457f', build: buildBuggy, steps: buggySteps, textures: buggyTextures, textureSteps: buggyTextureSteps };
