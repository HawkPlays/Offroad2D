# Renderer, camera, effects, spotter

Files: `engine/renderer.js` (plain data + trail.js), `engine/fx.js` (pure, node-tested), `engine/lights.js`, `engine/spotter.js`, `engine/rough.js`. Render code never changes physics.

## API
- `Renderer(canvas)`: `setLevel({...static, logDefs, bridges})`, `setVehicle({...shape, paint, look})`, `setAtmosphere(name?)`, `setQuality(auto|low|med|high)`, `resize()`, `clearFx()`, `setShowroom()` (after setLevel) + `showroomSwap()` (0.35 s fade), `setCheckpoints`, `checkpointPass(i)`, `impact(f)`, `lockKick()`, `onKick`.
- `draw({vehicle, dyn, debug, dt, cam?, info, showroom?{x,y,ppm}})`. Showroom: `_showroomBg`, glass `_platform`, truck, `_reflect`, `_showroomLight`; no terrain/FX.
- The `draw` wrapper applies render-only pitch (`pitchGain`, physics-tuning.md) and body fx, then restores every touched field.

## Quality and perf
- `QUALITY` tiers {dpr cap low 1/med 1.5/high 2, detail, fx cap 70/130/180}.
- AUTO `_autoTick`: 60-frame windows vs ref = lowest median clamped to [1/60, 1/`minHz` 55] s. The 16.7 ms floor matters: glue draws ≤ 60 fps, so on 90/120 Hz screens the raw lowest median was the vsync interval and every window read 'lagging' (stuck on LOW).
- 2 lagging windows (mean > 1.06× refresh) = one `NOTCHES` step down + that notch becomes the ceiling; 10 smooth windows = step up below it; 4 s cooldown; gaps > 100 ms ignored.
- (Canvas renderer. GL tiers + AUTO: renderer-gl-perf.md, memory in `o2d.gfx2.gl`.) Memory `o2d.gfx2` {dpr, ceil, lite, cap, age} (`autoMemory`/`onAutoMemory`); every `relax` 3 launches without a step down undoes one step (cap → lite → ceiling). At 1× it sheds detail once (`q.lite`: fx 70, thinned flora; manual LOW = lite), then `q.cap` 30 fps. Mid-run = resolution/detail only.
- Logs `[auto]` per window (first 12 + bad ones); `renderer.autoLog` last 40.
- Hot paths: batched paths (one fill per colour), no per-frame garbage (typed hull buffers, `groundY` binary search, `_slabDetail` bitmask), per-slab profile `g.pb`, cached sky gradients `_skyG`. No per-frame gradients/shadowBlur/filters in lights.

## Camera
- `viewHeight` 8.3 m, speed zoom 1 → 0.75 at 55 km/h (`zoom`, `zoomTau`), anchor 0.46/0.5, ty = y + 0.3 + 1.6·sin(pitch).
- Critically damped spring (`fx.camera.lag` 0.15 s, zeta 1) on x/y, look-ahead `lookBase` 2.0 + `lookSpeed·speed` (±`lookMax`); reversing (speed < −0.4) eases `lookBase` out over `revTau` 0.6 s so the truck stays framed.
- No tyre contact shadows (removed; redo at the tyre air step). Far-lane tyres get a dark veil (`render.farTyre`).
- Bridge planks that stood still ≥ 3 frames are drawn into an offscreen sprite (`_plankDraw`, `_pkc`) and stamped with one drawImage; moving planks draw direct.
- Winch framing (`fx.winchAnchor` + `fx.anchorLook`): winch hooked, or an anchor ahead within rope reach of the drum → the target shifts so the anchor sits `anchorMargin` 1.5 m inside the screen edge, the truck keeping `truckMargin` 2.5 m from the other edge (truck wins); eased by `anchorRate` 2.5/s (`_ancK`).
- Level art: anchors `kind` tree = trunk + canopy + strap ring at `a.y` (`_anchorArt`, 2D + 2.5D far edge); refuel zones = fuel pump (`_pump`); rock paint `marks` (`_markY`, `_mark`: 2.5D sheared into the ground plane, prop item after the rocks).
- `_heave` landing dip (1.6 Hz), body roll sway `_brS` (1.4 Hz; `_rollDz` re-rolls the depth vector so caps/decor/window stay on one face).
- `cam '2.5D'`: screen = (x + z·cos30°, y − z·sin30°). 2D draws the surface under the near tyres.

