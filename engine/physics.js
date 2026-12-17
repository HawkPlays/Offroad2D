// engine/physics.js — Offroad2D physics world. NO rendering / DOM code in this file.
// Units: metres, kilograms, seconds, radians. +x = forward (right), +y = up.
import * as planck from './vendor/planck.mjs';   // vendored esm.sh build of planck@1.5.1 (works offline)
import { buildRough, roughFitAt, roughBreaks } from './rough.js';
import { buildRelief, reliefNoise, reliefTyre, reliefAt, reliefSpan, reliefSurface } from './relief.js';
import { TRAIL, zoneAtZ, laneOffset, laneZ, rutAt, rutUnder, edgeDrop, isWall, edgeNoise, buildEdges, edgeTypeAt, edgeOffset, edgeEnv, ropeHull, ropeEndZ } from './trail.js';
import { TUNING, slipCurve } from './tuning.js';
export { planck, TRAIL, TUNING };

const Vec2 = planck.Vec2;

// TUNING.sim: fixed base step 1/120 s (vehicle logic, lanes, winch, logs, ruts, bridges) with the planck world solve (tyre
// contacts, suspension joints, driveline) in SUBSTEPS (2) sub-steps of SUB_DT = 1/240 s; forces applied at the base step act
// over both sub-steps (auto-clear off); a frame's dt is clamped to MAX_FRAME_DT (0.05 s = 6 base steps)
export const FIXED_DT = 1 / TUNING.sim.hz;
export const SUBSTEPS = TUNING.sim.substeps;
export const SUB_DT = FIXED_DT / SUBSTEPS;
export const MAX_FRAME_DT = TUNING.sim.maxFrameDt;
export const VEL_ITERS = 10;
export const POS_ITERS = 4;
// TERRAIN = rock polygons, GROUND = shared ground chains (chassis, logs), LANE << k = per-wheel lane colliders (8 bits)
export const CAT = { TERRAIN: 1, VEHICLE: 2, PLANK: 4, LOG: 8, GROUND: 16, LANE: 32 };
const BELLY_RS = 0.02, BELLY_EPS = 2e-4, ENV0 = { u: 0 }, ENV1 = { u: 0 };   // body underside corner radius / vertex move threshold (m); edgeEnv arg scratch
const _bV = new Float64Array(24), _bU = new Float64Array(24), RSPAN = { u: 0 };   // _bellyAt sample scratch (height, lateral offset)
export const LANES = 0x7ff * CAT.LANE;   // 11 lane bits (32 .. 32768): 4 tyres + 1 belly per truck

// mu = grip multiplier (x tyre mu), rr = rolling-resistance coefficient (share of wheel load): TUNING.surfaces + a colour.
// wetwood / wood = the legacy names of planks / logs (same objects).
const SURF_COL = { dirt: '#7b5d3c', rock: '#6e7379', boulder: '#6e7379', mud: '#463325', planks: '#8b6b47', logs: '#9a7850', ice: '#bcd9e6', berm: '#8a6a43', deepmud: '#3a2a1e',
  gravel: '#8f846f', ford: '#4c6a6c', clay: '#7a5a3e', grassdirt: '#5e5838', sand: '#c2a878' };
export const DEFAULT_SURFACES = {};
for (const [k, v] of Object.entries(TUNING.surfaces)) DEFAULT_SURFACES[k] = { ...v, color: SURF_COL[k] || '#7b5d3c' };
DEFAULT_SURFACES.wetwood = DEFAULT_SURFACES.planks; DEFAULT_SURFACES.wood = DEFAULT_SURFACES.logs;

const INF = 1e9;
// allocation-free contact helpers (preSolve runs per contact per sub-step): one reused WorldManifold, point velocities by hand
let _WM = null;
/** World manifold of a contact into a shared object (null when it has no points). Valid until the next call. */
function wmOf(c) { if (!c.getManifold().pointCount) return null; return (_WM = c.getWorldManifold(_WM)); }
const _vA = { x: 0, y: 0 }, _vB = { x: 0, y: 0 }, _vC = { x: 0, y: 0 };
/** Velocity of body b at world point (x, y) into out (= getLinearVelocityFromWorldPoint without the new Vec2). */
function velAt(b, x, y, out) { const v = b.getLinearVelocity(), c = b.getWorldCenter(), w = b.getAngularVelocity(); out.x = v.x - w * (y - c.y); out.y = v.y + w * (x - c.x); return out; }
let STEP_SEQ = 0;   // global base-step id: planck pools Contact objects across worlds, so a per-world step count can collide

// Soft-terrain rutting: tyres spinning on surfaces with `dig` > 0 sink a per-run rut grid (TRAIL.nz lanes across z,
// one row per lane-collider vertex); each wheel's lane collider follows the mean depth under its own footprint.
//   res       (unused: soft flats resample at TRAIL.res)  maxDepth  deepest rut (m)
//   slip      contact-patch slip speed (m/s) below which nothing digs (gentle crawl stays on top)
//   rate      m of depth per s per (m/s of excess slip) at loadRef, per lane   width  half-width of the dig kernel along x (m)
//   maxRate   max sink per vertex (m/s; was 0.003 m per 1/60 s step)     wall      max rut wall slope (dy/dx); also ramps depth to 0 at rigid edges
//   bank      dig rate fades linearly to 0 at this base slope (dy/dx): pit floors rut, banks / ledge faces shed the spoil
export const RUT = { res: 0.25, maxDepth: 0.35, slip: TUNING.dig.slip0, rate: TUNING.dig.kDig, width: 0.45, maxRate: TUNING.dig.maxRate, wall: 0.6, loadRef: 5000, bank: 0.25 };
/** Rut-rate multiplier of a surface: explicit `dig`, else mud/bog 1, clay 0.6, anything else 0 (rigid). */
// Log tether: every log / boulder is bedded at its settled pose by a gravity-compensated spring-damper
// (linear + angular), so props stay in their corduroy / pile slots but micro-rock, twist and sink under load.
// Rock logs (boulders, rock ridges) are frozen static at their bed pose once sunk: stone doesn't rock.
//   settle   max steps a fresh log falls free (x held) before its bed pose is captured (earlier once at rest)
//   hz/vhz/zeta  horizontal / vertical (bed) spring frequency (Hz) / damping ratio (k = m·(2π·hz)², scaled by mass -> same feel for any size)
//   hover    bed sits this far above the resting contact: wheel load sinks the log up to it, then the ground takes over
//   slack    |offset| beyond which the linear spring stiffens (×1 + gain·excess/slack, ≤ maxGain)
//   vslack   sag below the bed beyond which the bed spring stiffens (≤ vmaxGain): a firm bottom-out, not soft ground
//   twistHz/twistZeta  angular spring; twist  free twist (rad), beyond it stiffens (gain) and the bed angle creeps <= creep rad/s
//   embed    fraction of the diameter a terrain-resting log is bedded into the ground once everything has settled
//            (per-log `embed` overrides; terrain collision then drops, the bed spring carries it). Stacked logs sink with
//            the deepest log they rest on, so piles keep their shape.
//   free     per-log `free: true` in level JSON disables the tether (loose prop)
//   glance / glanceBody  a tyre (chassis) whose z span reaches less than this far into a partial boulder's span only
//            brushes its rounded end: no contact; the tyre is nudged out sideways (tire.glance -> vehicle.js), the chassis ignores it
//   faceMu / faceNy  tyre friction cap on a partial-width boulder (rock log with z0 / z1) where the contact normal is
//            steeper than |ny| < faceNy: its flank cannot be climbed or launched off, only driven around
// timber bridges: sag x span (slack chain), rail = |z| of the rope rails (tyre walls), plank angular damping, breaking
// abut: the ground under each deck end is filled flush with the unloaded deck line this far into the span (abutGround), so a
// sagging deck end or a tyre between plank and bank finds solid ground (no gap, no rock face under the deck end)
export const BRIDGE = { sag: 0.03, rail: 1.85, angDamp: 0.25, breakSpeed: 9.0, fastTime: 0.6, breakVn: 4.5, abut: 0.8 };   // sturdy (2026-11-24 r3): only a hard slam (4.5 m/s) or a near-flat-out run (32 km/h held 0.6 s) breaks it
// tyre bite vs wheelspin (TUNING.slip, preSolve): planck friction is Coulomb, so the contact itself is the static side: a HOOKED
// tyre sticks up to breakLoose x its peak force. Pushed past that it slides, the slip ratio passes the tyre's peakSlip and it is
// LOOSE: bite follows slipCurve (1 at the peak, down to the tyre's spinFloor at full spin) and it hooks up again only once the
// slip ratio is back at peakSlip. Bite moves to its target over the tyre's relaxation length of slip distance (parked = frozen).
// The tyre numbers come from the truck's runtime tyre set (tire.set = Vehicle.tyre); TYRE0 = a tyre without one.
const TYRE0 = TUNING.tyre;
const NOSLIP = typeof process !== 'undefined' && !!(process.env && process.env.O2D_NOSLIP);
export const LOG = { glance: 0.16, glanceBody: 0.15, faceMu: 0.12, wallMu: 0.02, faceNy: 0.7, settle: 90, embed: 0.25, hz: 3.2, vhz: 8, zeta: 0.85, hover: 0.006, slack: 0.12, gain: 2, maxGain: 5, vslack: 0.015, vmaxGain: 2.5,
  twistHz: 4.5, twistZeta: 1, twist: 0.25, creep: 0.12, angularDamping: 2.5, linearDamping: 0.3 };
const digOf = (name, s) => (s && s.dig != null ? s.dig : /mud|bog/.test(name) ? 1 : /clay/.test(name) ? 0.6 : 0);
/** Split segments wider than `res` (in x) for which need(a, b) holds into equal pieces; steps stay whole. */
function resample(pts, res, need) {
  const out = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], m = need(a, b) ? Math.max(1, Math.ceil((b[0] - a[0]) / res - 1e-9)) : 1;
    for (let k = 1; k < m; k++) out.push([a[0] + (b[0] - a[0]) * k / m, a[1] + (b[1] - a[1]) * k / m]);
    out.push(b);
  }
  return out;
}

/** Bridge abutments: each bridge end's unloaded deck line (the chain parabola's end tangent, as addBridge lays it) is filled
 *  down to the ground for BRIDGE.abut m into the span, sitting 1 cm under the deck at its inner end, then the authored gorge
 *  takes over (a near-vertical drop). Returns new runs (same order / surfaces); levels without bridges are returned as-is. */
export function abutGround(runs, bridges) {
  if (!Array.isArray(bridges) || !bridges.length) return runs;
  const A = BRIDGE.abut, ends = [];
  for (const b of bridges) {
    if (!b || !b.from || !b.to) continue;
    const ax = b.from[0], ay = b.from[1], bx = b.to[0], by = b.to[1], span = Math.hypot(bx - ax, by - ay);
    if (!(span > 2 * A)) continue;
    const ux = (bx - ax) / span, uy = (by - ay) / span, s4 = 4 * (b.sag ?? BRIDGE.sag * span), d = Math.sign(bx - ax) || 1;
    ends.push({ x: ax, y: ay, dir: d, k: (by - ay - ux * s4) / (bx - ax + uy * s4) });
    ends.push({ x: bx, y: by, dir: -d, k: (by - ay + ux * s4) / (bx - ax - uy * s4) });
  }
  if (!ends.length) return runs;
  return runs.map(r => {
    let pts = r.points;
    if (!pts || pts.length < 2) return r;
    for (const e of ends) {
      const xf = e.x + e.dir * A, lo = Math.min(e.x, xf), hi = Math.max(e.x, xf);
      if (hi <= pts[0][0] || lo >= pts[pts.length - 1][0]) continue;
      const at = x => { for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], c = pts[i]; if (x >= a[0] && x <= c[0]) return c[0] > a[0] ? a[1] + (c[1] - a[1]) * (x - a[0]) / (c[0] - a[0]) : Math.max(a[1], c[1]); } return null; };
      const line = x => e.y + e.k * (x - e.x) - 0.01 * Math.abs(x - e.x) / A;
      const xo = xf + e.dir * 0.02, yo = at(xo);
      if (yo == null || at(xf) == null) continue;
      const fill = pts.filter(p => p[0] > lo && p[0] < hi).map(p => [p[0], Math.max(p[1], line(p[0]))]);
      const inner = e.dir > 0 ? [...fill, [xf, Math.max(at(xf), line(xf))], [xo, yo]] : [[xo, yo], [xf, Math.max(at(xf), line(xf))], ...fill];
      const before = pts.filter(p => p[0] <= Math.min(lo, xo) + (e.dir > 0 ? 1e-9 : -1e-9) && (e.dir > 0 ? p[0] <= e.x : p[0] < xo));
      const after = pts.filter(p => (e.dir > 0 ? p[0] > xo : p[0] >= e.x));
      if (e.dir > 0) pts = [...before, ...inner, ...after];
      else pts = [...pts.filter(p => p[0] < xo), ...inner, ...after];
    }
    return pts === r.points ? r : { ...r, points: pts };
  });
}

