# Relief: bedded rocks + terrain micro-relief (step 6c)

Files: `engine/relief.js` (pure math: build, lookups, mesh), `physics.js` (lanes, belly, surface, rope), `render-math.js` (`Terrain`), `renderer-gl.js` `_reliefMeshes`, `spotter.js`. Tuning: `TUNING.relief`, `TUNING.render.gl.relief`. Tests: tests-x1.md.

Rule: physics owns the shape, the renderer draws exactly it. Shapes come from level data + the level `seed`: the same on every run.

## Opt-in
- A level with an integer `seed` gets relief. No `seed` (test fixtures) = none: lanes, logs and results are bit-identical to before 6c (20 fingerprints, seeds stripped).
- `relief: false` = off for a seeded level.

## Level keys (level-format.md has the short form)
- `seed`: integer. Lint rule `relief` requires it on content levels.
- `fields [{x0, x1, kind 'boulders', density 0–1 (0.5), size 0.1–0.55 m (0.3), rough 0–1 (0.5), z0?, z1?, seed?}]`: a boulder field. `size` = the tallest rock; `density` = share of ground covered; `rough` = blocky / leaning / faceted. `z0 / z1` limit it across the trail (two staggered half-width fields = a cross-axle section). Not within 2.5 m of a bridge, not over water / `rough`, 3 m clear of checkpoints.
- `relief [{x0, x1, amount 0–2 (1), ledges 0–3 (1), roots 0–3 (1)}]`: scales the per-surface defaults over a stretch (`amount`: undulation height + feature count and height; `ledges` / `roots`: count only). 0 = none.
- `logs`: a full-width rock log that is not `free` and not a `formation` boulder is a bedded ROCK ROW: no body, a row of stones across the trail at its x (`isBedded`). Partial boulders (`z0 / z1`), formation boulders, wood and `free` logs stay bodies.
- Step 9 authoring = zones, never single bumps: a field per rock garden, a `relief` stretch where a surface should be calmer / rougher, rock rows where a ridge crosses the trail.

## Model
1. PATCHES: a height grid H ≥ 0 over columns `xs` (non-uniform) × uniform rows z. The surface is bilinear per cell: linear along x at any fixed z.
   - Every patch column is a lane vertex (`_buildGround` cut list), so a lane chain is the surface itself on a tyre's centre line.
   - Patches never overlap in x: overlapping sources share one grid (union columns, finest rows, max height).
   - Kinds: `row` (bedded log), `field`, `ledge` / `lip` (rock, auto), `root` (dirt, auto).
2. UNDULATION (`reliefNoise`): the 1–3 cm lane micro-noise × a per-surface share + two long octaves (4.6 m and 1.9 m along x, 2.6 / 1.3 m across) with per-surface amplitudes, eased to 0 on grades 0.25–0.55 and near bridges. Evaluated per lane vertex, linear between (same as the old micro-noise): no extra vertices, no extra cost per contact.

| surface | long ± | mid ± | micro share | features |
|---|---|---|---|---|
| dirt / grassdirt | 22 / 24 mm | 8 mm | 1 | roots, one per ~16 m (30–55 mm high, 0.16–0.28 m wide) |
| gravel / scree | 14 / 16 mm | 12 / 14 mm | 1 | none |
| rock | 8 mm | 6 mm | 1 | ledges, one per ~7 m where grade ≤ 0.35 (35–80 mm face, 1.5–4 m slab tilted back down); 30 % are lips (30–50 mm, 0.25–0.5 m long) |
| clay | 12 mm | 3 mm | 0.7 | none |
| sand | 16 mm | 2 mm | 0.4 | none |
| mud / deepmud | 6 mm | 0 | 0.5 | none |
| planks / logs / ice | 0 | 0 | 0.3 / 1 / 0.3 | none |

- A level's own surface name takes the stock name it contains (slickmud → mud).
- Ledges and roots run straight across the trail; their height varies across z (each lane meets its own). A slanted or jagged line needs a lane vertex every few cm over its whole band (15–24 columns, + 30 % step cost while a rig stands on one): `skew` / `jag` / `wander` exist in `TUNING.relief` and are 0.
- Ledges / roots keep out of: spawn ± 5 m, finish ± 4 m, checkpoints ± 3.5 m, bridges, refuel, water, `rough`, zone steps (`dy`) ± 2 m, logs, polygons, rows / fields.
- Real data used: measured washboard is ~2 cm peak to peak at 0.3–1 m wavelength; unpaved roads run IRI ~5 m/km freshly graded to > 20 m/km worn. Lane vertices are ≤ 0.5 m apart, so washboard is too short to model; the undulation is the long-wave part at the gentle end of that range. Rock, root and ledge sizes are trail-typical values, not from a dataset.

## Rock rows (from a bedded log)
- The old circle rests on the ground and is bedded by `embed`, as before. It is cut into stones 0.45–0.85 m wide across the trail (to |z| 2.95: no way round on the berm).
- One stone inside the trail top keeps the old circle exactly (same peak, no lean, no facets). The others: 72–100 % of its height (never taller than the circle stood), shifted ≤ 0.25 r along x, 85–115 % as long, crest leaning fore / aft, facets ± 8 %.
- Each stone is a dome across z (down to the ground at its sides, overlapping its neighbours by 5 %) and an oval in plan: stones stand apart, a tyre between two rides both shoulders.
- Columns every r / 5 (5–8 cm), rows every 0.1 m.

