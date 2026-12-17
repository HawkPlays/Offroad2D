# Step 7 rig identity: status

Resume file for a fresh session. Prompt: `Prompt-7-rig-identity.txt` (phases A / B / C). Sheet, model, tool: `rigs.md`; tests + re-bases: `tests-rigs.md`.
Branch `step7-rig-identity`, worktree `/root/o2d_step7` (the shared checkout stays on `main`: other sessions edit it). Main merged in at d243fcf.

## Where it stands
- Phase A (audit, identity sheet, tool) approved 2026-12-17.
- Phase B DONE: model 7 in the engine, the Jeep on it, step 8 hooks, tests. Waiting for the user's review.
- Next: phase C = the other four rigs through the tool, all rigs × levels crawl table, X1 per rig, debug A/B toggle (old vs new tuning), docs, push, APK.

## User decisions
- 2026-12-17 (prompt + first reply): target surfaces in X1 fixtures; full drive reaction, the 3 pitch helpers dropped, squat only from real springs / damping; Buggy flipping when floored on the steepest faces is fine, crawl-speed runs must pass every shipped level, flip margin only from art-true CoM / geometry; one ratio per gear with the Low caps kept; two-way engine inertia with lift-off at ≤ 3 km/h in L- stopping within 0.3 m; Jeep sag from art.
- Phase A review: Jeep CoM from art, cross-checked against published data; rank flip identity only in C; one physical engine drag, re-base the 2 descent tests; before re-basing any mash-gate fixture check the engine against a real one of its class and fix the engine, not the test; Fango caps 10 / 13.5 / 18 km/h; my calls OK (unsprung masses, tyre squat, sway bars, LSD, engine inertias); 1.5 s run-on OK with the 0.3 m stop.

## Phase B: what changed (details in `rigs.md` "Model 7")
- `model: 7` in a truck JSON switches the new path on; the other four rigs run the old code, bit-identical to main (16 fingerprint lines).
- Driveline: reaction share 1; one ratio per gear; the engine as its own state on the shaft in Low / R (inertia × ratio², crank drag × ratio = the engine braking); limited-slip diffs; the wheel-cap governor may take away drive + drag.
- Hill start: on the gas the in-gear hold still resists rolling BACK until the drive torque carries the rig (hooked tyres only, never drives forward). Without it the tall Jeep rolled back 9 cm on 45° rock, broke loose catching itself and slid down.
- Placement on a slope (spawn, respawn, recover): the static pose for that slope. Without it a braked rig placed on 40° dirt pitch-settled 3.8°, rolled back with its locked wheels and broke loose.
- Winch: a taut rope with the gas off = clutch held (no engine drag against the rope); the Jeep clears the 55° wall in ~22 s (was near stall).
- Suspension: sway bars (Jeep front, lets go in Low), `sagAdd` and bump-stop force hooks; tyre spring by pressure (`comp`), rim range 0.24 R.
- `recover()` no longer creeps forward by the CoM offset.
- Tool: `--write`, `--check`, contact skin (10 mm) in the ride height, `carcass` + `range` tyre inputs.

## Jeep as finished
| | before | now |
|---|---|---|
| CoM height | 0.60 m | 0.85 m (art budget, cross-checked: `rigs.md`) |
| flip back / forward / side | 62.8 / 61.8 / 52.6° | 57.0 / 54.0 / 43.0° |
| unsprung | 7 % (29 kg corners) | 21 % (80 / 75 kg) |
| ride | 1.01 Hz, ζ 0.42 / 0.70, sag 28 % | 1.00 / 1.05 Hz, ζ 0.45 / 0.75, sag 28 % (art) |
| tyre squat road / crawl | 50 / 63 mm | 26 / 50 mm (rim at 110 mm) |
| front sway bar | none | 6.4 kN/m, off in Low |
| engine inertia | 0.42 | 0.26 kg·m² |
| L- / L / L+ / H torque per engine N·m | 136 / 73 / 42 / 16 | 156 / 81 / 49 / 18 (ratio × 0.85, H × 0.9) |
| intake | roof | snorkel head, 1.98 m above the ground |

