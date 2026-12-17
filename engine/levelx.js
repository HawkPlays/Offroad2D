// engine/levelx.js — level-system extensions (spec-00): pure data helpers, no DOM, no planck. Shared by the glue (index.html),
// the HUD wiring and the node tests / bots. Every level key here is optional: a level without it behaves exactly as before.
//
//   controls  { locked: [id...], unlocks: [{x, ctrl: id | [id...]}] }   per-level control locks, unlocked by truck x
//             ids: 4wd lockR lockF winch L- L L+ (H, N, R can never be locked). No key = everything unlocked.
//   rigs      ["c01", ...]  rigs allowed on the level (vehicle ids, or the short form cNN = crawlerNN); the start screen dims the
//             others and a run on the level always uses an allowed rig. No key / no known id = every rig.

/** Lockable control ids (level `controls`). H / N / R are never lockable. */
export const LOCKABLE = ['4wd', 'lockR', 'lockF', 'winch', 'L-', 'L', 'L+', 'air'];
/** Lockable ids that are H-gate slots (the HUD shifter dims them, the knob can't enter them). */
export const GATE_LOCKS = ['L-', 'L', 'L+'];

const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Rig id as written in a level (`c01` short form = `crawler01`; anything else as is). */
export const rigId = s => { const m = /^c(\d+)$/i.exec(String(s).trim()); return m ? 'crawler' + m[1].padStart(2, '0') : String(s).trim(); };
/** Vehicle ids allowed by level `rigs` (in manifest order), or null = all (no key, or none of its ids is a known vehicle). */
export function allowedRigs(level, vehicleIds) {
  if (!level || level.rigs == null) return null;
  const want = new Set(arr(level.rigs).map(rigId)), ok = vehicleIds.filter(id => want.has(id));
  return ok.length ? ok : null;
}
/** The rig a run on `level` uses when `want` is picked: want if allowed, else the first allowed one. */
export function pickRig(level, want, vehicleIds) {
  const ok = allowedRigs(level, vehicleIds);
  return !ok || ok.includes(want) ? want : ok[0];
}
/** Start-screen selection: ?level= (manifest or unlisted dev id) else level01 (never the last played level); ?vehicle= else
 *  the last picked truck (stored) else crawler01. */
export function startSelection({ qLevel, qVehicle, storedVehicle } = {}) {
  return { level: qLevel && /^[\w-]+$/.test(qLevel) ? qLevel : 'level01', vehicle: qVehicle || storedVehicle || 'crawler01' };
}

/**
 * Per-run control locks. `def` = level.controls; `done` = the level's unlocksDone flag (completed once: controls ignored).
 * update(x) once per frame with the truck's centre x -> ids unlocked this frame (the first frame x passes an unlock's x).
 * Unlocks are permanent for the run: a checkpoint respawn never re-locks (restore() only adds).
 */
export class ControlLocks {
  constructor(def, done = false) {
    this.active = !!def && !done;
    this.locked = new Set(this.active ? arr(def.locked).filter(id => LOCKABLE.includes(id)) : []);
    this.unlocks = this.active ? arr(def.unlocks).map(u => ({ x: +u.x, ctrl: arr(u.ctrl).filter(id => LOCKABLE.includes(id)), fired: false }))
      .filter(u => Number.isFinite(u.x)).sort((a, b) => a.x - b.x) : [];
  }
  isLocked(id) { return this.locked.has(id); }
  /** H-gate slot usable? (H N R always) */
  gateOk(slot) { return !this.locked.has(slot); }
  /** Truck centre x this frame -> newly unlocked ids ([] most frames; no allocation when nothing fires). */
  update(x) {
    let out = null;
    for (const u of this.unlocks) {
      if (u.fired || !(x >= u.x)) continue;
      u.fired = true;
      for (const id of u.ctrl) if (this.locked.delete(id)) (out || (out = [])).push(id);
    }
    return out || NONE;
  }
  /** Snapshot for a checkpoint (ids still locked). */
  snapshot() { return [...this.locked]; }
  /** Respawn: unlocks survive, so this only ever unlocks (intersection with the snapshot's locked set). */
  restore(lockedIds) { for (const id of [...this.locked]) if (!lockedIds.includes(id)) this.locked.delete(id); }
  /**
   * Force every locked control off on a vehicle `controls` object (glue + bots; also the 'already engaged at load' safety):
   * 4wd / lockF / lockR false, winch 0, a locked H-gate slot or legacy range -> H (the gate's always-open slot).
   * Returns true if anything was changed.
   */
  enforce(c) {
    if (!this.locked.size) return false;
    let ch = false;
    const L = this.locked;
    if (L.has('4wd') && c.fourWD) { c.fourWD = false; ch = true; }
    if (L.has('lockF') && c.lockF) { c.lockF = false; ch = true; }
    if (L.has('lockR') && c.lockR) { c.lockR = false; ch = true; }
    if (L.has('winch') && c.winch) { c.winch = 0; ch = true; }
    if (L.has('air') && c.air) { c.air = 0; ch = true; }                // tyre pressure stays at road
    if (c.gate != null && L.has(c.gate)) { c.gate = 'H'; ch = true; }
    if (c.range != null && L.has(c.range)) { c.range = 'H'; ch = true; }
    return ch;
  }
}
const NONE = Object.freeze([]);

