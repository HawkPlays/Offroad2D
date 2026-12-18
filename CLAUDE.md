# LOCK THE DIFF

Static ES-module browser off-road crawler game. No build, no npm.
Keep CLAUDE.md under 6 KB; details go in docs/
Each docs/ file stays focused, ideally ≤ 12 KB: split it by topic when it grows beyond that. Update facts in place; never append history.

## Run
- Serve: `python3 tools/serve.py` (no-cache), open `index.html`.
- URL: `?level=<id>&vehicle=<id>&atmo=day|dusk|overcast|night&fps=1`. WebGL only (no WebGL = DEVICE NOT SUPPORTED).
- Units: m, kg, s, rad. +x forward, +y up, +z = truck right (near side in 2.5D).

## Core rules
- `index.html` is glue only. Game logic lives in `engine/`.
- `engine/physics.js`, `vehicle.js`, `rig.js`, `trail.js`, `fx.js`, `levelx.js`, `rough.js`, `relief.js` have no DOM.
- All tuning numbers go in `engine/tuning.js` `TUNING` (or the truck JSON).
- Render code never changes physics. The sim must stay deterministic (future ghost replays): same level + same input stream = identical state. No Math.random / Date.now / frame-rate-dependent code in the sim (smoke test `determinism: a recorded input`).
- World text (sign labels) = keys into `strings/en.json` (≤ 12 uppercase ch), never literals in a level.
- `engine/vendor/planck.mjs` is a PATCHED planck. Never replace or upgrade it with stock planck.
- New level or truck = one JSON + a `content.json` entry mirrored in `engine/manifest.js` `FALLBACK_MANIFEST`.
- UI is icon-first (the player is a non-reader). Only numbers, names and short tips are text.
- Canvas-paint start-screen text (Samsung dark mode recolours CSS/SVG).
- No backdrop-filter during play; per-frame HUD changes are transforms only.
- New momentary HUD actions (kit, tow, …) go through `engine/actions.js`, never straight from a button or key.
- Shifts never get refused: a too-fast request pends and engages once allowed.
- Released steering keeps the heading (no yaw self-centring).
- Level obstacle faces ≤ 45°, except one tagged winch wall or mash gate per level.
- A plain trail-edge lip never holds the truck (geometry). Only a level `edges` type `barrier` may (level-format.md). The gas-off edge hold is brakes (holds-braking.md).

## Tests
- Every test is tagged `[system, tier]`. Tiers are cumulative: `lint` (no physics, < 30 s) ⊂ `smoke` (one short run per system, target < 5 min) ⊂ `full` (merges only).
- `node tests/physics-tests.js --tier lint|smoke|full` (default full); `--list` shows name / system / tier; `--jobs N` = N worker processes.
- Static level / truck / strings rules: `node tools/level-lint.js [level ids]` (limits in `LIMITS`, docs/level-lint.md).
- Related tests: `node tests/physics-tests.js --only <words>`; regex filter `O2D_ONLY=<regex>`.
- Full suite: run in the background (`--jobs 2` or 3); exit 1 on any FAIL. Times: docs/tests.md.

## Work rules
- Small fixes go straight to `main`.
- Run lint after a level edit, smoke after an engine change, only related tests (`--only`) while iterating.
- Run the full suite only for major changes or before merging a branch.
- Device is low-memory (Termux): lean Chromium, node tests first, numbers over shots.
- Lean context: `grep -n`, then read ≤ 40-line ranges; no binary/base64 output; tests show only PASS/FAIL lines; ≤ 3 cropped shots; read only needed memory.
- `tools/make-playtest.sh` deletes tests/, tools/, refs/, docs/ and CLAUDE.md: run it only in a throwaway checkout.

## Docs index (docs/, read only what the task needs)
- `architecture.md`: modules, glue loop, frame loop, run flow (reset, recover, repair, finish), localStorage keys. Read first.
- `drivetrain.md`: gears, shifting, 4WD, lockers, fuel, ignition, damage, stalls, brake dive, Vehicle API. For driving / the engine.
- `holds-braking.md`: engine braking (engDrag), gas-off start/flat/edge holds, stiction slope hold. For creep, holds, descents.
- `physics-tuning.md`: TUNING keys, stepping, patched planck, suspension, weight transfer, ruts, logs, bridges, water. Read before physics numbers.
- `steering-trail.md`: 2.5D lateral trail, steering + heading limit, edge lip and falls. For steering, z, falls.
- `lanes-walls.md`: per-wheel lanes, belly, partial boulders / side walls, chassis z span. Read for cross-trail collisions.
- `level-format.md`: level JSON, content.json, level-system keys (controls, checkpoints, rough, water, props, signs), obstacle rules, levels. Before level edits.
- `vehicles.md`: trucks, truck JSON + `tuning` block, showroom.
- `renderer-gl.md`: the WebGL renderer, FPS overlay, render-math, camera, pose, wheels. For any GL work.
- `renderer-gl-fx.md`: particles. `renderer-gl-scene.md`: water, wet, signs, flags, spotter, shake, falls.
- `renderer-gl-props.md`: trail-edge props + atlas. `renderer-gl-dress.md`: pump, marks, level props, antenna, glass. `renderer-gl-perf.md`: tiers, AUTO, stutter log, costs.
- `renderer-gl-detail.md`: displacement, logs, stones, bridges, anchors, tyres. `renderer-gl-goat.md`: Goat.
- `renderer-gl-rigkit.md`: kit. `renderer-gl-rigs.md`: rigs. `rig-models-rules.md`: look rules.
- `renderer-gl-art.md`: GL art pipeline (`assets/raw` -> `tools/process-assets.mjs` -> `assets/gl`), ground material, face, logs / boulders, lights, shadows.
- `renderer.md`: overview, overlay2d.js (spotter data, showroom paint, ATMOS), camera framing, shared fx.
- `save.md`: save blob (stars, records, unlocks, stats, settings), run rules (stars, RESET kit, drivable floor, tow), input action layer. Read for progress, RESET / TOW, HUD actions.
- `ui.md`: HUD, menus, panels, steering input, horn, controls layout, gauges, haptics.
- `audio.md`: audio API, engine + world sounds, impacts, horns.
- `tests.md`: tiers, commands, filters, helpers, coverage, bot rules.
- `tyres.md`: grip, tyre set, surfaces, air. `tests-x1.md`: X1 drives, hard limits.
- `rigs.md`: rig identity, model 7, rig-derive; `tests-rigs.md`; `step7-status.md`.
- `relief.md`, `tests-relief.md`: level `seed`, bedded rocks, `fields`, relief, dev levels.
- `level-lint.md`: rules + named limits, `sections`, strings. Read before editing a level or a rule.
- `WATCHLIST.md` + `watchlist-<physics|tests|render|content>.md`: risks found, not changed: add new ones, fix only if urgent.
