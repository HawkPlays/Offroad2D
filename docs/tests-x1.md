# X1 test set (tyre / rig tuning drives)

Fixed crawler drives, re-run after every tyre or rig tuning change: `node tests/physics-tests.js --only x1 --verbose` (~4 min single process). Change one setting at a time. `info` lines carry the numbers for a before / after table.

## Hard limits (spec numbers, never loosen)
- Slope hold: drift < 1 cm in 30 s.
- On rock: break-loose at 1.25 × the peak force; peak slip 0.15; spin floor 0.70 of the peak; relaxation length 0.01 m. Other surfaces carry their own `hold` / `spinFloor` (`tyres.md` table).
- Spin-out recovery: hooked within 2 s of lifting off a floored L- spin.

## Tests
- `x1 slope hold` (full): every rig parked 30 s on 45° rock in 4WD (the steepest face the level rules allow), brake held, and in gear L- / L with the engine off; dirt and mud at their grip cap (atan mu), braked.
- `x1 tyre curve` (smoke): Jeep, Hippo, Fango with locked wheels and no grip jitter, measured from outside. A growing pull finds the break-loose force; a slide from 4 m/s gives the floor (deceleration at full slip), the climb back near the peak and the slip where the tyres hook up; a slide from 0.8 m/s sampled per sub-step gives the relaxation length.
- `x1 tyre set` (smoke): `tuning.tyre` is the base set; `blendTyre` = midpoint of every key; a slide on a blended set decelerates at its own mu × floor; `setTyre(base)` restores the exact state hash; wheel inertia follows.
- `x1 surface hold` (full): Jeep + Hippo on a tilt table (gravity swung nose-up at 0.5°/s, stock brakes) on rock, dirt, gravel, sand, clay, mud: the rig first slides within 1.5° of atan(hold × mu × tyre mu).
- `x1 spin-out recovery` (full): floored in L- (rear drive, locked) against a 2 R rock step: rear tyres loose, bite at the spin floor; gas off: the spin winds down with the engine (hook-up > 0.3 s, flywheel carry) and is hooked within 2 s, bite ≥ 0.95; feathered: stays hooked. Per gear: `node tools/spin-recovery.mjs . rock|mud`. Plus: neutral on flat rock / mud never creeps, coasting in mud stops in under a third of the rock distance (rolling resistance = friction torque, never pushes).
- `x1 step climb + 45° rock` (full): 0.6 R rock step at half gas (L-, 4WD, lockers) within 12 s; 45° rock from a standstill on it with a feathered gas (eases toward ~2.5 km/h, lifts while any tyre is loose) in L- 4WD: > 3 m in 12 s with lockers, > 2 m with open diffs, never back > 0.6 m.
- `x1 ramp angle vs theory` (full): tilt table (gravity swung nose-up at 0.5°/s, brakes locked, mu 6). Front tyres go light within 5 % of `rigReport(cfg).flipBack` (W2 with the lift-off suspension pose, `tools/rig-tuning.mjs`). Few % = solver; ~20 % = a CoM / inertia bug. A rig spawned straight onto a ramp flips ~8° earlier (dynamic pitch overshoot), so ramps are not used.
- `x1 articulation + settle` (full): near front wheel crawled onto a one-lane block; tallest block with all four wheels loaded (> 2 % of the weight) ≥ 0.4 × travel. 0.5 m drop: settled within 1.5 s of the bottom, ≤ 2 swings past 1 cm.
- Lifted-wheel open-diff stall = `part 2 slip + mud` (per rig) and `differentials: open diff stalls`.
- Step 6c drives (`x1 relief …`: cross-axle articulation, line choice, hold on relief, dev_rocks crawl): tests-relief.md.

## Step 7 rig model
- Model-7 drives (tool = sim, lift-off, cross-axle, landing, descents) and the step 7 re-bases: `tests-rigs.md`.

