// engine/vehicle.js — Offroad2D vehicle model. NO rendering / DOM code in this file.
// 2.5D layout: every axle has a LEFT and a RIGHT wheel body that overlap in the side view but have
// their own suspension, contact, friction, angular velocity and lane collider (physics addLane).
// Lateral layer: the truck has a trail position z (+ = right / near) and heading yaw (+ = nose right) on top of the
// planck x-y plane. Wheels sit at their rotated (x, z): the WheelJoint anchors slide along chassis x by
// lx(cos yaw - 1) - lz sin yaw (left side leads when turning right), and each wheel's lane follows its own z.
import { planck, CAT, LANES, TRAIL, LOG, FIXED_DT } from './physics.js';
import { laneOffset, isWall, valueNoise, edgeEnv, edgeEnvSlope, ropeEndZ } from './trail.js';
import { reliefAt } from './relief.js';
import { TUNING, kmh, hardGround } from './tuning.js';
import { resolveRig, tyreSet, TYRE_KEYS, blendTyre, airedTyre, airK } from './rig.js';

const Vec2 = planck.Vec2;
const DIR = -1;                 // forward (+x) rolling == negative angular velocity
const FL = 0, FR = 1, RL = 2, RR = 3;
const STOP_ARM = 3;             // lever length used by the travel-limit rope joints (m)
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const DEG = Math.PI / 180;
const INF = 1e9;
// RESET-tap recovery: footprint clear `margin` m of logs / boulders / wall shelves, else back off in `step`s up to `back` m;
// placed `lift` m above the surface there; `grace` s after any recover: no impact damage / crash stall (the drop back down)
export const RECOVER = { margin: 0.35, step: 0.25, back: 8, lift: 0.12, grace: 1.5, maxGrade: 0.6 };   // lift: drop height above the surface; maxGrade: rad

// Steering (2.5D, controls.steer -1 left .. +1 right; a vehicle JSON may tune any key via `steer {}`):
//   maxYaw    heading limit (rad)        maxSteer  front-wheel angle at full lock (rad)     rack  wheel-angle slew (rad/s)
//   crawlYaw  heading limit at crawl speed (<= crawlV0 m/s along the heading), easing to maxYaw by crawlV1; speeding up with
//             more yaw than that: the limit closes at <= yawCapEase rad/s, its rate building at yawCapAcc rad/s² (no snap)
//   slowYaw   walking-pace heading limit: the full slowYaw below slowV0 m/s, fading (smoothstep) to crawlYaw by slowV1 (a fully
//             steered rig can turn out beside a boulder); closes like the crawl limit (yawCapEase / yawCapAcc, never a snap)
//   released  the wheels ease to straight while rolling (caster / release); the truck KEEPS its heading (no self-centring of the
//             yaw, user 2026-11-30: a released lane change keeps drifting until steered back); parked = wheels hold their angle
//   berm      nose easing toward straight while held by the edge lip or sliding along a side wall (rad/s per m/s)
//   (edge lip: nothing holds the truck; only a level `edges` type 'barrier' stops a tyre's outer edge at the crest, _lipCross)
//   tipH      centre-of-mass height for the edge tip-over (m): the truck pivots about the rim edge once its centre is past it
// Kinematic bicycle on the trail speed vx: yaw' = vx/cos(yaw)·tan(steer)/wheelbase, z' = vx·tan(yaw).
//   wallStep  a lateral rise (zone dy) taller than this under a tyre's leading edge is a side wall (m)
const WINCH_SIDE = Math.tan(25 * Math.PI / 180);   // cap on the far-edge offset's share of the rope angle (_winchAngle)
export const DEFAULT_STEER = { maxYaw: 20 * DEG, crawlYaw: 30 * DEG, crawlV0: 6 / 3.6, crawlV1: 3.0, slowYaw: 35 * DEG, slowV0: 3.5 / 3.6, slowV1: 6 / 3.6, yawCapEase: 1.0, yawCapAcc: 2, maxSteer: 32 * DEG, rack: 1.4, rackStill: 0.75, release: 0.95, caster: 3.5, yawLag: 0.15, berm: 1.5, bermMax: 0.5, tipH: 0.85, wallStep: 0.25 };
// committed fall (after the tip-over, _lateral / _startFall): released at commit·rollMax of roll (far side rollMaxFar: tipping
// away from the camera shows the underside -- less); the roll keeps its rate, then eases to a stop at rollMax (decel ≥ rollDecel
// rad/s², a heavy truck drops nearly straight down tilted onto its side: the 2.5D frame can't draw a body rolled past ~60°).
// Sideways: the pivot speed carries on, + azOut m/s² outward (≤ zOut m/s) until z passes rim + halfTrack + 0.3, then decays
// vzDrag /s. Forward speed decays vxDrag /s; the nose pitches toward noseDown rad (≤ noseRate rad/s). Nothing is snapped.
export const FALL = { commit: 0.5, rollDecel: 3, rollMax: 0.8, rollMaxFar: 0.55, azOut: 3, zOut: 2.2, vzDrag: 1.6, vxDrag: 1.2, noseDown: 0.95, noseRate: 1.3 };
export const DIVE = { gain: 0.75, v0: 2, v1: 11, max: 9, tau: 0.06, ease: 0.08 };   // H brake nose-dive (_brakeDive); per truck `dive {}`
export const FALL_DEPTH = 1.2;   // chassis this far under the trail ground while over the rim = fell off (event 'fell-off')

// ---------------------------------------------------------------------------------------------
// Hardcore rules (always on; a vehicle JSON may tune any key via `hardcore {}`).
//   bind   = throttle * power * min(1 + |v| / bindSpeed, bindCap) * grip(contact mu in bindMu range, min of the pair)
//   axle   : locked diff on a driven axle; stress grows by (bind - axleFree) * axleGain / s, snaps at 1
//   xfer   : 4WD centre lock (both axles gripping); heat at 1 -> forced 2WD until it cools to xferRecover
//   engine : heat / s = engineGain x load x rpm share - cooling (engineFan x (0.5 + 0.5 rpm share) + engineAir x m/s). load = engine torque share x (engineBase +
//            engineSpin x wheelspin share + engineLug x climb / engineLugDeg, <= 1): floored wheelspin / lugging in low range at walking pace
//            boils it in ~35 s, a careful crawl and H cruising stay cold; at 1 power x enginePowerHot until engineRecover
//   torque converter (High range / 4H, automatic): the engine never stalls. With the driven tread slower than
//            bogSpeed under > 25 % throttle the converter sits at stall: engine rpm clamps to tcStallRpm and wheel
//            torque is capped at the grade-holding torque of a bogAngle° slope (mass * g * sin * radius). The cap
//            blends quadratically to full 4H torque at lockSpeed (lock-up), so a fast run-up carries a 25-35° climb
//            until a bump knocks the tread speed back down. Bogging heats transTemp (transGain / s * throttle * bog,
//            x transSteepGain above transSteepDeg of climb); at 1 the 4H drive torque slips to 0 until it cools
//            below transRecover (cools faster off the gas / in Low, where the converter is unloaded). Back-driven
//            (rolling back under gas) the stall torque rises up to (1 + tcRollback) x, so it creeps instead of running away.
//   Low (4L, drivetrain keys): torque = lowMult x 4H (else lowRatio * efficiency), top speed governed to lowSpeed
//            (default 0.35) x the 4H top speed, throttle-lift engine braking x lowBrake (default 1).
//   ignition: every spawn / reset() starts with the engine OFF (hc.off). The key (controls.ignition = press counter, each
//            change = one key turn, or ignition()) cranks an off / stalled engine for crankTime s, then it runs; a running
//            engine is switched off. An empty tank cranks as long as the key is held, never catches ('no-start' {cause 'fuel'}). Gas never restarts it.
//            Hot engine (> crankHot): one longer hold with 1..crankHotMax stumbles ('crank-cough'), always catches. Battered body: up to
//            crankFails extra key turns, each coughs once and dies ('no-start' {cause 'stumble'}); turn the key again.
//   stall  : lug meter hc.lug (+lugGain x load / s, -lugCool / s) -> 1 stalls (hc.stalled, 'stall' {cause}): Low range
//            (direct clutch, no converter) back-driven against the gear faster than stallBack m/s (gas resists), or
//            power-braking (> 50 % brake + > 50 % gas); 4H with the transmission boiled (transHot)
//            and > 70 % gas into a bog (x transHotLug). Running dry kills it too. Only a key crank restarts it.
//   damage : chassis contact closing speed > bodyHit m/s, wheel hit across the suspension axis > wheelHit,
//            along it > dropHit; rollover onto the roof adds rollDamage / rollShockDamage once. A crash (chassis slam >= crashBody
//            m/s, or a tyre head-on into a near-vertical face >= crashWheel m/s) stalls a running engine (stall {cause 'impact'}).
//            body damage cuts power (bodyPowerLoss); shock damage softens springs, kills damping, warps travel,
//            sags the corner (shockSag) and makes its spring / damper flutter (shockFlutter, deterministic noise).
//   misfire: throttle > 70 % with max(body, engine heat) > misfireFrom: ~0.1 s slots sag the power toward 1 - misfireCut
//            (chance up to misfireMax); a damaged body also heats faster (x 1 + engineBody x body).
//   fast lockers: above lockerFastSpeed on grip >= lockerFastGrip, axle stress builds lockerFastGain x faster.
// ---------------------------------------------------------------------------------------------
export const DEFAULT_HARDCORE = {
  bindMu: [0.7, 1.0], bindSpeed: 3, bindCap: 3.5,
  axleFree: 0.8, axleGain: 0.12, axleCool: 0.08,
  xferFree: 1.1, xferGain: 0.05, xferCool: 0.06, xferRecover: 0.4,
  engineGain: 0.13, engineBase: 0.4, engineSpin: 0.6, engineLug: 0.3, engineLugDeg: 25, engineBody: 0.5, engineFan: 0.052, engineAir: 0.004, engineRecover: 0.55, enginePowerHot: 0.4,
  tcStallRpm: 2250, bogAngle: 22, bogSpeed: 0.6, lockSpeed: 5, tcRollback: 0.6,
  transGain: 0.18, transSteepDeg: 25, transSteepGain: 1.5, transCool: 0.1, transRecover: 0.7,
  crankTime: 0.84, crankMin: 0.2, crankFails: 2, crankFailTime: 0.52, crankHot: 0.25, crankHotMax: 3, lugGain: 0.8, lugCool: 1.0, stallBack: 0.5, stallBackRef: 1.0, transHotLug: 0.25,
  bodyHit: 2.2, bodyScale: 0.08, wheelHit: 3.0, wheelScale: 0.08, dropHit: 6.5, dropScale: 0.08, crashBody: 3.6, crashWheel: 3.8, reverseSpeed: 0.5, reverseMax: 3.0,
  rollDamage: 0.12, rollShockDamage: 0.06,
  bodyPowerLoss: 0.5, shockStiffnessLoss: 0.3, shockDampingLoss: 0.55, shockWarp: 0.4, shockSag: 0.35, shockFlutter: 0.12,
  misfireFrom: 0.45, misfireMax: 0.35, misfireCut: 0.7, misfireHot: 0.5, misfireTau: 0.15, limpTau: 1.2,
  lockerFastSpeed: 6.94, lockerFastGrip: 0.8, lockerFastGain: 1.4,
};
/** Crank drag torque (N·m) at rpm, gas a: engine.friction (rubbing, constant) + engine.compression (N·m at redline with the throttle shut,
 *  x rpm share: pumping, gone with the throttle open). */
export const crankDrag = (e, rpm, a = 0) => (e.friction ?? 25) + (e.compression ?? 50) * (1 - a) * rpm / e.redlineRpm;
/** Free-revving crank (N, or nothing driven): d rpm / dt = net torque / engine.inertia. Toward `tgt` (the revs the pedal asks for) the gas
 *  gives its share `a` of what the torque curve leaves over the drag; above it (and gas off) only the drag slows the flywheel. */
export function freeRev(e, rpm, tgt, a, power, dt) {
  const k = 30 / Math.PI / e.inertia * dt;
  return rpm < tgt ? Math.min(tgt, rpm + k * Math.max(0, a * (power * torqueAt(e.torqueCurve, rpm) - crankDrag(e, rpm, 1)))) : Math.max(tgt, rpm - k * crankDrag(e, rpm, a));
}
/** Deterministic hash noise in [-1, 1] (replaces Math.random so replays stay bit-identical). */
const noise = (a, b) => { const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453; return 2 * (v - Math.floor(v)) - 1; };
// Gears (TUNING.gears): wheel torque x (L+ 1.8, L 3, L- 5, R 3) of the truck's own H wheel torque, surface-speed cap vCap
// (H 55, L+ 15, L 10, L- 6.2, R 10 km/h: no driven wheel spins past vCap / r), throttle ramp, engine braking (every gear:
// rpm-rising drag + idle governor, TUNING.engDrag, x the gear ratio; brakeG when braked / held). Low gears (and R) map redline to their cap (rpm / engine pitch per gear); H
// keeps the truck's highRatio unless that would pass the 55 km/h cap. Shifts (TUNING.shift): L- / L / L+ any time; H <-> L at
// <= 8 km/h and off the gas; into / out of R at <= 3.5 km/h; too fast / gas on = pendingRange (commits once allowed).
/** TUNING.gears with the truck's optional drivetrain.ranges {L+|L|L-: {speed, torque, brake}} applied (multipliers on the cap vCapKmh
 *  (= redline: the rpm map moves with it) / torque / brakeG): the base caps are the same, each rig scales them. H, R, N stay stock. */
export function gearsFor(dt) {
  const G = TUNING.gears, r = dt && dt.ranges, caps = dt && dt.caps;   // caps {L-, L, L+ km/h} (model 7): the cap itself, one ratio per gear
  if (!r && !caps) return G;
  const out = { ...G };
  for (const k of ['L+', 'L', 'L-']) {
    const m = (r && r[k]) || (caps && caps[k] != null ? {} : null); if (!m) continue;
    const g = G[k];
    out[k] = { ...g, vCapKmh: caps && caps[k] != null ? caps[k] : g.vCapKmh * (m.speed ?? 1), torque: g.torque * (m.torque ?? 1), brakeG: g.brakeG * (m.brake ?? 1) };
  }
  return out;
}
export const RANGES = ['H', 'L+', 'L', 'L-'];
export const SHIFT_SPEED = kmh(TUNING.shift.revKmh);   // m/s: near-stop gate (direction changes); H <-> L uses TUNING.shift.hiLoKmh
/** HUD H-gate slots (controls.gate): forward ranges, N (no drive: the engine free-revs, the truck rolls free) and R (reverse, L+ gearing). */
export const GATES = ['H', 'L+', 'L', 'L-', 'N', 'R'];
// Low gears + R: the pedal is an rpm request (part throttle = part revs): shaft ceiling rpm = idle + (rpm at vCap - idle) x a^LOW_PEDAL
// (rpm map: redline at the gear's vCap: full gas on the flat = rev limiter at the cap). H: the pedal is torque, the cap is the gear's vCap.
export const LOW_PEDAL = 0.6;
// Fuel (per truck `fuel {}`): burn/s = idle (0 off the gas above idle rpm: overrun cut) + rev * gear revFuel * (rpm/redline)^2 * throttle + spin * min(wheelspin / spinRef, 1) * throttle
//   tank      capacity multiplier: burn per fraction scales by 1 / tank (light buggy / thirsty V8 = smaller effective tank)
// Start fill = level `tank` (default 1); reset() refills to the level's start fill.
export const DEFAULT_FUEL = { idle: 0.00012, rev: 0.0036, spin: 0.005, spinRef: 3, tank: 1 };   // 2026-11-23: careful crawl ~15-25 % per level, full gas ~4x faster
// hardcore fields a checkpoint snapshot leaves alone: the engine's run / crank state (respawn always restarts it: startEngine)
const CP_SKIP = new Set(['off', 'stalled', 'crank', 'crankLen', 'crankFail', 'crankFails', 'crankCough', 'crankKick', 'startFails', 'noStart', 'lug', 'rolled']);
const freshDamage = () => ({
  axle: [0, 0], axleBroken: [false, false], xfer: 0, xferHot: false, engine: 0, engineHot: false,
  off: true, stalled: false, lug: 0, bog: 0, trans: 0, transHot: false, crank: 0, body: 0, shock: [0, 0, 0, 0], rolled: false, misfire: false, cut: 0, derate: 1, fuel: 1, dry: false,
});

/** Drivable floor (respawn / tow): clears what blocks driving (snapped shafts, shaft / heat state, dry tank) and caps body + shock
 *  damage at `floor.damage`; raises fuel to `floor.fuel` (never lowers). Plain hc values, no physics. Damage below the cap stays. */
export function applyDriveFloor(hc, floor = {}) {
  const cap = floor.damage ?? 0.5;
  hc.axleBroken = [false, false]; hc.axle = [0, 0];
  hc.xfer = 0; hc.xferHot = false; hc.engine = 0; hc.engineHot = false; hc.trans = 0; hc.transHot = false; hc.misfire = false; hc.cut = 0; hc.derate = 1; hc.bog = 0;
  hc.body = Math.min(hc.body || 0, cap); hc.shock = (hc.shock || [0, 0, 0, 0]).map(v => Math.min(v, cap));
  hc.fuel = Math.min(1, Math.max(hc.fuel ?? 1, floor.fuel ?? 0)); hc.dry = hc.fuel <= 0;
  return hc;
}

// ---------------------------------------------------------------------------------------------
// DrivelineJoint: engine motor + transfer case + axle differentials solved INSIDE the planck
// velocity solver, so torque split reacts to tyre friction within the same step.
//   shaft speed (forward +) = DIR * (mean(driven wheel w) - chassis w)
//   open diff   : drive impulse is split equally between the two wheels of an axle
//   locked diff : extra constraint wL == wR      (moves torque to the wheel with grip)
//   4WD (locked centre): extra constraint mean(front) == mean(rear)
// ---------------------------------------------------------------------------------------------
class DrivelineJoint extends planck.Joint {
  constructor(chassis, wheels) {
    super({ collideConnected: false }, chassis, wheels[RL]);
    this.m_type = 'o2d-driveline';
    this.ch = chassis;
    this.wh = wheels;                 // [FL, FR, RL, RR] bodies
    this.fourWD = false;
    this.lockF = false;
    this.lockR = false;
    this.broken = [false, false];     // snapped axle shafts [front, rear]: that axle gets no drive
    this.target = 0;                  // shaft speed limit / target (forward +, rad/s)
    this.minImp = 0;                  // motor impulse clamp (forward +, N*m*s)
    this.maxImp = 0;
    this.initImp = 0;                 // impulse applied up-front (full engine torque)
    this.capW = 0;                    // per-wheel surface-speed cap (rad/s relative to the chassis, > 0 = active; sign = sgn)
    this.sgn = 1;                     // drive direction of the cap
    this.imp = [0, 0, 0, 0];          // per-wheel net driveline impulse this step (forward +)
    this.motorImp = 0;
    this.flyOn = false;               // flywheel carry (TUNING.flywheel): loose driven tyres can't slow faster than the engine
    this.fly = 0;                     //   shaft floor this sub-step (drive direction +, rad/s) before the carry's own drain
    this.flyI = 1;                    //   engine inertia at the wheels (kg·m², engine.inertia x ratio²)
    this.flyImp = 0;                  //   carry impulse this sub-step (drive direction, >= 0)
    this.two = false;                 // model 7: the carry is two-sided (locked clutch: the engine's inertia turns WITH the shaft, hooked or loose)
    this.lsd = [0, 0];                // limited-slip share per axle (0 = open; D2), lsdPre = clutch preload N·m, lsdImp = lock impulse so far
    this.lsdPre = [0, 0]; this.lsdImp = [0, 0]; this.dw0 = [0, 0]; this.h = 1 / 240;
    this.hold = 0; this.holdImp = 0;  // model 7 hill start: in-gear hold that only resists rolling BACK against the gear while the drive torque builds (N·m·s budget / used)
    this.drv = [];                    // indices of the wheels currently connected to the engine
    this._it = 0;
    this._K = 1;
    this.rho = TUNING.weight.driveReaction;   // share of the drive torque reacted on the sprung body (pitch)
  }

  getAnchorA() { return this.m_bodyA.getWorldCenter(); }
  getAnchorB() { return this.m_bodyB.getWorldCenter(); }
  getReactionForce() { return Vec2(0, 0); }
  getReactionTorque() { return 0; }
  _reset() {}

  /** Driven wheels for the current transfer-case / breakage state. */
  driven() {
    const d = this.drv;
    d.length = 0;
    if (this.fourWD && !this.broken[0]) d.push(FL, FR);
    if (!this.broken[1]) d.push(RL, RR);
    return d;
  }

  _push(l) {
    const w = this.wh, d = this.drv, n = d.length;
    if (!n) return;
    const s = DIR * l / n;
    for (let k = 0; k < n; k++) { const i = d[k]; w[i].c_velocity.w += w[i].m_invI * s; this.imp[i] += l / n; }
    this.ch.c_velocity.w -= this.ch.m_invI * this.rho * DIR * l;   // drive-torque reaction on the chassis (TUNING.weight.driveReaction share)
  }
  _motor(l) { this._push(l); this.motorImp += l; }

  _shaft() {
    const w = this.wh, d = this.drv, n = d.length;
    if (!n) return 0;
    let m = 0;
    for (let k = 0; k < n; k++) m += w[d[k]].c_velocity.w;
    return DIR * (m / n - this.ch.c_velocity.w);
  }

  _lock(a, b) {
    const A = this.wh[a], B = this.wh[b];
    const l = -(A.c_velocity.w - B.c_velocity.w) / (A.m_invI + B.m_invI);
    A.c_velocity.w += A.m_invI * l;
    B.c_velocity.w -= B.m_invI * l;
    this.imp[a] += DIR * l;
    this.imp[b] -= DIR * l;
  }

  /** Limited-slip diff (D2): a lock impulse like _lock, but capped at lsd x half the torque through the diff x clamp(speed
   *  difference at the start of the sub-step / lsdRef) + the clutch preload. A lifted wheel (no torque through) = nearly open. */
  _lsd(ax, a, b) {
    const A = this.wh[a], B = this.wh[b];
    const cap = (this.lsd[ax] * 0.5 * Math.abs(this.imp[a] + this.imp[b]) * Math.min(1, Math.abs(this.dw0[ax]) / TUNING.rig7.lsdRef)) + this.lsdPre[ax] * this.h;
    const acc = clamp(this.lsdImp[ax] - (A.c_velocity.w - B.c_velocity.w) / (A.m_invI + B.m_invI), -cap, cap), l = acc - this.lsdImp[ax];
    this.lsdImp[ax] = acc;
    A.c_velocity.w += A.m_invI * l;
    B.c_velocity.w -= B.m_invI * l;
    this.imp[a] += DIR * l;
    this.imp[b] -= DIR * l;
  }

  _center() {
    const w = this.wh;
    const c = 0.5 * (w[FL].c_velocity.w + w[FR].c_velocity.w) - 0.5 * (w[RL].c_velocity.w + w[RR].c_velocity.w);
    const K = 0.25 * (w[0].m_invI + w[1].m_invI + w[2].m_invI + w[3].m_invI);
    const l = -c / K;
    for (let i = 0; i < 4; i++) {
      const j = i < 2 ? 0.5 : -0.5;
      w[i].c_velocity.w += w[i].m_invI * j * l;
      this.imp[i] += DIR * j * l;
    }
  }

