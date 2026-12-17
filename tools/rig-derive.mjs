// tools/rig-derive.mjs — step 7 "art leads, physics follows": rig geometry + a few identity inputs -> the tuning block and the
// numbers that describe how the rig drives. A new body model = edit the geometry / mass budget, run this, run the tests.
//   node tools/rig-derive.mjs [ids]            report per rig: current block | derived from tools/rig-identity.json (if present)
//   node tools/rig-derive.mjs --current [ids]  current block only
//   node tools/rig-derive.mjs --json <id>      print the derived tuning block (JSON)
//   node tools/rig-derive.mjs --md             identity table (markdown) for docs/rigs.md
//   node tools/rig-derive.mjs --write <ids>    write the derived block into the truck JSON (`model: 7`, `identity`, `tuning`)
//   node tools/rig-derive.mjs --check          exit 1 when a model-7 truck's block is not what its identity derives (data drift)
// Geometry read from the truck JSON: axle mounts (wheelbase), travel, tyre radius / width, track, chassis shapes + collide
// (clearance, approach / departure / breakover, roof), intakeY. Identity inputs (docs/rigs.md "Identity inputs"): unsprung + wheel
// mass, ride Hz, sag share, damping ratios bump / rebound, tyre squat at road pressure, anti-roll bars, engine inertia, Low caps,
// diffs, intake. Optional `art` (measured on the model) and `budget` (sprung component masses at art positions -> mass, CoM, pitch
// inertia). Formulas: fundamentals S1 k = 2 m g / T, S2 zeta = c / 2 sqrt(k m), W1 / W2 / W3, D3 I·ratio², D4 0.5 m r².
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveRig } from '../engine/rig.js';
import { TUNING } from '../engine/tuning.js';
import { gearsFor, crankDrag } from '../engine/vehicle.js';
import { rigReport } from './rig-tuning.mjs';

const ROOT = new URL('../', import.meta.url), G = 9.81, DEG = 180 / Math.PI, TAU = 2 * Math.PI, KMH = 3.6;
const rd = rel => JSON.parse(readFileSync(new URL(rel, ROOT), 'utf8'));
const f = (v, d = 2) => Number.isFinite(+v) ? (+v).toFixed(d) : '–';
export const LOWS = ['L-', 'L', 'L+'], EFF_LOW = 0.94, SKIN = 0.01;   // SKIN: planck's contact skin on ground edges (2 x linearSlop): a tyre rides that much higher than R - squat   // transfer-case low stage on top of the rig's driveline efficiency

/** Tyre vertical rate N/m from size + pressure (Rhyne 2005 fit; rim = 47 % of the diameter): the real-tyre reference. */
export function rhyne(R, W, kPa, rim = 0.47) {
  const SN = W * 1000, DR = 2 * R * 1000 * rim, AR = (2 * R * 1000 - DR) / 2 / SN * 100;
  return (0.00028 * kPa * Math.sqrt((-0.004 * AR + 1.03) * SN * (SN * AR / 50 + DR)) + 3.45) * G * 1000;
}
/** Tyre spring share left at a pressure (road = 1): the pressure term scales, the carcass term (10 % at road) stays. */
export const airStiff = (psi, road = TUNING.air.psi[0], carcass = 0.1) => (1 - carcass) * psi / road + carcass;

function torqueAt(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) if (rpm <= curve[i][0]) { const a = curve[i - 1], b = curve[i]; return a[1] + (b[1] - a[1]) * (rpm - a[0]) / (b[0] - a[0]); }
  return curve.at(-1)[1];
}

/** Sprung mass, CoM and pitch inertia of a component budget [{name, kg, x, y, w?, h?}] (chassis coords; w / h = box size). */
export function budgetMass(B) {
  let m = 0, sx = 0, sy = 0, I = 0;
  for (const p of B) { m += p.kg; sx += p.kg * p.x; sy += p.kg * p.y; }
  const cx = sx / m, cy = sy / m;
  for (const p of B) I += p.kg * ((p.x - cx) ** 2 + (p.y - cy) ** 2 + ((p.w || 0) ** 2 + (p.h || 0) ** 2) / 12);
  return { mass: m, com: [cx, cy], inertia: I };
}

