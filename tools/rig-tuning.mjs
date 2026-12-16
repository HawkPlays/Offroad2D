// tools/rig-tuning.mjs — per-rig tuning block report / check (truck JSON `tuning`, engine/rig.js, docs/vehicles.md).
//   node tools/rig-tuning.mjs [ids]          table per rig: axle loads, ride Hz, damping ratios, static sag, tyre spring,
//                                            wheel inertia vs 0.5 m r², CoM height, theoretical back-flip / side-tip angles
//   node tools/rig-tuning.mjs --check        exit 1 when a block is inconsistent (sag vs spring + preload > 1 % of travel, ...)
//   node tools/rig-tuning.mjs --derive <id>  print the block the baseline formulas give for that rig's mass / CoM / travel
//                                            (TUNING.suspension hz / sag / zeta ...): the starting point for a new rig
import { readFileSync } from 'node:fs';
import { resolveRig, deriveRig } from '../engine/rig.js';

const ROOT = new URL('../', import.meta.url), G = 9.81, DEG = 180 / Math.PI;
const rd = rel => JSON.parse(readFileSync(new URL(rel, ROOT), 'utf8'));
const args = process.argv.slice(2), flag = f => args.includes(f), ids = args.filter(a => !a.startsWith('--'));
const man = rd('content.json').vehicles.filter(v => !ids.length || ids.includes(v.id));
const f = (v, d = 2) => (+v).toFixed(d);

/** Derived numbers of one resolved truck config. */
export function rigReport(cfg) {
  const c = cfg.chassis, wc = cfg.wheels, xf = cfg.axles[0].mount[0], xr = cfg.axles[1].mount[0], L = xf - xr;
  const mC = [c.mass * (c.com[0] - xr) / L / 2, c.mass * (xf - c.com[0]) / L / 2];
  const axles = cfg.axles.map((ax, i) => {
    const s = ax.suspension, T = s.travel, F = x => s.preload + s.stiffness * (x + s.progression / 3 * x * x * x / (T * T));
    let lo = 0, hi = T; for (let k = 0; k < 60; k++) { const m = (lo + hi) / 2; if (F(m) < mC[i] * G) lo = m; else hi = m; }
    const cc = 2 * Math.sqrt(s.stiffness * mC[i]);
    return { mC: mC[i], hz: Math.sqrt(s.stiffness / mC[i]) / (2 * Math.PI), zb: s.damping / cc, zr: s.reboundDamping / cc, sag: lo / T, sagSet: s.sag,
      kt: s.tyreStiffness / s.stiffness, zt: s.tyreDamping / (2 * Math.sqrt(s.tyreStiffness * s.unsprungMass)), mu: s.unsprungMass,
      defl: (mC[i] + s.unsprungMass) * G / s.tyreStiffness, stop: 1 - s.bumpStopLength / T, kb: s.bumpStopStiffness / s.stiffness };
  });
  // ride pose on flat ground: hub = R − tyre squat; chassis origin = hub − (mount + sag·T) per axle (mean); CoM incl. the unsprung masses
  const hub = axles.map(a => wc.radius - a.defl), oy = (hub[0] - (cfg.axles[0].mount[1] + axles[0].sagSet * cfg.axles[0].suspension.travel) + hub[1] - (cfg.axles[1].mount[1] + axles[1].sagSet * cfg.axles[1].suspension.travel)) / 2;
  const mU = 2 * (axles[0].mu + axles[1].mu), M = c.mass + mU;
  const comX = (c.mass * c.com[0] + 2 * axles[0].mu * xf + 2 * axles[1].mu * xr) / M, comY = (c.mass * (oy + c.com[1]) + 2 * axles[0].mu * hub[0] + 2 * axles[1].mu * hub[1]) / M;
  return { M, L, axles, comX, comY, split: (comX - xr) / L,
    flipRigid: Math.atan((comX - xr) / comY) * DEG, flipBack: flipPose(cfg, axles, 1), flipFwd: flipPose(cfg, axles, 0),   // W2: rigid ride pose / with the suspension pose at lift-off
    tipSide: Math.atan(cfg.track / 2 / comY) * DEG,   // W3
    wheelI: wc.inertia, wheelDisc: 0.5 * axles[0].mu * wc.radius * wc.radius };   // D4: 0.5 m r² of the unsprung corner
}