  initVelocityConstraints() {
    const w = this.wh, d = this.driven(), n = d.length;
    this._it = 0;
    const hw = this.hold > 0 ? Math.min(this.holdImp, this.hold) : 0;   // hill-start hold: warm start with last sub-step's impulse (no
    this.motorImp = 0; this.flyImp = 0; this.holdImp = 0;              // solver creep: it holds as still as the gas-off static hold)
    this.imp[0] = this.imp[1] = this.imp[2] = this.imp[3] = 0;
    let s = 0;
    for (let k = 0; k < n; k++) s += w[d[k]].m_invI;
    this._K = this.rho * this.ch.m_invI + (n ? s / (n * n) : 0);
    if (this.lsd[0] > 0 || this.lsd[1] > 0) { this.lsdImp[0] = this.lsdImp[1] = 0; this.dw0[0] = w[FL].c_velocity.w - w[FR].c_velocity.w; this.dw0[1] = w[RL].c_velocity.w - w[RR].c_velocity.w; }
    if (this.initImp !== 0) this._motor(this.initImp);
    if (hw > 0) { this._push(this.sgn * hw); this.holdImp = hw; }
  }

  solveVelocityConstraints() {
    // Iteration 0 lets tyre contacts absorb the up-front drive impulse first; from iteration 1 the
    // governor trims whatever would push the shaft past its speed limit (free-rev / rev limiter).
    if (this._it++ > 0 && this.drv.length) {
      let l = (this.target - this._shaft()) / this._K;
      if (this.capW > 0) {            // surface-speed cap per WHEEL (spec: ω <= vCap / r): the fastest driven wheel sets the limit,
        const w = this.wh, d = this.drv, n = d.length, ch = this.ch, sg = this.sgn;   // so an unloaded open-diff wheel flares to the cap
        for (let k = 0; k < n; k++) {                                  // and no further (the mean-shaft limit let it reach 2x)
          const b = w[d[k]], si = DIR * (b.c_velocity.w - ch.c_velocity.w), lc = (sg * this.capW - si) / (b.m_invI / n + this.rho * ch.m_invI);
          if (sg > 0 ? lc < l : lc > l) l = lc;
        }
      }
      const acc = clamp(this.motorImp + l, this.minImp, this.maxImp);
      l = acc - this.motorImp;
      if (l !== 0) this._motor(l);
      if (this.hold > 0) {            // one-sided: brings a shaft turning backwards up to standstill, never past it
        const sg = this.sgn, a = clamp(this.holdImp - sg * this._shaft() / this._K, 0, this.hold);
        if (a !== this.holdImp) { this._push(sg * (a - this.holdImp)); this.holdImp = a; }
      }
      // flywheel carry: the engine is geared to the shaft, so the shaft falls no faster than the engine's own drag slows its
      // inertia (fly), and every N·m·s the tyres take out of it slows it further (flyImp / flyI): one-sided, implicit
      if (this.flyOn) {
        const sg = this.sgn, a1 = this.flyImp + (this.fly - this.flyImp / this.flyI - sg * this._shaft()) / (this._K + 1 / this.flyI), a = this.two ? a1 : Math.max(0, a1);
        if (a !== this.flyImp) { this._push(sg * (a - this.flyImp)); this.flyImp = a; }
      }
    }
    const center = this.fourWD && !this.broken[0] && !this.broken[1];
    for (let pass = 0; pass < 2; pass++) {
      if (center) this._center();
      if (this.lockF && !this.broken[0]) this._lock(FL, FR); else if (this.lsd[0] > 0 && !this.broken[0]) this._lsd(0, FL, FR);
      if (this.lockR && !this.broken[1]) this._lock(RL, RR); else if (this.lsd[1] > 0 && !this.broken[1]) this._lsd(1, RL, RR);
    }
  }

  solvePositionConstraints() { return true; }
}

function torqueAt(curve, rpm) {
  if (rpm <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (rpm <= curve[i][0]) {
      const a = curve[i - 1], b = curve[i];
      return a[1] + (b[1] - a[1]) * (rpm - a[0]) / (b[0] - a[0]);
    }
  }
  return curve[curve.length - 1][1];
}

// ---------------------------------------------------------------------------------------------
export class Vehicle {
  /**
   * @param phys  PhysicsWorld
   * @param cfg   vehicle JSON (see CLAUDE.md schema)
   * @param spawn {x, y, angle?}  y = ground height under the vehicle (tyres are placed just above it)
   */
  constructor(phys, cfg, spawn = { x: 0, y: 0 }) {
    this.phys = phys;
    this.cfg = resolveRig(cfg);   // per-rig tuning block -> the fields read below (engine/rig.js)
    this.m7 = (this.cfg.model | 0) >= 7;   // step 7 rig model (docs/rigs.md): full drive reaction, one ratio per gear, engine inertia on the shaft, sway bars, LSD
    this.resetControls();
    this.rpm = 0;               // engine OFF on spawn (key ignition cranks it)
    this.engineTorque = 0;      // N*m at the crank (requested)
    this.wheelTorque = 0;       // N*m total at the wheels actually delivered last step (forward +)
    this.reverse = false;
    this.spawn = { x: spawn.x, y: spawn.y, angle: spawn.angle || 0, z: spawn.z || 0 };
    this.steerCfg = { ...DEFAULT_STEER, ...(cfg.steer || {}) };
    this.diveCfg = { ...DIVE, ...(cfg.dive || {}) };
    this.z = clamp(this.spawn.z, -TRAIL.half, TRAIL.half);   // trail position (m, + = right / near)
    this.roll = 0; this.rollV = 0; this.tip = null; this.rollDy = 0; this.fell = false; this.offEdge = false;   // edge tip-over (+ roll = right side down)
    this.yaw = 0;               // heading (rad, + = nose right)
    this.steerAngle = 0;        // front-wheel steer angle (rad)
    this.vz = 0;                // lateral speed (m/s)
    this._winchDown = false;
    this._winchSteps = 0;
    this._winchWasAttached = false;
    this._state = null;
    this.hcCfg = { ...DEFAULT_HARDCORE, ...(cfg.hardcore || {}) };
    this.fuelCfg = { ...DEFAULT_FUEL, ...(cfg.fuel || {}) };
    this.hc = freshDamage();
    this.hc.fuel = phys.tank ?? 1;
    // per-run fuel ledger (tank fractions; never cleared by reset / repair: a new run builds a new Vehicle): burned by the engine,
    // added by refuel zones, seconds spent filling (the glue pauses the level timer for them)
    this.fuelUsed = 0; this.fuelAdded = 0; this.refuelTime = 0; this.refuelling = false;
    this._climb = 0;            // climb angle in the drive direction (deg, + = uphill), set each step
    this._build();
    this._pre = dt => this._preStep(dt);
    this._post = dt => this._postStep(dt);
    this._sub = (h, k) => this._subStep(h, k);
    this._impAcc = [0, 0, 0, 0];   // driveline impulse summed over the world sub-steps of one base step
    phys.preStep.push(this._pre);
    phys.postStep.push(this._post);
    phys.subStep.push(this._sub);
  }

  // -- construction ----------------------------------------------------------------------------
  _build() {
    const { phys, cfg } = this, world = phys.world, c = cfg.chassis, wc = cfg.wheels;
    const g = Math.abs(phys.gravity.y);
    const xf = cfg.axles[0].mount[0], xr = cfg.axles[1].mount[0];
    const loadF = c.mass * g * (c.com[0] - xr) / (xf - xr) / 2;      // static load per front wheel
    const loadR = c.mass * g * (xf - c.com[0]) / (xf - xr) / 2;
    this.wheelbase = xf - xr; this._rearLx = xr;                    // heading pivot (rear axle, chassis-local x)
    this.halfTrack = cfg.track / 2;                                 // wheel-centre |lz| (m)
    this.tyreWidth = wc.width;
    // runtime tyre set (peak mu, peak slip, spin floor, Crr, relaxation length, wheel inertia): every wheel's tire.set points at
    // this one object, so setTyre (swap / blend, e.g. air-down) takes effect on the next sub-step
    this.tyre = tyreSet(wc); this.tyreBase = tyreSet(wc);
    // tyre air (TUNING.air, _airStep): sim state. psi = the pressure now, k = share of the road -> crawl deflection (0 = road: the
    // tyre set IS the base set), flow -1 letting air out / +1 compressor / 0, wait = why a requested change is not moving
    // ('move' | 'engine' | null). The crawl set is the rig's base set x TUNING.air mul + add.
    this.airCfg = cfg.air || TUNING.air; this.tyreAired = airedTyre(this.tyreBase, this.airCfg); this._tyreMix = {};
    this.air = { psi: this.airCfg.psi[0], k: 0, flow: 0, wait: null };
    this._zs = { lo: 0, hi: 0 };      // chassis z span (partial-log contacts; set in _lateralSync: z ± the drawn chassis half-width)
    // yawed chassis: its z span at world x (the nose of a truck angled away from a boulder misses it); one reused object
    const zAt = { zs: { lo: 0, hi: 0 } };
    this._zsAt = x => { const s = this._chassisZ(x, this.z, this.yaw); zAt.zs.lo = s[0]; zAt.zs.hi = s[1]; return zAt; };

    // corner suspension, per axle from the rig's tuning block (truck JSON `tuning.axles`, engine/rig.js): compression x from full
    // droop (the strap), F(x) = F0 + k0 (x + prog x³ / (3 T²)) (+ bump stop past xb), static x = sag·T; mC = static corner mass
    this.axleInfo = cfg.axles.map((ax, i) => {
      const s = ax.suspension, n = Math.hypot(ax.axis ? ax.axis[0] : 0, ax.axis ? ax.axis[1] : 1);
      const axis = ax.axis ? [ax.axis[0] / n, ax.axis[1] / n] : [0, 1];
      const T = s.travel, mC = (i === 0 ? loadF : loadR) / g, k0 = s.stiffness, mu = s.unsprungMass, kt = s.tyreStiffness;
      return { axis, p: 0, cStatic: s.sag * T, travel: T, mC, k0, prog: s.progression, F0: s.preload, hz: Math.sqrt(k0 / mC) / (2 * Math.PI),
        cb: s.damping, cr: s.reboundDamping, dV: s.digressV, dG: s.digress, kb: s.bumpStopStiffness, bAt: 1 - s.bumpStopLength / T,
        mu, kt, ct: s.tyreDamping, tMax: wc.maxDefl, defl: (mC + mu) * g / kt, arb: s.arb || 0, arbDisc: !!s.arbDisc };
    });
    const a0 = this.axleInfo[0], m0 = cfg.axles[0].mount;
    const wheelY = m0[1] + a0.axis[1] * a0.cStatic;
    this.rideOffset = wc.radius - a0.defl + 0.02 - wheelY;             // chassis origin above ground (tyre squat included)
    // roll DOF (rad, + = right / near side down) of the sprung body on its 4 corners: I = pitch inertia x (W² + H²) / (L² + H²)
    let bx0 = INF, bx1 = -INF, by0 = INF, by1 = -INF;
    for (const sh of c.shapes) for (const q of sh.points) { bx0 = Math.min(bx0, q[0]); bx1 = Math.max(bx1, q[0]); by0 = Math.min(by0, q[1]); by1 = Math.max(by1, q[1]); }
    const BL = bx1 - bx0, BH = by1 - by0, BW = 2 * this.halfTrack;
    this.rollI = TUNING.suspension.rollI * c.inertia * (BW * BW + BH * BH) / (BL * BL + BH * BH);
    this.sRoll = 0; this.sRollV = 0;

    // belly lane: the chassis rides the shared ground AND a lane collider at the highest trail surface under its own width
    // (zone steps / shelves / berms: it high-centres on a block it straddles instead of sinking through it)
    let hl = 0; for (const s of c.shapes) for (const q of s.points) hl = Math.max(hl, Math.abs(q[0]));
    this.belly = phys.addLane(this.z, 0);
    this.belly.belly = Math.max(0.3, 0.8 * (this.halfTrack - this.tyreWidth / 2 - 0.1)); this.belly.win = hl + 0.6; this.belly.r = hl;
    { const bx = this._box(); this.belly.bx0 = bx.x0; this.belly.bx1 = bx.x1; }   // drawn body length (yawed section, physics _bellyAt)
    this.belly.bodyW = Math.max(this.belly.belly, this.halfTrack - this.tyreWidth / 2 - 0.1);   // drawn body panels' half-width (renderer _dims B): edge contact
    this._bellyTau = 0; this.vSlide = 0;                              // belly contact roll torque (N·m) / edge-profile side slide (m/s)
    const bellyMask = (0xffff & ~LANES) | this.belly.bit;
    this._bellyMask = bellyMask;
    const sp = this.spawn, ps = this._pose(sp.angle);
    this.chassis = world.createBody({
      type: 'dynamic', angle: ps.ang,
      position: Vec2(sp.x - Math.sin(sp.angle) * ps.off, sp.y + Math.cos(sp.angle) * ps.off),
      allowSleep: false, angularDamping: 0.05,
    });
    this.chassis.setUserData({ kind: 'chassis', contacts: [] });
    phys.track(this.chassis);
    // chassis.collide: collision-only parts (e.g. the roof-rack top strip): fixtures like the shapes, but not body panels and not
    // in the body box (roll inertia, water box, intake), so mass / COM / inertia (setMassData) and every derived number stay put
    for (const s of [...c.shapes, ...(c.collide || [])]) {
      this.chassis.createFixture({
        shape: new planck.PolygonShape(s.points.map(p => Vec2(p[0], p[1]))),
        density: 0, friction: c.friction, restitution: c.restitution ?? 0.05,
        filterGroupIndex: -1, filterCategoryBits: CAT.VEHICLE, filterMaskBits: bellyMask,
        userData: { bodyMu: c.friction, part: s.kind, zs: this._zs, zsAt: this._zsAt },
      });
    }
    this.chassis.setMassData({
      mass: c.mass, center: Vec2(c.com[0], c.com[1]),
      I: c.inertia + c.mass * (c.com[0] * c.com[0] + c.com[1] * c.com[1]),
    });

    this.wheels = [];
    cfg.axles.forEach((ax, ai) => {
      const info = this.axleInfo[ai], s = ax.suspension;
      const axisL = Vec2(info.axis[0], info.axis[1]);
      const mountL = Vec2(ax.mount[0], ax.mount[1]);                              // full droop
      const freeL = Vec2(mountL.x - axisL.x * info.p, mountL.y - axisL.y * info.p); // spring free point
      for (const side of ['L', 'R']) {
        const freeW = this.chassis.getWorldPoint(mountL);              // joint anchor: full droop (spring offset set per sub-step)
        const body = world.createBody({ type: 'dynamic', position: freeW, allowSleep: false, angularDamping: 0.02 });
        const lz = side === 'L' ? -this.halfTrack : this.halfTrack, zw = this.z + lz;
        const lane = phys.addLane(zw, this.tyreWidth);
        const tire = { side, grip: this.tyre.mu, set: this.tyre, loose: false, bite: TUNING.slip.breakLoose, z: zw, w: this.tyreWidth, lane, kt: info.kt, ct: info.ct, tMax: info.tMax };   // kt/ct/tMax: soft tyre contact (physics preSolve)
        body.createFixture({
          shape: new planck.CircleShape(wc.radius), density: 0, friction: 1, restitution: 0,
          filterGroupIndex: -1, filterCategoryBits: CAT.VEHICLE, filterMaskBits: (0xffff & ~(CAT.GROUND | LANES)) | lane.bit,
          userData: { tire },
        });
        body.setMassData({ mass: info.mu, center: Vec2(0, 0), I: this.tyre.inertia });   // unsprung corner mass (TUNING.suspension.unsprung)
        body.setUserData({ kind: 'wheel', contacts: [] });
        phys.track(body);
        const joint = world.createJoint(new planck.WheelJoint(
          { enableMotor: true, maxMotorTorque: 0, motorSpeed: 0, frequencyHz: 4, dampingRatio: 0.5, collideConnected: false },
          this.chassis, body, freeW, this.chassis.getWorldVector(axisL)));
        // hard travel limits (full droop / full bump) as one-sided rope joints along the axis
        const droop = world.createJoint(new planck.RopeJoint({
          maxLength: STOP_ARM, collideConnected: false,
          localAnchorA: Vec2(mountL.x + axisL.x * STOP_ARM, mountL.y + axisL.y * STOP_ARM), localAnchorB: Vec2(0, 0),
        }, this.chassis, body));
        const bump = world.createJoint(new planck.RopeJoint({
          maxLength: STOP_ARM + s.travel, collideConnected: false,
          localAnchorA: Vec2(mountL.x - axisL.x * STOP_ARM, mountL.y - axisL.y * STOP_ARM), localAnchorB: Vec2(0, 0),
        }, this.chassis, body));
        this.wheels.push({
          sagAdd: 0, stopF: 0, stopPk: 0,                    // step 8 hooks: lost ride height (m), bump-stop force now / peak since reset (N)
          body, joint, droop, bump, side, axle: ai, name: ax.name + side, sus: s, info, tire, lane, lx: ax.mount[0], lz, z: zw, shift: 0, rOff: 0, oSp: 0, comp: info.cStatic, compV: 0,
          freeL, mountL, axisL, brakeBias: ax.brakeBias ?? 1,
          shockTopL: ax.shockTop ? Vec2(ax.shockTop[0], ax.shockTop[1])
            : Vec2(mountL.x + axisL.x * (s.travel + 0.5), mountL.y + axisL.y * (s.travel + 0.5)),
          linkPivotL: ax.linkPivot ? Vec2(ax.linkPivot[0], ax.linkPivot[1]) : Vec2(mountL.x * 0.3, mountL.y + 0.3),
          travel: 0, speed: 0, load: 0, surface: null, driveTorque: 0, springForce: 0,
        });
      }
    });
    // converter stall torque: just holds a bogAngle° grade from a standstill (wheel torque, N*m)
    this.mass = c.mass + 2 * (this.axleInfo[0].mu + this.axleInfo[1].mu);   // sprung + unsprung
    this.tcCap = this.mass * g * Math.sin(this.hcCfg.bogAngle * Math.PI / 180) * wc.radius;
    this.gears = gearsFor(this.cfg.drivetrain);
    this.weight = this.mass * g;                                      // N: engine braking in g (TUNING.gears brakeG)
    this.driveline = world.createJoint(new DrivelineJoint(this.chassis, this.wheels.map(w => w.body)));
    if (this.m7) {                                                // model 7: the whole drive torque reacts on the chassis; diffs from the rig data
      const df = cfg.drivetrain.diff || {}, dl = this.driveline;
      dl.rho = 1;
      dl.lsd[0] = df.front === 'lsd' ? df.lsd ?? 0 : 0; dl.lsd[1] = df.rear === 'lsd' ? df.lsd ?? 0 : 0;
      dl.lsdPre[0] = dl.lsd[0] > 0 ? df.lsdPre ?? 0 : 0; dl.lsdPre[1] = dl.lsd[1] > 0 ? df.lsdPre ?? 0 : 0;
    }
    this.winch = phys.createWinch(this.chassis, cfg.winch);
    this._placeWheels();
  }

  /** Swap the runtime tyre set (any TYRE_KEYS subset; e.g. blendTyre(car.tyreBase, aired, k)). Deterministic: call it from the
   *  sim side (controls / actions), not from render code. */
  setTyre(set) {
    const t = this.tyre, i0 = t.inertia, s0 = t.stiff, d0 = t.deflMax, c0 = t.comp;
    for (const k of TYRE_KEYS) if (set[k] != null) t[k] = set[k];
    if (t.stiff !== s0 || t.deflMax !== d0 || t.comp !== c0) for (const w of this.wheels) {   // carcass: spring rate (x stiff / compliance), damping (same zeta), soft range
      w.tire.kt = w.info.kt * t.stiff / t.comp; w.tire.ct = w.info.ct * Math.sqrt(t.stiff / t.comp); w.tire.tMax = w.info.tMax * t.deflMax;
    }
    if (t.inertia !== i0) for (const w of this.wheels) w.body.setMassData({ mass: w.info.mu, center: Vec2(0, 0), I: t.inertia });
  }

  /** Tyre air, once per step (TUNING.air): the pressure moves toward the requested preset (controls.air) only while the rig is
   *  stopped (chassis + every tread), and up only with the engine running (compressor). Any pressure in between is a valid
   *  state: driving off just stops the change, it carries on at the next stop. The tyre set follows the pressure. */
  _airStep(dt) {
    const A = this.airCfg, a = this.air, P = A.psi, n = P.length - 1, want = P[clamp(this.controls.air | 0, 0, n)];
    a.flow = 0; a.wait = null;
    if (a.psi === want) return;
    const R = this.cfg.wheels.radius, v = this.chassis.getLinearVelocity(), wc = this.chassis.getAngularVelocity();
    let still = v.x * v.x + v.y * v.y < A.vStop * A.vStop && !this.falling && !this.tip;
    if (still) for (const w of this.wheels) if (Math.abs(w.body.getAngularVelocity() - wc) * R >= A.wStop) { still = false; break; }
    if (!still) { a.wait = 'move'; return; }
    const span = P[0] - P[n];
    if (want < a.psi) { a.psi = Math.max(want, a.psi - span / A.downS * dt); a.flow = -1; }
    else if (!this.engineRunning()) { a.wait = 'engine'; return; }
    else { a.psi = Math.min(want, a.psi + span / A.upS * dt); a.flow = 1; }
    a.k = airK(a.psi, A);
    this.setTyre(a.k > 0 ? blendTyre(this.tyreBase, this.tyreAired, a.k, this._tyreMix) : this.tyreBase);
  }
  /** Jump to a pressure preset at once (tests, tools): 0 road | 1 trail | 2 crawl. Sets the request (controls.air) too. */
  setAir(i) {
    const A = this.airCfg, a = this.air; i = clamp(i | 0, 0, A.psi.length - 1);
    this.controls.air = i; a.psi = A.psi[i]; a.k = airK(a.psi, A); a.flow = 0; a.wait = null;
    this.setTyre(a.k > 0 ? blendTyre(this.tyreBase, this.tyreAired, a.k, this._tyreMix) : this.tyreBase);
  }

  /** Placement pose on a ground slope `a` (rad): {off = chassis origin above the ground along its normal, ang = chassis angle};
   *  sets _cPlace (compression per axle). Old model / flat ground: the flat static pose. Model 7 on a grade: the static pose ON
   *  that grade (axle loads from the sprung CoM, each spring + tyre at its own compression, the body pitched by the difference):
   *  a rig placed there with locked wheels does not pitch-settle, roll back with the pitch and break its tyres loose. */
  _pose(a) {
    const P = this._poseO || (this._poseO = { off: 0, ang: 0 }), cp = this._cPlace || (this._cPlace = [0, 0]), A = this.axleInfo;
    cp[0] = A[0].cStatic; cp[1] = A[1].cStatic; P.off = this.rideOffset; P.ang = a;
    if (!this.m7 || Math.abs(a) < 0.02) return P;
    const c = this.cfg.chassis, ax = this.cfg.axles, xf = ax[0].mount[0], xr = ax[1].mount[0], L = xf - xr, g = Math.abs(this.phys.gravity.y), W = c.mass * g, R = this.cfg.wheels.radius;
    let d = 0, hf = 0, hr = 0;
    for (let it = 0; it < 4; it++) {
      const t = a + d, hub = (ax[0].mount[1] + cp[0] + ax[1].mount[1] + cp[1]) / 2, Wn = W * Math.cos(t);
      // (the along-slope pull is held at the tyre patches: brakes / gear react the wheel torque on the body, so its arm is the CoM height over the ground)
      const Nf = clamp(W * (Math.cos(t) * (c.com[0] - xr) - Math.sin(t) * (c.com[1] - hub + R)) / L, 0, Wn) / 2, Nr = Wn / 2 - Nf;
      for (let i = 0; i < 2; i++) {
        const I = A[i], T = I.travel, xb = I.bAt * T, N = i ? Nr : Nf; let lo = 0, hi = T;
        for (let k = 0; k < 30; k++) { const x = (lo + hi) / 2, q = x / T, F = I.F0 + I.k0 * (x + I.prog / 3 * x * q * q) + (x > xb ? I.kb * (x - xb) : 0); if (F < N) lo = x; else hi = x; }
        cp[i] = lo;
        const h = R - Math.min(I.tMax, (N + I.mu * g * Math.cos(t)) / I.kt) - (ax[i].mount[1] + lo);   // chassis origin line above the ground at this axle
        if (i) hr = h; else hf = h;
      }
      d = Math.atan2(hf - hr, L);
    }
    P.ang = a + d; P.off = hr + (hf - hr) * (0 - xr) / L + 0.02;
    return P;
  }

