// engine/gl-bogger.js — Mud Hippo (crawler02, look.model 'bogger'): an old full-size pickup LIFTED over huge tyres, built in code
// from the rig-model kit (gl-rigkit.js). The body is drawn in its own frame at the Bogger_side ref's proportions (181 px/m by the
// arch centres, roof aligned) and stored LIFT higher in the chassis frame: a mud-truck stance, the tyre tops well clear of the
// arches (at full bump the tyre just fills them). Wheel centres, tyre size and track = the physics shape; the body height is an
// art-vs-physics gap (docs/rig-models-status.md). Worn orange body, matte black bonnet centre, round arch openings with the kit's
// stepped black flares, black rocker trim, a regular cab with an upright screen, a long bed, twin polished stacks (kit
// exhaustStack) in the bed front, a snorkel up the near A pillar, kit mirrors / handles / tail-lamp clusters / rectangular head
// lamps in a barred grille, a black steel bumper with a deep centre for the winch. Under the body: a ladder frame kicked up over
// the axles (it shows in the arch gap), shock hoops, link brackets, engine + gearbox + transfer case, a rear tank, exhaust run;
// the renderer poses the axles, offset diffs, links, coil-overs and driveshafts from the physics (model `susp` / `drive`).
// Art geometry: BOGGER_ART (= the truck JSON identity.art). Render only.
import * as THREE from './vendor/three.mjs';
import { PY, makeLay, Acc, extr, box, cyl, pipe, loft, both, inward, sheet, assemble, atlasPainter, textureSteps, geometrySteps, drain,
  tailLamp, headLampRect, markerLamp, doorMirror, doorHandle, flareSection, archFlare, exhaustStack } from './gl-rigkit.js';

export const BOGGER_PARTS = ['body', 'frame', 'fenders', 'bumpers', 'sliders', 'winch', 'rack', 'snorkel', 'mirrors', 'lights', 'lightbar', 'glass', 'interior', 'engine', 'exhaust'];
/** Parts that may leave the art outline in side view (shovel over the bed rail, snorkel head, mirrors, stacks, winch fairlead, roof light bar). */
export const BOGGER_ACCESSORIES = ['winch', 'rack', 'snorkel', 'mirrors', 'exhaust', 'lightbar'];
/** Built but not fitted at the start (upgrades): roof light bar, rock sliders. */
export const BOGGER_OFF = ['lightbar', 'sliders'];

/** Body lift (m): the body frame's origin over the chassis frame's (the physics hubs stay where they are). */
const LIFT = 0.45, HUB = -0.226 - LIFT;                                // HUB: the physics hub at rest, in the body frame (grime: where the tyres throw)
/** Art dimensions (body frame, m). BW = body half-width (= the physics chassis half-width: the tyre inner faces), GW = greenhouse,
 *  HW = the black bonnet centre, FZ = flare outer edge, FD = fender top under the bonnet line, ZL = arch well liners. */
const BW = 1.0, GW = 0.93, ZL = 0.47, HW = 0.64, FZ = 1.14, FD = 0.05;
const arch = (cx, cy, rx, ry, yR, yF, n) => {                          // arch edge rear foot -> over the top -> front foot
  const t0 = Math.PI - Math.asin(Math.max(-1, Math.min(1, (yR - cy) / ry))), t1 = Math.asin(Math.max(-1, Math.min(1, (yF - cy) / ry))), o = [];
  for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; o.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
  return o;
};
/** Arch openings (the ref's curve, opened to hold the physics tyre at full bump): cx, cy, rx, ry, rear foot y, front foot y. */
const ARCH = { f: [1.75, -0.20, 0.70, 0.66, -0.20, 0.02], r: [-1.75, -0.20, 0.70, 0.66, -0.12, -0.15] };
const inArch = (x, y) => [ARCH.f, ARCH.r].some(A => ((x - A[0]) / (A[2] + 0.012)) ** 2 + ((y - A[1]) / (A[3] + 0.012)) ** 2 < 1);
const AX = 0.955, AY = 0.83, RX = 0.745, RY = 1.41, ax = y => AX + (RX - AX) * (y - AY) / (RY - AY);   // upright screen: cowl -> roof front (A pillar line, 20 deg)
const GH = [[-0.53, 0.78], [0.93, 0.80], [AX, AY], [RX, RY], [0.72, 1.437], [0.67, 1.45], [-0.44, 1.45], [-0.50, 1.425], [-0.53, 1.37]];   // greenhouse side
const WINQ = i => [[-0.40 + i, 0.85 + i], [ax(0.85 + i) - 0.1 - 1.3 * i, 0.85 + i], [ax(1.33 - i) - 0.12 - 1.3 * i, 1.33 - i], [-0.40 + i, 1.33 - i]];   // side window (inset i)
const WIN = WINQ(0);
const HOOD = [[0.98, 0.835], [1.5, 0.822], [2.0, 0.797], [2.3, 0.757], [2.42, 0.717], [2.49, 0.662], [2.525, 0.60]];   // bonnet line: x, top y
const FEND = HOOD.map(([x, y]) => [x, y - FD]);                        // fender tops beside it
/** Coil-over tops (near side, body frame; renderer: lower eye on the axle): on the shock hoops over the frame, in the arch wells. */
const SHOCKS = [[1.62, 0.36, 0.60], [-1.62, 0.36, 0.60]];
/** Link brackets under the frame (near side, body frame): the renderer runs a long arm from each to its axle. */
const LINKS = [[0.75, -0.50, 0.46], [-0.75, -0.50, 0.46]];
/** Stacks (near, far): x, top y, z. Staggered so both read in side view (the side ref). */
const STACKS = [[-0.70, 1.76, 0.50], [-0.84, 1.82, -0.50]];
const r3 = v => Math.round(v * 1000) / 1000, up = p => [p[0], r3(p[1] + LIFT), p[2]];
/** Side outline in the BODY frame (every drawn non-accessory part stays inside, + 2 cm): shell + underbody + bumpers. */
const OUT = [[-3.14, -0.20], [-2.92, -0.20], [-2.92, -0.44], [-0.80, -0.44], [-0.80, -0.54], [-0.47, -0.57], [0.52, -0.57], [0.80, -0.54], [0.80, -0.44], [2.38, -0.44], [2.50, -0.43], [2.64, -0.38],
  [2.70, -0.20], [2.70, 0.13], [2.60, 0.60], [2.535, 0.64], [2.42, 0.75], [2.0, 0.83], [0.98, 0.87], [RX + 0.015, 1.43], [0.67, 1.47], [-0.44, 1.47], [-0.55, 1.37], [-0.55, 0.80], [-2.99, 0.80],
  [-3.02, 0.62], [-3.02, 0.07], [-3.14, 0.07]];
