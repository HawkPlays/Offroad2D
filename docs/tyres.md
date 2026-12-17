# Tyres (`physics.js` preSolve, `TUNING.slip`, `TUNING.tyre`, `TUNING.surfaces`)

## Grip model
- Contact friction = surface `mu` × tyre `mu` (± 5 % per-wheel `valueNoise`) × **bite**. Planck's Coulomb contact stays; the model only sets its cap. Dev `O2D_NOSLIP=1` = bite 1.
- Slip ratio λ = patch slip speed / max(|hub speed along the ground|, `slip.vMin` 1.2 m/s), clamped 0..1. At a standstill a turning tyre still has a slip (sign rule); tread creeping under peakSlip × vMin (0.18 m/s) counts as hooked.
- **Hooked** (static): bite = the surface's `hold` (default `slip.breakLoose` 1.25; per contact, so a tyre across two surfaces gets each one's). The tyre sticks up to hold × its peak force. Pushed past that it slides, λ passes the tyre's `peakSlip` (0.15) and it is loose.
- **Loose**: bite follows `slipCurve`: 1 at peakSlip, smooth fall to the tyre's `spinFloor` (0.70) at full spin. It hooks up again only when λ is back at peakSlip (back off the gas). A surface may set its own `spinFloor` (mud, clay 0.55).
- Relaxation: loose bite moves to the curve over the tyre's `relax` (0.01 m) of slip distance (replaces the old 0.08 s low-pass). Hooking up is immediate (static friction is a state).
- `_placeWheels` (spawn, respawn, recover) resets every tyre to hooked.
- Rolling resistance = surface `rr` × tyre `crr` (hard ground) / `crrSoft` (soft) × load, as a friction torque on the wheel (joint motor toward zero spin): it slows a rolling tyre, can never push a stopped one, and holds a parked rig on a slight slope (user rule: neutral = still). `slip.rrFade` (m/s, default 0 = off) would fade it out below that tread speed: then a rig in neutral creeps on the lip (2 edge tests fail).
- No load sensitivity, no combined slip (side view).
- Tyre set (per rig `tuning.tyre`, defaults `TUNING.tyre`): `mu, peakSlip, spinFloor, crr, crrSoft, relax, inertia` + the air keys `airGain, roll, dig, stiff, deflMax, comp` (0 / 1 at road pressure) + `loadSens` (T7: grip lost per 100 % load over the static corner load, 0 = off on every rig). Runtime: `car.tyre` (live object every wheel reads), `car.tyreBase` (the rig's own), `car.setTyre(set)`, `blendTyre(a, b, k)` in `engine/rig.js` (air-down = blend of two sets; wheel inertia follows).
- 45° rock (tan 1.0): hooked 1.31 climbs on a feathered gas in L- 4WD; loose (≤ 1.05, 0.74 spinning) slides back. Flooring it spins out.
- Tests: `tests-x1.md` (hard limits on rock: break-loose 1.25, peak slip 0.15, floor 0.70, relaxation 0.01 m).

## Surfaces (`TUNING.surfaces`: `mu` peak, `rr`, `hold`, `spinFloor`)
- `mu` = the peak a just-loose tyre drives with. Hooked cap = `hold` × mu: a braked rig stays put up to atan(hold × mu × tyre mu) and slides past it (tilt-table test `x1 surface hold`, ± 1.5°).
- A level's `surfaces` adds / overrides names; a level's own name takes `hold` / `spinFloor` from the stock name it contains (slickmud → mud, slickclay → clay).

| surface | mu | rr | hold | holds to (tyre mu 1) | spinFloor | real reference |
|---|---|---|---|---|---|---|
| rock, boulder | 1.05 | 0.015 | 1.25 | 1.31 = 52.7° | 0.70 | road tyre on dry concrete: peak 0.8–0.9, locked slide 0.75; soft aired-down crawler rubber on dry rock ~1.0–1.3. Top of the range: the 45° face rule needs it |
| dirt | 0.85 | 0.03 | 1.1 | 0.94 = 43.1° | 0.70 | dry earth road 0.68 peak / 0.65 slide; firm earth 0.55. Our peak is high (content, step 9) |
| grassdirt | 0.78 | 0.04 | 1.1 | 0.86 = 40.6° | 0.70 | as dirt |
| gravel | 0.72 | 0.045 | 1.0 | 0.72 = 35.8° | 0.70 | gravel 0.60 peak / 0.55 slide: stones roll under a locked tyre, no static bonus |
| scree | 0.62 (level) | 0.04 | 1.0 | 31.8° | 0.70 | loose rock, as gravel |
| sand | 0.55 | 0.15 | 1.0 | 0.55 = 28.8° | 0.70 | dry sand shears at its own repose angle (30–34°); pull 0.2–0.4 (net of the 0.15 rr: 0.40) |
| ford, berm | 0.55, 0.72 | 0.07, 0.085 | 1.0 | 28.8°, 35.8° | 0.70 | wet river gravel / soft berm, as gravel |
| clay | 0.40 | 0.06 | 1.05 | 0.42 = 22.8° | 0.55 | wet clay loam 0.45, rutted 0.40 |
| mud | 0.26 | 0.11 | 1.05 | 0.27 = 15.3° | 0.55 | slick wet mud 0.2–0.3; wet earth road 0.55 peak / 0.4–0.5 slide |
| deepmud | 0.26 | 0.08 | 1.05 | 15.3° | 0.70 | as mud; a spun tyre digs to firmer mud, the cost is the sink (dig 2, drag) |
| planks, logs, ice | 0.40, 0.60, 0.08 | 0.02, 0.02, 0.01 | 1.25 | 26.6°, 36.9°, 5.7° | 0.70 | rigid faces keep the static bonus (ice 0.10 peak / 0.07 slide) |

- Rule behind `hold`: rigid ground (rock, wood, ice) does not move, rubber keys into it: full static bonus 1.25. Ground that shears under the tyre has next to none: the measured peak and locked-slide values are within 5–10 %.
- Sources: Wong, Theory of Ground Vehicles (road adhesion table, peak / sliding); Caterpillar Performance Handbook (traction factors, rubber tyres). Read from secondary copies, not checked against the books.
- Dirt hold 1.1, not 1.05: at 1.05 the Italian broke loose settling on 40° dirt (`x1 slope hold`).
- Peaks above the real numbers (dirt 0.85 vs 0.68, gravel 0.72 vs 0.60): lowering them is a level job (slope-grip lint list, step 9).

## Air (step 6b: `TUNING.air`, `Vehicle.air`, `_airStep`)
- Three presets, both axles together: ROAD 32 psi, TRAIL 18, CRAWL 10 (35–37" light-truck tyre: street 30–35, trail 15–20, crawl 8–12 without beadlocks). Request = `controls.air` 0 | 1 | 2 (input stream, replayable); state = `car.air {psi, k, flow −1 | 0 | +1, wait 'move' | 'engine' | null}`, in `getState().air` (+ `want`).
- The pressure moves toward the request only while STOPPED (chassis < `vStop` 0.15 m/s, every tread < `wStop` 0.3 m/s, not tipping / falling): out at 22 psi / 4 s (`downS`), in at 22 psi / 8 s (`upS`) and only with the engine running (stock compressor; idle fuel × `idleFuel` 1.6 while it runs). A request on the move waits (house rule: never refused); driving off mid-change keeps the pressure reached.
- Tyre set = `blendTyre(base, crawl set, k)`, k = share of the road → crawl DEFLECTION, deflection ∝ 1 / (psi + `carcass` 4): trail = 0.405. k 0 = the base set itself (`setTyre(tyreBase)`): road-pressure results are bit-identical to before.
- Persists through a checkpoint respawn and a tow (not in the snapshot); `reset()` / a new run = road. `car.setAir(i)` jumps to a preset (tests). Level `controls` can lock `air`. Per rig: truck JSON `tuning.air` overrides `TUNING.air` keys.
- Step 8 hook (bead unseat, rim damage): `TUNING.air.minPsi`, `getState().air`, the tyre's soft range `w.tire.tMax` (deflection past it = the rim). Nothing reads them yet.

| crawl set (k 1) | road → crawl | trail (k 0.405) | real behaviour behind it |
|---|---|---|---|
| `airGain` × surface `air` | grip +30 % sand, +18 % mud / clay, +13.5 % gravel / scree / ford, +10.5 % dirt, +4.5 % rock / wood, +1.5 % ice | +12 / 7 / 5.5 / 4 / 1.8 % | sand: pull grows with deflection (WES sand numeric ∝ δ/h, 2 × deflection ≈ 2 × numeric); cohesive mud less (√(δ/h)); rock: rubber friction rises a little as contact pressure falls |
| `peakSlip` | 0.15 → 0.21 | 0.174 | softer carcass = lower slip stiffness, the peak comes later |
| `spinFloor` | 0.70 → 0.78 | 0.73 | longer footprint, gentler fall after the peak (mud / clay keep their own 0.55: the ground decides) |
| `crr` (hard ground) | × 2.0 | × 1.4 | Crr ≈ 0.005 + 0.01 / p(bar): 2.2 bar 0.0095, 1.24 bar 0.0131, 0.69 bar 0.0195 |
| `crrSoft` (mud, sand, clay, ford) | × 0.7 | × 0.88 | less sinkage: towed resistance in sand falls ~30–40 % |
| `relax` | 0.01 → 0.02 m | 0.014 | softer carcass: slower grip build-up |
| `roll` | 0.98 | 0.992 | rolling radius: −2 % as gearing (wheel torque / roll, every gear tops out lower) + ~1.4 % from the deeper footprint of the softer carcass = −3.4 % measured (real: about a third of the extra deflection) |
| `dig` | × 0.55 | × 0.82 | flotation: lower ground pressure, ruts dig slower |
| `stiff`, `deflMax` | tyre spring × 0.8, soft range × 1.25 | 0.92, 1.10 | softer carcass: sits lower (a clearance cost), wraps further over an edge. Real is × ~0.4; the sim tyre spring is already soft (50 mm squat at road), more would sit on the rim |

- Model 7 trucks carry their own crawl set (`tuning.air.mul`): `stiff` 1, `comp` 2.62 = carcass compliance: tyre spring × 1 / comp = × 0.38 at crawl, × 0.60 at trail (the pressure term scales, 10 % carcass stays). Jeep: 22 mm static squat at road, 35 mm trail, 58 mm crawl; the rim at 110 mm (`maxDefl` 0.24 R).
- `roll` is gearing only (`gearScale`, `_ratio`): the physics tyre radius / width stay frozen.
- Rolling resistance is a torque on the wheel, so on driven wheels it costs fuel and speed, not climb angle: the soft-ground climb gain is the grip gain.
- Tests: `tests-x1.md` (air rules, soft ground, rock, hard pack).

## Spin-down: flywheel carry (`TUNING.flywheel`, `vehicle.js` DrivelineJoint)
- Low / R above the idle speed the clutch is locked: the engine turns with the shaft, `engine.inertia` × ratio² at the wheels (Jeep L- ~8200 kg·m² against 10 for its two tyres).
- A LOOSE driven tyre therefore cannot stop at once when the gas is eased or lifted. The shaft falls at (`flywheel.drag` 1.5 × crank drag(rpm) + tyre scrub / ratio) / (inertia × ratio): the revs wind down like the engine, the tyre hooks up only back at its peak slip. Bite climbs back along the curve on the way.
- In the solver: a one-sided impulse holds the shaft at its start speed minus that fall; every N·m·s the tyres take out slows it further (implicit, no extra state but `flyOn`).
- Model 7 trucks: the carry is two-sided and always on while the Low clutch is locked (hooked tyres too): rigs.md "Model 7". The limits below are the old model's.
- Not carried: hooked tyres (engine braking `engDrag`, creep and holds as before), the brake pedal (clutch out: a spinning tyre stops at once), tread under the idle speed (clutch slipping), H (the converter slips on overrun).
- The flat gas-off hold waits until the spin is down (`holds-braking.md`).
- `drag` 1.5: with 1.0 the Jeep (heaviest flywheel for its drag) needs ~2.5 s from a redline spin, over the 2 s X1 limit; real closed-throttle motoring drag is above our free-rev numbers at low rpm.
- Hook-up after a floored spin against a rock step (rear drive, locked), `tools/spin-recovery.mjs`: L- 0.64–1.60 s, L 0.72–1.48, L+ 0.66–1.29 (was 0.01–0.05 s in every gear); mud 0.8–1.9 s; H unchanged (≤ 0.13 s).
