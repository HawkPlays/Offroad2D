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

/** Anchor the camera should frame (winch in use = the hooked anchor; else the nearest anchor ahead within rope reach of the
 *  drum; back = behind it, for R), or null. v = vehicle getState(), anchors = [{x, y}]. */
export function winchAnchor(v, anchors, back = false) {
  const W = v && v.winch;
  if (!W) return null;
  if (W.attached) return { x: W.ax, y: W.ay };
  let best = null, bd = Infinity;
  for (const a of anchors || []) {
    const d = Math.hypot(a.x - W.mx, a.y - W.my);
    if (d <= W.maxLength && (back ? a.x < v.x + 1 : a.x > v.x - 1) && d < bd) { bd = d; best = a; }
  }
  return best;
}
/** Camera target offset [dx, dy] (m) that brings anchor (ax, ay) on screen: view vw x vh m with the target at screen fraction
 *  (fx, fy) from the left / top; the anchor keeps C.anchorMargin from the edge, the truck (vx, vy) C.truckMargin from the
 *  opposite edge (the truck wins if both can't fit). Zero when the anchor is already inside the margins. */
export function anchorLook(tx, ty, vx, vy, ax, ay, vw, vh, fx = 0.46, fy = 0.5, C = TUNING.fx.camera) {
  const m = C.anchorMargin, tm = C.truckMargin;
  const fit = (t, a, p, lo, hi) => {                                 // view spans [t - lo, t + hi]: move t so a is inside, p stays inside
    let d = 0;
    if (a > t + hi - m) d = a - (t + hi - m); else if (a < t - lo + m) d = a - (t - lo + m);
    if (d > 0) d = Math.min(d, Math.max(0, p - (t - lo + tm))); else if (d < 0) d = Math.max(d, Math.min(0, p - (t + hi - tm)));
    return d;
  };
  return [fit(tx, ax, vx, fx * vw, (1 - fx) * vw), fit(ty, ay, vy, (1 - fy) * vh, fy * vh)];
}

/** Tyre squash fraction (0 = round) from the wheel's load vs its static share; smoothed by the caller. */
export function squashTarget(load, staticLoad, grounded, Q = TUNING.fx.squash) {
  if (!grounded || !(staticLoad > 0)) return 0;
  return clamp(Q.min * load / staticLoad, 0, Q.max);
}

const MAT_ROCK = /rock|stone|boulder|granite|slab|scree/, MAT_MUD = /mud|bog|clay|silt|ford|water|river/;
/** Ground material class of a surface name for impact voicing: 'rock' | 'mud' | 'dirt' (dirt / gravel / anything else; unknown = dirt). */
export const matOf = surf => (surf ? (MAT_ROCK.test(surf) ? 'rock' : MAT_MUD.test(surf) ? 'mud' : 'dirt') : 'dirt');

/**
 * Impact sound planner (pure; audio.js plays the plan): 4-5 recorded-take variants per class (never the same twice running), pitch ± `pitch`,
 * per-class cooldown, cluster suppression (after `n` impacts within `window` s the next play at `mul`), gain scaled by strength k (and so by speed + impulse).
 * plan(f, now, rand) -> shared {cls, mul, k, layers: [{take, g, rate, lp, off, dur}]} or null (cooling down). `under` layers = ground layer by surface class.
 */
export function createImpactVoicer(T = TUNING.fx.sound) {
  const lastV = {}, lastU = {}, cool = {}, times = [], layers = [], plan = { cls: '', mul: 1, k: 0, layers }, pool = [];
  const pick = (list, last, key, rand) => { let i = Math.floor(rand() * list.length) % list.length; if (list.length > 1 && i === last[key]) i = (i + 1) % list.length; last[key] = i; return list[i]; };
  const add = (set, gain, pr, rand, rateMul = 1) => {
    for (const l of set) {
      const o = pool[layers.length] || (pool[layers.length] = { take: '', g: 0, rate: 1, lp: 0, off: 0, dur: 0 });
      o.take = l[0]; o.g = gain * l[1]; o.rate = l[2] * rateMul * (1 + (rand() * 2 - 1) * pr); o.lp = l[3]; o.off = l[4]; o.dur = l[5]; layers.push(o);
    }
  };
  return {
    plan(f, now, rand = Math.random) {
      const cls = f.snd === 'bump' ? 'bump' : f.snd === 'droop' ? 'strap' : 'rock';
      if (now < (cool[cls] ?? -1e9)) return null;
      cool[cls] = now + T.cool[cls];
      let n = 0; for (let i = times.length - 1; i >= 0; i--) { if (now - times[i] <= T.cluster.window) n++; else times.splice(i, 1); }
      const mul = n >= T.cluster.n ? T.cluster.mul : 1;
      times.push(now); if (times.length > 12) times.shift();
      const k = clamp(f.k ?? 0, 0, 1), kk = Math.pow(k, 1.5), G = T.gain, g = (r) => (r[0] + (r[1] - r[0]) * kk) * mul;
      layers.length = 0; plan.cls = cls; plan.mul = mul; plan.k = k;
      add(pick(T.v[cls], lastV, cls, rand), g(G[cls]), T.pitch, rand);
      if (cls !== 'rock' || f.mat === 'mud') {                                   // ground layer under metal hits (a rock hit already is the ground)
        const m = f.mat === 'rock' || f.mat === 'mud' ? f.mat : 'dirt';
        add(pick(T.under[m], lastU, m, rand), g(G.under) * (cls === 'strap' ? 0.5 : 1) * k, T.pitch, rand);
      }
      return plan;
    },
    reset() { times.length = 0; for (const k in cool) delete cool[k]; },
  };
}

