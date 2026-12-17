# Step 7 rig identity: status

Resume file for a fresh session. Prompt: `Prompt-7-rig-identity.txt` (phases A / B / C). Identity sheet + tool: `rigs.md`. Branch `step7-rig-identity`.

## Where it stands
- Phase A DONE (audit, identity sheet, re-derive tool + report). Sim untouched. Waiting for the user's review of "Open for review".
- Next: phase B (models + Jeep finish + damage hooks), then C (other 4 rigs, tests, A/B toggle, APK).

## User decisions (2026-12-17)
- Tune and judge on TARGET surfaces (dirt 0.68, gravel 0.60) in X1 fixtures; shipped levels keep their values until step 9; report what would fail there, do not fix levels.
- Full drive reaction on the chassis; drop the 3 helpers (`weight.gearMul` nose lift, H brake dive, engine-brake dive). If squat feels light: real springs / damping only.
- Buggy flipping when floored on the steepest faces is fine (identity). Crawl-speed runs must pass every shipped level. Other rigs' flip margin only from art-true CoM / geometry.
- One ratio per gear (speed and torque), Low caps kept. Fango's weak Low = a taller L- (higher cap).
- Two-way engine inertia: lift-off at ≤ 3 km/h in L- stops within 0.3 m (test); ~1 s run-on from the L- cap is fine.
- Jeep sag from art. Only the Jeep has final art; the other 4 use spec geometry until their models land.

## Audit (fundamentals [AUDIT] items vs the sim today)
| item | state |
|---|---|
| Q0, L1, L2, T1–T4 | done in 6a (`tyres.md`): slip layer on planck contacts, sign rule, relaxation 0.01 m, peak + floor, hysteresis |
| L3 static hold | ok (`x1 slope hold` 0.0–0.7 mm) |
| L4 rr fade | built, off (`slip.rrFade` 0; neutral = still rule) |
| L5 brake last | ok: brakes are wheel-joint motors toward zero speed with a torque cap, cannot reverse |
| L6 damper speed | ok: from body / wheel velocities along the axis (`vg`), not a length difference; `_placeWheels` resets |
| L7 per-frame factors | ok: none in the sim (one particle bounce in the renderer, event-based) |
| S4 spring ≥ 0 | ok (`if (F < 0) F = 0`) |
| D1 open diff | ok: equal impulse split, tests `differentials`, `part 2 slip + mud` |
| D3 engine inertia | PARTIAL: loose tyres, Low / R only. Hooked tyres feel none |
| D5 clutch / engine braking | Low clutch = launch-rpm slip; engine braking = `engDrag` in g of the rig's weight: 8 × weaker than the crank drag the free-rev uses (Jeep L- at redline 10 vs 83 N·m at the crank). Two drag models for one engine |
| S5 lanes carry load | yes: body roll DOF + per-corner compression. No bar on any rig today |

Found on the way:
- Drive reaction 35 % (the rest vanishes) + per-gear lift from COMMANDED torque + brake dive + 75 %.
- Gearing: torque ÷ speed ratio = 18–113 % (Bogger L- above 100 %); `highTorque` levels every rig to 0.7–0.8 g in H.
- Unsprung 7 % on every rig: a Jeep corner weighs 29 kg while its wheel inertia implies 47 kg.
- Tyre spring 48–130 kN/m: a real radial of that size is 342–450 kN/m at 32 psi.
- Spring recipe = one 1.01 Hz / 28 % sag / ζ 0.42 / 0.70 for all five.
- No rig sets `intakeY` (intake = roof). Audio profile of c01–c03 comes from an id map in `audio.js`, not the rig data.
- Jeep art: geometry matches within 2 cm; the sprung CoM does not (+0.43 m, `rigs.md`).

## Open for review (phase A stop)
1. Jeep CoM from the art budget: 0.94 m (spec 0.60). Flip back 54.2°, forward 51.0°, side 39.7°. It becomes the tippiest rig until the others get art. Options: accept (recommended; phase B measures every shipped level at crawl speed and reports) / keep spec until all five have art / budget all five from their placeholder shapes now.
2. Engine braking: with the engine's inertia on the shaft there can be one drag only: crank drag × ratio. L- then holds idle speed on any slope (Jeep 0.8, Bogger 1.6 km/h), L / L+ run faster as it steepens, H keeps the slipping converter. Replaces the tuned `engDrag` g-curve (L- 2.3 / 4.4 / 6.3 km/h at 5 / 12 / 20°); tests 'L- descent', 'engine braking every gear' get re-based.
3. H follows the one-ratio rule too: `highTorque` goes. H thrust Buggy 0.8 → 1.8 g, Fango 0.7 → 1.5 g, Truggy 0.8 → 1.1 g, Jeep / Bogger unchanged. Mash-gate tests may need fixture work.
4. Fango Low caps: L- 10 / L 13.5 / L+ 18 km/h (ratios 142 / 105 / 79; were 5.6 / 10 / 15.8 km/h).
5. Real unsprung masses (21 / 31 / 29 / 22 / 14 %), tyre squat 22 / 32 / 20 / 22 / 15 mm at road, tyre spring × 0.61 trail / × 0.38 crawl.
6. Sway bars: Jeep front (disconnects by itself in Low, connected in H), Bogger front fixed, Truggy rear, Fango both, Buggy none. Limited-slip: Truggy rear 0.45, Fango both 0.35.
7. Engine inertias 0.26 / 0.50 / 0.16 / 0.26 / 0.13 (were 0.42 / 0.50 / 0.22 / 0.32 / 0.20): L- cap run-on 1.47 / 1.51 / 0.85 / 1.14 / 0.69 s.

## Phase B plan
- One switch (`TUNING.rig7`, per world) keeps old and new behaviour side by side for the phase C A/B toggle and for bit-identity proof of the old path.
- DrivelineJoint: reaction share 1; engine as a scalar state geared to the shaft while the Low clutch is locked (replaces the loose-only carry); crank drag × ratio as the only engine braking in Low; LSD = capped lock impulse (D2); gears from `drivetrain.gears`.
- Remove `_pitchTorque` extras + `_brakeDive` on the new path.
- Suspension: anti-roll bar term per axle; tyre spring from the tyre set by pressure; hub clamp fix (watchlist: 10 cm under roll).
- T7 load sensitivity behind `TUNING.tyre.loadSens` 0.
- Hooks for step 8: per-wheel impact force, bump-stop force events, sag per corner, intake height, rim contact.
- Jeep: write the derived block + `art` + `budget` into crawler01.json, retune the hardtop roof (rollover fixtures), `sound.profile` in the data.
- Tests: lift-off 0.3 m, tool = sim (sag, flip, settle), cross-axle open / LSD / locked on target surfaces, landing peak stop force, L- descent; before / after crawl table for the Jeep.

## Touches not asked for
- Art mass budget → sprung mass, CoM, pitch inertia (a new model = positions, not a guess).
- Body geometry in the report: clearance, approach / departure / breakover, wading depth.
- Landing capacity (drop height to the stop / to metal) and descent-hold speed per gear as identity numbers.
- Jeep sway bar that disconnects by itself in Low (no new control).
