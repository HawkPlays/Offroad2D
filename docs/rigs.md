# Rig identity (step 7)

Each rig drives like a different machine because its physical numbers differ, never through a per-rig factor. Art leads, physics follows: geometry is read from the truck JSON, `tools/rig-derive.mjs` turns it into the tuning block and the report below.
Status (phase B): the Jeep runs on model 7 (`model: 7` + `identity` in crawler01.json, block written by the tool). The other four still run their old blocks and the old model; their inputs wait in `tools/rig-identity.json` for phase C. Progress: `step7-status.md`.

## Identity sheet (proposed)
| rig | feel target | what creates it |
|---|---|---|
| Grandpa's Goat (Jeep) | Balanced, predictable: the reference and tutorial rig. One swing and it sits. Calm spin-up. Deepest crawl gear: holds any descent at idle. Tall body: respect steep faces. | 1.00 / 1.05 Hz, ζ 0.45 / 0.75, sag 28 % (art), L- 184:1 (4.7 km/h), engine 0.26 kg·m² = 96 % of the L- inertia, front sway bar that disconnects in Low, open diffs + lockers |
| Mud Hippo (Bogger) | Heavy, slow to answer. Wallows, then settles. Lazy spin-up that keeps turning. Floats over mud, stiff-legged and clumsy on rock. | 2484 kg, 31 % unsprung (190 kg corners), 49" tyres I 24, 0.90 Hz ζ 0.35 / 0.55, tyre squat 32 mm, fixed front sway bar, engine 0.50, tallest crawl gear 104:1 |
| Cage Frog (Buggy) | Light and plush. Long droop keeps tyres down. Revs and hooks up at once. Nose comes up first: floored on the steepest faces it goes over. | 972 kg, 240 W/kg, 0.80 Hz, sag 45 % (279 mm droop), ζ 0.35 / 0.70, no sway bars, engine 0.16 (spin-up 0.33 s), flip back 56° |
| Redline Rhino (Truggy) | Strong and planted. Swallows drops, stays level. Pulls through without lockers. | 500 mm travel, sag 35 %, ζ 0.55 / 0.75, soft bump stops from 70 % (spring-only drop to metal 0.46–0.50 m, Jeep 0.21), rear limited-slip 0.45, rear sway bar |
| Lost Italian (Fango) | A road car on stilts: stiff, flat, exact. Revs in a snap. Tall Low that wants speed. Limited-slip both ends instead of articulation. Hits hard. | 1.25 / 1.30 Hz, ζ 0.60 / 0.80, sway bars both ends, tyre squat 15 mm, 14 % unsprung (independent), engine 0.13 (0.30 s), L- 142:1 = 10 km/h, 48 % front |

### Numbers (`node tools/rig-derive.mjs --md`)
| rig | kg (unsprung) | CoM h m | flip back / side ° | ride Hz f / r | sag % | ζ bump / reb | tyre squat mm | L- ratio, cap km/h | engine = % inertia L- / H | free spin-up L- s | diffs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Grandpa's Goat | 1512 (21 %) | 0.85 | 57.0 / 43.0 | 1.00 / 1.05 | 28 | 0.45 / 0.75 | 26 | 184:1, 4.7 | 96 / 23 | 0.46 | open / open |
| Mud Hippo | 2484 (31 %) | 0.76 | 64.8 / 54.3 | 0.90 / 0.95 | 35 | 0.35 / 0.55 | 32 | 104:1, 9.4 | 84 / 22 | 0.47 | open / open |
| Cage Frog | 972 (29 %) | 0.79 | 56.4 / 46.8 | 0.80 / 0.80 | 45 | 0.35 / 0.70 | 20 | 158:1, 8.4 | 93 / 24 | 0.33 | open / open |
| Redline Rhino | 1458 (22 %) | 0.77 | 61.4 / 49.5 | 0.95 / 1.00 | 35 | 0.55 / 0.75 | 22 | 157:1, 7.5 | 93 / 21 | 0.44 | open / lsd |
| Lost Italian | 1620 (14 %) | 0.74 | 58.5 / 48.3 | 1.25 / 1.30 | 30 | 0.60 / 0.80 | 15 | 142:1, 10.0 | 87 / 19 | 0.30 | lsd / lsd |

Today's blocks for comparison: every rig 1.01 Hz, sag 28 %, ζ 0.42 / 0.70, tyre squat 50 mm, 7 % unsprung; flip back 62.8 / 63.9 / 54.6 / 60.8 / 58.5°.
- The Jeep's CoM is the art mass budget (0.85 m; spec 0.60 m). The other four keep their spec CoM until their models exist (their spec CoMs sit 10–15 cm above the frame bottom, so expect a similar rise then). Flip identity is ranked only when all five have art (phase C).
- Flip angles move only with geometry: a different sag changes the ride height (Buggy −8 cm), heavier axles lower the CoM a little.

