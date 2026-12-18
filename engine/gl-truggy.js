// engine/gl-truggy.js — V8 Truggy (crawler04, look.model 'truggy'): the front half of an old two-door coupe (long bonnet, fast
// screen, short cab with a leaning greenhouse) cut off behind the doors, on a tube back half: main hoop, stays, a plated deck
// over the rear tyres with solid side skirts, a fuel cell between the rails. Built in code from the rig-model kit (gl-rigkit.js). Drawn in its own body
// frame at the Truggy_side ref's proportions (237 px/m: the front arch centre on the front axle, the roof on the physics roof)
// and stored LIFT higher in the chassis frame; the front arches are opened round the hub's full-bump position, so the tyre
// stands ~0.4 m under the arch top at rest (frame rail, shock tower, coil-over and liner in the gap) and fills it at full bump.
// ORIGINAL design: the ref resembles a real 1970s car, so no part of its face is copied: one full-width recessed grille with
// plain bars and four small round lamps, a single low ram scoop, a straight slim bumper, no stripes, gills or badges.
// Wheel centres, tyre size and track = the physics shape; body width / height are art-vs-physics gaps (docs/rig-models-status.md).
// Art geometry: TRUGGY_ART (= the truck JSON identity.art). Render only.
import * as THREE from './vendor/three.mjs';
import { makeLay, Acc, extr, box, cyl, pipe, loft, both, sheet, zyPlate, assemble, atlasPainter, textureSteps, geometrySteps, drain,
  tailLamp, headLampRound, doorMirror, doorHandle, flareSection, archFlare } from './gl-rigkit.js';

export const TRUGGY_PARTS = ['body', 'frame', 'cage', 'fenders', 'bumpers', 'skid', 'winch', 'rack', 'mirrors', 'lights', 'lightbar', 'glass', 'interior', 'engine', 'exhaust'];
/** Parts that may leave the art outline in side view (jack + filler neck over the deck, mirrors, side pipes, fairlead, light bar). */
export const TRUGGY_ACCESSORIES = ['winch', 'rack', 'mirrors', 'exhaust', 'lightbar'];
/** Built but not fitted at the start (upgrade): roof light bar. */
export const TRUGGY_OFF = ['lightbar'];

/** Body lift (m): the body frame's origin over the chassis frame's. HUB: the physics hub at rest, in the body frame. */
const LIFT = 0.10, HUB = -0.3625 - LIFT;
/** Art dimensions (body frame, m). BW = body half-width (doors / fenders: the front ref, ~1.9 m wide), GW = greenhouse at the belt,
 *  GR = at the roof (tumblehome), FZ = flare outer edge, ZL = arch well liners, ZI / ZD = inner / outer deck rails. */
const BW = 0.95, GW = 0.86, GR = 0.66, FZ = 1.04, ZL = 0.39, ZI = 0.47, ZD = 0.90, BELT = 0.78, ROOF = 1.223, TK = (GW - GR) / (ROOF - BELT);
const arch = (cx, cy, rx, ry, yR, yF, n) => {                          // arch edge rear foot -> over the top -> front foot
  const t0 = Math.PI - Math.asin(Math.max(-1, Math.min(1, (yR - cy) / ry))), t1 = Math.asin(Math.max(-1, Math.min(1, (yF - cy) / ry))), o = [];
  for (let i = 0; i <= n; i++) { const t = t0 + (t1 - t0) * i / n; o.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]); }
  return o;
};
/** Front arch opening (the ref's arch top, opened round the hub at full bump to hold the physics tyre): cx, cy, rx, ry, rear / front foot y. */
const ARCH = [1.5, -LIFT, 0.60, 0.60, 0.05, 0.15];
const inArch = (x, y) => ((x - ARCH[0]) / (ARCH[2] + 0.012)) ** 2 + ((y - ARCH[1]) / (ARCH[3] + 0.012)) ** 2 < 1;
const AX = 0.80, AY = 0.82, RX = 0.37, RY = 1.185, ax = y => AX + (RX - AX) * (y - AY) / (RY - AY);   // fast screen: cowl -> roof front (A pillar line)
const zg = y => GW - TK * (y - BELT);                                  // greenhouse half-width at height y (leaning sides)
const GH = [[-0.55, 0.775], [0.74, 0.80], [AX, AY], [RX, RY], [0.33, 1.21], [0.27, ROOF], [-0.44, ROOF], [-0.52, 1.20], [-0.55, 1.14]];   // greenhouse side
const WINQ = i => [[-0.42 + i, 0.835 + i], [0.715 - 2.72 * i, 0.835 + i], [0.345 - 0.37 * i, 1.15 - i], [-0.40 + i, 1.15 - i]];           // side window (inset i)
const WIN = WINQ(0);
const HOOD = [[0.82, 0.835], [1.2, 0.835], [1.6, 0.815], [1.9, 0.78], [2.08, 0.735], [2.20, 0.675]];   // bonnet / fender line: x, top y
const hoodY = x => { for (let i = 1; i < HOOD.length; i++) if (x <= HOOD[i][0]) { const a = HOOD[i - 1], b = HOOD[i]; return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]); } return HOOD.at(-1)[1]; };
const NOTCH = [[2.207, 0.645], [2.15, 0.645], [2.165, 0.455], [2.224, 0.455]];   // the grille recess in the nose (side view)
/** Coil-over tops (near side, body frame; renderer: lower eye on the axle): front on the shock tower in the arch; rear on a shock
 *  gusset under the deck plate, behind the deck's solid side skirt (the spring's top is out of sight, as behind the Buggy's panel). */
const SHOCKS = [[1.44, 0.40, 0.57], [-1.39, 0.70, 0.585]], SK = 0.50;   // SK: lower edge of the deck's side skirts
/** Link brackets under the frame (near side, body frame). */
const LINKS = [[0.55, -0.15, 0.46], [-0.55, -0.15, 0.46]];
const r3 = v => Math.round(v * 1000) / 1000, up = p => [p[0], r3(p[1] + LIFT), p[2]];
/** Side outline in the BODY frame (every drawn non-accessory part stays inside, + 2 cm): coupe front half, hoop + stays, deck, frame. */
const OUT = [[-2.26, 0.19], [-2.26, 0.81], [-1.56, 0.81], [-0.68, 1.255], [0.30, 1.255], [0.40, 1.20], [0.82, 0.86], [1.05, 0.86], [1.68, 0.925], [1.77, 0.915], [1.78, 0.835], [2.09, 0.775], [2.21, 0.71],
  [2.325, 0.45], [2.325, 0.33], [2.18, -0.01], [1.95, -0.20], [-0.76, -0.20], [-1.06, 0.19]];