/** localStorage key of the per-level 'controls done' flags ({levelId: true}); set when a level with `controls` is completed. */
export const UNLOCKS_KEY = 'o2d.unlocksDone';

//   checkpoints [{x}]   respawn points (glue: hold RESET = back to the last one passed with its snapshot; vehicle.respawn)

/** Ground height of the authored runs at x (highest run; same as physics groundAt on the authored points). */
export function groundYOf(level, x) {
  let y = -Infinity;
  for (const r of level.ground || []) {
    const p = r.points || [];
    for (let i = 1; i < p.length; i++) {
      const a = p[i - 1], b = p[i];
      if (x < a[0] || x > b[0]) continue;
      const v = b[0] > a[0] ? a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]) : Math.max(a[1], b[1]);
      if (v > y) y = v;
    }
  }
  return y;
}
const digName = (level, n) => /mud|bog|clay/.test(n || '') || (((level.surfaces || {})[n] || {}).dig > 0);

/**
 * Content validator for level `checkpoints` (spec-00): every checkpoint sits where the ground slope is <= maxDeg (8°) over
 * x ± 1.5 m, with no log / rock body, rough zone, water span or dig (mud / bog / clay) surface within ± clear (3 m).
 * Returns [{x, ok, why[]}].
 */
export function checkCheckpoints(level, { maxDeg = 8, clear = 3 } = {}) {
  const out = [];
  for (const c of level.checkpoints || []) {
    const x = c.x, why = [];
    let slope = 0;
    for (let d = -1.5; d < 1.5 - 1e-9; d += 0.25) slope = Math.max(slope, Math.abs(Math.atan2(groundYOf(level, x + d + 0.25) - groundYOf(level, x + d), 0.25)) * 180 / Math.PI);
    if (!(slope <= maxDeg)) why.push(`slope ${slope.toFixed(1)}°`);
    const near = (a, b) => b >= x - clear && a <= x + clear;
    for (const l of level.logs || []) if (near(l.x - (l.r || 0), l.x + (l.r || 0))) why.push(`log x ${l.x}`);
    for (const q of level.rough || []) if (near(q.x0, q.x1)) why.push(`rough ${q.x0}-${q.x1}`);
    for (const q of level.fields || []) if (near(q.x0, q.x1)) why.push(`field ${q.x0}-${q.x1}`);
    for (const q of level.water || []) if (near(q.x0, q.x1)) why.push(`water ${q.x0}-${q.x1}`);
    for (const r of level.ground || []) if (digName(level, r.surface) && r.points && near(r.points[0][0], r.points.at(-1)[0])) why.push(`dig ground ${r.surface}`);
    for (const q of level.zones || []) if (digName(level, q.surface) && near(q.x0 ?? -1e9, q.x1 ?? 1e9)) why.push(`dig zone ${q.surface}`);
    for (const p of level.polygons || []) { const xs = p.points.map(q => q[0]); if (near(Math.min(...xs), Math.max(...xs))) why.push('rock polygon'); }
    out.push({ x, ok: !why.length, why, slope });
  }
  return out;
}

