// Input action layer (no DOM): physical inputs (touch buttons, keys, later gamepad / layout presets) -> NAMED ACTIONS.
// Game code subscribes to names (`on('kit', fn)`), never to a button or a key. A control is a physical thing that can be pressed
// (`press(id)` / `release(id)`); CONTROLS maps it to the action fired on a tap and / or on a hold:
//   reset  tap -> kit (field repair), hold 800 ms -> restart (checkpoint respawn)
//   tow    hold 1200 ms -> tow (nothing on a tap)
//   air    tap -> air (next tyre-pressure preset: road -> trail -> crawl -> road)
// `fire(name)` triggers an action directly (a key that means "now"). KEYS = default keyboard map (control or action per key).
// Analog / continuous actions (gas, brake, steer, shift, winch, lockers) still live in hud.state, listed in ANALOG so a gamepad
// preset can bind them; new momentary HUD actions go through this layer.
export const ACTIONS = ['kit', 'restart', 'tow', 'air'];
export const ANALOG = ['gas', 'brake', 'steer', 'shift', 'winch', 'fourWD', 'lockF', 'lockR', 'ignition'];
export const CONTROLS = {
  reset: { tap: 'kit', hold: 'restart', ms: 800 },
  tow: { hold: 'tow', ms: 1200 },
  air: { tap: 'air' },
};
export const KEYS = { KeyR: { fire: 'kit' }, 'Shift+KeyR': { fire: 'restart' }, KeyT: { control: 'tow' }, KeyP: { fire: 'air' } };

/** @param opt { controls, timer { set(fn, ms) -> handle, clear(handle) } (tests inject a fake clock) } */
export function createActions(opt = {}) {
  const controls = opt.controls || CONTROLS, timer = opt.timer || { set: (f, ms) => setTimeout(f, ms), clear: h => clearTimeout(h) };
  const subs = new Map(), held = new Map();
  const emit = (name, phase = 'fire') => { for (const fn of subs.get(name) || []) fn({ name, phase }); };
  return {
    /** Subscribe to an action; returns an unsubscribe function. */
    on(name, fn) { if (!subs.has(name)) subs.set(name, new Set()); subs.get(name).add(fn); return () => subs.get(name).delete(fn); },
    fire(name) { emit(name); },
    /** A control goes down: starts its hold timer (if it has a hold action). Returns false when the control is unknown / already down. */
    press(id) {
      const c = controls[id]; if (!c || held.has(id)) return false;
      const h = { fired: false, t: c.hold ? timer.set(() => { h.fired = true; emit(c.hold, 'hold'); }, c.ms) : null };
      held.set(id, h); return true;
    },
    /** The control goes up: a tap action fires if the hold did not. Returns 'tap' | 'hold' | null. */
    release(id) {
      const c = controls[id], h = held.get(id); if (!c || !h) return null;
      held.delete(id); if (h.t != null) timer.clear(h.t);
      if (h.fired) return 'hold';
      if (c.tap) { emit(c.tap, 'tap'); return 'tap'; }
      return null;
    },
    isDown: id => held.has(id),
    /** Key code (+ 'Shift+' prefix) -> the KEYS entry, or null. keydown: control press / action fire; keyup: control release. */
    key(code, shift, down) {
      const k = KEYS[(shift ? 'Shift+' : '') + code] || KEYS[code]; if (!k) return false;
      if (k.control) { if (down) this.press(k.control); else this.release(k.control); } else if (down) this.fire(k.fire);
      return true;
    },
  };
}
