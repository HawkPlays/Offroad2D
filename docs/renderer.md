# Renderer overview, camera, shared fx, spotter

The game has ONE renderer: WebGL, `engine/renderer-gl.js` (renderer-gl*.md). The 2D canvas renderer (`renderer.js`, `?r=canvas`, the flat 2D camera, the canvas debug overlay, the render-angle harness) is gone. No WebGL (the `RendererGL` constructor throws) = the load screen paints DEVICE NOT SUPPORTED (`engine/loading.js` `o2dLoad.unsupported()`, phone icon + red cross, canvas-painted) and the glue stops.

Files: `engine/renderer-gl.js` + `gl-*.js`, `engine/render-math.js` (shared geometry + camera framing, no DOM, node-tested), `engine/overlay2d.js` (2D canvas helpers), `engine/fx.js` (pure, node-tested), `engine/lights.js`, `engine/spotter.js`. Render code never changes physics.

## overlay2d.js
- `Overlay2D(canvas, {atmo, alpha})`: the spotter inset's data side on a 2D overlay canvas above the GL view (renderer-gl `_spot`): `setLevel(static)` (render-math `Terrain`, ground runs with `top` / `cap` colours, puddles seeded by level name, gorge rivers), `setVehicle(shape)` (paint colours, per-kind chassis boxes), `setAtmosphere`, `groundY`, `_surfColor` (gradeHex, cached), `resize` (`q.dpr` set by GL). Never draws the world.
- Showroom backdrop painters `paintShowroomBg / paintShowroomTrack / paintPlatform(S, …)` (S = {ctx, w, h, _srG}): static 2.5D paint → one GL texture (renderer-gl `Backdrop.showroom`).
- Look tables: `ATMOS` (sky, ridges, tint, sun, stars, lamp per atmosphere; GL lights its scene to them), `SKY_LAYERS`, `gradeHex` (terrain colour grade), `mix`.

## Camera (render-math `camFollow`, used by GL)
- `viewHeight` 8.3 m, speed zoom 1 → 0.75 at 55 km/h (`zoomStep`, `zoomTau`), anchor 0.46/0.5, ty = y + 0.3 + 1.6·sin(pitch).
- Critically damped spring (`fx.camera.lag` 0.15 s, zeta 1) on x/y, look-ahead `lookBase` 2.0 + `lookSpeed·speed` (±`lookMax`). Reverse: R selected or rolling back (speed < −0.4) swings the look `lookBase` behind the truck, eased by `revTau` 0.6 s both ways (test 'camera reverse', lint).
- Winch framing (`fx.winchAnchor` + `fx.anchorLook`): winch hooked, or an anchor ahead within rope reach of the drum → the target shifts so the anchor sits `anchorMargin` 1.5 m inside the screen edge, the truck keeping `truckMargin` 2.5 m from the other edge (truck wins); eased by `anchorRate` 2.5/s (`_ancK`). In R only an anchor behind pulls.
- Finish line: the glue cuts gas / steer / winch / own brake and holds `TUNING.run.finishBrake` 0.22 (runrules `finishControls`): the truck rolls to a stop (test 'finish line', smoke).

## Shared body / lamp fx (fx.js)
- Engine start (`createBodyFx`, `TUNING.fx.body` crankDeg / catch*): body ROLL only (a crankshaft can only twist the body): ~0.1° tremor while cranking, one damped ~1.3° twist as it catches (peak 65 ms, gone by ~0.35 s, never swings back), fine shiver; a cold engine (first start, warm after ~40 s running) stumbles a little longer. `catchPuff` exhaust puffs (`caught`). Instant starts (respawn, showroom) show none. Test 'fx lint: engine start'.
- Headlight level = `fx.js lampLevel` (`TUNING.fx.body`): running 1, stalled `stallLamp` 0.65, key off 0, cranking `crankLamp` 0.5 sagging with the starter pulses, subtle flicker only while the lug meter (`hardcore.lugStall`) climbs toward a stall.
- `fx.createImpactFx()` maps `impact` events → {k, trauma ≤ `shakeMax`, dust, snd, vib}; one per kind per 80 ms. Camera shake: renderer-gl-scene.md.

## Spotter (`engine/spotter.js`)
- Top-down inset, shapes only, drawn on the Overlay2D canvas. Box left under MENU/RESET above the steering cluster, gauge width × 0.52. View z eases to the truck (clamped at the rim).
- `SPOT`: framing centred on the yawed rig footprint + `lead` 1.1 m toward travel; view ≥ `span` 9.6 m; `near` 4.5 / `past` 2.2 (AUTO trigger), crawl `speed` 5 m/s, fades.
- Draws grass, relief, zones (|dy| ≥ 0.12), puddles, gorge + planks, boulders/ridges/trunks, drop-off borders, steep steps, rig with steered fronts, night throw. `_wedge` warm arc when a tyre pushes a steep face at low speed.
- `spotHazards(level)`, `spotWanted` (+ any tyre within `SPOT.edge` 0.45 m of the rim), `Spotter.draw(r, v, dyn, box, mode, dt)`. Mode `ui.spot` AUTO|ON|OFF. Test 'spotter overlay (Overlay2D)' (smoke).

## DEBUG setting
- Pause-panel DEBUG tile / G (on in debug builds): the FPS number + copyable stutter log (renderer-gl-perf.md). The old per-wheel canvas overlay is gone (WATCHLIST).