/** The art record in the CHASSIS frame (heights include the lift): test + identity.art. */
export const TRUGGY_ART = {
  outline: [OUT.map(([x, y]) => [x, r3(y + LIFT)])],
  lift: LIFT, roofY: r3(ROOF + LIFT), beltY: r3(BELT + LIFT), hoodY: r3(0.835 + LIFT), deckY: r3(0.76 + LIFT), bellyY: r3(-0.18 + LIFT), sillY: r3(0.05 + LIFT), frameY: r3(-0.16 + LIFT),
  frontX: 2.305, rearX: -2.24, cabBackX: -0.55, archTopY: r3(0.50 + LIFT), archR: 0.60,
  halfBody: BW, halfRoof: GR, halfDeck: 0.93, halfFlares: FZ, intakeY: r3(0.865 + LIFT), lightBarY: r3(1.30 + LIFT),
};
const TGL = makeLay([-2.35, 2.40], [1.35, -0.30], 1.0);              // atlas regions in this rig's metres (body frame)

/** Door / fender side profile: widest at the waist (y ~0.42), pulled in toward the belt (tumblehome) and a touch at the sill. */
const SIDE_IN = y => (y > 0.42 ? 0.035 * ((y - 0.42) / 0.38) ** 2 : 0.018 * ((0.42 - y) / 0.37) ** 2);
/** The shell's flat side faces made convex: each near-vertical side triangle split n times (4-way: no cracks), then every
 *  vertex near a side pulled in by SIDE_IN(y), blended out over the top 25 cm (the shoulders roll in with it). */
function crown(g, n) {
  let h = g.index ? g.toNonIndexed() : g, P = Array.from(h.attributes.position.array);
  for (let l = 0; l < n; l++) { const o = [];
    for (let t = 0; t < P.length; t += 9) { const a = P.slice(t, t + 3), b = P.slice(t + 3, t + 6), c = P.slice(t + 6, t + 9);
      const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2], nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      if (Math.abs(nz) < 0.9 * Math.hypot(nx, ny, nz)) { o.push(...a, ...b, ...c); continue; }
      const m = (p, q) => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2, (p[2] + q[2]) / 2], ab = m(a, b), bc = m(b, c), ca = m(c, a);
      o.push(...a, ...ab, ...ca, ...ab, ...b, ...bc, ...ca, ...bc, ...c, ...ab, ...bc, ...ca); }
    P = o; }
  for (let i = 0; i < P.length; i += 3) { const az = Math.abs(P[i + 2]), k = Math.max(0, Math.min(1, (az - (BW - 0.25)) / 0.25)), w = k * k * (3 - 2 * k); P[i + 2] -= Math.sign(P[i + 2]) * SIDE_IN(P[i + 1]) * w; }
  const out = new THREE.BufferGeometry(); out.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); out.computeVertexNormals(); return out;
}