## Tyre air (step 6b; `O2D_ONLY="x1 air" node tests/physics-tests.js --verbose`, ~7 min single process)
Hard limits: road → crawl 4 s, crawl → road 8 s (± 0.05); stopped only; air-up only with the engine running; rolling radius 2–4 % smaller at crawl; road pressure = the base tyre set, key for key.
- `x1 air rules` (smoke): timing both ways + road → trail (2.55 s, k 0.405); driving or spinning tyres against a wall = no change (`wait` move), it runs at the next stop; engine off: down works, up refused (`wait` engine) until it runs; compressor idle fuel × 1.6; respawn + tow keep the pressure, `reset()` = road; replayed input = identical hash; `air` action (tap, key P); control lock `air`.
- `x1 air soft ground` (full): tilt-table CLIMB limit (driving up in L- 4WD + lockers on a feathered gas while gravity swings nose-up 0.5°/s; the steepest angle still climbed at > 0.1 m/s; no grip jitter): crawl ≥ road + 2° mud, + 4° sand, + 2° gravel (trail, Goat only: + 0.5 / 1.5 / 0.8°). Floored launch from a braked stop (L, 4WD, lockers, 5 s): 10° mud road slides back, crawl > 0.5 m up and > 2.5 m better; 24° sand road slides back, crawl > 5 m.
- `x1 air rock` (full): braked tilt-table slide angle crawl − road 0.8–1.8° (theory + 1.2°; skipped for a rig that tips over backwards first: the Frog); driving climb limit crawl ≥ road + 0.3°; tallest standing-start step in rear drive (front tyres against the face, feathered, 0.02 R steps up to the first miss) crawl ≥ road per rig and ≥ + 0.04 R over the rigs; 45° rock at crawl > 3 m in 12 s; ride height 5–25 mm lower.
- `x1 air hard pack` (full, flat dirt): coast from 5 m/s in neutral crawl < 60 % (trail < 85 %) of road; L+ top speed 2–4 % lower at crawl; fuel per 100 m at a steady 20 km/h in H 2WD crawl > + 10 %, trail > + 1 %.
- Not grip-limited, so no air test: a flat floored launch in mud / sand (the gear cap decides) and a rolling step climb (0.6–1.3 R at half gas: a little slower aired down, the gearing).

### Before / after (road / trail / crawl, 2026-12-16)
| drive | Goat | Hippo | Frog | Rhino | Italian |
|---|---|---|---|---|---|
| mud climb limit ° | 17.0 / 18.0 / 19.6 | 15.7 / – / 18.8 | 15.0 / – / 17.4 | 17.1 / – / 20.2 | 17.0 / – / 19.6 |
| sand climb limit ° | 30.3 / 33.1 / 37.2 | 30.5 / – / 36.9 | 29.0 / – / 35.5 | 27.6 / – / 35.9 | 30.2 / – / 36.8 |
| gravel climb limit ° | 37.1 / 38.6 / 40.7 | 37.4 / – / 40.9 | 36.2 / – / 38.6 | 36.3 / – / 39.8 | 37.0 / – / 40.4 |
| 10° mud launch m | −1.7 / 0.1 / 3.2 | −0.2 / 0.2 / 2.9 | −2.4 / −1.1 / 2.7 | −2.2 / −0.4 / 3.0 | −2.7 / −1.5 / 1.0 |
| 24° sand launch m | −5.2 / 3.9 / 9.7 | −3.1 / 8.2 / 13.0 | −4.1 / 5.0 / 11.8 | −4.1 / 5.6 / 11.4 | −6.0 / 2.6 / 10.3 |
| rock hold (braked) ° | 53.3 / 53.8 / 54.5 | 55.9 / 56.4 / 57.0 | tips first (54.7) | 54.6 / 55.1 / 55.8 | 53.3 / 53.8 / 54.5 |
| rock standing step R (road → crawl) | 0.78 → 0.78 | 0.82 → 0.84 | 0.82 → 0.84 | 0.80 → 0.82 | 0.78 → 0.82 |
| 45° rock at crawl, m in 12 s | 8.0 | 6.8 | 5.8 | 8.0 | 8.0 |
| dirt coast m | 41.7 / 29.7 / 20.8 | 43.7 / 31.1 / 21.9 | 42.2 / 29.9 / 21.1 | 42.4 / 30.0 / 21.2 | 41.2 / 29.4 / 20.5 |
| L+ top km/h | 14.18 / 13.99 / 13.69 | 15.82 / 15.63 / 15.34 | 14.27 / 14.09 / 13.80 | 14.30 / 14.12 / 13.84 | 14.90 / 14.71 / 14.40 |
| fuel %/100 m | 0.363 / 0.401 / 0.491 | 0.391 / 0.435 / 0.454 | 0.632 / 0.690 / 0.808 | 0.457 / 0.500 / 0.573 | 0.481 / 0.569 / 0.683 |