/** Slope (deg) where the uphill axle goes light, parked: W2 with the lift-off pose (downhill axle `ai` carries the sprung mass on its
 *  spring + bump stop + tyre, the other hangs at full droop, the body pitched by that), CoM incl. the unsprung masses, about the
 *  downhill contact patch. ai 1 = nose up (back flip), 0 = nose down. */
function flipPose(cfg, axles, ai) {
  const c = cfg.chassis, R = cfg.wheels.radius, lo = cfg.axles[ai], hi = cfg.axles[1 - ai], s = lo.suspension, T = s.travel, A = axles[ai], B = axles[1 - ai];
  const F = x => s.preload + s.stiffness * (x + s.progression / 3 * x * x * x / (T * T)) + s.bumpStopStiffness * Math.max(0, x - (T - s.bumpStopLength));
  const pose = th => {
    let phi = 0, X = 0, Y = 1;
    for (let it = 0; it < 6; it++) {
      const Fa = c.mass * G * Math.cos(th + phi) / 2;                                   // per downhill corner, along the body's suspension axis
      let a = 0, b = T; for (let k = 0; k < 50; k++) { const m = (a + b) / 2; if (F(m) < Fa) a = m; else b = m; }
      const x = a, sq = Math.min(cfg.wheels.maxDefl, (Fa + A.mu * G * Math.cos(th)) / s.tyreStiffness);
      const pb = [lo.mount[0], lo.mount[1] + x], qb = [hi.mount[0], hi.mount[1]], dx = qb[0] - pb[0], dy = qb[1] - pb[1], d = Math.hypot(dx, dy);
      const sgn = ai ? 1 : -1;                                                          // uphill hub sits `sq` higher off the slope than the downhill one
      phi = sgn * (Math.asin(sq / d) - Math.atan2(dy, Math.abs(dx)));
      const cs = Math.cos(phi), sn = Math.sin(phi), P = q => [cs * (q[0] - pb[0]) - sn * (q[1] - pb[1]), R - sq + sn * (q[0] - pb[0]) + cs * (q[1] - pb[1])];
      const M = c.mass + 2 * (A.mu + B.mu), pc = P(c.com), pq = P(qb);
      X = (c.mass * pc[0] + 2 * B.mu * pq[0]) / M; Y = (c.mass * pc[1] + 2 * A.mu * (R - sq) + 2 * B.mu * pq[1]) / M;
    }
    return Math.abs(X) / Y;
  };
  let a = 20 / DEG, b = 89 / DEG; for (let k = 0; k < 40; k++) { const m = (a + b) / 2; if (Math.tan(m) > pose(m)) b = m; else a = m; }
  return a * DEG;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (flag('--derive')) {
    for (const v of man) { const raw = rd(v.file); console.log(v.id, JSON.stringify(deriveRig(resolveRig(raw)), null, 1)); }
    process.exit(0);
  }
  let bad = 0;
  for (const v of man) {
    const cfg = resolveRig(rd(v.file)), r = rigReport(cfg);
    console.log(`${v.id}  ${f(r.M, 0)} kg  wheelbase ${f(r.L)}  front share ${f(r.split * 100, 0)} %  CoM h ${f(r.comY)} m  flip back ${f(r.flipBack, 1)}° (rigid ${f(r.flipRigid, 1)}°) fwd ${f(r.flipFwd, 1)}°  side tip ${f(r.tipSide, 1)}°`);
    r.axles.forEach((a, i) => {
      const off = Math.abs(a.sag - a.sagSet) > 0.01; if (off) bad++;
      console.log(`  ${i ? 'rear ' : 'front'} corner ${f(a.mC, 0)} kg  ${f(a.hz)} Hz  zeta ${f(a.zb)} / ${f(a.zr)}  sag ${f(a.sag * 100, 1)} %${off ? ` != set ${f(a.sagSet * 100, 1)} % (FIX sag or preload)` : ''}  stop at ${f(a.stop * 100, 0)} % x${f(a.kb, 1)}  tyre kt ${f(a.kt, 1)} k0 zeta ${f(a.zt)} squat ${f(a.defl * 1000, 0)} mm  unsprung ${f(a.mu, 1)} kg`);
    });
  }
  if (flag('--check')) process.exit(bad ? 1 : 0);
}