function* truggyAccSteps(shape, opts) {
  const lite = !!opts.lite, acc = new Acc(opts.tex || null, opts.paint || '#c3262a', TRUGGY_PARTS, TGL, LIFT);
  const sg = lite ? 6 : 10, sg2 = lite ? 4 : 6, an = lite ? 10 : 18, bev = lite ? 0 : 0.035, bs = lite ? 1 : 3, bn = lite ? 1 : 3, T = 'cageD';
  const wmP = shape.winchMount || [2.15, 0.2], wm = [wmP[0], wmP[1] - LIFT];     // the physics winch mount in the body frame
  const AF = arch(...ARCH, an);
  const lean = g => { const h = g.index ? g.toNonIndexed() : g, P = h.attributes.position; for (let i = 0; i < P.count; i++) P.setZ(i, P.getZ(i) - TK * (P.getY(i) - BELT)); h.deleteAttribute('normal'); h.computeVertexNormals(); return h; };   // tumblehome (near side)
  const tube = (pts, r = 0.03, seg = sg) => pipe(pts, r, seg, 0.09, bn);
  const quad = (a, b, c, d) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute([...a, ...b, ...c, ...a, ...c, ...d], 3)); g.computeVertexNormals(); return g; };

  // ---- body: front clip + cab lower as one full-width shell up to the bonnet / belt line (rounded shoulders, the arches cut
  // through as dark tunnels, the grille recess notched into the nose), a crowned bonnet skin + a low ram scoop, the leaning
  // greenhouse (side frames with bright reveals, roof, back wall with its window), the fast windscreen
  const LB = [HOOD.at(-1), ...NOTCH, [2.225, 0.44], [2.21, 0.36], [2.12, 0.215], ...AF.slice().reverse(), [-0.50, 0.05], [-0.55, 0.09], [-0.55, 0.775], [0.74, 0.80], ...HOOD.slice(0, -1)];
  const shell = (x, y, z, nx, ny, nz) => (ny < -0.6 && y < 0.2 ? 'well' : Math.abs(nz) < 0.35 && inArch(x, y) ? 'well'
    : x > 2.14 && y > 0.45 && y < 0.65 && Math.abs(z) < 0.81 ? 'trim' : ny > 0.5 && x > -0.54 && x < 0.80 && Math.abs(z) < zg(y) - 0.03 ? 'interior' : 'paint');
  acc.add('body', crown(extr(LB, -BW, BW, bev, bs), lite ? 1 : 2), shell, 28);
  both(acc, 'body', extr(NOTCH, 0.80, BW - 0.012, lite ? 0 : 0.02, 1), 'paint');                                                                      // nose cheeks beside the grille
  { const ring = (x, k) => { const y = hoodY(x) + 0.002, e = 0.90 - SIDE_IN(y); return [[x, y, e], [x, y + 0.018 * k, 0.72], [x, y + 0.036 * k, 0.42], [x, y + 0.045 * k, 0], [x, y + 0.036 * k, -0.42], [x, y + 0.018 * k, -0.72], [x, y, -e]]; };
    acc.add('body', loft([ring(0.83, 0.35), ring(1.0, 0.8), ring(1.2, 1), ring(1.6, 1), ring(1.9, 0.9), ring(2.08, 0.6), ring(2.195, 0.2)], true), 'paint', 30); }   // crowned bonnet skin
  acc.add('body', extr([[1.06, 0.84], [1.68, 0.905], [1.74, 0.90], [1.755, 0.84], [1.75, 0.80], [1.06, 0.825]], -0.24, 0.24, lite ? 0 : 0.018, 2), (x, y, z, nx) => (nx > 0.7 ? 'mesh' : 'paint'));   // ram scoop, open mouth
  if (!lite) for (const s of [1, -1]) { acc.add('body', cyl([2.0, hoodY(2.0) + 0.01, s * 0.56], [2.0, hoodY(2.0) + 0.035, s * 0.56], 0.009, 6), 'chrome'); acc.add('body', cyl([2.0, hoodY(2.0) + 0.008, s * 0.56], [2.0, hoodY(2.0) + 0.014, s * 0.56], 0.028, 8), 'steel'); }   // bonnet pins
  yield;
  both(acc, 'body', lean(extr(GH, GW - 0.035, GW, 0, 1, [WIN])), 'paint');                                                                    // greenhouse sides (leaning)
  if (!lite) both(acc, 'body', lean(extr(WIN, GW - 0.03, GW + 0.004, 0, 1, [WINQ(0.018)])), 'shield');                                         // satin window reveal
  acc.add('body', extr([[ax(1.15), 1.15], [RX, RY], [0.33, 1.21], [0.27, ROOF], [-0.44, ROOF], [-0.52, 1.20], [-0.55, 1.14], [-0.52, 1.14], [-0.49, 1.18], [0.29, 1.18], [ax(1.15) - 0.04, 1.15]], -GR - 0.005, GR + 0.005, lite ? 0 : 0.02, 2), 'paint');   // roof
  both(acc, 'body', box(-0.50, 0.26, 1.196, 1.21, GR + 0.008, GR + 0.03), 'paint');                                                            // drip rails
  acc.add('body', zyPlate([[-GW, 0.775], [GW, 0.775], [zg(1.20), 1.20], [-zg(1.20), 1.20]], [[[-0.50, 0.88], [-0.44, 1.12], [0.44, 1.12], [0.50, 0.88]]], -0.55, -0.52), (x, y, z, nx) => (nx > 0.5 ? 'interior' : 'paint'));   // cab back wall, rear window
  // windscreen: the glass in the A pillar plane between the leaning greenhouse sides, a sill on the cowl, a bright header, wipers
  { const yb = 0.845, yt = 1.165, zi = y => zg(y) - 0.036, o = 0.008, P = (y, s) => [ax(y) - o, y - o * 0.5, s * zi(y)];
    acc.add('glass', quad(P(yb, -1), P(yb, 1), P(yt, 1), P(yt, -1)), 'glass');
    acc.add('body', box(0.76, 0.83, 0.80, 0.842, -zg(0.83), zg(0.83)), 'paint');                                                              // cowl / sill
    if (!lite) { acc.add('body', cyl([ax(yt) + 0.004, yt + 0.004, -zi(yt)], [ax(yt) + 0.004, yt + 0.004, zi(yt)], 0.008, 4), 'chrome'); acc.add('body', cyl([ax(yb) + 0.004, yb, -zi(yb)], [ax(yb) + 0.004, yb, zi(yb)], 0.008, 4), 'chrome');
      for (const [a, b] of [[-0.62, -0.12], [0.02, 0.52]]) { acc.add('body', box(ax(yb) + 0.002, ax(yb) + 0.014, yb + 0.012, yb + 0.022, a, b), 'rubber'); acc.add('body', box(ax(yb) - 0.004, ax(yb) + 0.012, yb - 0.01, yb + 0.02, b - 0.012, b), 'bezel'); } } }
  // grille: one full-width recess (dark mesh back), plain horizontal bars between the lamps, a thin bright lip top and bottom
  acc.add('body', box(2.152, 2.172, 0.458, 0.642, -0.80, 0.80), 'mesh');
  for (const y of lite ? [0.50, 0.60] : [0.487, 0.529, 0.571, 0.613]) acc.add('body', box(2.172, 2.192, y - 0.007, y + 0.007, -0.445, 0.445), 'satin');
  if (!lite) { acc.add('body', box(2.19, 2.212, 0.634, 0.644, -0.80, 0.80), 'chrome'); acc.add('body', box(2.20, 2.226, 0.456, 0.466, -0.80, 0.80), 'chrome'); }
  doorHandle(acc, 'body', -0.34, 0.66, BW - SIDE_IN(0.66), 0.14, 'chrome');
  yield;

  // ---- fenders: the kit's stepped flare (slim, bolted) round the opened front arches; dark well liners inboard of the frame rails
  archFlare(acc, 'fenders', AF, flareSection(BW, FZ, 1), lite ? null : { s: 0.058, z0: BW + 0.006, z1: BW + 0.019, r: 0.01, kind: 'steel' }, 'trim');
  both(acc, 'body', sheet(AF, ZL), 'mesh');
  // ---- frame: rails low under the cab, kicked up over each axle (the front kick-up crosses the arch gap, the rear one carries the
  // tube back half), cross members, a shock tower in each front well (the coil-over top), link brackets
  const RAIL = [[2.12, 0.02], [1.15, 0.02], [0.95, -0.16], [-0.72, -0.16], [-1.08, 0.30], [-2.02, 0.30], [-2.02, 0.42], [-1.02, 0.42], [-0.66, -0.04], [0.90, -0.04], [1.10, 0.14], [2.12, 0.14]];
  both(acc, 'frame', extr(RAIL, 0.40, 0.50, 0, 1), 'cast');
  for (const [x, y] of [[2.04, 0.08], [0.62, -0.10], [-0.50, -0.10], [-1.15, 0.36], [-1.95, 0.36]]) acc.add('frame', cyl([x, y, -0.41], [x, y, 0.41], 0.04, sg2), 'frame');   // cross members
  both(acc, 'frame', pipe([[1.28, 0.12, 0.47], [1.30, 0.45, 0.57], [1.58, 0.45, 0.57], [1.60, 0.12, 0.47]], 0.028, sg2, 0.08, bn), 'cast');                                  // front shock tower
  both(acc, 'frame', box(SHOCKS[0][0] - 0.04, SHOCKS[0][0] + 0.04, SHOCKS[0][1] - 0.05, SHOCKS[0][1] + 0.05, 0.53, 0.545), 'steel');
  both(acc, 'frame', cyl([1.72, 0.02, 0.45], [1.72, -0.07, 0.45], 0.045, sg2, 0.03), 'rubber');                                                                                // bump stops
  both(acc, 'frame', cyl([-1.72, 0.30, 0.45], [-1.72, 0.21, 0.45], 0.045, sg2, 0.03), 'rubber');
  for (const L of LINKS) both(acc, 'frame', extr([[L[0] - 0.09, -0.16], [L[0] + 0.09, -0.16], [L[0] + 0.04, -0.18], [L[0] - 0.04, -0.18]], 0.415, 0.50, 0, 1), 'steel');           // link brackets
  // ---- cage: the tube back half, dark grey powder-coat. Main hoop behind the cab + an X across it, stays down to the deck, the
  // deck's outer loop + inner rails, uprights and kickers down to the frame, outriggers under the deck plates, a tube rear bumper
  both(acc, 'cage', tube([[-0.62, 0.03, 0.82], [-0.62, 0.80, 0.84], [-0.62, 1.205, 0.63], [-0.62, 1.205, 0]]), T);                               // main hoop (half, mirrored)
  for (const s of [1, -1]) acc.add('cage', tube([[-0.62, 1.17, s * 0.60], [-0.62, 0.80, -s * 0.80]], 0.022, sg2), T);                            // hoop X
  acc.add('cage', tube([[-0.62, 0.76, ZD], [-2.21, 0.76, ZD], [-2.21, 0.76, -ZD], [-0.62, 0.76, -ZD]]), T);                                      // deck outer loop
  both(acc, 'cage', tube([[-0.62, 0.76, ZI], [-2.21, 0.76, ZI]], 0.026), T);                                                                    // deck inner rails
  both(acc, 'cage', tube([[-0.62, 1.17, 0.60], [-1.50, 0.775, ZI]]), T);                                                                         // rear stays
  // deck sides: a solid sheet skirt under each outer deck rail (a fender over the rear tyre), a tube along its lower edge; the rear
  // coil-over's top eye sits on a gusset under the deck behind it, so the spring runs up out of sight (as behind the Buggy's panel)
  both(acc, 'cage', box(-2.17, -0.66, SK, 0.76, ZD - 0.028, ZD - 0.016), (x, y, z, nx, ny, nz) => (nz * z < 0 ? 'panelIn' : 'steel'));
  both(acc, 'cage', tube([[-2.19, 0.74, ZD], [-2.17, SK, ZD], [-0.66, SK, ZD], [-0.63, 0.60, ZD - 0.05]], 0.024), T);
  both(acc, 'cage', box(SHOCKS[1][0] - 0.08, SHOCKS[1][0] + 0.08, SHOCKS[1][1], 0.752, ZI + 0.02, 0.70), 'steel');                                // shock gusset under the deck
  if (!lite) for (let i = 0; i < 8; i++) both(acc, 'cage', cyl([-2.08 + i * 0.195, 0.715, ZD - 0.016], [-2.08 + i * 0.195, 0.715, ZD - 0.011], 0.011, 6), 'chrome');   // skirt rivets
  for (const x of [-0.62, -1.15, -2.0]) acc.add('cage', tube([[x, 0.76, -ZD], [x, 0.76, ZD]], 0.024, sg2), T);                                   // deck cross tubes
  both(acc, 'cage', tube([[-2.0, 0.76, ZI], [-2.0, 0.40, ZI - 0.02]], 0.026, sg2), T); both(acc, 'cage', tube([[-1.15, 0.76, ZI], [-1.12, 0.40, ZI - 0.02]], 0.026, sg2), T);   // uprights
  both(acc, 'cage', tube([[-1.18, 0.75, ZI], [-0.80, 0.0, ZI - 0.02]], 0.026, sg2), T);                                                          // kicker down to the frame (the ref's diagonal)
  both(acc, 'cage', tube([[-2.21, 0.75, ZI], [-2.0, 0.40, ZI - 0.02]], 0.024, sg2), T);                                                          // tail kicker
  both(acc, 'cage', tube([[-2.12, 0.745, ZD - 0.02], [-2.10, 0.40, 0.50]], 0.022, sg2), T); both(acc, 'cage', tube([[-0.86, 0.745, ZD - 0.02], [-0.84, 0.10, 0.50]], 0.022, sg2), T);   // outriggers
  acc.add('bumpers', tube([[-2.0, 0.34, 0.46], [-2.21, 0.30, 0.46], [-2.21, 0.30, -0.46], [-2.0, 0.34, -0.46]], 0.03), T);                         // tube rear bumper
  both(acc, 'cage', box(-2.15, -0.70, 0.752, 0.772, ZI + 0.02, ZD - 0.02), 'steel');                                                             // deck plates over the tyres
  if (!lite) for (const x of [-2.05, -1.6, -1.15, -0.78]) for (const z of [ZI + 0.07, ZD - 0.07]) both(acc, 'cage', cyl([x, 0.772, z], [x, 0.778, z], 0.012, 6), 'chrome');   // plate bolts
  yield;

  // ---- engine: block + sump between the rails (it shows through the arch gap), bell housing + gearbox, transfer case with both
  // outputs toward the near side (offset diffs), a belly skid plate; the fuel cell between the rear rails under the deck
  acc.add('engine', box(1.05, 1.85, 0.0, 0.52, -0.26, 0.26), 'cast'); acc.add('engine', extr([[1.22, -0.12], [1.70, -0.12], [1.78, 0.0], [1.16, 0.0]], -0.16, 0.16, 0, 1), 'cast');
  acc.add('engine', cyl([1.05, 0.10, 0], [0.72, 0.06, 0], 0.21, sg, 0.16), 'cast'); acc.add('engine', cyl([0.72, 0.06, 0], [0.22, 0.0, 0], 0.14, sg, 0.11), 'cast');
  acc.add('engine', extr([[-0.18, -0.15], [0.22, -0.16], [0.28, -0.04], [0.22, 0.12], [-0.14, 0.12], [-0.20, -0.02]], -0.12, 0.26, lite ? 0 : 0.02, 1), 'cast');
  for (const [x, y, d] of [[0.28, -0.09, 1], [-0.20, -0.07, -1]]) acc.add('engine', cyl([x, y, 0.16], [x + d * 0.07, y, 0.16], 0.055, sg2), 'steel');                             // output yokes
  acc.add('skid', box(-0.40, 0.55, -0.18, -0.166, -0.30, 0.40), 'armor'); for (const x of [-0.34, 0.49]) acc.add('skid', box(x - 0.02, x + 0.02, -0.168, -0.05, 0.40, 0.42), 'frame');
  acc.add('skid', extr([[2.13, 0.02], [2.15, 0.035], [1.84, -0.13], [1.82, -0.145]], -0.32, 0.32, 0, 1), 'armor');                                                                // front skid under the chin
  acc.add('engine', extr([[-1.86, 0.44], [-1.84, 0.42], [-1.02, 0.42], [-1.0, 0.44], [-1.0, 0.72], [-1.86, 0.72]], -0.40, 0.40, lite ? 0 : 0.015, 1), 'panelIn');                 // fuel cell
  for (const x of [-1.66, -1.2]) acc.add('engine', box(x - 0.025, x + 0.025, 0.415, 0.726, -0.41, 0.41), 'steel');                                                                // its straps
  both(acc, 'engine', cyl([-1.43, 0.56, 0.395], [-1.43, 0.56, 0.41], 0.05, lite ? 8 : 12), 'chrome');                                                                             // sight gauge
  // ---- bumpers: a straight slim steel bar on the nose (worn bright), frame horns to the winch plate, a red tow hook
  acc.add('bumpers', extr([[2.215, 0.35], [2.295, 0.365], [2.305, 0.40], [2.295, 0.435], [2.215, 0.445]], -BW, BW, lite ? 0 : 0.012, 1), 'chrome');
  both(acc, 'bumpers', box(2.10, 2.22, 0.30, 0.37, 0.40, 0.50), 'frame');
  acc.add('bumpers', box(wm[0] - 0.05, wm[0] - 0.012, wm[1] - 0.07, wm[1] + 0.07, -0.42, 0.42), 'steel');                                        // winch plate between the frame horns
  acc.add('bumpers', pipe([[wm[0] - 0.02, wm[1] + 0.02, -0.34], [wm[0] + 0.05, wm[1] + 0.02, -0.34], [wm[0] + 0.07, wm[1] - 0.04, -0.34], [wm[0] + 0.03, wm[1] - 0.06, -0.34]], 0.016, sg2, 0.02, lite ? 1 : 2), 'red');
  // ---- winch: drum behind the plate, fairlead at the physics mount
  acc.add('winch', cyl([wm[0] - 0.14, wm[1] + 0.02, -0.13], [wm[0] - 0.14, wm[1] + 0.02, 0.13], 0.055, lite ? 6 : 10), 'rope');
  acc.add('winch', box(wm[0] - 0.012, wm[0] - 0.004, wm[1] - 0.04, wm[1] + 0.04, -0.11, 0.11), 'alloy');
  for (const s of [1, -1]) acc.add('winch', cyl([wm[0] - 0.012, wm[1] - 0.035, s * 0.075], [wm[0] - 0.012, wm[1] + 0.035, s * 0.075], 0.014, sg2), 'steel');   // fairlead rollers
  yield;

  // ---- lights: four small kit round head lamps in pods standing in the grille recess, an amber marker on each front fender, kit
  // tail-lamp clusters on plates hung under the deck's rear corners
  const hy = 0.55, heads = [], tails = [];
  for (const s of [1, -1]) {
    for (const z of [0.70, 0.535]) { acc.add('lights', cyl([2.165, hy, s * z], [2.20, hy, s * z], 0.08, lite ? 12 : 20, 0.08, false), 'trim'); headLampRound(acc, 'lights', 2.20, hy, s * z, 0.066, 0, lite); }
    heads.push([2.216, hy, s * 0.62]);
    acc.add('lights', box(1.98, 2.12, 0.565, 0.60, s > 0 ? BW : -BW - 0.007, s > 0 ? BW + 0.007 : -BW), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'amber' : 'bezel'));
    acc.add('lights', box(-2.03, -2.0, 0.42, 0.74, s > 0 ? 0.50 : -0.665, s > 0 ? 0.665 : -0.50), 'steel');                                       // lamp plate
    tails.push(tailLamp(acc, 'lights', -2.03, s * 0.583, 0.07, 0.45, 0.70, lite));
    acc.add('lights', box(-2.12, -1.99, 0.565, 0.655, s > 0 ? ZD - 0.016 : -ZD + 0.009, s > 0 ? ZD - 0.009 : -ZD + 0.016), (x, y, z, nx, ny, nz) => (Math.abs(nz) > 0.5 ? 'tl2' : 'bezel'));   // red side marker on the skirt (the ref)
  }
  // ---- rack (carried gear): a farm jack clamped along the near deck plate, the fuel cell's filler neck up through the deck well
  acc.add('rack', box(-2.0, -0.82, 0.776, 0.80, 0.63, 0.67), 'steel'); acc.add('rack', box(-1.30, -1.12, 0.776, 0.87, 0.60, 0.70), 'red');
  acc.add('rack', box(-2.06, -1.98, 0.776, 0.79, 0.56, 0.74), 'steel'); acc.add('rack', cyl([-1.21, 0.86, 0.65], [-0.86, 0.90, 0.65], 0.013, sg2), 'steel');
  acc.add('rack', cyl([-1.25, 0.70, 0.18], [-1.34, 0.93, 0.18], 0.04, sg), 'alloy'); acc.add('rack', cyl([-1.335, 0.92, 0.18], [-1.352, 0.96, 0.18], 0.052, sg), 'red');
  // ---- lightbar (an upgrade: built, not fitted): on the roof's front edge
  acc.add('lightbar', box(0.20, 0.28, ROOF, ROOF + 0.075, -0.50, 0.50), 'bezel');
  for (let i = 0; i < 5; i++) acc.add('lightbar', box(0.28, 0.284, ROOF + 0.01, ROOF + 0.065, -0.48 + i * 0.196, -0.304 + i * 0.196), (x, y, z, nx) => (nx > 0.5 ? 'head' : 'bezel'));
  // ---- mirrors (kit): a small bright head on a short stalk at the front of each door
  for (const s of [1, -1]) doorMirror(acc, 'mirrors', s, BW - 0.03, { foot: [0.55, 0.80], arm: [0.52, 0.85], x0: 0.47, x1: 0.53, y0: 0.83, y1: 0.93, near: 0.05, far: 0.17, r: 0.012, kind: 'chrome' });
  // ---- exhaust: headers out behind each front tyre into a side pipe along the sill (heat-stained steel), a slash-cut end ahead
  // of the rear tyre
  const smoke = [];
  for (const s of [1, -1]) {
    acc.add('exhaust', pipe([[1.05, 0.10, s * 0.30], [0.95, 0.0, s * 0.60], [0.80, -0.03, s * 0.86], [0.62, -0.03, s * 0.87]], 0.04, sg2, 0.08, lite ? 1 : 3), 'oxide');
    acc.add('exhaust', cyl([0.64, -0.03, s * 0.87], [-0.30, -0.03, s * 0.87], 0.062, sg), 'shield');                                               // muffler body
    acc.add('exhaust', cyl([0.64, -0.03, s * 0.87], [0.60, -0.03, s * 0.87], 0.068, sg), 'polish'); acc.add('exhaust', cyl([-0.26, -0.03, s * 0.87], [-0.30, -0.03, s * 0.87], 0.068, sg), 'polish');
    acc.add('exhaust', pipe([[-0.30, -0.03, s * 0.87], [-0.44, -0.03, s * 0.88]], 0.045, sg, 0, 0), 'polish'); acc.add('exhaust', cyl([-0.36, -0.03, s * 0.88], [-0.442, -0.03, s * 0.88], 0.037, sg, 0.037, true), 'soot');
    for (const x of [0.40, -0.10]) acc.add('exhaust', box(x - 0.015, x + 0.015, -0.03, 0.06, s > 0 ? 0.84 : -0.90, s > 0 ? 0.90 : -0.84), 'frame');     // hangers
    smoke.push([-0.46, -0.03, s * 0.88]);
  }
  // ---- interior: floor at the belt (the shell top), two bucket seats, dash, wheel, shifter
  both(acc, 'interior', extr([[-0.44, 0.60], [0.0, 0.60], [0.02, 0.84], [-0.26, 0.87], [-0.33, 1.10], [-0.43, 1.12], [-0.47, 0.86]], 0.14, 0.60, lite ? 0 : 0.02, 1), 'seat', lite ? 0 : 40);
  acc.add('interior', extr([[0.50, 0.76], [0.76, 0.80], [0.77, 0.86], [0.62, 0.90], [0.48, 0.84]], -0.80, 0.80), 'plastic');
  { const c = new THREE.Vector3(0.36, 0.95, 0.38), d = new THREE.Vector3(-0.85, 0.5, 0).normalize(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 0, 1), d);
    acc.add('interior', new THREE.TorusGeometry(0.17, 0.016, lite ? 4 : 6, lite ? 10 : 16).applyQuaternion(q).translate(c.x, c.y, c.z), 'rubber');
    acc.add('interior', cyl([0.62, 0.84, 0.38], [c.x, c.y, c.z], 0.02, sg2), 'plastic'); }
  acc.add('interior', cyl([0.16, 0.78, 0.0], [0.10, 0.98, 0.0], 0.011, 4), 'steel'); acc.add('interior', new THREE.SphereGeometry(0.028, 6, 4).translate(0.10, 0.99, 0.0), 'plastic');
  // ---- glass: side windows (leaning), rear window (the windscreen is with the body)
  both(acc, 'glass', lean(sheet(lite ? WIN : WINQ(0.018), GW - 0.014)), 'glass');
  acc.add('glass', sheet([[-0.50, 0.88], [0.50, 0.88], [0.44, 1.12], [-0.44, 1.12]], 0).rotateY(-Math.PI / 2).translate(-0.535, 0, 0), 'glass');

  // everything the renderer reads is in the CHASSIS frame (body frame + LIFT)
  return { acc, heads: heads.map(up), tails: tails.map(up), shocks: SHOCKS.map(up), lift: LIFT,
    drive: { tc: up([-0.27, -0.07, 0.16]), tcF: up([0.35, -0.09, 0.16]) },
    // suspension pieces sized for this rig (kit suspTube / suspDiff / suspCoil, posed by the renderer): offset diffs with a real
    // housing, long-travel coil-overs, link arms from the frame brackets
    susp: { color: '#3e4043', axleR: 0.07, diffR: 0.17, pinion: 0.12, diffZ: 0.16, coilR: 0.08, wire: 0.015, turns: 9, damperR: 0.032, linkR: 0.035, shaftR: 0.04, links: LINKS.map(up) },
    smoke: { x: smoke[0][0], y: r3(smoke[0][1] + LIFT), z: smoke[0][2], xFar: smoke[1][0], yFar: r3(smoke[1][1] + LIFT), twin: true },
    attach: { bumperF: up([2.26, 0.40, 0]), bumperR: up([-2.21, 0.30, 0]), skid: up([0.08, -0.18, 0]), sliders: up([0.2, 0.05, BW - 0.02]), lightBar: up([0.24, ROOF, 0]), lightsF: up([2.20, hy, 0.62]),
      snorkel: up([0.80, 0.83, 0.84]), cage: [[-0.62, 0.78, 0.84], [-2.1, 0.76, 0.88], [0.25, ROOF, 0.6], [-0.45, ROOF, 0.6]].map(up), winch: [wmP[0], wmP[1], 0], antenna: up([-0.62, 1.02, 0.78]),
      exhaust: up(smoke[0]) } };
}

