# Rig identity (step 7)

Each rig drives like a different machine because its physical numbers differ, never through a per-rig factor. Art leads, physics follows: geometry is read from the truck JSON, `tools/rig-derive.mjs` turns it into the tuning block and the report below.
Status: PROPOSAL (phase A). The sim still runs the old blocks; `tools/rig-identity.json` holds the inputs until phase B / C move them into each truck JSON. Progress: `step7-status.md`.

## Identity sheet (proposed)
| rig | feel target | what creates it |
|---|---|---|
| Grandpa's Goat (Jeep) | Balanced, predictable: the reference and tutorial rig. One swing and it sits. Calm spin-up. Deepest crawl gear: holds any descent at idle. Tall body: respect steep faces. | 1.00 / 1.05 Hz, ζ 0.40 / 0.65, sag 28 % (art), L- 184:1 (4.7 km/h), engine 0.26 kg·m² = 96 % of the L- inertia, front sway bar that disconnects in Low, open diffs + lockers |
| Mud Hippo (Bogger) | Heavy, slow to answer. Wallows, then settles. Lazy spin-up that keeps turning. Floats over mud, stiff-legged and clumsy on rock. | 2484 kg, 31 % unsprung (190 kg corners), 49" tyres I 24, 0.90 Hz ζ 0.35 / 0.55, tyre squat 32 mm, fixed front sway bar, engine 0.50, tallest crawl gear 104:1 |
| Cage Frog (Buggy) | Light and plush. Long droop keeps tyres down. Revs and hooks up at once. Nose comes up first: floored on the steepest faces it goes over. | 972 kg, 240 W/kg, 0.80 Hz, sag 45 % (279 mm droop), ζ 0.35 / 0.70, no sway bars, engine 0.16 (spin-up 0.33 s), flip back 56° |
| Redline Rhino (Truggy) | Strong and planted. Swallows drops, stays level. Pulls through without lockers. | 500 mm travel, sag 35 %, ζ 0.55 / 0.75, soft bump stops from 70 % (spring-only drop to metal 0.46–0.50 m, Jeep 0.21), rear limited-slip 0.45, rear sway bar |
| Lost Italian (Fango) | A road car on stilts: stiff, flat, exact. Revs in a snap. Tall Low that wants speed. Limited-slip both ends instead of articulation. Hits hard. | 1.25 / 1.30 Hz, ζ 0.60 / 0.80, sway bars both ends, tyre squat 15 mm, 14 % unsprung (independent), engine 0.13 (0.30 s), L- 142:1 = 10 km/h, 48 % front |

### Numbers (`node tools/rig-derive.mjs --md`)
| rig | kg (unsprung) | CoM h m | flip back / side ° | ride Hz f / r | sag % | ζ bump / reb | tyre squat mm | L- ratio, cap km/h | engine = % inertia L- / H | free spin-up L- s | diffs |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Grandpa's Goat | 1512 (21 %) | 0.94 | 54.2 / 39.7 | 1.00 / 1.05 | 28 | 0.40 / 0.65 | 22 | 184:1, 4.7 | 96 / 23 | 0.46 | open / open |
| Mud Hippo | 2484 (31 %) | 0.76 | 64.8 / 54.3 | 0.90 / 0.95 | 35 | 0.35 / 0.55 | 32 | 104:1, 9.4 | 84 / 22 | 0.47 | open / open |
| Cage Frog | 972 (29 %) | 0.79 | 56.4 / 46.8 | 0.80 / 0.80 | 45 | 0.35 / 0.70 | 20 | 158:1, 8.4 | 93 / 24 | 0.33 | open / open |
| Redline Rhino | 1458 (22 %) | 0.77 | 61.4 / 49.5 | 0.95 / 1.00 | 35 | 0.55 / 0.75 | 22 | 157:1, 7.5 | 93 / 21 | 0.44 | open / lsd |
| Lost Italian | 1620 (14 %) | 0.74 | 58.5 / 48.3 | 1.25 / 1.30 | 30 | 0.60 / 0.80 | 15 | 142:1, 10.0 | 87 / 19 | 0.30 | lsd / lsd |

Today's blocks for comparison: every rig 1.01 Hz, sag 28 %, ζ 0.42 / 0.70, tyre squat 50 mm, 7 % unsprung; flip back 62.8 / 63.9 / 54.6 / 60.8 / 58.5°.
- The Jeep's CoM is the art mass budget (0.94 m; spec 0.60 m). The other four keep their spec CoM until their models exist (their spec CoMs sit 10–15 cm above the frame bottom, so expect a similar rise then).
- Flip angles move only with geometry: a different sag changes the ride height (Buggy −8 cm), heavier axles lower the CoM a little.

## Identity inputs (per rig; `tools/rig-identity.json` now, the truck JSON after phase B / C)
- `art {wheelbase, track, tyreRadius, hubY, bumpY, roofY, topY, intakeY}`: measured on the model (chassis coords). `hubY` sets the sag (the wheel sits where the art shows it). The tool lists every gap to the physics.
- `budget [{name, kg, x, y, w?, h?}]`: sprung components at their art positions → sprung mass, CoM, pitch inertia. Without it: total mass and whole-rig CoM stay as specified.
- `mass {unsprung [f, r] kg per corner, wheel kg, wheelK}`: wheel + tyre + its share of the axle. Wheel inertia = `wheelK` 0.65 × wheel mass × r² (D4 disc = 0.5).
- `ride {hz [f, r], sag [f, r], zeta [bump, rebound], prog, stopAt, stopK}`: ride frequency at the static point, static compression share of travel, damping ratios (S2; rebound slower than bump, S3), bump stop start (share of travel) and rate (× k0). Spring rate from Hz, preload from the sag; the S1 spring (sag = half the travel) is printed next to it.
- `tyre {squat m, zeta}`: static tyre deflection at road pressure → tyre spring. By pressure: × (0.9 × psi / road psi + 0.1) = × 0.61 trail, × 0.38 crawl (a real radial: 342–450 kN/m at 32 psi, printed as reference).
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

## Jeep art measure (phase A)
- Wheelbase 2.618 (physics 2.60), track, tyre radius, static hub y −0.32, hub at full bump, roof 1.20, rack top 1.39: all within 2 cm. Snorkel head 1.22 = the intake (1.98 m above the ground).
- Gap: sprung CoM. Budget (11 components, 1202 kg) = (0.10, +0.31); spec (0.05, −0.12): 0.43 m higher. Pitch inertia 1576 vs 1900 kg·m².
- With it: flip back 62.8 → 54.2°, forward 61.8 → 51.0°, side tip 52.6 → 39.7°; the front lifts at 0.34 g of thrust on a 45° face (was 0.89 g).