/** Tuning block derived from the resolved truck config + identity inputs `id` (missing input = the rig's current number). */
export function deriveBlock(cfg, id = {}) {
  const c = cfg.chassis, t0 = cfg.tuning, R = cfg.wheels.radius, xs = cfg.axles.map(a => a.mount[0]), L = xs[0] - xs[1];
  const s0 = cfg.axles.map(a => a.suspension), art = id.art || {}, ride = id.ride || {}, two = (v, d) => Array.isArray(v) ? v : [v ?? d[0], v ?? d[1]];
  const mu0 = s0.map(s => s.unsprungMass), mu = two(id.mass?.unsprung, mu0), Mtot = c.mass + 2 * (mu0[0] + mu0[1]);
  const sag = two(ride.sag, s0.map(s => s.sag)).map((q, i) => art.hubY != null ? (art.hubY - cfg.axles[i].mount[1]) / s0[i].travel : q);
  const hub = i => [xs[i], cfg.axles[i].mount[1] + sag[i] * s0[i].travel], hub0 = i => [xs[i], cfg.axles[i].mount[1] + s0[i].sag * s0[i].travel];
  // sprung mass / CoM / pitch inertia: from the art mass budget, else the rig's whole CoM (chassis coords, static pose) and total
  // mass stay as specified and the sprung part is what is left once the unsprung corners weigh what they really do
  let ch;
  if (id.budget) ch = budgetMass(id.budget);
  else {
    const ms = Mtot - 2 * (mu[0] + mu[1]), C = [0, 1].map(k => (c.mass * c.com[k] + 2 * mu0[0] * hub0(0)[k] + 2 * mu0[1] * hub0(1)[k]) / Mtot);
    ch = { mass: ms, com: [0, 1].map(k => (Mtot * C[k] - 2 * mu[0] * hub(0)[k] - 2 * mu[1] * hub(1)[k]) / ms), inertia: c.inertia * ms / c.mass };
  }
  const mC = [ch.mass * (ch.com[0] - xs[1]) / L / 2, ch.mass * (xs[0] - ch.com[0]) / L / 2];
  const hz = two(ride.hz, [0, 0]), zeta = ride.zeta, tz = id.tyre?.zeta ?? TUNING.suspension.tireZeta, arb = two(id.arb, [0, 0]), squat = id.tyre?.squat;
  const axles = s0.map((s, i) => {
    if (!ride.hz && !ride.sag && !zeta && !id.mass && !id.budget && !squat && !art.hubY) return { ...s, arb: s.arb ?? 0 };   // nothing asked: the block as it is
    const T = s.travel, p = ride.prog ?? s.progression, q = sag[i], x = q * T, shape = x + p / 3 * x * q * q, m = mC[i];
    let ks = m * (TAU * (hz[i] || Math.sqrt(s.stiffness * (1 + s.progression * s.sag * s.sag) / (c.mass * (i ? xs[0] - c.com[0] : c.com[0] - xs[1]) / L / 2)) / TAU)) ** 2;
    let k0 = ks / (1 + p * q * q), F0 = m * G - k0 * shape, note = '';
    if (F0 < 0) { k0 = m * G / shape; F0 = 0; ks = k0 * (1 + p * q * q); note = 'no preload left: Hz raised to hold the sag'; }
    const cc = 2 * Math.sqrt(ks * m), zb = zeta ? zeta[0] : s.damping / (2 * Math.sqrt(s.stiffness * m)), zr = zeta ? zeta[1] : s.reboundDamping / (2 * Math.sqrt(s.stiffness * m));
    const at = ride.stopAt ?? 1 - s.bumpStopLength / T, kb = (ride.stopK ?? s.bumpStopStiffness / s.stiffness) * k0;
    const kt = squat ? (m + mu[i]) * G / squat : s.tyreStiffness;
    return { travel: T, sag: q, stiffness: k0, progression: p, preload: F0, damping: zb * cc, reboundDamping: zr * cc, digressV: s.digressV, digress: s.digress,
      bumpStopStiffness: kb, bumpStopLength: T * (1 - at), unsprungMass: mu[i], tyreStiffness: kt, tyreDamping: 2 * tz * Math.sqrt(kt * mu[i]), arb: arb[i] * ks / 2, ...(id.arbDisc && id.arbDisc[i] ? { arbDisc: true } : {}), ...(note ? { note } : {}) };
  });
  const e = cfg.engine, d = cfg.drivetrain, Gs = gearsFor(d), w = e.redlineRpm * Math.PI / 30;
  const caps = { ...Object.fromEntries(LOWS.map(k => [k, Gs[k].vCapKmh])), ...(id.caps || {}) };
  const wm = id.mass?.wheel, wk = id.mass?.wheelK ?? 0.65, A = TUNING.air;
  return {
    chassis: { mass: ch.mass, inertia: ch.inertia, com: ch.com, track: art.track ?? c.track ?? cfg.track, intakeY: id.intake ?? cfg.intakeY ?? null },
    tyre: { ...t0.tyre, ...(id.tyre?.range ? { maxDefl: id.tyre.range * R } : {}), inertia: wm ? wk * wm * R * R : t0.tyre.inertia, ...(wm ? { mass: wm } : {}) },   // range: soft range of the carcass as a share of the radius (the rim past it)
    axles, engine: { inertia: id.engine?.inertia ?? e.inertia },
    drivetrain: { highRatio: d.highRatio, efficiency: d.efficiency, lowEfficiency: EFF_LOW, caps, diff: id.diff || { front: 'open', rear: 'open' } },
    // tyre spring by pressure: the crawl set's compliance = 1 / stiffness share at the crawl pressure (the blend runs on deflection)
    // (`roll` 1: the deeper footprint of the softer carcass IS the smaller rolling radius; no extra gearing term)
    air: { mul: { stiff: 1, roll: 1, comp: 1 / airStiff(A.psi[A.psi.length - 1], A.psi[0], id.tyre?.carcass ?? 0.1) } },
  };
}