## Identity inputs (per rig; `tools/rig-identity.json` now, the truck JSON after phase B / C)
- `art {wheelbase, track, tyreRadius, hubY, bumpY, roofY, topY, intakeY}`: measured on the model (chassis coords). `hubY` sets the sag (the wheel sits where the art shows it). The tool lists every gap to the physics.
- `budget [{name, kg, x, y, w?, h?}]`: sprung components at their art positions → sprung mass, CoM, pitch inertia. Without it: total mass and whole-rig CoM stay as specified.
- `mass {unsprung [f, r] kg per corner, wheel kg, wheelK}`: wheel + tyre + its share of the axle. Wheel inertia = `wheelK` 0.65 × wheel mass × r² (D4 disc = 0.5).
- `ride {hz [f, r], sag [f, r], zeta [bump, rebound], prog, stopAt, stopK}`: ride frequency at the static point, static compression share of travel, damping ratios (S2; rebound slower than bump, S3), bump stop start (share of travel) and rate (× k0). Spring rate from Hz, preload from the sag; the S1 spring (sag = half the travel) is printed next to it.
- `tyre {squat m, zeta, carcass, range}`: static tyre deflection at road pressure → tyre spring (a real radial: 342–450 kN/m at 32 psi, printed as reference). By pressure: × ((1 − carcass) × psi / road psi + carcass). `range` = soft range before the rim, share of the radius.
- `arb [f, r]`: anti-roll bar as a share of that axle's spring roll stiffness (S5: F = (xL − xR) × k, moves load across the axle, total unchanged).
- `engine {inertia}`, `caps {L-, L, L+ km/h}`: ONE ratio per gear = redline at the cap; wheel torque = engine torque × that ratio × efficiency (Low × 0.94 for the transfer case). No `torqueScale`, `highTorque`, `ranges.torque`.
- `diff {front, rear: open | lsd, lsd 0..1}`: what an unlocked axle does (D2). Lockers stay a driver control on every rig.
- `intake`: air intake height (chassis y); wading depth = intake above the ground at ride height.

## Tool (`tools/rig-derive.mjs`)
- `node tools/rig-derive.mjs [ids]`: per rig, the current block `[now]` and the derived one `[new]`, then the art gaps. `--current`, `--json <id>` (derived block), `--md` (the table above).
- Per rig: total / unsprung mass, CoM height and split, flip back / forward (W2, lift-off pose) and side tip (W3), thrust that lifts the front on 30° / 45° (W1), load transfer per unit thrust (h / L).
- Per axle: corner masses, ride Hz and spring vs S1, sag mm, up-travel, preload share, ζ bump / rebound, predicted settle time after a 0.5 m drop, tyre squat + rate, wheel-hop Hz, spring-only drop height to the bump stop / to metal, bar rate.
- Body (from the collision shapes at ride height): belly clearance, approach / departure / breakover angles, roof height, wading depth; wheel inertia vs the D4 disc; W/kg.
- Per gear: ratio, cap, implied efficiency, thrust in g, engine share of the inertia at the wheels (D3: inertia × ratio²), idle creep speed, free spin-up time, lift-off run-on (hooked, no brake) and the speed the engine holds on a 20° / 35° descent.
- `tools/rig-tuning.mjs` (older report, `rigReport` for the X1 ramp test) stays.

## Jeep art measure
- Wheelbase 2.618 (physics 2.60), track, tyre radius, static hub y −0.32, hub at full bump, roof 1.20, rack top 1.39: all within 2 cm. Snorkel head 1.22 = the intake (1.99 m above the ground).
- Sprung CoM from the mass budget (11 components, 1202 kg): (0.10, +0.19); spec was (0.05, −0.12). Whole rig 0.85 m above the ground (spec 0.60). Pitch inertia 1592 (spec 1900) kg·m².
- Cross-check: NHTSA lists a static stability factor of 1.18 for the 2008 Wrangler 2-door = CoM 0.67 m on its 1.57 m track (stock tyres, 1.80 m roof). The Goat's roof sits 0.16 m higher (1.96 m) and its axles 0.08 m higher (36" tyres): 0.67 → ~0.80 m, + rack, cargo, winch and driver ≈ 0.83 m. The first budget (0.94 m) had the floor at the top of the `frame` polygon; the tub floor sits on the rails at its bottom. Tilt-table data for a lifted 2-door on 36" tyres was not found.
- Top of the budget (kg × height over the sprung CoM): hardtop 75 kg at 1.0, rack + cargo 30 kg at 1.33, tub 230 kg at 0.22, seats + driver 110 kg at 0.27, front clip 85 kg at 0.33.
- With it: flip back 62.8 → 57.0°, forward 61.8 → 54.0°, side tip 52.6 → 43.0°; the front lifts at 0.45 g of thrust on a 45° face (was 0.89 g).

