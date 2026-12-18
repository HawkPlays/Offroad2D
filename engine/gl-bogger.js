// engine/gl-bogger.js — Mud Hippo (crawler02, look.model 'bogger'): an old full-size pickup lifted over huge tyres, built in code
// from the rig-model kit (gl-rigkit.js). Worn orange body with a matte black bonnet, black arch flares and rocker band, a regular
// cab (bench seat, big wheel), a long bed with wheel tubs, twin stacks rising from the front of the bed (the side ref wins), a
// snorkel up the near A pillar, square mirrors on stalks, a black steel bumper with the winch, rectangular head lamps in a black
// grille, tall tail lamps. Drawn at the Bogger_side ref's proportions (181 px/m by the arch centres, roof aligned); wheel centres,
// tyre size and track come from the physics shape. The tyres stand outboard of the body (the widest rig: outer tyre 1.30 m).
// Art geometry: BOGGER_ART (= the truck JSON identity.art; art-vs-physics gaps: docs/rig-models-status.md). Render only.
import * as THREE from './vendor/three.mjs';
import { PY, makeLay, Acc, extr, box, cyl, pipe, loft, both, inward, sheet, sweep, flipWinding, assemble, atlasPainter, textureSteps, geometrySteps, drain } from './gl-rigkit.js';

export const BOGGER_PARTS = ['body', 'frame', 'fenders', 'bumpers', 'sliders', 'winch', 'rack', 'snorkel', 'mirrors', 'lights', 'lightbar', 'glass', 'interior', 'exhaust'];
/** Parts that may leave the art outline in side view (shovel over the bed rail, snorkel head, mirrors, stacks, winch fairlead, roof light bar). */
export const BOGGER_ACCESSORIES = ['winch', 'rack', 'snorkel', 'mirrors', 'exhaust', 'lightbar'];
/** Built but not fitted at the start (upgrades): roof light bar, rock sliders. */
export const BOGGER_OFF = ['lightbar', 'sliders'];

/** Art dimensions (chassis frame, m). BW = body half-width (= the physics chassis half-width: the tyre inner faces), GW = greenhouse. */
const BW = 0.78, GW = 0.72, ZL = 0.47;                                // ZL: arch well liners (the coil-overs stand in front of them)
const arch = (cx, cy, rx, ry, yR, yF, n) => {                          // arch edge rear foot -> over the top -> front foot
  const t0 = Math.PI - Math.asin(Math.max(-1, Math.min(1, (yR - cy) / ry))), t1 = Math.asin(Math.max(-1, Math.min(1, (yF - cy) / ry))), o = [];
  for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; o.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
  return o;
};
const ARCH = { f: [1.75, -0.17, 0.58, 0.54, -0.17, 0.02], r: [-1.75, -0.17, 0.56, 0.53, -0.12, -0.15] };
const GH = [[-0.53, 0.78], [0.98, 0.80], [1.01, 0.83], [0.473, 1.385], [0.44, 1.43], [0.38, 1.45], [-0.44, 1.45], [-0.50, 1.425], [-0.53, 1.37]];   // greenhouse side
const WIN = [[-0.40, 0.85], [0.86, 0.85], [0.42, 1.33], [-0.40, 1.33]];                                                                       // side window
const HOOD = [[1.01, 0.835, 0.56], [1.5, 0.822, 0.56], [2.0, 0.797, 0.56], [2.3, 0.757, 0.56], [2.42, 0.717, 0.555], [2.49, 0.662, 0.55], [2.525, 0.60, 0.545]];   // x, top y, half-width
/** Coil-over tops (near side; renderer: lower eye on the axle): on brackets under the front fender / under the bed floor. */
const SHOCKS = [[1.60, 0.50, 0.60], [-1.60, 0.20, 0.58]];
/** Stacks (near, far): x, top y, z. Staggered so both read in side view (the side ref). */
const STACKS = [[-0.67, 1.565, 0.36], [-0.81, 1.625, -0.36]];
/** The art body in side view: outline polygons (x, y) every drawn non-accessory part stays inside (+ 2 cm); test + identity.art. */
export const BOGGER_ART = {
  outline: [
    [[-3.14, -0.02], [-3.07, -0.17], [-2.95, -0.17], [-2.30, -0.14], [-1.75, 0.36], [-1.19, -0.17], [-0.60, -0.25], [1.12, -0.25], [1.75, 0.37], [2.36, -0.21], [2.62, -0.21], [2.70, 0.0], [2.70, 0.12],
      [2.60, 0.58], [2.525, 0.62], [2.42, 0.74], [2.0, 0.82], [1.01, 0.86], [0.473, 1.40], [0.38, 1.47], [-0.44, 1.47], [-0.55, 1.37], [-0.55, 0.78], [-2.99, 0.78], [-3.07, 0.07], [-3.14, 0.07]],
  ],
  roofY: 1.45, beltY: 0.79, hoodY: 0.837, bedY: 0.76, bellyY: -0.235, sillY: -0.235, frontX: 2.61, rearX: -3.06, cabBackX: -0.53, halfBody: BW, halfRoof: GW,
  halfFlares: 0.93, intakeY: 1.55, stackY: 1.625, lightBarY: 1.53,
};
const BGL = makeLay([-3.15, 2.75], [1.70, -0.30], 0.85);              // atlas regions in this rig's metres

function* boggerAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#e46f1c', BOGGER_PARTS, BGL);
  const sg = lite ? 6 : 10, sg2 = lite ? 4 : 6, an = lite ? 8 : 16, bev = lite ? 0 : 0.03, bs = lite ? 1 : 2, wm = shape.winchMount || [2.65, 0.12];
  const AF = arch(...ARCH.f, an), AR = arch(...ARCH.r, an);
  const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // ---- body: front clip + cab lower (one shell across the width, both arches cut through), bed (thin walls, floor, tubs,
  // tailgate), greenhouse (side frames with the window holes, roof, back wall), black bonnet, grille, valance
  const LB = [[2.52, 0.575], [2.53, 0.13], [2.50, 0.02], ...AF.slice().reverse(), [1.12, -0.235], [-0.49, -0.235], [-0.53, -0.19], [-0.53, 0.78], [0.96, 0.80], [1.05, 0.585]];
  acc.add('body', extr(LB, -BW, BW, bev, bs), (x, y, z, nx, ny) => (nx < -0.5 && x < -0.45 ? 'frame' : ny > 0.5 && x > -0.52 && x < 0.97 && Math.abs(z) < GW ? 'interior' : 'paint'));   // cab floor at the belt: dark
  const BED = [[-0.59, 0.76], [-2.975, 0.76], [-2.985, 0.72], [-2.985, -0.05], [-2.95, -0.12], ...AR, [-0.62, -0.19], [-0.59, -0.17]];
  both(acc, 'body', extr(BED, BW - 0.05, BW, lite ? 0 : 0.012, 1), (x, y, z, nx, ny, nz) => (nz * z < -0.5 * Math.abs(z) ? 'interior' : 'paint'));
  acc.add('body', box(-0.64, -0.59, 0.25, 0.76, -BW + 0.05, BW - 0.05), (x, y, z, nx) => (nx < -0.5 ? 'interior' : 'paint'));                  // bed front wall
  both(acc, 'body', box(-2.97, -0.60, 0.745, 0.778, BW - 0.075, BW + 0.004), 'paint');                                                     // bed rail caps
  for (const s of [1, -1]) acc.add('body', box(-2.995, -2.90, 0.745, 0.785, s > 0 ? BW - 0.08 : -BW - 0.006, s > 0 ? BW + 0.006 : -BW + 0.08), 'plastic');   // black corner caps
  for (const z of [-0.30, 0.22]) acc.add('body', cyl([1.0, 0.845, z], [0.83, 1.02, z + 0.06], 0.008, 4, 0.008, false), 'rubber');                    // wipers
  acc.add('body', box(-2.985, -2.945, -0.08, 0.755, -BW + 0.05, BW - 0.05), (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint'));               // tailgate
  acc.add('body', box(-2.945, -0.64, 0.24, 0.26, -BW + 0.05, BW - 0.05), 'interior');                                                         // bed floor
  for (const s of [1, -1]) acc.add('body', box(-2.27, -1.23, 0.26, 0.42, s > 0 ? ZL : -BW + 0.05, s > 0 ? BW - 0.05 : -ZL), 'interior');        // wheel tubs
  for (const A of [AF, AR]) both(acc, 'body', sheet(A, ZL), 'well');                                                                         // arch liners
  both(acc, 'body', extr(GH, GW - 0.035, GW, 0, 1, [WIN]), 'paint');                                                                           // greenhouse sides
  acc.add('body', extr([[0.473, 1.385], [0.44, 1.43], [0.38, 1.45], [-0.44, 1.45], [-0.50, 1.425], [-0.535, 1.37], [-0.505, 1.37], [-0.47, 1.405], [0.43, 1.405], [0.455, 1.375]], -GW, GW, lite ? 0 : 0.015, 1), 'paint');   // roof
  { const g = extr([[-GW, 0.78], [GW, 0.78], [GW, 1.38], [-GW, 1.38]], 0, 0.03, 0, 1, [[[-0.50, 0.93], [0.50, 0.93], [0.50, 1.30], [-0.50, 1.30]]]).rotateY(Math.PI / 2).translate(-0.535, 0, 0);
    acc.add('body', g, (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint')); }                                                                   // cab back wall, rear window
  both(acc, 'body', box(0.39, 0.42, 0.85, 1.36, GW - 0.03, GW + 0.004), 'bezel');                                                              // vent window divider
  const hoodRing = ([x, y, w]) => { const o = [[x, 0.575, w], [x, y - 0.03, w], [x, y - 0.008, w - 0.03]]; for (const u of [0.55, 0.5, 0, -0.5, -0.55]) o.push([x, y + (Math.abs(u) <= 0.5 ? 0.018 : 0), u * w]); o.push([x, y - 0.008, -w + 0.03], [x, y - 0.03, -w], [x, 0.575, -w]); return o; };
  const hood = loft(HOOD.map(hoodRing), true);
  acc.add('body', inward(hood.clone().translate(0, -0.006, 0)), 'panelIn'); acc.add('body', hood, 'paint', 35);
  acc.add('body', box(2.50, 2.565, 0.33, 0.575, -0.70, 0.70), (x, y, z, nx) => (nx > 0.5 ? 'paint' : 'mesh'));                                // grille surround (painted cells)
  yield;

  // ---- fenders: black flares over both arches (stand out to 0.93 m, inside the tyre's outer face)
  const fl = [[-0.012, BW - 0.045], [0.085, BW - 0.045], [0.085, 0.905], [0.03, 0.93], [-0.012, 0.93]];
  for (const A of [AF, AR]) both(acc, 'fenders', sweep(A, fl), 'plastic');
  // ---- frame: ladder rails + cross members under the body (black)
  both(acc, 'frame', box(-2.85, 2.40, -0.18, -0.05, 0.40, 0.50), 'frame');
  for (const x of [-2.80, -0.55, 0.9, 2.35]) acc.add('frame', box(x - 0.04, x + 0.04, -0.17, -0.06, -0.40, 0.40), 'frame');
  // ---- bumpers: black steel front bumper (deep centre, wings), rear step bumper + hitch; red tow hooks
  acc.add('bumpers', extr([[2.40, -0.19], [2.60, -0.17], [2.61, 0.11], [2.40, 0.11]], -0.36, 0.36, lite ? 0 : 0.012, 1), 'frame');
  both(acc, 'bumpers', extr([[2.38, -0.12], [2.57, -0.10], [2.58, 0.11], [2.38, 0.11]], 0.36, 0.80, lite ? 0 : 0.012, 1), 'frame');
  for (const s of [1, -1]) acc.add('bumpers', pipe([[2.60, 0.02, s * 0.46], [2.66, 0.02, s * 0.46], [2.68, 0.08, s * 0.46], [2.65, 0.10, s * 0.46]], 0.018, sg2, 0.02, lite ? 1 : 2), 'red');
  acc.add('bumpers', extr([[-3.06, -0.16], [-2.92, -0.16], [-2.92, 0.06], [-3.06, 0.06]], -0.76, 0.76, lite ? 0 : 0.012, 1), 'frame');
  acc.add('bumpers', box(-3.07, -3.0, -0.17, -0.12, -0.25, 0.25), 'steel'); acc.add('bumpers', cyl([-3.10, 0.0, 0], [-3.10, 0.05, 0], 0.03, sg2), 'chrome');
  // ---- sliders (an upgrade, built not fitted): rock sliders under the doors
  both(acc, 'sliders', pipe([[1.00, -0.20, 0.62], [0.92, -0.20, 0.80], [-0.42, -0.20, 0.80], [-0.50, -0.20, 0.62]], 0.035, sg, 0.06, lite ? 1 : 3), 'frame');
  // ---- winch: drum behind the bumper's centre, fairlead at the physics mount
  acc.add('winch', cyl([2.50, wm[1] - 0.04, -0.14], [2.50, wm[1] - 0.04, 0.14], 0.055, lite ? 6 : 10), 'rope');
  acc.add('winch', box(2.61, 2.645, wm[1] - 0.035, wm[1] + 0.035, -0.10, 0.10), 'alloy');
  yield;

  // ---- lights: rectangular head lamps + amber turn lamps in the grille surround, fender markers, tall tail lamps
  const hy = 0.45, hz = 0.54;
  for (const s of [1, -1]) {
    acc.add('lights', box(2.565, 2.58, hy - 0.065, hy + 0.065, s * hz - 0.09, s * hz + 0.09), 'chrome');
    acc.add('lights', box(2.58, 2.59, hy - 0.055, hy + 0.055, s * hz - 0.08, s * hz + 0.08), (x, y, z, nx) => (nx > 0.5 ? 'reflector' : 'bezel'));
    acc.add('glass', sheet([[-s * hz - 0.08, hy - 0.055], [-s * hz + 0.08, hy - 0.055], [-s * hz + 0.08, hy + 0.055], [-s * hz - 0.08, hy + 0.055]], 0).rotateY(Math.PI / 2).translate(2.594, 0, 0), 'lampGlass');
    acc.add('lights', box(2.565, 2.582, hy - 0.06, hy + 0.06, s > 0 ? 0.645 : -0.70, s > 0 ? 0.70 : -0.645), (x, y, z, nx) => (nx > 0.5 ? 'amber' : 'bezel'));
    acc.add('lights', box(2.18, 2.38, 0.505, 0.545, s > 0 ? BW : -BW - 0.008, s > 0 ? BW + 0.008 : -BW), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'amber' : 'bezel'));
    acc.add('lights', box(-2.995, -2.965, 0.19, 0.58, s > 0 ? 0.63 : -0.775, s > 0 ? 0.775 : -0.63), (x, y, z, nx, ny, nz) => (nx < -0.5 ? (y > 0.29 ? 'tl4' : 'rv3') : Math.abs(nz) > 0.5 ? 'tl2' : 'bezel'));
  }
  // ---- rack (carried gear): a red jerry can and a mud shovel strapped at the front of the bed
  acc.add('rack', box(-1.02, -0.70, 0.26, 0.62, 0.36, 0.50), 'red'); acc.add('rack', box(-0.92, -0.80, 0.62, 0.66, 0.40, 0.46), 'steel');
  { const a = [-1.55, 0.30, 0.64], b = [-0.86, 1.00, 0.66]; acc.add('rack', cyl(a, b, 0.016, sg2), 'board'); acc.add('rack', box(-1.70, -1.50, 0.26, 0.29, 0.56, 0.71), 'steel');
    acc.add('rack', cyl(at(a, b, 0.96), [b[0] + 0.03, b[1] + 0.05, b[2]], 0.03, sg2), 'rubber'); }
  // ---- lightbar (an upgrade: built, not fitted): over the windscreen on the roof's front edge
  acc.add('lightbar', box(0.24, 0.32, 1.45, 1.53, -0.56, 0.56), 'bezel');
  for (let i = 0; i < 6; i++) acc.add('lightbar', box(0.32, 0.324, 1.46, 1.52, -0.54 + i * 0.18, -0.40 + i * 0.18), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  // ---- mirrors: square heads on stalks from the doors
  for (const s of [1, -1]) {
    acc.add('mirrors', box(0.33, 0.39, 0.80, 0.97, s > 0 ? 0.83 : -0.97, s > 0 ? 0.97 : -0.83), (x, y, z, nx) => (nx < -0.5 ? 'mirror' : 'plastic'));
    acc.add('mirrors', cyl([0.42, 0.88, s * 0.72], [0.37, 0.88, s * 0.85], 0.014, 5), 'steel'); acc.add('mirrors', cyl([0.36, 0.80, s * 0.90], [0.42, 0.50, s * 0.785], 0.014, 5), 'steel');
  }
  // ---- snorkel (near side): along the fender top under the bonnet edge, up the A pillar, the head above the roof facing forward
  acc.add('snorkel', pipe([[1.85, 0.62, 0.74], [1.06, 0.66, 0.75], [0.97, 0.80, 0.755], [0.60, 1.38, 0.745], [0.62, 1.49, 0.74]], 0.055, sg, 0.08, lite ? 1 : 3), 'plastic');
  acc.add('snorkel', cyl([0.60, 1.49, 0.74], [0.80, 1.49, 0.74], 0.06, sg, 0.07), 'plastic'); acc.add('snorkel', box(0.80, 0.83, 1.43, 1.55, 0.67, 0.81), 'mesh');
  for (const y of [0.96, 1.25]) acc.add('snorkel', box(0.82 - (y - 0.83) * 0.58 / 0.555, 0.86 - (y - 0.83) * 0.58 / 0.555, y, y + 0.03, 0.70, 0.76), 'steel');
  yield;

  // ---- exhaust: twin stacks from under the bed, rising through its front corners, slash-cut tips, perforated shields
  for (const [x, top, z] of STACKS) {
    acc.add('exhaust', cyl([x, 0.26, z], [x, top - 0.1, z], 0.065, sg, 0.065, false), 'steel');
    acc.add('exhaust', cyl([x, 0.92, z], [x, 1.22, z], 0.078, sg, 0.078, false), 'armor');
    const tip = cyl([x, top - 0.1, z], [x, top, z], 0.065, sg, 0.065, false), P = tip.attributes.position;   // slash cut: the top ring sheared (high at the back)
    for (let i = 0; i < P.count; i++) if (P.getY(i) > top - 0.05) P.setY(i, top - 0.06 * (P.getX(i) - x) / 0.065 - 0.03);
    tip.computeVertexNormals(); acc.add('exhaust', tip, 'steel'); acc.add('exhaust', inward(tip.clone()), 'frame');
    acc.add('exhaust', cyl([x, 0.755, z], [x, 0.77, z], 0.09, sg), 'frame');                                                                 // bed boot
  }
  // ---- interior: bench seat, dash, big wheel, gear stick, mirror; floor
  acc.add('interior', box(-0.50, 0.95, 0.08, 0.10, -GW + 0.02, GW - 0.02), 'interior');
  acc.add('interior', extr([[-0.44, 0.30], [0.02, 0.30], [0.04, 0.52], [-0.30, 0.55], [-0.36, 1.08], [-0.46, 1.10], [-0.50, 0.55]], -0.64, 0.64, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
  acc.add('interior', extr([[0.72, 0.70], [0.98, 0.80], [0.98, 0.86], [0.80, 0.90], [0.70, 0.84]], -0.68, 0.68), 'plastic');
  { const c = new THREE.Vector3(0.56, 0.98, 0.36), d = new THREE.Vector3(-0.8, 0.6, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.19, 0.018, lite ? 4 : 6, lite ? 10 : 16).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.84, 0.80, 0.36], [c.x, c.y, c.z], 0.022, sg2), 'plastic'); }
  acc.add('interior', cyl([0.30, 0.12, 0.05], [0.24, 0.62, 0.05], 0.012, 4), 'steel'); acc.add('interior', new THREE.SphereGeometry(0.03, 6, 4).translate(0.24, 0.63, 0.05), 'plastic');
  acc.add('interior', box(0.44, 0.47, 1.28, 1.34, -0.12, 0.12), 'plastic');
  // ---- glass: windscreen, side windows, rear window
  { const g = new THREE.BufferGeometry(), A = [0.985, 0.845, 0.66], B = [0.985, 0.845, -0.66], Cq = [0.485, 1.36, -0.64], D = [0.485, 1.36, 0.64];
    g.setAttribute('position', new THREE.Float32BufferAttribute([...A, ...B, ...Cq, ...A, ...Cq, ...D], 3)); g.computeVertexNormals(); acc.add('glass', g, 'glass'); }
  both(acc, 'glass', sheet(WIN, GW - 0.012), 'glass');
  acc.add('glass', flipWinding(sheet([[-0.50, 0.93], [0.50, 0.93], [0.50, 1.30], [-0.50, 1.30]], 0).rotateY(Math.PI / 2).translate(-0.52, 0, 0)), 'glass');

  return { acc, heads: [1, -1].map(s => [2.594, hy, s * hz]), tails: [1, -1].map(s => [-2.995, 0.44, s * 0.70]), shocks: SHOCKS,
    smoke: { x: STACKS[0][0], y: STACKS[0][1], z: STACKS[0][2], xFar: STACKS[1][0], yFar: STACKS[1][1], twin: true },
    attach: { bumperF: [2.61, -0.04, 0], bumperR: [-3.06, -0.05, 0], skid: [1.75, -0.235, 0], sliders: [0.25, -0.20, 0.80], lightBar: [0.28, 1.45, 0], lightsF: [2.594, hy, hz],
      snorkel: [0.62, 1.49, 0.74], cage: [[-0.68, 0.76, 0.70], [-2.90, 0.76, 0.70], [0.30, 1.45, 0.62], [-0.45, 1.45, 0.62]], winch: [wm[0], wm[1], 0], antenna: [-0.66, 0.78, 0.735],
      exhaust: [STACKS[0][0], STACKS[0][1], STACKS[0][2]] } };
}

const geoKey = (shape, o) => 'bogger|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Bogger part geometry one section per step. */
export function* boggerSteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => boggerAccSteps(shape, opts)); }
/** Build the Bogger body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach, shocks, smoke }. */
export function buildBogger(shape, opts = {}) {
  const r = drain(boggerSteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'bogger', off: BOGGER_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; G.shocks = r.shocks; G.smoke = r.smoke; return G;
}

// ---- atlas paint: worn orange, matte black bonnet + rocker band, door / bed seams, handle, fuel door, grille, tailgate ----
function* paintBogger(C, H, R, paintHex, mres, M) {
  const K = atlasPainter(C, H, R, paintHex, BGL), { rnd, rr, grey, P, ppm, clipTo, seam, chipAlong, streak, rustSpot, path } = K, Ls = BGL.side, Lt = BGL.top, Lf = BGL.endF, Lb = BGL.endB;
  yield* K.bases();
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(C, L); C.globalCompositeOperation = 'multiply'; C.fillStyle = 'rgb(255,152,100)'; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); C.restore(); }   // the kit mutes paint hard: back to the ref's burnt orange
  yield;
  // matte black: the bonnet (top inside its half-width, the side skirt band, the nose face), the rocker band; before the masks so it wears too
  const black = (ctx, L, pts, a = 0.93) => { path(ctx, L, pts, true); ctx.fillStyle = `rgba(36,37,39,${a})`; ctx.fill(); };
  black(C, Lt, [[1.0, -0.565], [2.6, -0.565], [2.6, 0.565], [1.0, 0.565]]); black(C, Ls, [[1.0, 0.578], [2.6, 0.578], [2.6, 0.90], [1.0, 0.90]]);
  black(C, Lf, [[-0.565, 0.578], [0.565, 0.578], [0.565, 0.70], [-0.565, 0.70]]);
  black(C, Ls, [[-3.1, 0.03], [2.7, 0.03], [2.7, -0.3], [-3.1, -0.3]], 0.9); black(C, Lf, [[-0.8, 0.03], [0.8, 0.03], [0.8, -0.3], [-0.8, -0.3]], 0.9); black(C, Lb, [[-0.8, 0.0], [0.8, 0.0], [0.8, -0.3], [-0.8, -0.3]], 0.9);
  for (const [L, pts] of [[Lt, [[1.0, -0.565], [2.6, -0.565], [2.6, 0.565], [1.0, 0.565]]], [Ls, [[1.0, 0.578], [2.6, 0.578], [2.6, 0.9], [1.0, 0.9]]]]) { path(R, L, pts, true); R.fillStyle = grey(215); R.fill(); }
  { const [x0, y0] = P(Ls, -3.1, 0.03), [x1, y1] = P(Ls, 2.7, -0.0); C.fillStyle = 'rgba(14,14,15,0.6)'; C.fillRect(x0, y0, x1 - x0, y1 - y0); }   // the stripe on top of the band
  yield;
  // masks: rust low on the bed corners, the arch lips, the door bottom and the cab corners; mud low + spray behind the tyres; wear on
  // the door edge, the bed caps and the bonnet edges
  const archLine = A => A.map(([x, y]) => [x, y + 0.03]);
  yield* K.masks([
    [Ls, T => {
      T.band(0, -0.2, 0.15, 0.4, 0); T.line(0, archLine(arch(...ARCH.f, 12)), 0.05, 0.35); T.line(0, archLine(arch(...ARCH.r, 12)), 0.05, 0.4);
      T.spot(0, -2.9, 0.05, 0.16, 0.6); T.spot(0, -0.6, 0.05, 0.12, 0.5); T.spot(0, 0.92, 0.04, 0.1, 0.45); T.spot(0, -1.05, 0.27, 0.06, 0.4); T.spot(0, 2.45, 0.1, 0.12, 0.4);
      T.band(1, 0.10, -0.2, 0, 0.6); T.spot(1, 1.0, 0.05, 0.35, 0.7, 1.4); T.spot(1, -1.1, 0.05, 0.3, 0.6, 1.3); T.spot(1, -2.4, 0.05, 0.3, 0.6, 1.3); T.spot(1, 2.4, 0.15, 0.2, 0.4);
      T.soft(2, [[0.92, 0.0], [0.92, 0.78]], 0.05, 0.5); T.soft(2, [[-2.97, 0.76], [-0.6, 0.76]], 0.04, 0.6); T.line(2, [[1.02, 0.83], [2.5, 0.66]], 0.03, 0.35); T.spot(2, -0.2, 0.64, 0.08, 0.5);
    }],
    [Lt, T => { T.fill(1, 0.08); T.soft(1, [[-2.9, -0.7], [-0.7, -0.7]], 0.08, 0.4); T.soft(1, [[-2.9, 0.7], [-0.7, 0.7]], 0.08, 0.4); for (const s of [-1, 1]) { T.line(2, [[-2.97, s * 0.755], [-0.6, s * 0.755]], 0.03, 0.5); T.line(2, [[1.05, s * 0.55], [2.5, s * 0.55]], 0.03, 0.35); } T.spot(0, -0.1, 0, 0.3, 0.25, 3); }],
    [Lf, T => { T.band(0, 0.0, 0.2, 0.5, 0); T.band(1, 0.25, -0.1, 0, 0.7); }],
    [Lb, T => { T.band(0, 0.0, 0.2, 0.6, 0); T.band(1, 0.3, -0.1, 0, 0.7); for (const s of [-1, 1]) T.spot(0, s * 0.70, 0.12, 0.1, 0.5); T.line(2, [[-0.7, 0.745], [0.7, 0.745]], 0.03, 0.5); }],
  ], mres, M);
  black(C, Lt, [[1.0, -0.565], [2.6, -0.565], [2.6, 0.565], [1.0, 0.565]], 0.62); black(C, Ls, [[1.0, 0.578], [2.6, 0.578], [2.6, 0.90], [1.0, 0.90]], 0.62);   // matte black stays black: the chalky sun fade only shows through
  black(C, Ls, [[-3.1, 0.03], [2.7, 0.03], [2.7, -0.3], [-3.1, -0.3]], 0.45);
  yield;
  // side: door gap, crease line, handle, fuel door, a blank decal slot on the bed (customisation), arch-lip shadow
  seam(Ls, [[0.92, 0.0], [0.93, 0.79]], false, 1.6); seam(Ls, [[-3.0, 0.585], [2.52, 0.585]], false, 0.9); seam(Ls, [[-0.52, 0.0], [-0.52, 0.78]], false, 1.2);
  { const [a, b] = P(Ls, -0.28, 0.655), [c, d] = P(Ls, -0.12, 0.625); C.fillStyle = 'rgba(28,28,30,0.95)'; C.fillRect(a, b, c - a, d - b); H.fillStyle = grey(200); H.fillRect(a, b, c - a, d - b); R.fillStyle = grey(110); R.fillRect(a, b, c - a, d - b); }
  seam(Ls, [[-1.14, 0.18], [-0.95, 0.18], [-0.95, 0.36], [-1.14, 0.36]], true, 1.3);
  { const [a, b] = P(Ls, -2.78, 0.56), [c, d] = P(Ls, -2.30, 0.40); C.fillStyle = 'rgba(214,206,186,0.85)'; C.fillRect(a, b, c - a, d - b); C.strokeStyle = 'rgba(30,30,32,0.6)'; C.lineWidth = 1.2; C.strokeRect(a, b, c - a, d - b);
    for (let i = 0; i < 18; i++) K.blot(C, rr(a, c), rr(b, d), rr(2, 6), 'rgba(90,80,60,A)', rr(0.2, 0.5)); }
  yield;
  chipAlong(Ls, [[-2.97, 0.755], [-0.6, 0.755]], 0.5, 0.02); chipAlong(Ls, [[0.92, 0.0], [0.93, 0.79]], 0.4); chipAlong(Ls, [[1.02, 0.83], [2.0, 0.80], [2.5, 0.66]], 0.35);
  for (const A of [arch(...ARCH.f, 12), arch(...ARCH.r, 12)]) chipAlong(Ls, archLine(A), 0.4, 0.02);
  for (let i = 0; i < 14; i++) streak(Ls, rr(-2.9, 2.4), rr(0.5, 0.75), rr(0.06, 0.2), rr(1.2, 2.4));
  for (let i = 0; i < 6; i++) rustSpot(Ls, rr(-2.9, -0.7), rr(0.04, 0.2), rr(2, 5));
  yield;
  // mud: darker toward the bottom on the sides and both ends, specks thrown up by the tyres
  for (const L of [Ls, Lf, Lb]) { clipTo(C, L); clipTo(R, L);
    const g = C.createLinearGradient(0, PY(L, 0.45), 0, PY(L, -0.2)); g.addColorStop(0, 'rgba(74,58,40,0)'); g.addColorStop(0.5, 'rgba(70,54,38,0.12)'); g.addColorStop(1, 'rgba(52,40,28,0.4)'); C.fillStyle = g; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    const gr = R.createLinearGradient(0, PY(L, 0.4), 0, PY(L, -0.2)); gr.addColorStop(0, grey(240, 0)); gr.addColorStop(1, grey(240, 0.85)); R.fillStyle = gr; R.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    for (let i = 0; i < (L === Ls ? 420 : 120); i++) { const x = L === Ls ? rr(-3.0, 2.55) : rr(-0.78, 0.78), y = -0.22 + Math.pow(rnd(), 2.2) * 0.85, [px, py] = P(L, x, y), s = rr(0.6, 3.2); C.fillStyle = `rgba(${rr(50, 82) | 0},${rr(40, 62) | 0},${rr(28, 42) | 0},${rr(0.35, 0.8)})`; C.beginPath(); C.ellipse(px, py, s, s * 0.7, rr(0, 3), 0, 7); C.fill(); }
    C.restore(); R.restore(); }
  yield;
  // front: the grille surround (black), eight cells, lamp recesses; the valance slots. Back: tailgate stamping + handle.
  { const rect = (L, a0, b0, a1, b1, st, hv) => { const [a, b] = P(L, a0, b1), [c, d] = P(L, a1, b0); C.fillStyle = st; C.fillRect(a, b, c - a, d - b); if (hv != null) { H.fillStyle = grey(hv); H.fillRect(a, b, c - a, d - b); } };
    rect(Lf, -0.70, 0.33, 0.70, 0.575, 'rgba(30,31,33,1)', 150);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) { const z0 = -0.40 + i * 0.2, y0 = 0.36 + j * 0.1; rect(Lf, z0 + 0.012, y0 + 0.01, z0 + 0.188, y0 + 0.09, 'rgba(10,10,11,1)', 80);
      const [a, b] = P(Lf, z0 + 0.012, y0 + 0.09), [c, d] = P(Lf, z0 + 0.188, y0 + 0.01); C.save(); C.beginPath(); C.rect(a, b, c - a, d - b); C.clip(); C.strokeStyle = 'rgba(70,72,72,0.8)'; C.lineWidth = 0.7; C.beginPath(); for (let x = a - (d - b); x < c; x += 3) { C.moveTo(x, d); C.lineTo(x + (d - b), b); C.moveTo(x + (d - b), d); C.lineTo(x, b); } C.stroke(); C.restore(); }
    for (const s of [-1, 1]) rect(Lf, s > 0 ? 0.44 : -0.64, 0.375, s > 0 ? 0.64 : -0.44, 0.525, 'rgba(18,18,19,1)', 90);
    for (const s of [-1, 1]) rect(Lf, s > 0 ? 0.06 : -0.50, 0.19, s > 0 ? 0.50 : -0.06, 0.225, 'rgba(16,16,17,0.95)', 90);
    seam(Lb, [[-0.62, 0.20], [0.62, 0.20], [0.62, 0.55], [-0.62, 0.55]], true, 1.6); rect(Lb, -0.09, 0.60, 0.09, 0.66, 'rgba(24,24,26,0.95)', 200); }
}
/** Generator: paints (or finds) the Bogger atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* boggerTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('bogger', S, paintHex, (C, H, R, mres, M) => paintBogger(C, H, R, paintHex, mres, M), masks); }
export const boggerTextures = (S, paintHex, shape, masks = false) => drain(boggerTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const BOGGER = { name: 'bogger', parts: BOGGER_PARTS, accessories: BOGGER_ACCESSORIES, off: BOGGER_OFF, art: BOGGER_ART, paint: '#e46f1c', build: buildBogger, steps: boggerSteps, textures: boggerTextures, textureSteps: boggerTextureSteps };
