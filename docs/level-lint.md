# Level lint (`tools/level-lint.js`)

Every STATIC content rule lives here (no physics, no DOM, ~0.3 s for all levels). `node tools/level-lint.js [scope ids]` prints one `PASS|FAIL lint <scope>` line per level / truck / `manifest` / `strings` and a line per failing rule; exit 1 on any FAIL. The `lint` test tier (`tests/physics-tests.js --tier lint`) runs the same `lintAll()` on every `content.json` level, plus a fixture test that every rule fires on a bad level.
- All numbers are named in `LIMITS` (top of the file); the physics content test imports `LIMITS.fuel.per100m` and `CRAWL_FUEL` from it. Change a limit there, never inline.
- A rule row = `{scope, rule, ok, detail}`; add a rule in `lintLevel`, and a fixture line in the test `lint: every rule fires` (it fails if a rule cannot fire).

## Rules (per level; rule id → what it checks)
- `ground`: runs chain continuously, finish after spawn, at least one allowed rig.
- `stages`: exactly `stages.count` (5) posts named `STAGE n`, ascending, inside (spawn, finish).
- `length`: finish − spawn within `length.level` [245, 700] m (`tutorial: true`: [120, 1000]).
- `section-len`: stage-to-stage spans (or the level's `sections [{x}]` start points, each to the next, the last to the finish) within `section.len` [25, 110] m. The last post → finish run-out is not a section.
- `section-kit` (tutorial levels only): every section has ≥ 1 `checkpoints` entry and ≥ 1 `signs` entry inside it.
- `flats`: a bare flat (slope < 3 %) longer than `flat.maxBareM` (6 m) past the spawn pad needs `rough`; refuel zones, checkpoints (± 3 m) and bridge spans are exempt.
- `rough`: x0 < x1, amp 0.02–0.30, wave 0.4–3, style wave | lumps | roots | potholes.
- `relief`: an integer `seed`; `relief` = false or stretches with amount 0–2, ledges / roots 0–3; `fields`: kind boulders, ≥ 3 m long, density 0–1, size 0.1–0.55, rough 0–1, z0 < z1, ≥ 2.5 m clear of a bridge, not over water or `rough` (relief.md).
- `bridge-wood`: every bridge names its plank pack `wood: 'brown' | 'grey'` (GL deck + approach slabs, visual only).
- `wood`: a log's `wood` (GL bark variant, visual only) is 'a' or 'b' and only on wood logs (not rock).
- `kit`: split lanes (zones side L and R), ≥ 3 embedded rocks, ≥ 2 off-camber zones. `line-choice` (non-tutorial): ≥ 3 walls in both lanes, ≥ 3 kinds of line choice.
- `faces`: rising faces steeper than `face.deg` (45°) and taller than `face.wheelFrac` (0.9) × the smallest ALLOWED rig's wheel radius (ground runs + full-width zone steps, bridge gorges exempt): at most one, tagged in `obstacles` within 1.5 m (`winch-required` with its anchor | `truck-gated` | `mash-gate`); tutorial levels: exactly one `winch-required`. The detail lists every face: x range, height, tag.
- `step-height`: a tagged face is no taller than `face.maxH[tag]`.
- `slope-grip` (WARN, never fails; printed as `WARN` lines and as an `info` line in the lint test): every stretch of ground steeper than atan(surface mu) + `slope.tolDeg` (0.5°) that is ≥ `slope.minLen` (1 m) along the ground or rises / drops ≥ `slope.minRise` (0.25 m). Surface = the run's or a full-width zone's; caps: rock 46.4°, dirt 40.4°, gravel 35.8°, mud 14.6°. A tagged face is listed with its tag. `steepSlopes(lv)`, `surfacesOf(lv)`. The list is the to-do for the level rebuild; a rig climbs past a cap only hooked up (× 1.25) or on momentum.
- `gap`: no unbridged ditch deeper than `gap.depthWheelFrac` (0.5) × the smallest wheel radius, ≤ `gap.maxWidth` (3 m) wide, with both walls steeper than `gap.wallDeg` (smooth dips are not gaps).
- `anchors`: ≤ 3, each at a hang-up (rut-able surface / off-camber zone / ≥ 20° 3 m climb within 14 m before), none in stage 1 (tutorial + level01 excepted).
- `anchor-dist`: a tagged obstacle's `anchor` lies ahead of it within 14 m and `anchor.crest` [0, 14] m past the face crest.
- `signs`: icon exists, layer edgeFar | far, no literal `text`, `key` exists in `strings/en.json` and its text is ≤ 12 uppercase ch; refuel zones valid.
- `checkpoints+edges`: `checkCheckpoints` (slope ≤ 8°, clear ± 3 m) and `checkEdges`.
- `fuel-plan`: the longest leg between fuel stops (spawn, refuel zone centres, finish) at `fuel.plan` (9 % of a stock tank per 100 m) leaves `fuel.endReserve` (10 %) in the smallest allowed tank. The MEASURED burn band (`fuel.per100m` [1.5, 14]) is checked by the physics content test.
- `stuck-tips` (non-tutorial): every stage has a `stuck` tip ≤ 70 ch and no crossing `hint`. `icon-only` (level01 + tutorial): no stage `hint` / `stuck`. `tutorial-glows` (level01): the stage glows teach key, wheel, 4WD, shifter, F / R locks, winch.
- Global rows: `manifest mirror` (engine/manifest.js = content.json), `card-text` lengths, per truck `schema` (keys, 2 axles, convex parts ≤ 8 pts), `strings en` (every sign key used exists, every `sign.*` text fits).

## Strings
- `strings/en.json` = flat `{key: text}`; sign keys start `sign.`. `engine/strings.js` `setStrings(table)` / `str(key)`; the glue loads the file (missing = no text, the icon still reads). Levels hold `signs [{x, layer, icon, key}]`; the renderer draws `str(key)`.
- A new language = a new file with the same keys (future language pack).

## Expected failures
- `level01: faces`: two winch walls (see docs/tests.md expected failures).
