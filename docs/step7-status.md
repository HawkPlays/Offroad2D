# Step 7 rig identity: status

Resume file for a fresh session. Prompt: `Prompt-7-rig-identity.txt` (phases A / B / C). Sheet, model, tool: `rigs.md`; tests + re-bases: `tests-rigs.md`.
Branch `step7-rig-identity`, worktree `/root/o2d_step7` (the shared checkout stays on `main`: other sessions edit it). Main merged in at d243fcf.

## Where it stands
- Phase A (audit, identity sheet, tool) approved 2026-12-17.
- Phase B DONE and reviewed 2026-12-18: model 7 in the engine, the Jeep on it, step 8 hooks, tests. Review follow-ups done (below): hill-start hold proven against the hold rules, unlock-frame check made exact, step cost settled, full suite on the final state: 141 / 141 green (3 expected-fail as before, `--jobs 3`, 40 min).
- STOPPED before the rig models, as asked. Next (on the user's go): phase C = the other four rigs through the tool, all rigs × levels crawl table, X1 per rig, debug A/B toggle (old vs new tuning), docs, push, APK.

## User decisions
- 2026-12-17 (prompt + first reply): target surfaces in X1 fixtures; full drive reaction, the 3 pitch helpers dropped, squat only from real springs / damping; Buggy flipping when floored on the steepest faces is fine, crawl-speed runs must pass every shipped level, flip margin only from art-true CoM / geometry; one ratio per gear with the Low caps kept; two-way engine inertia with lift-off at ≤ 3 km/h in L- stopping within 0.3 m; Jeep sag from art.
- Phase A review: Jeep CoM from art, cross-checked against published data; rank flip identity only in C; one physical engine drag, re-base the 2 descent tests; before re-basing any mash-gate fixture check the engine against a real one of its class and fix the engine, not the test; Fango caps 10 / 13.5 / 18 km/h; my calls OK (unsprung masses, tyre squat, sway bars, LSD, engine inertias); 1.5 s run-on OK with the 0.3 m stop.

- Phase B review (2026-12-18): hill-start hold OK if it obeys the gas-off hold rules (real static friction, no pin); rollover: in C the roof / rack collision follows the art, resting propped on the rack is fine if the kit / respawn frees it (test it); Jeep droop + 80 mm in C; pothole `wheelHit` 2.85 OK; hub drift closed; the unlock-frame tolerance: a physical reason or revert; step cost: Jeep ≤ 10 % or find and fix it.

## Phase B: what changed (details in `rigs.md` "Model 7")
- `model: 7` in a truck JSON switches the new path on; the other four rigs run the old code, bit-identical to main (16 fingerprint lines).
- Driveline: reaction share 1; one ratio per gear; the engine as its own state on the shaft in Low / R (inertia × ratio², crank drag × ratio = the engine braking); limited-slip diffs; the wheel-cap governor may take away drive + drag.
- Hill start: on the gas the in-gear hold still resists rolling BACK until the drive torque carries the rig (hooked tyres only, never drives forward). Without it the tall Jeep rolled back 9 cm on 45° rock, broke loose catching itself and slid down. It follows the gas-off hold rules (test `x1 rig7 hill start`): a one-sided torque through the tyres, drive + hold ≤ the gear's `staticG`, tyre grip is the limit, no pin; a 1.2 × weight push, 35° mud and L+ on 45° all move it, nose-down it rolls on. Review fix: its impulse is now warm-started (without that it crept back 0.3–1.3 cm/s under light gas; now ≤ 0.3 mm in 4 s).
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
- Cost per physics step, settled (2026-12-18, cool phone, best of 5, one rig + one root per process, roots alternated): crawl bot over the 4 shipped levels, old Jeep (main) 1.95 → new 1.86 ms / step (− 5 %; medians 1.99 → 1.96; per level − 15 / − 9 / + 2 / + 6 % on level01 / 02 / 03 / 05, resolution ± 2 %). Under the 10 % limit, nothing to fix. The earlier "+ 8–11 %" was a bench artifact: its scripted gas stalls the Jeep on the first log, then it timed a dead truck's rest pose (more chassis boxes over the log for the new Jeep), and two rig models in one process cost the second one 5–12 % (JIT). `watchlist-tests.md` "Step-cost bench traps"; tools `/root/o2d_tools/s7/crawlbench2.sh`, `one.mjs`, `cnt.mjs`, `profdiff.mjs`.
- `spec-00 controls` unlock frame: the tolerance is gone. The check is now the rule itself (frame before = short of the mark, unlock frame = at / past it). The fixed 0.05 m never was a bound: the Jeep passes the mark at 42 km/h = 9.7 cm a frame (my "22.5 km/h" note was wrong).

## Open
- Buggy engine curve × 0.55 in C (the only curve too strong for its class, table in `rigs.md`): follows the phase A rule "fix the engine, not the test"; not answered in the phase B review. Truggy 1.1 g / Fango 1.5 g in H are real; if a mash gate then fails, the fixture is next.
- Test re-bases, each with its reason: `tests-rigs.md`.

## Phase C plan
- Write the four blocks (`tools/rig-derive.mjs --write`), Buggy engine curve + drag for a 2.4 four, Fango caps; keep the old JSONs as `vehicles/old/` for the A/B toggle and as old-model fixtures.
- Tune on the identity sheet: settle ≤ 1.5 s per rig, cross-axle open / LSD / locked per rig, landing per rig (Truggy lowest), spin-out, L- descent, flip theory vs sim.
- Crawl table all rigs × levels before / after; report rigs / levels that fail at target dirt 0.68 / gravel 0.60 (step 9 note).
- Rollover: roof / rack collision shapes from the art (every rig); a rig resting upside down propped on its rack is fine if the RESET kit and a checkpoint respawn free it: test both (quarter-pipe R 5.5 end state, then kit tap / respawn = upright, 4 wheels down, drives off).
- Jeep droop travel + 80 mm (0.44 m; preload 63 → ~37 % of the static load, the front stops topping out on a 20° climb), load sensitivity on / off per rig, mash gates.
- Debug-build A/B toggle, `docs/rigs.md` final, bench, push, APK.

## Touches not asked for
- Art mass budget → sprung mass, CoM, pitch inertia.
- Body geometry, landing capacity and descent-hold speed in the report.
- Jeep sway bar that lets go by itself in Low.
- Slope-aware placement and the hill-start hold (both needed by the taller CoM, both real behaviour).