  _placeWheels() {
    this._lateralSync();
    for (const w of this.wheels) {
      const c = this._cPlace[w.axle];
      w.body.setTransform(this.chassis.getWorldPoint(Vec2(w.mountL.x + w.shift + w.axisL.x * c, w.mountL.y + w.axisL.y * c)), 0);
      w.body.setLinearVelocity(this.chassis.getLinearVelocity());
      w.body.setAngularVelocity(0);
      w.tire.loose = false; w.tire.bite = TUNING.slip.breakLoose; w.tire.slip = 0; w.tire.lam = 0;   // placed = hooked up (no stale slip after a respawn)
      w.stopF = 0; w.stopPk = 0;
    }
    if (this.driveline) this.driveline.flyOn = false;
  }

  /** Respawn: teleport (default = spawn, trail centre) AND repair every hardcore failure / damage. */
  reset(x = this.spawn.x, y = this.spawn.y, angle = this.spawn.angle, z = this.spawn.z) {
    this.repair();
    this.resetControls();
    if (this.air && this.air.psi !== this.airCfg.psi[0]) this.setAir(0);   // a restart = road pressure (a checkpoint respawn / tow keeps it)
    this.z = clamp(z, -TRAIL.half, TRAIL.half);
    this._teleport(x, y, angle);
    this._edgeClear(); this._grace = 0;
  }

  /** Fresh driver inputs: pedals off, 2WD, range H, lockers open; also clears the applied driveline state (no carried-over shift). */
  resetControls() {
    this.controls = { throttle: 0, brake: 0, reverse: false, fourWD: false, lockF: false, lockR: false, low: false, range: 'H', winch: 0, steer: 0, ignition: 0, air: 0 };   // air: tyre pressure preset 0 road | 1 trail | 2 crawl
    this._key = 0;                                   // last seen controls.ignition (each change = one key turn)
    if (this.driveline) { this.driveline.fourWD = false; this.driveline.lockF = false; this.driveline.lockR = false; }
    this._range = 'H'; this.pendingRange = null;     // committed transfer-case range + a shift waiting for its gate (speed / gas)
    this._gate = 'H'; this._gRev = false; this.neutral = false;   // H-gate shifter (controls.gate): committed slot, direction of the last drive slot
    this._thr = 0;                                   // applied throttle (per-gear ramp up, instant release)
    this._4wd = false; this.fourWDPending = false;   // 4WD engaged / requested but waiting (too fast, or a wheel spinning in the air)
    this._lockOut = false; this.lockAuto = false;    // e-locker auto-out above TUNING.locks.offKmh (HUD flashes while requested)
    this._yawMul = 1;                                // locker yaw-rate penalty on hard ground (TUNING.locks)
    this._drv = { mode: 0, sgn: 1, sRed: 0, Tw: 0, Tb: 0, Ts: 0, alpha: 0, dec: 0, Ie: 0, sLock: 0 };   // per-step drive request, applied per sub-step
    this._creep = false;              // idle governor creep (TUNING.engDrag creepG) active
    this._spawnHold = 1;                             // spawn in N: held until the first gear (2 = N seen)
    this._startHold = false; this._flat = true; this.holding = false;   // gas-off brake hold (TUNING.hold): after a key start / flat / past the rim
  }

