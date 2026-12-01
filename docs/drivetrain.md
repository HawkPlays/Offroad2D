# Drivetrain, fuel, hardcore rules (`engine/vehicle.js`)

All numbers live in `engine/tuning.js` `TUNING` (see physics-tuning.md) or the truck JSON (vehicles.md).

## Gears (`TUNING.gears`)
- Wheel torque = gear multiplier × the truck's own H torque: H 1, L+ 1.8, L 3, L- 5, R = L 3.
- × the truck's `drivetrain.torqueScale` on Low gears + R only (C01 1.467 → L = 4.4× H, Bogger 1.26, Buggy 0.92, Truggy 1.17, Fango 1.1).
- Per-WHEEL surface-speed cap vCap: H 55, L+ 15, L 10, L- 6.2, R 10 km/h (Low caps: same for every rig). DrivelineJoint `capW`: the fastest driven wheel ≤ vCap/r; an unloaded open-diff wheel flares to it, no further.
- Throttle ramp L- 0.6 … H 0.12 s, release instant. Glue passes the raw pedal.
- Engine braking `brakeG` × weight at the wheels: 0.25/0.18/0.10/0.04 g; dead engine ×3. With gas the governor also holds back past the ceiling.
- Static holds (`TUNING.stiction`, near-zero speed, below `vStatic` 0.15 m/s tread, smoothstep): stopped on a slope it stays put (test 'slope hold': all rigs, 10/20/30°, ≤ 2 cm in 10 s).
  - In gear off the gas: gear `staticG` (L- 1.0 / L 0.8 / L+ 0.6 / H 0.55 / R 0.8 g × weight at the wheels) on the driven wheels' joint motors (engine on or off; N none; off while the winch reels in: a driver winches with the drivetrain free). Overpowered, the wheels turn past vStatic and it fades to `brakeG`.
  - Brakes: a braked wheel near standstill holds up to brake × `brakeK` 2 × tyre μ × load × r (tyre grip is the limit, not the brake torque; dynamic braking unchanged above vStatic).
  - Why the motors, not the DrivelineJoint: its velocity target left a steady 1-2 cm/s solver creep (wheels + tyre patches); the wheel-joint motors (like the brakes) hold exactly.
  - Cross-slope: z moves only as vx·tan(yaw), so a held truck never drifts sideways (test 'cross-slope hold').
