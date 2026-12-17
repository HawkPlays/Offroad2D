# Engine braking and gas-off holds (`engine/vehicle.js`)

Split from drivetrain.md (gears, shifting, API there).

## Gas-off hold rules (design, agreed with the user; the details below implement them)
1. Start hold: after a key start the truck is held until the first gas (any gear but N; a spawn in N is held until the first gear).
2. Flat: chassis grade under ~4° (`TUNING.hold.flatDeg`, hysteresis `flatHyst`) and gas off = hold, NO idle creep. At 4° and up the engine braking / creep of the gear applies (descents roll).
3. Edge: any tyre's tread edge past the trail rim = brake hold while the gas is off; gas releases it (the fall rule is separate: CoM past the rim).
4. Gas releases every hold, at once. Brake input always works on top.
5. Winch: the holds ease out as the rope tension builds (0 → `winchN` 2 kN), so they never fight a pulling winch; on a slack reel they stay.
6. The hold is a VIRTUAL BRAKE PEDAL at `TUNING.hold.brake` 0.6 through the normal brake + stiction path (tyre grip is the limit), never a pin: no position lock, no frozen body, no teleport — a big enough force (slope past grip, a push, the winch) still moves the truck.

- Engine braking: one rpm-drag model for every gear (`TUNING.engDrag`, below). Flat `brakeG` × weight (0.25/0.18/0.10/0.04 g) only when braked / held uphill; dead engine `brakeG` ×3.
- Gas-off holds (`TUNING.hold`, every gear but N, `vehicle._preStep` `holdOn`; the winch never changes gear, clutch, brake or hold): a virtual brake pedal `brake` 0.6 (stiction included) while the gas is off in
  - start hold: after a key start (crank catch / restart) until the first gas; `startEngine()` (tests) does not latch it.
  - spawn hold: a run starting in N (`hud.startGate`: the level locks no H-gate slot; else H) is held on any grade until the first gear, then the start hold carries on to the first gas (`_spawnHold`). N picked later rolls free.
  - flat hold: chassis grade < `flatDeg` 4° (`flatHyst` 0.3): brakes hold, idle creep off. Model 7: it also waits while the locked engine still turns the tread above `rig7.runOnKmh` 3 km/h (run-on from the cap: Jeep 0.68 s, 0.56 m; lifting at ≤ 3 km/h stops in 0.09 m; test `x1 rig7 lift-off`). It waits while a loose driven tyre is still winding down with the engine (`tyres.md` Spin-down). At ≥ 4° the rpm engine braking is unchanged (descents roll).
  - edge hold: any tyre's tread edge past the rim (`|z| + _hwT() > TRAIL.rim`): the truck stays; the fall rule (CoM 6 cm past the rim) is unchanged. Gas releases every hold; brake input works as before. Tests 'gas-off holds', 'L- descent'.
- Static holds (`TUNING.stiction`, near-zero speed, below `vStatic` 0.15 m/s tread, smoothstep): stopped on a slope it stays put (test 'slope hold': all rigs, 10/20/30°, ≤ 2 cm in 10 s; 'slope hold 45°': braked 4WD, and engine OFF in L- / L 4WD; L+ / H staticG 0.6 / 0.55 g < sin 45° roll by design).
  - In gear off the gas: gear `staticG` (L- 1.0 / L 0.8 / L+ 0.6 / H 0.55 / R 0.8 g × weight at the wheels) on the driven wheels' joint motors (engine on or off; N none; the winch changes nothing: it stays on while reeling in). Overpowered, the wheels turn past vStatic and it fades to `brakeG`.
  - Brakes: a braked wheel near standstill holds up to brake × `brakeK` 2 × tyre μ × load × r (tyre grip is the limit, not the brake torque; dynamic braking unchanged above vStatic).
  - Why the motors, not the DrivelineJoint: its velocity target left a steady 1-2 cm/s solver creep (wheels + tyre patches); the wheel-joint motors (like the brakes) hold exactly.
  - Cross-slope: z moves only as vx·tan(yaw), so a held truck never drifts sideways (test 'cross-slope hold').
- Model 7 trucks, Low / R: engine braking = the crank drag (`engine.friction` + `compression` × rpm share, × `flywheel.drag`) × the gear's ratio, acting on the engine's own inertia (rigs.md). A gear holds the speed where that carries the slope pull, never under idle: Jeep L- 0.8 km/h on 5–35°, L 1.5, L+ 2.4 (20°). `engDrag` below = the old model and H.
- Engine braking, every gear (`TUNING.engDrag` `dragG` 0.28, `dragP` 1.23, `creepG` 0.2, `creepUpDeg` 3, at `ref` L-): no target-speed hold, no gear-specific path. Running engine in gear only.
  - Engine drag (friction + pumping) at the wheels = k × `dragG` × weight × r × x^`dragP`, x = (rpm − idle)/(redline − idle) of the mean driven shaft (0 at/below idle, unclamped above redline), k = ratio(gear) / ratio(L-) (L 0.62, L+ 0.41, R 0.62, H ~0.11–0.14 per rig): a taller gear revs lower AND multiplies the drag less. Normalised per rig (g of its own weight). It is `Tb` (the driveline's hold-back budget) on the gas or idle-governing; braked / winching / held uphill keep `brakeG` (rope-only winch time unchanged), a dead engine `brakeG` × 3.
  - Gas off (no brake, not winching): idle governor only (overrun fuel cut above idle): drives the shaft up to idle speed with k × `creepG` in the drive direction (R backward), engine drag above it. Creep (grade ≥ 4° only: the flat hold stops it below): L- ~0.9, L ~1.5, L+ ~2.3 km/h; H no push (converter at idle): drag only. A descent settles where drag = slope pull: steeper = faster, taller gear = faster. Stopped pointing uphill (drive direction) > `creepUpDeg` it hands over to the `staticG` hold, so the hold never stops a descent.
  - Gas on: plain throttle (pedal ceiling idle..redline, no floor); past the ceiling on a descent the same drag holds back.
  - Gas-off speeds from rest (km/h, 5 / 12 / 20°, all rigs): L- 2.3 / 4.4 / 6.3 (≈ redline; 30° over-revs: brake), L 5 / 9.7 / 14, L+ 8.5 / 17.7 / 27, H 15 / 35 / 58 (nearly free-wheels). Tests 'L- descent', 'engine braking every gear'.