// ---------------------------------------------------------------------------------------------
// z span [lo, hi] of a fixture's owner across the trail: partial logs carry zs, the chassis zs (vehicle.js), tyres tire.z ± w/2
const zLo = u => (u.zs ? u.zs.lo : u.tire ? u.tire.z - u.tire.w / 2 : null), zHi = u => (u.zs ? u.zs.hi : u.tire ? u.tire.z + u.tire.w / 2 : null);
const _tz = { zs: { lo: 0, hi: 0 } };   // reused: a steered tyre's z span at the contact x
/** True when two fixtures' z spans are both known and disjoint (they pass beside each other on the trail). */
function _zMiss(a, b) {
  const al = zLo(a), bl = zLo(b);
  return al != null && bl != null && (zHi(a) < bl || zHi(b) < al);
}

// Winch: one-sided spring-damper rope between a body-mounted drum and an anchor.
//   maxLength   rope on the drum (m)      maxPull       motor stall tension (N)
//   breakTension rope snaps above this (N) reelSpeed    no-load line speed (m/s)
//   pullK       motor pull efficiency 0..1 (set by the vehicle: cos of the rope angle off the heading): stalls at maxPull x pullK
//   The rope runs over the ground: its taut path is trail.js ropeHull (the drawn rope's bend points over crests, the trail edge,
//   rocks and logs; mz = the truck's trail z, set by the vehicle). Its length is the path length; the pull on the truck runs along
//   the path's segment at the mount (toward the nearest bend), on the anchor body along the segment at the anchor.
// ---------------------------------------------------------------------------------------------
export class Winch {
  constructor(phys, body, cfg) {
    this.phys = phys;
    this.body = body;
    this.mount = Vec2(cfg.mount[0], cfg.mount[1]);
    this.maxLength = cfg.maxLength;
    this.minLength = cfg.minLength ?? 0.8;
    this.reelSpeed = cfg.reelSpeed;
    this.maxPull = cfg.maxPull;
    this.breakTension = cfg.breakTension;
    this.k = cfg.stiffness;
    this.c = cfg.damping;
    this.attached = false;
    this.broken = false;
    this.length = 0;        // paid-out rope length
    this.tension = 0;       // N, last step
    this.peakTension = 0;   // N, since attach
    this.reel = 0;          // +1 reel in, -1 pay out, 0 hold
    this.pullK = 1;         // pull efficiency (rope angle off the heading)
    this.target = null;
    this.mz = 0;            // trail z of the rope's mount end (vehicle: truck z); the anchor end runs to ropeEndZ (the anchor's ring)
    this._hu = []; this._p = { len: 0, ux: 1, uy: 0, ax: -1, ay: 0, bends: 0 };
  }

  /** Taut rope path from world mount m to anchor a (ropeHull over the live ground / obstacle tops, shared with the drawn rope):
   *  {len (x-y path length), ux, uy (unit, mount -> its next bend), ax, ay (unit, anchor -> its next bend), bends}. */
  path(m, a) {
    const P = this._p, ph = this.phys, N = TUNING.rope.n, lift = TUNING.rope.r * 1.2, z0 = this.mz, z1 = ropeEndZ(TRAIL), dx = a.x - m.x;
    const hu = ropeHull(m.y, a.y, N, u => ph.ropeTop(m.x + dx * u, z0 + (z1 - z0) * u) + lift, this._hu), n = hu.n;
    let len = 0;
    for (let i = 1; i < n; i++) len += Math.hypot((hu[i][0] - hu[i - 1][0]) * dx, hu[i][1] - hu[i - 1][1]);
    const sx = (hu[1][0] - hu[0][0]) * dx, sy = hu[1][1] - hu[0][1], l0 = Math.hypot(sx, sy);
    const tx = (hu[n - 2][0] - hu[n - 1][0]) * dx, ty = hu[n - 2][1] - hu[n - 1][1], l1 = Math.hypot(tx, ty);
    P.len = len; P.bends = n - 2;
    if (l0 > 1e-9) { P.ux = sx / l0; P.uy = sy / l0; } else { const d = Math.hypot(dx, a.y - m.y) || 1; P.ux = dx / d; P.uy = (a.y - m.y) / d; }
    if (l1 > 1e-9) { P.ax = tx / l1; P.ay = ty / l1; } else { P.ax = -P.ux; P.ay = -P.uy; }
    return P;
  }

  mountWorld() { return this.body.getWorldPoint(this.mount); }

  anchorWorld() {
    const t = this.target;
    if (!t) return null;
    return t.body ? t.body.getWorldPoint(t.local) : t.point;
  }

  /** Attach to {x, y, body?}. Fails (returns false) if the anchor is beyond maxLength. */
  attach(target) {
    const m = this.mountWorld();
    const d = Math.hypot(target.x - m.x, target.y - m.y);
    if (d > this.maxLength) return false;
    const p = Vec2(target.x, target.y);
    this.target = target.body ? { body: target.body, local: target.body.getLocalPoint(p) } : { point: p };
    this.length = Math.max(Math.min(this.path(m, p).len, this.maxLength), this.minLength);   // taut over the ground it bends on
    const mem = this._mem;                                         // re-attaching to the same anchor keeps the paid-out line: slack stays slack
    if (mem && Math.hypot(mem.x - target.x, mem.y - target.y) < 0.5) this.length = Math.max(this.length, Math.min(mem.len, this.maxLength));
    this.attached = true;
    this.broken = false;
    this.tension = 0;
    this.peakTension = 0;
    return true;
  }

  /** Attach to the nearest in-range anchor, preferring anchors in front (fx, fy = forward unit vector). */
  attachNearest(anchors, fx = 1, fy = 0) {
    const m = this.mountWorld();
    let best = null, bestScore = Infinity;
    for (const a of anchors) {
      const dx = a.x - m.x, dy = a.y - m.y, d = Math.hypot(dx, dy);
      if (d > this.maxLength) continue;
      const score = d + (dx * fx + dy * fy < 0 ? this.maxLength : 0);
      if (score < bestScore) { bestScore = score; best = a; }
    }
    return best ? this.attach(best) : false;
  }

  detach() {
    const a = this.attached ? this.anchorWorld() : null;
    if (a) this._mem = { x: a.x, y: a.y, len: this.length };
    this.attached = false;
    this.target = null;
    this.tension = 0;
    this.reel = 0;
  }

  step(dt) {
    if (!this.attached) { this.tension = 0; return; }
    if (this.reel > 0) {
      // slack take-up: no load -> the line reels in ~slackBoost x faster, easing to the loaded speed as the slack runs out AND as
      // tension builds (no sudden speed change at the taut point = no shock load); loaded = reelSpeed x (1 - T / maxPull x pullK)
      const W = TUNING.winchSlack, m0 = this.mountWorld(), a0 = this.anchorWorld();
      const slack = this.length - this.path(m0, a0).len, cap = this.maxPull * this.pullK + 1e-6;
      const ease = x => { x = Math.max(0, Math.min(1, x)); return x * x * (3 - 2 * x); };
      const boost = 1 + (W.slackBoost - 1) * ease(slack / W.slackRef) * (1 - ease(this.tension / (W.tensionRef * cap)));
      const sp = this.reelSpeed * boost * Math.max(0, 1 - this.tension / cap);
      this.length = Math.max(this.minLength, this.length - sp * dt);
    } else if (this.reel < 0) {
      this.length = Math.min(this.maxLength, this.length + this.reelSpeed * dt);
    }
    const m = this.mountWorld(), a = this.anchorWorld();
    const P = this.path(m, a), dist = P.len;
    const stretch = dist - this.length;
    let T = 0;
    if (stretch > 0 && dist > 1e-6) {
      const ux = P.ux, uy = P.uy;                                    // pull on the truck: along the rope's segment at the mount
      const vm = this.body.getLinearVelocityFromWorldPoint(m);
      let rate = -(vm.x * ux + vm.y * uy);                           // path length rate (bends are fixed)
      const tb = this.target.body;
      if (tb) { const va = tb.getLinearVelocityFromWorldPoint(a); rate -= va.x * P.ax + va.y * P.ay; }
      T = this.k * stretch + this.c * rate;
      if (T < 0) T = 0;
      if (T > this.breakTension) {
        this.peakTension = T;
        this.detach();
        this.broken = true;
        this.phys.events.push({ type: 'winch-break', step: this.phys.stepCount, tension: T });
        return;
      }
      if (T > 0) {
        this.body.applyForce(Vec2(ux * T, uy * T), m, true);
        if (tb) tb.applyForce(Vec2(P.ax * T, P.ay * T), a, true);
      }
    }
    this.tension = T;
    if (T > this.peakTension) this.peakTension = T;
  }
}

// ---------------------------------------------------------------------------------------------
// PhysicsWorld: fixed-step planck world built from a level description (see CLAUDE.md schema).
// ---------------------------------------------------------------------------------------------
// Broadphase margin (m) of the static tyre-lane edges (planck default aabbExtension 0.1 is for moving bodies): with 10 lane chains
// stacked at the same x-y, every 0.1 m of fat box on each edge = more tree hits + idle contacts per wheel (rough zones: dense
// vertices). The lanes only move by ruts / lane z drift; LANE_AABB re-fattens them when a vertex leaves it.
const LANE_AABB = 0.02;
const LANE_DZ = 0.002, NOISE_DZ = 0.0005;   // lane z drift (m) before a vertex's cached micro-noise + rough height is recomputed (_laneFill); z step (m) of its cached slope

