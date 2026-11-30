// engine/levelx.js — level-system extensions (spec-00): pure data helpers, no DOM, no planck. Shared by the glue (index.html),
// the HUD wiring and the node tests / bots. Every level key here is optional: a level without it behaves exactly as before.
//
//   controls  { locked: [id...], unlocks: [{x, ctrl: id | [id...]}] }   per-level control locks, unlocked by truck x
//             ids: 4wd lockR lockF winch L- L L+ (H, N, R can never be locked). No key = everything unlocked.

/** Lockable control ids (level `controls`). H / N / R are never lockable. */
export const LOCKABLE = ['4wd', 'lockR', 'lockF', 'winch', 'L-', 'L', 'L+'];
/** Lockable ids that are H-gate slots (the HUD shifter dims them, the knob can't enter them). */
export const GATE_LOCKS = ['L-', 'L', 'L+'];

const arr = v => (v == null ? [] : Array.isArray(v) ? v : [v]);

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
    for (const q of level.water || []) if (near(q.x0, q.x1)) why.push(`water ${q.x0}-${q.x1}`);
    for (const r of level.ground || []) if (digName(level, r.surface) && r.points && near(r.points[0][0], r.points.at(-1)[0])) why.push(`dig ground ${r.surface}`);
    for (const q of level.zones || []) if (digName(level, q.surface) && near(q.x0 ?? -1e9, q.x1 ?? 1e9)) why.push(`dig zone ${q.surface}`);
    for (const p of level.polygons || []) { const xs = p.points.map(q => q[0]); if (near(Math.min(...xs), Math.max(...xs))) why.push('rock polygon'); }
    out.push({ x, ok: !why.length, why, slope });
  }
  return out;
}
