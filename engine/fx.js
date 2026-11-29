// engine/fx.js — pure Part 3 helpers (no DOM, no audio, no physics feedback): impact event -> effect mapping with per-kind
// throttling, 2nd-order spring step (camera + secondary motion), tyre squash, camera look-ahead. All numbers: TUNING.fx.
import { TUNING } from './tuning.js';

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/** Second-order spring, EXACT solution per step (dt-independent, unconditionally stable, no overshoot at zeta >= 1):
 *  s = {x, v}; x'' = -w² (x - target) - 2 zeta w x'. */
export function springStep(s, target, dt, omega, zeta = 1) {
  if (!(dt > 0)) return s;
  const d = s.x - target, v = s.v;
  if (Math.abs(zeta - 1) < 1e-6) {                              // critical
    const e = Math.exp(-omega * dt), b = v + omega * d;
    s.x = target + (d + b * dt) * e; s.v = (v - b * omega * dt) * e;
  } else if (zeta < 1) {                                        // under-damped
    const wd = omega * Math.sqrt(1 - zeta * zeta), e = Math.exp(-zeta * omega * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt);
    s.x = target + e * (d * c + (v + zeta * omega * d) / wd * sn);
    s.v = e * (v * c - (omega * omega * d + zeta * omega * v) / wd * sn);
  } else {                                                      // over-damped: two real poles
    const q = omega * Math.sqrt(zeta * zeta - 1), r1 = -zeta * omega + q, r2 = -zeta * omega - q, c2 = (v - r1 * d) / (r2 - r1), c1 = d - c2;
    const e1 = Math.exp(r1 * dt), e2 = Math.exp(r2 * dt);
    s.x = target + c1 * e1 + c2 * e2; s.v = c1 * r1 * e1 + c2 * r2 * e2;
  }
  return s;
}

/** Spring omega (rad/s) that trails a constant-velocity target by `lag` s at the given damping (steady lag = 2 zeta / omega). */
export const omegaForLag = (lag, zeta = 1) => 2 * zeta / Math.max(1e-3, lag);

/** Camera look-ahead (m): in the direction of travel, ∝ speed, clamped. */
export function lookAhead(speed, C = TUNING.fx.camera) {
  return C.lookBase + clamp(speed * C.lookSpeed, -C.lookMax, C.lookMax);
}

/** Tyre squash fraction (0 = round) from the wheel's load vs its static share; smoothed by the caller. */
export function squashTarget(load, staticLoad, grounded, Q = TUNING.fx.squash) {
  if (!grounded || !(staticLoad > 0)) return 0;
  return clamp(Q.min * load / staticLoad, 0, Q.max);
}

/**
 * Impact events -> effects, one per kind per minGap. handle(e, t) returns the (shared, reused) effect record or null:
 * { kind, wheel, k, trauma, dust, snd, vib, vibK }. t = any monotonic clock in seconds (physics time).
 */
export function createImpactFx(T = TUNING.fx.impact) {
  const last = {}, out = { kind: '', wheel: 0, k: 0, trauma: 0, dust: 0, snd: '', vib: '', vibK: 0 };
  return {
    handle(e, t) {
      const C = T[e.kind];
      if (!C || e.type !== 'impact') return null;
      const k = clamp(0.5 * ((e.speed || 0) / C.refV + (e.impulse || 0) / C.refI), 0, 1);
      if (k < C.minK) return null;
      if (t < (last[e.kind] ?? -1e9) + T.minGap) return null;
      last[e.kind] = t;
      out.kind = e.kind; out.wheel = e.wheel | 0; out.k = k;
      out.trauma = Math.min(TUNING.fx.camera.shakeMax, C.trauma * k);
      out.dust = Math.round(C.dust * k);
      out.snd = C.snd; out.vib = C.vib; out.vibK = C.vibK * k;
      return out;
    },
    reset() { for (const k in last) delete last[k]; },
  };
}
