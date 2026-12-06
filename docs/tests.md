# Tests (`tests/physics-tests.js`, node)

## Running
- Output is terse: one `PASS|FAIL  name` line per test plus a final count. Check detail prints only for failing tests, or for all with `--verbose` (or `O2D_VERBOSE=1`).
- Related tests only: `node tests/physics-tests.js --only <words>` (comma list or repeated `--only`; matches tests whose name contains any word), e.g. `--only H-gate`, `--only water,start screen`.
- Regex filter: `O2D_ONLY=<regex>` (e.g. `O2D_ONLY=^content`, `O2D_ONLY=spec-00`). The two-lane test name contains 'content'.
- Full suite: ~33 min on the phone. Run it in the background; exit 1 on any FAIL. Only for major changes or before merging a branch.
- `check.report(label, detail)` = report-only `info` line, never fails (e.g. the rough step-cost bench).
- Hang guard SIM_GUARD: every world 60 s wall / SIMLIMIT + 60 s sim. Content bot runs (`capGuard`): sim cap and wall cap both `(finish − spawn) / 1.2 + 120` s (`crawlCap`; `O2D_SIMLIMIT` / `O2D_WALL_CRAWL` override). A NaN log looks like a hang.
- Fixtures that measure suspension response run noise-free (`quiet()`).

## Helpers
- `make(level, spawn, cfg)`, `flat(surface)`, `run(phys, s, cb)` (cb returning false stops), `shiftTo(car, r)` = lift-shift via the legacy `controls.range`.

