// engine/rig.js — per-rig tuning block (truck JSON `tuning`): ONE place per rig for the numbers that make it drive the way it
// does: chassis mass / inertia / CoM / track, the tyre set, each axle's spring, damper, preload, bump stop, unsprung mass and
// tyre spring, the engine inertia and the drivetrain ratios. No DOM. docs/vehicles.md "Tuning block".
//
//   resolveRig(cfg)   mirrors the block onto the fields the engine / renderer / tests read (cfg.chassis.mass, cfg.wheels.radius,
//                     cfg.axles[i].suspension, cfg.engine.inertia, cfg.drivetrain, cfg.track). Idempotent (cfg._rig); a truck
//                     JSON without a block gets one derived from its legacy fields (deriveRig), so the sim has one code path.
//   tyreSet / blendTyre   the runtime tyre parameter set (Vehicle.tyre / setTyre): plain numbers, blendable (air-down).
//   deriveRig(cfg)    the block the old in-code derivation produced (springs from the axle-load split at TUNING.suspension hz /
//                     sag, dampers from zeta, tyre spring from tireK ...): the starting point of a new rig (tools/rig-tuning.mjs).
import { TUNING } from './tuning.js';

const G = 9.81, clamp = (v, a, b) => Math.max(a, Math.min(b, v));

/** Tyre-set numbers (blend linearly): TUNING.tyre keys + the wheel spin inertia. */
export const TYRE_KEYS = ['mu', 'peakSlip', 'spinFloor', 'crr', 'crrSoft', 'relax', 'inertia', 'airGain', 'roll', 'dig', 'stiff', 'deflMax', 'comp', 'loadSens'];
/** Full runtime tyre set from a (partial) tyre block, on top of `base` (default TUNING.tyre): every TYRE_KEYS number present. */
export function tyreSet(t = {}, base = TUNING.tyre) {
  const o = {};
  for (const k of TYRE_KEYS) o[k] = t[k] ?? base[k];
  return o;
}
/** Tyre set between a (k = 0) and b (k = 1), into `out` (allocation-free when out is given): air-down blends two sets. */
export function blendTyre(a, b, k, out = {}) {
  for (const key of TYRE_KEYS) out[key] = a[key] + (b[key] - a[key]) * k;
  return out;
}

/** The crawl-pressure tyre set of a base set (TUNING.air mul / add; a rig's own `tuning.air` overrides): key x mul + add. */
export function airedTyre(base, A = TUNING.air) {
  const o = {};
  for (const k of TYRE_KEYS) o[k] = base[k] * (A.mul[k] ?? 1) + (A.add[k] ?? 0);
  return o;
}
/** Share 0..1 of the road -> crawl tyre deflection at a pressure: deflection ~ 1 / (psi + carcass). Road 0, crawl 1. */
export function airK(psi, A = TUNING.air) {
  const d = p => 1 / (p + A.carcass), d0 = d(A.psi[0]), d1 = d(A.psi[A.psi.length - 1]);
  return clamp((d(psi) - d0) / (d1 - d0), 0, 1);
}

/** bumpStopLength (m) whose round trip 1 − len / T gives exactly `at` (the share of travel the stop engages at). */
function stopLength(T, at) {
  let len = T - at * T;
  const f = new Float64Array(1), u = new BigInt64Array(f.buffer);
  for (let i = 0; i < 64; i++) {
    for (const d of i ? [i, -i] : [0]) { f[0] = len; u[0] += BigInt(d); if (1 - f[0] / T === at) return f[0]; }
  }
  return len;
}

/** The tuning block the pre-block code derived for this truck (legacy fields + TUNING.suspension). */
export function deriveRig(cfg, S = TUNING.suspension) {
  const c = cfg.chassis, wc = cfg.wheels, xf = cfg.axles[0].mount[0], xr = cfg.axles[1].mount[0];
  const loadF = c.mass * G * (c.com[0] - xr) / (xf - xr) / 2, loadR = c.mass * G * (xf - c.com[0]) / (xf - xr) / 2;
  const halfTrack = cfg.track ? cfg.track / 2 : clamp(0.3 * (xf - xr), 0.75, 1.15);
  const axles = cfg.axles.map((ax, i) => {
    const T = ax.suspension.travel, mC = (i === 0 ? loadF : loadR) / G, xs = S.sag * T, need = xs + S.prog / 3 * xs * xs * xs / (T * T);
    const om = Math.min(2 * Math.PI * S.hz, Math.sqrt(G * (1 - S.minPreload) / need)), k0 = mC * om * om, F0 = Math.max(0, mC * G - k0 * need);
    const cc = 2 * Math.sqrt(k0 * mC), mu = S.unsprung * mC, kt = S.tireK * k0;
    return { travel: T, sag: S.sag, stiffness: k0, progression: S.prog, preload: F0, damping: S.zetaBump * cc, reboundDamping: S.zetaRebound * cc,
      digressV: S.digressV, digress: S.digress, bumpStopStiffness: S.bumpK * k0, bumpStopLength: stopLength(T, S.bumpAt),
      unsprungMass: mu, tyreStiffness: kt, tyreDamping: 2 * S.tireZeta * Math.sqrt(kt * mu) };
  });
  return {
    chassis: { mass: c.mass, inertia: c.inertia, com: c.com.slice(), track: 2 * halfTrack },
    tyre: { radius: wc.radius, width: clamp(wc.radius * 0.8, 0.32, 0.55), maxDefl: S.tireMax * wc.radius, inertia: wc.inertia, mu: wc.grip ?? 1 },
    axles,
    engine: { inertia: cfg.engine.inertia },
    drivetrain: JSON.parse(JSON.stringify(cfg.drivetrain)),
  };
}

/** Mirror cfg.tuning onto the fields the engine reads. Returns cfg (mutated once; cfg._rig marks it done). */
export function resolveRig(cfg) {
  if (!cfg || cfg._rig) return cfg;
  const t = cfg.tuning || (cfg.tuning = deriveRig(cfg));
  cfg.chassis = { ...(cfg.chassis || {}), mass: t.chassis.mass, inertia: t.chassis.inertia, com: t.chassis.com };
  cfg.track = t.chassis.track;
  cfg.wheels = { ...(cfg.wheels || {}), ...t.tyre, grip: t.tyre.mu };
  cfg.axles = cfg.axles.map((ax, i) => ({ ...ax, suspension: t.axles[i] }));
  cfg.engine = { ...cfg.engine, ...t.engine };
  cfg.drivetrain = t.drivetrain;
  if (t.air) cfg.air = { ...TUNING.air, ...t.air, mul: { ...TUNING.air.mul, ...(t.air.mul || {}) }, add: { ...TUNING.air.add, ...(t.air.add || {}) } };   // per-rig air presets / crawl set (default TUNING.air)
  if (t.chassis.intakeY != null) cfg.intakeY = t.chassis.intakeY;
  cfg._rig = true;
  return cfg;
}