/** Outline points of every chassis part, sampled ~5 cm along each edge (overhang / belly angles need more than the vertices). */
const boxPts = cfg => [...cfg.chassis.shapes, ...(cfg.chassis.collide || [])].flatMap(s => s.points.flatMap((a, i) => {
  const b = s.points[(i + 1) % s.points.length], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.05));
  return Array.from({ length: n }, (_, k) => [a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]);
}));
/** Angle (deg) of the line from body point p down to the tyre (centre cx, on the ground): 0 = ground line. dir +1 = p ahead. */
const tangent = (p, cx, R, oy, dir) => { const dx = dir * (p[0] - cx), dy = oy + p[1] - R, d = Math.hypot(dx, dy); return d <= R || dx <= 0 ? 90 : (Math.atan2(dy, dx) + Math.asin(R / d)) * DEG; };

/** Every number of the report for a raw truck JSON with tuning block `blk` (derived or current). */
export function describe(raw, blk, cfg0, legacy = false) {
  const cfg = resolveRig({ ...JSON.parse(JSON.stringify(raw)), tuning: { ...cfg0.tuning, chassis: { ...blk.chassis }, tyre: blk.tyre, axles: blk.axles, engine: { inertia: blk.engine.inertia } }, _rig: undefined });
  const r = rigReport(cfg), R = cfg.wheels.radius, e = cfg0.engine, W = r.M * G, xs = cfg.axles.map(a => a.mount[0]), b = r.comX - xs[1], h = r.comY + SKIN;
  const ax = blk.axles.map((s, i) => {
    const A = r.axles[i], T = s.travel, m = A.mC, F = x => s.preload + s.stiffness * (x + s.progression / 3 * x * x * x / (T * T)) + s.bumpStopStiffness * Math.max(0, x - (T - s.bumpStopLength));
    const xs0 = A.sag * T, ks = s.stiffness * (1 + s.progression * A.sag * A.sag), om = Math.sqrt(ks / m), cc = 2 * Math.sqrt(ks * m), zb = s.damping / cc, zr = s.reboundDamping / cc, z = (zb + zr) / 2;
    const E = x1 => { let a = 0; const n = 200; for (let k = 0; k < n; k++) { const x = xs0 + (x1 - xs0) * (k + 0.5) / n; a += (F(x) - m * G) * (x1 - xs0) / n; } return a / (m * G); };
    const A0 = Math.min(Math.sqrt(2 * G * 0.5) / om, T - xs0);
    return { m, mu: s.unsprungMass, hz: om / TAU, hzS1: Math.sqrt(2 * G / T) / TAU, kS1: 2 * m * G / T, ks, sag: A.sag, sagMm: xs0 * 1000, up: (T - xs0) * 1000, zb, zr,
      settle: Math.log(A0 / 0.01) / (z * om), preload: s.preload / (m * G), squat: A.defl * 1000, hop: Math.sqrt((s.tyreStiffness + ks) / s.unsprungMass) / TAU,
      rhyne: rhyne(R, cfg.wheels.width, TUNING.air.psi[0] * 6.895), kt: s.tyreStiffness, dropStop: E(T - s.bumpStopLength), dropFull: E(T), stopF: s.bumpStopStiffness * s.bumpStopLength / (m * G), arb: s.arb || 0 };
  });
  // ride pose (chassis origin height), body geometry against the ground
  const oy = ax.reduce((a, A, i) => a + (R + SKIN - A.squat / 1000 - (cfg.axles[i].mount[1] + A.sag * blk.axles[i].travel)) / 2, 0), P = boxPts(cfg);
  const fr = P.filter(p => p[0] > xs[0]), re = P.filter(p => p[0] < xs[1]), mid = P.filter(p => p[0] < xs[0] - R && p[0] > xs[1] + R);
  const geo = { clear: oy + Math.min(...P.map(p => p[1])), approach: Math.min(...fr.map(p => tangent(p, xs[0], R, oy, 1))), depart: Math.min(...re.map(p => tangent(p, xs[1], R, oy, -1))),
    breakover: Math.min(...mid.map(p => tangent(p, xs[0], R, oy, -1) + tangent(p, xs[1], R, oy, 1))), roof: oy + Math.max(...P.map(p => p[1])), wade: blk.chassis.intakeY != null ? oy + blk.chassis.intakeY : null, oy };
  // drivetrain: one ratio per gear (speed AND torque), engine inertia at the wheels, spin-up / run-on
  const d = cfg0.drivetrain, Gs = gearsFor(d), wRed = e.redlineRpm * Math.PI / 30, ratios = { H: Math.max(d.highRatio, wRed * R / (Gs.H.vCapKmh / KMH)) };
  for (const k of LOWS) ratios[k] = wRed * R / (blk.drivetrain.caps[k] / KMH);
  const Iw = 4 * blk.tyre.inertia, Irig = r.M * R * R + Iw, Tmax = Math.max(...e.torqueCurve.map(p => p[1])), fd = TUNING.flywheel.drag;
  const gears = ['H', ...LOWS.slice().reverse()].map(k => {
    const ratio = ratios[k], low = k !== 'H', eff = legacy ? Gs[k].torque * d.highRatio * d.efficiency * (d.highTorque ?? 1) * (low ? d.torqueScale ?? 1 : 1) / ratio : d.efficiency * (low ? EFF_LOW : 1);
    const Ie = blk.engine.inertia * ratio * ratio, cap = e.redlineRpm * Math.PI / 30 / ratio * R * KMH;
    let tUp = 0, tDn = 0, xDn = 0; const n = 400, w0 = e.idleRpm * Math.PI / 30, w1 = e.redlineRpm * Math.PI / 30;
    for (let i = 0; i < n; i++) {
      const w = w0 + (w1 - w0) * (i + 0.5) / n, rpm = w * 30 / Math.PI, dw = (w1 - w0) / n;
      tUp += dw * (blk.engine.inertia + Iw / (ratio * ratio)) / Math.max(1, torqueAt(e.torqueCurve, rpm) - crankDrag(e, rpm, 1));   // floored, tyres loose (free spin-up)
      const dt = dw * (blk.engine.inertia + Irig / (ratio * ratio)) / (fd * crankDrag(e, rpm, 0)); tDn += dt; xDn += dt * w / ratio * R;   // gas off, hooked, no brake
    }
    const pull = s => r.M * G * Math.sin(s / DEG) * R / ratio, hold = s => { const x = (pull(s) / fd - (e.friction ?? 25)) / (e.compression ?? 50); return Math.max(e.idleRpm, x * e.redlineRpm) * Math.PI / 30 / ratio * R * KMH; };
    return { k, ratio, cap, eff, thrust: Tmax * ratio * eff / R / W, Ie, share: Ie / (Ie + Irig), creep: e.idleRpm / e.redlineRpm * cap, tUp, tDn, xDn, d20: hold(20), d35: hold(35) };
  });
  return { M: r.M, ms: blk.chassis.mass, unsprung: 1 - blk.chassis.mass / r.M, L: r.L, track: cfg.track, R, comX: r.comX, h, split: r.split, I: blk.chassis.inertia, flipBack: r.flipBack, flipRigid: r.flipRigid, flipFwd: r.flipFwd, tipSide: r.tipSide,
    lift30: Math.cos(30 / DEG) * b / h - Math.sin(30 / DEG), lift45: Math.cos(45 / DEG) * b / h - Math.sin(45 / DEG), xfer: h / r.L, ax, geo, gears, Iw: blk.tyre.inertia, disc: 0.5 * (blk.tyre.mass ?? ax[0].mu) * R * R,
    pw: Math.max(...e.torqueCurve.map(p => p[0] * Math.PI / 30 * p[1])) / r.M, diff: blk.drivetrain.diff, Ie: blk.engine.inertia };
}