## Model 7 (what a truck JSON with `model: 7` switches on; `engine/vehicle.js`, `TUNING.rig7`)
- Drive reaction: the whole wheel torque reacts on the chassis (was 35 %). No per-gear nose lift, no added brake dive, no engine-brake dive: load transfer is F × h / L (test `x1 rig7 tool = sim`: front axle share on a 30° climb).
- One ratio per gear: `drivetrain.caps` (km/h at redline) gives the ratio; wheel torque = engine torque × ratio × `efficiency` (× `lowEfficiency` 0.94 in Low / R). H = max(`highRatio`, redline at the H cap).
- Engine on the shaft (Low / R, clutch locked above the idle speed): the engine is its own state, inertia × ratio² at the wheels, coupled both ways. Throttle accelerates it under the pedal's rpm ceiling; above the ceiling and off the gas the crank drag (× `flywheel.drag`) slows it. That drag × ratio is the only engine braking; the idle governor still pushes below the idle speed. H keeps the slipping converter and its old drag.
- Hill start: on the gas in Low / R the in-gear hold (`staticG`) still resists rolling BACK against the gear until the drive torque carries the rig; hooked tyres only, never a push forward. It follows the gas-off hold rules (holds-braking.md rule 6): a one-sided torque through the tyres, drive + hold ≤ `staticG` × weight, tyre grip is the limit, no pin; its impulse is warm-started so it holds as still as the gas-off hold (test `x1 rig7 hill start`). A taut winch rope with the gas off = clutch held (no engine drag on the rope).
- Placement (spawn, respawn, recover) on a slope = the static pose for that slope (`_pose`): axle loads from the sprung CoM, each spring + tyre at its own compression, body pitched by the difference.
- Wheel-speed cap: with the engine on the shaft the governor may take away the drive torque + the crank drag to keep a flaring open-diff wheel at the gear's cap.
- Flat gas-off hold: waits while a driven tyre is loose or the tread is above `runOnKmh` 3 km/h (the engine winds down first), then brakes as before.
- Limited-slip (`drivetrain.diff {front, rear: open | lsd, lsd, lsdPre}`): lock impulse capped at lsd × half the torque through the diff × clamp(speed difference / 2 rad/s) + preload. A lifted wheel = nearly open.
- Sway bar (`axles[].arb` N/m, `arbDisc`): F = (x − x other side) × k per corner, opposite pair. `arbDisc`: connected in H, eased out over 0.4 s in Low.
- Tyre spring by pressure: tyre-set key `comp` (carcass compliance ×, 1 at road, 2.62 at crawl; blends on deflection like every air key) → tyre spring × (1 − carcass) × psi / road psi + carcass (identity `tyre.carcass`: Jeep 0.3 = × 0.69 trail, × 0.52 crawl; a real radial ~0.1). No `roll` gearing term: the deeper footprint is the smaller rolling radius. `tyre.maxDefl` = the rim (identity `tyre.range` × radius, 0.24).
- `recover()` puts the chassis back under its own CoM (before: each RESET moved the rig ahead by its CoM offset).
- Off by default: load-sensitive grip (`tyre.loadSens`, T7).
- Step 8 hooks: `getState().wheels[i]` `stopF` / `stopPk` (bump-stop force now / peak since placed, N), `comp`, `rim` (load past the carcass' soft range), `tMax`, `load`; `car.wheels[i].sagAdd` (m of lost ride height); `cfg.intakeY`.

## Engines vs their class (checked before any H re-base)
| rig | curve | class reference | verdict |
|---|---|---|---|
| Goat | 320 N·m, 118 kW, 5000 rpm | 4.0 six: 319 N·m, 142 kW | stands (a tired one) |
| Hippo | 520 N·m, 151 kW, 4200 rpm | 7.4 truck big-block: 522 N·m, 172 kW | stands |
| Frog | 420 N·m, 234 kW, 6800 rpm, four-cylinder sound | 2.4 four: 230 N·m, 130 kW | too strong: × 0.55 in phase C (what `highTorque` 0.55 hid) |
| Rhino | 420 N·m, 180 kW, 5800 rpm | 5.6 small-block V8: ~430 N·m, ~180 kW | stands (H 1.1 g is real) |
| Italian | 470 N·m, 321 kW, 8000 rpm | 5.2 V12: 500 N·m, 335 kW | stands (H 1.5 g is real) |
