# Architecture, game flow, glue

## Running
- Static ES-module browser game. No build, no npm.
- Serve: `python3 tools/serve.py` (no-cache; avoids stale modules on phones). Open `index.html`.
- planck is vendored in `engine/vendor/planck.mjs` (patched; see physics-tuning.md). No internet needed.
- URL: `?level=<id>&vehicle=<id>&atmo=day|dusk|overcast|night&fps=1`.
  - No `?level=` = level01, never the last played level (levelx `startSelection`). The vehicle is the stored last pick.
  - An unlisted `?level=` id (e.g. `dev_prep`) becomes the menu selection; `loadEntry` falls back to `levels/<id>.json`.
  - `atmo` otherwise random per `start()`.
- Units: m, kg, s, rad. +x forward, +y up, +z = truck right (near side in 2.5D).

## Modules
- `engine/trail.js` pure lateral-trail maths, shared by physics + renderer (steering-trail.md).
- `engine/physics.js` world, terrain, ruts, logs, bridges, water (physics-tuning.md).
- `engine/vehicle.js` truck, drivetrain, hardcore rules, steering (drivetrain.md, steering-trail.md).
- `engine/tuning.js` `TUNING` = the single tuning object (physics-tuning.md).
- `engine/rig.js` per-rig `tuning` block: `resolveRig`, `deriveRig`, tyre set `tyreSet` / `blendTyre` (vehicles.md, tyres.md). No DOM.
- `engine/overlay2d.js` (spotter overlay data, showroom backdrop paint, ATMOS), `fx.js`, `lights.js`, `spotter.js`, `rough.js` (renderer.md).
- `engine/render-math.js` shared render geometry + camera framing (both renderers + tests); `engine/renderer-gl.js` WebGL renderer, the only one (no WebGL = DEVICE NOT SUPPORTED load screen; renderer-gl.md).
- `engine/save.js`, `runrules.js`, `actions.js` (no DOM; save.md).
- `engine/hud.js`, `icons.js`, `haptics.js`, `tilt.js`, `wheels.js` (ui.md).
- `engine/audio.js` (audio.md).
- `engine/levelx.js` level-system keys (level-format.md).
- `engine/manifest.js` `FALLBACK_MANIFEST` mirrors `content.json` (static hosts have no dir listing; `mergeManifest`, test-checked).

## Glue (`index.html`, glue only)
- `color-scheme: only dark` meta + `:root` stop Chrome/Brave dark modes. Samsung ignores it, so start-screen metal text, tags and START are painted on canvas (hud.js `PAINT`).
- Loop: menu → fetch JSON → HUD `state` → `car.controls` → `phys.step(dt)` → `renderer.draw()` + `hud.update()` + `audio.update()`.
- `phys.events` → toasts, haptics (`HAPTIC` map), audio cues. `impact` events → `renderer.impact` + `audio.impact` + haptic.
- Top centre: `hud.setRunInfo('Level · STAGE n · Truck')`.
- Changing GRAPHICS while paused redraws one frame (`onGfx`): `setQuality` resizes and clears the canvas.
- Perf log: physics ms per frame (`[physics]` console every 10 s / over the 4 ms budget, `window.offroad.physMs`, DEBUG line).

## Frame loop
- Draws ≤ 60 fps (`frameCap || 60`, −6 ms slack: 120 Hz = every 2nd vsync). No render interpolation, so faster only judders.
- Vsync snap: dt within ±2.5 ms·n of n/60 → exactly 2n base steps; accumulator clamped (no hitches at speed).
- Frame dt ≤ `TUNING.sim.maxFrameDt` 0.05. Tab visible again = clock restart (no catch-up).
- `frame` wraps `frameBody`: while the FPS overlay is on (DEBUG / `?fps=1`) the stutter log (`engine/stutter.js`) gets begin / end per drawn frame (late, steps, physics ms, draw ms, per-system ms via `tNow` / `tAdd`, contacts); level load (`start`) pre-warms the renderer (logs at their settled poses: `settledDyn`) + audio, then `renderer.warmFrames` + `stut.pin()` (renderer-gl-perf.md). Start-screen showroom on LOW: no sim / draw once the rig is still (`srStill`).

