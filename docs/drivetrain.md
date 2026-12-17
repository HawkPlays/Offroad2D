# Drivetrain, fuel, hardcore rules (`engine/vehicle.js`)

All numbers live in `engine/tuning.js` `TUNING` (see physics-tuning.md) or the truck JSON (vehicles.md).

## Gears (`TUNING.gears`)
- Wheel torque = gear multiplier × the truck's own H torque: H 1, L+ 1.8, L 3, L- 5, R = L 3.
- × the truck's `drivetrain.torqueScale` on Low gears + R only (C01 1.467 → L = 4.4× H, Bogger 1.26, Buggy 0.92, Truggy 1.17, Fango 1.1).
- Per-WHEEL surface-speed cap vCap: H 55, L+ 15, L 10, L- 6.2, R 10 km/h (Low caps: same for every rig). DrivelineJoint `capW`: the fastest driven wheel ≤ vCap/r; an unloaded open-diff wheel flares to it, no further.
- Throttle ramp L- 0.6 … H 0.12 s, release instant. Glue passes the raw pedal.
- Engine braking, gas-off holds, static holds (stiction): see `holds-braking.md`.
- rpm mapping (`_ratio`): Low gears/R redline AT the cap (stock L+ 15, L 10, L- 6.2 km/h × the rig's `ranges.speed`; R = L's): full gas on the flat reaches the rev limiter at the range's top speed (test 'drivetrain defaults'). H = max(highRatio, redline at 55 km/h). C01/Bogger top out at 43/40 km/h in H.
- Per-truck `drivetrain.ranges {L+|L|L-: {speed, torque, brake}}` = MULTIPLIERS on the stock gear entry (`speed` scales the cap `vCapKmh` and so the rpm map: Jeep L- ~4.7, Charger L- ~9.4 km/h) (`gearsFor()` → `vehicle.gears`; missing key = stock; H/R/N unchanged; R keeps L's ratio; stacks with `torqueScale`).
- Old per-truck `lowMult/lowSpeed/lowBrake/engineBrake` + `RANGE_CFG` are no longer used.
- Model 7 trucks (rigs.md): one ratio per gear from `drivetrain.caps` (torque = engine × ratio × efficiency), the engine's inertia on the shaft in Low / R, crank drag × ratio as the engine braking, limited-slip diffs. Everything in this file about `torqueScale` / `ranges` / `engDrag` in Low describes the old model.
- Crank (`freeRev`, sim): free (N / snapped shafts) d rpm/dt = net torque / `engine.inertia` (kg·m², flywheel + crank); drag = `friction` N·m + `compression` N·m × rpm share (throttle shut). Fall top → idle: Jeep 1200 rpm/s, Bogger 1800, Truggy 2500, Buggy 3500, Fango 5000; rise 6300 … 17600, same order (test 'engine inertia'). In gear the rpm follows the wheels' shaft; a spinning (loose) tyre in Low / R winds down with the engine (`TUNING.flywheel`, `tyres.md` Spin-down). `engine.tipIn` s = lag of an opening throttle, any gear (Jeep 0.1, others none): 0.27 m less in a 1 s L+ launch.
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
- burn/s = (idle + rev·`revFuel`·(rpm/redline)²·thr + spin·min(slip/spinRef,1)·thr) / `fuel.tank`. Gear `revFuel` 0.5 in L-/L/L+/R (they redline at the cap, so a crawl runs high revs), 1 in H/N. Planned crawl: 16–36 % per level (Buggy most). Idle term 0 off the gas above 1.05 × idle rpm (overrun fuel cut).
- Tank evens out per-truck burn: C01 1.1, Buggy 0.6, Truggy 0.75, Fango 0.8 (C01 / Fango keep the content crawl ≤ 45 % with L capped at 10 km/h).
- Every level starts full (no level `tank`; jerry cans are gone, refuel zones replace them).
- Spin term ×0.35 while the winch reels in.
- 0 → `dry` (power 0, `out-of-fuel`). Recover keeps fuel, reset refills.
- Per-run ledger (never reset by reset / repair; a new run = a new Vehicle): `fuelUsed` (engine burn), `fuelAdded` (refuel zones), `refuelTime` (s filling), `refuelling`; also in `getState()`. Refuel zones: `_refuel` (level-format.md `refuel`), events `refuel-start` / `refuel-full`.

## Hardcore rules (always on; per truck `hardcore {}` = keys of `DEFAULT_HARDCORE`)
- Bind: a locked diff on gripping rock (`bindMu`) at high throttle/speed builds axle stress → 1 snaps the shaft (`axle-snap`). No bind load while L- engine drag holds back (gas held on a descent: delivered torque against the drive ≥ half the engine-drag torque).
- 4WD centre bind heats the transfer case → 2WD until cool.
- Engine heat / s = `engineGain` 0.13 × (1 + 0.5 body) × load × rpm share − (`engineFan` 0.052 × (0.5 + 0.5 rpm share) + `engineAir` 0.004 × m/s). Load = torque share × min(1, 0.4 + 0.6 × wheelspin share + 0.3 × climb / 25°). Floored 2WD wheelspin climb in L: limp in ~30–50 s when stuck (longer while it still climbs); careful crawl and H cruising / flat out: cold. At 1 → limp until < `engineRecover`. Overheat steam rises off the bonnet. Test 'engine heat'. Limp power (`enginePowerHot` 0.4) fades in / out over `limpTau` 1.2 s and misfire slots sag the pull over `misfireTau` 0.15 s (half as deep while hot): hard on / off steps climbed in shoves. Loose ground: spinning tyres keep 75 % of their grip, so a truck stuck mid-climb at full gas gets going at ~30-45 %. Test 'overheated climb'.
- Torque converter (4H): tread < `bogSpeed` under > 25 % gas → bog: rpm = `tcStallRpm`, wheel torque ≤ grade-holding torque of `bogAngle`° (×(1+`tcRollback`) rolling back), k² blend to full 4H at `lockSpeed`. Bog heats `transTemp` (×`transSteepGain` > `transSteepDeg`); at 1 4H drive = 0 until < `transRecover`.
- Lug meter `hc.lug` → `stall` {cause}: Low / R back-driven against the gear's own direction > `stallBack` (`lug`; R rolling backward never lugs, gas or not, test 'ignition'), Low brake+gas > 50 % (`brake`: Low out-pulls brakes), 4H transHot floored in a bog (`trans`), dry (`fuel`). GAS never restarts, only the key.

## Winch (`physics.js` `Winch`, truck `winch {}`)
- Rope path (physics `Winch.path`, `PhysicsWorld.ropeTop`; shared `trail.js ropeHull`, `TUNING.rope`): the drawn rope's taut hull over the ground / edge / logs / polygons on the straight plan-view line (truck z -> `ropeRowZ`). Rope length = path length (attach sets it); the pull on the truck runs along the path's segment at the mount (up over a crest / log / boulder), on an anchor body along its own end segment. Test 'winch rope bends'.
- Pull `maxPull` (stall), reel `reelSpeed` × (1 − tension/maxPull), `maxLength` (no hook-up beyond), `breakTension`. Jeep 30 kN / 0.4 m/s; every rig ×1.25 of its old pull, reel ×0.45 (Bogger 45, Buggy 25, Truggy 27.5, Fango 33.75 kN).
- Slack take-up (`TUNING.winchSlack`): no load → reel ×3, easing to the loaded speed over the last 0.5 m of slack and as tension builds (no shock). Re-attaching to the same anchor keeps the paid-out line.
- Rope angle (`_winchAngle`): `pullK` = cos(rope angle off the heading, plan view: anchor at `ropeEndZ` (= `ropeRowZ` + `TUNING.rope.ring` 0.3: the anchor's ring, end of the drawn + physics rope), vs the bumper's z; the offset's share of the angle is capped at 25° within ~5.5 m, else the taut rope pins an arrived truck) → the motor stalls at maxPull × pullK. A bad angle is slow, never a snap.
- Only shock loading snaps the rope (tension > `breakTension`, event `winch-break`): e.g. driving ahead of the line makes slack, then a jerk. Gas and angle never snap it.
- Test 'winch wall': 55° × 1.8 m wall, Jeep rope-only ~48 s with the anchor 7 m past the crest (~41 s at 10 m; near its stall pull, so a few % of angle loss costs a lot), + gas faster, 29° side pull slower; no snaps.

## Ignition
- Engine OFF on spawn/`reset()` (`hc.off`). Key = `controls.ignition` counter change / `ignition()` → crank `crankTime` (per rig, 0.85–1.05 s; vehicle JSON `hardcore`) → run (`start`/`restart`; dry → `no-start`). Running → `shutdown`. The key is HELD to crank: `controls.keyHeld === false` after ≥ `crankMin` 0.2 s aborts (`crank-abort`, no start); undefined (tests / bots) = held. Test 'key + spawn'.
- Empty tank: the starter churns for as long as the key is held and never catches; letting go = `no-start` {cause 'fuel'}, KEY red (bots / tests with `keyHeld` undefined: ends after crankTime). Fuel arriving meanwhile: it catches.
- Hot engine (heat > `crankHot` 0.25): one longer hold, +1..`crankHotMax` 3 stumbles (by heat) × `crankFailTime` 0.52 s, each a `crank-cough` + needle kick; always catches. Test 'crank'.
- Battered body (damage ≥ 0.15) is MANUAL: the first key turn rolls `hc.startFails` 1..`crankFails` 2 failing turns, each crankTime + `crankFailTime`, one cough, then `no-start` {cause 'stumble'}, no toast. `hc.noStart` → KEY red until the next turn.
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
- Tyres: `tyre` (live set), `tyreBase`, `setTyre(set)`, air `air {psi, k, flow, wait}` / `setAir(i)` / `controls.air` (tyres.md); wheel state `loose`, `bite`, `lam`.
- `Vehicle(phys, cfg, spawn{x,y,angle?,z?})`.
- `controls {throttle, brake, reverse, fourWD, lockF, lockR, range, gate, winch, steer, ignition}`.
- `ignition() startEngine() engineRunning() range() gearKey() pendingRange gearScale(range) resetControls() reset(x?,y?,angle?,z?) recover(lift?, heal?) checkpointState() respawn(snap, x)`.
- `getState()`: x, y, angle, z, yaw, vz, steer, speed, rpm, gear, range (committed), pendingRange, roll offEdge fell falling edgeGap, bodyRoll, pitchDyn, wade, fuel, wheels[4] {…, z, lz, dx, hx/hy hub pinned on its suspension axis, steer, damage, bite, lam}, winch, `hardcore {axleStress, axleBroken, xferHeat/Hot, transTemp/Hot, bog, engineHeat/Hot, stalled, cranking, engineOff, lugStall, misfire, body, shock[4], power, fuel, dry, water}`.
- Read-only fields: `engineTorqueMax`, `idleRpm`, `weightN`.
- `getShape()` (+halfTrack, tyreWidth).
