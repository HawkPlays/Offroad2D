// Run rules (no DOM): stars, field-repair kit (RESET tap), checkpoint respawn with the drivable floor, tow. The glue only
// reacts to the results (toasts, renderer, locks). All numbers: TUNING.run. Sim state is touched only through Vehicle methods
// (recover / respawn / checkpointState), so a run stays deterministic (same input + same action calls = same state).
import { TUNING } from './tuning.js';
import { fuelRef, refuelAt } from './levelx.js';

// ---- stars: 3 independent goals; bit 1 finish, 2 fuel target, 4 under par ----------------------------------------------
export const STAR = { finish: 1, fuel: 2, par: 4 };
/** Fuel star target: tank fractions BURNED (level `fuelTarget`, else TUNING.run.fuelTargetK x fuelRef). */
export const fuelTarget = level => level.fuelTarget ?? TUNING.run.fuelTargetK * fuelRef(level);
/** Par time (s, refuel stops excluded): level `par`, else trail length / 1.2 m/s. */
export const parOf = level => level.par ?? ((level.finish?.x ?? 0) - (level.spawn?.x ?? 0)) / 1.2;
/** Goals of a FINISHED run: { finish: true, fuel, par }. A tow voids par; a dry-tank run never meets the fuel goal. */
export function runGoals({ time, par, burned, target, towed = false, dry = false }) {
  return { finish: true, fuel: !dry && burned <= target, par: !towed && time <= par };
}
/** Past the finish line the player's driving input is cut: no gas, steering, winch or own brake; a gentle fixed brake
 *  (TUNING.run.finishBrake) rolls the truck to a stop. Mutates and returns the controls. */
export function finishControls(c, T = TUNING.run) {
  c.throttle = 0; c.steer = 0; c.winch = 0; c.brake = T.finishBrake;
  return c;
}
export const goalBits = g => (g.finish ? STAR.finish : 0) | (g.fuel ? STAR.fuel : 0) | (g.par ? STAR.par : 0);

// ---- drivable floor ---------------------------------------------------------------------------------------------------
/** Tank fraction needed to drive from x to the next refuel zone (a zone holding x = none) or the finish, plus the reserve. */
export function fuelFloor(level, x, rigTank = 1, F = TUNING.run.floor) {
  const stops = [(level.finish?.x ?? x), ...(level.refuel || []).filter(q => q.x1 > x).map(q => q.x0)];
  const stop = refuelAt(level, x) ? x : Math.min(...stops);
  return Math.min(1, Math.max(0, stop - x) / 100 * F.burn100 / (rigTank || 1) + F.reserve);
}
/** Tow fee hook: min(cap, perM x distance). Currency comes later: 0 with the shipped tuning. */
export const towFee = (dist, T = TUNING.run.tow) => Math.max(0, Math.min(T.cap, Math.round(T.perM * Math.max(0, dist))));

export class RunRules {
  /** @param level level JSON, @param car Vehicle, @param opt { getExtra() (glue state saved with each snapshot: control locks), tuning } */
  constructor(level, car, opt = {}) {
    this.level = level; this.car = car; this.T = opt.tuning || TUNING.run; this.getExtra = opt.getExtra || (() => null);
    this.cps = (level.checkpoints || []).filter(c => Number.isFinite(c.x)).map(c => ({ x: c.x })).sort((a, b) => a.x - b.x);
    this.cpIdx = -1;
    this.snap = { car: car.checkpointState(), extra: this.getExtra(), spawn: true };      // nothing passed yet: back to the spawn
    this.kitMax = this.T.kitMax; this.kitLeft = this.kitMax; this.kitUsed = 0;
    this.towed = false; this.tows = 0; this.fees = 0; this.respawns = 0;
  }
  _tank() { return (this.car.cfg.fuel || {}).tank ?? 1; }
  floorAt(x) { return { damage: this.T.floor.damage, fuel: fuelFloor(this.level, x, this._tank(), this.T.floor) }; }
  /** Call every frame with the truck's x: snapshots each newly passed checkpoint. Returns the indexes passed. */
  update(x) {
    const passed = [];
    while (this.cpIdx + 1 < this.cps.length && x >= this.cps[this.cpIdx + 1].x) { this.cpIdx++; this.snap = { car: this.car.checkpointState(), extra: this.getExtra(), cp: this.cpIdx }; passed.push(this.cpIdx); }
    return passed;
  }
  /** Too damaged to be put back on the road: no field repair, only a restart / respawn. */
  wrecked() { return this.car.hc.body >= this.T.wreck; }
  canKit() { return this.kitLeft > 0 && !this.wrecked(); }
  /** RESET tap: recover + field repair (heals TUNING.run.heal of body / shock / axle stress; a snapped shaft stays), then parked: engine off,
   *  held, in N (`neutral` false = the level locks the shifter: stays in gear). 0 left or wrecked = nothing happens. */
  useKit(neutral = true) {
    if (!this.canKit()) return false;
    this.kitLeft--; this.kitUsed++;
    this.car.recover(0.9, this.T.heal);
    this.car.park(neutral);
    return true;
  }
  /** Hold RESET: back to the last checkpoint (or the spawn) with its snapshot + the drivable floor. Kits and the timer are NOT restored. Returns the snapshot. */
  respawn() {
    const S = this.snap, x = S.spawn ? this.level.spawn.x : S.car.x;
    this.car.respawn(S.car, x, this.floorAt(x)); this.respawns++;
    return S;
  }
  canTow() { return this.cpIdx + 1 < this.cps.length; }
  /** Hold TOW: the truck (current damage, fuel, drive selection) to the NEXT checkpoint with the floor; that checkpoint counts as passed. Voids par. */
  tow() {
    if (!this.canTow()) return null;
    const from = this.car.chassis.getWorldCenter().x, to = this.cps[this.cpIdx + 1].x, fee = towFee(to - from, this.T.tow);
    this.car.respawn(this.car.checkpointState(), to, this.floorAt(to));
    this.cpIdx++; this.snap = { car: this.car.checkpointState(), extra: this.getExtra(), cp: this.cpIdx };
    this.towed = true; this.tows++; this.fees += fee;
    return { fee, from, to };
  }
}
