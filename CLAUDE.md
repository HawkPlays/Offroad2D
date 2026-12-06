# LOCK THE DIFF

Static ES-module browser off-road crawler game. No build, no npm.
Keep CLAUDE.md under 6 KB. New details go into the right docs/ file.
Each docs/ file stays focused, ideally ≤ 12 KB: split it by topic when it grows beyond that. Update facts in place; never append history.

## Run
- Serve: `python3 tools/serve.py` (no-cache), open `index.html`.
- URL: `?level=<id>&vehicle=<id>&cam=2d|2.5d&atmo=day|dusk|overcast|night`.
- Units: m, kg, s, rad. +x forward, +y up, +z = truck right (near side in 2.5D).

## Core rules
- `index.html` is glue only. Game logic lives in `engine/`.
- `engine/physics.js`, `vehicle.js`, `trail.js`, `fx.js`, `levelx.js`, `rough.js` have no DOM.
- All tuning numbers go in `engine/tuning.js` `TUNING` (or the truck JSON).
- Render code never changes physics. Physics is deterministic (no Math.random).
- `engine/vendor/planck.mjs` is a PATCHED planck. Never replace or upgrade it with stock planck.
- New level or truck = one JSON + a `content.json` entry mirrored in `engine/manifest.js` `FALLBACK_MANIFEST`.
- UI is icon-first (the player is a non-reader). Only numbers, names and short tips are text.
- Canvas-paint start-screen text (Samsung dark mode recolours CSS/SVG).
- No backdrop-filter during play; per-frame HUD changes are transforms only.
- Shifts never get refused: a too-fast request pends and engages once allowed.
- Released steering keeps the heading (no yaw self-centring).
- Level obstacle faces ≤ 45°, except one tagged winch wall or mash gate per level.
- A plain trail-edge lip never holds the truck (geometry). Only a level `edges` type `barrier` may (level-format.md). The gas-off edge hold is brakes (holds-braking.md).

## Tests
- Related tests: `node tests/physics-tests.js --only <words>`.
- Regex filter: `O2D_ONLY=<regex> node tests/physics-tests.js`.
- Full suite (~33 min): run in the background; exit 1 on any FAIL.

## Work rules
- Small fixes go straight to `main`.
- Run only the related tests (`--only`).
- Run the full suite only for major changes or before merging a branch.
- Device is low-memory (Termux): one lean Chromium, node tests first, numbers over screenshots.
- Lean context: `grep -n`, then read ≤ 40-line ranges; no binary/base64 output; tests show only PASS/FAIL lines; ≤ 3 cropped shots; read only needed memory.
- `tools/make-playtest.sh` deletes tests/, tools/, refs/, docs/ and CLAUDE.md: run it only in a throwaway checkout.

## Docs index (docs/)
- Read only the docs/ files the task needs.
- `architecture.md`: modules, glue loop, frame loop, run flow (reset, recover, repair, finish), localStorage keys. Read first for any glue or flow change.
- `drivetrain.md`: gears, shifting, 4WD, lockers, fuel, ignition, damage, stalls, brake dive, Vehicle API. Read for anything about driving or the engine.
- `holds-braking.md`: engine braking (engDrag), gas-off start/flat/edge holds, stiction slope hold. Read for creep, holds, descents.
- `physics-tuning.md`: TUNING keys, stepping, patched planck, tyres, suspension, weight transfer, ruts, logs, bridges, water physics. Read before touching physics numbers.
- `steering-trail.md`: 2.5D lateral trail, steering + heading limit, edge lip and falls. Read for steering, z or falling off.
- `lanes-walls.md`: per-wheel lanes, belly, partial boulders / side walls, chassis z span. Read for collisions across the trail.
- `level-format.md`: level JSON, content.json, level-system keys (controls, checkpoints, rough, water, props, signs), obstacle rules, shipped levels. Read before editing or adding a level.
- `vehicles.md`: truck list, truck JSON, per-truck tuning, showroom. Read before editing or adding a truck.
- `renderer-painter.md`: 2.5D depth-sorted painter and the full draw order. Read for any draw-order / occlusion work.
- `renderer.md`: renderer API, quality/AUTO, camera, 2.5D draw order, terrain look, lights, FX, spotter, debug overlay. Read for visual work.
- `ui.md`: HUD, menus, panels, steering input, horn, controls layout, gauges, haptics. Read for HUD or input work.
- `audio.md`: audio API, engine sound, world sounds, impacts, horns. Read for sound work.
- `tests-render.md`: render-angle harness (static + live phone-size checks). Read for render tests.
- `tests.md`: test commands, filters, helpers, coverage, bot rules. Read before writing or running tests.