export class PhysicsWorld {
  constructor(level = {}) {
    this.level = level;
    const g = level.gravity || [0, -9.81];
    this.gravity = { x: g[0], y: g[1] };
    this.world = new planck.World({ gravity: Vec2(g[0], g[1]), allowSleep: true });
    this.world.setAutoClearForces(false);   // base-step forces span every sub-step (cleared in stepFixed)
    this.surfaces = {};
    for (const k in DEFAULT_SURFACES) this.surfaces[k] = { ...DEFAULT_SURFACES[k] };
    for (const k in (level.surfaces || {})) this.surfaces[k] = { ...this.surfaces[k], ...level.surfaces[k] };
    // hooked hold / spin floor of a level's own surface name: from the stock surface its name contains (slickmud -> mud, slickclay -> clay)
    for (const k in this.surfaces) {
      const sf = this.surfaces[k];
      if (DEFAULT_SURFACES[k]) continue;
      let base = null, len = 0;
      for (const n in DEFAULT_SURFACES) if (n.length > len && k.includes(n)) { base = DEFAULT_SURFACES[n]; len = n.length; }
      if (base) { if (sf.hold == null && base.hold != null) sf.hold = base.hold; if (sf.spinFloor == null && base.spinFloor != null) sf.spinFloor = base.spinFloor; if (sf.air == null && base.air != null) sf.air = base.air; }
    }
    this.zones = (level.zones || []).map(z => ({
      x0: z.x0 ?? -INF, x1: z.x1 ?? INF, y0: z.y0 ?? -INF, y1: z.y1 ?? INF, z0: z.z0 ?? -INF, z1: z.z1 ?? INF,
      surface: z.surface, side: z.side || 'both', dy: z.dy || 0,
    }));
    this.dyZones = this.zones.filter(z => z.dy);
    // Part 2 two-lane terrain: per-level cross height laneOffset(x) (near − far lane, trail.js camberAt); rides on the zone
    // arrays so every laneOffset() caller (lanes, belly, renderer, steering walls) sees the same surface. Absent = flat (0).
    this.camber = Array.isArray(level.laneOffset) && level.laneOffset.length ? level.laneOffset.map(p => [p[0], p[1]]).sort((a, b) => a[0] - b[0]) : null;
    if (this.camber) { this.zones.camber = this.camber; this.dyZones.camber = this.camber; }
    // trail edge types (level `edges`, trail.js): the same trick, so lanes / belly / renderer / steering all read one edge profile
    this.edges = buildEdges(level.edges);
    if (this.edges) { this.zones.edges = this.edges; this.dyZones.edges = this.edges; }
    this.rough = buildRough(level.rough);   // spec-00 per-section roughness (rough.js): tyre-lane height offsets, null = none
    // spec-00 level water [{x0, x1, y}] (surface height y; the ground under it keeps its own surface); waterAt(x) = y | null
    this.water = (level.water || []).filter(q => q.x1 > q.x0 && Number.isFinite(q.y)).map(q => ({ x0: q.x0, x1: q.x1, y: q.y })).sort((a, b) => a.x0 - b.x0);
    this.anchors = (level.anchors || []).map(a => ({ x: a.x, y: a.y, name: a.name || '', kind: a.kind || 'post' }));   // kind: post | tree (renderer look)
    // refuel zones [{x0, x1, rate}] (rate = tank fraction per s): the vehicle fills while parked inside with the engine off (_refuel)
    this.refuel = (level.refuel || []).filter(q => q.x1 > q.x0).map(q => ({ x0: q.x0, x1: q.x1, rate: q.rate > 0 ? q.rate : TUNING.refuel.rate })).sort((a, b) => a.x0 - b.x0);
    this.tank = Math.min(1, Math.max(0.05, level.tank ?? 1));   // starting fill of every truck's tank (fraction)
    this.preStep = [];     // fn(dt) called before each fixed step
    this.postStep = [];    // fn(dt) called after each fixed step
    this.tracked = [];     // bodies whose userData.contacts[] is refreshed every step
    this.winches = [];
    this.events = [];      // drained by the game loop: {type, step, ...}
    this.logs = [];
    this.zLogs = [];       // partial-width logs (z0 / z1)
    this.planks = [];
    this.bridges = [];     // addBridge records {x0, x1, y, rail, planks, joints, intact, ...}
    this.accumulator = 0;
    this.stepCount = 0;
    this._subN = 0;        // sub-step counter (per-tyre slip once per sub-step)
    this.subStep = [];     // (h, k) hooks run before each world sub-step (vehicle suspension + driveline)
    this.time = 0;
    this.groundBody = this.world.createBody();
    this.ruts = [];        // rut-grid patches of deformable runs (see _softRun / _rut)
    this.rutVersion = 0;   // bumped whenever any rut depth changes
    this.lanes = [];       // per-wheel lane colliders (addLane)
    this._dig = [];        // per-step [patch, wheelBody, contactRec, tire] quads from _preSolve
    this._digOf = {};      // surface name -> dig factor
    this._touched = []; this._cp = Vec2(0, 0); this._zero = Vec2(0, 0);
    this._ground = abutGround(level.ground || [], level.bridges);   // bridge abutments: deck ends blend into the bank
    // step 6c relief (relief.js; null without a level `seed`): bedded rock rows / boulder fields / ledges / roots as height
    // patches on the tyre + belly lanes, + the per-surface undulation. Bedded rock logs get no body (logDefs = the logs that do)
    this.relief = buildRelief(level, { runs: this._ground, surfaceAt: (base, x, y) => this.surfaceAt(base, x, y, 0), embed: LOG.embed, hover: LOG.hover });
    this.logDefs = (level.logs || []).filter((l, i) => !(this.relief && this.relief.bedded.has(i)));
    this._buildGround(this._ground);
    this._buildPolygons(level.polygons || []);
    for (const l of this.logDefs) this.addLog(l);
    for (const b of (level.bridges || [])) this.addBridge(b);
    this.world.on('pre-solve', c => this._preSolve(c));
    this.world.on('post-solve', (c, imp) => this._postSolve(c, imp));
    this._presettle();
  }

  /** Level build: logs / boulders (and bridge planks) settle onto their beds and sink before the run starts (no truck yet), so
   *  the first drawn frame shows them at rest instead of dropping in. Deterministic (same steps every build); the step clock and
   *  events are reset after, so the run starts at step 0. Bounded by TUNING.phys.presettle (s). */
  _presettle() {
    if (!this.logs.length && !this.bridges.length) return;
    const max = Math.round((TUNING.phys.presettle ?? 2) / FIXED_DT);
    for (let i = 0; i < max; i++) {
      this.stepFixed();
      if (i > (this.bridges.length ? 36 : 8) && this.logs.every(b => { const t = b.getUserData().tether; return !t || t.sunk || t.frozen; }) && this._quiet()) break;
    }
    this.stepCount = 0; this.time = 0; this._subN = 0; this.accumulator = 0; this.events.length = 0;
  }
  /** Every awake log slow (presettle exit; bridge planks never fully rest, WATCHLIST). */
  _quiet() { for (const b of this.logs) { if (!b.isDynamic() || !b.isAwake()) continue; const v = b.getLinearVelocity(); if (Math.hypot(v.x, v.y) > 0.01 || Math.abs(b.getAngularVelocity()) > 0.02) return false; } return true; }

  surface(name) { return this.surfaces[name] || this.surfaces.dirt; }

