# Save module, run rules, input actions

## `engine/save.js` (no DOM)
- ONE blob `o2d.save` = `{version (SAVE_VERSION 1), profile ('p-…' id), levels, unlocks, stats, settings}` behind an adapter `{get, set, remove}` (`localAdapter()` now, `memoryAdapter()` in tests, cloud later). `migrate(raw)` brings any object to the current version (one `if (v < n)` per step; a NEWER version is never rewritten). Corrupt or blocked storage = a fresh save, never throws.
- `levels[id]` = `{bits {vehicleId | '*': 0..7}, time (best s), timeVehicle, burned (LOWEST tank fraction burned), damage (LOWEST overallDamage), score (best 1000-pt, record only), kitUses (lifetime), runs}`. Star bits: 1 finish, 2 fuel target, 4 under par; per truck, unioned over runs; `'*'` = an old best with no truck (counts for every truck).
- `unlocks {levelId: true}` (completed control-lock levels), `stats {counter: n}` (achievements later: runs, finishes, respawns, tows, towFees, kitUses), `settings {key: string}` (o2d.cam / ui / gfx2 / vehicle / level; the glue `store` is this map).
- API: `new Save(adapter?, {idGen})`, `record(levelId, run)` → `{isNew, prev, bits}`, `level(id)`, `stars(id, vehicle)`, `bits`, `bests()` (menu view `{id: {time, vehicle, score, stars {vehicleId: n}}}`), `addKitUse`, `bump(k, n)` / `stat(k)`, `unlock` / `unlocked`, `setting` / `setSetting`, `flush()`.
- Legacy v0 keys `o2d.bests` (score → bits: 850 = 3, 650 = 2, else 1), `o2d.unlocksDone`, `o2d.cam / ui / gfx2 / vehicle / level` are imported once, then removed after the new blob reads back (`o2d.gfx` is dropped). Test `save:`.

## `engine/runrules.js` (no DOM; numbers in `TUNING.run`)
- Stars = 3 own goals (`runGoals`): finish (always), fuel (burned ≤ `fuelTarget(level)` = level `fuelTarget` or `fuelTargetK` 0.3 × `fuelRef`; a dry tank never), under par (time ≤ `parOf(level)`; a tow voids it). The 1000-pt `scoreRun` stays on the FINISH panel as a record only.
- `RunRules(level, car, {getExtra})` one per run (glue `start()`): checkpoint snapshots (`update(x)`; each = `car.checkpointState()` + `getExtra()` = control locks), then:
  - `useKit()`: RESET tap = `car.recover(0.9, heal 0.6)` + `car.park()` (N, engine off, held), refused when `wrecked()` (body ≥ `wreck` 0.95), `kitMax` 2 uses per run in `kitLeft` (NOT in the snapshot: respawns never refill it); 0 left = does nothing, icon dimmed, count on the icon (`hud.setKits`). A snapped shaft stays (respawn mends it). The old 120 s recharge is gone.
  - `respawn()`: hold RESET on any level → last checkpoint (else spawn) + drivable floor; timer keeps running. A level without checkpoints: hold = `start()` (full restart).
  - `tow()`: hold TOW (only shown with a next checkpoint: `canTow()`) → next checkpoint with the floor, counts as passed, `towed` voids par, `towFee(dist)` = min(`cap`, `perM` × dist) = 0 now (stats `towFees`).
- Tyre pressure (tyres.md "Air") is not in the snapshot: a respawn and a tow keep it (and the HUD request); only `start()` / `car.reset()` go back to road.
- Drivable floor (`Vehicle.respawn(s, x, floor)` → `applyDriveFloor`): snapped shafts mended, shaft stress / engine / transfer / trans heat + misfire cleared, body + shocks capped at `floor.damage` 0.3 (0.5 stalled level03 / Jeep at x 219), fuel raised (never lowered) to `fuelFloor(level, x, rigTank)` = distance to the next refuel zone or the finish × `burn100` 9 %/100 m (level-lint `fuel.plan`) / rig tank + `reserve` 10 %. The engine starts.
- No manifest level has `checkpoints` yet: only `dev_prep` does. Soft-lock test starts at the spawn + every checkpoint.

## `engine/actions.js` (input action layer, no DOM)
- Buttons / keys → NAMED ACTIONS; game code subscribes (`hud.actions.on('kit' | 'restart' | 'tow', fn)`), never to a button. `CONTROLS` = physical controls: `reset` tap → `kit`, hold 800 ms → `restart`; `tow` hold 1200 ms → `tow` (no tap action); `air` tap → `air` (next tyre-pressure preset, tyres.md). `press(id)` / `release(id)`, `fire(name)`, `key(code, shift, down)` with `KEYS` (R kit, Shift+R restart, T hold tow, P air). Timer injectable (tests).
- `ANALOG` lists the continuous actions still in `hud.state` (gas, brake, steer, shift, winch, 4WD, lockers, ignition): a gamepad / layout preset binds those later. NEW momentary HUD actions go through this layer.
