# Tests (`tests/physics-tests.js`, node)

## Running
- Tiers (cumulative, each test is tagged `test(name, [system, tier], fn)`): `lint` (no physics, ~1 s) ⊂ `smoke` (one short run per system: determinism on a recorded input stream, spawn + settle of every level × truck, suspension, shifting, holds, winch, steering, edges, lanes, terrain, rough, water, damage, recover, level + control locks, fx / render / audio smoke, ui) ⊂ `full` (everything; merges only). Systems: see `SYSTEMS` in the test file.
- `node tests/physics-tests.js --tier lint|smoke|full` (default full; `O2D_TIER`). `--list` prints `tier system name` per test without running.
- Static level / truck / strings rules are NOT in the physics tests: `node tools/level-lint.js` (level-lint.md); the lint tier runs it.
- `--jobs N` (full / smoke): N worker processes (`tests/run-parallel.js`). It splits the tests by their last time (`tests/test-times.json`; refresh with `--save-times` on a full run), splits the content crawl per level (masher-vs-crawl fuel rate: workers hand their samples to the runner, judged over all levels like a single-process run, line `content fuel, all levels`), merges the PASS / FAIL lines, exit 1 on any FAIL or crashed worker. The content workers step at 120 Hz (`--crawl-hz 90` = faster; see Crawl step below).
- Output is terse: one `PASS|FAIL  name  [secs]` line per test plus a final count. Check detail prints only for failing checks, or for all with `--verbose` (or `O2D_VERBOSE=1`).
- Related tests only: `node tests/physics-tests.js --only <words>` (comma list or repeated `--only`; matches tests whose name contains any word), e.g. `--only H-gate`, `--only water,start screen`.
- Regex filter: `O2D_ONLY=<regex>` (e.g. `O2D_ONLY=^content`, `O2D_ONLY=spec-00`). `O2D_LEVELS=<regex>` limits the content crawl to levels, `O2D_VEH` to trucks, `O2D_CRAWL=1` runs only the planned crawl.
- Suite times (phone, 3 cores): see Times below. Run the full tier in the background; exit 1 on any FAIL.
- `check.report(label, detail)` = report-only `info` line, never fails (e.g. the rough step-cost bench).
- Hang guard SIM_GUARD: every world 60 s wall / SIMLIMIT + 60 s sim. Content bot runs (`capGuard`): sim cap and wall cap both `(finish − spawn) / 1.2 + 120` s (`crawlCap`; `O2D_SIMLIMIT` / `O2D_WALL_CRAWL` override). A NaN log looks like a hang.
- Fixtures that measure suspension response run noise-free (`quiet()`).
- Determinism (smoke): a policy run records the controls every step; two replays of that stream (3 levels / rigs incl. rough + ford) must end identical in position, fuel, damage, time and body / rut hash; `Math.random` and `Date.now` throw while the sim steps; one flipped input must change the fingerprint. The sim must stay deterministic (ghost replays).

## Times (phone, 3 cores; measured 2026-12-06)
| tier | before | after |
|---|---|---|
| lint | none (static rules ran inside the ~24 min content test) | 0.5 s (`level-lint.js`), 2 s as a test tier |
| smoke | none | 3 min 12 s single process, 1 min 54 s with `--jobs 3` |
| full | ~49 min measured (61 tests, partly contended; ~33 min clean per the older note) | 16 min 14 s with `--jobs 3` (65 tests); single process ≈ 41 min of CPU |

## Crawl step (90 Hz) — decision
- `O2D_HZ=<n>` overrides `TUNING.sim.hz` for one process (before physics loads). The 20 level × rig crawl-bot runs at 90 Hz vs 120 Hz: sim time delta ≤ +1.11 % (mean +0.3 %), fuel at the finish ±1 point, 0 outcome flips (pass / winch use identical). Tolerance used: pass / winch equal, time ≤ 2 %, fuel ≤ 2 points. The full content test (crawl, mashers, straight, fuel band) passes at 90 Hz.
- 2026-12-11 (steering rate 0.4 s): default back to 120 Hz. At 90 Hz level03 + crawler02 now needs the winch on the last climb (+7 %), at 100 / 120 Hz it doesn't. `--crawl-hz 90` still works for quick looks.
- 60 Hz is rejected (1.6× faster): level03 + Hippo (crawler02) starts needing the winch (+8 % time). 80 Hz flips the same run.
- After ANY physics-system change, re-run the 90 Hz vs 120 Hz delta check (tolerance above) before trusting `--jobs` results; else use `--crawl-hz 120`.
- Only `--jobs` runs apply it (content workers, `--crawl-hz`); a single-process run keeps 120 Hz.