- L- descent governor (hill-descent control, gear key `holdG` 0.6 g, L- only): a separate hold-back budget on the diff carrier (mean driven shaft, `DrivelineJoint.holdW`), not per wheel (per-wheel braking through an open diff spins one wheel backward). Gas on: holds the pedal's ceiling. Gas off: `brakeG` brakes toward a stop (stops on grades up to ~14°); steeper, the governor catches at vCap. Running engine in gear only.
- Why: `brakeG` 0.25 g alone holds only to asin 0.25 ≈ 14.5°; L01's first downhill (x 66–71, rock) is 21.8° (needs ~0.37 g). Every rig, 2WD/4WD, gas on/off holds ~5–6.2 km/h to 22° on rock; 2WD on 24° rock is rear-grip limited.
- rpm mapping (`_ratio`): Low gears/R redline AT the cap (L+ 15, L 10, L- 6.2 km/h, every rig; R = L's): full gas on the flat reaches the rev limiter at the range's top speed (test 'drivetrain defaults'). H = max(highRatio, redline at 55 km/h). C01/Bogger top out at 43/40 km/h in H.
- Per-truck `drivetrain.ranges {L+|L|L-: {torque, brake}}` = MULTIPLIERS on the stock gear entry (no `speed`: caps + rpm map are the same for every rig) (`gearsFor()` → `vehicle.gears`; missing key = stock; H/R/N unchanged; R keeps L's ratio; stacks with `torqueScale`).
- Old per-truck `lowMult/lowSpeed/lowBrake/engineBrake` + `RANGE_CFG` are no longer used.
- Low pedal = rpm request: ceiling = idle + (redline − idle)·gas^`LOW_PEDAL` 0.6 (full pedal = redline = the cap). R the same at 10 km/h.
- H lug (`TUNING.lug`): < 15 km/h torque ×0.4 (back to 1 by 17), + sputter slots on climbs > 15° (`sputter` state → misfire sound/pops).

## Shifting (`TUNING.shift`, `_shiftRule`)
- L-/L/L+ swap any time at any speed.
- H ↔ L: ≤ 8 km/h AND gas ≤ 0.05. Into/out of R: ≤ 3.5 km/h.
- H-gate `controls.gate` (`GATES` H L+ L L- N R). N instant, N back to its slot instant. N = `neutral`: no drive, no engine braking, free revs.
- A request outside its gate waits as `pendingRange` (HUD pulses) at ANY speed and commits once allowed. Never refused: a refuse-above-1.5× rule ('shift-blocked') was a regression. Test 'H-gate'.
- Legacy `controls.range` (bots/tests/showroom): same gates, also pends. Tests: `shiftTo(car, r)` = lift-shift.
- `hud.shiftBlocked` / `audio.shift('blocked')` handlers still exist; the vehicle no longer emits `shift-blocked`.

## 4WD and lockers
- 4WD (`TUNING.fourWD`, centre locks with it, no C control): engages up to 72 km/h unless a wheel spins > 6 m/s in the air (`fourWDPending`, HUD LED blinks). Hard-ground drag +5 %, fuel ×1.12, rack ×0.85 + HUD steerLoad +0.2. Traction gain is emergent.
- Lockers (`TUNING.locks`): F only with 4WD engaged (HUD front greyed `.no4`). E-locker auto-out > 20 km/h, back < 18 (`lockAuto`, HUD `.auto` flash).
- `lock-engage` event → renderer `lockKick()` 2 px/80 ms + `hud.lockEngaged()` + haptic commit. Clunk = audio on ENGAGED-state edges `fourWDOn/lockFOn/lockROn`.
- Hard ground only: yaw rate ×0.85 F / 0.9 R / 0.7 F+R (`_yawMul`) + rolling drag +8 % per lock.

## Fuel
- `hc.fuel` 1→0 (`DEFAULT_FUEL`, per truck `fuel {}`).
- burn/s = (idle + rev·`revFuel`·(rpm/redline)²·thr + spin·min(slip/spinRef,1)·thr) / `fuel.tank`. Gear `revFuel` 0.5 in L-/L/L+/R (they redline at the cap, so a crawl runs high revs), 1 in H/N. Planned crawl: 16–36 % per level (Buggy most).
- Tank evens out per-truck burn: C01 1.1, Buggy 0.6, Truggy 0.75, Fango 0.8 (C01 / Fango keep the content crawl ≤ 45 % with L capped at 10 km/h).
- Every level starts full (no level `tank`, no jerry cans in content; `cans` support kept in code).
- Spin term ×0.35 while the winch reels in.
- 0 → `dry` (power 0, `out-of-fuel`). Recover keeps fuel, reset refills.

## Hardcore rules (always on; per truck `hardcore {}` = keys of `DEFAULT_HARDCORE`)
- Bind: a locked diff on gripping rock (`bindMu`) at high throttle/speed builds axle stress → 1 snaps the shaft (`axle-snap`). No bind load while the L- descent governor holds back (gas held on a governed descent: delivered torque against the drive ≥ half the engine-brake torque).
- 4WD centre bind heats the transfer case → 2WD until cool.
- Redline > 70 % gas heats the engine → limp (low ranges ×`engineLowGain` 0.25). Overheat steam rises off the bonnet.
- Torque converter (4H): tread < `bogSpeed` under > 25 % gas → bog: rpm = `tcStallRpm`, wheel torque ≤ grade-holding torque of `bogAngle`° (×(1+`tcRollback`) rolling back), k² blend to full 4H at `lockSpeed`. Bog heats `transTemp` (×`transSteepGain` > `transSteepDeg`); at 1 4H drive = 0 until < `transRecover`.
- Lug meter `hc.lug` → `stall` {cause}: Low back-driven > `stallBack` (`lug`), Low brake+gas > 50 % (`brake`: Low out-pulls brakes), 4H transHot floored in a bog (`trans`), dry (`fuel`). GAS never restarts, only the key.

## Ignition
- Engine OFF on spawn/`reset()` (`hc.off`). Key = `controls.ignition` counter change / `ignition()` → crank `crankTime` 0.9 s → run (`start`/`restart`; dry → `no-start`). Running → `shutdown`.
- Hard starts are MANUAL: bad = max(body, 0.8·engine heat, hot) ≥ 0.15 → the first key turn rolls `hc.startFails` 1..`crankFails` 2 failing turns. Each: crankTime + `crankFailTime` 0.75 s, one `crank-cough`, then `no-start` {cause 'stumble'}, no toast.
- Any failed turn sets `hc.noStart` → HUD KEY red until the next turn. Overheated: a catching turn may still not fire (≤ `hotNoStart`, cause 'hot').
- Deterministic per key turn (`_crankN`). `startEngine()` = instant (tests/bots/respawn).

## Damage
- Closing speed `rec.vn`: chassis > `bodyHit`, wheel across axis > `wheelHit` / along > `dropHit`, roof landing.
- CRASH stalls a running engine (stall {cause 'impact'}, damage event `stalled`): chassis slam ≥ `crashBody` 3.6 m/s or a tyre head-on into a near-vertical face (|n·chassis up| < 0.5) ≥ `crashWheel` 3.8 m/s. Ramps, lips, landings never. Test 'crash stall + reverse'; rollover fixtures set both to Infinity.
- Body damage cuts power, misfires (> `misfireFrom`).
- Shock damage softens/sags the corner, loses ≤ `shockDampingLoss` 0.55 damping (0.9 made worn trucks porpoise/shake), slow smooth `shockFlutter` 0.12, bottoms early.
- HUD DMG bar = permanent damage only (body, worst shock, snapped axle; axle stress hidden).

## Brake dive (`DIVE`, per truck `dive {}`, `_brakeDive` in `_preStep`)
- H range, brake > 5 %, ≥ 3 tyres down: extra nose-down chassis torque = `gain` 0.75 × mass × low-passed decel (≤ `max` 9) × COM height × smoothstep(`v0` 2 → `v1` 11 m/s), eased.
- ~3° at 15 km/h → 5–6° from top speed (Buggy 8.8°); stopping distance unchanged. Tyre load transfer alone felt too light.
- Acceleration squat = drive reaction only (kept small).

## Vehicle API
- `Vehicle(phys, cfg, spawn{x,y,angle?,z?})`.
- `controls {throttle, brake, reverse, fourWD, lockF, lockR, range, gate, winch, steer, ignition}`.
- `ignition() startEngine() engineRunning() range() gearKey() pendingRange gearScale(range) resetControls() reset(x?,y?,angle?,z?) recover(lift?, heal?) checkpointState() respawn(snap, x)`.
- `getState()`: x, y, angle, z, yaw, vz, steer, speed, rpm, gear, range (committed), pendingRange, roll offEdge fell falling edgeGap, bodyRoll, pitchDyn, wade, fuel, wheels[4] {…, z, lz, dx, hx/hy hub pinned on its suspension axis, steer, damage, bite, lam}, winch, `hardcore {axleStress, axleBroken, xferHeat/Hot, transTemp/Hot, bog, engineHeat/Hot, stalled, cranking, engineOff, lugStall, misfire, body, shock[4], power, fuel, dry, water}`.
- Read-only fields: `engineTorqueMax`, `idleRpm`, `weightN`.
- `getShape()` (+halfTrack, tyreWidth).