/** Art-vs-physics gaps [{what, art, phys, gap}] of a rig with an `art` block. */
export function artGaps(cfg, id, D) {
  const a = id.art; if (!a) return null;
  const out = [], add = (what, art, phys, tol, unit = 'm') => { if (art != null) out.push({ what, art, phys, gap: art - phys, ok: Math.abs(art - phys) <= tol, unit }); };
  add('wheelbase', a.wheelbase, D.L, 0.02); add('track', a.track, cfg.track, 0.02); add('tyre radius', a.tyreRadius, D.R, 0.01);
  add('static hub y', a.hubY, cfg.axles[0].mount[1] + cfg.axles[0].suspension.sag * cfg.axles[0].suspension.travel, 0.01);
  add('hub y at full bump (arch)', a.bumpY, cfg.axles[0].mount[1] + cfg.axles[0].suspension.travel, 0.02);
  add('roof y', a.roofY, Math.max(...cfg.chassis.shapes.flatMap(s => s.points).map(p => p[1])), 0.02);
  add('top y (rack)', a.topY, Math.max(...boxPts(cfg).map(p => p[1])), 0.02);
  add('intake y', a.intakeY, cfg.intakeY ?? Math.max(...cfg.chassis.shapes.flatMap(s => s.points).map(p => p[1])), 0.05);
  if (id.budget) { const b = budgetMass(id.budget); add('sprung CoM x', b.com[0], cfg.chassis.com[0], 0.05); add('sprung CoM y', b.com[1], cfg.chassis.com[1], 0.05); add('pitch inertia', b.inertia, cfg.chassis.inertia, 200, 'kg·m²'); }
  return out;
}

