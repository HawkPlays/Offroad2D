# WebGL renderer prototype (`engine/renderer-gl.js`)

Branch `webgl-proto`. three.js r170 bundled at `engine/vendor/three.mjs` (minified `three.module.min.js`, MIT, `three.LICENSE`); never from a CDN.

## Select
- Default renderer (glue `R_DEFAULT = 'gl'`, lazy `import()`); `?r=canvas` = `renderer.js` (2D canvas fallback). Construction failure (no WebGL) = 2D fallback on a fresh canvas. GL is 2.5D only: the HUD camera tile is hidden (`camToggle: false`).
- FPS overlay (glue, both renderers; debug setting = the pause-panel DEBUG tile / G, `?fps=1` forces it on): only the fps number + a `⧉` icon (copies the log), left of the top-centre run info, 2x / s. Avg / worst ms, scale, draw calls, triangles (`renderer.stats()`) go to the log (`stut.perf`, last 2 min).
- Stutter log, prewarm + run-start warm frames, graphics tiers + AUTO, frame-cost breakdown: renderer-gl-perf.md.
- Rig cache + start-screen prewarm: `setVehicle` keeps every built rig per shape (+ art state) and swaps the cached group back in (no geometry / lug sampling / programs on a rig switch); glue `warmRigs` (first showroom show, after `artReady`) calls `prewarmRig(shape)` for each truck, one per ~120 ms (compile + draw into the 64² target, then the shown rig is restored).
- Built generic, tuned + tested on level02. Reference look = the 2.5D view (renderer.js `cam: '2.5D'`); the flat 2D mode is ignored. The truck rig is a placeholder (an AI-made model replaces it): don't polish it.

## Interface (renderer.js parity)
`setLevel`, `setVehicle`, `draw(frame)`, `setAtmosphere` (day / dusk / overcast / night, random if unknown), `setQuality` (tiers low / med / high + AUTO: renderer-gl-perf.md), `resize`, `clearFx`, `impact` (dust puff only), `setShowroom` (platform + backdrop, no swap dissolve), `quality`, `frameCap` (AUTO 30 fps last resort), `warmFrames`, `dpr`, `atmoName`, `kind = 'gl'`.
No-ops: `showroomSwap`. Not drawn: debug overlay, props, flora, refuel pump, rock marks, showroom glass reflection. Water, signs, stage posts, finish + checkpoint flags, spotter, camera shake, wet look, fall clearance: renderer-gl-scene.md. Winch anchors + rope, rock polygons, bridges: renderer-gl-detail.md.
`static ATMOS` = the light presets (tool sweeps).
`headless: true` (or no `document`): scene graph built + posed, no WebGLRenderer (node tests).

## Camera (= the 2.5D view)
- Projection = renderer.js 2.5D oblique parallel projection: device px = (ox + (x + z·C30)·ppm, oy − (y − z·S30)·ppm). `_placeCamera` builds it as one matrix on an `OrthographicCamera` (view = world shifted to an eye at z = truck z + 40; depth = −z_view, i.e. nearer along the projection ray). No perspective, no fov / eye height: lane depth, near / far trail sides and the truck yaw look match 2.5D by construction.
- Framing = 2.5D path: `zoomStep`, `camFollow(…, pitch = render angle, z3 = truck z)`, `camHeave`, `viewOrigin` (render-math).
- Winch / reverse framing (shared camFollow, both renderers): R selected (or rolling back) swings the look-ahead lookBase behind the truck (eased by `revTau`); the anchor nudge (`fx.anchorLook`) is soft-capped (tanh) at `anchorCapX` 2.2 / `anchorCapY` 1.0 m (no re-centre), its weight ramps at `anchorRate` 1.6 /s through smoothstep (eases in + out); in R only an anchor behind the truck pulls (`winchAnchor(v, anchors, back)`). Body pitch = `camPitch(v)` (pitchGain on pitchDyn, like renderer.js `draw`).
- Test `webgl renderer (headless)`: GL `project()` vs the real renderer.js 2.5D framing (its painting stubbed for node time) at z = truck, ±2.5 m: < 0.5 px.
- Showroom: fixed `viewOrigin` at `SR {x, y, ppm}` + anchor, like `_showroomDraw`.