## Run flow
- Finish = `x > level.finish.x` (+ `audio.jingle('finish')`). FINISH panel NEXT › = same truck, next manifest level (greyed on the last; key N).
- Start: `hud.resetControls()` in `start()` + `car.resetControls()` in ctor/`reset()`: 2WD, lockers open, range H, engine off.
- RESET tap → `recoverRun()` → `recover(0.9, heal)` + `park()`: frees ANY stuck state (flipped, wedged nose-up, chassis sunk into the ground / a rock, off the edge, stalled). Ignored while the truck is in a committed fall (`car.falling`), unless the failed panel is up.
  - Vehicle `RECOVER`: z back on the trail (±half), upright on the local grade (≤ `maxGrade` 0.6 rad) with the wheels down `lift` 0.12 m above the highest surface under the footprint (`_topAt`: ground + zone steps, rock polygons, logs / boulders, an intact bridge deck), zero motion.
  - `park(neutral)`: then N, engine off, brakes holding until the first gear; the player turns the key. Shifter locked by the level = stays in H, held until the first gas. `recover()` alone (tests, bots) leaves the engine running.
  - Wrecked (body ≥ `TUNING.run.wreck` 0.95) = no help, no use spent, toast 'restart the level'; the failed panel stays up.
  - Footprint within `margin` 0.35 m of a log / boulder / wall shelf it overlaps in z → first backs off along the trail in 0.25 m steps ≤ 8 m (never onto a bridge span / before spawn) to clear ground, else recovers in place.
  - `grace` 1.5 s after any recover = no impact damage / crash stall. Without it, lifting onto the boulder it hung on slammed it back down (+0.16 body per tap). Tests 'recover on a boulder', 'RESET tap'.
  - Recovery = the RESET-tap field-repair kit: 2 uses per run (`RunRules.useKit`, save.md), 0 = nothing. Recover keeps damage and fuel.
- FIELD REPAIR kit: each use heals `TUNING.run.heal` 0.6 of body/shock/axle-stress (snapped axles stay); count on the RESET icon (`hud.setKits`).
- HOLD RESET = restart (`reset()`: full repair, refuel). On a level with `checkpoints` hold = respawn at the last checkpoint (level-format.md).
- No other full restart besides the FINISH/FAILED panels and MENU → LEVELS → START.
- `fell-off` → camera follows, failed panel after `TUNING.run.failView` 0.8 s (`audio.jingle('fail')`, physics frozen).
- Bridge collapse: truck 2.2 m under the deck = LEVEL FAILED 'THE BRIDGE COLLAPSED'; RESET/RETRY restart.
- Time of day (`runAtmo`): rolled at launch and when a FINISHED run is played again; every retry / restart / respawn keeps it (`?atmo=` pins).

## Storage
- Everything is in ONE versioned save, `engine/save.js` (docs/save.md): per-level stars (3 goals per truck) + records (best time, lowest fuel burned, lowest damage, score), unlocks, kit uses, stats counters, settings (camera, HUD sizes, AUTO graphics, last level / truck). Old `o2d.*` keys are migrated once. Menu cards: vertical 3-star strip (`.card-stars`, `save.bests()` stars of the selected truck, `repaintStars()`); FINISH shows NEW BEST!.

## Builds
- `playtest` branch = main + `tools/make-playtest.sh` (no DEBUG, no 2D camera, dev folders stripped).
- Native wrapper hooks: `window.OffroadNativeHaptics`, `window.OffroadNativeAudio.createContext()`, `createAudio({context})` injection.
- Dev levels: `engine/manifest.js` `DEV_BUILD` (true = debug / playtest build) + `DEV_LEVELS` (`dev_rocks`, `dev_prep`); glue `withDevLevels(manifest)` appends them to the level list; the HUD DEBUG option starts on from the same flag. Release: set `DEV_BUILD` false (`?level=<id>` still loads them).
- Loading screen (every app start): `engine/loading.js` (classic script, canvas-painted, `window.o2dLoad` set / done) shows before the modules load; `index.html warmUp()` works behind it: art decoded + uploaded, the selected level (key = id: kept / parked for PLAY, renderer-gl-perf.md "Prewarm, warm frames, kept scenes, loads") + every rig built and drawn once offscreen, the AUTO GPU benchmark (first launch per device), samples decoded, showroom ready. Each part may fail or time out (art 12 s, samples 6 s) and the game still opens.