/** Deep equality, numbers within 1e-9 relative (a block read back and derived again differs in the last bits). */
export function same(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return a === b;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => same(a[k], b[k]));
}

/** JSON, 2-space, with leaf arrays / objects on one line (the truck files' style). */
function pretty(o) {
  let t = JSON.stringify(o, null, 2), prev;
  const one = m => { const x = m.replace(/\s*\n\s*/g, ' '); return x.length <= 170 ? x.replace(/\[ /g, '[').replace(/ \]/g, ']') : m; };
  for (let i = 0; i < 3 && t !== prev; i++) { prev = t; t = t.replace(/\{[^{}\[\]]*\}|\[[^{}\[\]]*\]/g, one); t = i ? t.replace(/\[(?:[^{}\[\]]|\[[^{}\[\]]*\]|\{[^{}\[\]]*\})*\]|\{(?:[^{}\[\]]|\[[^{}\[\]]*\])*\}/g, one) : t; }
  return t;
}

/** Model-7 trucks whose tuning block is not what their identity derives (data drift): ids, [] = clean. */
export function drift() {
  return rd('content.json').vehicles.filter(v => { const raw = rd(v.file); return (raw.model | 0) >= 7 && !same(JSON.parse(JSON.stringify(deriveBlock(resolveRig(rd(v.file)), raw.identity || {}))), raw.tuning); }).map(v => v.id);
}
/** The report numbers of a truck id as it is in its JSON (describe). */
export function reportOf(id) {
  const v = rd('content.json').vehicles.find(q => q.id === id), raw = rd(v.file), cfg = resolveRig(rd(v.file)), m7 = (raw.model | 0) >= 7;
  return describe(raw, m7 ? raw.tuning : deriveBlock(cfg), cfg, !m7);
}