  // -- terrain ---------------------------------------------------------------------------------
  _buildGround(runs) {
    // Runs are consecutive polylines (each run's first point == previous run's last point). The shared chain (chassis,
    // logs) keeps the authored points and never deforms; wheels ride their own lane colliders (addLane), built on a
    // TRAIL.res resample of the segments that can change shape along x (diggable flats, zone dy ramps).
    const T = TRAIL, grade = (a, b) => (b[0] - a[0] > 1e-6 ? Math.abs((b[1] - a[1]) / (b[0] - a[0])) : INF);
    const need = base => (a, b) => this.dyZones.some(q => b[0] >= q.x0 - T.ramp && a[0] <= q.x1 + T.ramp)
      || (grade(a, b) < RUT.bank && this._digAt(base, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2) > 0);
    // Part 2 micro-noise: every other non-face segment gets lane vertices every <= noiseRes m (the noise lives on them)
    const NR = TUNING.variance.noiseRes, face = (a, b) => grade(a, b) > 1.5, RG = this.rough;
    const inRough = (a, b) => RG && RG.some(Z => b[0] > Z.x0 && a[0] < Z.x1);
    const lay = this._lay = runs.map(r => (r.points && r.points.length >= 2
      ? resample(resample(r.points, T.res, need(r.surface || 'dirt')), NR, (a, b) => !face(a, b) && !inRough(a, b) && b[0] - a[0] > NR + 1e-6) : r.points || []));
    // rough zones (rough.js): ADAPTIVE lane vertices at the zones' fitted knots only (roughBreaks; heights roughFitAt: within
    // ROUGH.tol 1 cm of the true shape at every lane z), then gaps left > noiseRes are split for the micro-noise; faces get none
    if (RG) for (let i = 0; i < lay.length; i++) if (lay[i].length >= 2) {
      const pts = lay[i], o = [pts[0]], at = (a, b, x) => [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])];
      for (let j = 1; j < pts.length; j++) {
        const a = pts[j - 1], b = pts[j];
        if (!face(a, b) && inRough(a, b)) {
          for (const x of [...roughBreaks(RG, a[0], b[0]), b[0]]) {
            const p = o[o.length - 1], m = Math.max(1, Math.ceil((x - p[0]) / NR - 1e-9));
            for (let k = 1; k < m; k++) o.push(at(a, b, p[0] + (x - p[0]) * k / m));
            if (x < b[0]) o.push(at(a, b, x));
          }
        }
        o.push(b);
      }
      lay[i] = o;
    }
    // wall shelves (isWall): lane vertices just either side of each x face, so it is a real near-vertical face
    const cut = []; for (const q of this.dyZones) if (isWall(T, q)) cut.push(q.x0 - T.wallCh, q.x0 - 0.005, q.x0 + 0.005, q.x1 - 0.005, q.x1 + 0.005, q.x1 + T.wallCh);
    // relief patches: a lane vertex on every patch column (the surface is linear along x between them: the lane is exact)
    // (columns of LOW patches, ledges / roots under relief.bellyMin, are tagged: the belly lane never reaches them and skips their vertices)
    const cutLow = new Set();
    if (this.relief) for (const P of this.relief.patches) for (let k = 0; k < P.nx; k++) { cut.push(P.xs[k]); if (P.hmax < TUNING.relief.bellyMin) cutLow.add(P.xs[k]); }
    if (this.camber) for (const p of this.camber) cut.push(p[0]);     // cross-height knots: the lanes follow it exactly (linear between)
    if (cut.length) for (const pts of lay) for (const x of cut) {
      if (pts.length < 2 || x <= pts[0][0] || x >= pts[pts.length - 1][0]) continue;
      let i = 1; while (pts[i][0] < x) i++;
      const a = pts[i - 1], b = pts[i];
      if (Math.abs(b[0] - x) < 1e-3 || Math.abs(a[0] - x) < 1e-3 || b[0] - a[0] < 1e-6) continue;
      pts.splice(i, 0, cutLow.has(x) ? [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]), 1] : [x, a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0])]);
    }
    this._patchOf = [];
    for (let i = 0; i < runs.length; i++) {
      const pts = runs[i].points;
      if (!pts || pts.length < 2) continue;
      const shape = new planck.ChainShape(pts.map(p => Vec2(p[0], p[1])), false);
      const prev = runs[i - 1] && runs[i - 1].points, next = runs[i + 1] && runs[i + 1].points;
      if (prev && prev.length > 1) { const p = prev[prev.length - 2]; shape.setPrevVertex(Vec2(p[0], p[1])); }
      if (next && next.length > 1) { const p = next[1]; shape.setNextVertex(Vec2(p[0], p[1])); }
      const surface = runs[i].surface || 'dirt';
      this.groundBody.createFixture({ shape, friction: 0.8, restitution: 0, filterCategoryBits: CAT.GROUND, userData: { surface, terrain: true } });
      const sr = this._softRun(lay[i], surface);
      if (!sr) continue;
      const n = lay[i].length;
      const patch = { run: i, n, x: lay[i].map(p => p[0]), k: sr.k, cap: sr.cap, i0: sr.i0, i1: sr.i1,
        d: new Float64Array(n * T.nz), df: new Float32Array(n * T.nz), lo: Infinity, hi: -1, llo: T.nz, lhi: -1, dirty: false };
      this._patchOf[i] = patch;
      this.ruts.push(patch);
    }
    this._rutView = { ver: 0, nz: T.nz, lane: T.lane, runs: this.ruts.map(p => ({ run: p.run, d: p.df })) };
  }

  /** Highest dig factor over the rut-grid lanes at (x, y): lane-specific surfaces come from side / z zones. */
  _digAt(base, x, y) {
    let m = 0;
    for (let l = 0; l < TRAIL.nz; l++) m = Math.max(m, this.digOf(this.surfaceAt(base, x, y, laneZ(TRAIL, l), true)));
    return m;
  }

  /** Geometric dig factor per vertex of a resampled run (grade fade); null if no lane of any vertex can deform. */
  _softRun(out, base) {
    const R = RUT, digAt = (x, y) => this._digAt(base, x, y);
    const grade = (a, b) => (b[0] - a[0] > 1e-6 ? Math.abs((b[1] - a[1]) / (b[0] - a[0])) : INF);
    const n = out.length, k = new Float64Array(n), cap = new Float64Array(n);
    let i0 = n, i1 = -1;
    for (let i = 1; i < n - 1; i++) {   // run endpoints stay fixed (continuity with the neighbouring runs)
      const g = Math.max(grade(out[i - 1], out[i]), grade(out[i], out[i + 1]));
      if (!(g < R.bank) || !(digAt(out[i][0], out[i][1]) > 0)) continue;
      k[i] = 1 - g / R.bank;
      if (k[i] > 0) { i0 = Math.min(i0, i); i1 = Math.max(i1, i); }
    }
    if (i1 < 0) return null;
    // depth cap: maxDepth, ramped down at wall slope towards every rigid vertex (no sharp steps at patch edges)
    let last = -INF;
    for (let i = 0; i < n; i++) { if (!(k[i] > 0)) last = out[i][0]; cap[i] = Math.min(R.maxDepth, R.wall * (out[i][0] - last)); }
    last = INF;
    for (let i = n - 1; i >= 0; i--) { if (!(k[i] > 0)) last = out[i][0]; cap[i] = Math.max(0, Math.min(cap[i], R.wall * (last - out[i][0]))); }
    return { k, cap, i0, i1 };
  }

  /** Rut-rate multiplier of a surface name (see digOf). */
  digOf(name) { const c = this._digOf; return c[name] ?? (c[name] = digOf(name, this.surfaces[name])); }

  // -- lane colliders (2.5D) --------------------------------------------------------------------
  /**
   * A private copy of the ground for one wheel (collision category CAT.LANE << k, collides with VEHICLE only).
   * Its vertices follow H(x) = ground + laneOffset(x, z) - rut depth under the tyre footprint at the lane's z; the
   * window lane.x ± TRAIL.win is refreshed before every step. Set lane.x / lane.z / lane.w from the vehicle's preStep.
   */
  addLane(z = 0, w = 0.4) {
    let lane = this.lanes.find(l => l.free);
    if (!lane) {
      const k = this.lanes.length;
      if (k >= 11) throw new Error('physics: out of lane colliders (11)');
      lane = { bit: CAT.LANE << k, z, w, x: 0, free: false, chains: [] };
      const lay = this._lay, ext = planck.Settings.aabbExtension;
      planck.Settings.aabbExtension = LANE_AABB;                     // tight broadphase boxes on the static lane edges (see LANE_AABB)
      for (let i = 0; i < lay.length; i++) {
        const pts = lay[i];
        if (!pts || pts.length < 2) continue;
        const shape = new planck.ChainShape(pts.map(p => Vec2(p[0], p[1])), false);
        const prev = lay[i - 1], next = lay[i + 1];
        if (prev && prev.length > 1) shape.setPrevVertex(Vec2(prev[prev.length - 2][0], prev[prev.length - 2][1]));
        if (next && next.length > 1) shape.setNextVertex(Vec2(next[1][0], next[1][1]));
        const surface = (this.level.ground[i].surface) || 'dirt', patch = this._patchOf[i] || null;
        const fixture = this.groundBody.createFixture({ shape, friction: 0.8, restitution: 0, filterCategoryBits: lane.bit,
          filterMaskBits: CAT.VEHICLE, userData: { surface, terrain: true, lane, patch } });
        fixture.o2dNoToi = true;                                       // no TOI sweeps vs tyre lanes (vendor patch; see LANE_AABB)
        lane.chains[i] = { fixture, shape, x: pts.map(p => p[0]), y0: pts.map(p => p[1]), patch, minor: pts.some(p => p[2]) ? Uint8Array.from(pts, p => (p[2] ? 1 : 0)) : null };
      }
      planck.Settings.aabbExtension = ext;
      // ghost vertices reference the neighbouring chain's live vertices, so smoothing across run joints follows the lane
      for (let i = 0; i < lane.chains.length; i++) {
        const c = lane.chains[i];
        if (!c) continue;
        const p = lane.chains[i - 1], q = lane.chains[i + 1];
        if (p) c.shape.m_prevVertex = p.shape.m_vertices[p.shape.m_vertices.length - 2];
        if (q) c.shape.m_nextVertex = q.shape.m_vertices[1];
      }
      this.lanes.push(lane);
    }
    lane.free = false; lane.z = z; lane.w = w;
    this._laneFill(lane, -INF, INF);
    return lane;
  }

  releaseLane(lane) { if (lane) lane.free = true; }

  /** Water surface height at x (level `water`), or null (dry). */
  /** Edge type at trail (x, z): 'lip' (default) | 'shoulder' | 'barrier' | 'cliff' (level `edges`, TUNING.edges). */
  edgeTypeAt(x, z) { return edgeTypeAt(this.edges, x, z); }
  waterAt(x) { const W = this.water; for (let i = 0; i < W.length; i++) if (x >= W[i].x0 && x <= W[i].x1) return W[i].y; return null; }

  /** Authored ground height at x (highest run; trail centre, no berm / zone / drop): edge-fall depth + recover height. */
  /** Top of whatever a winch rope lies on at (x, z): the trail surface (ground run + zones / edge + rough; past the rim the rim
   *  height minus the drop), every log from its live pose (circle r + 3 % over its z span) and the rock polygons over their
   *  lane span -- the GL renderer's drawn rope reads the same surfaces (_groundAt / _obstTop), so both bend at the same points. */
  ropeTop(x, z) {
    const T = TRAIL, rim = T.rim ?? 2.85, az = Math.abs(z), zc = az > rim ? Math.sign(z) * rim : z, g = this.groundAt(x);
    let y = g + laneOffset(T, this.dyZones, x, g, zc) + (this.rough ? roughFitAt(this.rough, x, zc) : 0) + (this.relief ? reliefAt(this.relief, x, zc) : 0) - (az > rim ? edgeDrop(T, z) : 0);
    for (let i = 0; i < this.logs.length; i++) {
      const b = this.logs[i], u = b.getUserData(), p = b.getPosition(), R = u.r * 1.03, dx = x - p.x;
      if (Math.abs(dx) >= R) continue;
      const LW = (u.len || 2 * rim) / 2, z0 = u.z0 ?? -LW, z1 = u.z1 ?? LW;
      if (z < z0 - 0.05 || z > z1 + 0.05) continue;
      y = Math.max(y, p.y + Math.sqrt(R * R - dx * dx));
    }
    for (const poly of this.level.polygons || []) {
      const za = poly.lane === 'near' ? 0 : -rim, zb = poly.lane === 'far' ? 0 : rim;
      if (z < za || z > zb) continue;
      const Q = poly.points;
      for (let k = 0; k < Q.length; k++) { const a = Q[k], c = Q[(k + 1) % Q.length]; if ((x - a[0]) * (x - c[0]) > 0 || a[0] === c[0]) continue; y = Math.max(y, a[1] + (c[1] - a[1]) * (x - a[0]) / (c[0] - a[0])); }
    }
    return y;
  }

  groundAt(x) {
    let y = -Infinity;
    for (const p of this._lay) {
      if (!p || p.length < 2 || x < p[0][0] || x > p[p.length - 1][0]) continue;
      let i = 0, hi = p.length - 1;
      while (hi - i > 1) { const m = (i + hi) >> 1; if (p[m][0] <= x) i = m; else hi = m; }
      const a = p[i], b = p[hi], v = b[0] > a[0] ? a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) : Math.max(a[1], b[1]);
      if (v > y) y = v;
    }
    return y;
  }

  /** Move lane-collider vertices with x in [xl, xr] to the lane's current surface; refresh the moved edges' AABBs. */
  _laneFill(lane, xl, xr) {
    const T = TRAIL, Z = this.dyZones, z = lane.z, w = lane.w, xf = this.groundBody.getTransform(), bp = this.world.m_broadPhase;
    // a yawed / steered tyre meets a shelf or step with its footprint line: zones sampled at z + (x − hub x)·tan heading, |dx| ≤ R
    const th = lane.h ? Math.tan(lane.h) : 0, lx = lane.x, lr = lane.r || 0;
    const hwT = Math.max(0, w / 2 - T.treadIn), rs = Math.min(T.treadIn, w / 2);   // tread edges sample raised zones (see laneOffset)
    // trail edge (berm + lip + rim drop): the ENVELOPE of the cross-profile under the rounded tyre section (trail.js edgeEnv), so a
    // tyre climbs the ridge on its shoulder, rests flat on the crest and rolls off the rim corner around its shoulder -- the lane never
    // steps. The berm + lip are lateral (sampled about the hub z: along the heading the berm's side slope became a fore-aft ramp that
    // rolled a parked truck in neutral); the drop past the rim is sampled along the tread line (zq), so a hanging tyre coming back
    // meets the rim face as a real step in x (climbs it or is stopped by it, never rises through it)
    // exact skip (tyre lanes, heading 0): every vertex height is a pure function of (x, lane z, tyre section, ruts), so while the
    // lane's z / width / side height and the rut grid are what they were when [fx0, fx1] was last filled, a window inside it has
    // nothing to move (driving straight on hard ground = no lane work at all; dense relief columns cost nothing while parked)
    const FK = !lane.belly && !th ? lane._fk || (lane._fk = { z: NaN, w: 0, rv: 0, ver: -1, x0: 0, x1: 0 }) : null, frv = lane.rv || rs;
    if (FK) {
      if (FK.z === z && FK.w === w && FK.rv === frv && FK.ver === this.rutVersion) { if (xl >= FK.x0 && xr <= FK.x1) return; if (xl <= FK.x1 && xr >= FK.x0) { FK.x0 = Math.min(FK.x0, xl); FK.x1 = Math.max(FK.x1, xr); } else { FK.x0 = xl; FK.x1 = xr; } }
      else { FK.z = z; FK.w = w; FK.rv = frv; FK.ver = this.rutVersion; FK.x0 = xl; FK.x1 = xr; }
    } else if (lane._fk) lane._fk.z = NaN;                             // steered / yawed: the footprint line moves with the hub, nothing is kept
    let ext = -1;                                                    // planck aabbExtension to restore (lane edges re-fatten by LANE_AABB only)
    for (let r = 0; r < lane.chains.length; r++) {
      const c = lane.chains[r];
      if (!c) continue;
      const x = c.x, n = x.length;
      if (x[n - 1] < xl || x[0] > xr) continue;
      let i = 0, hi = n;
      while (i < hi) { const m = (i + hi) >> 1; if (x[m] < xl) i = m + 1; else hi = m; }
      const V = c.shape.m_vertices, P = c.patch, NZ = c.nz || (c.nz = new Float64Array(n)), NZz = c.nzZ || (c.nzZ = new Float64Array(n).fill(NaN)), NZs = c.nzS || (c.nzS = new Float64Array(n));
      if (c.eKey !== w + '|' + (lane.rv || rs) + '|' + Z.length) { c.eKey = w + '|' + (lane.rv || rs) + '|' + Z.length; c.eZ = new Float64Array(n).fill(NaN); c.eQ = new Float64Array(n); c.eLO = new Float64Array(n); c.eEV = new Float64Array(n); }   // per-vertex zone / edge cache (see below)
      const EZ = c.eZ, EQ = c.eQ, ELO = c.eLO, EEV = c.eEV;
      let lo = n, top = -1, md = -1;
      i = Math.max(0, i - 1); if (lane.belly && c.minor) while (i > 0 && c.minor[i]) i--;   // (belly: start on a sampled vertex)
      for (; i < n; i++) {   // + the vertex on each side: a long edge through the window moves whole
        const zq = th ? z + Math.max(-lr, Math.min(lr, x[i] - lx)) * th : z;
        if (lane.belly) {                                            // chassis belly: see _bellyAt (no ruts / micro-noise)
          // vertices added for LOW relief patches (c.minor: ledges / roots the belly never reaches) are not sampled: they sit on a
          // straight piece of ground and take the line between their sampled neighbours (the belly lane as it was before them)
          const MN = c.minor;
          if (MN && MN[i] && i > 0 && i < n - 1) { if (md < 0) md = i; continue; }
          const y = c.y0[i] + this._bellyAt(lane, x[i], c.y0[i], zq);
          // (it tilts with the body roll: micro-moves would re-query every proxy each step)
          if (Math.abs(V[i].y - y) > BELLY_EPS) { V[i].y = y; if (i < lo) lo = i; top = i; }
          if (md >= 0) {                                             // the skipped run md .. i - 1: on the line from vertex md - 1 to i
            const a = md - 1, xa = x[a], ya = V[a].y, k = (V[i].y - ya) / (x[i] - xa);
            for (let q = md; q < i; q++) { const yq = ya + k * (x[q] - xa); if (Math.abs(V[q].y - yq) > BELLY_EPS) { V[q].y = yq; if (q < lo) lo = q; if (q > top) top = q; } }
            md = -1;
          }
          if (x[i] > xr) break;
          continue;
        }
        // 1-3 cm micro-noise (TUNING.variance, trail top only) + level rough zones (rough.js): pure functions of (x, z), cached
        // per vertex (value + z slope, used to first order) while the lane z stays within LANE_DZ of where they were computed: no
        // flat-then-jump stair as the lane creeps sideways
        if (!(Math.abs(NZz[i] - z) <= LANE_DZ)) { NZ[i] = this._noiseAt(x[i], z, w / 2); NZs[i] = (this._noiseAt(x[i], z + NOISE_DZ, w / 2) - NZ[i]) / NOISE_DZ; NZz[i] = z; }
        // zone offset + edge envelope: pure functions of (x, z, zq, section): kept per vertex and reused while the lane's z / zq
        // are exactly the same as last time (parked, straight running): same numbers, no re-search of the edge envelope
        if (EZ[i] !== z || EQ[i] !== zq) { EZ[i] = z; EQ[i] = zq; ELO[i] = laneOffset(T, Z, x[i], c.y0[i], z, zq, hwT, false); EEV[i] = edgeEnv(T, Z.edges, x[i], z, zq, w / 2, rs, 0, ENV0, lane.rv || rs); }
        const y = c.y0[i] + ELO[i] + EEV[i] - (P && P.cap[i] > 0 ? rutUnder(T, P.d, i, z, w) : 0) + NZ[i] + (z - NZz[i]) * NZs[i];
        if (Math.abs(V[i].y - y) > 1e-7) { V[i].y = y; if (i < lo) lo = i; top = i; }
        if (x[i] > xr) break;
      }
      if (top < 0) continue;
      if (ext < 0) { ext = planck.Settings.aabbExtension; planck.Settings.aabbExtension = LANE_AABB; }
      const px = c.fixture.m_proxies;
      for (let e = Math.max(0, lo - 1), e1 = Math.min(n - 2, top); e <= e1; e++) {
        const pr = px[e];
        c.shape.computeAABB(pr.aabb, xf, e);
        bp.moveProxy(pr.proxyId, pr.aabb, this._zero);
      }
    }
    if (ext >= 0) planck.Settings.aabbExtension = ext;
  }

  /** Micro-noise (eased out at the trail edge) + rough-zone height (m) on a tyre lane at (x, z): _laneFill caches it per vertex. */
  _noiseAt(x, z, hw = 0) {
    const T = TRAIL, R = this.rough, RL = this.relief;
    return (RL ? reliefNoise(RL, T, x, z) + reliefTyre(RL, x, z, hw) : edgeNoise(T, x, z)) + (R ? roughFitAt(R, x, z) : 0);
  }

  /** Belly lane height (m above the ground run y0) at x, chassis centre line at zq: the highest of (1) zone steps / shelves +
   *  camber across the frame (lane.belly half-width, 5 samples: it high-centres on a block it straddles) and (2) the edge-profile
   *  envelope (berm + lip + rim drop) under the body underside (lane.bodyW half-width, rounded corners BELLY_RS), both tilted with
   *  the body roll (lane.tilt = sin roll, + = near side lower). Never below the run itself (the shared ground). `arg.u` = the
   *  touching lateral offset (vehicle.js: the belly contact's roll torque). */
  _bellyAt(lane, x, y0, zq, arg = ENV0) {
    const T = TRAIL, Z = this.dyZones, tl = lane.tilt || 0, V = _bV, U = _bU;
    let bw = lane.bodyW || lane.belly, du = 0;
    if (lane.bx1 != null) {
      // yawed body (lane.h): its underside at world x is the cross-section of the drawn rectangle (body-local s in [bx0, bx1],
      // |t| <= bodyW; x = s·cos h − t·sin h): centred off the centre line and 1/cos h wide. The old ±bodyW band about the centre
      // line missed the rim under a body yawed 45-60° across it: the nose fell free over the drop, then slammed onto the rim.
      const h = lane.h || 0, cy = Math.cos(h), sy = Math.sin(h), X = x - lane.x;
      let t0 = -bw, t1 = bw;
      if (Math.abs(sy) > 1e-6) { const a = (lane.bx0 * cy - X) / sy, b = (lane.bx1 * cy - X) / sy; t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b)); }
      else if (X < lane.bx0 || X > lane.bx1) t1 = -Infinity;
      if (!(t1 > t0)) { arg.u = 0; return -T.dropH; }                // no drawn body at x: no support
      const c = lane.z + X * sy / cy; zq = c + (t0 + t1) / (2 * cy); bw = Math.max(0.05, (t1 - t0) / (2 * cy)); du = zq - c;
    }
    let m = 0;
    for (let k = -2; k <= 2; k++) { const u = k * Math.min(lane.belly, bw) / 2, v = laneOffset(T, Z, x, y0, zq + u, zq + u, 0, false) + u * tl; V[k + 2] = v; U[k + 2] = u + du; if (v > m) m = v; }
    // corner rounding: BELLY_RS square on; a yawed body crosses the rim corner diagonally, so its lane falls off the rim over x
    // (lane vertices 0.25 m apart): rounded over ~0.3 m of x (= 0.3·|tan h| of z) the support slides back smoothly instead of
    // vertex by vertex (a 0.25 m staircase the nose fell down and slammed: 60-220 kN belly hits, 'jolt / chatter' at 30-60°)
    const rc = Math.min(bw, Math.max(BELLY_RS, TUNING.edges.bellyRoundX * Math.abs(Math.tan(lane.h || 0))));
    const e = edgeEnv(T, Z.edges, x, zq, zq, bw, rc, tl, ENV1);
    V[5] = e; U[5] = ENV1.u + du; if (e > m) m = e;
    // shelves / steps / boulder blocks anywhere under the drawn body (every lane, not only the centre band the 5 samples cover):
    // each raised zone is sampled once at the middle of its z overlap with the body section [zq - bw, zq + bw] (its highest point
    // there), so a shelf beside the centre line under the body's outer panels holds the body (it high-centres / is stopped by the
    // face) instead of the body passing through it
    let n = 6;
    for (let i = 0; i < Z.length && n < V.length; i++) {
      const q = Z[i];
      if (!q.dy || y0 < q.y0 || y0 > q.y1 || x < q.x0 - T.ramp || x > q.x1 + T.ramp) continue;
      const lo = q.side === 'R' ? 0 : q.z0 ?? -Infinity, hi = q.side === 'L' ? 0 : q.z1 ?? Infinity;
      const a = Math.max(lo, zq - bw), b = Math.min(hi, zq + bw), zc = a <= b ? (a + b) / 2 : Math.max(zq - bw, Math.min(zq + bw, lo > zq ? lo : hi));
      const u = zc - zq, v = laneOffset(T, Z, x, y0, zc, zc, 0, false) + u * tl;
      V[n] = v; U[n] = u + du; n++; if (v > m) m = v;
    }
    // bedded rocks (relief patches): the highest point of the patch under the body section (the body high-centres on a rock in any lane)
    if (this.relief && n < V.length) {
      const rv = reliefSpan(this.relief, x, zq - bw, zq + bw, zq, tl, RSPAN);
      if (rv - RSPAN.u * tl > 1e-6) { const u = RSPAN.u, v = laneOffset(T, Z, x, y0, zq + u, zq + u, 0, false) + rv; V[n] = v; U[n] = u + du; n++; if (v > m) m = v; }
    }
    // touching offset: the samples within TUNING.edges.bellySpread of the top share the contact (weight falls linearly to 0 there;
    // the shared ground counts as a centred one): a near-level belly landing on a ledge corner = a line contact, centred lever;
    // rolled well over (or resting on the lip / rim) = its low side. (The single highest sample flipped the lever between
    // ±half-width at ±0.0° roll: the Jeep's 0.9 m ledge landing got a 100 kN·m roll kick, a wheel lifted, the other bottomed)
    const sp = TUNING.edges.bellySpread;
    let sw = m === 0 ? 1 : 0, su = 0;
    for (let i = 0; i < n; i++) { const wk = 1 - (m - V[i]) / sp; if (wk > 0) { sw += wk; su += wk * U[i]; } }
    arg.u = sw > 0 ? su / sw : 0;
    return m;
  }

  _buildPolygons(polys) {
    // Static rocks / ledges: any simple polygon (closed chain loop). Part 2: `lane: 'near' | 'far'` (default both) = the rock
    // sits in one half of the trail only: tyres of the other half pass beside it (z span, _zMiss); the chassis still meets it.
    this.zPolys = [];
    for (const poly of polys) {
      const shape = new planck.ChainShape(poly.points.map(p => Vec2(p[0], p[1])), true);
      const zs = poly.lane === 'near' ? { lo: 0, hi: INF } : poly.lane === 'far' ? { lo: -INF, hi: 0 } : null;
      this.groundBody.createFixture({
        shape, friction: 0.8, restitution: 0,
        filterCategoryBits: CAT.TERRAIN,
        userData: { surface: poly.surface || 'rock', terrain: true, zs },
      });
      if (zs) {                                                        // side-wall box for steering (vehicle _zBlocked)
        let x0 = INF, x1 = -INF, y0 = INF, y1 = -INF;
        for (const p of poly.points) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
        this.zPolys.push({ zs, x0, x1, y0, y1 });
      }
    }
  }

  // -- dynamic obstacles -----------------------------------------------------------------------
  addLog(def) {
    const r = def.r ?? 0.3;
    // partial-width log / boulder: spans world z [z0, z1] across the trail (default: the full width). Wheels, the
    // chassis and other logs collide with it only while their own z span overlaps (see _zMiss); vehicle.js keeps
    // tyres / chassis from sliding sideways into one they already overlap in x-y (a side wall).
    const zs = def.z0 != null || def.z1 != null ? { lo: def.z0 ?? -INF, hi: def.z1 ?? INF } : null;
    const mass = def.mass ?? Math.PI * r * r * (def.length ?? 2.2) * (def.density ?? 550);
    const body = this.world.createBody({
      type: 'dynamic', position: Vec2(def.x, def.y), angle: def.angle ?? 0,
      angularDamping: def.free ? 0.4 : LOG.angularDamping, linearDamping: def.free ? 0.02 : LOG.linearDamping,
    });
    body.createFixture({
      shape: new planck.CircleShape(r), density: 0, friction: 0.6, restitution: 0.05,
      filterCategoryBits: CAT.LOG, filterMaskBits: 0xffff & ~LANES,
      userData: { surface: def.surface || 'wood', zs, rock: /rock|stone|boulder/.test(def.surface || '') },
    });
    body.setMassData({ mass, center: Vec2(0, 0), I: 0.5 * mass * r * r });
    const I = 0.5 * mass * r * r, w = 2 * Math.PI * LOG.hz, wv = 2 * Math.PI * LOG.vhz, wt = 2 * Math.PI * LOG.twistHz;
    const tether = def.free ? null : {
      x: def.x, y: def.y, a: def.angle ?? 0, age: 0, bedded: false, sunk: false, m: mass, embed: def.embed ?? LOG.embed,
      k: mass * w * w, c: 2 * LOG.zeta * mass * w, kv: mass * wv * wv, cv: 2 * LOG.zeta * mass * wv, kt: I * wt * wt, ct: 2 * LOG.twistZeta * I * wt,
    };
    body.setUserData({ kind: 'log', r, tether, zs, rock: /rock|stone|boulder/.test(def.surface || ''), len: def.length, z0: def.z0, z1: def.z1 });
    if (zs) this.zLogs.push(body);
    this.logs.push(body);
    return body;
  }

  addBridge(def) {
    // Timber bridge: n planks hinged end-to-end, pinned to the ground at both ends. The chain is laid on a shallow parabola
    // (sag def.sag m, default BRIDGE.sag x span) so it is slack: it sags and sways under a truck instead of acting like a
    // rigid beam. It breaks (one hinge lets go near the hit) when a truck crosses faster than breakSpeed m/s (held fastTime s), or anything
    // lands on it with a closing speed over breakVn m/s -> event 'bridge-break'.
    const ax = def.from[0], ay = def.from[1], bx = def.to[0], by = def.to[1];
    const n = def.planks ?? Math.max(6, Math.round(Math.hypot(bx - ax, by - ay) / 0.9)), t = def.thickness ?? 0.14;
    const span = Math.hypot(bx - ax, by - ay), sag = def.sag ?? BRIDGE.sag * span;
    const ux = (bx - ax) / span, uy = (by - ay) / span;
    const mass = def.plankMass ?? 150;
    const P = k => { const u = k / n; return [ax + (bx - ax) * u + uy * 4 * sag * u * (1 - u), ay + (by - ay) * u - ux * 4 * sag * u * (1 - u)]; };
    const br = { def, x0: Math.min(ax, bx), x1: Math.max(ax, bx), y: Math.min(ay, by), rail: BRIDGE.rail, planks: [], joints: [], intact: true,
      breakSpeed: def.breakSpeed ?? BRIDGE.breakSpeed, breakVn: def.breakVn ?? BRIDGE.breakVn, hitVn: 0, hitX: 0, touch: false, touchV: 0, idle: 99, fast: 0 };
    let prev = this.groundBody;
    for (let i = 0; i < n; i++) {
      const [x0, y0] = P(i), [x1, y1] = P(i + 1), len = Math.hypot(x1 - x0, y1 - y0), ang = Math.atan2(y1 - y0, x1 - x0);
      const nx = -Math.sin(ang), ny = Math.cos(ang);
      const body = this.world.createBody({
        type: 'dynamic', position: Vec2((x0 + x1) / 2 - nx * t / 2, (y0 + y1) / 2 - ny * t / 2), angle: ang,
        angularDamping: BRIDGE.angDamp, linearDamping: 0.05,
      });
      body.createFixture({
        shape: new planck.BoxShape(len / 2, t / 2), density: 0, friction: 0.5, restitution: 0,
        filterCategoryBits: CAT.PLANK, filterMaskBits: CAT.VEHICLE | CAT.LOG,
        userData: { surface: def.surface || 'wetwood', bridge: br },
      });
      body.setMassData({ mass, center: Vec2(0, 0), I: mass * (len * len + t * t) / 12 });
      body.setUserData({ kind: 'plank', hw: len / 2, hh: t / 2, bridge: this.bridges.length });
      br.joints.push(this.world.createJoint(new planck.RevoluteJoint({ collideConnected: false }, prev, body, Vec2(x0, y0))));
      br.planks.push(body);
      this.planks.push(body);
      prev = body;
    }
    br.joints.push(this.world.createJoint(new planck.RevoluteJoint({ collideConnected: false }, prev, this.groundBody, Vec2(bx, by))));
    // entry / exit posts: side walls just outside the rails (zs), so a tyre lined up outside the rails hits a post instead
    // of rolling onto the deck beside them (the chassis and the tyres between the rails pass)
    for (const [px, py] of [[ax, ay], [bx, by]]) for (const sd of [-1, 1]) {
      const zs = sd > 0 ? { lo: br.rail - 0.02, hi: 9 } : { lo: -9, hi: -(br.rail - 0.02) };
      this.groundBody.createFixture({ shape: new planck.BoxShape(0.09, 0.7, Vec2(px + (px === ax ? 0.15 : -0.15), py + 0.55), 0), friction: 0.6,
        filterCategoryBits: CAT.LOG, filterMaskBits: CAT.VEHICLE, userData: { surface: 'wood', zs } });
    }
    this.bridges.push(br);
    return br.planks;
  }

  /** After a step: a bridge first touched by a vehicle moving faster than breakSpeed, or hit harder than breakVn, breaks. */
  _bridgeCheck(dt) {
    for (let k = 0; k < this.bridges.length; k++) {
      const br = this.bridges[k];
      if (br.intact && br.touch) {
        br.fast = br.touchV > br.breakSpeed ? br.fast + dt : Math.max(0, br.fast - 2 * dt);   // driven across too fast (held, not a blip)
        const arrive = br.fast > BRIDGE.fastTime, slam = br.hitVn > br.breakVn;
        if (arrive || slam) this.breakBridge(k, br.hitX, arrive ? 'speed' : 'impact', arrive ? br.touchV : br.hitVn);
      }
      if (!br.touch) br.fast = Math.max(0, br.fast - 2 * dt);
      br.idle = br.touch ? 0 : br.idle + dt;
      br.touch = false; br.touchV = 0; br.hitVn = 0;
    }
  }

  /** Break bridge k at x: the hinge nearest x and the next one let go (that plank drops), the halves hang from the banks. */
  breakBridge(k, x, cause = 'load', v = 0) {
    const br = this.bridges[k];
    if (!br || !br.intact) return;
    br.intact = false;
    let j = 0, d = Infinity;
    for (let i = 0; i < br.joints.length; i++) { const a = br.joints[i].getAnchorA(), e = Math.abs(a.x - x); if (e < d) { d = e; j = i; } }
    j = Math.min(Math.max(1, j), br.joints.length - 2);                // never the bank pins: the deck splits mid-span
    for (const i of [j, j + 1]) if (br.joints[i]) { this.world.destroyJoint(br.joints[i]); br.joints[i] = null; }
    this.events.push({ type: 'bridge-break', bridge: k, x, y: br.y, cause, v });
  }

  createWinch(body, cfg) {
    const w = new Winch(this, body, cfg);
    this.winches.push(w);
    return w;
  }

  /** Register a body whose userData.contacts array should be filled each step. */
  track(body) { this.tracked.push(body); }

  // -- surfaces / friction ---------------------------------------------------------------------
  /**
   * Effective surface name at a world point for a tyre at trail z (null = no lane: chassis, logs -> only zones without
   * side / z bounds apply). ground = a ground-chain contact: past TRAIL.edge the soft dirt berm takes over.
   */
  surfaceAt(base, x, y, z = null, ground = false) {
    if (ground && z != null && Math.abs(z) > TRAIL.edge + 0.3 * TRAIL.bermW && (!this.edges || this.edgeTypeAt(x, z) !== 'cliff')) return TRAIL.bermSurface;
    const Z = this.zones;
    for (let i = 0; i < Z.length; i++) {
      const q = Z[i];
      if (x >= q.x0 && x <= q.x1 && y >= q.y0 && y <= q.y1 && zoneAtZ(q, z)) return q.surface;
    }
    return base;
  }

  /** One tyre = ONE spring, however many contacts carry it: contacts with (nearly) the same normal share kt / ct by their depth (a joint
   *  between two ground edges gave two full springs: twice as stiff, it pushed the tyre off one edge, sank back, ... = a parked wheel
   *  hopping 15 mm at 7 Hz, and a kick at every joint rolled over). Different normals (ground + a face) keep a full spring each. By depth,
   *  so a contact that just starts to touch adds nothing: no step in the force. Re-shared as each contact of this sub-step comes in. */
  _tyreSpring(t, contact, wm) {
    const L = t._cs || (t._cs = []);
    if (t._csN !== this._subN) { t._csN = this._subN; t._cn = 0; }
    const e = L[t._cn] || (L[t._cn] = { c: null, nx: 0, ny: 0, d: 0 }); t._cn++;
    let sep = wm.separations[0]; if (wm.pointCount > 1) sep = Math.min(sep, wm.separations[1]);
    e.c = contact; e.nx = wm.normal.x; e.ny = wm.normal.y; e.d = Math.max(1e-4, -sep);
    contact.o2dD = t.tMax;
    for (let i = 0; i < t._cn; i++) {
      const a = L[i]; let s = 0;
      for (let j = 0; j < t._cn; j++) { const b = L[j], dot = i === j ? 1 : Math.abs(a.nx * b.nx + a.ny * b.ny); s += b.d * Math.max(0, Math.min(1, (dot - 0.85) / 0.14)); }
      const k = a.d / s; a.c.o2dK = t.kt * k; a.c.o2dC = t.ct * k;
    }
  }

  _preSolve(contact) {
    contact._o2d = null; contact.o2dK = 0;                             // pooled contacts: soft-tyre flag re-set every step
    const fA = contact.getFixtureA(), fB = contact.getFixtureB();
    const uA = fA.getUserData(), uB = fB.getUserData();
    if (!uA || !uB) return;
    // the chassis over the shared ground run (planck x-y knows no rim): where its DRAWN cross-section at the contact x lies wholly
    // past the rim (a yawed nose over the drop) there is no ground under it. (A nose-first truck at 45-60° caught its nose on the
    // invisible trail surface past the rim: 300 kN hits = the jolts going over)
    if ((uA.zsAt && uB.terrain && !uB.zs) || (uB.zsAt && uA.terrain && !uA.zs)) {
      const m = wmOf(contact), c = uA.zsAt ? uA : uB, o = uA.zsAt ? fB : fA;
      const x = m && m.pointCount ? m.points[0].x : o.getBody().getPosition().x, s = c.zsAt(x).zs, rim = TRAIL.rim;
      if (s.lo > rim || s.hi < -rim) { contact.setEnabled(false); return; }
    }
    // the chassis vs a terrain chain (belly lane / shared ground): the ground only ever pushes it up or sideways. A body part that
    // swings behind the line of a steep chain edge (the rear bed behind a 55° ledge face as the nose crests it) got a back-side
    // contact pressing it DOWN into the rock; the position solver then threw the whole truck 0.3-0.4 m (the ledge winch snapped)
    if ((uA.zsAt && uB.terrain) || (uB.zsAt && uA.terrain)) {
      const m = wmOf(contact), cb = (uA.zsAt ? fA : fB).getBody();
      // (upright only: a truck on its roof / tumbling rests on contacts whose normals planck may flip -- the rollover fixtures)
      if (m && m.pointCount && Math.cos(cb.getAngle()) > 0 && (uA.zsAt ? -m.normal.y : m.normal.y) < -0.2) { contact.setEnabled(false); return; }
    }
    if (uA.zs || uB.zs) {
      // a yawed chassis spans a different z at every x: take its span at the contact point (zsAt), not at its centre
      // a steered / yawed tyre: its plan-view footprint is a rotated w × 2R box, so at the contact x its z span is offset
      let a = uA, b = uB;
      if ((uA.zsAt && uB.zs) || (uB.zsAt && uA.zs)) {
        const m = wmOf(contact), o = uA.zsAt ? fB : fA;
        const x = m && m.pointCount ? m.points[0].x : o.getBody().getPosition().x;
        if (uA.zsAt) a = uA.zsAt(x); else b = uB.zsAt(x);
      } else if ((uA.tire && uA.tire.h && uB.zs) || (uB.tire && uB.tire.h && uA.zs)) {
        const f = uA.tire ? fA : fB, t = (uA.tire || uB.tire), m = wmOf(contact);
        const wx = f.getBody().getPosition().x, R = f.getShape().getRadius ? f.getShape().getRadius() : 0.5;
        const rx = R * Math.abs(Math.cos(t.h)), dx = Math.max(-rx, Math.min(rx, (m && m.pointCount ? m.points[0].x : wx) - wx));   // footprint: ±R along the heading
        const c = Math.max(0.5, Math.cos(t.h)), zc = t.z + dx * Math.tan(t.h), hw = t.w / 2 / c;
        _tz.zs.lo = zc - hw; _tz.zs.hi = zc + hw;
        if (uA.tire) a = _tz; else b = _tz;
      }
      // lenient both ways: a miss at the centre OR along the heading (turned away = clear; turned in = still slides along)
      if (_zMiss(uA, uB) || ((a !== uA || b !== uB) && _zMiss(a, b))) { contact.setEnabled(false); return; }
      // rounded boulder ends (the drawn rock lumps taper there): a shallow z overlap only brushes it -> glance off sideways
      const rk = uA.rock && uA.zs ? uA : uB.rock && uB.zs ? uB : null, ou = rk === uA ? uB : uA, os = rk === uA ? b : a;
      if (rk && !ou.rock && (ou.tire || ou.zsAt)) {
        const lo = zLo(os), hi = zHi(os), ov = Math.min(hi, rk.zs.hi) - Math.max(lo, rk.zs.lo);
        if (ov < (ou.tire ? LOG.glance : LOG.glanceBody)) {
          contact.setEnabled(false);
          if (ou.tire) {
            const g = ((lo + hi) / 2 < (rk.zs.lo + rk.zs.hi) / 2 ? -1 : 1) * (ov + 0.01);
            if (Math.abs(g) > Math.abs(ou.tire.glance || 0)) ou.tire.glance = g;
          }
          return;
        }
      }
    }
    const sA = uA.surface, sB = uB.surface;
    if (!sA && !sB) return;
    const wm = wmOf(contact);
    if (!wm || !wm.pointCount) return;
    const px = wm.points[0].x, py = wm.points[0].y;
    if (sA && sB) {
      const nA = uA.terrain ? this.surfaceAt(sA, px, py, null) : sA;
      const nB = uB.terrain ? this.surfaceAt(sB, px, py, null) : sB;
      contact.setFriction(Math.sqrt(this.surface(nA).mu * this.surface(nB).mu) * 0.8);
      return;
    }
    const s = sA ? uA : uB, o = sA ? uB : uA;
    if (s.bridge) {                                                    // a vehicle part on a bridge plank: arrival speed / impact
      const ob = (sA ? fB : fA).getBody(), pb = (sA ? fA : fB).getBody();
      if (ob.getUserData() && ob.getUserData().contacts) {
        const vv = ob.getLinearVelocity(), vT = velAt(ob, px, py, _vA), vP = velAt(pb, px, py, _vB);
        const n = wm.normal, sg = sA ? 1 : -1, vn = Math.abs((vT.x - vP.x) * n.x * sg + (vT.y - vP.y) * n.y * sg);
        const br = s.bridge; br.touch = true; br.touchV = Math.max(br.touchV, Math.abs(vv.x));
        if (vn > br.hitVn) { br.hitVn = vn; br.hitX = px; } else if (!br.hitX) br.hitX = px;
      }
    }
    const z = o.tire ? o.tire.z : null;
    const name = s.terrain ? (s.lane && z != null && this.relief && reliefSurface(this.relief, px, z)) || this.surfaceAt(s.surface, px, py, z, !!s.lane) : s.surface;   // on a bedded rock: rock
    const sf = this.surface(s.rock && !s.terrain && name === 'rock' ? 'boulder' : name);   // loose rocks / rock logs: the boulder class
    let mu = sf.mu * (o.tire ? o.tire.grip : (o.bodyMu ?? 0.5));
    // surface `split` (deep mud): the near lane (+z) is softer than the far one, mu x (1 - split·z/laneZ) (clamped): an open diff
    // spins its near-side tyre away, a locker pulls with the far side
    if (sf.split && z != null) mu *= 1 - sf.split * Math.max(-1, Math.min(1, z / TUNING.terrain.laneZ));
    if (o.tire) {                                                      // tyre bite (TUNING.slip): per tyre, once per sub-step
      const t = o.tire;
      if (t.kt) this._tyreSpring(t, contact, wm);                      // tyre spring (Part 2): soft contact (planck patch)
      if (t._ss !== this._subN) {
        const tb = (sA ? fB : fA).getBody(), vT = velAt(tb, px, py, _vA), vO = velAt((sA ? fA : fB).getBody(), px, py, _vB);
        const n = wm.normal, sl = Math.abs((vT.x - vO.x) * n.y - (vT.y - vO.y) * n.x), vH = tb.getLinearVelocity();
        const vg = Math.abs((vH.x - vO.x) * n.y - (vH.y - vO.y) * n.x);   // hub speed along the ground tangent
        const S = TUNING.slip, ts = t.set || TYRE0, lam = Math.min(1, sl / Math.max(vg, S.vMin));
        t._ss = this._subN; t.slip = sl; t.lam = lam;
        if (t.loose) { if (lam <= ts.peakSlip) t.loose = false; } else if (lam > ts.peakSlip) t.loose = true;
        if (NOSLIP) t.bite = 1;                                         // dev: O2D_NOSLIP=1 = flat Coulomb grip
        else if (!t.loose) t.bite = sf.hold ?? S.breakLoose;            // hooked: the contact sticks, up to the surface's hold x the peak force
        else {                                                          // loose: toward the curve over the relaxation length of slip distance
          const tgt = slipCurve(lam, ts.peakSlip, sf.spinFloor ?? ts.spinFloor), k = sl * SUB_DT / ts.relax;
          t.bite += (tgt - t.bite) * (k < 1 ? k : 1);
        }
      }
      mu *= t.loose || NOSLIP ? t.bite : sf.hold ?? TUNING.slip.breakLoose;   // hooked = this contact's own surface hold (a tyre across two surfaces)
    }
    // a tyre finds no purchase on the steep flank of a partial-width boulder (rock log with zs): no wheelie up the side
    if (s.zs && o.tire && s.rock && Math.abs(wm.normal.y) < LOG.faceNy) mu = Math.min(mu, LOG.faceMu);
    // ...nor on the face of a tall side shelf (isWall): a tyre that runs into it stops / slides, it can't crawl up a 0.9 m wall
    else if (s.lane && o.tire && Math.abs(wm.normal.y) < LOG.faceNy && this._wallFace(px, o.tire.z)) mu = Math.min(mu, LOG.wallMu);   // ~0: the huge impact normal force x any grip threw the tyre up the face
    contact.setFriction(mu);
    const ob = (sA ? fB : fA).getBody(), ud = ob.getUserData();
    if (ud && ud.contacts) {
      const sgn = sA ? 1 : -1; // manifold normal points A -> B; store it pointing into the tracked body
      const nx = wm.normal.x * sgn, ny = wm.normal.y * sgn;
      // closing speed (m/s, + = approaching) before this step's solve: impact-damage input
      const vT = velAt(ob, px, py, _vA), vO = velAt((sA ? fA : fB).getBody(), px, py, _vB);
      const vn = -((vT.x - vO.x) * nx + (vT.y - vO.y) * ny);
      // one record per contact per BASE step: the 2nd sub-step updates it (impulse summed over the sub-steps, vn = max)
      let rec = contact._recStep === this._stepId && contact._rec && contact._rec.body === ob ? contact._rec : null;
      if (rec) { rec.x = px; rec.y = py; rec.nx = nx; rec.ny = ny; rec.surface = name; rec.mu = mu; rec.rr = sf.rr || 0; if (vn > rec.vn) rec.vn = vn; rec.base = rec.impulse; rec.cur = 0; }
      else {
        rec = contact._rec && contact._rec.body === ob ? contact._rec : (contact._rec = { x: 0, y: 0, nx: 0, ny: 0, surface: null, mu: 0, rr: 0, lane: null, impulse: 0, vn: 0, terrain: false, base: 0, cur: 0, body: ob });
        rec.x = px; rec.y = py; rec.nx = nx; rec.ny = ny; rec.surface = name; rec.mu = mu; rec.rr = sf.rr || 0; rec.lane = s.lane || null; rec.impulse = 0; rec.vn = vn; rec.terrain = !!s.terrain; rec.base = 0; rec.cur = 0;
        ud.contacts.push(rec); contact._recStep = this._stepId;          // same contact, next step: its record object is reused (no garbage)
      }
      contact._o2d = rec;
      if (s.patch && o.tire && contact._digStep !== this._stepId) { contact._digStep = this._stepId; this._dig.push(s.patch, ob, rec, o.tire); }
    }
  }

  _postSolve(contact, impulse) {
    const rec = contact._o2d;
    if (!rec) return;
    const ni = impulse.normalImpulses, n = contact.getManifold().pointCount;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += ni[i];
    if (sum > rec.cur) { rec.cur = sum; rec.impulse = rec.base + sum; }   // max within a sub-step, summed across sub-steps
  }

  // -- stepping --------------------------------------------------------------------------------
  /** Advance by a real frame time (clamped to MAX_FRAME_DT); runs 0..n fixed FIXED_DT (1/120 s) steps. Returns steps taken. */
  step(frameDt) {
    if (!(frameDt > 0)) return 0;
    this.accumulator += Math.min(frameDt, MAX_FRAME_DT);
    let n = 0;
    while (this.accumulator >= FIXED_DT - 1e-9) {
      this.stepFixed();
      this.accumulator -= FIXED_DT;
      n++;
    }
    if (this.accumulator < 0) this.accumulator = 0;
    return n;
  }

  /** Exactly one deterministic FIXED_DT (1/120 s) base step = SUBSTEPS (2) world solves of SUB_DT (1/240 s). */
  stepFixed() {
    const dt = FIXED_DT;
    this._stepId = ++STEP_SEQ;
    for (let i = 0; i < this.preStep.length; i++) this.preStep[i](dt);
    for (let i = 0; i < this.lanes.length; i++) { const l = this.lanes[i]; if (!l.free) this._laneFill(l, l.x - (l.win || TRAIL.win), l.x + (l.win || TRAIL.win)); }
    for (let i = 0; i < this.winches.length; i++) this.winches[i].step(dt);
    for (let i = 0; i < this.tracked.length; i++) this.tracked[i].getUserData().contacts.length = 0;
    if (this.logs.length) this._tetherLogs();
    // tyre / suspension solve: sub-steps (subStep hooks re-evaluate springs, dampers, driveline impulses every sub-step);
    // base-step forces (winch, log beds, brake dive) stay applied across both, then are cleared
    for (let k = 0; k < SUBSTEPS; k++) {
      this._subN++;
      for (let i = 0; i < this.subStep.length; i++) this.subStep[i](SUB_DT, k);
      this.world.step(SUB_DT, VEL_ITERS, POS_ITERS);
    }
    this.world.clearForces();
    if (this._dig.length) this._rut(dt);
    if (this.bridges.length) this._bridgeCheck(dt);
    this.stepCount++;
    this.time = this.stepCount * dt;
    for (let i = 0; i < this.postStep.length; i++) this.postStep[i](dt);
  }

  /** Is (x, tyre z) on an x face of a tall side shelf (trail.js isWall)? */
  _wallFace(x, z) {
    const T = TRAIL, W = this._walls || (this._walls = this.dyZones.filter(q => isWall(T, q)));
    for (const q of W) {
      if (Math.min(Math.abs(x - q.x0), Math.abs(x - q.x1)) > 0.15) continue;   // the vertical part (the chamfer below is climbable)
      const lo = q.side === 'R' ? 0 : q.z0 ?? -INF, hi = q.side === 'L' ? 0 : q.z1 ?? INF;
      if (z > lo - 0.4 && z < hi + 0.4) return true;
    }
    return false;
  }

  /** Once every tethered log has a bed pose: sink them into the ground (see LOG.embed) and drop their terrain collision. */
  _sinkLogs() {
    const T = this.logs.map(b => b.getUserData().tether);
    if (T.some(t => t && !t.bedded)) return;
    this._logSink = false;
    const todo = this.logs.filter((b, i) => T[i] && !T[i].sunk);
    const sink = new Map();
    for (const b of todo) { const t = b.getUserData().tether; sink.set(b, t.terr ? 2 * b.getUserData().r * t.embed : 0); }
    for (let pass = 0; pass < 4; pass++) for (const b of todo) {   // stacks follow the deepest log they rest on
      const t = b.getUserData().tether;
      if (t.terr) continue;
      for (const o of t.under) sink.set(b, Math.max(sink.get(b), sink.get(o) ?? 0));
    }
    for (const b of todo) {
      const t = b.getUserData().tether, d = sink.get(b);
      t.sunk = true;
      if (d > 0) {
        t.y -= d;
        for (let f = b.getFixtureList(); f; f = f.getNext()) f.setFilterData({ groupIndex: 0, categoryBits: CAT.LOG, maskBits: 0xffff & ~(CAT.TERRAIN | CAT.GROUND | LANES) });
        b.setAwake(true);
      }
      // rock (boulders, rock ridges): tonnes of stone don't rock under a truck -> frozen at the bed pose (static body)
      if (b.getUserData().rock) { b.setTransform(Vec2(t.x, t.y - LOG.hover), t.a); b.setStatic(); t.frozen = true; }
    }
  }

  /** Bed every tethered log at its settled pose (see LOG). Sleeping logs stay asleep (no wake). */
  _tetherLogs() {
    const L = LOG, g = this.gravity, F = this._cp;
    if (this._logSink) this._sinkLogs();
    for (let i = 0; i < this.logs.length; i++) {
      const b = this.logs[i], t = b.getUserData().tether;
      if (!t || t.frozen || !b.isAwake()) continue;
      const p = b.getPosition(), v = b.getLinearVelocity();
      let dx = p.x - t.x, dy = 0, gx = 0, gy = 0;
      if (!t.bedded) {
        // settling: falls onto its bed under gravity (x held); capture pose once at rest or after `settle` steps
        t.age += FIXED_DT * 60;                                          // age in 1/60 s frames (settle was tuned at 60 Hz)
        if (t.age >= L.settle || (t.age > 8 && Math.hypot(v.x, v.y) < 0.02 && Math.abs(b.getAngularVelocity()) < 0.05)) {
          t.bedded = true; t.y = p.y + L.hover; t.a = b.getAngle(); this._logSink = true;
          t.terr = false; t.under = [];                                  // what it rests on (for _sinkLogs)
          for (let ce = b.getContactList(); ce; ce = ce.next) {
            if (!ce.contact.isTouching()) continue;
            const o = ce.other, od = o.getUserData();
            if (o === this.groundBody) t.terr = true;
            else if (od && od.kind === 'log' && o.getPosition().y < p.y) t.under.push(o);
          }
        }
      }
      if (t.bedded) { dy = p.y - t.y; gx = -t.m * g.x; gy = -t.m * g.y; }   // weight carried by the bed spring
      const d = Math.hypot(dx, dy), ex = d > L.slack ? Math.min(L.maxGain, 1 + L.gain * (d - L.slack) / L.slack) : 1;
      F.x = gx - t.k * ex * dx - t.c * v.x;
      const ev = dy < -L.vslack ? Math.min(L.vmaxGain, 1 + L.gain * (-dy - L.vslack) / L.vslack) : 1;
      F.y = t.bedded ? gy - t.kv * ev * dy - t.cv * v.y : 0;
      b.applyForceToCenter(F, false);
      if (!t.bedded) continue;
      let da = b.getAngle() - t.a;
      // past `twist` the bed stiffens and the bed angle creeps along at <= `creep` rad/s: a slow turn in place, never a free roller
      const ov = Math.abs(da) - L.twist;
      if (ov > 0) { const s = Math.min(ov, L.creep * FIXED_DT) * Math.sign(da); t.a += s; da -= s; }
      const xt = Math.abs(da) > L.twist ? Math.min(L.maxGain, 1 + L.gain * (Math.abs(da) - L.twist) / L.twist) : 1;
      b.applyTorque(-t.kt * xt * da - t.ct * b.getAngularVelocity(), false);
    }
  }

  // -- soft terrain ----------------------------------------------------------------------------
  /** Dig ruts under slipping tyres into the lanes their footprint covers (this step's contacts, post-solve velocities). */
  _rut(dt) {
    const R = RUT, T = TRAIL, nz = T.nz, LW = T.lane, D = this._dig, w = R.width, cp = this._cp, touched = this._touched;
    for (let j = 0; j < D.length; j += 4) {
      const P = D[j], body = D[j + 1], rec = D[j + 2], tire = D[j + 3];
      const N = rec.impulse / dt, dg = this.digOf(rec.surface);
      if (!(N > 0) || !(dg > 0)) continue;
      const v = velAt(body, rec.x, rec.y, _vC);
      const ex = Math.abs(v.x * rec.ny - v.y * rec.nx) - R.slip;   // contact-patch sliding speed above the threshold
      if (ex <= 0) continue;
      const base = R.rate * ex * Math.min(N / R.loadRef, 1.5) * dg * dt * (tire.set ? tire.set.dig : 1);   // aired down: flotation, digs slower
      if (!(base > 0)) continue;
      // lanes under the tyre footprint, weighted by covered fraction
      const za = tire.z - tire.w / 2, zb = tire.z + tire.w / 2;
      const l0 = Math.max(0, Math.floor(za / LW + nz / 2)), l1 = Math.min(nz - 1, Math.floor(zb / LW + nz / 2));
      if (l1 < l0) continue;
      const x = P.x, d = P.d, cap = P.cap, xr = rec.x + w, xl = rec.x - w;
      let i = P.i0, hi = P.i1 + 1;
      while (i < hi) { const m = (i + hi) >> 1; if (x[m] <= xl) i = m + 1; else hi = m; }
      for (; i <= P.i1 && x[i] < xr; i++) {
        const u = (x[i] - rec.x) / w;
        if (u <= -1 || !(cap[i] > 0)) continue;
        const kx = base * P.k[i] * 0.5 * (1 + Math.cos(Math.PI * u));
        if (!(kx > 0)) continue;
        for (let l = l0; l <= l1; l++) {
          const lo = (l - nz / 2) * LW, cov = (Math.min(zb, lo + LW) - Math.max(za, lo)) / LW, q = i * nz + l;
          const dd = Math.min(R.maxRate * dt, kx * cov * (1 - d[q] / cap[i]));
          if (!(dd > 0)) continue;
          d[q] = Math.min(cap[i], d[q] + dd);
          if (i < P.lo) P.lo = i;
          if (i > P.hi) P.hi = i;
          if (l < P.llo) P.llo = l;
          if (l > P.lhi) P.lhi = l;
          if (!P.dirty) { P.dirty = true; touched.push(P); }
        }
      }
    }
    D.length = 0;
    if (!touched.length) return;
    for (const P of touched) {
      const { d, cap, x } = P;
      let lo = P.lo, hi = P.hi;
      // slump (per lane, along x): rut walls never steeper than RUT.wall -- the deep floor drags its neighbours down
      for (let l = P.llo; l <= P.lhi; l++) {
        let a = P.lo, b = P.hi;
        for (let i = a + 1; i <= P.i1; i++) {
          const q = i * nz + l, v = Math.min(cap[i], Math.max(d[q], d[q - nz] - R.wall * (x[i] - x[i - 1])));
          if (v !== d[q]) { d[q] = v; if (i > b) b = i; } else if (i > b) break;
        }
        for (let i = b - 1; i >= P.i0; i--) {
          const q = i * nz + l, v = Math.min(cap[i], Math.max(d[q], d[q + nz] - R.wall * (x[i + 1] - x[i])));
          if (v !== d[q]) { d[q] = v; if (i < a) a = i; } else if (i < a) break;
        }
        lo = Math.min(lo, a); hi = Math.max(hi, b);
      }
      for (let q = lo * nz, q1 = (hi + 1) * nz; q < q1; q++) P.df[q] = d[q];
      P.lo = Infinity; P.hi = -1; P.llo = nz; P.lhi = -1; P.dirty = false;
    }
    touched.length = 0;
    this.rutVersion++;
  }

  /** Rut depth (m, >= 0) at world x: at trail z (lanes interpolated), or the deepest lane when z is omitted. */
  rutDepthAt(x, z = null) {
    let best = 0;
    const T = TRAIL, nz = T.nz;
    for (let k = 0; k < this.ruts.length; k++) {
      const P = this.ruts[k], X = P.x;
      if (x < X[0] || x > X[P.n - 1]) continue;
      let lo = 0, hi = P.n - 1;                                        // binary search the segment (was a scan of every vertex)
      while (hi - lo > 1) { const m = (lo + hi) >> 1; if (X[m] <= x) lo = m; else hi = m; }
      for (let i = lo; i <= Math.min(P.n - 1, lo + 1); i++) {
        if (i < 1) continue;
        const a = X[i - 1], b = X[i];
        if (x < a || x > b || b - a < 1e-9) continue;
        const t = (x - a) / (b - a);
        if (z != null) { best = Math.max(best, rutAt(T, P.d, i - 1, z) * (1 - t) + rutAt(T, P.d, i, z) * t); continue; }
        for (let l = 0; l < nz; l++) best = Math.max(best, P.d[(i - 1) * nz + l] * (1 - t) + P.d[i * nz + l] * t);
      }
    }
    return best;
  }

  /** Deepest rut anywhere in the level (m). */
  maxRutDepth() {
    let m = 0;
    for (const P of this.ruts) for (let q = 0; q < P.d.length; q++) if (P.d[q] > m) m = P.d[q];
    return m;
  }

  // -- plain-data views (the renderer consumes only these) -------------------------------------
  getStatic() {
    const L = this.level;
    return {
      name: L.name || '', scenery: L.scenery || null,
      ground: this._ground.map((r, i) => ({ surface: r.surface || 'dirt', points: this._lay[i] || r.points })),   // TRAIL.res resample
      polygons: (L.polygons || []).map(p => ({ surface: p.surface || 'rock', points: p.points, lane: p.lane || 'both' })),
      zones: Object.assign(this.zones.map(z => ({ ...z })), { camber: this.camber }),
      camber: this.camber,
      edges: this.edges,                                               // trail edge types (trail.js buildEdges; null = all lip)
      trail: { ...TRAIL },
      anchors: this.anchors.map(a => ({ ...a })),
      refuel: this.refuel.map(q => ({ ...q })),                         // refuel zones (renderer: pump prop)
      marks: (L.marks || []).filter(m => Number.isFinite(m.x)).map(m => ({ x: m.x, z: m.z ?? 0, kind: m.kind || 'dot' })),   // rock paint marks (visual only)
      stages: (L.stages || []).map((st, i) => ({ x: st.x, name: st.name || `STAGE ${i + 1}` })),   // trailside posts (renderer)
      surfaces: this.surfaces,
      finish: L.finish || null,
      bottom: L.bottom ?? -30,
      rough: this.rough,                                               // built rough zones (rough.js; shared read-only tables)
      relief: this.relief, logDefs: this.logDefs.map(l => ({ ...l })),   // step 6c: relief tables (shared read-only) + the logs that are bodies (same order as getDynamic().logs)
      logSpans: (L.logs || []).map(l => ({ x: l.x, r: l.r })),          // every level log, bodies + bedded rows (level order): where edge dressing keeps clear
      water: this.water.map(q => ({ ...q })),                          // level water bands (renderer)
      props: L.props || null, propFill: L.propFill || null, propClear: L.propClear || null, signs: L.signs || null,   // visual only (renderer)
    };
  }

  getDynamic(out = { logs: [], planks: [] }) {
    out.logs.length = 0;
    out.planks.length = 0;
    for (const b of this.logs) {
      const p = b.getPosition();
      out.logs.push({ x: p.x, y: p.y, a: b.getAngle(), r: b.getUserData().r });
    }
    for (const b of this.planks) {
      const p = b.getPosition(), u = b.getUserData();
      out.planks.push({ x: p.x, y: p.y, a: b.getAngle(), hw: u.hw, hh: u.hh, b: u.bridge });
    }
    this._rutView.ver = this.rutVersion;
    out.ruts = this._rutView;   // {ver, nz, lane, runs: [{run, d}]}: live Float32 rut grids (vertex-major n·nz, read-only)
    return out;
  }

  /** FNV-1a hash over every body's exact float state (determinism checks). */
  hash() {
    let h = 0x811c9dc5;
    const f = new Float64Array(1), u = new Uint8Array(f.buffer);
    const add = v => { f[0] = v; for (let i = 0; i < 8; i++) { h ^= u[i]; h = Math.imul(h, 0x01000193); } };
    for (let b = this.world.getBodyList(); b; b = b.getNext()) {
      const p = b.getPosition(), v = b.getLinearVelocity();
      add(p.x); add(p.y); add(b.getAngle()); add(v.x); add(v.y); add(b.getAngularVelocity());
    }
    for (const P of this.ruts) for (let q = P.i0 * TRAIL.nz; q < (P.i1 + 1) * TRAIL.nz; q++) if (P.d[q]) add(P.d[q]);
    return (h >>> 0).toString(16).padStart(8, '0');
  }
}