## Helpers
- `make(level, spawn, cfg)`, `flat(surface)`, `run(phys, s, cb)` (cb returning false stops), `shiftTo(car, r)` = lift-shift via the legacy `controls.range`.

## Coverage
- Core: chassis, drivetrain, ranges + fuel, L- descent (5 rigs × 2WD/4WD × 0/5/12/20° rock gas off: 0.5–1.5 / 1.8–3.2 / 3.5–5.5 / 5.5–7 km/h, +0.8 per step; Jeep 30° past redline; full gas = redline, no hold / floor; ~3 min), winch wall (Jeep 30 kN, ×1.25 rigs, 55° × 1.8 m wall rope-only 20–55 s, gas 0.3 / full faster without a snap, 29° side pull slower (cos) without a snap, > maxLength no hook), deep mud (5 rigs: 2WD / open diffs stuck, 4WD + lockers reverse out ≤ 10 s even dug in, momentum L / L+ passes, stock mud unchanged), rough potholes (Jeep H ≤ 30 km/h no damage, 38 km/h damage, 4 seeds), bridges (every shipped bridge: abutment gap ≤ 3 cm, clear approach, joint kink ≤ 12°, 5 rigs × L half / L+ full cross: pitch ≤ 30°, no tyre on rock under the deck), RESET tap (flipped / wedged 57° / sunk / stalled off-trail / L03 bridge entry + deck: upright, 4 wheels down, engine on, drives off), slope hold (5 rigs × 10/20/30° × braked / L- / L / L+ / H: ≤ 2 cm in 10 s), cross-slope hold (laneOffset 0.6, yaw 0 / 0.25: z ≤ 2 cm; L- / H at 20° up, the flat braked only: Low gears idle-creep), engine braking every gear (5 rigs × L- / L / L+ / H × 5/12/20° gas off from a braked stop: every gear rolls, +1 km/h per grade step, ×1.4 per taller gear, H > 20 km/h at 12°), H-gate shifting (a request above its gate pends and commits once allowed), winch, determinism, hardcore, ignition/stall, crash stall + reverse, recover on a boulder, ruts, lateral (yaw/z, split-mu, log), trail edges, edge lip (5 rigs × L- / L / H × gas 0.7 / 1 near + L far, from z ±half at full lock: rim ≤ 3 s, a tyre over ≤ 3.5 s, climb ≥ 0.15 m, lean in ≥ 0.1 rad, no tip before rim + margin; 2.5D surface = collision profile, crest repainted over a climbing tyre), ghost contact (lump meshes within 6 % of the log circle; chassis z span = drawn cross-section at 0 / 60° yaw; tyre stops touching a boulder beside the body), crawl yaw (L- full lock > 25°, ≤ slowYaw, speed-up eases ≤ 0.6°/step to 20°, ±30° draws, right side stays near), walking-pace yaw (5 rigs ≤ 1.2 km/h full lock: 35° reached never passed, tyre ≤ 10 cm into its lane, drawn body never in the drawn ground (flat / 20° / beside a wall shelf), no tyre in the shelf, deterministic; speed-up from 35° no snap; turn away from a boulder from 30°: clears at 35°), belly in every lane (5 rigs: a 2 m shelf under the outer panels stops the nose at its face, 0.25 m is driven over), winch rope bends (ledge / wood log / boulder: physics hull = drawn hull, pull above the chord, winch gets over without a snap), lip at an angle (5 rigs × 15/22/30° held heading, L- lockers: drawn accel < 25 m/s², ≤ 2 heading flips per 0.3 s, never stuck, over only past rim + margin, lip turns a 30° heading > 0.3°), edge hang (1 tyre parked 10 s braked + in neutral = no movement, 2 of a side reverse back, 2 truly hanging reverse without sinking into the rim, centre past the rim falls smoothly), edge contact (envelope continuous; per sub-step hub step ≤ 1 cm + ground rise ≤ 1 cm crossing the lip out and back; released on the lip's outer / inner face rolls off; body underside ≤ 2 cm into the edge in hang / reverse / recover runs), lip crossing (envelope = dense-reference max < 0.1 mm; L- crawl over the lip, every rig: hub < 5 mm and velocity change < 1 mm per sub-step, collider + drawn hub (renderer truck frame) stair-free), steering holds its angle, idle at rest, tilt, start screen, water entry.
- Part 3 (`part 3 …`): spring maths, look-ahead/zoom, impact mapping + throttle, ledge-drop events, pool caps (stub-canvas Renderer), squash, mud ∝ slip × depth, L- vs H tail, secondary springs, audio impact voicings + mute (mock context), lock UI.
- `webgl renderer (headless) …` (render, smoke): level02 drive; grounded tread vs the drawn mesh ≤ 2 cm, chassis = `bodyPoint` at the render pitch (`camPitch`), hubs = physics wheel bodies (< 1 mm), world points at 3 depths framed like the real renderer.js 2.5D path (painting stubbed; < 0.5 px). Renderer stubs: `R.terrain` (render-math) for surface / lumps.
- `webgl boulders (headless) …` (render, smoke): every partial rock log (boulder) of every level: GL mesh at the physics pose, full-radius cross-section within 2 x `gl.boulderJit` of the planck circle, every ring's lowest vertex at / under the drawn mesh (renderer-gl-art.md).
- `level prep …`: refuel (parked + engine off only, key stops it, full stops it, ledger, refuelTime), score on fuel burned, anchor kind, routes, winch camera, render smoke (tree, pump, marks).
- Stars + recovery (docs/save.md): `save:` / `actions:` / `stars:` (lint, no physics), `kit:` + `drivable floor:` (smoke: 2 kit uses, floor, tow, determinism of a kit / tow / respawn script), `no soft-lock:` (full: every MANIFEST level from the spawn + each checkpoint, wrecked + 1 % fuel + floor, the crawl bot finishes; `crawlBot(…, init)` hook).
- `spec-00 …` (5 tests on `levels/dev_prep.json`): control locks, checkpoints, rough (fit ≤ 1 cm, knots present, step ≤ +30 %, median of 3), water, props/signs.
- Level lists come from content.json (`MANIFEST.levels`); no hard-coded ids.
- Content: static rules (stages, lengths, flats, faces, signs, anchors, fuel plan, strings, manifest, trucks) = `tools/level-lint.js` (lint tier, level-lint.md). Physics (per level × allowed rig, `LX.allowedRigs`): spawn settles on 4 wheels (smoke), crawl bot, mashers, the same crawl without steering, measured fuel band.
  - Crawl bot: 4WD + both locks, level `routes` hint (gear, kmh cap) else gear by terrain (L- on faces > ~26° / pitch > 11°, else L); refuel zone with fuel < 98 %: stops, key off, waits till full (no re-crank, no-progress clock paused), cranks. Gas eased only on SUSTAINED slip (λ > 0.3 for 0.3 s; `O2D_BOTMODE=off|old|sustained`), steers with `linePlanner` (partial rock logs + dy ≥ 0.3 shelves = walls; `climb` zones not). `O2D_SIMLIMIT` 330 s per run; `[crawl]` progress line.
  - Crawl must finish with ≥ 10 % fuel (`CRAWL_FUEL`); fuel budget `FUEL_PER_100M` 1.5–14 % of a stock tank per 100 m (`LIMITS.fuel.per100m`; burn × rig `fuel.tank`, so the Buggy is fair; refuels tracked apart as `added`), winch-free unless `winchOk` (bot winches only after 12 s without 0.3 m progress, `O2D_BOTWINCH`; hooking restarts the 15 s no-progress clock (a rope over a ledge lifts the nose before x moves); once hooked it keeps reeling with gas ≤ 0.3 until the rope is in or it reaches the anchor).
  - The same crawl WITHOUT steering never finishes (walls in both lanes, ≥ 3 kinds). `tutorial: true` levels are exempt.
  - Full-gas mashing burns ≥ 2× fuel per metre; 2WD-H masher never finishes; 4WD-H-locked masher fails or pays snap/overheat/shock ≥ 0.8.
  - Bots (`crawlCtl`/`botGear`) use each control from the frame it unlocks; mashers never use a locked control.

## Render-angle harness
- See `tests-render.md` (static checks a-e, driven log, live game-loop checks at phone size).

## Expected failures (`EXPECTED_FAIL` in tests/physics-tests.js)
- Listed by test-name prefix (+ optional check regex) with a reason. They print `XFAIL`, count as green, and the summary shows `(N expected-fail)`. A listed check that passes prints `XPASS`: delete the entry. Keep the list short.
- `lint: manifest mirror…` check `level01 … faces` | old L01 has 2 winch walls | clears with the new 900 m level01.
- `lip at an angle` | crawler05 15 / 22° jolt, pre-existing | not investigated.
- `part 2 weight transfer` | L- lift-off dip < L | revisit at tyre air / rig identity.

## Low-memory device
- Termux kills big jobs (signal 9); see the work rules in CLAUDE.md.
- Headless browser checks: chromium + CDP, timeout + kill chromium afterwards.
- Tyre / rig tuning drives (X1 set) and the tyre-core test changes: `tests-x1.md`. Relief (bedded rocks, mesh = physics): `tests-relief.md`.