function print(name, D, tag) {
  const g = D.geo, L = D.gears.at(-1);
  console.log(`  [${tag}] ${f(D.M, 0)} kg (unsprung ${f(D.unsprung * 100, 0)} %)  CoM h ${f(D.h)} x ${f(D.split * 100, 0)} % front  flip back ${f(D.flipBack, 1)}° fwd ${f(D.flipFwd, 1)}° side ${f(D.tipSide, 1)}°  front lifts at ${f(D.lift30)} g on 30°, ${f(D.lift45)} g on 45°  transfer ${f(D.xfer * 100, 0)} % of thrust`);
  D.ax.forEach((a, i) => console.log(`    ${i ? 'rear ' : 'front'} ${f(a.m, 0)} + ${f(a.mu, 0)} kg  ${f(a.hz)} Hz (S1 ${f(a.hzS1)})  k ${f(a.ks / 1000, 1)} kN/m (S1 ${f(a.kS1 / 1000, 1)})  sag ${f(a.sagMm, 0)} mm = ${f(a.sag * 100, 0)} %  up ${f(a.up, 0)} mm  preload ${f(a.preload * 100, 0)} %  zeta ${f(a.zb)} / ${f(a.zr)}  settle ~${f(a.settle)} s  tyre squat ${f(a.squat, 0)} mm (${f(a.kt / 1000, 0)} kN/m, real radial ${f(a.rhyne / 1000, 0)})  hop ${f(a.hop, 1)} Hz  drop to stop ${f(a.dropStop)} m, to metal ${f(a.dropFull)} m  arb ${f(a.arb / 1000, 1)} kN/m`));
  console.log(`    body: clearance ${f(g.clear)} m  approach ${f(g.approach, 0)}° departure ${f(g.depart, 0)}° breakover ${f(g.breakover, 0)}°  roof ${f(g.roof)} m  intake ${g.wade == null ? 'roof (not set)' : f(g.wade) + ' m'}  wheel I ${f(D.Iw, 1)} (disc ${f(D.disc, 1)})  engine I ${f(D.Ie)}  ${f(D.pw, 0)} W/kg  diffs ${D.diff.front} / ${D.diff.rear}${D.diff.lsd ? ' (lsd ' + D.diff.lsd + ')' : ''}`);
  for (const x of D.gears) console.log(`    ${x.k.padEnd(2)} ${f(x.ratio, 0).padStart(4)}:1  cap ${f(x.cap, 1).padStart(5)} km/h  eff ${f(x.eff * 100, 0)} %  thrust ${f(x.thrust, 1)} g  engine = ${f(x.share * 100, 0)} % of the inertia` + (x.k === 'H' ? '  (converter: no lock-up carry)' : `  idle ${f(x.creep, 1)} km/h  free spin-up ${f(x.tUp)} s  lift-off run-on ${f(x.tDn)} s / ${f(x.xDn)} m  holds a 20° / 35° descent at ${f(x.d20, 1)} / ${f(x.d35, 1)} km/h`));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2), flag = k => args.includes(k), ids = args.filter(a => !a.startsWith('--'));
  let ID = {}; try { ID = rd('tools/rig-identity.json'); } catch { /* none: current blocks only */ }
  const man = rd('content.json').vehicles.filter(v => !ids.length || ids.includes(v.id)), rows = [];
  for (const v of man) {
    const raw = rd(v.file), cfg = resolveRig(rd(v.file)), m7 = (raw.model | 0) >= 7, id = raw.identity || ID[v.id] || {}, has = !!(raw.identity || ID[v.id]);
    if (flag('--json')) { console.log(JSON.stringify(deriveBlock(cfg, id), null, 1)); continue; }
    if (flag('--check')) { if (m7) { if (!same(JSON.parse(JSON.stringify(deriveBlock(cfg, id))), raw.tuning)) { console.log(`${v.id}: tuning block != derived from its identity (run --write ${v.id})`); process.exitCode = 1; } } continue; }
    if (flag('--write')) {
      if (!ids.includes(v.id)) continue;
      raw.model = 7; raw.identity = id; raw.tuning = deriveBlock(cfg, id); delete raw.intakeY;
      if (raw.identity.sound) raw.sound = { ...(raw.sound || {}), ...raw.identity.sound };
      writeFileSync(new URL(v.file, ROOT), pretty(raw) + '\n'); console.log('wrote', v.file); continue;
    }
    const cur = describe(raw, m7 ? raw.tuning : deriveBlock(cfg), cfg, !m7);
    const neu = flag('--current') || !has || m7 ? null : describe(raw, deriveBlock(cfg, id), cfg);
    if (flag('--md')) { rows.push([v, id, cur, neu || cur]); continue; }
    console.log(`${v.id}  ${v.name}${id.feel ? '  — ' + id.feel : ''}`);
    print(v.name, cur, 'now');
    if (neu) print(v.name, neu, 'new');
    const gaps = artGaps(cfg, id, cur);
    if (gaps) for (const q of gaps) console.log(`    art ${q.ok ? 'ok ' : 'GAP'} ${q.what}: art ${f(q.art, 3)} physics ${f(q.phys, 3)} (${q.gap >= 0 ? '+' : ''}${f(q.gap, 3)} ${q.unit})`);
    else console.log('    art: none yet (spec geometry)');
  }
  if (flag('--md')) {
    console.log('| rig | kg (unsprung) | CoM h m | flip back / side ° | ride Hz f / r | sag % | zeta bump / reb | tyre squat mm | L- ratio, cap km/h | engine = % inertia L- / H | free spin-up L- s | diffs |\n|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const [v, id, , D] of rows) { const Lm = D.gears.at(-1), H = D.gears[0]; console.log(`| ${v.name} | ${f(D.M, 0)} (${f(D.unsprung * 100, 0)} %) | ${f(D.h)} | ${f(D.flipBack, 1)} / ${f(D.tipSide, 1)} | ${f(D.ax[0].hz)} / ${f(D.ax[1].hz)} | ${f(D.ax[0].sag * 100, 0)} | ${f(D.ax[0].zb)} / ${f(D.ax[0].zr)} | ${f(D.ax[0].squat, 0)} | ${f(Lm.ratio, 0)}:1, ${f(Lm.cap, 1)} | ${f(Lm.share * 100, 0)} / ${f(H.share * 100, 0)} | ${f(Lm.tUp)} | ${D.diff.front} / ${D.diff.rear} |`); }
  }
}