## Art (`assets/gl/`)
- Pipeline, ground textures, ground material, front face, logs / boulders, light + shadow: renderer-gl-art.md.
- Skies (no tiling, 2048 wide): day / dusk / overcast / night = `sky_<atmo>` (`manifest.skyMap`). Parallax layers `bg_mountains`, `bg_pines`, `bg_bushes`: soft alpha key on the distance to the flat grey bg (mist stays semi-transparent), colour decontaminated, clear texels filled with the column's solid colour (no fringe), x tile by a 10 % crossfade. tyres: `wheel_face[_truck]` (≤ 1024², circle cut, `hole`) + `wheel_tread[_truck]` (x tile) + `_n` normals per truck (renderer-gl-art.md).
- Loaded all-or-nothing (`_loadArt`, `artReady` promise, URL from `import.meta.url`); then the level + truck are rebuilt with it (camera kept). Headless / load failure: the untextured look. APK workflow + `tools/sync-www.sh` ship `assets/gl` only.

## Colour + light
- `outputColorSpace` sRGB, `ACESFilmicToneMapping` (exposure per atmosphere, 1 now: ACES at 1 ≈ identity for linear 0.1-0.6, crushes < 0.05).
- Backdrop pass with art: sky picture (cover, top-anchored) + `gl.layers` far -> near `[parallax, top, height, haze]` (fractions of the view height; x offset = camera x · ppm · parallax; vertical: the layer moves DOWN by (camera y − the level's median ground y) · ppm · parallax · `layerVy` as the camera climbs, far layers least), colour x `ATMOS.lay`, mixed to `ATMOS.haze` by the haze share (one ShaderMaterial per layer). Every layer quad reaches the view bottom; under the art's foot it continues as an opaque hazy base (alpha + colour -> haze over `layerBase` 0.6 layer heights): no bottom edge shows on a climb.
- Backdrop pass without art (`Backdrop`, screen px, `toneMapped: false`, before the world): the 2.5D `_sky` rebuilt as one triangle soup per frame (gradient, stars, sun + halo, 4 parallax ridges + pine fringe + haze, same maths / `ATMOS` / `SKY_LAYERS` from renderer.js), then the 2.5D atmosphere tint over it. Showroom: renderer.js `_showroomBg` + `_showroomTrack` + `_platform` painted on a 2D canvas (re-painted only when the framing changes) as one textured quad. No scene fog, no 3D background layers.
- World lights, grade, shadows, contact blobs: renderer-gl-art.md. Untextured fallback terrain colours = 2.5D shades (`gradeHex`, top = mix white 0.12, berm = mix black 0.1, rim wall = mix black 0.22) x the noise texture.
- Phone S23U (look pass 3, shadows on, DPR 1.5, 600 frames driving): level02 dusk Bogger 60 fps (p50 16.7, p99 16.8, worst 16.8 ms), 80 draw calls, 149k tris; level05 night Jeep 60 fps (p99 16.8, worst 16.8), 89 dc, 96k tris. First run frame after prewarm 41 ms (was 540 ms with logs built in the first draw).

## Scene
- Terrain: per ground run, chunks of `gl.chunk` base columns x depth rows (`gl.zStep` in the lanes, 0.1 berm, 0.04 lip, 6 rows over the rim drop, valley floor to rim + 3 m). y = `Terrain.nodeY` (berms, zone dy, camber, edges, ruts, rough) − `edgeDrop` past the rim. Two meshes per chunk: trail top (rows `zs`, |z| ≤ rim + the far drop) and the near front face (rows `zf`: rim -> drop -> floor). Triangles CCW on screen in the oblique view (normals up / toward the camera); split diagonal = `meshY`'s.
- Top / face with art: ground material (renderer-gl-art.md). Without art: 2.5D shades x tiled `DataTexture` noise. Ruts: chunks within 6 m re-shaped every `gl.rutDt` s while ruts change. `meshY(x, z)` = the drawn triangle height (tests).
- Logs: rock strips = `lumpLayout` lumps (as 2.5D); boulders + wood: renderer-gl-art.md; bridge planks = one InstancedMesh.
- Truck body = ONE group (`truck.body`: panels, windows, lamps); `swapBody(obj)` replaces it with a model in the chassis frame (GLB later), the headlight spot stays. `look.model: 'goat'` = the code-built Goat body (renderer-gl-goat.md) instead of the placeholder.
- Wheels: `engine/gl-wheel.js` (no DOM): tyre (sidewall + shoulders + lug-grooved crown), separate rim + hub, night-safe material: renderer-gl-detail.md. Sized from the physics tyre radius + `tyreWidth`; per truck `look.tyreArt`.
- Suspension (posed from getState each frame): hub knuckle per wheel (inboard, steers, no spin), solid axle tube knuckle -> knuckle per axle + diff ball, link (frame `linkX/Y` -> axle), coil-over (damper mount -> hub + coil spring `TubeGeometry` helix stretched with the travel; `look.coil.spring` colour).
- Truck: `shape.shapes` extruded AS IS (frame 0.62 (halfTrack − tyre/2 − 0.1), panels B = halfTrack − tyre/2 = the physics chassis `_chW`: no arch cut-outs, no flares; test 'webgl rig bodies'; `look.tube` kinds = edge cages), cab side windows, head / tail lamp blocks, one SpotLight (headlight: `gl.lampI` day … `gl.lampNightI` night, fades with the engine).
- Pose (physics + render pitchGain): root = (x, y + rollDy, z), Euler `YXZ` (x = edge roll, y = −yaw, z = 0) × `bodyBasis` = `render-math.bodyPoint`. `bodyBasis`: the body laid on the physics chassis PLANE y = x·tan(pitch) (z-invariant 2D physics): heading slope tan(pitch)·cos(yaw) + a cross roll; pitch-then-yaw overstated the heading slope by 1/cos(yaw) and sank the low end |s|·sin(pitch)·(1 − cos yaw) into the ground (0.5 m at 65° yaw on 25° = the old > 30° yaw 'ground glitch'). The canvas fallback (`?r=canvas`, `_tz`) still draws pitch-then-yaw; body group + `bodyRoll`; wheel hubs = the physics wheel bodies (planar x, y incl. the yaw shift, trail z) mapped into the root frame; steer, spin (`angle − chassis angle`); shocks mount → hub.
- Tyre squash: the physics tyre is a soft contact (rigid circle sinks ~4-7 cm); the drawn tyre flattens along the ground normal by that sink (≤ 0.16 r) so the flat tread (width − 2·`treadIn`) sits on the shared surface. Test: ≤ 2 cm.
- FX: `THREE.Points` pools (soft sprite, per-particle alpha): tyre dust / mud clumps ∝ slip + speed on grounded tyres; exhaust smoke ∝ rpm². Render-only LCG noise.

## Shared math (`engine/render-math.js`, no DOM)
`Terrain` (ground copy, `surfY`, `nodeY`, `groundY`, `gy`, `profile2d`, `syncRuts`, `lump` cache), `lumpLayout`, `camPitch`, `zoomStep`, `camFollow`, `camHeave`, `viewOrigin`, `hubLocal`, `bodyPoint`. `renderer.js` keeps thin wrappers (`_surfY`, `groundY`, `_gy`, `_syncRuts`, `_profile2d`, `_lumpMesh` = shared geometry + 2.5D shading); tests read `R.terrain`.

## Known gaps / next
- Headless WebGL draws crash here (SwiftShader under proot): pixels only on the phone.
- On-device CDP (Termux `adb`, wireless debugging already paired): `adb forward tcp:9334 localabstract:chrome_devtools_remote_<pid>` (Chrome's socket appears once Chrome is open; plain `chrome_devtools_remote` may be another browser). The game served by `tools/serve.py` on the phone is reachable from phone Chrome at `127.0.0.1`. Landscape: CDP `Emulation.setDeviceMetricsOverride` (mobile, `landscapePrimary`); START = a `pointerup` on `.go`.
- `tools/gl-compare.html?atmo=…&level=…&vehicle=…&t=6&sr=1`: one sim into renderer.js 2.5D (top) + GL (below); `o2dCompare(lightOverrides)` returns per-region mean luma both ways (all / sky / ground / truck).
- `tools/webgl-probe.html?secs=5&planes=500&parts=300&dpr=<cap>`: standalone device probe (not linked from the game) for new devices (tablets, low-end phones) before release: WebGL1/2 support, limits, GPU string, fps of a stand-in scene over 3 passes (DPR 1 / device DPR / instanced). Loads the game's own `engine/vendor/three.mjs` by default (offline, the shipped version); `three=cdn` (r170 from unpkg / jsDelivr) or `three=<module url>` only as an option, never as a silent fallback.
- Particles (dust, smoke, flame, steam): renderer-gl-fx.md.
