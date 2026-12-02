# Architecture, game flow, glue

## Running
- Static ES-module browser game. No build, no npm.
- Serve: `python3 tools/serve.py` (no-cache; avoids stale modules on phones). Open `index.html`.
- planck is vendored in `engine/vendor/planck.mjs` (patched; see physics-tuning.md). No internet needed.
- URL: `?level=<id>&vehicle=<id>&cam=2d|2.5d&atmo=day|dusk|overcast|night`.
  - No `?level=` = level01, never the last played level (levelx `startSelection`). The vehicle is the stored last pick.
  - An unlisted `?level=` id (e.g. `dev_prep`) becomes the menu selection; `loadEntry` falls back to `levels/<id>.json`.
  - `atmo` otherwise random per `start()`.
- Units: m, kg, s, rad. +x forward, +y up, +z = truck right (near side in 2.5D).

## Modules
- `engine/trail.js` pure lateral-trail maths, shared by physics + renderer (steering-trail.md).
- `engine/physics.js` world, terrain, ruts, logs, bridges, water (physics-tuning.md).
- `engine/vehicle.js` truck, drivetrain, hardcore rules, steering (drivetrain.md, steering-trail.md).
- `engine/tuning.js` `TUNING` = the single tuning object (physics-tuning.md).
- `engine/renderer.js`, `fx.js`, `lights.js`, `spotter.js`, `rough.js` (renderer.md).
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

## Run flow
- Finish = `x > level.finish.x` (+ `audio.jingle('finish')`). FINISH panel NEXT › = same truck, next manifest level (greyed on the last; key N).
- Start: `hud.resetControls()` in `start()` + `car.resetControls()` in ctor/`reset()`: 2WD, lockers open, range H, engine off.
- RESET tap → `recoverRun()` → `recover(0.9, heal)`: frees ANY stuck state (flipped, wedged nose-up, chassis sunk into the ground / a rock, off the edge, stalled). Ignored while the truck is in a committed fall (`car.falling`), unless the failed panel is up.
  - Vehicle `RECOVER`: z back on the trail (±half), upright on the local grade (≤ `maxGrade` 0.6 rad) with the wheels down `lift` 0.12 m above the highest surface under the footprint (`_topAt`: ground + zone steps, rock polygons, logs / boulders, an intact bridge deck), zero motion, engine started (unless dry).
  - Footprint within `margin` 0.35 m of a log / boulder / wall shelf it overlaps in z → first backs off along the trail in 0.25 m steps ≤ 8 m (never onto a bridge span / before spawn) to clear ground, else recovers in place.
  - `grace` 1.5 s after any recover = no impact damage / crash stall. Without it, lifting onto the boulder it hung on slammed it back down (+0.16 body per tap). Tests 'recover on a boulder', 'RESET tap'.
  - Recovery is unlimited. Recover keeps damage and fuel.
- FIELD REPAIR (`REPAIR`): heals 0.6 of body/shock/axle-stress (snapped axles stay). Ready at run start, recharges `REPAIR.cool` 120 s of run time after use, not spent with nothing to fix. RESET border amber + fill bar while charging (`hud.setRepair(f)`).
- HOLD RESET = restart (`reset()`: full repair, refuel). On a level with `checkpoints` hold = respawn at the last checkpoint (level-format.md).
- No other full restart besides the FINISH/FAILED panels and MENU → LEVELS → START.
- `fell-off` → camera follows, failed panel after 1.6 s (`audio.jingle('fail')`, physics frozen).
- Bridge collapse: truck 2.2 m under the deck = LEVEL FAILED 'THE BRIDGE COLLAPSED'; RESET/RETRY restart.

## Storage (localStorage)
- `o2d.bests` `{levelId: {time, vehicle, score, vs {vehicleId: score}}}`. Stars are PER TRUCK: the menu strip reads `vs[selected truck]` via `repaintStars()`, re-run on truck pick. Old entries without `vs` show their stars on every truck.
- Menu cards: vertical 3-star strip at each level card's right edge (`.card-stars`, `starsOf(best score)`; old time-only bests = 1, unplayed = empty outlines). FINISH shows NEW BEST!; par = level `par` s.
- `o2d.cam` camera mode, `o2d.ui` HUD settings, `o2d.gfx2` AUTO graphics memory, `o2d.unlocksDone` completed control-lock levels.

## Builds
- `playtest` branch = main + `tools/make-playtest.sh` (no DEBUG, no 2D camera, dev folders stripped).
- Native wrapper hooks: `window.OffroadNativeHaptics`, `window.OffroadNativeAudio.createContext()`, `createAudio({context})` injection.
