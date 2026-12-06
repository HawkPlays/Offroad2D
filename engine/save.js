// Save module (no DOM): ONE versioned blob behind a storage adapter (localStorage now, cloud later).
//   { version, profile, levels: {id: record}, unlocks: {id: true}, stats: {counter: n}, settings: {key: string} }
//   record = { bits: {vehicleId | '*': 0..7 star bits}, time, timeVehicle, burned, damage, score, kitUses, runs }
//   star bits: 1 finish, 2 fuel target, 4 under par (runrules.js). Stars are per truck; '*' = a pre-v1 best with no truck.
//   time = best time (s); burned = LOWEST tank fraction burned; damage = LOWEST overall damage at the finish; score = best 1000-pt score (record only).
// Adapter = { get(key) -> string | null, set(key, string), remove(key) }. Corrupt / blocked storage = a fresh save (never throws).
// Legacy (v0) keys are imported once, then removed: o2d.bests, o2d.unlocksDone and the settings below.
export const SAVE_VERSION = 1;
export const SAVE_KEY = 'o2d.save';
export const LEGACY = { bests: 'o2d.bests', unlocks: 'o2d.unlocksDone', settings: ['o2d.cam', 'o2d.ui', 'o2d.gfx2', 'o2d.vehicle', 'o2d.level'], dead: ['o2d.gfx'] };

export const memoryAdapter = (init = {}) => { const m = new Map(Object.entries(init)); return { get: k => m.has(k) ? m.get(k) : null, set: (k, v) => { m.set(k, String(v)); }, remove: k => { m.delete(k); }, _m: m }; };
export function localAdapter(ls) {
  const L = () => { try { return ls || globalThis.localStorage; } catch (_) { return null; } };
  return { get(k) { try { return L().getItem(k); } catch (_) { return null; } }, set(k, v) { try { L().setItem(k, v); } catch (_) {} },
    remove(k) { try { L().removeItem(k); } catch (_) {} } };
}

export const starCount = bits => ((bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1));
const obj = o => o && typeof o === 'object' && !Array.isArray(o) ? o : {};
const num = v => typeof v === 'number' && isFinite(v) ? v : undefined;
const newId = () => { const a = new Uint32Array(2); try { globalThis.crypto.getRandomValues(a); } catch (_) { a[0] = Math.floor(Math.random() * 4294967296); a[1] = Math.floor(Math.random() * 4294967296); } return 'p-' + a[0].toString(36) + a[1].toString(36); };
/** Old 1-3 star count -> bits (old stars came from one score: 1 finish, 2 + fuel/condition, 3 + time). */
const barsToBits = n => n >= 3 ? 7 : n === 2 ? 3 : 1;
const legacyStars = score => score >= 850 ? 3 : score >= 650 ? 2 : 1;

/** Bring any saved object (or null / junk) to SAVE_VERSION. Pure: returns a new object. Every version step is one `if (v < n)`. */
export function migrate(raw, idGen = newId) {
  const d = obj(raw), out = { version: SAVE_VERSION, profile: typeof d.profile === 'string' && d.profile ? d.profile : idGen(),
    levels: {}, unlocks: {}, stats: {}, settings: {} };
  const v = num(d.version) ?? 0;
  if (v > SAVE_VERSION) return { ...d, version: v, _future: true };            // a newer build wrote it: never downgrade-rewrite
  // v1 is the first versioned shape; v0 = no / empty object (legacy keys are folded in by importLegacy)
  for (const [id, r] of Object.entries(obj(d.levels))) {
    const o = { bits: {}, kitUses: Math.max(0, num(r?.kitUses) || 0), runs: Math.max(0, num(r?.runs) || 0) };
    for (const [veh, b] of Object.entries(obj(r?.bits))) if (num(b) != null) o.bits[veh] = b & 7;
    for (const k of ['time', 'burned', 'damage', 'score']) if (num(r?.[k]) != null) o[k] = r[k];
    if (typeof r?.timeVehicle === 'string') o.timeVehicle = r.timeVehicle;
    out.levels[id] = o;
  }
  for (const [id, b] of Object.entries(obj(d.unlocks))) if (b) out.unlocks[id] = true;
  for (const [k, n] of Object.entries(obj(d.stats))) if (num(n) != null) out.stats[k] = n;
  for (const [k, s] of Object.entries(obj(d.settings))) if (typeof s === 'string') out.settings[k] = s;
  return out;
}

export class Save {
  /** @param adapter storage adapter (default: localStorage). @param opt { idGen } */
  constructor(adapter = localAdapter(), opt = {}) {
    this.adapter = adapter; this.idGen = opt.idGen || newId; this.data = migrate(null, this.idGen);
    this.load();
  }
  get profile() { return this.data.profile; }
  load() {
    let raw = null;
    try { raw = JSON.parse(this.adapter.get(SAVE_KEY) || 'null'); } catch (_) { raw = null; }
    this.data = migrate(raw, this.idGen);
    if (this._importLegacy()) this.flush();
    else if (!raw) this.flush();
    return this;
  }
  flush() { if (this.data._future) return false; try { this.adapter.set(SAVE_KEY, JSON.stringify(this.data)); return true; } catch (_) { return false; } }