//   props     [{x, layer, kind, s?, flip?}]  hand-placed decorative scenery (visual only: no physics, ever)
//   propFill  [{x0, x1, layer, kinds[], density, seed}]  deterministic fill: density ~ props per metre, scaled by kind size
//   propClear [{x0, x1, layers[]}]  no propFill items there for the listed layers (hand-placed props are kept)
//   scenery.auto false  turns the renderer's generated flora off for the level (default true)
//   layers: far (beyond the far trail edge, any size) | edgeFar / edgeNear (just outside each lane on the berm, height <= the
//   smallest rig's wheel radius) | near (in front of the near lane, sparse; fades to 30 % over the truck)
import { rng } from './rough.js';
import { EDGE_TYPES } from './trail.js';
export const PROP_LAYERS = ['far', 'edgeFar', 'edgeNear', 'near'];
/** Prop kinds: drawn height (m at s = 1) and fill footprint (m of trail per item at density 1). */
export const PROP_KINDS = {
  pine: { h: 3.0, size: 2.2, minH: 0.9 }, bush: { h: 0.65, size: 1.2 }, fern: { h: 0.8, size: 0.8 }, grass: { h: 0.5, size: 0.5 },
  rock_s: { h: 0.18, size: 0.45 }, rock_m: { h: 0.4, size: 0.8 }, rock_l: { h: 0.85, size: 1.5 },
  log: { h: 0.42, size: 1.8 }, stump: { h: 0.45, size: 0.8 }, branch: { h: 0.12, size: 0.9 },
};
/** Smallest stock rig wheel radius (crawler01 Grandpa's Goat, 0.46 m): edge-layer props are scaled down to stay under it. */
export const EDGE_MAX_H = 0.46;

/** Every prop of a level, placed + sorted by x: [{x, layer, kind, s, flip, seed, fill}] (deterministic, no Math.random). */
export function buildProps(level) {
  const out = [], clear = level.propClear || [];
  const fit = p => {
    const K = PROP_KINDS[p.kind];
    if (!K || !PROP_LAYERS.includes(p.layer) || !Number.isFinite(p.x)) return null;
    let s = Number.isFinite(+p.s) && +p.s > 0 ? +p.s : 1;
    if (p.layer === 'edgeFar' || p.layer === 'edgeNear') {
      if ((K.minH || 0) > EDGE_MAX_H) return null;                   // a pine can't be shrunk under a wheel radius: not on the berms
      if (K.h * s > EDGE_MAX_H) s = EDGE_MAX_H / K.h;
    }
    return s;
  };
  (level.props || []).forEach((p, i) => { const s = fit(p); if (s != null) out.push({ x: +p.x, layer: p.layer, kind: p.kind, s, flip: !!p.flip, seed: i * 7.31 + 0.5, fill: false }); });
  (level.propFill || []).forEach((f, fi) => {
    const kinds = (f.kinds || []).filter(k => PROP_KINDS[k]), d = +f.density;
    if (!kinds.length || !(d > 0) || !(f.x1 > f.x0) || !PROP_LAYERS.includes(f.layer)) return;
    const R = rng(((f.seed | 0) * 2654435761 + fi * 40503 + 7) >>> 0);
    for (let x = f.x0 + R() * 0.5; x < f.x1;) {
      const kind = kinds[Math.floor(R() * kinds.length)], K = PROP_KINDS[kind];
      const sv = 0.75 + 0.5 * R(), flip = R() < 0.5, seed = R() * 100;
      const blocked = clear.some(c => x >= c.x0 && x <= c.x1 && (!c.layers || c.layers.includes(f.layer)));
      if (!blocked) { const s = fit({ x, layer: f.layer, kind, s: sv }); if (s != null) out.push({ x, layer: f.layer, kind, s, flip, seed, fill: true }); }
      x += K.size * sv / d * (0.55 + 0.9 * R());
    }
  });
  return out.sort((a, b) => a.x - b.x);
}

