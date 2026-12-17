# Watchlist

Risks found but NOT changed. One line each: **system**: what | why it could get expensive later.
Rule: found-not-changed goes here; fix only if urgent. Fixed or proven wrong = delete the line (no history).

## Physics / sim
- **Wheel hub (2D)**: `hx/hy` hub is stop-clamped and can sit ~10 cm off the wheel body under body roll (GL draws hubs at the wheel body instead) | anything new that reads the hub (suspension art, damage, per-lane relief with more roll) inherits the offset.
- **Goat hardtop collision**: c01 cab roof runs at 1.2 m to the tail + rack strip; rollover / back-flip behaviour moved (R 4 stops at 117° on the roof tail corner) and was never retuned | rig identity (7) and damage (8) will tune flips on a shape that changed for art; each new code-built body repeats it.
- **Boulder = circle**: physics boulder is a rock-log circle; `_seatBoulder` hides that the 3D lanes can sit ~6 cm below the 2D circle rest | any exact mesh = physics rule has to remove this seat fudge first.
- **Boulder / bark mesh tolerance**: contact zone drawn within −7 % / +2 % of the physics radius (7 cm on a 1 m rock) | a tyre can visibly float or sink; tighter fit touches displacement bins + 3 detail tests.
- **Sim tyre spring**: squats 50 mm at road pressure (real ~25 mm), so air-down uses carcass × 0.8 instead of the real × 0.4 | rim hits / bead unseat (8) get built on a tyre that is already too soft.
- **Surface peaks above real**: dirt 0.85 (real 0.68), gravel 0.72 (0.60), rock at the top of the real range | lowering them fails shipped climbs: every level waits for step 9; the slope-grip lint (14 stretches) is warn-only until then.
- **Air-down never required**: content passes at road pressure, rock gain goes past real data | step 9 has to re-author obstacles before air-down is a real decision.
- **Spin floor 0.70**: real loose ground loses only 5–10 % when spun | kept for the feathering skill; a realism pass moves every spin / hook-up test.
- **Flywheel carry is partial**: only loose driven tyres, only Low / R, not with the brake; hooked two-way engine inertia not done; the brake stops a spin at once | a full driveline-inertia model moves every crawl time and the 2 s spin-out limit.
- **Rolling-resistance fade off**: `slip.rrFade` 0 (with 0.1 a rig in neutral creeps on the lip, 2 edge tests fail) | L4 of the fundamentals plan is not active; turning it on reopens the neutral = still rule.
- **Ledge-crest back-side contact**: chassis vs chain contacts with a downward normal are disabled in `_preSolve` (upright only) | a workaround for a chaotic "teleport"; new ledges / lips (more crests) may find cases it misses or wrongly drops.
- **Open-diff edge hang**: both near tyres over the rim with open diffs = hangs, no fall; two tyres dropping off lands the frame tail (~0.08 body damage) | accepted now; damage (8) makes that hit cost real health.
- **Lateral steering near the rim**: at 0.7 / 1.0 gas, steering into the edge from z ~2.36 never reached the rim in 7 s (possible lip hold); not re-checked since 2026-12-03 | could be a hidden hold against the "plain lip never holds" rule.
- **Water drag point**: applied at the submerged centroid (user's choice) = ~4° extra nose dip | deeper fords in new levels may read as a dive.
- **Edge search cost**: `edgeEnv` is ~20 % of a step while steering near an edge, no bit-identical shortcut found | the A04 is at its 30 fps limit; any new per-lane work stacks on it.
- **Rough-zone cost**: adaptive `rough` lanes cost ~+22 % per step where present (target ≤ +30 %) | the A04 is at its 30 fps limit: a level with long rough stretches (step 9) drops it below; relief must not go through this path trail-wide.
- **Patched planck**: soft tyre contacts live in `engine/vendor/planck.mjs` | no upstream fixes; new shape types must be checked against the soft-contact branch.
- **Relief: rest check at its limit**: between two columns the lane is a chord of highest-of-5 heights; the `relief: mesh = physics` rest check (a 0.4 m wheel rests ≤ 10 mm above the drawn rock) reads 9.64 / 10 mm in the dev_rocks boulder field (shipped rows ≤ 2.5 mm) | denser / taller step 9 fields will fail it: they need finer field columns (smaller `dx`, more lane vertices = step cost), not a looser limit.
- **Relief: parked on a root / ledge**: a tyre standing on one touches every patch column under it (5 lane edges, not 2): +22 % step cost for a stopped Bogger on a level01 root | step 9 slabs with many ledges / roots stack this per tyre on the A04 30 fps limit; fix = fewer columns per root (wider dx) or merging contacts.
- **Relief: sideways into a rock**: the lane under a tyre rises as steering moves it onto a rock flank (≤ 54° across z); `_rimRise` / `_zBlocked` do not look at relief | a fast yaw into a tall rock lifts the tyre like a ramp instead of blocking it; a wall-like rock needs the `isWall` logic.
- **Relief: loose bodies**: patches live on the tyre + belly lanes only, not on the shared ground chain | a log / plank / free rock resting where a bedded rock is drawn sinks into it; lint keeps fields off bridges, nothing keeps `free` logs out of fields.
- **Relief: no washboard**: lane vertices are ≤ 0.5 m apart, real washboard is 0.3–1 m long | gravel gets only long undulation; real corrugation needs denser lane vertices on gravel (the rough-zone cost).
- **Lockers on grippy ground**: on dry dirt / rock a cross-axle boulder section is crawled as fast with open diffs (rock tops grip at mu 1.05, a wheel is light for < 0.3 s); lockers decide it only on mud / clay | until step 9 lowers the peaks, lockers stay optional on rock sections.
- **Relief build time**: generated at every level load (+65–130 ms per shipped level in node on the busy phone: tables + ~700 extra lane vertices) | long boulder levels add to the level-switch time; cache per level + seed if it shows in `loads (ms)`.

## Tests
- **Re-based fixtures**: rollover quarter-pipe R 7.8 → 7.0, c01 back-flip pipe R 4 → 4.5, "0.85 R ledge no wheelspin" count redefined (2 % filtered → 5 % loose-with-bite) | limits kept on paper, but each re-base can hide drift; the landing is chaotic in R, so the next physics change may need another.
- **Knife-edge crawl**: level03 + Hippo winches on the last scree climb or not depending on scree hold (1.18 vs 1.0 / 1.1 / 1.25) and step rate | a pass / winch flip there is noise, yet it reads as a regression in every crawl table.
- **Crawl step rate**: 90 Hz is no longer outcome-equal to 120 Hz (level03 + c02) | quick 90 Hz looks can mislead; the 90 vs 120 check is due after every physics change.
- **Expected-fail `lip at an angle`**: crawler05 15 / 22° jolt, never investigated | may be a real lip bug that relief / edge work makes worse.
- **Expected-fail `part 2 weight transfer`**: L- lift-off dip < L | parked for tyre air / rig identity; still open after 6b.
- **Wall-clock hang guard under `--jobs 3`**: a test that runs ~40 s alone passes the default 60 s per world on a hot phone (seen: level02 GL drive 74 s, a stuck relief drive 62 s; both now raise it with `capGuard`) | any other long single-world test can trip the same way and read as a FAIL: re-run it alone before trusting it.
- **Props vs bedded rows**: edge props keep clear of rocks through `getStatic().logSpans` (x / r of every level log); boulder `fields` are not in it | step 9 fields at the trail edge can get grass / stumps drawn into rocks.
- **Expected-fail level01 `faces`**: two winch walls | clears only with the new 900 m level01.
- **Masher runs are chaotic**: fuel ratio judged over all levels; level03 has no masher sample (first gate stops every 4WD masher) | never tune physics to them; a level change can flip the ratio check.
- **Bench noise**: phone throttles, `bench.mjs` ± 10 % | a "within ~10 %" cost limit sits inside the noise: needs best-of-N on a cool phone.
- **GL not testable headless**: SwiftShader draws segfault under proot | GL tests are geometry-only; every look change needs a phone background-tab shot.
- **Full suite length**: 25–40 min on the phone with `--jobs 3`; workers re-read engine + test files as they start | editing during a run corrupts it; each new crawl / X1 drive adds minutes.
- **Relief hold reads 0.00 mm**: every parked case sleeps exactly still | the test would not see a slow creep that the stiction hold masks; revisit if holds change.
- **Phone screenshots**: Chrome's devtools socket only answers while Chrome is not frozen by Android (it stops when the user is in another app) | background-tab shots fail at random; retry, never bring Chrome to the front.

## Render / perf
- **End-of-L01 hitch (A07)**: 115 + 248 ms at ~123 s on L01, low CPU, no upload events; not reproduced on the S23U | cause unknown; waits for the next A07 log (`first draw` / `reupload` notes).
- **First-launch length**: the loading screen builds the selected level + every rig + the GPU bench; Goat geometry ~0.5 s of phone CPU; no measured A07 total | every new code-built body and denser level mesh lengthens it.
- **Level switch**: PLAY another level = full build 1.0–1.35 s on the S23U (est. 3–4 s on an A07), boulder / log meshes 375–500 ms of it | irregular boulder meshes land in exactly that part.
- **A07 thermal drift**: `late` 2 → 19 ms over 25 s at the same tier | AUTO caps to 30 fps; long levels (step 9) run mostly throttled.
- **Tier switch hitch**: shadows on / off recompiles every lit program | AUTO stepping mid-run shows as a one-off stall.
- **Relief on the canvas renderer**: `?r=canvas` draws patches as part of its ground slabs (ground colour, its own depth rows); bedded rock rows lost their lump strip there | the fallback renderer shows rocks as coarse bumps; needs a painter pass if canvas stays supported.
- **Relief meshes are static**: built once per level on the rut-free lane surface | a rut dug beside a root / ledge leaves the patch foot hanging a few cm; rocks do not dig, so rows / fields are safe.
- **Relief triangle count**: 20–37 k triangles per shipped level (rock rows), 72 k in dev_rocks, the same on every tier | long fields (step 9) on an A07-class GPU: add a far-distance mesh if the LOW tier needs it (collider stays as is).
- **Spotter**: draws bedded rocks (rows / fields) as a height plan; ledges and roots are not drawn | fine while they stay under 8 cm.

## Content / design
- **Unconfirmed calls (6a)**: surface mu = the PEAK (hooked = +25 % over the old numbers), `slip.vMin` 1.2 m/s, hook-up restores static bite at once, `boulder` class = rock logs | a different answer retunes surfaces and X1 baselines.
- **Unconfirmed calls (6b)**: presets 32 / 18 / 10 psi, rolling radius as gearing only (`roll` 0.98), a request on the move waits | same.
- **Surface data sources**: Wong / Caterpillar numbers read from secondary copies | a wrong table value gets baked into the step 9 levels.
- **Phone checks owed**: 6a in-game feel, 6b air look + hiss / compressor levels (set from an offline render) | feel problems found late land after levels are tuned on them.
- **Bridge clearance rule**: partial boulders need ≥ ~10 m from a bridge end (Bogger squeezed to |z| ≤ 0.45) and it is not a lint rule | zone-authored boulder fields (step 9) can break it silently.
- **Dev levels in the list**: `engine/manifest.js` `DEV_BUILD` true shows DEV Rocks / DEV Prep and starts DEBUG on | must be set false for a release build; nothing checks it.
- **Auto ledges are sparse**: shipped rock zones are short or steep, so only 1–4 ledges / lips land per level | step 9 rock slabs need ≥ 10 m of grade ≤ 0.35, or a `relief` stretch with `ledges` > 1.
- **Unconfirmed calls (6c)**: seed = opt-in; row stones 72–100 % of the old circle; undulation amplitudes; ledge / root sizes and spacing; rocks always grip as `rock` | a different answer re-shapes every seeded level.

## Later ideas
- **Loose rocks**: a few rocks per boulder field that shift under a tyre (as bodies); bedded rocks are ground (6c default) | needs body cost + a mesh that follows the body exactly; decide with step 9 authoring.

## Docs
- **Doc sizes**: renderer-gl, renderer-gl-detail, renderer-gl-perf, renderer-gl-art, tests are over the 12 KB target | they get read whole less often; split by topic at the next edit.