Measured (tests in `tests-rigs.md`):
- Lift-off in L-: 3.0 km/h → 0.09 m; from the cap (4.6 km/h) 0.68 s / 0.56 m.
- Gas-off descent: L- 0.8 km/h on 5–35° (was 2.3 / 4.4 / 6.3 km/h at 5 / 12 / 20°), L 1.5, L+ 2.4 km/h at 20°.
- 30° climb: front axle 32.9 % of the load (theory 34.4 %).
- Cross-axle on target dirt: open stuck, limited-slip 40 s, lockers 39 s.
- 0.6 m drop: peak bump-stop force 0.8 × the corner load.
- Shipped levels at crawl speed (crawl bot, sim s, before → now): level01 239 → 236 (winch once at x 242, as before), level02 229 → 217, level03 228 → 223, level05 215 → 211; dev_rocks 142 → 137. All pass. The other four rigs are unchanged (old model).
- Cost per physics step: NOT settled. Order-balanced A/B on the hot phone: about + 8 % (Jeep ~ + 11 %, the bit-identical old-model rigs ~ + 5 % = the noise floor; single runs swing ± 30 %). To re-measure on a cool phone in C (`/root/o2d_tools/s7/abba.mjs`, both import orders); limit ~10 %.

## Open for review (phase B stop)
1. Rollover fixture: the new Jeep loops right round in the quarter-pipe (R 6–8) or ends upside down propped on the rack's front edge with the front tyres touching (R 5.2 / 5.5 / 5.6). The check now accepts ≤ 2 tyres down + body on the ground at R 5.5. A flat-on-the-roof rest needs a decision on the rack / roof collision shape.
2. Front suspension tops out on a 20° climb (preload 63 % of the static load: 1 Hz with only 100 mm of sag). The art fixes the static hub and the bump limit, not the droop: 80 mm more droop travel (0.44 m) would cut the preload to ~37 %. Same in the old block. Proposed for C.
3. Jeep `hardcore.wheelHit` 3.0 → 2.85 m/s keeps the pothole rule (no damage ≤ 30 km/h, damage ≥ 38): heavier axles skim the dips.
4. The hub "10 cm under roll" drift did not reproduce (≤ 4 mm at 14.5° roll); the offset that exists is the yaw shift left out on purpose (watchlist line rewritten). Nothing changed.
5. Engines (table in `rigs.md`): only the Buggy's curve is too strong for its class (× 0.55 in C). Truggy 1.1 g and Fango 1.5 g in H are real; if a mash gate then fails, the fixture is next.
6. Test re-bases, each with its reason: `tests-rigs.md`.

## Phase C plan
- Write the four blocks (`tools/rig-derive.mjs --write`), Buggy engine curve + drag for a 2.4 four, Fango caps; keep the old JSONs as `vehicles/old/` for the A/B toggle and as old-model fixtures.
- Tune on the identity sheet: settle ≤ 1.5 s per rig, cross-axle open / LSD / locked per rig, landing per rig (Truggy lowest), spin-out, L- descent, flip theory vs sim.
- Crawl table all rigs × levels before / after; report rigs / levels that fail at target dirt 0.68 / gravel 0.60 (step 9 note).
- Jeep droop travel (point 2), load sensitivity on / off per rig, mash gates.
- Debug-build A/B toggle, `docs/rigs.md` final, bench, push, APK.

## Touches not asked for
- Art mass budget → sprung mass, CoM, pitch inertia.
- Body geometry, landing capacity and descent-hold speed in the report.
- Jeep sway bar that lets go by itself in Low.
- Slope-aware placement and the hill-start hold (both needed by the taller CoM, both real behaviour).