## 2.5D painter's order
- See `renderer-painter.md` (depth-sorted slabs, items, full draw order).

## Terrain look
- `_wallDetail` (rock strata, pebbles, wet gloss), `_slabDetail` per surface, world-anchored (rock joints, gravel, mud sheen + puddles; NB `mix()` needs hex input), ford ripples + foam, rut sheen, `_roughDetail` (stones on lump crests, roots).
- Boulders: rounded low-poly LUMPS (`_lumpMesh`/`_rockLump`, every vertex seated on `_surfY`: never floats or shows under the surface), every lump ON the physics log circle (x ±r, top r, ±2 % jitter, unstaggered rings; a smaller drawn rock = a ghost gap before contact), clamped inside the lip. Full-width ridges = fractured blocks (superellipse, ±5 %, no x shift). Ground-contact faces not drawn / no outline.
- `_decor` seeded by level name from `scenery`: far flora, near tufts, puddles, gorge `rivers`. `PALETTES`.
- Props (`buildProps(level)`, deterministic mulberry32): layers far / edgeFar / edgeNear (height ≤ `EDGE_MAX_H` 0.46 m, no pines) / near (taller than a wheel radius fades to `propFadeA` 0.3 while overlapping the truck: linear ramp over `propFadeS` 0.2 s, hysteresis box, never a toggle; props a tyre touches stay opaque). `PROP_KINDS` pine bush fern grass rock_s/m/l log stump branch. 2D draws far + edgeFar only. Signs `_sign`.
- Water: `_water2d` band (2D) / 2.5D slab-sliced translucent surface + near face + ripples; entry SPLASH + BOW WAVE (`WATER_FX`, > `bowV` 1.5 m/s).

## Atmosphere and lights
- `ATMOS`: sky, 4 parallax ridges + pines, tint, sun/moon, stars; `lamp` night 1 / dusk .45 / overcast .1 / day off × engine `_lampK`.
- Headlight beam origin is computed in body-local space with the bulb's own transform: `_headLamp` records the ctx matrix + `_rT` it drew the bulb with (`_headF`); `_atmoPost` maps the lens (near ±z for the far lamp) through it back into `_z(0)` coords, so the beam starts on the bulb at any pitch / roll / yaw. Every rig draws one `_headLamp` (buggy: its near roof lamp). No bulb recorded: falls back to the `_tz(0)` chassis frame at the winch mount.
- Engine start (`createBodyFx`, `TUNING.fx.body` crankDeg / catch*, both renderers): body ROLL only (a crankshaft can only twist the body): ~0.1° tremor while cranking, one damped ~1.3° twist as it catches (peak 65 ms, gone by ~0.35 s, never swings back), fine shiver; a cold engine (first start, warm after ~40 s running) stumbles a little longer. `catchPuff` exhaust puffs (`caught`). Instant starts (respawn, showroom) show none. Test 'fx lint: engine start'.
- Headlight level = `fx.js lampLevel` (both renderers, `TUNING.fx.body`): running 1, stalled `stallLamp` 0.65, key off 0, cranking `crankLamp` 0.5 sagging with the starter pulses, subtle flicker only while the lug meter (`hardcore.lugStall`) climbs toward a stall.
- Headlights `_atmoPost` (sprites from `lights.js`): two soft side-profile throws (2D: near only) ±0.24 rad from each lens (`_headLamp`), aimed ~4 m past the front tyre on the truck's own ground plane (8–34° below horizon), front-tyre hull clipped out; no centre beam. Lights follow the engine; off when falling.
- Light layer (`_lightLayer`: one offscreen canvas, scene size, cleared per frame; no DOM canvas → lights draw straight on): (1) ground light = beam fans + `_nearPool` + pod pool, then `_lightOcc(all)` erases (`destination-out`, their own shapes + alpha) every occluder: 2.5D `_items3d` records `_occ` = dyn logs, boulder lumps / ridge blocks, `near` + `edgeNear` props; 2D = the level logs / boulders (`_dynamic` logsOnly). (2) bulbs = ambient spill, lens blooms (front tyres clipped), pod lenses, `_tailLights`, then `_lightOcc(near)` erases only the occluder parts nearer than the truck's near body face (`v.z + dims.B`; props by their z). (3) the layer is added onto the tinted scene. A faded near prop (`propFadeA`) erases only by its alpha.
- `_nearPool` (`NEAR`): 7 strips mapped onto terrain `_surfY` (max with `_deckY`).
- `_faceCatch` at night: additive catch on rising faces (`CATCH` buckets, world-fixed cells, low-passed origin `tau` 0.2 s to avoid flicker), not over a gorge.
- Rear `_tailLights` (dusk/night, engine on): brighter on brake; reverse = white lens + warm pool. Roof pods only where the rig records `_pods`. LOW = night beams only.