//   edges     [{x0, x1, side near|far|both (both), type lip|shoulder|barrier|cliff}]  trail edge profile + hold (trail.js, TUNING.edges)
//   signs [{x, layer edgeFar | far, icon, key?}]  in-world signposts (visual only; separate from the STAGE n `stages` posts):
//   wooden post + board, icon from the paintIcon set (engine/icons.js ICONS), optional text = strings/en.json[key] (engine/strings.js),
//   <= SIGN_TEXT_MAX uppercase characters. Literal `text` on a sign is not allowed (language pack).
export const SIGN_LAYERS = ['edgeFar', 'far'];
export const SIGN_TEXT_MAX = 12;
/** Content validator for level `signs`: [{x, ok, why[]}] (icons = the ICONS map; strings = the key -> text table, checked when given). */
export function checkSigns(level, icons, strings = null) {
  return (level.signs || []).map(g => {
    const why = [];
    if (!Number.isFinite(g.x)) why.push('x');
    if (!icons || !icons[g.icon]) why.push(`icon ${g.icon}`);
    if (g.text != null) why.push('literal text (use key)');
    if (g.key != null) {
      const t = strings ? strings[g.key] : undefined;
      if (typeof g.key !== 'string') why.push(`key ${g.key}`);
      else if (strings && typeof t !== 'string') why.push(`key ${g.key} missing`);
      else if (strings && (t.length > SIGN_TEXT_MAX || t !== t.toUpperCase())) why.push(`text ${t}`);
    }
    if (!SIGN_LAYERS.includes(g.layer)) why.push(`layer ${g.layer}`);
    return { x: g.x, ok: !why.length, why };
  });
}

/** Validator for level `edges`: [{x, ok, why}] per entry (x0 < x1, side near|far|both, type lip|shoulder|barrier|cliff). */
export function checkEdges(level) {
  return (level.edges || []).map(e => {
    const why = [];
    if (!(Number.isFinite(e.x0) && Number.isFinite(e.x1) && e.x1 > e.x0)) why.push('x0 < x1');
    if (e.side != null && !['near', 'far', 'both'].includes(e.side)) why.push(`side ${e.side}`);
    if (!EDGE_TYPES.includes(e.type)) why.push(`type ${e.type}`);
    return { x: e.x0, ok: !why.length, why };
  });
}

//   refuel  [{x0, x1, rate?}]  refuel zones: parked inside (< 0.1 m/s) with the engine off, the tank fills at `rate` tank/s
//           (TUNING.refuel.rate default); starting the engine stops it; the level timer pauses while filling (vehicle.refuelTime)
/** The refuel zone holding x, or null. */
export const refuelAt = (level, x) => (level.refuel || []).find(q => x >= q.x0 && x <= q.x1) || null;
/** Validator for level `refuel`: [{x, ok, why[]}] (x0 < x1, rate > 0 if given). */
export function checkRefuel(level) {
  return (level.refuel || []).map(q => {
    const why = [];
    if (!(Number.isFinite(q.x0) && Number.isFinite(q.x1) && q.x1 > q.x0)) why.push('x0 < x1');
    if (q.rate != null && !(q.rate > 0)) why.push(`rate ${q.rate}`);
    return { x: q.x0, ok: !why.length, why };
  });
}
/** Fuel score reference (tank fractions, hud scoreRun): the starting tank per FUEL_REF_M of trail (never below one tank). */
export const FUEL_REF_M = 245;
export const fuelRef = level => (level.tank ?? 1) * Math.max(1, ((level.finish?.x ?? 0) - (level.spawn?.x ?? 0)) / FUEL_REF_M);

//   routes  [{x0, x1, gear?, kmh?, risk?, note?}] or [{x, gear?, kmh?}]  per-x driving hints (content bots; risk / note are
//           data-only). A span applies over [x0, x1]; a point entry applies from its x to the next point entry. First match wins
//           (spans before points). gear: H | L+ | L | L- ; kmh: speed cap.
/** Route hint at x: {gear?, kmh?} or null. */
export function routeAt(level, x) {
  const R = level.routes || [];
  for (const r of R) if (r.x0 != null && x >= r.x0 && x <= r.x1 && (r.gear || r.kmh)) return r;
  let best = null;
  for (const r of R) if (r.x0 == null && Number.isFinite(r.x) && r.x <= x && (!best || r.x > best.x)) best = r;
  return best && (best.gear || best.kmh) ? best : null;
}

//   marks   [{x, z, kind dot | arrow | x | bar}]  paint marks on rock tops (visual only: trail blazes for the line)
export const MARK_KINDS = ['dot', 'arrow', 'x', 'bar'];
//   anchors[].kind  post (default) | tree: drawn as a trunk + canopy with a strap ring at the anchor y (2D + 2.5D)
//   tutorial true   tutorial level: content tests use the tutorial rules (tests.md)