/**
 * Impact events -> effects, one per kind per minGap. handle(e, t) returns the (shared, reused) effect record or null:
 * { kind, wheel, k, trauma, dust, snd, vib, vibK }. t = any monotonic clock in seconds (physics time).
 */
export function createImpactFx(T = TUNING.fx.impact) {
  const last = {}, out = { kind: '', wheel: 0, k: 0, trauma: 0, dust: 0, snd: '', vib: '', vibK: 0, mat: 'dirt' };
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
      out.snd = C.snd; out.vib = C.vib; out.vibK = C.vibK * k; out.mat = matOf(e.surf);
      return out;
    },
    reset() { for (const k in last) delete last[k]; },
  };
}

/**
 * Render-only body motion (TUNING.fx.body): engine torque-reaction tilt (chassis) + idle cue (`idle`, exhaust only). One instance per renderer; step() fills the
 * shared `out` {lurch (rad: stall), twist (rad, body roll: starter tremor + engine-catch twist), caught (engine just fired), dy (m), roll (rad, − = near side up), pitch (rad, + = nose up), idle (exhaust wobble signal)}; no allocation. Deterministic (time-based, no Math.random).
 * in: {on, cranking, rpm, idleRpm, torque (Te N·m), torqueMax, mass (kg), speed (m/s)}.
 */
export function createBodyFx(T = TUNING.fx.body) {
  const D = Math.PI / 180, s = { x: 0, v: 0 }, lu = { x: 0, v: 0 }, out = { dy: 0, roll: 0, pitch: 0, f: 0, idle: 0, lurch: 0, twist: 0, caught: false };
  let t = 0, amp = 0, wasOn = false, wasCrank = false, tc = -1, warm = 0, cold = 1, crk = 0;
  return {
    out,
    reset() { s.x = s.v = lu.x = lu.v = 0; t = 0; amp = 0; wasOn = wasCrank = false; tc = -1; warm = crk = 0; cold = 1; out.caught = false; out.dy = out.roll = out.pitch = out.idle = out.lurch = out.twist = 0; },
    step(I, dt) {
      if (!(dt > 0)) return out;
      t += dt;
      // stall lurch: running -> stalled edge kicks a pitch spring (velocity so its first swing peaks ~stallDeg nose-down)
      const wl = 2 * Math.PI * T.stallHz;
      if (wasOn && !I.on && I.stalled) lu.v = -T.stallDeg * D * wl * Math.exp(T.stallZeta * Math.atan(Math.sqrt(1 - T.stallZeta ** 2) / T.stallZeta) / Math.sqrt(1 - T.stallZeta ** 2));
      // engine start, all of it ROLL about the truck's length (a crankshaft can only twist the body, never hop or pitch it): a tiny tremor
      // while the starter turns; as it catches ONE torque twist (peak catchDeg at catchTp s, gone by ~0.35 s: heavy + damped, it never swings
      // back past level) with a fine shiver on top; a COLD engine (first start; warm after ~40 s running) stumbles a little before it
      // smooths out. `caught` is true for that one step (exhaust puff). startEngine() (respawn, showroom) has no crank: nothing moves
      out.caught = !!I.on && !wasOn && wasCrank;
      warm = clamp(warm + dt * (I.on ? 1 / 40 : -1 / 240), 0, 1);
      if (out.caught) { tc = 0; cold = 1 - warm; } else if (tc >= 0) tc += dt;
      if (!I.on || tc > 2.5) tc = -1;
      wasOn = !!I.on; wasCrank = !!I.cranking;
      springStep(lu, 0, dt, wl, T.stallZeta);
      out.lurch = lu.x;
      crk += ((I.cranking ? 1 : 0) - crk) * (1 - Math.exp(-dt / 0.04));
      let tw = crk * T.crankDeg * Math.sin(2 * Math.PI * 9 * t);
      if (tc >= 0) {
        const u = tc / T.catchTp, pow = I.mass > 0 ? clamp(((I.torqueMax || T.refTorque) / I.mass) / T.refNmPerKg, 0.75, 1.2) : 1;
        tw -= T.catchDeg * pow * ((0.6 + 0.4 * cold) * u * Math.exp(1 - u) + 0.1 * Math.exp(-tc / 0.12) * Math.sin(2 * Math.PI * 11 * tc)
          + 0.11 * cold * Math.min(1, tc / 0.25) * Math.exp(-tc / 0.45) * Math.sin(2 * Math.PI * 6.5 * tc + 1.4 * Math.sin(2 * Math.PI * 2.1 * tc)));
      }
      out.twist = tw * D;
      // torque reaction: target 0..1 (× f), sprung as a rocking body
      const f = I.on && I.mass > 0 ? clamp((I.torque / I.mass) / T.refNmPerKg, 0, T.fMax) : 0;
      springStep(s, f, dt, 2 * Math.PI * T.revHz, T.revZeta);
      const r = clamp(s.x, -0.3, T.fMax * 1.35);
      // idle shake: crank-rate vertical + half-order roll, lumpy; fades out as the revs climb and while rolling
      const idle = I.idleRpm || 800, run = I.on ? 1 : I.cranking ? T.crankMul : 0;
      const size = clamp((I.torqueMax || T.refTorque) / T.refTorque, T.sizeMin, T.sizeMax);
      const rev = clamp(1 - ((I.rpm || 0) - idle) / (idle * T.idleFade), 0, 1), mv = 1 - (1 - T.idleMoving) * clamp((I.speed || 0) / 3, 0, 1);
      const tgt = run * size * rev * mv;
      amp += (tgt - amp) * (1 - Math.exp(-dt / 0.15));
      const hz = Math.max(3, (I.rpm || idle) / 60), ph = t * hz * 2 * Math.PI;
      const lump = 0.62 + 0.38 * Math.sin(t * 5.1 + 1.6 * Math.sin(t * 1.7)) * Math.sin(t * 2.3 + 0.7);
      const n1 = Math.sin(ph) * 0.7 + Math.sin(ph * 1.93 + 1.1) * 0.3, n2 = Math.sin(ph * 0.5 + 0.4) * 0.8 + Math.sin(ph * 0.97 + 2.0) * 0.2;
      out.f = r;
      out.dy = T.revLift * r;                                   // chassis: rev tilt only (idle = exactly still: a 12-30 Hz bob aliased into per-frame jitter)
      out.roll = -T.revRollDeg * D * r + out.twist;
      out.pitch = T.revPitchDeg * D * r * 0.5 + out.lurch;
      out.idle = amp * lump * n1;                               // idle cue for the exhaust only (smoke / pipe wobble), -1.4..1.4
      return out;
    },
  };
}