## Coverage
- Core: chassis, drivetrain, ranges + fuel, L- descent (5 rigs × 2WD/4WD × 0/5/12/20° rock gas off: 0.5–1.5 / 1.8–3.2 / 3.5–5.5 / 5.5–7 km/h, +0.8 per step; Jeep 30° past redline; full gas = redline, no hold / floor; ~3 min), winch wall (Jeep 30 kN, ×1.25 rigs, 55° × 1.8 m wall rope-only 20–40 s, gas 0.3 / full faster without a snap, 29° side pull slower (cos) without a snap, > maxLength no hook), deep mud (5 rigs: 2WD / open diffs stuck, 4WD + lockers reverse out ≤ 10 s even dug in, momentum L / L+ passes, stock mud unchanged), rough potholes (Jeep H ≤ 30 km/h no damage, 38 km/h damage, 4 seeds), bridges (every shipped bridge: abutment gap ≤ 3 cm, clear approach, joint kink ≤ 12°, 5 rigs × L half / L+ full cross: pitch ≤ 30°, no tyre on rock under the deck), RESET tap (flipped / wedged 57° / sunk / stalled off-trail / L03 bridge entry + deck: upright, 4 wheels down, engine on, drives off), slope hold (5 rigs × 10/20/30° × braked / L- / L / L+ / H: ≤ 2 cm in 10 s), cross-slope hold (laneOffset 0.6, yaw 0 / 0.25: z ≤ 2 cm; L- / H at 20° up, the flat braked only: Low gears idle-creep), engine braking every gear (5 rigs × L- / L / L+ / H × 5/12/20° gas off from a braked stop: every gear rolls, +1 km/h per grade step, ×1.4 per taller gear, H > 20 km/h at 12°), H-gate shifting (a request above its gate pends and commits once allowed), winch, determinism, hardcore, ignition/stall, crash stall + reverse, recover on a boulder, ruts, lateral (yaw/z, split-mu, log), trail edges, edge lip (5 rigs × L- / L / H × gas 0.7 / 1 near + L far, from z ±half at full lock: rim ≤ 3 s, a tyre over ≤ 3.5 s, climb ≥ 0.15 m, lean in ≥ 0.1 rad, no tip before rim + margin; 2.5D surface = collision profile, crest repainted over a climbing tyre), ghost contact (lump meshes within 6 % of the log circle; chassis z span = drawn cross-section at 0 / 60° yaw; tyre stops touching a boulder beside the body), crawl yaw (L- full lock > 25°, cap 30°, speed-up eases ≤ 0.6°/step to 20°, ±30° draws, right side stays near), lip at an angle (5 rigs × 15/22/30° held heading, L- lockers: drawn accel < 25 m/s², ≤ 2 heading flips per 0.3 s, never stuck, over only past rim + margin, lip turns a 30° heading > 0.3°), edge hang (1 tyre parked 10 s braked + in neutral = no movement, 2 of a side reverse back, 2 truly hanging reverse without sinking into the rim, centre past the rim falls smoothly), edge contact (envelope continuous; per sub-step hub step ≤ 1 cm + ground rise ≤ 1 cm crossing the lip out and back; released on the lip's outer / inner face rolls off; body underside ≤ 2 cm into the edge in hang / reverse / recover runs), lip crossing (envelope = dense-reference max < 0.1 mm; L- crawl over the lip, every rig: hub < 5 mm and velocity change < 1 mm per sub-step, collider + drawn hub (renderer truck frame) stair-free), steering holds its angle, idle at rest, tilt, start screen, water entry.
- Part 3 (`part 3 …`): spring maths, look-ahead/zoom, impact mapping + throttle, ledge-drop events, pool caps (stub-canvas Renderer), squash, mud ∝ slip × depth, L- vs H tail, secondary springs, audio impact voicings + mute (mock context), lock UI.
- `level prep …`: refuel (parked + engine off only, key stops it, full stops it, ledger, refuelTime), score on fuel burned, anchor kind, routes, winch camera, render smoke (tree, pump, marks).
- `spec-00 …` (5 tests on `levels/dev_prep.json`): control locks, checkpoints, rough (fit ≤ 1 cm, knots present, step ≤ +30 %, median of 3), water, props/signs.
- Level lists come from content.json (`MANIFEST.levels`); no hard-coded ids.
- Content (per level × allowed rig, `LX.allowedRigs`): exactly 5 stages, ≥ 245 m (tutorial ≥ 120), bare flats ≤ 6 m (longer needs rough; refuel / checkpoint / bridge exempt), ≤ 1 steep face at a tagged obstacle (tutorial: exactly one winch-required + anchor), signs + refuel valid, anchors ahead of tagged obstacles, manifest mirror, stats.
  - Crawl bot: 4WD + both locks, level `routes` hint (gear, kmh cap) else gear by terrain (L- on faces > ~26° / pitch > 11°, else L); refuel zone with fuel < 98 %: stops, key off, waits till full (no re-crank, no-progress clock paused), cranks. Gas eased only on SUSTAINED slip (λ > 0.3 for 0.3 s; `O2D_BOTMODE=off|old|sustained`), steers with `linePlanner` (partial rock logs + dy ≥ 0.3 shelves = walls; `climb` zones not). `O2D_SIMLIMIT` 330 s per run; `[crawl]` progress line.
  - Crawl must finish with ≥ 10 % fuel (`CRAWL_FUEL`); fuel budget `FUEL_PER_100M` 1.5–14 % of a stock tank per 100 m (burn × rig `fuel.tank`, so the Buggy is fair; refuels tracked apart as `added`), winch-free unless `winchOk` (bot winches only after 12 s without 0.3 m progress, `O2D_BOTWINCH`; once hooked it keeps reeling with gas ≤ 0.3 until the rope is in or it reaches the anchor).
  - The same crawl WITHOUT steering never finishes (walls in both lanes, ≥ 3 kinds). `tutorial: true` levels are exempt.
  - level01 + tutorial levels: no stage `hint` / `stuck` text (icon-only); signs may carry ≤ 12 ch.
  - Full-gas mashing burns ≥ 2× fuel per metre; 2WD-H masher never finishes; 4WD-H-locked masher fails or pays snap/overheat/shock ≥ 0.8.
  - Bots (`crawlCtl`/`botGear`) use each control from the frame it unlocks; mashers never use a locked control.

## Render-angle harness
- See `tests-render.md` (static checks a-e, driven log, live game-loop checks at phone size).

## Known failures (keep this list empty)
- One line per failing test: test | cause commit | why it is not fixed yet. Remove the line when it passes.
- `lip at an angle` crawler05 15° / 22° jolt 56 / 30 m/s² | pre-existing (same with the old 65° cap; these headings replaced 45 / 60° when the crawl yaw cap became 30°) | not investigated yet (render-depth work in progress).
- `content` level01 steep-face rule | 71c9c4a (tutorial rule: exactly one winch-required face) | the shipped L01 still has 2 winch walls (x 218, x 244); it goes once the new 900 m tutorial L01 replaces it.

## Low-memory device
- Termux kills big jobs (signal 9); see the work rules in CLAUDE.md.
- Headless browser checks: chromium + CDP, timeout + kill chromium afterwards.