  // pre-v1 localStorage keys -> this blob; the old keys are removed only after the new blob reads back
  _importLegacy() {
    const A = this.adapter, D = this.data, seen = [];
    const read = k => { let v = null; try { v = A.get(k); } catch (_) {} if (v != null) seen.push(k); return v; };
    const jb = read(LEGACY.bests), ju = read(LEGACY.unlocks);
    let bests = {}, unl = {};
    try { bests = obj(JSON.parse(jb || '{}')); } catch (_) {}
    try { unl = obj(JSON.parse(ju || '{}')); } catch (_) {}
    for (const [id, b] of Object.entries(bests)) {
      if (!b || typeof b !== 'object') continue;
      const r = this._rec(id);
      if (num(b.time) != null) { r.time = b.time; if (typeof b.vehicle === 'string') r.timeVehicle = b.vehicle; }
      if (num(b.score) != null) r.score = b.score;
      if (b.vs && typeof b.vs === 'object') for (const [veh, sc] of Object.entries(b.vs)) { if (num(sc) > 0) r.bits[veh] = (r.bits[veh] || 0) | barsToBits(legacyStars(sc)); }
      else if (num(b.time) != null) r.bits['*'] = barsToBits(num(b.score) != null ? legacyStars(b.score) : 1);
    }
    for (const [id, f] of Object.entries(unl)) if (f) D.unlocks[id] = true;
    for (const k of LEGACY.settings) { const v = read(k); if (v != null && D.settings[k] == null) D.settings[k] = v; }
    for (const k of LEGACY.dead) read(k);
    if (!seen.length) return false;
    if (!this.flush()) return false;
    const back = (() => { try { return JSON.parse(A.get(SAVE_KEY) || 'null'); } catch (_) { return null; } })();
    if (back && back.version === SAVE_VERSION) for (const k of seen) { try { A.remove(k); } catch (_) {} }
    return true;
  }

  _rec(id) { return (this.data.levels[id] ||= { bits: {}, kitUses: 0, runs: 0 }); }
  /** Record of a level (a fresh empty one when unplayed; not stored). */
  level(id) { return this.data.levels[id] || { bits: {}, kitUses: 0, runs: 0 }; }
  /** Star bits of a level for one truck ('*' = old pre-truck best, counts for every truck). */
  bits(id, vehicle) { const b = this.level(id).bits; return (b[vehicle] || 0) | (b['*'] || 0); }
  stars(id, vehicle) { return starCount(this.bits(id, vehicle)); }
  /** Record a finished run: { vehicle, vehicleName, time, burned, damage, score, bits, kitUses }. Keeps the BEST of each; returns { isNew (best time), prev (old best time | null), bits (new union) }. */
  record(id, run) {
    const r = this._rec(id), prev = r.time ?? null, isNew = prev == null || run.time < prev;
    if (isNew) { r.time = run.time; r.timeVehicle = run.vehicleName || run.vehicle; }
    for (const [k, v] of [['burned', run.burned], ['damage', run.damage]]) if (num(v) != null && (r[k] == null || v < r[k])) r[k] = v;
    if (num(run.score) != null && run.score > (r.score || 0)) r.score = run.score;
    r.bits[run.vehicle] = (r.bits[run.vehicle] || 0) | (run.bits & 7);
    r.kitUses += Math.max(0, run.kitUses || 0); r.runs++;
    this.flush();
    return { isNew, prev, bits: r.bits[run.vehicle] };
  }
  addKitUse(id) { this._rec(id).kitUses++; this.bump('kitUses', 1, false); this.flush(); }
  /** Stats counter map (achievements later): bump('tows'), stat('tows'). */
  bump(k, n = 1, flush = true) { this.data.stats[k] = (this.data.stats[k] || 0) + n; if (flush) this.flush(); }
  stat(k) { return this.data.stats[k] || 0; }
  unlocked(id) { return !!this.data.unlocks[id]; }
  unlock(id) { if (!this.data.unlocks[id]) { this.data.unlocks[id] = true; this.flush(); } }
  setting(k) { return this.data.settings[k] ?? null; }
  setSetting(k, v) { this.data.settings[k] = String(v); this.flush(); }
  /** Menu view: { levelId: { time, vehicle (name), score, stars: {vehicleId | '*': count} } } (levels with a finished run only). */
  bests() {
    const o = {};
    for (const [id, r] of Object.entries(this.data.levels)) if (r.time != null) o[id] = { time: r.time, vehicle: r.timeVehicle, score: r.score, stars: Object.fromEntries(Object.entries(r.bits).map(([k, b]) => [k, starCount(b)])) };
    return o;
  }
}