const geoKey = (shape, o) => 'truggy|' + JSON.stringify([shape.winchMount || null, !!o.lite, !!o.tex, o.paint || '']);
/** Generator: builds (or finds) the Truggy part geometry one section per step. */
export function* truggySteps(shape, opts = {}) { return yield* geometrySteps(geoKey(shape, opts), () => truggyAccSteps(shape, opts)); }
/** Build the Truggy body. opts as buildGoat. Returns { group, parts, setPart, tris, materials, heads, tails, attach, shocks, drive, susp, lift, smoke }. */
export function buildTruggy(shape, opts = {}) {
  const r = drain(truggySteps(shape, opts)), G = assemble(r.acc, opts.tex || null, { ...opts, name: 'truggy', off: TRUGGY_OFF }, !!opts.lite);
  G.heads = r.heads; G.tails = r.tails; G.attach = r.attach; G.shocks = r.shocks; G.drive = r.drive; G.susp = r.susp; G.lift = r.lift; G.smoke = r.smoke; return G;
}

// ---- atlas paint (body frame): old muted red, dead flat, chalky (pink) oxidation on the bonnet / roof / shoulders, panel tones,
// seams (doors, bonnet, cowl vents), the ghost of a removed number panel on the door (decal slot), rust low + on the arch lips + the cut cab edge, edge wear;
// graded grime: a dust band along the side, a film heavier toward the sills, a fan thrown up and back by each front tyre, the
// cab's back wall caked by the rear tyres ----
const TINT = 'rgb(212,186,174)', WASH = 'rgba(104,88,78,0.3)', CHALK = [146, 100, 92];   // paint multiply over the kit's muted base, a grey-brown wash over it; the bleached paint tone
function* paintTruggy(C, H, R, paintHex, mres, M) {
  const K = atlasPainter(C, H, R, paintHex, TGL), { rnd, rr, grey, P, clipTo, seam, streak, path, blot, sm } = K, Ls = TGL.side, Lt = TGL.top, Lf = TGL.endF, Lb = TGL.endB;
  yield* K.bases(); K.clean();
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(C, L); C.globalCompositeOperation = 'multiply'; C.fillStyle = TINT; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]);
    C.globalCompositeOperation = 'source-over'; C.fillStyle = WASH; C.fillRect(L.r[0], L.r[1], L.r[2] - L.r[0], L.r[3] - L.r[1]); C.restore(); }   // greyed: oxide red, never a clean saturated one
  // panel tones (a door from another car a shade darker, the front fender a touch browner) + dead flat old paint (no sheen)
  const tone = (L, pts, st) => { path(C, L, pts, true); C.fillStyle = st; C.fill(); };
  tone(Ls, [[-0.47, 0.07], [0.77, 0.07], [0.77, 0.80], [-0.47, 0.78]], 'rgba(60,14,12,0.10)'); tone(Ls, [[0.77, 0.05], [2.23, 0.05], [2.23, 0.84], [0.77, 0.84]], 'rgba(120,60,30,0.05)');
  for (const L of [Ls, Lt, Lf, Lb]) { clipTo(R, L); const w = L.r[2] - L.r[0], hh = L.r[3] - L.r[1]; R.fillStyle = grey(206); R.fillRect(L.r[0], L.r[1], w, hh);
    for (let i = 0; i < w * hh / 700; i++) blot(R, L.r[0] + rnd() * w, L.r[1] + rnd() * hh, rr(10, 50), rnd() < 0.5 ? 'rgba(186,186,186,A)' : 'rgba(236,236,236,A)', rr(0.08, 0.2)); R.restore(); }
  yield;
  // masks: rust along the sills, the arch lip, the door bottom, the cut edge behind the door, the chin; top dust; wear on the
  // edges (arch lip, door edges, belt, bonnet front + scoop, roof edge, handle)
  const archLine = (A, d) => A.map(([x, y]) => { const dx = x - ARCH[0], dy = y - ARCH[1], l = Math.hypot(dx, dy); return [x + dx / l * d, y + dy / l * d]; });
  const AFm = arch(...ARCH, 14);
  yield* K.masks([
    [Ls, T => {
      T.band(0, 0.03, 0.32, 0.4, 0); T.line(0, archLine(AFm, 0.07), 0.05, 0.4); T.spot(0, -0.50, 0.14, 0.16, 0.6); T.spot(0, 0.72, 0.12, 0.12, 0.5); T.spot(0, 2.1, 0.26, 0.12, 0.45); T.soft(0, [[-0.53, 0.1], [-0.53, 0.76]], 0.05, 0.4);
      T.line(2, archLine(AFm, 0.05), 0.014, 0.45); T.soft(2, [[0.77, 0.07], [0.77, 0.80]], 0.035, 0.55); T.soft(2, [[-0.47, 0.07], [-0.47, 0.78]], 0.03, 0.5); T.soft(2, [[-0.5, 0.775], [0.76, 0.80]], 0.03, 0.5);
      T.line(2, HOOD.map(([x, y]) => [x, y - 0.012]), 0.025, 0.45); T.spot(2, -0.26, 0.66, 0.09, 0.55); T.soft(2, [[0.27, 1.21], [-0.5, 1.21]], 0.03, 0.4); T.soft(2, [[AX - 0.03, 0.84], [RX - 0.02, 1.17]], 0.03, 0.4);
      T.soft(2, [[2.2, 0.46], [2.2, 0.67]], 0.03, 0.4);
    }],
    [Lt, T => { T.fill(1, 0.1); T.spot(0, -0.1, 0.25, 0.32, 0.5, 2.2); T.spot(0, -0.3, -0.45, 0.16, 0.45, 1.5); T.spot(0, 1.5, -0.5, 0.22, 0.45, 2); T.spot(0, 1.95, 0.35, 0.16, 0.4, 1.5); T.soft(0, [[-0.5, -0.6], [0.25, -0.6]], 0.08, 0.35); T.soft(0, [[-0.5, 0.6], [0.25, 0.6]], 0.08, 0.35); for (const s of [-1, 1]) { T.line(2, [[0.84, s * 0.74], [2.18, s * 0.74]], 0.025, 0.4); T.line(2, [[0.84, s * (BW - 0.03)], [2.2, s * (BW - 0.03)]], 0.035, 0.45); T.line(2, [[-0.5, s * GR], [0.3, s * GR]], 0.03, 0.4); }
      T.line(2, [[2.19, -0.9], [2.19, 0.9]], 0.03, 0.5); T.soft(2, [[1.06, -0.24], [1.74, -0.24], [1.74, 0.24], [1.06, 0.24]], 0.03, 0.5); }],
    [Lf, T => { T.band(0, 0.12, 0.34, 0.45, 0); T.line(2, [[-0.9, 0.66], [0.9, 0.66]], 0.02, 0.4); }],
    [Lb, T => { T.band(0, 0.05, 0.4, 0.55, 0); for (const s of [-1, 1]) T.spot(0, s * 0.85, 0.3, 0.14, 0.5); T.line(2, [[-0.86, 0.775], [0.86, 0.775]], 0.03, 0.5); }],
  ], mres, M);
  // chalky oxidation (kit chalk()): the bonnet, the roof and the shoulders bleached pink-grey and matte, graded down the sides
  yield* K.chalk(Lt, () => 0.55, CHALK, mres);
  yield* K.chalk(Ls, (a, b) => (b > 0.82 ? 0.3 + 0.25 * sm(0.9, 1.22, b) : 0.06 + 0.4 * sm(0.15, 0.8, b) * sm(0.15, 0.8, b)), CHALK, mres);
  yield* K.chalk(Lb, (a, b) => 0.15 + 0.35 * sm(0.3, 1.1, b), CHALK, mres); yield* K.chalk(Lf, (a, b) => 0.15 + 0.3 * sm(0.3, 0.7, b), CHALK, mres);
  yield;
  // side: door gaps, sill line, fender / nose seam, handle recess; a blank number panel on the door (customisation slot)
  for (const [pts, cl, w] of [[[[0.77, 0.06], [0.77, 0.80]], false, 2.2], [[[-0.47, 0.06], [-0.47, 0.775]], false, 2.0], [[[-0.47, 0.13], [0.77, 0.13]], false, 1.4], [[[2.0, 0.24], [2.03, 0.70]], false, 1.2],
    [[[-0.55, 0.775], [0.74, 0.795]], false, 1.0], [[[-0.47, 0.52], [2.1, 0.52]], false, 0.8]]) seam(Ls, pts, cl, w);   // + a pressed crease along the side
  K.roundel(Ls, 0.10, 0.42, 0.15);                                                                      // worn off-white number roundel (kit, as the Buggy's)
  // top: bonnet gaps, the cowl vent slots, a roof seam; ends: the bonnet's front gap
  for (const s of [-1, 1]) { seam(Lt, [[0.84, s * 0.74], [2.185, s * 0.74]], false, 1.6); if (s > 0) seam(Lt, [[0.84, -0.74], [0.84, 0.74]], false, 1.6); }
  for (let i = 0; i < 9; i++) for (const s of [-1, 1]) { const z = s * (0.14 + i * 0.055); seam(Lt, [[0.775, z], [0.815, z]], false, 1.5); }
  seam(Lf, [[-0.74, 0.672], [0.74, 0.672]], false, 1.2);
  for (let i = 0; i < 4; i++) streak(Ls, rr(-0.4, 2.0), rr(0.5, 0.78), rr(0.05, 0.12), rr(1, 1.6));                    // rust weeping from the belt / fender line
  yield;
  // graded grime (kit grime()): a pale dust band along the mid side (the ref), a film heavier toward the sills, a long fan thrown
  // up and back by each front tyre; the cab's back wall takes what the rear tyres throw forward and up
  const fan = (a, b) => { const dx = 1.5 - a, dy = b - HUB, r = Math.hypot(dx, dy), an = Math.atan2(dy, dx);   // an: 0 straight back, pi / 2 up
    const g = (0.9 * Math.exp(-(((an - 0.95) / 0.42) ** 2)) + 0.3 * Math.exp(-(((an - 2.2) / 0.3) ** 2))) * Math.exp(-Math.max(0, r - 0.7) / 0.5) * sm(0.5, 0.72, r);
    return [g, [-dx / r, dy / r]]; };
  const low = b => Math.pow(sm(0.60, 0.04, b), 1.6), band = b => 0.2 * Math.exp(-(((b - 0.47) / 0.11) ** 2));
  yield* K.grime(Ls, (a, b) => Math.min(1, 0.7 * low(b) + fan(a, b)[0] + band(b) + 0.05), (a, b) => { const f = fan(a, b); return f[0] > 0.25 ? f[1] : [1, 0]; }, mres);
  yield* K.grime(Lb, (a, b) => Math.min(1, 0.75 * low(b) + 0.55 * sm(0.3, 0.9, Math.abs(a)) * sm(0.95, 0.2, b) + 0.08), () => [0, 1], mres);
  yield* K.grime(Lf, (a, b) => Math.min(1, 0.6 * sm(0.5, 0.1, b) + 0.05), () => [0, 1], mres);
  yield* K.grime(Lt, (a, b) => (a < 0.84 ? 0.1 : 0.16), () => [1, 0], mres);
}
/** Generator: paints (or finds) the Truggy atlas; masks: + the wear / rust / dirt mask atlas (tools). */
export function* truggyTextureSteps(S, paintHex, shape, masks = false) { return yield* textureSteps('truggy', S, paintHex, (C, H, R, mres, M) => paintTruggy(C, H, R, paintHex, mres, M), masks); }
export const truggyTextures = (S, paintHex, shape, masks = false) => drain(truggyTextureSteps(S, paintHex, shape, masks));

/** Model descriptor (gl-rigs.js registry). */
export const TRUGGY = { name: 'truggy', parts: TRUGGY_PARTS, accessories: TRUGGY_ACCESSORIES, off: TRUGGY_OFF, art: TRUGGY_ART, paint: '#c3262a', build: buildTruggy, steps: truggySteps, textures: truggyTextures, textureSteps: truggyTextureSteps };