## Boulder fields
- Own jittered grid: columns 0.17 m ± 25 %, rows 0.14 m. Rocks: radius 0.25 + 1.3 × size (± 40 % per axis, turned ≤ 62°), height 45–100 % of size, round or blocky, leaning, flat-topped by `rough`; rubble 0.1–0.22 m × 4–11 cm between them.
- Faces clamped: along x ≤ 54° (size > 0.34 m: ≤ 43.5°, the 45° rule), across z ≤ 54° (a tyre steered into a rock's side rides up it: the flank sets how hard). Ends fade over 1.5 m.

## Physics
- Tyre lane: `_noiseAt` = `reliefNoise` + `reliefTyre` (the highest of 5 lines across the tread, half width − 3 cm) + rough. Cached per lane vertex with its z slope, like the micro-noise.
- Belly lane: `reliefSpan` = the highest patch point under the body section (exact: rows + the span ends), tilted with the roll; the body high-centres on a rock in any lane.
- Surface: a tyre on a bedded rock higher than 1.5 cm grips as `rock` whatever the ground is (no rut digging there). Ledges / roots keep the ground's surface.
- Winch rope (`ropeTop`) lies on the patches; a RESET / recover (`_topAt`) sets the rig down on top of them.
- Not in the shared ground chain: loose bodies (logs, planks) do not feel patches. Keep them apart (lint keeps fields off bridges; `keepOuts` keeps auto features off logs).

## Drawn = touched (test 'relief: mesh = physics', hard limits)
- Mesh (`reliefMesh`): 4 triangles per cell around a centre vertex on the surface; a twisted cell is split n × n (n ≤ 4) until the fan is within `meshTol` 3 mm. Measured: mesh vs surface ≤ 2.5 mm; lane collider vs mesh on a tyre's centre line ≤ 2.8 mm (limit 5 mm; before 6c a boulder mesh could be 60 mm off).
- A 0.3 m tyre rides the highest of its tread lines: it never sinks more than 2.7 mm into drawn rock (limit 5 mm). Between two columns the lane is a straight line between two highest-of-5 heights: over a notch between two stones it lies up to 52 mm above the notch floor (mean 0.1–0.24 mm), a place no tyre reaches. What counts is where a wheel rests: a 0.4 m wheel (smaller than any rig's) lowered onto the lane and onto the drawn mesh sits within 2.5 mm on the shipped levels, 9.6 mm in the dev field (limit 10 mm).
- The drawn tyre squash (GL `_squash`) samples the same 5 tread lines on a patch, so a tyre whose shoulder meets a stone is flattened against it, not drawn through it.
- `getStatic().logSpans` = every level log (bodies + bedded rows, x / r): edge props keep clear of them as before.
- GL: one mesh per patch on `Terrain.surfY0` (the lane surface without patches); ground-level vertices sit 4 mm under it (no z-fight), a skirt closes rocks cut by the near rim. Rows / fields: boulder art blended with rock, a tone per stone, contact AO. Ledges: the rock class. Roots: `_gmat('log1', run soil class)`: bark (gcA = `rootBark` x shade, a multiplier like the logs, not an absolute colour: that read near-black) blended with the run's own soil texture (gcB = its tint x `rootLift`) by `rootSoil` (patches + low flanks); no cast shadow. Was a black line across the trail.
- Tiers: the geometry is the same on every tier (test 'webgl relief'); tiers only change materials / shadows as for all ground.
- `Terrain.surfY` includes the patches (tyre squash, contact shadows, rope, props); `nodeY` (the trail-top mesh) does not.
- Spotter: boulder fields with rocks ≥ 0.2 m are a hazard (AUTO shows the inset); bedded rocks are drawn as a height-shaded plan.

## Cost
- Bedded rows remove 7–13 bodies per shipped level. Patch columns add lane vertices only inside patches (rows 15–19 each, ledges / roots 4–6).
- `_laneFill` exact skip: a tyre lane whose z / width / side height and the rut grid are unchanged since a window was filled has nothing to move (driving straight, parked): same numbers, 20 fingerprints identical.
- The belly lane skips the vertices of patches lower than `bellyMin` 0.12 m (it never reaches ledges / roots) and takes the line between its sampled neighbours.
- Timing on the phone is noisy (separate runs of the same code differ up to 30 %): compare A/B in one process, alternating per case. Numbers: tests-relief.md.

## Dev level
- `levels/dev_rocks.json` (`?level=dev_rocks`; in the level list in debug builds: `engine/manifest.js` `DEV_BUILD`, `DEV_LEVELS`): roots x 3–25, boulder field x 26–56 (size 0.28), rock slab with ledges x 58–75, cross-axle x 76.5–90.5 (two staggered half-width fields, size 0.34), tall field x 97–126 (size 0.4, on a 5° climb), rock rows x 132–148 on gravel, finish x 170. Checkpoints 20 / 70 / 93.5 / 160, six winch anchors. Generator: scratch `mkdev.mjs` (not in the repo); edit the JSON directly.
