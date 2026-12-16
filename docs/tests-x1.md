# X1 test set (tyre / rig tuning drives)

Fixed crawler drives, re-run after every tyre or rig tuning change: `node tests/physics-tests.js --only x1 --verbose` (~4 min single process). Change one setting at a time. `info` lines carry the numbers for a before / after table.

## Hard limits (spec numbers, never loosen)
- Slope hold: drift < 1 cm in 30 s.
- Break-loose at 1.25 × the peak force; peak slip 0.15; spin floor 0.70 of the peak; relaxation length 0.01 m.

## Tests
- `x1 slope hold` (full): every rig parked 30 s on 45° rock in 4WD (the steepest face the level rules allow), brake held, and in gear L- / L with the engine off; dirt and mud at their grip cap (atan mu), braked.
- `x1 tyre curve` (smoke): Jeep, Hippo, Fango with locked wheels and no grip jitter, measured from outside. A growing pull finds the break-loose force; a slide from 4 m/s gives the floor (deceleration at full slip), the climb back near the peak and the slip where the tyres hook up; a slide from 0.8 m/s sampled per sub-step gives the relaxation length.
- `x1 tyre set` (smoke): `tuning.tyre` is the base set; `blendTyre` = midpoint of every key; a slide on a blended set decelerates at its own mu × floor; `setTyre(base)` restores the exact state hash; wheel inertia follows.
- `x1 spin-out recovery` (full): floored in L- (rear drive, locked) against a 2 R rock step: rear tyres loose, bite at the spin floor; gas off: hooked within 2 s, bite ≥ 0.95; feathered: stays hooked. Plus: neutral on flat rock / mud never creeps, coasting in mud stops in under a third of the rock distance (rolling resistance = friction torque, never pushes).
- `x1 step climb + 45° rock` (full): 0.6 R rock step at half gas (L-, 4WD, lockers) within 12 s; 45° rock from a standstill on it with a feathered gas (eases toward ~2.5 km/h, lifts while any tyre is loose) in L- 4WD: > 3 m in 12 s with lockers, > 2 m with open diffs, never back > 0.6 m.
- `x1 ramp angle vs theory` (full): tilt table (gravity swung nose-up at 0.5°/s, brakes locked, mu 6). Front tyres go light within 5 % of `rigReport(cfg).flipBack` (W2 with the lift-off suspension pose, `tools/rig-tuning.mjs`). Few % = solver; ~20 % = a CoM / inertia bug. A rig spawned straight onto a ramp flips ~8° earlier (dynamic pitch overshoot), so ramps are not used.
- `x1 articulation + settle` (full): near front wheel crawled onto a one-lane block; tallest block with all four wheels loaded (> 2 % of the weight) ≥ 0.4 × travel. 0.5 m drop: settled within 1.5 s of the bottom, ≤ 2 swings past 1 cm.
- Lifted-wheel open-diff stall = `part 2 slip + mud` (per rig) and `differentials: open diff stalls`.

## Baseline (2026-12-16, step 6a)
- Slope hold: every case 0.0–0.7 mm.
- Tyre curve: break 1.26 ×, floor 0.70–0.71, hook-up at slip 0.05–0.11, relaxation 9.3 mm.
- 45° rock feathered: Jeep 7.9 m, Hippo 6.2, Frog 4.9 (open 2.9), Rhino 7.9, Italian 7.8.
- Back-flip: theory 62.8 / 63.9 / 54.6 / 60.8 / 58.5°, sim −1.4 … −2.4 %.
- Articulation: 0.45 m block (Hippo 0.55 m); drop settles ~1.23 s, 2 swings.

## Changes to older tests (tyre core, 2026-12-16)
- Tyre state for tests: `w.tire.loose`, `w.tire.bite` (hooked 1.25, loose 1 … 0.70), `getState().wheels[i].loose | bite | lam`.
- Crawl bot unchanged: its slip back-off reads `lam` (now slip / max(v, 1.2 m/s), was / 2 m/s). All 20 level × rig crawls pass, times within ± 1 %.
- 'L- climbs a 0.85 R ledge with no wheelspin' counts a tyre as spinning when it is loose with bite < 0.95 (limit 5 % of tyre-steps; the old count of slip > 0.8 m/s used the removed 0.08 s low-pass).
- Rollover quarter-pipe radius 7.0 (6.6 … 7.4 end on the roof).
- 'traction: mud' truck speed limit 60 % of the L+ cap (spin floor 0.70; was half with the 0.55 mud tail).