## Truck look
- `paintHex` saturation ×1.25; `_paintFx` clear-coat streaks fade with `dirt`; mud grows with `dirt` (`_dirtTick`, `DIRT`, water rinses; setLevel/setVehicle = clean).
- `_rig` per-style decor (jeep|bogger|buggy|truggy|wedge), shaded by TRUCK-frame normals (`_prismRot`) so slanted faces never flip shade with pitch. Tread/rim/beadlock/coil/4-link.
- Buggy hood-nose bulbs: decorative `_lamp` + additive glow (lit with `_lampK`, body-local), never `_headLamp`: check a keeps the roof lamp as the beam origin.
- Body roll from physics `bodyRoll` × `BODY_ROLL`.
- Body fx (`fx.createBodyFx`, applied in `_bodyFx` after the camera): engine torque REV TILT only (near side up ≈ 2.5° × f, nose lift; 3.2 Hz spring). NO idle chassis shake (read as jitter); the idle cue is exhaust puffs wobbling `idleSmoke`.
- Tyre squash `_sqUpdate` (`fx.squash` 9 % at static load → 16 % at ≥ 1.6×, airborne 0, τ 50 ms), about the contact point. Aired down (real pressure share `v.air.k`, tyres.md; render only, never wider as a whole): a flat footprint + the lower sidewall bulging near it, `airBulge` 0.22 r × k. Canvas: `o.acap` (flat cap along the contact direction; pen = 2 × (r − |contact − hub|), the planck point sits mid-overlap) cuts lug / hull points onto the flat and clips the face; the hull's edge rings swell out along the axle near the contact. GL (`_squash`): the whole-tyre squash keeps only the road share of the pen ((1 − k) × pen), the rest is the flat; per-wheel tyre materials (`uAirA` contact-down in the tyre's own xy + cap + bulge, `uAirB` bead radius, radius, half-width) deform in the vertex shader (gl-wheel `tyreMaterial({air})`). Close-ups: gl-compare `&air=0|1|2` + `o2dTyres({zoom})`.
- Secondary motion `_secUpdate`: antenna whip (not the wedge), jeep jerry-can bounce, exhaust carries lagged velocity.
- Tread blur > 15 rad/s; skid marks.

## FX
- ≤ 180 particles (tier cap 70/130/180) and ≤ `TUNING.render.mudMax` 150 mud blobs, enforced in `_spawn` for every path.
- Mud rate = `mudPerSlip` × slip × surface dig × sink factor, gear-shaped (L- short clumps → H rooster tail).
- `fx.createImpactFx()` maps `impact` events → {k, trauma ≤ `shakeMax`, dust, snd, vib}; one per kind per 80 ms.
- `_feel`: edge-detects vn, bottom-outs, snaps, rollover, damage → trauma² shake (reduced-motion 0.3), flecks/sparks, flash. `_feelDraw` spin/lock arcs, stress glow, rope hum, vignette. Slack winch rope `_ropePath` rests on `_surfY`.

## Spotter (`engine/spotter.js`)
- Top-down inset, shapes only. Box left under MENU/RESET above the steering cluster, gauge width × 0.52. View z eases to the truck (clamped at the rim).
- `SPOT`: framing centred on the yawed rig footprint + `lead` 1.1 m toward travel; view ≥ `span` 9.6 m; `near` 4.5 / `past` 2.2 (AUTO trigger), crawl `speed` 5 m/s, fades.
- Draws grass, relief, zones (|dy| ≥ 0.12), puddles, gorge + planks, boulders/ridges/trunks, drop-off borders, steep steps, rig with steered fronts, night throw. `_wedge` warm arc when a tyre pushes a steep face at low speed.
- `spotHazards(level)`, `spotWanted` (+ any tyre within `SPOT.edge` 0.45 m of the rim), `Spotter.draw(r, v, dyn, box, mode, dt)`. Mode `ui.spot` AUTO|ON|OFF.

## Debug overlay
- Menu DEBUG / key G: per-wheel ω, torque, load, slip, suspension %, sink, squash, surface, last impact, fps, fx count, physics ms.