  /** Chassis z span [lo, hi] at world x for trail pose (z, yaw) = the cross-section of the DRAWN chassis (renderer _tz: local
   *  (s, t) -> x = s·cos yaw − t·sin yaw, z = z + s·sin yaw + t·cos yaw), a rectangle s in the chassis box [x0, x1], |t| <= the
   *  inner tyre faces (halfTrack − tyreWidth/2: body panels + axle housings). Empty (lo > hi) where the drawn chassis does not
   *  reach x. The old ±halfTrack·cos yaw span reached a tyre half-width + 0.1 m past the drawn body: a partial boulder
   *  beside the body blocked the truck with a visible gap (ghost contact). */
  _chassisZ(x, z, yaw) {
    const p = this.chassis.getPosition(), a = this.chassis.getAngle(), bx = this._box(), W = this._chW();
    const X = (x - p.x) / Math.max(0.3, Math.cos(a)), cy = Math.cos(yaw), sy = Math.sin(yaw), s = this._czs || (this._czs = [0, 0]);
    let t0 = -W, t1 = W;
    if (Math.abs(sy) > 1e-6) { const u = (bx.x0 * cy - X) / sy, v = (bx.x1 * cy - X) / sy; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); }
    else if (X < bx.x0 || X > bx.x1) t1 = -Infinity;
    if (t1 < t0) { s[0] = Infinity; s[1] = -Infinity; return s; }   // not under the chassis at x: misses everything
    const c = z + X * sy / cy; s[0] = c + t0 / cy; s[1] = c + t1 / cy; return s;
  }
  /** Drawn chassis half-width (body + axle housings, between the tyres' inner faces): chassis collision z extent. */
  _chW() { return Math.max(this.belly ? this.belly.belly : 0.3, this.halfTrack - this.tyreWidth / 2); }

  /** Wheel anchors (chassis x) + world z of every wheel / lane from the current z, yaw. */
  _lateralSync() {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const cw = this._chW(); this._zs.lo = this.z - cw; this._zs.hi = this.z + cw;
    for (const w of this.wheels) {
      const s = w.lx * (cy - 1) - w.lz * sy;
      if (s !== w.shift) { w.shift = s; this._anchors(w); }
      w.z = this.z + w.lx * sy + w.lz * cy;
      w.tire.z = w.z;
      if (!this.tip) w.lane.z = w.z;   // tipping: the truck pivots about the rim (drawn), its tyres lift off -- the lanes keep the profile
                                       // they had (the far tyres sliding out with the swing rammed the berm into their bump stops)
      w.tire.h = this.yaw + (w.axle === 0 ? this.steerAngle : 0);   // tyre heading: its footprint's z shifts along x (physics _preSolve)
      // footprint reach along x: the tread runs ±R along the heading = ±R·cos h in x, so its z reaches ±R·sin h (lanes sample
      // z + dx·tan h; reaching ±R in x overshot to R·tan h: 2.4 R sideways at a 67° steered heading)
      w.lane.x = w.body.getPosition().x; w.lane.r = this.cfg.wheels.radius * Math.abs(Math.cos(w.tire.h)); w.lane.rv = this._sideH();
      if (!this.tip) w.lane.h = w.tire.h;   // every step (a quantised heading moved the footprint's zq in steps); frozen with lane z while tipping
    }
    const bl = this.belly; bl.x = this.chassis.getPosition().x;
    if (!this.tip) { bl.z = this.z; bl.h = this.yaw; bl.tilt = Math.sin(this.sRoll || 0); }   // tipping: the belly on the rim is the pivot (lane held)
  }

  /** Steering / heading / trail position (kinematic layer over the planck x-y plane), then sync anchors + lanes. */
  _lateral(dt) {
    const S = this.steerCfg, T = TRAIL, vx = this.chassis.getLinearVelocity().x;
    if (this.falling) {                                               // committed fall: every rate carries on from the tip (no snap)
      const f = this.falling, sd = f.side;
      f.t += dt;
      // roll: keeps its rate, eases to a stop at rMax (decelerates only as hard as needed, at least FALL.rollDecel)
      const rMax = sd < 0 ? FALL.rollMaxFar : FALL.rollMax, r = Math.abs(this.roll), left = rMax - r;
      let w = Math.abs(this.rollV);
      if (f.plunge && w < f.plunge && left > 0.3 * rMax) w = Math.min(f.plunge, w + FALL.rollDecel * dt);   // plunge: the roll builds from rest
      if (left <= 1e-6) w = 0;
      else if (w * w > 2 * FALL.rollDecel * left) w = Math.max(0, w - w * w / (2 * left) * dt);
      this.roll = sd * Math.min(rMax, r + w * dt); this.rollV = sd * w;
      // sideways: the pivot's outward speed carries on, pushed out until the truck is clear of the rim (never drops 'through'
      // the trail; far side: it goes down behind the cliff), then it decays
      const zt = TRAIL.rim + this.halfTrack + 0.3;
      if (sd * this.z < zt) { const u = sd * f.vz; f.vz = sd * (u < FALL.zOut ? Math.min(FALL.zOut, u + FALL.azOut * dt) : Math.max(FALL.zOut, u - FALL.azOut * dt)); }   // faster (a yawed plunge): eased down, no step
      else f.vz *= Math.exp(-FALL.vzDrag * dt);
      this.vz = f.vz; this.z += f.vz * dt;
      this.yaw *= Math.exp(-0.5 * dt);
      // forward speed bleeds off; heavy front end: the nose drops as it goes over (pitch toward −noseDown, eased spin)
      const A = this.chassis, dirX = this.reverse ? -1 : 1, aTgt = -dirX * FALL.noseDown, da = aTgt - A.getAngle(), kx = Math.exp(-FALL.vxDrag * dt);
      const v = A.getLinearVelocity(); A.setLinearVelocity(Vec2(v.x * kx, v.y));
      for (const q of this.wheels) { const u = q.body.getLinearVelocity(); q.body.setLinearVelocity(Vec2(u.x * kx, u.y)); }
      A.setAngularVelocity(A.getAngularVelocity() + (clamp(2.2 * da, -FALL.noseRate, FALL.noseRate) - A.getAngularVelocity()) * Math.min(1, 3 * dt));
      this._lateralSync();
      this._edgeSync();
      return;
    }
    const st = clamp(this.controls.steer || 0, -1, 1), dir = Math.abs(vx) > 0.3 ? Math.sign(vx) : this.reverse ? -1 : 1;
    // released: caster self-centring only while rolling (rate grows with speed, full at 2 m/s): the wheels counter-steer
    // against the heading. Parked + released = the wheels stay where they were left (like a real parked truck).
    const roll = Math.min(1, Math.abs(vx) / 2);
    // released: the wheels ease back (caster: exponential, time constant 1/caster s at speed, capped at release·rack rad/s); the
    // heading is NOT pulled back to the trail axis: it keeps whatever the wheels leave it at (the driver steers it straight)
    const tgt = st * S.maxSteer;   // released: wheels ease to straight (never past it: no counter-steer overshoot)
    // steering rate limit: moves from the first step, centre -> full lock ~0.4 s rolling, ~0.53 s standing (the tyres scrub: rackStill, gone by 1.5 m/s)
    const still = S.rackStill + (1 - S.rackStill) * clamp((Math.abs(vx) - 0.2) / 1.3, 0, 1);
    const rate = S.rack * still * (this.driveline && this.driveline.fourWD ? TUNING.fourWD.rack : 1) * (st ? 1 : roll * S.release), dS = tgt - this.steerAngle;   // 4WD steers heavier
    this.steerAngle += clamp(st ? dS : dS * (1 - Math.exp(-S.caster * roll * dt)), -rate * dt, rate * dt);
    // heading inertia: the yaw rate builds toward the bicycle-model rate over yawLag s (a heavy truck doesn't pivot instantly)
    let yr0 = vx / Math.cos(this.yaw) * Math.tan(this.steerAngle) / this.wheelbase * this._yawMul, yaw0 = this.yaw;
    this.yawRate = (this.yawRate || 0) + (yr0 - (this.yawRate || 0)) * (1 - Math.exp(-dt / Math.max(1e-3, S.yawLag)));
    const vh = Math.abs(vx), ku = clamp((vh - S.crawlV0) / (S.crawlV1 - S.crawlV0), 0, 1), ks = clamp((vh - S.slowV0) / (S.slowV1 - S.slowV0), 0, 1);
    const capV = this.tip ? Math.max(S.maxYaw, Math.abs(this.yaw)) : S.crawlYaw + (S.maxYaw - S.crawlYaw) * ku * ku * (3 - 2 * ku)
      + Math.max(0, S.slowYaw - S.crawlYaw) * (1 - ks * ks * (3 - 2 * ks));   // walking pace: up to slowYaw, back to crawlYaw by slowV1   // tipping over the rim: the limit never closes on it   // crawl: wide heading limit, closing with speed
    const cp = capV, cn = capV, YC = this._yawCaps || (this._yawCaps = [cn, cp]);   // per side (- / +)
    // closing: its rate builds at yawCapAcc rad/s² up to yawCapEase rad/s (a closing limit that grabbed the heading at full rate
    // stepped the rear-axle pivot's sideways speed: a z jolt)
    const YR = this._yawCapR || (this._yawCapR = [0, 0]), cap = [cn, cp];
    for (let k = 0; k < 2; k++) {
      if (cap[k] >= YC[k]) { YC[k] = cap[k]; YR[k] = 0; continue; }
      const cur = Math.max(0, k ? this.yaw : -this.yaw);                // closing on air (above the heading): drop to the heading,
      if (YC[k] > cur) { YC[k] = Math.max(cap[k], cur); YR[k] = 0; continue; }   // its rate builds from 0 once it meets it
      YR[k] = Math.min(S.yawCapEase, YR[k] + S.yawCapAcc * dt); YC[k] = Math.max(cap[k], YC[k] - YR[k] * dt);
    }
    this.yawRate += this._edgeTug(vx) * dt;                            // the lip / berm face pushing each front tyre: steering resistance
    const yawFree0 = this.yaw + this.yawRate * dt;
    let yaw = clamp(yawFree0, -YC[0], YC[1]);
    const yawFree = yaw;
    let vz = vx * Math.tan(yaw), z = (this.tip ? this.z - this.tip.sw : this.z) + vz * dt;   // tipping: from the base z (swing added below)
    // the heading turns about the REAR axle (bicycle model: the rear tyres roll along the heading and track inside the
    // fronts), not the chassis centre -- turning about the centre swung the rear tyres sideways out into boulders / shelves
    // when steering away from them (rear clipped the wall, the truck got thrown or stuck)
    if (dt > 0 && yaw !== yaw0) { const pv = -this._rearLx * (Math.sin(yaw) - Math.sin(yaw0)); z += pv; vz += pv / dt; }
    // a closing heading limit (speed / edge) that would swing a tyre into something (e.g. a front tyre past the lip crest back
    // up onto it faster than the rim guard allows) waits: the heading holds this step instead of deadlocking the truck in place
    if (dt > 0 && Math.abs(yaw) < Math.abs(yaw0) - 1e-9 && Math.abs(yawFree0) > Math.abs(yaw) + 1e-9 && !this.tip && this._zBlocked(z, yaw)) {
      yaw = yaw0; vz = vx * Math.tan(yaw); z = this.z + vz * dt;
    }
    // a tyre brushing a boulder's rounded end (physics LOG.glance) is nudged out sideways instead of stopping dead
    let gl = 0;
    for (const w of this.wheels) { const g = w.tire.glance || 0; if (Math.abs(g) > Math.abs(gl)) gl = g; w.tire.glance = 0; }
    if (gl) { const m = Math.sign(gl) * Math.min(Math.abs(gl), (0.3 + 1.5 * Math.abs(vx)) * dt); z += m; vz += dt > 0 ? m / dt : 0; }
    // the edge profile pushes sideways: a tyre on a steep part of berm / lip / rim corner slides down it (rolls off the lip face)
    if (!this.tip) { const v = this._edgeSlide(dt, vz); z += v * dt; vz += v; }
    else if (this.vSlide) {                                           // tipping: the edge slide carries on and brakes out (dropping it at the
      const d = TUNING.edges.slideDecel * dt, v = this.vSlide = Math.abs(this.vSlide) <= d ? 0 : this.vSlide - Math.sign(this.vSlide) * d;   // tip start was a z-speed step)
      z += v * dt; vz += v;
    }
    // a plain edge lip holds nothing (the tyre climbs it or rolls off by geometry). Only a 'barrier' edge (level `edges`, a visible
    // rock / log rim) is a hard sideways limit: a tyre crossing its crest outward is held (z, then the heading), nose eases straight
    let held = false;
    if (this.phys.edges && this._lipCross(z, yaw)) {
      const k = Math.min(S.berm * Math.abs(vx), S.bermMax) * dt, ease = yaw > 0 ? Math.max(0, yaw - k) : Math.min(0, yaw + k);
      const sd = Math.sign(z - this.z), zTry = z;
      z = this.z; vz = 0; held = true;
      if (sd * (zTry - (this.z + vx * Math.tan(this.yaw) * dt)) > 1e-9) yaw = this.yaw;   // held: the heading never creeps deeper into it (creep + ease = sawtooth)
      if (this._lipCross(z, yaw)) yaw = this._easeOut(z, yaw, ease, (zz, yy) => this._lipCross(zz, yy));
    }
    // edge tip-over (TUNING.tip). Support = the tyres on the trail top + the belly where it rests on the rim, so hanging tyres
    // (one, two of a side, a diagonal) only droop: the truck tips only once its centre of mass is past the rim edge by `margin`
    // (the point of no return; decided from geometry, never from contacts that flicker as the truck rocks on 3 tyres). Latched:
    // a started tip never flips back. Then it pivots about the rim edge from rest (rigid body: I = m(ρ² + a² + h²)); the centre's
    // swing and the drawn drop (rollDy) are closed-form in the roll -- no drift integration that could ratchet out.
    if (!this.tip) { const sd = Math.sign(z) || 1; if (sd * z > T.rim + TUNING.tip.margin) {
      this._startTip(sd);
      // nose / tail first (|yaw| > tip.plungeYaw): its leading axle already hangs over the drop and the frame crosses the rim on a
      // diagonal: no roll-about-the-rim pivot to draw -- it plunges at once (contacts off, planck carries it; the fall's own roll /
      // nose easing). Pivoting it like a side-on tip dragged the planck frame over the rim corner and bottomed the trailing axle
      // (90-190 m/s² hits going over at 45-60°)
      if (Math.abs(this.yaw) > TUNING.tip.plungeYaw) { this._startFall(sd); this.falling.plunge = TUNING.tip.plungeRollV; }
    } }
    if (this.tip) {
      // the drive's own sideways motion carries on (base z, no velocity step at the start); the pivot swing is added on top
      const p = this.tip, sd = p.side, h = p.h, r0 = Math.abs(this.roll);
      p.zb = z;
      const a = Math.max(0, sd * p.zb - T.rim);                       // centre of mass past the pivot (rim edge)
      let w = Math.abs(this.rollV);
      w += 9.81 * (a * Math.cos(r0) + h * Math.sin(r0)) / ((this.halfTrack ** 2 + h * h) / 3 + a * a + h * h) * dt;
      const r = r0 + w * dt;
      this.roll = sd * r; this.rollV = sd * w;
      const sw = sd * (a * (Math.cos(r) - 1) + h * Math.sin(r));        // pivot swing of the centre (0 at r = 0)
      z = p.zb + sw; vz += dt > 0 ? (sw - p.sw) / dt : 0; p.sw = sw;
      const dy0 = this.rollDy, dy1 = h * (Math.cos(r) - 1) - a * Math.sin(r);
      p.dyV = dt > 0 ? (dy1 - dy0) / dt : 0;                          // drawn drop rate (handed to planck at the release)
      this.rollDy = dy1;
      // release: planck takes over the drop as drawn so far (dy0) at its current rate -- this step's drop is planck's integration
      if (r >= FALL.commit * (sd < 0 ? FALL.rollMaxFar : FALL.rollMax)) { this.rollDy = dy0; this._startFall(sd); }
    }
    // side walls (a partial log / boulder a tyre or the chassis already overlaps in x-y, a lateral rise taller than
    // S.wallStep): the truck slides along them -- z holds, then the heading change too, and the nose eases straight
    let zb = !this.tip && this._zBlocked(z, yaw);
    if (zb === 'rim') {                                               // the rim corner: advance as far as the climb allows (a hanging
      zb = true;                                                      // tyre rides up its sidewall curve onto the corner, gradually)
      for (const f of [0.5, 0.25, 0.125, 0.0625]) {
        const zf = this.z + (z - this.z) * f;
        if (!this._zBlocked(zf, yaw)) { vz = dt > 0 ? (zf - this.z) / dt : 0; z = zf; zb = false; break; }
      }
    }
    if (zb) {
      const k = Math.min(S.berm * Math.abs(vx), S.bermMax) * dt, ease = yaw > 0 ? Math.max(0, yaw - k) : Math.min(0, yaw + k);
      const sd = Math.sign(z - this.z), zTry = z;
      z = this.z; vz = 0; held = true;
      if (sd * (zTry - (this.z + vx * Math.tan(this.yaw) * dt)) > 1e-9) yaw = this.yaw;
      if (this._zBlocked(z, yaw)) yaw = this._easeOut(z, yaw, ease, (zz, yy) => this._zBlocked(zz, yy));
    }
    this.yaw = yaw;
    // heading held / eased by the lip or a wall: rate gone (the nose-easing step is a correction, NOT a rate to carry on: carried, it
    // swung the heading back and forth every step = the yaw flip-flop / jitter against boulders and the edge); ±maxYaw stop:
    // the clamped rate
    this.yawRate = (held && yaw !== yawFree) || !(dt > 0) ? 0 : (yaw - yaw0) / dt;   // held but turning away freely: rate kept
    this.vz = vz;
    this.z = z;
    this._lateralSync();
    this._edgeSync();
  }

  /** Sideways push of the edge profile (m/s slide speed this step): every loaded tyre on the berm / lip / rim corner feels the
   *  envelope slope s under its rounded section (trail.js edgeEnvSlope; the slope at the touching point) as a downhill force
   *  N·s; its side grip holds TUNING.edges.sideMu·N of it, the excess accelerates the truck sideways. With no excess the slide
   *  brakes at slideDecel. Berm slopes (< sideMu) hold a parked truck; the steep lip faces and the rim corner roll a tyre off.
   *  A drive pushing the truck UP the slope (heading speed vk against the push, full at climbV m/s) wins: the tyre climbs. */
  _edgeSlide(dt, vk = 0) {
    const E = TUNING.edges, hw = this.tyreWidth / 2, rs = Math.min(TRAIL.treadIn, hw), ED = this.phys.dyZones.edges;
    let F = 0;
    if (!this.falling) for (const w of this.wheels) {
      if (!(w.load > 0) || w.offEdge || Math.abs(w.z) + hw < TRAIL.edge) continue;
      const s = clamp(edgeEnvSlope(TRAIL, ED, w.body.getPosition().x, w.z, hw, rs, this._sideH()), -E.slopeMax, E.slopeMax), ex = Math.abs(s) - E.sideMu;
      if (ex > 0) F -= Math.sign(s) * ex * w.load;
    }
    if (F * vk < 0) F *= Math.max(0, 1 - Math.abs(vk) / E.climbV);   // pushed up the face: the drive climbs it
    let v = this.vSlide + F / this.mass * dt;
    if (!F || F * v < 0) { const d = E.slideDecel * dt; v = Math.abs(v) <= d ? 0 : v - Math.sign(v) * d; }
    return (this.vSlide = clamp(v, -E.slideMax, E.slideMax));
  }

  /** Yaw acceleration (rad/s²) from the edge profile under each tyre (per wheel, at its own z): the face's downhill side force
   *  load·s (trail.js edgeEnvSlope) at the tyre's lever about the rear axle (the heading pivots there: only the fronts tug), over
   *  the truck's yaw inertia about the rear axle (m·L²/3), × TUNING.edges.yawTug. A front tyre climbing the lip's inner face is
   *  pushed back down = the heading turns away from the edge (natural steering resistance, no cap); past the crest it pulls out.
   *  Rolling forward only (× min(1, vx / 0.5)): a parked truck is held by its tyres' grip. */
  _edgeTug(vx) {
    const k = Math.min(1, Math.max(0, vx) / 0.5) * TUNING.edges.yawTug;   // driving forward only (reversing back off the edge stays straight)
    if (!(k > 0) || this.tip || this.falling) return 0;
    const hw = this.tyreWidth / 2, rs = Math.min(TRAIL.treadIn, hw), ED = this.phys.dyZones.edges, bx = this._box(), L = bx.x1 - bx.x0;
    let tau = 0;
    for (const w of this.wheels) {
      if (!(w.load > 0) || w.offEdge || Math.abs(w.z) + hw < TRAIL.edge) continue;
      const s = clamp(edgeEnvSlope(TRAIL, ED, w.body.getPosition().x, w.z, hw, rs, this._sideH()), -TUNING.edges.slopeMax, TUNING.edges.slopeMax);
      tau -= w.load * s * (w.lx - this._rearLx) * Math.cos(this.yaw);
    }
    return k * tau / (this.mass * L * L / 3);
  }

  /** Held against a wall / the lip: the smallest nose-easing step (¼, ½ or all of the way to `ease`) that frees the heading,
   *  else the old heading. Graded, so sliding along a wall eases smoothly instead of a creep-and-snap sawtooth. */
  _easeOut(z, yaw, ease, blocked) {
    for (const f of [0.25, 0.5, 1]) { const y = yaw + (ease - yaw) * f; if (!blocked(z, y)) return y; }
    return this.yaw;
  }

  /** Would trail position (z, yaw) carry a tyre's outer edge outward across the crest of a 'barrier' edge (from inside it)? */
  _lipCross(z, yaw) {
    const L = TRAIL.lipZ - this.tyreWidth / 2, s1 = Math.sin(yaw), c1 = Math.cos(yaw), s0 = Math.sin(this.yaw), c0 = Math.cos(this.yaw), P = this.phys;
    for (const w of this.wheels) {
      const a = Math.abs(this.z + w.lx * s0 + w.lz * c0), b = Math.abs(z + w.lx * s1 + w.lz * c1);
      if (a <= L + 1e-6 && b > L && b > a && P.edgeTypeAt(w.body.getPosition().x, w.z) === 'barrier') return true;
    }
    return false;
  }

  /** Past the rim nothing holds the truck up: a tyre beyond rim + dropW collides only with its own (dropped) lane (back on
   *  once inside by TUNING.tip.offHyst: no filter flip-flop at the boundary), the chassis -- once tipping -- with nothing.
   *  Releasing contacts never pushes, so the body just falls. Fell = chassis FALL_DEPTH under the trail ground while over the
   *  rim (event 'fell-off' once; recover() / reset() bring it back). */
  _edgeSync() {
    const T = TRAIL, rim = T.rim, P = this.phys;
    if (this.falling) {                                               // contacts already released: only watch for the fell-off depth
      const c = this.chassis.getWorldCenter();
      if (!this.fell && c.y < P.groundAt(c.x) - FALL_DEPTH) { this.fell = true; this._event('fell-off', { side: this.falling.side > 0 ? 'R' : 'L', x: c.x, z: this.z }); }
      return;
    }
    // a tyre is judged by its load-bearing tread (inner edge, |z| − hwT; physics _laneFill drops its lane by the same line): it
    // rests on the rim until that edge is past it
    const zOff = rim + T.dropW, hy = TUNING.tip.offHyst, zH = rim + 0.15 * T.dropW, hwT = this._hwT();
    let hn = 0, hf = 0;                                               // hanging tyres per side (past the rim: no ground; hysteresis)
    for (const w of this.wheels) {
      const ze = Math.abs(w.z) - hwT;
      w.hang = w.hang ? ze > zH - hy : ze > zH;
      if (w.hang) { if (w.z > 0) hn++; else hf++; }
    }
    this._hangSide = hn ? 1 : hf ? -1 : 0;
    for (const w of this.wheels) {
      const ze = Math.abs(w.z) - hwT, off = w.offEdge ? ze > zOff - hy : ze > zOff;
      if (off === !!w.offEdge) continue;
      w.offEdge = off;
      const f = w.body.getFixtureList();
      f.setFilterData({ groupIndex: -1, categoryBits: CAT.VEHICLE, maskBits: off ? w.lane.bit : (0xffff & ~(CAT.GROUND | LANES)) | w.lane.bit });
    }
    // the belly rests on the rim until the fall (_startFall drops every contact): while tipping it is the pivot, its lane held where
    // the tip started (dropping it at the tip start let the chassis fall onto the far tyres' bump stops under the drawn pivot drop)
    const off = !!this.tip;
    if (off !== this.offEdge) {
      this.offEdge = off;
      for (let f = this.chassis.getFixtureList(); f; f = f.getNext()) f.setFilterData({ groupIndex: -1, categoryBits: CAT.VEHICLE, maskBits: this._bellyMask });
    }
    if (!this.fell && (off || this.wheels.some(w => w.offEdge))) {
      const c = this.chassis.getWorldCenter();
      if (c.y < P.groundAt(c.x) - FALL_DEPTH) { this.fell = true; this._event('fell-off', { side: this.z > 0 ? 'R' : 'L', x: c.x, z: this.z }); }
    }
  }

  /** Start the tip-over toward side sd (+1 near / -1 far): pivot about the rim edge from rest (I = m(ρ² + a² + h²), ρ² ≈ (ht² + h²)/3,
   *  a = centre of mass past the rim). h = chassis origin height above the trail top (the renderer rolls the body about it). */
  _startTip(sd) {
    let gy = 0, n = 0;
    for (const w of this.wheels) if (Math.abs(w.z) - this._hwT() <= TRAIL.rim) { gy += w.body.getPosition().y - this.cfg.wheels.radius; n++; }
    const h = clamp(n ? this.chassis.getPosition().y - gy / n : this.steerCfg.tipH, 0.3, 2);
    this.tip = { side: sd, h, zb: this.z, sw: 0, dyV: 0 };
    this.rollV = 0; this.rollDy = 0;
  }

  /** Release at the end of the tip (sd +1 near / -1 far): every contact off (body + tyres); the drawn drop (rollDy) and its rate
   *  move into the planck bodies (position + velocity), the roll and sideways speed carry on -- the hand-over shows no step. */
  _startFall(sd) {
    this.falling = { side: sd, t: 0, vz: this.vz };
    const off = { groupIndex: -1, categoryBits: CAT.VEHICLE, maskBits: 0 };
    for (let f = this.chassis.getFixtureList(); f; f = f.getNext()) f.setFilterData(off);
    for (const w of this.wheels) { w.offEdge = true; w.body.getFixtureList().setFilterData(off); }
    this.offEdge = true;
    const dy = this.rollDy, dyV = this.tip ? this.tip.dyV : 0;
    for (const b of [this.chassis, ...this.wheels.map(w => w.body)]) {
      const p = b.getPosition(), v = b.getLinearVelocity();
      b.setTransform(Vec2(p.x, p.y + dy), b.getAngle());
      b.setLinearVelocity(Vec2(v.x, v.y + dyV));
    }
    this.rollDy = 0;
  }

  /** Height (m) of the tyre section's rounded shoulder + sidewall (trail.js edgeEnv rv): TUNING.edges.sidewall × radius. */
  _sideH() { return TUNING.edges.sidewall * this.cfg.wheels.radius; }

  /** Half width of a tyre's flat tread (the rounded shoulder TRAIL.treadIn wide follows, trail.js edgeEnv): hang / off-edge flags. */
  _hwT() { return Math.max(0, this.tyreWidth / 2 - TRAIL.treadIn); }

  /** Clear the edge state (reset / recover): level, contacts restored. */
  _edgeClear() {
    if (this.falling) { this.falling = null; for (const w of this.wheels) w.offEdge = true; this.offEdge = true; }   // flags flipped: _edgeSync re-applies every filter
    this.roll = 0; this.rollV = 0; this.tip = null; this.rollDy = 0; this.fell = false; this.vSlide = 0; this._bellyTau = 0;
    for (const w of this.wheels) w.hang = false;
    this.z = clamp(this.z, -TRAIL.half, TRAIL.half);
    this._lateralSync(); this._edgeSync();
  }

  /** Would moving wheel w's lane to trail z zn, heading hN raise its collider under the tyre more than TUNING.tip.rimPen above
   *  where it is now or the tyre bottom (whichever is higher), at any lane vertex under the tyre or at the hub? (_zBlocked rim) */
  _rimRise(w, zn, hN, hw) {
    const P = this.phys, Z = P.dyZones, l = w.lane, p = w.body.getPosition(), R = this.cfg.wheels.radius, pen = TUNING.tip.rimPen;
    const rs = Math.min(TRAIL.treadIn, hw), rv = this._sideH(), lr = l.r || R, tO = Math.tan(l.h || 0), tN = Math.tan(hN), zo = l.z;
    const dEnv = x => {                                               // change of the lane surface at x (envelope + zones; noise / ruts kept)
      const g = P.groundAt(x), d = Math.max(-lr, Math.min(lr, x - p.x)), qN = zn + d * tN, qO = zo + d * tO, hwT = Math.max(0, hw - TRAIL.treadIn);
      return laneOffset(TRAIL, Z, x, g, zn, qN, hwT, false) + edgeEnv(TRAIL, Z.edges, x, zn, qN, hw, rs, 0, undefined, rv)
        - laneOffset(TRAIL, Z, x, g, zo, qO, hwT, false) - edgeEnv(TRAIL, Z.edges, x, zo, qO, hw, rs, 0, undefined, rv);
    };
    for (const c of l.chains) {
      if (!c) continue;
      const X = c.x, n = X.length, V = c.shape.m_vertices;
      if (X[n - 1] < p.x - R || X[0] > p.x + R) continue;
      let i = 0, j = n - 1;
      while (j - i > 1) { const m = (i + j) >> 1; if (X[m] <= p.x - R) i = m; else j = m; }
      let xa = NaN, ya = 0, da = 0;
      for (; i < n && X[i - 1 >= 0 ? i - 1 : 0] <= p.x + R; i++) {
        const xb = X[i], yb = V[i].y, db = dEnv(xb);
        const bot = x => p.y - Math.sqrt(Math.max(0, R * R - (x - p.x) * (x - p.x)));
        if (Math.abs(xb - p.x) <= R && yb + db > Math.max(yb, bot(xb)) + pen) return true;
        if (xa === xa && xa <= p.x && xb >= p.x && xb > xa) {         // the polyline at the hub
          const t = (p.x - xa) / (xb - xa), yo = ya + (yb - ya) * t, dn = da + (db - da) * t;
          if (yo + dn > Math.max(yo, p.y - R) + pen) return true;
        }
        xa = xb; ya = yb; da = db;
      }
    }
    return false;
  }

  /** Would trail pose (z, yaw) push a tyre or the chassis sideways into a wall? Only moves that enter one count. */
  _zBlocked(z, yaw) {
    const P = this.phys, S = this.steerCfg, cy = Math.cos(yaw), sy = Math.sin(yaw), R = this.cfg.wheels.radius, hw = this.tyreWidth / 2, hwT = this._hwT();
    const Z = P.dyZones, L = P.zLogs;
    const BR = P.bridges || [];
    for (const w of this.wheels) {
      const zn = w.lx * sy + w.lz * cy + z, zo = w.z;
      if (Math.abs(zn - zo) < 1e-9) continue;
      if (BR.length && Math.abs(zn) > Math.abs(zo)) {                   // bridge deck: the rope rails are walls for the tyres
        const px = w.body.getPosition().x;
        for (const br of BR) if (px > br.x0 - 0.3 && px < br.x1 + 0.3 && Math.abs(zn) + hw > br.rail - 0.06) return true;
      }
      const p = w.body.getPosition();
      for (const b of L) {                                   // partial log: newly overlapping in z while touching in x-y
        const u = b.getUserData(), q = b.getPosition(), lo = u.zs.lo, hi = u.zs.hi;
        const ovN = Math.min(zn + hw, hi) - Math.max(zn - hw, lo), ovO = Math.min(zo + hw, hi) - Math.max(zo - hw, lo);
        // wood: only newly entering counts; rock: also deepening a shallow (glancing, LOG.glance) overlap
        if (ovN <= 0 || (u.rock ? ovN <= ovO + 1e-9 : ovO > 0)) continue;
        if (Math.hypot(p.x - q.x, p.y - q.y) < R + u.r + 0.03) return true;
      }
      const ZP = P.zPolys;                                   // one-lane rock polygon (Part 2): a side wall like a partial log
      for (let i = 0; ZP && i < ZP.length; i++) {
        const q = ZP[i], ovN = Math.min(zn + hw, q.zs.hi) - Math.max(zn - hw, q.zs.lo), ovO = Math.min(zo + hw, q.zs.hi) - Math.max(zo - hw, q.zs.lo);
        if (ovN > 0 && ovO <= 0 && p.x + R > q.x0 && p.x - R < q.x1 && p.y - R < q.y1 && p.y + R > q.y0) return true;
      }
      if (Math.abs(zn) < Math.abs(zo) && Math.abs(zo) - hwT > TRAIL.rim) {   // a hanging tyre swept back in sideways (steering, the
        // yaw pivot -- not rolling along its heading, where the lane's rim face is met as a step in x): the face stops it unless its
        // rounded section rides up onto the rim corner: the ground under it (envelope) may rise at most rimPen above where it is now
        // (its bottom, or the ground it already rests on) per step -- no sinking into the face and popping out (a staircase up the drop).
        // Checked on the tyre's own lane collider (physics _laneFill: 0.25 m polyline, heading-line zq per vertex): every vertex
        // under the tyre moved by its envelope change, the polyline (old / new) compared at those vertices and the hub. A check of the
        // true envelope at the hub alone missed the polyline smearing the rim face toward a yawed tyre (rose up to 5 cm into it)
        if (this._rimRise(w, zn, yaw + (w.axle === 0 ? this.steerAngle : 0), hw)) return 'rim';
      }
      if (Z.length) {                                        // lateral rise under the tyre's leading edge
        const ze = zn + Math.sign(zn - zo) * hw, yb = p.y - R;
        for (const dx of [-0.6 * R, 0, 0.6 * R]) {
          const x = p.x + dx, rise = laneOffset(TRAIL, Z, x, yb, ze) - laneOffset(TRAIL, Z, x, yb, zo);
          if (rise > S.wallStep) return true;
        }
      }
    }
    if (L.length) {                                          // chassis box vs partial logs it would newly overlap in z
      let ab = null;
      for (const b of L) {
        const u = b.getUserData(), bx = b.getPosition().x - u.r;   // chassis span where it would meet the log (its near face)
        const [zl, zh] = this._chassisZ(bx, this.z, this.yaw), [cl, ch] = this._chassisZ(bx, z, yaw);
        const lo = u.zs.lo, hi = u.zs.hi, ovN = Math.min(ch, hi) - Math.max(cl, lo), ovO = Math.min(zh, hi) - Math.max(zl, lo);
        if (ovN <= 0 || (u.rock ? ovN <= ovO + 1e-9 : ovO > 0)) continue;
        if (!ab) { ab = [INF, INF, -INF, -INF]; for (let f = this.chassis.getFixtureList(); f; f = f.getNext()) { const a = f.getAABB(0); ab[0] = Math.min(ab[0], a.lowerBound.x); ab[1] = Math.min(ab[1], a.lowerBound.y); ab[2] = Math.max(ab[2], a.upperBound.x); ab[3] = Math.max(ab[3], a.upperBound.y); } }
        const q = b.getPosition(), r = u.r + 0.03;
        if (q.x + r > ab[0] && q.x - r < ab[2] && q.y + r > ab[1] && q.y - r < ab[3]) return true;
      }
    }
    return false;
  }

  /** Clear all damage, heat, broken axles and a stall; refuel. The engine is left OFF (crank it with the key). */
  repair() {
    this.hc = freshDamage();
    this.hc.fuel = this.phys.tank ?? 1;
    this.rpm = 0;
  }

  /** Refuel zones (level `refuel`, phys.refuel): fills at the zone rate while the chassis centre is inside, the truck is stopped
   *  (< TUNING.refuel.vStop) and the engine is off (not running, not cranking). Starting the engine stops it. */
  _refuel(dt, on) {
    const Z = this.phys.refuel, hc = this.hc;
    let fill = false;
    if (Z && Z.length && !on && hc.crank <= 0 && hc.fuel < 1) {
      const p = this.chassis.getPosition(), v = this.chassis.getLinearVelocity();
      const q = Z.find(q => p.x >= q.x0 && p.x <= q.x1);
      if (q && Math.hypot(v.x, v.y) < TUNING.refuel.vStop) {
        const before = hc.fuel;
        hc.fuel = Math.min(1, hc.fuel + q.rate * dt);
        this.fuelAdded += hc.fuel - before; this.refuelTime += dt; fill = true;
        if (hc.dry && hc.fuel > 0) hc.dry = false;                  // engine still needs the key
        if (hc.fuel >= 1) this._event('refuel-full', { fuel: 1 });
      }
    }
    if (fill !== this.refuelling) { this.refuelling = fill; if (fill) this._event('refuel-start', { fuel: hc.fuel }); }
  }

  /** True while the engine runs (not off / stalled / cranking). */
  engineRunning() { return !this.hc.off && this.hc.crank <= 0; }

  /** Key turn: a running engine shuts off ('shutdown'); an off / stalled one cranks ('crank'), catching after crankTime (per rig,
   *  from its crank recording). controls.keyHeld === false (the driver let go of START) aborts a crank ('crank-abort', no start)
   *  after at least crankMin s; undefined (tests / bots) = held. */
  ignition() {
    const hc = this.hc;
    if (hc.crank > 0) return;                        // already cranking
    if (!hc.off) { hc.off = true; hc.lug = 0; this._event('shutdown', { heat: hc.engine }); }
    else {
      // a HOT engine (heat > crankHot) just needs a longer hold: 1..crankHotMax stumbles (coughs, needle kicks), then it always catches.
      // a BATTERED one is manual: it needs several key turns. The first turn of a start attempt rolls
      // how many will fail (hc.startFails); each failing turn = the starter turns, it coughs once, then dies
      // ('no-start' {cause 'stumble'}) -- turn the key again. Dry tank: the starter turns for as long as the key is held, never catching
      const H = this.hcCfg, bad = hc.body || 0, heat = hc.engineHot ? Math.max(hc.engine || 0, 0.8) : hc.engine || 0;
      const r = (noise(this._crankN = (this._crankN || 0) + 1, 7.3) + 1) / 2;           // deterministic per key turn
      if (hc.startFails == null) hc.startFails = hc.dry || bad < 0.15 ? 0 : Math.max(1, Math.min(H.crankFails, Math.floor(bad * (H.crankFails + 1) * (0.6 + 0.6 * r))));
      const fail = !hc.dry && hc.startFails > 0;
      const hot = !hc.dry && !fail && heat > H.crankHot ? Math.max(1, Math.round(heat * H.crankHotMax)) : 0;
      hc.crankFail = fail; hc.noStart = false;
      hc.crankLen = hc.crank = H.crankTime + (fail ? 1 : hot) * H.crankFailTime;
      hc.crankFails = fail ? 1 : hot; hc.crankCough = 0; hc.crankKick = 0;
      this._event('crank', { stalled: hc.stalled, fail, hot, dry: hc.dry, left: hc.startFails });
    }
  }

  /** Start instantly (no crank; tests / bots). */
  startEngine() {
    const hc = this.hc;
    if (hc.dry) return false;
    hc.off = false; hc.stalled = false; hc.crank = 0; hc.lug = 0; hc.startFails = null; hc.noStart = false;
    this.rpm = this.cfg.engine.idleRpm;
    return true;
  }

  /** Teleport: (x, y) = ground point under the vehicle, angle = ground slope. Zeroes motion, releases the winch. */
  _teleport(x, y, angle) {
    const ps = this._pose(angle);
    this.chassis.setTransform(Vec2(x - Math.sin(angle) * ps.off, y + Math.cos(angle) * ps.off), ps.ang);
    this.chassis.setLinearVelocity(Vec2(0, 0));
    this.chassis.setAngularVelocity(0);
    this.yaw = 0; this.steerAngle = 0; this.vz = 0; this.yawRate = 0; this._diveV = null; this._diveA = 0; this._diveT = 0; this._gearT = 0; this._ebT = 0;
    this.sRoll = 0; this.sRollV = 0;                                  // body roll damper would kick the respawned truck
    this.driveline.holdImp = 0;                                       // hill-start hold: no warm start carried over a respawn
    this._placeWheels();
    this.winch.detach();
    this.winch.broken = false;
    this.reverse = false;
    if (this.engineRunning()) this.rpm = this.cfg.engine.idleRpm;
  }

  /** RESET tap: frees the truck from ANY stuck state (flipped, wedged nose-up, chassis sunk into the ground / a rock, hanging
   *  off the edge): z back on the trail, upright on the local grade with its wheels down just above the highest surface under
   *  its footprint (ground + zone steps, rock polygons, logs / boulders, an intact bridge deck), zero motion, engine running
   *  (unless the tank is dry). Hung up ON / against a rock, log or wall shelf it backs off along the trail to the nearest
   *  clear footprint (_recoverX; lifting in place dropped it straight back onto the obstacle). `lift` (m) = the old in-place
   *  lift: the drop is now RECOVER.lift above the surface whatever it is. `heal` 0..1 = fraction of the body / shock /
   *  axle-stress damage repaired (a snapped axle stays snapped, only hold-RESET fixes that). */
  recover(lift = 0.9, heal = 0) {
    const p = this.chassis.getWorldCenter();
    this.hc.rolled = false;
    if (heal > 0) {
      const hc = this.hc, k = 1 - Math.min(1, heal);
      hc.body *= k; for (let i = 0; i < 4; i++) hc.shock[i] *= k;
      for (let i = 0; i < 2; i++) if (!hc.axleBroken[i]) hc.axle[i] *= k;
    }
    // (model 7: the chassis origin goes back under the CoM it was found at; before, each recover moved the rig ahead by its CoM offset)
    const zc = clamp(this.z, -TRAIL.half, TRAIL.half), x = (this._recoverX(p.x, zc) ?? p.x) - (this.m7 ? this.cfg.chassis.com[0] : 0);
    this.z = zc;
    const P = this.phys, ga = this._topAt(x - 1, zc), gb = this._topAt(x + 1, zc);
    const ang = clamp(Math.atan2(gb - ga, 2), -RECOVER.maxGrade, RECOVER.maxGrade), t = Math.tan(ang);
    const [e0, e1] = this._extent(), hw = this.halfTrack;
    let y = -INF;                                                      // highest surface point relative to the grade line
    for (let i = 0; i <= 16; i++) {
      const xs = x + e0 + (e1 - e0) * i / 16;
      for (const zz of [zc - hw, zc, zc + hw]) y = Math.max(y, this._topAt(xs, zz) - t * (xs - x));
    }
    if (!(y > -INF / 2)) y = P.groundAt(x);
    this._teleport(x, y + RECOVER.lift, ang);
    for (const w of this.wheels) { w.body.setLinearVelocity(Vec2(0, 0)); w.body.setAngularVelocity(0); }
    this._edgeClear();
    if (!this.engineRunning()) this.startEngine();                   // running again (a dry tank stays dead)
    this._grace = RECOVER.grace;                                     // the drop back onto the trail never damages / stalls
  }

  /** Parked after a field repair: engine off (a key turn starts it), no gas, brakes holding as at the spawn: in N until the first
   *  gear, or (neutral false: shifter locked) in the current gear until the first gas. */
  park(neutral = true) {
    const hc = this.hc, c = this.controls;
    hc.off = true; hc.stalled = false; hc.crank = 0; hc.lug = 0; this.rpm = 0;
    c.throttle = 0; c.winch = 0; this._thr = 0; this.pendingRange = null;
    if (neutral) { c.gate = this._gate = 'N'; this._gRev = this.reverse = false; this.neutral = true; this._spawnHold = 1; }
    else this._startHold = true;
  }

  /** Highest solid surface at (x, trail z) for a recover: ground + zone step (laneOffset), rock polygons, logs / boulders whose
   *  z span covers z, and an intact bridge deck. */
  _topAt(x, z) {
    const P = this.phys, g = P.groundAt(x);
    let y = g > -INF / 2 ? g + laneOffset(TRAIL, P.dyZones, x, g, z) + (P.relief ? reliefAt(P.relief, x, z) : 0) : -INF;   // + bedded rocks (relief patches)
    for (const pg of P.level.polygons || []) {
      if (pg.lane === 'near' && z < 0 || pg.lane === 'far' && z > 0) continue;
      const q = pg.points;
      for (let i = 0; i < q.length; i++) {
        const a = q[i], b = q[(i + 1) % q.length];
        if ((a[0] - x) * (b[0] - x) > 0 || a[0] === b[0]) continue;
        y = Math.max(y, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]));
      }
    }
    for (const b of P.logs) {
      const u = b.getUserData(), q = b.getPosition(), r = u.r || 0, dx = x - q.x;
      if (!(r > 0) || Math.abs(dx) >= r || (u.zs && (z < u.zs.lo || z > u.zs.hi))) continue;
      y = Math.max(y, q.y + Math.sqrt(r * r - dx * dx));
    }
    for (const br of P.bridges || []) {
      if (!br.intact || x < br.x0 || x > br.x1) continue;
      for (const pk of br.planks) {
        const q = pk.getPosition(), a = pk.getAngle(), u = pk.getUserData(), c = Math.cos(a), lx = (x - q.x) / c;
        if (Math.abs(lx) <= u.hw) y = Math.max(y, q.y + Math.tan(a) * (x - q.x) + u.hh / c);
      }
    }
    return y;
  }

  /** Checkpoint snapshot (level `checkpoints`, spec-00): chassis x, every hardcore value except the engine's run state (fuel,
   *  body / shock / axle damage, snapped shafts, heat), and the drive selection (4WD, lockers, gear: requested + committed). */
  checkpointState() {
    const hc = this.hc, c = this.controls, p = this.chassis.getWorldCenter(), keep = {};
    for (const k in hc) if (!CP_SKIP.has(k)) keep[k] = Array.isArray(hc[k]) ? hc[k].slice() : hc[k];
    return { x: p.x, hc: keep, fourWD: !!c.fourWD, lockF: !!c.lockF, lockR: !!c.lockR, gate: c.gate ?? null, range: c.range,
      cRange: this._range, cGate: this._gate, gRev: this._gRev, fourWDOn: !!this._4wd };
  }

  /** Respawn at x (default the snapshot's) with snapshot s restored exactly: on the ground, mid-lane (z 0), zero velocity, level
   *  with the local grade; impact damage / crash stalls suppressed for RECOVER.grace s (as recover()). The engine is always
   *  running afterwards (startEngine: no crank, no hard-start rolls), unless the restored tank is dry. `floor` {damage, fuel} =
   *  drivable floor (applyDriveFloor) on top of the snapshot (runrules.js). */
  respawn(s, x = s.x, floor = null) {
    const hc = this.hc;
    for (const k in s.hc) hc[k] = Array.isArray(s.hc[k]) ? s.hc[k].slice() : s.hc[k];
    if (floor) applyDriveFloor(hc, floor);                            // drivable floor: fixed BEFORE the engine starts
    if (!this.startEngine() && !hc.off) this._stall('fuel');          // always respawns RUNNING (no key turn); a dry tank stays dead
    const c = this.controls;
    c.fourWD = s.fourWD; c.lockF = s.lockF; c.lockR = s.lockR; c.range = s.range; if (s.gate != null) c.gate = s.gate;
    c.throttle = 0; c.brake = 0; c.winch = 0; c.steer = 0;
    this._range = s.cRange; this._gate = s.cGate; this._gRev = s.gRev; this.pendingRange = null;
    this.neutral = c.gate != null && this._gate === 'N'; this.reverse = c.gate != null ? this._gRev : !!c.reverse;
    this._4wd = s.fourWDOn; this.fourWDPending = false; this._thr = 0;
    const dl = this.driveline; dl.fourWD = this._4wd && !hc.xferHot; dl.lockF = this._4wd && c.lockF; dl.lockR = c.lockR;
    this.z = 0; this.steerAngle = 0;
    const P = this.phys, ga = P.groundAt(x - 1), gb = P.groundAt(x + 1), ang = Math.atan2(gb - ga, 2), t = Math.tan(ang);
    const [e0, e1] = this._extent(), Z = P.dyZones, hw = this.halfTrack;
    let y = -INF;                                                     // touch the highest surface point relative to the grade line
    for (let i = 0; i <= 12; i++) {
      const xs = x + e0 + (e1 - e0) * i / 12, g = P.groundAt(xs);
      for (const zz of [-hw, 0, hw]) y = Math.max(y, g + laneOffset(TRAIL, Z, xs, g, zz) - t * (xs - x));
    }
    this._teleport(x, y + 0.03, ang); this._spawnHold = c.gate === 'N' ? 1 : 0;
    this._edgeClear();
    this._grace = RECOVER.grace;
  }

  /** Chassis-local x extent of the truck (body + tyres). */
  _extent() {
    if (this._ext) return this._ext;
    let lo = 0, hi = 0; for (const s of this.cfg.chassis.shapes) for (const q of s.points) { lo = Math.min(lo, q[0]); hi = Math.max(hi, q[0]); }
    const R = this.cfg.wheels.radius, xs = this.cfg.axles.map(a => a.mount[0]);
    return (this._ext = [Math.min(lo, Math.min(...xs) - R), Math.max(hi, Math.max(...xs) + R)]);
  }

  /** Is the footprint at chassis x (trail z) blocked by a log / boulder or a wall shelf whose z span it overlaps? */
  _recoverHit(x, z) {
    const P = this.phys, [e0, e1] = this._extent(), m = RECOVER.margin, hw = this.halfTrack + this.tyreWidth / 2;
    const zl = z - hw, zh = z + hw;
    for (const b of P.logs) {
      const u = b.getUserData(), q = b.getPosition();
      if (u.zs && (u.zs.hi <= zl || u.zs.lo >= zh)) continue;
      if (q.x + u.r > x + e0 - m && q.x - u.r < x + e1 + m) return true;
    }
    for (const q of P.dyZones) {
      if (!isWall(TRAIL, q)) continue;
      const lo = q.side === 'R' ? 0 : q.z0 ?? -INF, hi = q.side === 'L' ? 0 : q.z1 ?? INF;
      if (hi <= zl || lo >= zh) continue;
      if (q.x1 > x + e0 - m && q.x0 < x + e1 + m) return true;
    }
    return false;
  }

  /** Chassis x to recover to: null = here is clear (lift in place); else the nearest clear spot behind (<= RECOVER.back m). */
  _recoverX(x, z) {
    if (!this._recoverHit(x, z)) return null;
    const x0 = (this.phys.level?.spawn?.x ?? -INF);
    for (let d = RECOVER.step; d <= RECOVER.back; d += RECOVER.step) {
      const xb = x - d;
      if (xb < x0) break;
      const [e0, e1] = this._extent();                               // never back onto a bridge span (the ground there = gorge floor)
      if ((this.phys.bridges || []).some(br => xb + e1 > br.x0 - 0.5 && xb + e0 < br.x1 + 0.5)) break;
      if (this.phys.groundAt(xb) > -INF / 2 && !this._recoverHit(xb, z)) return xb;
    }
    return null;
  }

  destroy() {
    const P = this.phys, w = P.world;
    P.preStep.splice(P.preStep.indexOf(this._pre), 1);
    P.postStep.splice(P.postStep.indexOf(this._post), 1);
    P.subStep.splice(P.subStep.indexOf(this._sub), 1);
    P.winches.splice(P.winches.indexOf(this.winch), 1);
    for (const wh of this.wheels) { P.tracked.splice(P.tracked.indexOf(wh.body), 1); P.releaseLane(wh.lane); w.destroyBody(wh.body); }
    P.releaseLane(this.belly);
    P.tracked.splice(P.tracked.indexOf(this.chassis), 1);
    w.destroyBody(this.chassis);
  }

  // -- per-step logic --------------------------------------------------------------------------
  forwardSpeed() {                                                   // (no Vec2: called several times per step)
    const q = this.chassis.getTransform().q, v = this.chassis.getLinearVelocity();
    return v.x * q.c + v.y * q.s;
  }

  /** Any engine-connected tyre broken loose (tyre state of its last contact)? */
  _looseDriven() {
    const d = this.driveline.driven();
    for (let k = 0; k < d.length; k++) if (this.wheels[d[k]].tire.loose) return true;
    return false;
  }

  /** Propeller-shaft speed (forward +, rad/s) of the wheels currently connected to the engine. */
  shaftSpeed() {
    const d = this.driveline.driven(), n = d.length;
    if (!n) return 0;
    let m = 0;
    for (let k = 0; k < n; k++) m += this.wheels[d[k]].body.getAngularVelocity();
    return DIR * (m / n - this.chassis.getAngularVelocity());
  }

  /** Wheel torque per engine N*m in a gear (no converter / lug cap): H = highRatio * eff * highTorque, others = TUNING.gears torque x H. */
  gearScale(low = this.range()) {
    const d = this.cfg.drivetrain, hi = d.highRatio * d.efficiency * (d.highTorque ?? 1);
    const g = this.gears[low === true ? 'L' : low || 'H'] || this.gears.H;
    // model 7: ONE ratio per gear, speed and torque (the rpm map's ratio x driveline efficiency, x effLow for the transfer case)
    if (this.m7) { const k = low === true ? 'L' : low || 'H'; return this._ratio(k) * d.efficiency * (g === this.gears.H ? 1 : (d.lowEfficiency ?? TUNING.rig7.effLow)); }
    return g.torque * hi * (g === this.gears.H ? 1 : (d.torqueScale ?? 1)) / this.tyre.roll;   // per-truck torqueScale: Low gears + R only; aired down: a smaller rolling radius = more wheel torque
  }

  /** Committed range 'H' | 'L+' | 'L' | 'L-' (R runs on 'L'; a request outside its shift gate sits in pendingRange). */
  range() { return this._range; }

  /** Gear key now driving: 'N' | 'R' | range. */
  gearKey() { return this.neutral ? 'N' : this.reverse ? 'R' : this._range; }

  /** Requested range (controls.range; legacy controls.low true = 'L'). */
  _wantRange() { const r = this.controls.range; return RANGES.includes(r) ? r : this.controls.low ? 'L' : 'H'; }

  /** Chassis speed magnitude (m/s): direction-free, so rolling / driving backward gates a shift like forward motion. */
  _shiftSpeed() { const v = this.chassis.getLinearVelocity(); return Math.hypot(v.x, v.y); }

  /** Shift gate from (range, reverse) to (range, reverse): null = any time, else { lim m/s, gas: must be off the gas }. */
  _shiftRule(r0, rev0, r1, rev1) {
    const S = TUNING.shift;
    if (r0 === r1 && rev0 === rev1) return null;
    if (rev0 !== rev1) return { lim: kmh(S.revKmh), gas: false };          // into / out of R: near stop
    if (r0 !== 'H' && r1 !== 'H') return null;                             // L- / L / L+: any time, any speed
    return { lim: kmh(S.hiLoKmh), gas: true };                             // H <-> L: slow + off the gas
  }

  /** Legacy controls.range (tests / bots / showroom): same gates, a refused request just waits as pendingRange (no block). */
  _shift(pedal) {
    const g = this.controls.gate;
    if (g != null) return this._shiftGate(GATES.includes(g) ? g : 'H', pedal);
    this.neutral = false;
    const want = this._wantRange(), rule = this._shiftRule(this._range, false, want, false);
    if (want === this._range) this.pendingRange = null;
    else if (!rule || (this._shiftSpeed() <= rule.lim && (!rule.gas || pedal <= TUNING.shift.offGas))) { this._range = want; this.pendingRange = null; }
    else this.pendingRange = want;
  }

  /** H-gate: into N always instant (and N back to the slot it came from); other slots by _shiftRule. A request outside its
   *  gate (too fast, or gas on for H <-> L) waits as pendingRange (gate pulses) and commits once the gate allows it. */
  _shiftGate(want, pedal) {
    if (want === this._gate) { this.pendingRange = null; return; }
    if (want === 'N') { this._gate = 'N'; this.pendingRange = null; this.neutral = true; return; }
    const S = TUNING.shift, rev = want === 'R', r = rev ? TUNING.gears.R.ratioOf : want;
    const rule = this._shiftRule(this._range, this._gRev, r, rev), v = this._shiftSpeed();
    if (!rule || (v <= rule.lim && (!rule.gas || pedal <= S.offGas))) {
      this._gate = want; this.pendingRange = null; this._range = r; this._gRev = rev;
    } else this.pendingRange = want;
    this.neutral = this._gate === 'N';
  }

  /** rpm mapping (engine shaft rad/s per wheel rad/s) of a gear: low gears / R map redline to their vCap (R borrows L's);
   *  H = the truck's highRatio, raised if that would pass the H cap. N -> the committed range. */
  _ratio(key = this.gearKey()) {
    const d = this.cfg.drivetrain, e = this.cfg.engine, G = this.gears;
    if (key === 'N') key = this._range;
    const g = G[key] || G.H, src = g.ratioOf ? G[g.ratioOf] : g;
    const capRatio = e.redlineRpm * Math.PI / 30 * this.cfg.wheels.radius / kmh(src.vCapKmh) / this.tyre.roll;   // aired down: smaller rolling radius, the gear tops out lower
    return key === 'H' ? Math.max(d.highRatio, capRatio) : capRatio;
  }

  _event(type, extra) { this.phys.events.push({ type, step: this.phys.stepCount, ...extra }); }

  /** Engine dies by itself (lugged / dry): off + stalled, only a key crank restarts it. */
  _stall(cause) {
    const hc = this.hc;
    hc.off = true; hc.stalled = true; hc.lug = 0; hc.crank = 0;
    this._event('stall', { cause, heat: hc.engine });
  }

  _preStep(dt) {
    const { cfg, controls: c, driveline: dl } = this, e = cfg.engine, T = TUNING;
    const pedal = clamp(c.throttle || 0, 0, 1), brk = clamp(c.brake || 0, 0, 1);

    this._airStep(dt);                                               // tyre pressure -> tyre set (before anything reads it)
    // pedals: gas drives in the selected direction (controls.reverse, or the H-gate slot: R), brake always brakes / holds
    this._shift(pedal);
    this.neutral = c.gate != null && this._gate === 'N';
    this.reverse = c.gate != null ? this._gRev : !!c.reverse;
    const key = this.gearKey(), gear = this.gears[key] || this.gears.H;
    // throttle ramp per gear (L- 0.6 s ... H 0.12 s for 0 -> 1); lifting off is instant. engine.tipIn (s): the engine answers a tip-in
    // that much later (first-order lag behind the ramp: an old carburettor)
    const tip = cfg.engine.tipIn || 0, r0 = this._thr > 0 ? (tip ? Math.max(this._thr, this._ramp || 0) : this._thr) : 0;
    const rp = this._ramp = pedal > r0 ? Math.min(pedal, r0 + dt / Math.max(1e-3, gear.ramp)) : pedal;
    this._thr = tip && rp > this._thr ? this._thr + (rp - this._thr) * (1 - Math.exp(-dt / tip)) : rp;
    const thr = this._thr;
    this._lateral(dt);
    // gas-off brake hold (TUNING.hold; every gear but N; the winch changes nothing): after a key start until the first gas, on a flat
    // trail (grade < flatDeg, hysteresis; steeper keeps the rpm engine braking), and with any tyre past the rim. Gas overrides it.
    const HO = T.hold, gDeg = Math.abs(this.chassis.getAngle()) * 180 / Math.PI;
    if (pedal > 0.001) this._startHold = false;
    this._flat = gDeg < HO.flatDeg - (this._flat ? 0 : HO.flatHyst);
    let pastRim = false;
    for (const w of this.wheels) if (Math.abs(w.z) + this._hwT() > TRAIL.rim) { pastRim = true; break; }
    // spawned in N (glue: start gate N): the brakes hold until the first gear (whatever the gas: it only revs), then the start hold
    // carries on to the first gas; picking N later rolls free as ever
    if (this._spawnHold && !this.neutral) { if (this._spawnHold === 2 && pedal <= 0.001) this._startHold = true; this._spawnHold = 0; }
    else if (this._spawnHold) this._spawnHold = 2;
    // (the flat hold waits for spinning tyres to wind down with the engine: TUNING.flywheel)
    // (model 7: the locked engine runs on with every tyre hooked too; the hold waits only for loose tyres and for a tread still above runOnKmh)
    const flyWait = this.m7 ? dl.flyOn && (this._looseDriven() || Math.abs(this.shaftSpeed()) * cfg.wheels.radius > kmh(T.rig7.runOnKmh)) : dl.flyOn;
    const holdOn = this.neutral ? !!this._spawnHold : pedal <= 0.001 && (this._startHold || (this._flat && !flyWait) || pastRim);
    this.holding = holdOn;
    // a taut rope pulling (tension builds past a slack reel) eases the holds out over `winchN`: they would only fight the winch
    const wn0 = this.winch, kW = wn0 && wn0.attached && wn0.reel > 0 ? 1 - clamp(wn0.tension / HO.winchN, 0, 1) : 1;
    const drive = this.reverse ? -thr : thr, brake = brk, brkW = holdOn ? Math.max(brk, HO.brake * kW) : brk;

    // transfer case (4WD gate) / lockers (F needs 4WD, auto-out at speed); overheated transfer case = 2WD; snapped shafts carry no drive
    const hc = this.hc, H = this.hcCfg, vAbs = this._shiftSpeed();
    this._fourWDGate(vAbs);
    dl.fourWD = this._4wd && !hc.xferHot;
    this._lockGate(vAbs);
    dl.broken[0] = hc.axleBroken[0]; dl.broken[1] = hc.axleBroken[1];
    const connected = dl.driven().length > 0 && !this.neutral;   // N: no drive, no engine braking, free revs
    this._free = !connected;

    // engine + gearbox: gear torque multiplier, per-wheel surface-speed cap vCap, H lug penalty, H torque converter
    const rng = this.range(), hiGear = key === 'H', low = !hiGear, G = this._ratio(key);
    const shaft = this.shaftSpeed();
    const a = Math.abs(drive), sgn = drive < 0 ? -1 : 1;
    const rpmShaft = this._capShaft() * G * 30 / Math.PI;               // fastest driven wheel (open diff: the flaring one)
    const vTread = (a > 0.001 ? sgn : this.reverse ? -1 : 1) * shaft * cfg.wheels.radius;   // driven tread speed, + = the way the gear drives (R: backward, gas or not)
    this._climb = (a > 0.001 ? sgn : 1) * this.chassis.getAngle() * 180 / Math.PI;

    // ignition key: each change of controls.ignition = one key turn; a crank catches after crankTime (dry tank: no-start)
    const ik = c.ignition | 0;
    if (ik !== this._key) { this._key = ik; this.ignition(); }
    if (hc.crank > 0 && c.keyHeld === false && hc.crankLen - hc.crank >= H.crankMin) {   // key let go before the engine caught
      hc.crank = 0; hc.crankFail = false; this._event('crank-abort');
      if (hc.dry) { hc.noStart = true; this._event('no-start', { cause: 'fuel' }); }
    }
    if (hc.crank > 0) {
      hc.crank = Math.max(hc.dry && c.keyHeld === true ? 1e-3 : 0, hc.crank - dt);   // empty tank: churns until the key is let go (fuel arriving meanwhile: it catches)
      hc.crankKick = Math.max(0, (hc.crankKick || 0) - dt);
      const el = (hc.crankLen || H.crankTime) - hc.crank;                         // stumbles: one per crankFailTime after ~0.6 s
      if (hc.crankCough < (hc.crankFails || 0) && el > 0.6 * H.crankTime + hc.crankCough * H.crankFailTime) { hc.crankCough++; hc.crankKick = 0.18; this._event('crank-cough', { n: hc.crankCough }); }
      if (hc.crank <= 0) {
        if (hc.dry) { hc.noStart = true; this._event('no-start', { cause: 'fuel' }); }
        else if (hc.crankFail) { hc.crankFail = false; hc.startFails--; hc.noStart = true; this._event('no-start', { cause: 'stumble', left: hc.startFails }); }
        else { this._event(hc.stalled ? 'restart' : 'start'); this._startHold = true; hc.off = false; hc.stalled = false; hc.lug = 0; hc.startFails = null; }
      }
    }
    const on = !hc.off && hc.crank <= 0;

    // torque converter (H forward): bog = 1 with the tread stopped under throttle, 0 at bogSpeed and above
    hc.bog = on && hiGear && connected && a > 0.25 ? clamp(1 - vTread / H.bogSpeed, 0, 1) : 0;
    // lugging -> stall: Low / R back-driven against the gear / fighting the brakes; H hammering a boiled converter in a bog
    let lug = 0;
    if (on && connected) {
      if (low) {
        const back = clamp((-vTread - H.stallBack) / H.stallBackRef, 0, 1) * (1 - 0.6 * a);
        lug = Math.max(back, brk > 0.5 && a > 0.5 ? brk * a : 0);      // power-braking: Low torque out-pulls the brakes, the engine lugs
      } else if (hc.transHot && a > 0.7) lug = H.transHotLug * hc.bog * a;
    }
    hc.lug = lug > 0 ? hc.lug + lug * H.lugGain * dt : Math.max(0, hc.lug - H.lugCool * dt);
    if (on && hc.lug >= 1) this._stall(low ? (lug > 0 && brk > 0.5 ? 'brake' : 'lug') : 'trans');

    // misfires: a battered engine / body sputters under heavy throttle (one roll per ~0.1 s slot)
    const sev = Math.max(hc.body, hc.engine), slot = Math.floor((this.phys.time || 0) * 10 + 1e-6);
    hc.misfire = on && a > 0.7 && sev > H.misfireFrom
      && (noise(slot, 7.1) * 0.5 + 0.5) < H.misfireMax * (sev - H.misfireFrom) / (1 - H.misfireFrom);
    // H lug penalty: below lugKmh of driven TREAD speed (= engine rpm in H: wheels spinning in mud are not lugging the engine)
    // it is off its torque band (x lugMul), and on a steep climb it sputters
    const Lg = T.lug, vk = Math.abs(shaft) * cfg.wheels.radius * 3.6;
    const lugK = hiGear ? (vk <= Lg.lugKmh ? Lg.lugMul : vk >= Lg.lugKmh + Lg.lugBlendKmh ? 1 : Lg.lugMul + (1 - Lg.lugMul) * (vk - Lg.lugKmh) / Lg.lugBlendKmh) : 1;
    const steep = clamp((this._climb - Lg.sputterDeg) / Lg.sputterDeg, 0, 1);
    this.sputter = on && hiGear && connected && vk < Lg.lugKmh && a > Lg.sputterGas && steep > 0
      && (noise(slot, 3.3) * 0.5 + 0.5) < Lg.sputterChance * (0.4 + 0.6 * steep);
    // what the wheels feel is smoothed by the flywheel: a missed slot sags the pull (misfireTau), it doesn't switch it off and on (an overheated
    // Truggy climbed in shoves); the limp power of a boiled engine (its missed slots already half in it: misfireHot) fades in / out over limpTau
    hc.derate += ((hc.engineHot ? H.enginePowerHot : 1) - hc.derate) * (1 - Math.exp(-dt / H.limpTau));
    hc.cut += ((hc.misfire ? H.misfireCut * (hc.engineHot ? H.misfireHot : 1) : 0) - hc.cut) * (1 - Math.exp(-dt / H.misfireTau));
    const power = (hc.dry ? 0 : 1) * (1 - H.bodyPowerLoss * hc.body) * hc.derate * (1 - hc.cut)
      * (this.sputter ? 1 - Lg.sputterCut : 1);
    this.power = power;
    // slipping coupling: Low launches like a clutch (launchRpm), High flashes the converter to its stall rpm
    const slipRpm = a * ((low ? e.launchRpm : H.tcStallRpm) - e.idleRpm);
    const rpmEff = clamp(Math.max(rpmShaft, e.idleRpm + slipRpm), e.idleRpm, e.redlineRpm);
    const Te = on ? a * power * torqueAt(e.torqueCurve, rpmEff) : 0;
    let Tw = Te * this.gearScale(key) * lugK;
    if (hiGear) {
      // converter: grade-holding stall torque -> full torque at lock-up; an overheated transmission slips to 0.
      // Back-driven (rolling back against the gas) its torque ratio climbs, up to (1 + tcRollback) x: it holds, creeping.
      const cap = a * power * this.tcCap * (1 + H.tcRollback * clamp(-vTread / H.bogSpeed, 0, 1)), k = clamp((vTread - H.bogSpeed) / (H.lockSpeed - H.bogSpeed), 0, 1);
      Tw = hc.transHot ? 0 : Math.min(Tw, cap + (Tw - cap) * k * k);
    }
    this.engineTorque = Te;
    // engine braking: gear brakeG x the truck's weight at the wheels when braked / winching / held uphill (a dead engine in gear
    // drags 3x harder; N = none); a running engine in ANY gear (on the gas or idle-governing): friction + pumping drag rising with
    // rpm above idle (0 at idle), x the gear's ratio vs L- (TUNING.engDrag), so a descent settles where it matches the slope
    // pull: steeper = faster, taller gear = faster (H nearly free-wheels)
    const ED = T.engDrag, kG = G / (e.redlineRpm * Math.PI / 30 * this.cfg.wheels.radius / kmh(T.gears[ED.ref].vCapKmh));   // vs the STOCK L- ratio (a rig's range speed scales its own ratios, not the drag reference)
    const sIdle = e.idleRpm * Math.PI / 30 / G, sTop = e.redlineRpm * Math.PI / 30 / G;   // shaft speed at idle / redline
    // (model 7: a taut winch rope with the gas off = clutch held, like the holds easing out: the rope does not drag the engine along)
    const Tb = this.neutral ? 0 : gear.brakeG * this.weight * cfg.wheels.radius * (on ? 1 : 3) * (this.m7 && on && a <= 0.001 ? kW : 1);
    const D = this._drv;
    D.Tb = Tb;
    // idle governor (engDrag creepG, every gear): off the gas the engine fuels only below idle rpm: it drives the shaft up to the
    // idle speed (creep) and engine drag holds it above. Stopped pointing uphill in its drive direction (climb > creepUpDeg) it
    // hands over to the static hold (staticG), and takes over again once level / downhill
    const dirS = this.reverse ? -1 : 1;
    const climbD = a > 0.001 ? this._climb : dirS * this.chassis.getAngle() * 180 / Math.PI;
    if (!(on && connected && brk <= 0.05 && !holdOn)) this._creep = false;
    else if (a > 0.001 || climbD <= ED.creepUpDeg) this._creep = true;
    else if (this._creep && dirS * shaft * cfg.wheels.radius < kmh(0.3)) this._creep = false;   // stalled on a climb: static hold
    // static hold in gear off the gas (TUNING gears staticG): the driven wheels' joint motors near standstill (wheel loop below)
    D.Ts = connected && gear.staticG ? Math.max(Tb, gear.staticG * this.weight * cfg.wheels.radius) : Tb;
    if (on && a > 0.001 && connected) {
      // shaft ceiling (wheel rad/s): the gear's vCap; Low / R: the pedal asks for part of it (rpm request, LOW_PEDAL)
      let sRed = Math.min(sTop, kmh(gear.vCapKmh) / cfg.wheels.radius);
      if (low) sRed = Math.min(sRed, sIdle + Math.max(0, sRed - sIdle) * Math.pow(a, LOW_PEDAL));   // pedal span: idle .. the cap (= redline)
      D.mode = 1; D.sgn = sgn; D.sRed = sRed; D.Tw = Tw; D.alpha = Te / (e.inertia * G);   // free-rev shaft acceleration
    } else if (this._creep) {         // idle governor: drive up to k x creepG toward the idle speed; engine drag above it (H: the
      // converter at idle passes no creep push: drag only, so a stopped truck in H stays put on the flat, rolls freely downhill)
      D.mode = 1; D.sgn = dirS; D.sRed = sIdle; D.Tw = hiGear ? 0 : kG * ED.creepG * this.weight * cfg.wheels.radius;
      D.alpha = power * torqueAt(e.torqueCurve, e.idleRpm) / (e.inertia * G);
    } else D.mode = 0;
    // driving or idle-governing (any gear), the engine braking is the rpm-rising drag (brakeG stays for the braked / winching /
    // held-uphill / dead-engine cases)
    if (D.mode === 1) {
      D.Tb = kG * ED.dragG * this.weight * cfg.wheels.radius * Math.pow(Math.max(0, (Math.abs(shaft) - sIdle) / (sTop - sIdle)), ED.dragP);
      // flywheel carry (TUNING.flywheel, _subStep): Low / R above the idle speed the clutch is locked, the engine turns with the
      // shaft (inertia x ratio² at the wheels) and, fuel cut, slows only with its own drag: dec = the shaft's fall rate from that
      // alone. H: the converter slips on overrun, the engine is not geared to the wheels (Ie 0 = no carry)
      D.Ie = low ? e.inertia * G * G : 0; D.sLock = sIdle;
      // model 7, Low / R: clutch locked above the idle speed = engine inertia + crank drag on the shaft (_subStep). Not while the
      // winch reels with the gas off: the driver holds the clutch, the rope does not have to turn the engine through its crawl gear
      D.lock = this.m7 && low && !(a <= 0.001 && this.winch && this.winch.attached && this.winch.reel > 0);
      D.sCap = Math.min(sTop, kmh(gear.vCapKmh) / cfg.wheels.radius); D.gas = a > 0.001;
      D.dec = T.flywheel.drag * crankDrag(e, Math.min(Math.abs(shaft) * G * 30 / Math.PI, e.redlineRpm), 0) / (e.inertia * G);
    }
    if (hc.crank > 0) this._rpmTarget = hc.crankKick > 0 ? e.idleRpm * 0.8 : e.idleRpm * 0.35 * (1 - 0.6 * Math.min(1, hc.crank / H.crankTime));   // starter spin-up
    else if (!this.engineRunning()) this._rpmTarget = 0;
    else if (!connected) this._rpmTarget = e.idleRpm + a * (e.redlineRpm - e.idleRpm) * 0.92;   // free-revs (no load)
    else this._rpmTarget = Math.max(e.idleRpm, a > 0.001 ? rpmEff : rpmShaft);

    // wheel load + surface from last step's contacts; brakes + rolling resistance (x hard-ground 4WD / locker drag, x mud sink)
    const F4 = T.fourWD, nLock = (dl.lockF ? 1 : 0) + (dl.lockR ? 1 : 0), R = cfg.wheels.radius, ST = T.stiction;
    // in-gear static hold off the gas (TUNING gears staticG, stiction): near standstill (driven tread < vStatic, smoothstep) the
    // engine holds the driven wheels through their joint motors, like a brake (the driveline's velocity target alone left a
    // steady 1-2 cm/s solver creep); overpowered, the wheels turn past vStatic and the hold fades to engine braking
    const drvW = dl.driven(), vSh = Math.abs(this.shaftSpeed()) * R;
    let kS = 0;
    if (this._drv.mode !== 1 && this._drv.Ts > this._drv.Tb && drvW.length) {
      const u = clamp(1 - vSh / ST.vStatic, 0, 1); kS = u * u * (3 - 2 * u) * kW;
    }
    const Tst = kS * this._drv.Ts / Math.max(1, drvW.length);
    // belly resting on the edge profile (lip / rim) off-centre: its contact force rolls the body back up (_suspension); the touching
    // lateral offset u comes from the same belly envelope the lane was built from (physics _bellyAt)
    let tb = 0;
    if (!this.tip && !this.falling) for (const r of this.chassis.getUserData().contacts) {
      if (r.lane !== this.belly || !(r.impulse > 0)) continue;
      const bl = this.belly, th = bl.h ? Math.tan(bl.h) : 0, zq = bl.z + clamp(r.x - bl.x, -bl.r, bl.r) * th;
      this.phys._bellyAt(bl, r.x, this.phys.groundAt(r.x), zq, this._bArg || (this._bArg = { u: 0 }));
      tb -= r.impulse / dt * r.ny * this._bArg.u;
    }
    this._bellyTau = tb;
    const VA = T.variance;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi], recs = w.body.getUserData().contacts;
      let imp = 0, rr = 0, surf = null;
      for (let i = 0; i < recs.length; i++) {
        imp += recs[i].impulse;
        const sr = recs[i].rr;
        if (sr >= rr) { rr = sr; surf = recs[i].surface; }
      }
      // aired down: peak grip x (1 + the tyre's airGain x the ground's `air` share); road pressure: x 1
      const ag = this.tyre.airGain, gA = ag > 0 ? 1 + ag * ((surf ? this.phys.surface(surf).air : null) ?? 0.3) : 1;
      w.tire.grip = this.tyre.mu * gA * (1 + VA.muJitter * valueNoise(w.body.getPosition().x / VA.muWave, 7.3 * wi + 0.5));   // ±5 % per-wheel grip jitter
      w.load = imp / dt;
      // load sensitivity (T7, tyre `loadSens`, off = 0): grip falls with load above the static corner load, rises a little below it
      const ls = this.tyre.loadSens; if (ls > 0) w.tire.grip *= 1 - ls * clamp(w.load / ((w.info.mC + w.info.mu) * 9.81) - 1, -0.5, 1.5);
      w.surface = surf;
      if (surf) {
        if (hardGround(surf)) rr *= this.tyre.crr * (1 + (dl.fourWD ? F4.drag : 0) + T.locks.scrub * nLock);
        else if ((rr *= this.tyre.crrSoft, this.phys.digOf(surf) > 0)) {                         // drag sink: up with the rut at once, slow recovery when not spinning
          const d = this.phys.rutDepthAt(w.body.getPosition().x, w.z), s0 = w.sink || 0;
          w.sink = d >= s0 ? d : Math.abs(w.tire.slip || 0) >= T.dig.slip0 ? s0 : Math.max(d, s0 - T.dig.recover * dt);
          rr *= 1 + (this.phys.surface(surf).rrSink ?? T.dig.rrSink) * w.sink / R;   // deep mud: rrSink 0 (its sink drags the hub)
        }
        else w.sink = 0;
      } else w.sink = 0;
      w.rr = rr;
      // surface `drag` (deep mud): a sunk tyre bulldozes mud, drag x load x sink / r against the hub's motion along the ground
      // (on the hub, not the spin: an open diff's spinning tyre gets no free torque from it); near-Coulomb below 3 cm/s
      const sd = surf && w.sink > 0 ? this.phys.surface(surf).drag : 0;
      if (sd > 0 && recs.length) {
        const n = recs[0], tx = n.ny, ty = -n.nx, v = w.body.getLinearVelocity(), vt = v.x * tx + v.y * ty;
        const F = -sd * w.load * Math.min(1, w.sink / R) * clamp(vt / 0.03, -1, 1);
        w.body.applyForce(Vec2(F * tx, F * ty), w.body.getWorldCenter(), true);
      }
      // brake stiction (TUNING.stiction): near standstill the brake holds up to the tyre's own grip (x brakeK): no creep
      let Tbr = brkW * cfg.brakes.torque * w.brakeBias;
      if (brkW > 0) {
        const vt = Math.abs(w.body.getAngularVelocity() - this.chassis.getAngularVelocity()) * R, k = clamp(1 - vt / ST.vStatic, 0, 1);
        if (k > 0) { let mu = 0; for (let i = 0; i < recs.length; i++) if (recs[i].mu > mu) mu = recs[i].mu;
          Tbr = Math.max(Tbr, Tbr + (brkW * ST.brakeK * mu * w.load * R - Tbr) * k * k * (3 - 2 * k)); }
      }
      // rolling resistance = a friction torque on the wheel (joint motor toward zero spin): it slows a rolling tyre and can never
      // push a stopped one. TUNING.slip.rrFade > 0 also fades it out below that tread speed (off: a parked rig in neutral then creeps)
      const fade = T.slip.rrFade > 0 ? Math.min(1, Math.abs(w.body.getAngularVelocity() - this.chassis.getAngularVelocity()) * R / T.slip.rrFade) : 1;
      w.joint.setMaxMotorTorque(Math.max(Tbr, drvW.includes(wi) ? Tst : 0) + rr * w.load * R * fade);
    }
    if (this.phys.water && this.phys.water.length) this._water(dt);   // spec-00 level water: grip, buoyancy, drag, intake stall
    if (!this.m7) { this._brakeDive(dt, brk, rng); this._pitchTorque(dt, key, a, gear); }   // model 7: the full drive reaction + real springs do it
    else { const k = Math.min(1, dt / T.rig7.arbEase), on = this._range === 'H' ? 1 : 0; this._arbK = (this._arbK ?? on) + (on - (this._arbK ?? on)) * k; }   // disconnecting sway bar: connected in H

    // winch button: press = attach (if free) + reel in while held; short tap while attached = release
    const wn = this.winch, down = !!c.winch;
    if (down && !this._winchDown) {
      this._winchWasAttached = wn.attached;
      this._winchSteps = 0;
      if (!wn.attached) {
        const f = this.chassis.getWorldVector(Vec2(1, 0));
        wn.attachNearest(this.phys.anchors, f.x, f.y);
      }
    }
    if (down) this._winchSteps += dt;
    if (!down && this._winchDown && this._winchWasAttached && this._winchSteps < 0.25) wn.detach();   // tap < 0.25 s
    wn.reel = down && wn.attached ? 1 : 0;
    this._winchDown = down;
    this._winchAngle();
  }

  /** Winch pull efficiency (TUNING winch note): the motor pulls x cos(rope angle off the heading) in plan view (anchor at
   *  ropeEndZ, the anchor ring the drawn and the physics rope run to, vs the bumper's z): a bad angle is slow (stalls at a lower tension), never a snap (only shock loading snaps the rope). */
  _winchAngle() {
    const wn = this.winch;
    wn.mz = this.z;                                                   // rope path (physics Winch.path): runs from the truck's trail z like the drawn rope
    if (!wn.attached) { wn.pullK = 1; return; }
    const m = wn.mountWorld(), a = wn.anchorWorld(), arm = this.cfg.winch.mount[0] - this._rearLx;
    const mz = this.z + Math.sin(this.yaw) * arm, dz = ropeEndZ(TRAIL) - mz;
    // near the anchor the plan angle of the far-edge offset is capped at 25° (WINCH_SIDE, within ~5.5 m): the x-y rope can't pull sideways, so a
    // pull fading to 0 there would leave the taut rope pinning a truck that has already arrived
    const d = Math.atan2(dz, Math.max(Math.abs(dz) / WINCH_SIDE, Math.abs(a.x - m.x))) - this.yaw;
    wn.pullK = Math.max(0, Math.cos(d));
  }

  /** Chassis box (chassis-local bounding box of every chassis part) + the air intake height (cfg.intakeY, default box top). */
  _box() {
    if (this._bx) return this._bx;
    let x0 = INF, x1 = -INF, y0 = INF, y1 = -INF;
    for (const sh of this.cfg.chassis.shapes) for (const q of sh.points) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); y0 = Math.min(y0, q[1]); y1 = Math.max(y1, q[1]); }
    return (this._bx = { x0, x1, y0, y1, intakeY: Number.isFinite(this.cfg.intakeY) ? this.cfg.intakeY : y1 });
  }

  /** Level water (TUNING.water): per-wheel immersion d = clamp(y − (hub − r), 0, 2r) -> grip × (1 − grip·d/2r) + a small
   *  quadratic drag on the wheel; chassis box submersion (8 columns along the box, in the chassis frame) -> buoyancy
   *  buoy·weight·(submerged area / box area) at the submerged centroid (no fake pitch torque) + quadratic drag on the chassis;
   *  the intake (cfg.intakeY above the chassis origin) under the surface stalls a running engine (stall {cause 'water'}, hc.water). */
  _water(dt) {
    const P = this.phys, Wt = TUNING.water, R = this.cfg.wheels.radius, wet = this.wet || (this.wet = { depth: [0, 0, 0, 0], sub: 0, intake: false, y: null });
    let any = false, fx = 0, fy = 0, cx = 0, cy = 0, cw = 0;           // summed drag + its drag-weighted submerged centroid
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi], b = w.body, p = b.getPosition(), y = P.waterAt(p.x);
      const d = y == null ? 0 : clamp(y - (p.y - R), 0, 2 * R), f = d / (2 * R);
      wet.depth[wi] = d;
      if (!(f > 0)) continue;
      any = true;
      w.tire.grip *= 1 - Wt.grip * f;
      const v = b.getLinearVelocity(), sp = Math.hypot(v.x, v.y);
      if (sp > 1e-4) { const k = Wt.cdW * f * sp, m = k * sp; fx -= k * v.x; fy -= k * v.y; cx += p.x * m; cy += (p.y - R + d / 2) * m; cw += m; }
    }
    const A = this.chassis, bx = this._box(), c = A.getWorldCenter(), wy = P.waterAt(c.x);
    wet.y = wy; wet.sub = 0; wet.intake = false;
    if (wy != null) {
      const N = 8, H = bx.y1 - bx.y0, dxl = (bx.x1 - bx.x0) / N, up = A.getWorldVector(Vec2(0, 1)), cu = Math.max(0.2, up.y);
      let area = 0, mx = 0, my = 0;
      for (let k = 0; k < N; k++) {
        const lx = bx.x0 + dxl * (k + 0.5), pb = A.getWorldPoint(Vec2(lx, bx.y0)), yw = P.waterAt(pb.x) ?? -INF;
        const h = clamp((yw - pb.y) / cu, 0, H);                        // submerged height of this column (along the chassis up axis)
        if (!(h > 0)) continue;
        const pc = A.getWorldPoint(Vec2(lx, bx.y0 + h / 2));
        area += h * dxl; mx += pc.x * h * dxl; my += pc.y * h * dxl;
      }
      if (area > 0) {
        any = true;
        const frac = area / (H * (bx.x1 - bx.x0)), v = A.getLinearVelocity(), sp = Math.hypot(v.x, v.y);
        wet.sub = frac;
        A.applyForce(Vec2(0, Wt.buoy * this.weight * frac), Vec2(mx / area, my / area), true);
        if (sp > 1e-4) { const k = Wt.cd * frac * sp, m = k * sp; fx -= k * v.x; fy -= k * v.y; cx += mx / area * m; cy += my / area * m; cw += m; }
      }
      const ip = A.getWorldPoint(Vec2(0, bx.intakeY)), yi = P.waterAt(ip.x);
      if (yi != null && yi > ip.y) {
        wet.intake = true;
        if (!this.hc.off && this.hc.crank <= 0) { this.hc.water = true; this._stall('water'); }
        else if (this.hc.crank > 0) { this.hc.crank = 0; this.hc.off = true; this.hc.water = true; this.hc.noStart = true; this._event('no-start', { cause: 'water' }); }
      }
    }
    // all water drag (wheels + body) as ONE force on the chassis at the drag-weighted submerged centroid, capped at maxG x the
    // rig's weight: a fast entry slows hard (bow wave) instead of stopping dead / standing on its nose (front-wheel drag alone
    // reached 2-3 g and lifted the rear wheels up to 1.3 s)
    const fm = Math.hypot(fx, fy), cap = Wt.maxG * this.weight;
    wet.drag = fm > cap ? cap : fm;
    if (cw > 0 && fm > 1e-6) { const q = fm > cap ? cap / fm : 1; A.applyForce(Vec2(fx * q, fy * q), Vec2(cx / cw, cy / cw), true); }
    wet.any = any;
  }

  /** H-range brake dive: extra nose-down pitch torque = gain x mass x braking deceleration x COM height, faded in with speed
   *  (smoothstep v0..v1 m/s): the tyres' own load transfer alone dived the same ~3° from any speed, so a hard stop from top H
   *  speed read light. Acceleration squat is left to the drive reaction (kept small). Off in Low (crawling), airborne, falling. */
  _brakeDive(dt, brk, rng) {
    const D = this.diveCfg, A = this.chassis, vF = this.forwardSpeed();
    const prev = this._diveV ?? vF; this._diveV = vF;
    const acc = (vF - prev) / dt;
    this._diveA = (this._diveA || 0) + (acc - (this._diveA || 0)) * Math.min(1, dt / D.tau);   // low-passed (bumps / hops)
    let grounded = 0; for (const w of this.wheels) if (w.body.getUserData().contacts.length) grounded++;
    const sp = Math.abs(vF), sg = vF < 0 ? -1 : 1;
    const on = rng === 'H' && brk > 0.05 && grounded >= 3 && !this.falling && !this.offEdge;
    const k = on ? clamp((sp - D.v0) / (D.v1 - D.v0), 0, 1) : 0, w = k * k * (3 - 2 * k);
    const decel = clamp(-this._diveA * sg, 0, D.max);
    let hy = 0; for (const wh of this.wheels) hy += wh.body.getPosition().y;
    const h = clamp(A.getWorldCenter().y - hy / 4 + this.cfg.wheels.radius, 0.3, 1.4);
    const tgt = -sg * D.gain * A.getMass() * decel * h * w;
    this._diveT = (this._diveT || 0) + (tgt - (this._diveT || 0)) * Math.min(1, dt / D.ease);   // no snap on/off
    if (Math.abs(this._diveT) > 1) A.applyTorque(this._diveT, true);
  }

  /** Part 2 pitch extras on the sprung body (TUNING.weight): (1) per-gear multiplier on the drive reaction: extra torque
   *  (gearMul - 1) x driveReaction x the last step's total wheel torque, low-passed per gear (L- builds slowly); (2) engine-braking
   *  dive through the brake-dive path: nose-down torque = engBrake.gain[gear] x m x (commanded engine-brake decel) x COM height,
   *  faded in with speed (crawl speeds count), only off the gas with grip under 3+ tyres. */
  _pitchTorque(dt, key, a, gear) {
    const W = TUNING.weight, A = this.chassis, E = W.engBrake, vF = this.forwardSpeed(), sg = vF < 0 ? -1 : 1;
    let grounded = 0; for (const w of this.wheels) if (w.body.getUserData().contacts.length) grounded++;
    const ok = grounded >= 3 && !this.falling && !this.offEdge;
    const m = W.gearMul[key] ?? 1, tau = W.pitchTau[key] ?? 0.05;
    const pf = W.pitchFade, up = clamp((A.getAngle() - pf[0]) / (pf[1] - pf[0]), 0, 1), drive = ok && m !== 1 ? (1 - up * up * (3 - 2 * up)) * (m - 1) * this.driveline.rho * (this._drv.mode === 1 && a > 0.001 ? this._demT || 0 : this._ebWheelT(sg)) : 0;   // on the gas: the engine's commanded torque (the reaction is engine torque x ratio, a governor / cap that trims the delivered torque does not remove it); off (L- idle governor too): delivered (engine braking)
    this._gearT = (this._gearT || 0) + (drive - (this._gearT || 0)) * Math.min(1, dt / tau);
    let eb = 0;
    if (ok && !this.neutral && a <= 0.05 && this._drv.Tb > 0) {
      const k = clamp((Math.abs(vF) - E.v0) / (E.v1 - E.v0), 0, 1), f = k * k * (3 - 2 * k);
      let hy = 0; for (const wh of this.wheels) hy += wh.body.getPosition().y;
      const h = clamp(A.getWorldCenter().y - hy / 4 + this.cfg.wheels.radius, 0.3, 1.4);
      // Tb/R = engine-brake force (N): m x brakeG g, but only as much as the truck really decelerates (low-passed, _brakeDive):
      // a steady descent held by the engine brake does not dive (it would unload the rear tyres)
      const Fb = Math.min(this._drv.Tb / this.cfg.wheels.radius, this.mass * clamp(-(this._diveA || 0) * sg, 0, Infinity));
      eb = -sg * (E.gain[key] ?? 0) * Fb * h * f;
    }
    this._ebT = (this._ebT || 0) + (eb - (this._ebT || 0)) * Math.min(1, dt / E.ease);
    const t = this._gearT + this._ebT;   // + = nose up (forward drive torque reacts nose-up, like the DrivelineJoint rho term)
    if (Math.abs(t) > 1) A.applyTorque(t, true);
  }

  /** Off-gas delivered wheel torque for the pitch extras: engine braking counts only as far as the truck really decelerates
   *  (low-passed, _brakeDive), so a steady descent held by the engine brake does not pitch nose-down. */
  _ebWheelT(sg) {
    const T = this.wheelTorque || 0;
    if (T * sg >= 0) return T;
    return -sg * Math.min(Math.abs(T), this.mass * clamp(-(this._diveA || 0) * sg, 0, Infinity) * this.cfg.wheels.radius);
  }

  /** Tyre / suspension solve, once per world sub-step (physics SUBSTEPS: 2 x per base step = 240 Hz): spring + damper rates from
   *  the current compression / speed, and the driveline impulses (drive torque, per-wheel vCap governor, engine braking). */
  _subStep(h, k = 0) {
    const dl = this.driveline, D = this._drv, ia = this._impAcc;
    for (let i = 0; i < 4; i++) ia[i] = k ? ia[i] + dl.imp[i] : 0;    // previous sub-step's impulses (the joint resets them)
    if (D.mode === 1) {
      const sg = D.sgn, s = sg * this.shaftSpeed();
      // model 7, clutch locked (Low / R above the idle speed): the engine is a state of its own, `_we` (its speed at the wheels, drive
      // direction +), geared to the shaft both ways with its inertia x ratio². Each sub-step it moves by its own torque: up with what
      // the throttle leaves under the pedal's rpm ceiling (soft limiter), down with the crank drag above it (fuel cut), and by
      // what the joint traded with the wheels last time (flyImp). No separate engine-braking budget, hooked or loose
      const we0 = D.lock ? (dl.two ? dl.fly - dl.flyImp / dl.flyI : s) : 0;
      if (D.lock && we0 >= D.sLock) {
        const fade = clamp((D.sRed - Math.max(we0, this._capShaft())) / (0.06 * D.sRed), 0, 1);
        dl.fly = we0 > D.sRed ? Math.max(D.sRed, we0 - D.dec * h) : Math.min(Math.max(D.sRed, we0), we0 + D.Tw * fade / D.Ie * h);
        dl.flyOn = dl.two = true; dl.flyI = D.Ie; dl.h = h; dl.hold = 0;
        dl.target = sg * 1e9; dl.capW = D.sCap; dl.sgn = sg; dl.initImp = 0;      // the governor keeps only the per-wheel cap (a flaring open-diff wheel)
        const lim7 = (D.Tw + D.dec * D.Ie) * h; dl.minImp = sg > 0 ? -lim7 : 0; dl.maxImp = sg > 0 ? 0 : lim7;   // (cut the drive + the drag: what the governor may take away)
        this._demT = sg * D.Tw * fade;
        this._suspension(h);
        return;
      }
      dl.two = false; dl.h = h;
      const lim = Math.min(D.sRed, Math.max(s, 0) + D.alpha * h);
      const fade = clamp((D.sRed - Math.max(s, this._capShaft())) / (0.06 * D.sRed), 0, 1);   // soft rev limiter / Low governor
      dl.target = sg * lim; dl.capW = D.sRed; dl.sgn = sg;
      dl.initImp = sg * D.Tw * h * fade;
      this._demT = sg * D.Tw * fade;                                  // commanded wheel torque (N*m, forward +) after the soft limiter: the engine's reaction
      // gas on: up to Tw forward; past the ceiling (downhill / gas eased) the engine holds back with its engine braking
      dl.minImp = sg > 0 ? -D.Tb * h : -D.Tw * h;
      dl.maxImp = sg > 0 ? D.Tw * h : D.Tb * h;
      // a spinning (loose) driven tyre winds down with the engine: gas eased / off, the shaft falls at the engine's drag rate
      // plus what the tyres scrub off (DrivelineJoint flywheel carry). Hooked tyres, the brake and a slipping clutch (below the
      // idle speed) are not carried: engine braking, holds and creep stay as they are
      if ((dl.flyOn = D.Ie > 0 && s > D.sLock && this._looseDriven())) { dl.fly = Math.max(D.sLock, s - D.dec * h); dl.flyI = D.Ie; }
      // model 7 hill start: on the gas the in-gear static hold does not let go at once; until the drive torque carries the rig it
      // still resists rolling back (up to the same staticG torque in total), and only that: it never drives forward
      dl.hold = D.lock && D.gas && !this._looseDriven() ? Math.max(0, D.Ts - D.Tw * fade) * h : 0;   // (hooked tyres only: a spinning open-diff wheel stays under its cap)
    } else {
      dl.target = 0; dl.initImp = 0; dl.minImp = -D.Tb * h; dl.maxImp = D.Tb * h;   // off the gas: in-gear engine braking toward a stop
      dl.capW = 0; dl.flyOn = false; dl.two = false; dl.h = h; dl.hold = 0;
    }
    this._suspension(h);
  }

  /** Joint anchors of corner w (chassis frame): droop point + yaw shift (along x); the spring anchor sits oSp along the axis
   *  (planck's linear spring about it = this corner's F(x) and tangent rate); the travel stops move with the roll offset rOff. */
  _anchors(w) {
    const m = w.mountL, a = w.axisL, x = m.x + w.shift, J = w.joint.m_localAnchorA, D = w.droop.m_localAnchorA, B = w.bump.m_localAnchorA;
    J.x = x + a.x * w.oSp; J.y = m.y + a.y * w.oSp;
    D.x = x + a.x * (STOP_ARM - w.rOff); D.y = m.y + a.y * (STOP_ARM - w.rOff);
    B.x = x - a.x * (STOP_ARM + w.rOff); B.y = m.y - a.y * (STOP_ARM + w.rOff);
  }

  /** Corner springs (TUNING.suspension, per sub-step): compression x = geometric (along the axis from the droop point) + roll
   *  offset lz·sin(roll); F(x) = F0 + k0 (x + prog x³/(3T²)) + bump stop, shock damage (soft / sag / warp / flutter); planck's
   *  implicit joint spring carries it (anchor offset + tangent rate), the damper (bump / rebound, digressive) as its damping.
   *  Then the body roll DOF: I φ'' = −Σ (F + c·ẋ)·lz + M g h sin φ − M a_lat h (+ idle shake). */
  _suspension(h) {
    const hc = this.hc, H = this.hcCfg, S = TUNING.suspension, A = this.chassis, mA = 1 / A.getMass(), iA = A.m_invI;
    const fq = (this.phys.time || 0) * 3, fi = Math.floor(fq), fu = fq - fi, fs = fu * fu * (3 - 2 * fu);   // blown valving: slowly wandering spring / damper
    const xf = A.getTransform(), P = xf.p, qc = xf.q.c, qs = xf.q.s, cA = A.getWorldCenter(), vA = A.getLinearVelocity(), wA = A.getAngularVelocity();
    const sr = Math.sin(this.sRoll), rv = this.sRollV;
    let tau = 0;
    // anti-roll bars (model 7, tuning.axles[].arb N/m): F = (x - x of the other side) x k from last sub-step's compressions, so the
    // pair is exactly opposite: load moves across the axle, its total stays (S5). arbDisc: the bar lets go in Low (_arbK)
    const cp = this._cPrev || (this._cPrev = [0, 0, 0, 0]);
    if (this.m7) for (let i = 0; i < 4; i++) cp[i] = this.wheels[i].comp || 0;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi], j = w.joint, dmg = hc.shock[wi], I = w.info, T = I.travel, ax = w.axisL;
      // geometric compression along the axis from the (yaw-shifted) droop point, and its rate
      const lx = w.mountL.x + w.shift, ly = w.mountL.y, Dx = P.x + qc * lx - qs * ly, Dy = P.y + qs * lx + qc * ly;
      const aX = qc * ax.x - qs * ax.y, aY = qs * ax.x + qc * ax.y, pB = w.body.getPosition(), vB = w.body.getLinearVelocity();
      const dx = pB.x - Dx, dy = pB.y - Dy, cg = dx * aX + dy * aY;
      const vDx = vA.x - wA * (Dy - cA.y), vDy = vA.y + wA * (Dx - cA.x);
      const vg = (vB.x - vDx) * aX + (vB.y - vDy) * aY + wA * (dy * aX - dx * aY);
      const r = w.lz * sr, x = cg + r, xv = vg + w.lz * rv;          // physical compression (roll included) and its rate
      const fl = dmg > 0 ? noise(fi, wi + 1) * (1 - fs) + noise(fi + 1, wi + 1) * fs : 0;   // (smooth: a stepped one shook the truck)
      const k0 = I.k0 * (1 - H.shockStiffnessLoss * dmg) * (1 + H.shockFlutter * dmg * fl * 0.5), q = x / T;
      let F = I.F0 + k0 * (x + I.prog / 3 * x * q * q) - I.k0 * H.shockSag * dmg * T - I.k0 * w.sagAdd, kt = k0 * (1 + I.prog * q * q);   // sagAdd: step 8 hook (m of lost ride height)
      if (x < 0) { F = I.F0 + k0 * x; kt = k0; }                       // past the strap (the rope holds it; numerical only)
      const xb = (I.bAt - H.shockWarp * dmg) * T;                  // warped shock bottoms early
      if (x > xb) { F += I.kb * (x - xb); kt += I.kb; w.stopF = I.kb * (x - xb); if (w.stopF > w.stopPk) w.stopPk = w.stopF; } else w.stopF = 0;
      if (I.arb > 0) F += I.arb * (I.arbDisc ? this._arbK ?? 1 : 1) * (cp[wi] - cp[wi ^ 1]);
      if (F < 0) F = 0;
      // damper: bump / rebound by the stroke direction, digressive above digressV, worn / fluttering when damaged
      const c0 = (xv >= 0 ? I.cb : I.cr) * (1 - H.shockDampingLoss * dmg) * (1 - H.shockFlutter * dmg * Math.abs(fl)), av = Math.abs(vg);
      const cEq = av > I.dV ? c0 * (I.dV + (1 - I.dG) * (av - I.dV)) / av : c0;
      w.oSp = cg - F / kt; w.rOff = r; this._anchors(w);
      const pBx = pB.x - cA.x, pBy = pB.y - cA.y, sAx = pBx * aY - pBy * aX;
      const mEff = 1 / (mA + 1 / w.body.getMass() + iA * sAx * sAx), om = Math.sqrt(kt / mEff);
      j.setSpringFrequencyHz(om / (2 * Math.PI));
      j.setSpringDampingRatio(cEq / (2 * mEff * om));
      w.springForce = F; w.comp = x; w.compV = xv;
      tau -= (F + c0 * xv) * w.lz;
    }
    // body roll (TUNING.suspension): corner forces about the centre line, gravity tipping over the contact line (COM height),
    // cornering (a_lat = vx · yaw rate), idle engine shake; held where it was while tipping / falling off the edge (the drawn
    // roll = edge roll + body roll, so the lean carries straight into the tip: no snap back to level)
    if (this.falling || this.tip) { this.sRollV = 0; this._bellyBrake(h); return; }
    const M = A.getMass(), g = Math.abs(this.phys.gravity.y), up = qc;   // chassis up · world up
    let hy = 0; for (let i = 0; i < 4; i++) hy += this.wheels[i].body.getPosition().y;
    const hc0 = clamp(cA.y - hy / 4 + this.cfg.wheels.radius, 0.2, 1.6);
    // idle engine shake (TUNING.variance): the crank's torque pulses rock the body in roll at rpm / 60 Hz, strongest at idle
    let shake = 0;
    if (this.engineRunning()) {
      const V = TUNING.variance, e = this.cfg.engine, f = this.rpm / 60, w2 = 2 * Math.PI * f;
      const k = clamp(1 - (this.rpm - e.idleRpm) / (V.shakeFade * e.idleRpm), 0, 1) * (1 - 0.7 * clamp(this._thr, 0, 1));
      this._shakePh = ((this._shakePh || 0) + f * h) % 1;
      if (k > 0) shake = this.rollI * w2 * w2 * V.shakeRoll * k * Math.sin(2 * Math.PI * this._shakePh);
    }
    tau += M * g * up * hc0 * sr - M * vA.x * (this.yawRate || 0) * hc0 + shake + this._bellyTau;
    // a tyre hanging over the edge (past the rim, w.hang): the body leans toward it at most TUNING.tip.hangLean (corner sags, then the
    // frame rests on the rim; no belly slam, no diagonal see-saw to the roll limit)
    // -- a stiff, damped stop (4 Hz, ζ 0.7), never a clamp: the lean can't snap when the second tyre goes over
    const hl = TUNING.tip.hangLean, sd = this._hangSide;
    if (sd && sd * this.sRoll > hl) { const k = this.rollI * 631.7; tau -= sd * k * (sd * this.sRoll - hl) + 2 * 0.7 * Math.sqrt(k * this.rollI) * this.sRollV; }
    this.sRollV += tau / this.rollI * h;
    this.sRoll += this.sRollV * h;
    this._bellyBrake(h);
    if (Math.abs(this.sRoll) > S.rollMax) { this.sRoll = Math.sign(this.sRoll) * S.rollMax; this.sRollV = 0; }
  }

  /** Frame landing (TUNING.edges bellyBrake): the chassis corner closest to the belly lane, dropping toward it from within
   *  bellyBrake m, gets an upward force braking it to reach the lane at rest (v²/2·gap, capped): frame + skid compliance, so a
   *  frame dropping onto the rim / lip lands instead of stopping dead in one step (the rigid lane contact = the jolt). */
  _bellyBrake(h) {
    if (this.falling || Math.cos(this.chassis.getAngle()) < 0.5) return;   // upright frame only (rolled over: its 'bottom' is the roof)
    if (!this.wheels.some(w => Math.abs(w.z) > TRAIL.edge)) return;   // at the trail edge only (ledge / drop landings keep their bump-stop hits)
    const E = TUNING.edges, A = this.chassis, P = this.phys, bl = this.belly;
    // samples along the frame bottom (chassis box underside, 17 points: the lane's lip crest / rim corner can meet the flat
    // bottom between polygon vertices); only while some part of it is dropping
    const bx = this._box(), V = this._chV || (this._chV = Array.from({ length: 17 }, (_, i) => Vec2(bx.x0 + (bx.x1 - bx.x0) * i / 16, bx.y0)));
    if (A.getLinearVelocityFromLocalPoint(V[0]).y > -0.15 && A.getLinearVelocityFromLocalPoint(V[16]).y > -0.15) return;
    let best = 0, bp = null;
    for (const v of V) {
      const p = A.getWorldPoint(v), g = P.groundAt(p.x), gap = p.y - (g + P._bellyAt(bl, p.x, g, bl.z));
      if (!(gap > 0.003 && gap < E.bellyBrake)) continue;
      const vy = A.getLinearVelocityFromWorldPoint(p).y;
      if (vy >= -0.15) continue;
      const a = vy * vy / (2 * gap);
      if (a > best) { best = a; bp = p; }
    }
    if (bp && best > 0.5) A.applyForce(Vec2(0, A.getMass() * Math.min(best, E.bellyBrakeMax)), bp, true);
  }

  /** Fastest driven wheel's tread-relative spin in the drive direction (rad/s, >= 0): the governed quantity (vCap per wheel). */
  _capShaft() {
    const d = this.driveline.driven(), wc = this.chassis.getAngularVelocity();
    let m = 0;
    for (let k = 0; k < d.length; k++) m = Math.max(m, Math.abs(this.wheels[d[k]].body.getAngularVelocity() - wc));
    return m;
  }

  /** 4WD (centre locks with it): engages any time up to TUNING.fourWD.maxKmh unless a wheel is spinning in the air (waits:
   *  fourWDPending); off is always instant. */
  _fourWDGate(vAbs) {
    const want = !!this.controls.fourWD, F = TUNING.fourWD;
    if (!want) this._4wd = false;
    else if (!this._4wd && vAbs * 3.6 <= F.maxKmh) {
      const R = this.cfg.wheels.radius, v = this.forwardSpeed(), wc = this.chassis.getAngularVelocity();
      let air = false;
      for (const w of this.wheels) if (!w.body.getUserData().contacts.length && Math.abs(DIR * (w.body.getAngularVelocity() - wc) * R - v) > F.airSpin) air = true;
      if (!air) this._4wd = true;
    }
    this.fourWDPending = want && !this._4wd;
  }

  /** Lockers: F only with 4WD engaged; e-locker auto-out above offKmh (requested locks flash, re-engage below onKmh). Sets the
   *  hard-ground yaw penalty for _lateral and fires 'lock-engage' on every engagement edge (HUD / camera kick / clunk). */
  _lockGate(vAbs) {
    const c = this.controls, L = TUNING.locks, dl = this.driveline, k = vAbs * 3.6;
    if (k > L.offKmh) this._lockOut = true; else if (k < L.onKmh) this._lockOut = false;
    const wantF = !!c.lockF && dl.fourWD, wantR = !!c.lockR;
    const F = wantF && !this._lockOut, R = wantR && !this._lockOut;
    if ((F && !dl.lockF) || (R && !dl.lockR)) this._event('lock-engage', { front: F && !dl.lockF, rear: R && !dl.lockR });
    const auto = this._lockOut && (wantF || wantR);
    if (auto && !this.lockAuto) this._event('lock-auto-off', { kmh: k });
    this.lockAuto = auto;
    dl.lockF = F; dl.lockR = R;
    // yaw penalty on hard ground (share of the locked axle's grounded tyres on hard ground; mud / snow: none)
    const share = ai => { let n = 0, hd = 0; for (const w of this.wheels) if (w.axle === ai && w.surface) { n++; if (hardGround(w.surface)) hd++; } return n ? hd / n : 0; };
    let m = 1;
    if (F && R) m = 1 - (1 - L.yawAll) * (share(0) + share(1)) / 2;
    else { if (F) m *= 1 - (1 - L.yawF) * share(0); if (R) m *= 1 - (1 - L.yawR) * share(1); }
    this._yawMul = m;
  }

  _postStep(dt) {
    const dl = this.driveline;
    let sum = 0;
    for (let i = 0; i < 4; i++) { const im = this._impAcc[i] + dl.imp[i]; this.wheels[i].driveTorque = im / dt; sum += im; }
    this.wheelTorque = sum / dt;
    const e = this.cfg.engine, G = this._ratio();
    const rpmShaft = this._capShaft() * G * 30 / Math.PI;
    const on = this.engineRunning();
    const tgt = on ? clamp(Math.max(this._rpmTarget || e.idleRpm, rpmShaft), e.idleRpm, e.redlineRpm * 1.05) : this._rpmTarget;
    // in gear the crank is geared to the wheels: the rpm follows the shaft (tgt) at once, slowing only with the truck, or as fast as spinning
    // tyres regain grip. Free (N / snapped shafts): its own flywheel, friction and compression (freeRev)
    if (on && this._free && this.rpm >= e.idleRpm * 0.98) this.rpm = freeRev(e, this.rpm, Math.max(tgt, e.idleRpm), this._thr, this.power ?? 1, dt);
    else this.rpm += (tgt - this.rpm) * Math.min(1, dt * (on ? 14 : 6));
    this._hardcore(dt, on);
    this._fuel(dt, on);
    this._refuel(dt, on);
    this._impacts(dt);
  }

  /** Surface name under a wheel (strongest current contact; '' in the air): read-only, for impact sound voicing. */
  _wheelSurf(w) {
    const recs = w.body.getUserData().contacts; let best = '', ip = -1;
    for (let i = 0; i < recs.length; i++) if (recs[i].impulse > ip && recs[i].surface) { ip = recs[i].impulse; best = recs[i].surface; }
    return best;
  }

  /** Part 2 impact events ('impact' {kind, wheel, name, speed, impulse}; Part 3 turns them into camera / dust / audio):
   *  bump    a corner reaches variance.bumpEvAt of its travel (event-only depth; the stop engages at suspension.bumpAt) closing faster than variance.bumpV m/s;
   *          impulse = bump-stop spring + hard-stop impulse over the hit (emitted when it lets go, or after 0.3 s)
   *  droop   a wheel extends onto its droop strap faster than variance.droopV m/s (the clunk); impulse = strap impulse, 0.1 s
   *  rock    a tyre's contact on rock (rock surface, boulder) closes faster than variance.rockV m/s (per-wheel cooldown) */
  _impacts(dt) {
    const V = TUNING.variance, SUB = FIXED_DT / TUNING.sim.substeps, rockRe = TUNING.slip.rock;
    for (let wi = 0; wi < 4; wi++) {
      const w = this.wheels[wi], T = w.info.travel, xb = w.info.bAt * T, xe = Math.min(xb, V.bumpEvAt * T), im = w.imp || (w.imp = { b: 0, bv: 0, bi: 0, bt: 0, d: 0, dv: 0, di: 0, dt: 0, rc: 0, pv: 0 });
      // bump stop
      if (!im.b && w.comp > xe && w.compV > V.bumpV) { im.b = 1; im.bv = w.compV; im.bi = 0; im.bt = 0; }
      if (im.b) {
        im.bi += (w.info.kb * Math.max(0, w.comp - xb) + Math.max(0, w.bump.m_impulse) / SUB) * dt; im.bt += dt;
        if (w.comp < xe - 0.01 || im.bt > 0.3) { this._event('impact', { kind: 'bump', wheel: wi, name: w.name, speed: im.bv, impulse: im.bi, surf: this._wheelSurf(w) }); im.b = 0; }
      }
      // droop strap: armed once the wheel is clearly off it (> 5 % travel); fires when it reaches it extending fast (one clunk)
      const fd = Math.max(0, -w.droop.m_impulse / SUB);
      if (im.d === 0 && w.comp > 0.05 * T) im.d = 3;
      else if (im.d === 3 && w.comp < 0.01 * T) { if (im.pv > V.droopV) { im.d = 1; im.dv = im.pv; im.di = 0; im.dt = 0; } else im.d = 0; }
      if (im.d === 1) {
        im.di += fd * dt; im.dt += dt;
        if (im.dt >= 0.1) { this._event('impact', { kind: 'droop', wheel: wi, name: w.name, speed: im.dv, impulse: im.di, surf: this._wheelSurf(w) }); im.d = 0; }
      }
      im.pv = Math.max(im.pv * 0.5, -w.compV);                        // recent extension speed (peak-held a few steps: the strap stops it in one)
      // rock hits
      if (im.rc > 0) im.rc -= dt;
      else {
        const recs = w.body.getUserData().contacts;
        let vn = 0, ip = 0;
        for (let i = 0; i < recs.length; i++) { const r = recs[i]; if (r.vn > vn && rockRe.test(r.surface)) { vn = r.vn; ip = r.impulse; } }
        if (vn > V.rockV) { this._event('impact', { kind: 'rock', wheel: wi, name: w.name, speed: vn, impulse: ip, surf: this._wheelSurf(w) }); im.rc = V.rockCool; }
      }
    }
  }

  // -- fuel: burn ~ (rpm/redline)^2 x throttle + wheelspin; empty tank = no power ('out-of-fuel')
  _fuel(dt, on) {
    const hc = this.hc, F = this.fuelCfg, e = this.cfg.engine;
    if (!on || hc.dry) return;
    const thr = this._thr, r = this.rpm / e.redlineRpm, k4 = this.driveline.fourWD ? TUNING.fourWD.fuel : 1;   // 4WD burns more
    const v = this.forwardSpeed(), R = this.cfg.wheels.radius, w = this.chassis.getAngularVelocity();
    let spin = 0;
    for (const wh of this.wheels) spin = Math.max(spin, Math.abs(DIR * (wh.body.getAngularVelocity() - w) * R - v));
    const reel = this.winch && this.winch.attached && this.controls.winch ? 0.35 : 1;   // the drum does the pulling: tyres only paddle
    const kr = (this.gears[this.gearKey()] || {}).revFuel ?? 1;   // Low / R redline at the cap: rev term scaled per gear
    const idle = (thr <= 0.001 && this.rpm > e.idleRpm * 1.05 ? 0 : F.idle) * (this.air.flow > 0 ? this.airCfg.idleFuel : 1);   // off the gas above idle rpm: overrun fuel cut; the compressor loads the idle
    const before = hc.fuel;
    hc.fuel = Math.max(0, hc.fuel - (idle + F.rev * kr * r * r * thr + F.spin * reel * Math.min(spin / F.spinRef, 1) * thr) * k4 * dt / F.tank);
    this.fuelUsed += before - hc.fuel;
    if (hc.fuel <= 0) { hc.dry = true; this._event('out-of-fuel'); this._stall('fuel'); }
  }

  // -- hardcore wear / failure (runs after every step, using this step's contacts) ---------------
  _hardcore(dt, on) {
    const hc = this.hc, H = this.hcCfg, c = this.controls, dl = this.driveline;
    const [m0, m1] = H.bindMu;
    const grip = wh => {
      const r = wh.body.getUserData().contacts;
      let mu = 0;
      for (let i = 0; i < r.length; i++) if (r[i].mu > mu) mu = r[i].mu;
      return clamp((mu - m0) / (m1 - m0), 0, 1);
    };
    const W = this.wheels;
    const gF = Math.min(grip(W[FL]), grip(W[FR])), gR = Math.min(grip(W[RL]), grip(W[RR]));
    // gas held while the engine drag (TUNING.engDrag) holds back on a descent (delivered wheel torque against the drive direction, at
    // least half the engine-brake torque, and that drag a real one >= 0.05 g: the small trims at the cap on the flat, and H's
    // near-free-wheeling drag, do not count) is not mashing
    const holding = this._drv.mode === 1 && this._drv.Tb > 0.05 * this.weight * this.cfg.wheels.radius && this.wheelTorque * this._drv.sgn < -0.5 * this._drv.Tb;
    const thr = on && dl.driven().length && !holding ? this._thr : 0;
    const load = thr * this.power * Math.min(1 + Math.abs(this.forwardSpeed()) / H.bindSpeed, H.bindCap);
    const wear = (v, bind, free, gain, cool) =>
      bind > free ? v + (bind - free) * gain * dt : Math.max(0, v - cool * (1 - bind / free) * dt);

    // locked diffs on driven, gripping axles -> axle-shaft stress
    const lockOn = [dl.fourWD && dl.lockF, dl.lockR], g = [gF, gR];
    for (let ai = 0; ai < 2; ai++) {
      if (hc.axleBroken[ai]) continue;
      const bind = lockOn[ai] ? g[ai] * load : 0;
      const fast = Math.abs(this.forwardSpeed()) > H.lockerFastSpeed && g[ai] >= H.lockerFastGrip ? H.lockerFastGain : 1;
      hc.axle[ai] = wear(hc.axle[ai], bind, H.axleFree, H.axleGain * fast, H.axleCool);
      if (hc.axle[ai] >= 1) {
        hc.axle[ai] = 1; hc.axleBroken[ai] = true;
        this._event('axle-snap', { axle: this.cfg.axles[ai].name });
      }
    }
    // locked centre (4WD) with both axles gripping -> transfer-case heat
    if (hc.xferHot) {
      hc.xfer = Math.max(0, hc.xfer - H.xferCool * dt);
      if (hc.xfer <= H.xferRecover) { hc.xferHot = false; this._event('cooled', { part: 'xfer' }); }
    } else {
      const bind = dl.fourWD && !hc.axleBroken[0] && !hc.axleBroken[1] ? Math.min(gF, gR) * load : 0;
      hc.xfer = wear(hc.xfer, bind, H.xferFree, H.xferGain, H.xferCool);
      if (hc.xfer >= 1) { hc.xfer = 1; hc.xferHot = true; this._event('overheat', { part: 'xfer' }); }
    }
    // transmission: a bogged torque converter (4H) churns its fluid -> transTemp; at 1 the 4H drive slips
    if (hc.transHot) {
      hc.trans = Math.max(0, hc.trans - H.transCool * (this.range() !== 'H' ? 1 : 1 - 0.6 * thr) * dt);
      if (hc.trans <= H.transRecover) { hc.transHot = false; this._event('cooled', { part: 'trans' }); }
    } else if (hc.bog > 0) {
      hc.trans += H.transGain * thr * hc.bog * (this._climb > H.transSteepDeg ? H.transSteepGain : 1) * dt;
      if (hc.trans >= 1) { hc.trans = 1; hc.transHot = true; this._event('overheat', { part: 'trans' }); }
    } else hc.trans = Math.max(0, hc.trans - H.transCool * (1 - 0.6 * thr) * dt);
    // engine: heat = load x rpm - cooling (fan + airspeed). Load = torque share asked of the engine x how hard it is made to work: free-
    // running work is mild (engineBase), wheelspin and lugging uphill the full thing; a low-range climb has next to no airflow
    const e = this.cfg.engine, va = Math.abs(this.forwardSpeed()), vt = Math.abs(this.shaftSpeed()) * this.cfg.wheels.radius;
    const spin = this.neutral ? 0 : clamp((vt - va) / Math.max(vt, 0.5), 0, 1), lugE = this.neutral ? 0 : clamp(this._climb / H.engineLugDeg, 0, 1);
    const loadE = on ? this.engineTorque / (this._teMax ?? (this._teMax = Math.max(...e.torqueCurve.map(p => p[1])))) * Math.min(1, H.engineBase + H.engineSpin * spin + H.engineLug * lugE) : 0;
    const rs = on ? Math.min(1, this.rpm / e.redlineRpm) : 0;
    hc.engine = Math.max(0, hc.engine + (H.engineGain * (1 + H.engineBody * hc.body) * loadE * rs - H.engineFan * (0.5 + 0.5 * rs) - H.engineAir * va) * dt);
    if (!hc.engineHot && hc.engine >= 1) { hc.engine = 1; hc.engineHot = true; this._event('overheat', { part: 'engine' }); }
    else if (hc.engineHot && hc.engine <= H.engineRecover) { hc.engineHot = false; this._event('cooled', { part: 'engine' }); }
    if (hc.engine > 1) hc.engine = 1;

    // impacts: chassis slams, wheel hits across / along the suspension axis
    const A = this.chassis, fx = A.getWorldVector(Vec2(1, 0)), up = A.getWorldVector(Vec2(0, 1));
    let bodyHit = 0, hx = 0;
    if (this._grace > 0) { this._grace -= dt; return; }          // just recovered: settling back onto the trail is free
    for (const r of A.getUserData().contacts) if (r.vn > bodyHit) { bodyHit = r.vn; hx = A.getLocalPoint(Vec2(r.x, r.y)).x; }
    let dBody = 0;
    if (bodyHit > H.bodyHit) {
      dBody = (bodyHit - H.bodyHit) * H.bodyScale;
      const ai = hx >= 0 ? 0 : 1;                         // the axle nearest the hit takes half of it
      hc.shock[2 * ai] = Math.min(1, hc.shock[2 * ai] + dBody * 0.5);
      hc.shock[2 * ai + 1] = Math.min(1, hc.shock[2 * ai + 1] + dBody * 0.5);
    }
    let dShock = 0, crash = bodyHit >= H.crashBody ? bodyHit : 0;
    for (let wi = 0; wi < 4; wi++) {
      let d = 0;
      for (const r of W[wi].body.getUserData().contacts) {
        if (!(r.vn > 0)) continue;
        const across = r.vn * Math.abs(r.nx * fx.x + r.ny * fx.y), along = r.vn * Math.abs(r.nx * up.x + r.ny * up.y);
        d = Math.max(d, (across - H.wheelHit) * H.wheelScale, (along - H.dropHit) * H.dropScale);
        // head-on into a near-vertical face (wall / boulder / log end): the contact normal lies along the chassis, not up it
        if (across >= H.crashWheel && Math.abs(r.nx * up.x + r.ny * up.y) < 0.5) crash = Math.max(crash, across);
      }
      if (d > 0) { hc.shock[wi] = Math.min(1, hc.shock[wi] + d); dShock = Math.max(dShock, d); }
    }
    // rollover: first roof landing of each roll
    const upside = Math.cos(A.getAngle());
    if (!hc.rolled && upside < -0.3 && A.getUserData().contacts.length) {
      hc.rolled = true;
      dBody += H.rollDamage;
      for (let wi = 0; wi < 4; wi++) hc.shock[wi] = Math.min(1, hc.shock[wi] + H.rollShockDamage);
      this._event('rollover');
    } else if (hc.rolled && upside > 0.5) hc.rolled = false;
    if (dBody > 0) hc.body = Math.min(1, hc.body + dBody);
    // a CRASH kills a running engine (stall, only the key restarts it): the chassis slammed (>= crashBody m/s) or a tyre hit a
    // near-vertical face head-on (>= crashWheel m/s). Ramps, ledge lips and landings (normal up the suspension) never do
    const heavy = crash > 0 && !hc.off && hc.crank <= 0;
    if (dBody + dShock > 0.02) this._event('damage', { body: dBody, shock: dShock, total: hc.body, stalled: heavy });
    if (heavy) this._stall('impact');
  }

  // -- plain-data views (renderer / HUD / tests consume only these) ----------------------------
  /** Static description for drawing: chassis polygons in the chassis frame. */
  getShape() {
    const c = this.cfg;
    return {
      shapes: c.chassis.shapes.map(s => ({ kind: s.kind, points: s.points })),
      collide: (c.chassis.collide || []).map(s => ({ kind: s.kind, points: s.points })),   // collision-only parts (drawn by their part: rack)
      wheelRadius: c.wheels.radius,
      halfTrack: this.halfTrack, tyreWidth: this.tyreWidth, wheelbase: this.wheelbase,
      axles: c.axles.map((a, i) => ({ x: a.mount[0], y0: a.mount[1], y1: a.mount[1] + this.axleInfo[i].travel })),   // hub height at full droop / full bump (drawn wheel arches)
      winchMount: c.winch.mount,
      redlineRpm: c.engine.redlineRpm,
    };
  }

  getState() {
    const st = this._state || (this._state = { wheels: this.wheels.map(() => ({ contacts: [] })), winch: {}, com: {}, chassisContacts: [] });
    const b = this.chassis, p = b.getPosition(), v = b.getLinearVelocity(), cm = b.getWorldCenter(), c = this.controls;
    const R = this.cfg.wheels.radius, dtInv = 1 / FIXED_DT;
    st.x = p.x; st.y = p.y; st.angle = b.getAngle();
    st.vx = v.x; st.vy = v.y; st.omega = b.getAngularVelocity();
    st.speed = this.forwardSpeed();
    st.com.x = cm.x; st.com.y = cm.y;
    st.engineTorqueMax = this._teMax ?? (this._teMax = Math.max(...(Array.isArray(this.cfg.engine.torqueCurve[0]) ? this.cfg.engine.torqueCurve.map(p => p[1]) : this.cfg.engine.torqueCurve)));   // read-only (Part 3 idle-shake size)
    st.idleRpm = this.cfg.engine.idleRpm;
    st.weightN = this.weight;                                        // read-only (Part 3: renderer tyre squash vs the static load share)
    st.rpm = this.rpm; st.engineTorque = this.engineTorque; st.wheelTorque = this.wheelTorque;
    const rng = this.range();
    st.gear = this.neutral ? 'N' : this.reverse ? 'R' : rng; st.range = rng; st.pendingRange = this.pendingRange;
    st.gate = c.gate != null ? this._gate : this.reverse ? 'R' : rng; st.neutral = this.neutral;
    st.reverse = this.reverse;
    st.fourWD = !!c.fourWD; st.lockF = !!c.lockF; st.lockR = !!c.lockR; st.low = rng !== 'H';   // requested
    const dl = this.driveline;                                       // engaged: 4WD (gate / xfer heat), lockers (F needs 4WD, auto-out)
    st.fourWDOn = dl.fourWD; st.fourWDPending = this.fourWDPending; st.lockFOn = dl.lockF; st.lockROn = dl.lockR; st.lockAuto = this.lockAuto;
    const gk = this.gearKey(), gc = this.gears[gk] || this.gears.H;
    { const a = this.air, o = st.air || (st.air = {}); o.psi = a.psi; o.k = a.k; o.flow = a.flow; o.wait = a.wait; o.want = clamp(c.air | 0, 0, this.airCfg.psi.length - 1); }
    st.gearKey = gk; st.vCap = kmh(gc.vCapKmh); st.sputter = !!this.sputter;
    st.throttle = this._thr; st.pedal = c.throttle; st.brake = c.brake;
    st.upsideDown = Math.cos(st.angle) < 0;
    // edge: roll (+ = right side down), chassis over the rim, fell (FALL_DEPTH under), edgeGap = rim - outermost tyre edge |z|
    let eg = Infinity; for (const w of this.wheels) eg = Math.min(eg, TRAIL.rim - Math.abs(w.z) - this.tyreWidth / 2);
    st.roll = this.roll; st.rollDy = this.rollDy; st.tipping = !!this.tip; st.offEdge = this.offEdge || this.wheels.some(w => w.offEdge); st.fell = this.fell; st.edgeGap = eg; st.falling = !!this.falling;
    st.bodyRoll = this.sRoll; st.bodyRollV = this.sRollV;           // suspension body roll (rad, + = near / right side down)
    st.z = this.z; st.yaw = this.yaw; st.vz = this.vz; st.steer = this.steerAngle; st.steerMax = this.steerCfg.maxSteer; st.steerInput = c.steer || 0;
    const hc = this.hc, hs = st.hardcore || (st.hardcore = {});
    hs.axleStress = hc.axle; hs.axleBroken = hc.axleBroken; hs.xferHeat = hc.xfer; hs.xferHot = hc.xferHot;
    hs.engineHeat = hc.engine; hs.engineHot = hc.engineHot; hs.stalled = hc.stalled; hs.cranking = hc.crank > 0; hs.noStart = !!hc.noStart;   // last key turn didn't catch (HUD: red KEY)
    hs.engineOff = hc.off && hc.crank <= 0; hs.lugStall = hc.lug; hs.crank = hc.crank > 0 ? 1 - hc.crank / (hc.crankLen || this.hcCfg.crankTime) : 0; hs.crankCoughs = hc.crankCough || 0;
    hs.bog = hc.bog; hs.transTemp = hc.trans; hs.transHot = hc.transHot; hs.body = hc.body; hs.shock = hc.shock; hs.power = this.power ?? 1; hs.misfire = hc.misfire; hs.fuel = hc.fuel; hs.dry = hc.dry;
    st.fuelUsed = this.fuelUsed; st.fuelAdded = this.fuelAdded; st.refuelTime = this.refuelTime; st.refuelling = this.refuelling;
    st.fuel = hc.fuel;
    hs.water = !!hc.water;                                           // intake went under water (spec-00 flag for the future damage system)
    const wt = this.wet; st.wade = wt && wt.any ? { depth: wt.depth, sub: wt.sub, intake: wt.intake, y: wt.y } : null;   // level water immersion (m per wheel)
    hs.lug = Number.isFinite(hc.bog) ? hc.bog : 0;                  // lugging 0..1 = converter bog (debug / exhaust smoke)
    st.engineOn = this.engineRunning(); st.engineRunning = st.engineOn;
    st.stalled = hc.stalled;
    for (let i = 0; i < this.wheels.length; i++) {
      const w = this.wheels[i], o = st.wheels[i], wp = w.body.getPosition();
      const top = b.getWorldPoint(w.shockTopL), piv = b.getWorldPoint(w.linkPivotL);
      o.name = w.name; o.side = w.side; o.axle = w.axle; o.radius = R;
      o.x = wp.x; o.y = wp.y; o.angle = w.body.getAngle(); o.omega = w.body.getAngularVelocity();
      o.z = w.z; o.lz = w.lz; o.dx = w.shift;                 // trail z, chassis-local z (±half track), yaw anchor shift (chassis x)
      // hub without the yaw shift, ON its suspension axis within the travel stops: a hard landing makes planck's wheel joint
      // give way for a few steps (the hub slides off the axis / past a stop and back), which drew as a stretched truck
      const X = w.axisL, cl = clamp(w.comp - w.rOff, -w.rOff - 0.02, w.info.travel - w.rOff + 0.02);   // geometric, within the (rolled) stops
      const hp = b.getWorldPoint(Vec2(w.mountL.x + X.x * cl, w.mountL.y + X.y * cl));
      o.hx = hp.x; o.hy = hp.y;
      o.steer = w.axle === 0 ? this.steerAngle : 0;
      o.mountX = top.x; o.mountY = top.y;              // shock upper mount (world)
      o.linkX = piv.x; o.linkY = piv.y;                // suspension link pivot on the frame (world)
      o.travel = w.comp;                               // m of compression from full droop (body roll included)
      o.compression = w.comp / w.info.travel;          // 0 = full droop, 1 = full bump
      o.susSpeed = w.compV;
      o.springForce = w.springForce;
      o.driveTorque = w.driveTorque;                   // N*m from the driveline (forward +)
      o.surfaceSpeed = DIR * (o.omega - st.omega) * R; // tyre tread speed relative to chassis (forward +)
      o.slip = o.surfaceSpeed - st.speed;              // m/s of wheelspin (+) / lock-up (-)
      o.bite = w.tire.bite ?? 1; o.loose = !!w.tire.loose;   // tyre bite vs its peak (hooked: up to slip.breakLoose; loose: 1 .. spinFloor)
      const recs = w.body.getUserData().contacts;
      o.contacts.length = 0;
      let load = 0, surf = null;
      for (let k = 0; k < recs.length; k++) {
        const r = recs[k], f = r.impulse * dtInv;
        o.contacts.push({ x: r.x, y: r.y, nx: r.nx, ny: r.ny, force: f, vn: r.vn, surface: r.surface, mu: r.mu, terrain: r.terrain });
        load += f; surf = r.surface;
      }
      o.load = load; o.surface = surf; o.grounded = recs.length > 0; o.sink = w.sink || 0; o.lam = w.tire.lam || 0;
      o.damage = hc.shock[i];                          // 0..1 shock damage (warped / blown)
      o.stopF = w.stopF; o.stopPk = w.stopPk; o.comp = w.comp; o.sagAdd = w.sagAdd;   // step 8 hooks: bump-stop force now / peak (N), compression (m), lost ride height
      o.tMax = w.tire.tMax;                            //   the carcass' soft range now (m; the renderer squashes the drawn tyre up to it)
      o.rim = load > w.tire.kt * w.tire.tMax;          //   tyre squashed past its soft range: the rim / sidewall carries the rest
    }
    {                                                            // body pitch relative to the axle line (hubs front vs rear): renderer draws it x TUNING.render.pitchGain
      const W = st.wheels, fx = 0.5 * (W[0].hx + W[1].hx), fy = 0.5 * (W[0].hy + W[1].hy), rx = 0.5 * (W[2].hx + W[3].hx), ry = 0.5 * (W[2].hy + W[3].hy);
      st.pitchDyn = fx > rx ? st.angle - Math.atan2(fy - ry, fx - rx) : 0;
    }
    st.chassisContacts.length = 0;
    for (const r of b.getUserData().contacts) st.chassisContacts.push({ x: r.x, y: r.y, nx: r.nx, ny: r.ny, force: r.impulse * dtInv, vn: r.vn, surface: r.surface, terrain: r.terrain });
    const wn = this.winch, ws = st.winch, m = wn.mountWorld(), an = wn.anchorWorld();
    ws.attached = wn.attached; ws.broken = wn.broken; ws.tension = wn.tension; ws.peakTension = wn.peakTension;
    ws.length = wn.length; ws.maxLength = wn.maxLength; ws.maxPull = wn.maxPull; ws.breakTension = wn.breakTension;
    ws.reeling = wn.reel > 0;
    ws.mx = m.x; ws.my = m.y; ws.ax = an ? an.x : 0; ws.ay = an ? an.y : 0;
    return st;
  }
}
