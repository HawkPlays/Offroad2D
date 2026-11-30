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