/** The art record in the CHASSIS frame (heights include the lift): test + identity.art. */
export const BOGGER_ART = {
  outline: [OUT.map(([x, y]) => [x, r3(y + LIFT)])],
  lift: LIFT, roofY: r3(1.45 + LIFT), beltY: r3(0.79 + LIFT), hoodY: r3(0.857 + LIFT), bedY: r3(0.76 + LIFT), bellyY: r3(-0.545 + LIFT), sillY: r3(-0.235 + LIFT), frameY: r3(-0.34 + LIFT),
  frontX: 2.62, rearX: -3.06, cabBackX: -0.53, archTopY: r3(0.46 + LIFT), archR: 0.70,
  halfBody: BW, halfRoof: GW, halfFlares: FZ, intakeY: r3(1.55 + LIFT), stackY: r3(1.82 + LIFT), lightBarY: r3(1.53 + LIFT),
};
const BGL = makeLay([-3.15, 2.75], [1.70, -0.46], 1.10);              // atlas regions in this rig's metres (body frame)

function* boggerAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#e46f1c', BOGGER_PARTS, BGL, LIFT);
  const sg = lite ? 6 : 10, sg2 = lite ? 4 : 6, an = lite ? 10 : 18, bev = lite ? 0 : 0.03, bs = lite ? 1 : 2;
  const wmP = shape.winchMount || [2.65, 0.12 ], wm = [wmP[0], wmP[1] - LIFT];   // the physics winch mount in the body frame
  const AF = arch(...ARCH.f, an), AR = arch(...ARCH.r, an);
  const at = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

  // ---- body: front clip + cab lower as one full-width shell up to the fender line (both arches cut through, dark inside), the
  // raised black bonnet centre, bed (thin walls, floor, tubs, tailgate), greenhouse (side frames with sealed window holes, roof with
  // drip rails, back wall), the windscreen in its own frame, grille surround + bars
  const LB = [FEND.at(-1), [2.53, 0.13], [2.50, 0.02], ...AF.slice().reverse(), [1.00, -0.235], [-0.49, -0.235], [-0.53, -0.19], [-0.53, 0.78], [0.93, 0.80], ...FEND.slice(0, -1)];
  const shell = (x, y, z, nx, ny, nz) => (ny < -0.6 && y < 0.05 ? 'well' : Math.abs(nz) < 0.35 && inArch(x, y) ? 'well'
    : nx < -0.5 && x < -0.45 ? 'frame' : ny > 0.5 && x > -0.52 && x < 0.94 && Math.abs(z) < GW ? 'interior' : 'paint');   // underside + arch tunnels dark; cab floor at the belt
  acc.add('body', extr(LB, -BW, BW, bev, bs), shell);
  { const ring = ([x, y], k = 1) => { const f = y - FD - 0.004, b = 0.022 * k * Math.min(1, (2.53 - x) / 0.25);
      return [[x, f, HW], [x, y - 0.024, HW], [x, y - 0.010, HW - 0.007], [x, y - 0.003, HW - 0.02], [x, y, HW - 0.04], [x, y, 0.42], [x, y + b, 0.36], [x, y + b, -0.36], [x, y, -0.42], [x, y, -HW + 0.04], [x, y - 0.003, -HW + 0.02], [x, y - 0.010, -HW + 0.007], [x, y - 0.024, -HW], [x, f, -HW]]; };   // rounded edges
    const flat = (x, y) => ring([x, y], 0).map(p => [p[0], y - FD - 0.004, p[2]]);
    const hood = loft([flat(0.965, HOOD[0][1]), ...HOOD.map(h => ring(h)), flat(2.538, HOOD.at(-1)[1])], true);
    acc.add('body', hood, 'paint', 35); }                                                                                                     // raised bonnet centre (black in the atlas)
  acc.add('body', box(0.93, 0.985, 0.78, 0.832, -GW, GW), 'paint');                                                                           // cowl panel under the screen
  const BED = [[-0.59, 0.76], [-2.975, 0.76], [-2.985, 0.72], [-2.985, -0.05], [-2.95, -0.12], ...AR, [-0.62, -0.19], [-0.59, -0.17]];
  both(acc, 'body', extr(BED, BW - 0.05, BW, lite ? 0 : 0.012, 1), (x, y, z, nx, ny, nz) => (nz * z < -0.5 * Math.abs(z) ? 'interior' : Math.abs(nz) < 0.35 && inArch(x, y) && y < 0.47 ? 'well' : 'paint'));
  acc.add('body', box(-0.64, -0.59, 0.25, 0.76, -BW + 0.05, BW - 0.05), (x, y, z, nx) => (nx < -0.5 ? 'interior' : 'paint'));                  // bed front wall
  both(acc, 'body', box(-2.97, -0.60, 0.745, 0.778, BW - 0.075, BW + 0.004), 'paint');                                                     // bed rail caps
  for (const s of [1, -1]) acc.add('body', box(-2.995, -2.90, 0.745, 0.785, s > 0 ? BW - 0.08 : -BW - 0.006, s > 0 ? BW + 0.006 : -BW + 0.08), 'trim');   // black corner caps
  acc.add('body', box(-2.985, -2.945, -0.08, 0.755, -BW + 0.05, BW - 0.05), (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint'));               // tailgate
  acc.add('body', box(-2.995, -2.985, 0.20, 0.55, -0.80, 0.80), 'paint');                                                                      // tailgate stamping (proud)
  acc.add('body', box(-2.99, -2.94, 0.745, 0.775, -0.92, 0.92), 'trim');                                                                       // tailgate cap
  acc.add('body', box(-3.004, -2.985, 0.615, 0.665, -0.10, 0.10), 'trim'); acc.add('body', box(-3.008, -3.0, 0.628, 0.652, -0.075, 0.075), 'bezel');   // tailgate handle
  acc.add('body', box(-2.945, -0.64, 0.24, 0.26, -BW + 0.05, BW - 0.05), (x, y, z, nx, ny) => (ny < -0.5 ? 'well' : 'interior'));              // bed floor
  for (const s of [1, -1]) acc.add('body', box(-2.40, -1.10, 0.26, 0.52, s > 0 ? ZL : -BW + 0.05, s > 0 ? BW - 0.05 : -ZL), 'interior');        // wheel tubs
  for (const A of [AF, AR]) both(acc, 'body', sheet(A, ZL), 'mesh');                                                                           // arch well liners
  yield;
  both(acc, 'body', extr(GH, GW - 0.035, GW, 0, 1, [WIN]), 'paint');                                                                           // greenhouse sides
  if (!lite) both(acc, 'body', extr(WIN, GW - 0.03, GW - 0.006, 0, 1, [WINQ(0.016)]), 'rubber');                                               // window seal, set in
  acc.add('body', extr([[ax(1.37), 1.37], [RX, RY], [0.72, 1.44], [0.67, 1.45], [-0.44, 1.45], [-0.50, 1.425], [-0.535, 1.37], [-0.505, 1.37], [-0.47, 1.405], [0.69, 1.405], [ax(1.37) - 0.04, 1.37]], -GW, GW, lite ? 0 : 0.03, lite ? 1 : 3), 'paint', lite ? 0 : 40);   // roof (rounded edges)
  both(acc, 'body', box(-0.52, 0.72, 1.398, 1.412, GW - 0.004, GW + 0.016), 'paint');                                                          // drip rails
  { const g = extr([[-GW, 0.78], [GW, 0.78], [GW, 1.38], [-GW, 1.38]], 0, 0.03, 0, 1, [[[-0.68, 0.93], [0.68, 0.93], [0.68, 1.30], [-0.68, 1.30]]]).rotateY(Math.PI / 2).translate(-0.535, 0, 0);
    acc.add('body', g, (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint')); }                                                                   // cab back wall, rear window
  both(acc, 'body', box(0.585, 0.612, 0.85, 1.36, GW - 0.03, GW + 0.004), 'bezel');                                                            // vent window divider
  // windscreen: a frame on the cowl in the A pillar plane (posts = the greenhouse sides, header, sill), the glass set back in a
  // rubber seal, two wipers parked on the sill
  { const dx = RX - AX, dy = RY - AY, Lw = Math.hypot(dx, dy), nx = dy / Lw, ny = -dx / Lw;                   // screen outward normal (forward + up)
    const M = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, 1), new THREE.Vector3(dx / Lw, dy / Lw, 0), new THREE.Vector3(-nx, -ny, 0)).setPosition(AX, AY, 0);
    const W = g => g.applyMatrix4(M), zi = GW - 0.045, rb = 0.05;                                            // local: x = truck z, y = up the screen, z = inward
    acc.add('body', W(box(-GW, GW, Lw - rb, Lw, 0, 0.045)), 'paint'); acc.add('body', W(box(-GW, GW, -0.01, rb, 0, 0.045)), 'paint');
    for (const s of [1, -1]) acc.add('body', W(box(s > 0 ? zi : -GW, s > 0 ? GW : -zi, 0, Lw, 0, 0.045)), 'paint');
    if (!lite) acc.add('body', W(extr([[-zi, rb], [zi, rb], [zi, Lw - rb], [-zi, Lw - rb]], 0.014, 0.028, 0, 1, [[[-zi + 0.014, rb + 0.014], [-zi + 0.014, Lw - rb - 0.014], [zi - 0.014, Lw - rb - 0.014], [zi - 0.014, rb + 0.014]]])), 'rubber');
    acc.add('glass', W(sheet([[-zi + 0.014, rb + 0.014], [zi - 0.014, rb + 0.014], [zi - 0.014, Lw - rb - 0.014], [-zi + 0.014, Lw - rb - 0.014]], 0.024)), 'glass');
    for (const [a, b] of [[-0.60, -0.08], [0.06, 0.58]]) { acc.add('body', W(box(a, b, rb + 0.012, rb + 0.022, -0.012, -0.002)), 'rubber'); acc.add('body', W(box(b - 0.012, b, rb - 0.03, rb + 0.02, -0.014, -0.004)), 'bezel'); } }
  // grille: a black surround across the nose (mesh centre, lamp panels), proud bars: frame, mid bar, dividers
  acc.add('body', box(2.515, 2.555, 0.30, 0.545, -0.94, 0.94), (x, y, z, nx) => (nx > 0.5 && Math.abs(z) < 0.58 ? 'mesh' : 'trim'));
  for (const [y0, y1, z0, z1] of [[0.527, 0.545, -0.94, 0.94], [0.30, 0.318, -0.94, 0.94], [0.416, 0.430, -0.58, 0.58]]) acc.add('body', box(2.555, 2.569, y0, y1, z0, z1), 'satin');
  for (const [z, w] of [[-0.932, 0.016], [0.932, 0.016], [-0.58, 0.016], [0.58, 0.016], [-0.29, 0.012], [0, 0.012], [0.29, 0.012]]) acc.add('body', box(2.555, 2.567, 0.318, 0.527, z - w / 2, z + w / 2), 'satin');
  for (const s of [1, -1]) acc.add('body', box(2.528, 2.534, 0.185, 0.225, s > 0 ? 0.08 : -0.66, s > 0 ? 0.66 : -0.08), 'mesh');             // valance slots
  doorHandle(acc, 'body', -0.31, 0.64, BW, 0.17, 'trim');
  acc.add('body', box(-1.14, -0.95, 0.18, 0.36, BW - 0.002, BW + 0.004), 'paint');                                                            // fuel door (near side)
  yield;

  // ---- fenders: the kit's stepped flare round both arches (flange bolted on the body side, a flat shelf over the tread, a slim
  // lip), black rocker trim along the cab, the bed and the front fender bottoms
  for (const A of [AF, AR]) archFlare(acc, 'fenders', A, flareSection(BW, FZ, 1.35), lite ? null : { s: 0.058 * 1.35, z0: BW + 0.006, z1: BW + 0.019, r: 0.011, kind: 'steel' }, 'trim');
  for (const P of [[[1.0, -0.235], [-0.49, -0.235], [-0.53, -0.19], [-0.53, 0.03], [1.0, 0.03]], [[-0.59, -0.17], [-0.62, -0.19], [-1.06, -0.15], [-1.06, 0.07], [-0.59, 0.07]],
    [[-2.44, -0.12], [-2.95, -0.12], [-2.985, -0.05], [-2.985, 0.07], [-2.44, 0.07]], [[2.40, 0.02], [2.50, 0.02], [2.53, 0.13], [2.40, 0.13]]])
    both(acc, 'fenders', extr(P, BW - 0.01, BW + 0.012, lite ? 0 : 0.006, 1), 'paint');   // black in the atlas: it takes the grime
  // ---- frame: ladder rails, low under the cab and kicked up over each axle (the kick-ups cross the arch gaps), cross members,
  // shock hoops in the wells (the coil-over tops), bump stops, link brackets, body mounts
  const RAIL = [[2.44, 0.0], [1.14, 0.0], [0.98, -0.34], [-0.98, -0.34], [-1.14, 0.0], [-2.90, 0.0], [-2.90, 0.14], [-1.06, 0.14], [-0.90, -0.18], [0.90, -0.18], [1.06, 0.14], [2.44, 0.14]];
  both(acc, 'frame', extr(RAIL, 0.40, 0.50, 0, 1), 'cast');
  for (const [x, y] of [[-2.80, 0.07], [-1.20, 0.07], [-0.45, -0.26], [0.75, -0.26], [2.35, 0.07]]) acc.add('frame', cyl([x, y, -0.41], [x, y, 0.41], 0.045, sg2), 'frame');   // cross members
  for (const [sx, top] of [[1, SHOCKS[0]], [-1, SHOCKS[1]]]) {
    both(acc, 'frame', pipe([[sx * 1.44, 0.10, 0.52], [sx * 1.46, top[1] + 0.05, 0.585], [sx * 1.78, top[1] + 0.05, 0.585], [sx * 1.80, 0.10, 0.52]], 0.03, sg2, 0.08, lite ? 1 : 3), 'cast');   // shock hoop
    both(acc, 'frame', box(top[0] - 0.045, top[0] + 0.045, top[1] - 0.05, top[1] + 0.06, top[2] - 0.035, top[2] - 0.02), 'steel');                                                       // its tab
    both(acc, 'frame', cyl([sx * 1.75, 0.0, 0.45], [sx * 1.75, -0.11, 0.45], 0.05, sg2, 0.032), 'rubber');                                                                               // bump stop
  }
  for (const L of LINKS) both(acc, 'frame', extr([[L[0] - 0.10, -0.34], [L[0] + 0.10, -0.34], [L[0] + 0.045, L[1] - 0.04], [L[0] - 0.045, L[1] - 0.04]], 0.415, 0.50, 0, 1), 'steel');   // link brackets
  for (const x of [-2.2, -0.9, 0.3, 1.3]) both(acc, 'frame', box(x - 0.05, x + 0.05, x > -0.95 && x < 0.95 ? -0.19 : 0.13, x > -0.95 && x < 0.95 ? -0.14 : 0.18, 0.50, 0.62), 'rubber');   // body mounts
  // ---- engine: sump + block bottom between the rails, bell housing + gearbox, the transfer case with both outputs on the near
  // side (the diffs are offset: the renderer runs the driveshafts to them), a skid plate under it, a fuel tank behind the rear axle
  acc.add('engine', box(1.15, 1.95, -0.30, 0.16, -0.24, 0.24), 'cast'); acc.add('engine', extr([[1.25, -0.40], [1.80, -0.40], [1.88, -0.30], [1.20, -0.30]], -0.17, 0.17, 0, 1), 'cast');
  acc.add('engine', cyl([1.15, -0.12, 0], [0.80, -0.16, 0], 0.22, sg, 0.17), 'cast'); acc.add('engine', cyl([0.80, -0.16, 0], [0.30, -0.22, 0], 0.15, sg, 0.12), 'cast');
  acc.add('engine', extr([[-0.14, -0.50], [0.30, -0.52], [0.36, -0.36], [0.30, -0.12], [-0.10, -0.12], [-0.16, -0.30]], -0.14, 0.30, lite ? 0 : 0.02, 1), 'cast');
  for (const [x, y, d] of [[0.36, -0.44, 1], [-0.16, -0.40, -1]]) acc.add('engine', cyl([x, y, 0.22], [x + d * 0.07, y, 0.22], 0.06, sg2), 'steel');                                       // output yokes
  acc.add('engine', box(-0.35, 0.50, -0.545, -0.53, -0.26, 0.40), 'armor'); for (const x of [-0.30, 0.45]) acc.add('engine', box(x - 0.02, x + 0.02, -0.53, -0.30, 0.40, 0.42), 'frame');   // skid + hangers
  acc.add('engine', extr([[-2.75, -0.20], [-2.70, -0.25], [-2.20, -0.25], [-2.15, -0.20], [-2.15, 0.02], [-2.75, 0.02]], -0.36, 0.36, lite ? 0 : 0.02, 1), 'frame');                         // rear tank
  for (const x of [-2.62, -2.28]) acc.add('engine', box(x - 0.02, x + 0.02, -0.26, 0.03, -0.37, 0.37), 'steel');
  // ---- bumpers: black steel front bumper (wings + a deep centre down to the winch), red tow hooks; rear step bumper + hitch
  acc.add('bumpers', extr([[2.38, -0.12], [2.59, -0.10], [2.60, 0.11], [2.38, 0.11]], -BW, BW, lite ? 0 : 0.012, 1), 'paint');   // bumpers: black in the atlas (wear + grime)
  acc.add('bumpers', extr([[2.42, -0.11], [2.60, -0.11], [2.615, -0.27], [2.60, -0.37], [2.53, -0.41], [2.44, -0.30]], -0.21, 0.21, lite ? 0 : 0.012, 1), 'paint');   // winch cradle under the centre
  both(acc, 'bumpers', box(2.30, 2.44, -0.02, 0.10, 0.40, 0.50), 'frame');                                                                    // frame horns
  for (const s of [1, -1]) acc.add('bumpers', pipe([[2.58, 0.02, s * 0.50], [2.64, 0.02, s * 0.50], [2.66, 0.08, s * 0.50], [2.63, 0.10, s * 0.50]], 0.018, sg2, 0.02, lite ? 1 : 2), 'red');
  acc.add('bumpers', extr([[-3.06, -0.16], [-2.92, -0.16], [-2.92, 0.06], [-3.06, 0.06]], -0.98, 0.98, lite ? 0 : 0.012, 1), 'paint');
  acc.add('bumpers', box(-3.066, -3.058, -0.02, 0.03, -0.66, 0.66), 'rubber');                                                                  // step pad
  acc.add('bumpers', box(-3.07, -3.0, -0.19, -0.14, -0.25, 0.25), 'steel'); acc.add('bumpers', cyl([-3.10, -0.02, 0], [-3.10, 0.03, 0], 0.03, sg2), 'chrome');
  // ---- sliders (an upgrade, built not fitted): rock sliders under the doors
  both(acc, 'sliders', pipe([[1.00, -0.20, 0.84], [0.92, -0.20, 1.02], [-0.42, -0.20, 1.02], [-0.50, -0.20, 0.84]], 0.035, sg, 0.06, lite ? 1 : 3), 'frame');
  // ---- winch: drum in the bumper's deep centre, fairlead at the physics mount
  acc.add('winch', cyl([2.51, wm[1] + 0.01, -0.13], [2.51, wm[1] + 0.01, 0.13], 0.055, lite ? 6 : 10), 'rope');
  acc.add('winch', box(2.60, wm[0] - 0.005, wm[1] - 0.04, wm[1] + 0.04, -0.11, 0.11), 'alloy');
  for (const s of [1, -1]) acc.add('winch', cyl([wm[0] - 0.012, wm[1] - 0.035, s * 0.075], [wm[0] - 0.012, wm[1] + 0.035, s * 0.075], 0.014, sg2), 'steel');   // fairlead rollers
  yield;

  // ---- lights: kit rectangular head lamps (bucket, reflector, bulb, bezel, glass) in the grille's lamp panels, amber turn lamps
  // outboard, fender markers; kit tail-lamp clusters (housing, bezel, ridged lens: red over clear reverse) on the rear corners,
  // a red side marker wrapped round each corner
  const hy = 0.4225, hz = 0.745, heads = [], tails = [];
  for (const s of [1, -1]) {
    heads.push(headLampRect(acc, 'lights', 2.59, hy, s * hz, 0.105, 0.066, lite, 'shield', 0.018, 0.035));
    markerLamp(acc, 'lights', 2.562, 0.345, 0.50, s * 0.895, 0.022, 'amber', 'trim');
    acc.add('lights', box(2.18, 2.38, 0.505, 0.545, s > 0 ? BW : -BW - 0.008, s > 0 ? BW + 0.008 : -BW), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'amber' : 'bezel'));
    tails.push(tailLamp(acc, 'lights', -2.985, s * (BW - 0.003 - 0.072), 0.072, 0.20, 0.58, lite));
    acc.add('lights', box(-2.975, -2.925, 0.30, 0.56, s > 0 ? BW - 0.002 : -BW - 0.007, s > 0 ? BW + 0.007 : -BW + 0.002), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'tl2' : 'bezel'));
  }
  // ---- rack (carried gear): a red jerry can and a mud shovel strapped at the front of the bed
  acc.add('rack', box(-1.06, -0.90, 0.26, 0.62, 0.70, 0.90), 'red'); acc.add('rack', box(-1.01, -0.95, 0.62, 0.66, 0.76, 0.84), 'steel');
  { const a = [-1.75, 0.30, 0.87], b = [-0.98, 1.00, 0.89]; acc.add('rack', cyl(a, b, 0.016, sg2), 'board'); acc.add('rack', box(-1.90, -1.70, 0.26, 0.29, 0.78, 0.93), 'steel');
    acc.add('rack', cyl(at(a, b, 0.96), [b[0] + 0.03, b[1] + 0.05, b[2]], 0.03, sg2), 'rubber'); }
  // ---- lightbar (an upgrade: built, not fitted): over the windscreen on the roof's front edge
  acc.add('lightbar', box(0.50, 0.58, 1.45, 1.53, -0.74, 0.74), 'bezel');
  for (let i = 0; i < 6; i++) acc.add('lightbar', box(0.58, 0.584, 1.46, 1.52, -0.72 + i * 0.24, -0.52 + i * 0.24), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  // ---- mirrors (kit): square heads out on a stalk from the door, a brace up from the door skin
  for (const s of [1, -1]) doorMirror(acc, 'mirrors', s, BW, { foot: [0.50, 0.90], arm: [0.45, 0.91], x0: 0.42, x1: 0.47, y0: 0.82, y1: 1.00, near: 0.06, far: 0.20, r: 0.014, brace: [0.48, 0.52] });
  // ---- snorkel (near side): along the fender top, up the A pillar, the ram head above the roof facing forward
  acc.add('snorkel', pipe([[1.85, 0.66, 0.96], [1.06, 0.70, 0.97], [AX + 0.02, 0.82, 0.975], [ax(1.37) + 0.035, 1.37, 0.965], [ax(1.37) + 0.05, 1.49, 0.96]], 0.055, lite ? 6 : 12, 0.1, lite ? 1 : 4), 'trim');
  acc.add('snorkel', box(1.72, 1.90, 0.60, 0.70, BW - 0.004, BW + 0.02), 'trim');
  { const hx = ax(1.37) + 0.05; acc.add('snorkel', cyl([hx, 1.49, 0.96], [hx + 0.20, 1.49, 0.96], 0.06, lite ? 6 : 12, 0.07), 'trim'); acc.add('snorkel', box(hx + 0.20, hx + 0.23, 1.43, 1.55, 0.89, 1.03), 'mesh'); }
  for (const y of [0.98, 1.25]) { const x = ax(y) + 0.03; acc.add('snorkel', box(x - 0.02, x + 0.02, y, y + 0.03, 0.92, 0.98), 'steel'); }
  yield;

  // ---- exhaust: headers back along the rails to a muffler each side, up through the bed floor into the kit's twin polished stacks
  const smoke = [];
  for (const [x, top, z] of STACKS) {
    const s = Math.sign(z);
    acc.add('exhaust', pipe([[1.45, 0.02, s * 0.30], [1.10, -0.10, s * 0.31], [0.92, -0.26, s * 0.31], [0.25, -0.27, s * 0.31]], 0.04, sg2, 0.08, lite ? 1 : 2), 'oxide');
    acc.add('exhaust', cyl([0.25, -0.27, s * 0.31], [-0.35, -0.27, s * 0.31], 0.085, sg), 'oxide');                                            // muffler
    acc.add('exhaust', pipe([[-0.35, -0.27, s * 0.31], [x, -0.26, z], [x, 0.27, z]], 0.04, sg2, 0.1, lite ? 1 : 2), 'oxide');                    // up into the stack
    smoke.push(exhaustStack(acc, 'exhaust', { x, z, y0: 0.26, y1: top, r: 0.058, lite, lean: 0.6, bend: 0.32, shield: [0.86, 1.20], boot: 0.265 }));
  }
  // ---- interior: bench seat, dash, big wheel, gear stick, mirror; floor
  acc.add('interior', box(-0.50, 0.93, 0.08, 0.10, -GW + 0.02, GW - 0.02), 'interior');
  acc.add('interior', extr([[-0.44, 0.30], [0.02, 0.30], [0.04, 0.52], [-0.30, 0.55], [-0.36, 1.08], [-0.46, 1.10], [-0.50, 0.55]], -0.84, 0.84, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
  acc.add('interior', extr([[0.70, 0.70], [0.92, 0.80], [0.92, 0.86], [0.78, 0.90], [0.68, 0.84]], -0.88, 0.88), 'plastic');
  { const c = new THREE.Vector3(0.54, 0.98, 0.48), d = new THREE.Vector3(-0.8, 0.6, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.19, 0.018, lite ? 4 : 6, lite ? 10 : 16).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.82, 0.80, 0.48], [c.x, c.y, c.z], 0.022, sg2), 'plastic'); }
  acc.add('interior', cyl([0.30, 0.12, 0.05], [0.24, 0.62, 0.05], 0.012, 4), 'steel'); acc.add('interior', new THREE.SphereGeometry(0.03, 6, 4).translate(0.24, 0.63, 0.05), 'plastic');
  acc.add('interior', box(0.66, 0.69, 1.28, 1.34, -0.12, 0.12), 'plastic');
  // ---- glass: side windows, rear window (the windscreen is with its frame)
  both(acc, 'glass', sheet(lite ? WIN : WINQ(0.016), GW - 0.014), 'glass');
  acc.add('glass', sheet([[-0.68, 0.93], [0.68, 0.93], [0.68, 1.30], [-0.68, 1.30]], 0).rotateY(-Math.PI / 2).translate(-0.52, 0, 0), 'glass');

  // everything the renderer reads is in the CHASSIS frame (body frame + LIFT)
  return { acc, heads: heads.map(up), tails: tails.map(up), shocks: SHOCKS.map(up), lift: LIFT,
    drive: { tc: up([-0.23, -0.40, 0.22]), tcF: up([0.43, -0.44, 0.22]) },
    // suspension pieces sized for this rig (kit suspTube / suspDiff / suspCoil, posed by the renderer): big axles with offset diffs
    // (a real housing: pinion + cover), fat coil-overs, long link arms from the frame brackets, lighter steel so they read
    susp: { color: '#3e4043', axleR: 0.08, diffR: 0.21, pinion: 0.15, diffZ: 0.22, coilR: 0.092, wire: 0.017, turns: 8, damperR: 0.036, linkR: 0.04, shaftR: 0.045, links: LINKS.map(up) },
    smoke: { x: smoke[0][0], y: r3(smoke[0][1] + LIFT), z: smoke[0][2], xFar: smoke[1][0], yFar: r3(smoke[1][1] + LIFT), twin: true },
    attach: { bumperF: up([2.61, -0.04, 0]), bumperR: up([-3.06, -0.05, 0]), skid: up([0.08, -0.545, 0]), sliders: up([0.25, -0.20, 1.02]), lightBar: up([0.54, 1.45, 0]), lightsF: up([2.60, hy, hz]),
      snorkel: up([ax(1.37) + 0.05, 1.49, 0.96]), cage: [[-0.68, 0.76, 0.92], [-2.90, 0.76, 0.92], [0.45, 1.45, 0.82], [-0.45, 1.45, 0.82]].map(up), winch: [wmP[0], wmP[1], 0], antenna: up([-0.66, 0.78, 0.955]),
      exhaust: up(smoke[0]) } };
}