## Baseline (2026-12-16, 6a follow-up: surface holds + flywheel carry)
- Slope hold: every case 0.0–0.7 mm.
- Surface hold (tilt table): slides 0.6–0.8° past the cap on every surface (rock 53.3°, dirt 43.7°, gravel 36.5°, sand 29.5°, clay 23.5°, mud 16.0° for the Jeep).
- Tyre curve: break 1.26 ×, floor 0.70–0.71, hook-up at slip 0.05–0.11, relaxation 9.3 mm.
- Spin-out, L- on rock, gas off: hooked in Jeep 1.59 s, Hippo 0.74, Frog 0.94, Rhino 1.06, Italian 0.63 (6a: 0.00–0.02 s).
- 45° rock feathered: Jeep 7.9 m, Hippo 6.2, Frog 5.0 (open 2.4), Rhino 7.9, Italian 7.7.
- Crawls: all 20 level × rig runs pass. level03 vs 6a (the level compared): sim times −2 … 0 %, except the Hippo: it now winches on the last scree climb (x 240, +6 %). Knife-edge, not a grip trend: scree hold 1.0 / 1.1 / 1.25 winch, 1.18 does not (the same run flipped at 90 Hz before).
- Cost: 0.146 → 0.143 ms/step (best of 5, `bench.mjs`; the phone throttles, ± 10 %).
- Back-flip: theory 62.8 / 63.9 / 54.6 / 60.8 / 58.5°, sim −1.4 … −2.4 %.
- Articulation: 0.45 m block (Hippo 0.55 m); drop settles ~1.23 s, 2 swings.

## Changes to older tests
- Tyre state for tests: `w.tire.loose`, `w.tire.bite` (hooked = the surface hold, loose 1 … the spin floor), `getState().wheels[i].loose | bite | lam`.
- Crawl bot unchanged: its slip back-off reads `lam` (slip / max(v, 1.2 m/s); before the tyre core / 2 m/s).
- 'traction: mud': truck speed limit is half the L+ cap again. 6a had loosened it to 60 %: the tyre-wide 0.70 floor had replaced the mud tail 0.55, a spun tyre kept 0.18 instead of 0.14 of the load and, net of the 0.11 rolling resistance, pushed twice as hard. Mud / clay carry `spinFloor` 0.55 as surface data now.
- 'L- climbs a 0.85 R ledge with no wheelspin' (floored, 4WD, lockers): loosened in 6a and re-based. Old count = tyre-steps with the 0.08 s low-passed patch slip > 0.8 m/s, limit 2 % (measured 0–0.8 %). The filter is gone; the count is now a loose tyre with bite < 0.95, limit 5 %. Same raw 0.8 m/s bar today: 0.7–3.5 %; new count 2.2–3.9 % (6a: 2.3–3.4 %). Physical: the old curve had no drop at break-away, so a tyre nudged past the peak at the ledge face kept its grip; now it loses 20 % (1.25 → ≤ 1.0), spins up and must come back to the peak slip, and the flywheel carry makes each such event last longer. Floored = some spin by design; mean patch slip limit 0.1 m/s unchanged (0.02–0.06).
- Rollover quarter-pipe radius 7.0 (was 7.8): fixture re-based, limits unchanged (pitch past 1.9 rad, at rest on the roof). Entry speed is the same (11.1 m/s) and no tyre is loose on the pipe in either model; the 1.25 hooked cap lets the tyres drive harder on the near-vertical part (low load), so the rig leaves the top ~2 % faster (7.13 vs 6.96 m/s at R 7.0), flies ~0.15 m higher and turns a few degrees further. How it lands after that 12–13 m fall is chaotic in R: roof for R 7.4–7.8 before, 6.6–7.4 now (7.8 lands on its wheels).