/** Exhaust soot 0..1 (both renderers, render only): floored (> 70 % gas) while the engine is held DOWN under load, below ~half of redline, in gear:
 *  more fuel than it has air for = black smoke. Spinning free at high rpm, light gas, N or a stopped engine = 0 (thin grey). */
export function sootOf(v, redline) {
  if (!v || !v.engineOn || v.neutral || v.gear === 'N') return 0;
  const sm = u => (u <= 0 ? 0 : u >= 1 ? 1 : u * u * (3 - 2 * u));
  return sm(((v.throttle || 0) - 0.6) / 0.3) * (1 - sm(((v.rpm || 0) / (redline || 5000) - 0.52) / 0.16));
}
/** Headlight level 0..1 from the truck state (both renderers; render only): running 1, key off 0, stalled `stallLamp`, cranking
 *  `crankLamp` sagging with each compression pulse (starter draw), and a subtle irregular flicker DOWN while the engine lugs toward a
 *  stall (hardcore.lugStall): an early warning. Exactly 1 whenever it is not lugging, whatever the rpm. t = render clock (s). */
export function lampLevel(v, t, B = TUNING.fx.body) {
  const h = (v && v.hardcore) || {};
  if (!v) return 0;
  if (h.cranking) return B.crankLamp - B.crankDip * (0.5 + 0.5 * Math.sin(2 * Math.PI * B.crankHz * t));
  if (!v.engineOn) return v.stalled ? B.stallLamp : 0;
  const x = Math.max(0, Math.min(1, ((h.lugStall || 0) - B.lugFrom) / (B.lugFull - B.lugFrom))), k = x * x * (3 - 2 * x);
  if (k <= 0) return 1;
  const n = 0.5 + 0.25 * Math.sin(47 * t) + 0.25 * Math.sin(29.3 * t + 1.7 * Math.sin(7.1 * t));   // 0..1, no visible beat
  return 1 - B.lugFlick * k * n;
}
/** Lamp follow rate (1/s): fast enough to show the starter pulses / flicker, the old ~0.15 s fade otherwise. */
export const lampRate = v => (v && v.hardcore && (v.hardcore.cranking || (v.engineOn && v.hardcore.lugStall > TUNING.fx.body.lugFrom)) ? 45 : 15);