const geoKey = (shape, o) => 'bogger|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Bogger part geometry one section per step. */
export function* boggerSteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => boggerAccSteps(shape, opts)); }
/** Build the Bogger body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach, shocks, drive, susp, lift, smoke }. */
export function buildBogger(shape, opts = {}) {
  const r = drain(boggerSteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'bogger', off: BOGGER_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; G.shocks = r.shocks; G.drive = r.drive; G.susp = r.susp; G.lift = r.lift; G.smoke = r.smoke; return G;
}

// ---- atlas paint (body frame): sun-faded dull orange (panel tones, flat roughness, chalky oxidation on what faces the sky),
// matte black bonnet centre + rocker band, seams, fuel door, a decal slot, rust low, edge wear; graded grime: a film heavier toward the sills, long spray thrown up and back by each tyre ----
const TINT = 'rgb(200,168,128)', CHALK = [178, 128, 98];             // paint multiply over the kit's muted base; the bleached paint tone
function* paintBogger(C, H, R, paintHex, mres, M) {
  const K = atlasPainter(C, H, R, paintHex, BGL), { rnd, rr, grey, P, clipTo, seam, streak, path, blot, sm } = K, Ls = BGL.side, Lt = BGL.top, Lf = BGL.endF, Lb = BGL.endB;
  yield* K.bases(); K.clean();
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(C, L); C.globalCompositeOperation = 'multiply'; C.fillStyle = TINT; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); C.restore(); }   // old sun-faded orange: darker and greyer than the ref's fresh paint
  // panel tones (a resprayed door a shade off, the bed a touch redder, the cab top sun-faded) + sheen variation in the roughness
  const tone = (L, pts, st) => { path(C, L, pts, true); C.fillStyle = st; C.fill(); };
  tone(Ls, [[-0.52, 0.0], [0.90, 0.0], [0.91, 0.79], [-0.52, 0.78]], 'rgba(120,40,10,0.08)'); tone(Ls, [[-2.99, -0.2], [-0.59, -0.2], [-0.59, 0.78], [-2.99, 0.78]], 'rgba(150,30,10,0.06)');
  tone(Ls, [[-0.53, 0.8], [1.0, 0.8], [0.7, 1.5], [-0.53, 1.5]], 'rgba(230,200,160,0.07)');
  // dead flat old paint: no clear coat, no sheen (roughness ~0.8 everywhere, a little duller in patches)
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(R, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1]; R.fillStyle = grey(208); R.fillRect(L.r[0], L.r[1], w, hh);
    for (let i = 0; i < w * hh / 700; i++) blot(R, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(10, 50), rnd() < 0.5 ? 'rgba(190,190,190,A)' : 'rgba(236,236,236,A)', rr(0.08, 0.2)); R.restore(); }
  yield;
  // matte black: the raised bonnet centre (top, its side walls above the fender line, its nose lip) + the cowl, the rocker band;
  // before the masks so it wears too
  const black = (ctx, L, pts, a = 0.93) => { path(ctx, L, pts, true); ctx.fillStyle = `rgba(36,37,39,${a})`; ctx.fill(); };
  const hoodTop = [[0.93, -HW - 0.004], [2.56, -HW - 0.004], [2.56, HW + 0.004], [0.93, HW + 0.004]], hoodSide = [...FEND.map(([x, y]) => [x, y - 0.006]), [2.56, 0.54], [2.56, 0.95], [0.93, 0.95], [0.93, 0.80]];
  const hoodNose = [[-HW - 0.004, FEND.at(-1)[1] - 0.006], [HW + 0.004, FEND.at(-1)[1] - 0.006], [HW + 0.004, 0.70], [-HW - 0.004, 0.70]], rock = [[-3.1, 0.03], [2.7, 0.03], [2.7, -0.47], [-3.1, -0.47]];
  black(C, Lt, hoodTop); black(C, Ls, hoodSide); black(C, Lf, hoodNose);
  const bumpS = [[[2.36, 0.125], [2.7, 0.125], [2.7, -0.47], [2.36, -0.47]], [[-3.1, 0.075], [-2.90, 0.075], [-2.90, -0.47], [-3.1, -0.47]]], bumpT = [[[2.36, -1.1], [2.75, -1.1], [2.75, 1.1], [2.36, 1.1]], [[-3.15, -1.1], [-2.915, -1.1], [-2.915, 1.1], [-3.15, 1.1]]];
  const bumpF = [[-1.1, 0.125], [1.1, 0.125], [1.1, -0.47], [-1.1, -0.47]], bumpB = [[-1.1, 0.075], [1.1, 0.075], [1.1, -0.47], [-1.1, -0.47]];
  black(C, Ls, rock, 0.9); for (const q of bumpS) black(C, Ls, q, 0.9); for (const q of bumpT) black(C, Lt, q, 0.9); black(C, Lf, bumpF, 0.9); black(C, Lb, bumpB, 0.9);
  for (const [L, pts] of [[Lt, hoodTop], [Ls, hoodSide]]) { path(R, L, pts, true); R.fillStyle = grey(215); R.fill(); }
  yield;
  // masks: rust low on the bed corners, the arch lips, the door bottom and the cab corners; light top dust; wear on the edges
  // (arch lips, door edges, bed caps, bonnet front, tailgate top, handle). No mud patches here: the grime pass below grades it.
  const archLine = (A, d) => A.map(([x, y]) => [x, y + d]);
  const AFm = arch(...ARCH.f, 14), ARm = arch(...ARCH.r, 14);
  yield* K.masks([
    [Ls, T => {
      T.band(0, -0.2, 0.05, 0.3, 0); T.line(0, archLine(AFm, 0.11), 0.04, 0.3); T.line(0, archLine(ARm, 0.11), 0.04, 0.35);
      T.spot(0, -2.9, 0.05, 0.16, 0.55); T.spot(0, -0.6, 0.05, 0.12, 0.45); T.spot(0, 0.90, 0.04, 0.1, 0.4);
      T.line(2, archLine(AFm, 0.105), 0.014, 0.4); T.line(2, archLine(ARm, 0.105), 0.014, 0.4); T.soft(2, [[0.90, 0.0], [0.91, 0.79]], 0.04, 0.6); T.soft(2, [[-0.52, 0.0], [-0.52, 0.78]], 0.03, 0.4);
      T.soft(2, [[-2.97, 0.755], [-0.6, 0.755]], 0.035, 0.7); T.line(2, FEND.map(([x, y]) => [x, y - 0.01]), 0.025, 0.4); T.spot(2, -0.22, 0.64, 0.09, 0.55); T.line(2, [[-2.98, 0.0], [-2.98, 0.72]], 0.03, 0.55);
      T.soft(2, [[-0.52, 0.585], [2.5, 0.585]], 0.02, 0.3); T.soft(2, [[AX - 0.02, 0.84], [RX - 0.01, 1.40]], 0.03, 0.4);
    }],
    [Lt, T => { T.fill(1, 0.1); T.soft(1, [[-2.9, -0.92], [-0.7, -0.92]], 0.08, 0.4); T.soft(1, [[-2.9, 0.92], [-0.7, 0.92]], 0.08, 0.4); for (const s of [-1, 1]) { T.line(2, [[-2.97, s * (BW - 0.025)], [-0.6, s * (BW - 0.025)]], 0.03, 0.6); T.line(2, [[1.0, s * HW], [2.5, s * HW]], 0.03, 0.4); T.line(2, [[1.0, s * (BW - 0.02)], [2.5, s * (BW - 0.02)]], 0.03, 0.45); } T.line(2, [[2.5, -HW], [2.5, HW]], 0.03, 0.4); T.spot(0, -0.1, 0, 0.3, 0.25, 3); }],
    [Lf, T => { T.band(0, 0.0, 0.2, 0.4, 0); }],
    [Lb, T => { T.band(0, 0.0, 0.2, 0.5, 0); for (const s of [-1, 1]) T.spot(0, s * 0.92, 0.12, 0.1, 0.5); T.line(2, [[-0.92, 0.745], [0.92, 0.745]], 0.03, 0.6); T.line(2, [[-0.8, 0.55], [0.8, 0.55]], 0.015, 0.3); }],
  ], mres, M);
  // chalky oxidation (kit chalk()): everything that faces the sky (bonnet shoulders, roof, bed rails) bleached pale and matte in
  // big soft patches, the sides graded: strong along the belt / roof edge / bed rail, fading toward the sills
  yield* K.chalk(Lt, () => 0.72, CHALK, mres);
  yield* K.chalk(Ls, (a, b) => (b > 0.80 ? 0.4 + 0.3 * sm(1.0, 1.45, b) : 0.1 + 0.45 * sm(0.1, 0.78, b) * sm(0.1, 0.78, b)), CHALK, mres);
  yield* K.chalk(Lb, (a, b) => 0.18 + 0.4 * sm(0.2, 0.78, b), CHALK, mres); yield* K.chalk(Lf, (a, b) => 0.18 + 0.35 * sm(0.2, 0.8, b), CHALK, mres);
  black(C, Lt, hoodTop, 0.88); black(C, Ls, hoodSide, 0.84); black(C, Lf, hoodNose, 0.86);   // matte black stays black: the chalky sun fade only shows through
  black(C, Ls, rock, 0.4); for (const q of bumpS) black(C, Ls, q, 0.4); for (const q of bumpT) black(C, Lt, q, 0.5); black(C, Lf, bumpF, 0.6); black(C, Lb, bumpB, 0.5);
  yield;
  // side: panel lines (door gaps, crease, bed / cab seam, fender seam), handle recess, fuel door, a blank decal slot on the bed
  for (const [pts, cl, w] of [[[[0.90, 0.03], [0.91, 0.79]], false, 2.2], [[[-0.51, 0.03], [-0.51, 0.78]], false, 1.8], [[[-3.0, 0.585], [2.52, 0.585]], false, 1.1], [[[1.04, 0.03], [1.04, 0.58]], false, 1.4],
    [[[-1.14, 0.18], [-0.95, 0.18], [-0.95, 0.36], [-1.14, 0.36]], true, 1.6], [[[-0.40, 0.80], [0.88, 0.80]], false, 1.2]]) seam(Ls, pts, cl, w);
  { const [a, b] = P(Ls, -2.78, 0.56), [c, d] = P(Ls, -2.30, 0.40); C.fillStyle = 'rgba(214,206,186,0.85)'; C.fillRect(a, b, c - a, d - b); C.strokeStyle = 'rgba(30,30,32,0.6)'; C.lineWidth = 1.2; C.strokeRect(a, b, c - a, d - b);
    C.save(); C.beginPath(); C.rect(a, b, c - a, d - b); C.clip(); for (let i = 0; i < 6; i++) blot(C, rr(a, c), rr(b, d), rr(8, 16), 'rgba(110,96,70,A)', rr(0.15, 0.3)); C.restore(); }
  seam(Lb, [[-0.80, 0.20], [0.80, 0.20], [0.80, 0.55], [-0.80, 0.55]], true, 1.8); seam(Lb, [[-0.92, 0.70], [0.92, 0.70]], false, 1.2);
  for (let i = 0; i < 3; i++) streak(Ls, rr(-2.9, 0.9), 0.585 - 0.012, rr(0.04, 0.10), rr(1, 1.6));                     // rust weeping from the crease line
  yield;
  // graded grime (kit grime(): a continuous film, no flecks): heavier toward the sills, and a long fan thrown up and back by each
  // tyre (the hubs sit LIFT under the arches: the spray climbs the door and the bed side behind them), a lighter throw forward
  const WX = [1.75, -1.75], fan = (a, b) => { let best = 0, dir = null;
    for (const cx of WX) { const dx = cx - a, dy = b - HUB, r = Math.hypot(dx, dy), an = Math.atan2(dy, dx);   // an: 0 straight back, pi / 2 up
      const g = (0.95 * Math.exp(-(((an - 1.0) / 0.42) ** 2)) + 0.3 * Math.exp(-(((an - 2.2) / 0.3) ** 2))) * Math.exp(-Math.max(0, r - 0.8) / 0.55) * sm(0.6, 0.85, r);
      if (g > best) { best = g; dir = [-dx / r, dy / r]; } }
    return [best, dir]; };
  const low = b => Math.pow(sm(0.50, -0.24, b), 1.7);
  yield* K.grime(Ls, (a, b) => Math.min(1, 0.68 * low(b) + fan(a, b)[0] + 0.05), (a, b) => { const f = fan(a, b); return f[0] > 0.25 ? f[1] : [0, 1]; }, mres);
  yield* K.grime(Lb, (a, b) => Math.min(1, 0.62 * low(b) + 0.5 * sm(0.4, 0.98, Math.abs(a)) * sm(0.7, -0.1, b) + 0.04), () => [0, 1], mres);
  yield* K.grime(Lf, (a, b) => Math.min(1, 0.6 * low(b) + 0.04), () => [0, 1], mres);
}
/** Generator: paints (or finds) the Bogger atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* boggerTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('bogger', S, paintHex, (C, H, R, mres, M) => paintBogger(C, H, R, paintHex, mres, M), masks); }
export const boggerTextures = (S, paintHex, shape, masks = false) => drain(boggerTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const BOGGER = { name: 'bogger', parts: BOGGER_PARTS, accessories: BOGGER_ACCESSORIES, off: BOGGER_OFF, art: BOGGER_ART, paint: '#e46f1c', build: buildBogger, steps: boggerSteps, textures: boggerTextures, textureSteps: boggerTextureSteps };
