# WebGL renderer prototype (`engine/renderer-gl.js`)

Branch `webgl-proto`. three.js r170 bundled at `engine/vendor/three.mjs` (minified `three.module.min.js`, MIT, `three.LICENSE`); never from a CDN.

## Select
- `?r=gl` (glue: lazy `import()`); default `R_DEFAULT = 'canvas'` = `renderer.js`. Construction failure (no WebGL) = 2D fallback on a fresh canvas.
- `?fps=1`: overlay (glue, both renderers): fps, avg / worst frame ms, renderer + scale, GL draw calls + triangles (`renderer.stats()`), refreshed 2x / s.
- Built generic, tuned + tested on level02. Reference look = the 2.5D view (renderer.js `cam: '2.5D'`); the flat 2D mode is ignored. The truck rig is a placeholder (an AI-made model replaces it): don't polish it.

## Interface (renderer.js parity)
`setLevel`, `setVehicle`, `draw(frame)`, `setAtmosphere` (day / dusk / overcast / night, random if unknown), `setQuality` (low 1, med 1.5, high 2, auto min(DPR, 1.5); no AUTO stepping), `resize`, `clearFx`, `impact` (dust puff only), `setShowroom` (platform + backdrop, no swap dissolve), `quality`, `frameCap` (0), `dpr`, `atmoName`, `kind = 'gl'`.
No-ops: `showroomSwap`, `setCheckpoints`, `checkpointPass`, `lockKick`. Not drawn: spotter inset, debug overlay, props, signs, stage posts, anchors, water bands, flora, checkpoint flags, camera shake, showroom glass reflection.
`static ATMOS` = the light presets (tool sweeps).
`headless: true` (or no `document`): scene graph built + posed, no WebGLRenderer (node tests).

## Camera (= the 2.5D view)
- Projection = renderer.js 2.5D oblique parallel projection: device px = (ox + (x + z·C30)·ppm, oy − (y − z·S30)·ppm). `_placeCamera` builds it as one matrix on an `OrthographicCamera` (view = world shifted to an eye at z = truck z + 40; depth = −z_view, i.e. nearer along the projection ray). No perspective, no fov / eye height: lane depth, near / far trail sides and the truck yaw look match 2.5D by construction.
- Framing = 2.5D path: `zoomStep`, `camFollow(…, pitch = render angle, z3 = truck z)`, `camHeave`, `viewOrigin` (render-math). Body pitch = `camPitch(v)` (pitchGain on pitchDyn, like renderer.js `draw`).
- Test `webgl renderer (headless)`: GL `project()` vs the real renderer.js 2.5D framing (its painting stubbed for node time) at z = truck, ±2.5 m: < 0.5 px.
- Showroom: fixed `viewOrigin` at `SR {x, y, ppm}` + anchor, like `_showroomDraw`.

## Colour + light
- `outputColorSpace` sRGB, `ACESFilmicToneMapping` (exposure per atmosphere, 1 now: ACES at 1 ≈ identity for linear 0.1-0.6, crushes < 0.05).
- Backdrop pass (`Backdrop`, screen px, `toneMapped: false`, before the world): the 2.5D `_sky` rebuilt as one triangle soup per frame (gradient, stars, sun + halo, 4 parallax ridges + pine fringe + haze, same maths / `ATMOS` / `SKY_LAYERS` from renderer.js), then the 2.5D atmosphere tint over it. Showroom: renderer.js `_showroomBg` + `_showroomTrack` + `_platform` painted on a 2D canvas (re-painted only when the framing changes) as one textured quad. No scene fog, no 3D background layers.
- World: Lambert + hemisphere + sun + ambient per atmosphere (`ATMOS` in renderer-gl.js, physical units); the 2.5D tint share on the world is matched by these lights, not by an overlay. Terrain colours = 2.5D shades (`gradeHex`, top = mix white 0.12, berm = mix black 0.1, rim wall = mix black 0.22); noise texture = linear 0.8-1 detail.
- Tuned on the phone with `tools/gl-compare.html` (level02, crawler01, 6 s drive; GL / 2.5D mean sRGB luma): day all 1.02 (ground 1.02, truck 0.98), dusk 1.00, overcast 0.99, night 0.95 (ground 1.01, truck 0.86: 2.5D bulb glow); showroom truck 0.93 (frame 1.11: no glass reflection). Sky region ~1.08: GL draws no pines / signs.
- Phone: `?r=gl` level02 dusk 60 fps (16.7 ms), 32 draw calls, 18k tris.

## Scene
- Terrain: per ground run, chunks of `gl.chunk` base columns x depth rows (`gl.zStep` in the lanes, 0.1 berm, 0.04 lip, 6 rows over the rim drop, valley floor to rim + 3 m). y = `Terrain.nodeY` (berms, zone dy, camber, edges, ruts, rough) − `edgeDrop` past the rim. Vertex colour per surface (berm / wall shade, ford tint) x tiled `DataTexture` noise. Ruts: chunks within 6 m re-shaped every `gl.rutDt` s while ruts change. `meshY(x, z)` = the drawn triangle height (tests).
- Rocks: `lumpLayout` + `Terrain.lump` (same seated meshes as 2.5D), merged per log, flat-shaded; other logs = cylinders; bridge planks = one InstancedMesh.
- Truck: `shape.shapes` extruded (frame 0.62 B, panels B = halfTrack − tyre/2 − 0.1; `look.tube` kinds = edge cages), cab side windows, head / tail lamp blocks, one SpotLight (headlight: `gl.lampI` day … `gl.lampNightI` night, fades with the engine).
- Pose (physics + render pitchGain): root = (x, y + rollDy, z), Euler `YXZ` (x = edge roll, y = −yaw, z = camPitch) = `render-math.bodyPoint`; body group + `bodyRoll`; wheel hubs = the physics wheel bodies (planar x, y incl. the yaw shift, trail z) mapped into the root frame; steer, spin (`angle − chassis angle`); shocks mount → hub.
- Tyre squash: the physics tyre is a soft contact (rigid circle sinks ~4-7 cm); the drawn tyre flattens along the ground normal by that sink (≤ 0.16 r) so the flat tread (width − 2·`treadIn`) sits on the shared surface. Test: ≤ 2 cm.
- FX: `THREE.Points` pools (soft sprite, per-particle alpha): tyre dust / mud clumps ∝ slip + speed on grounded tyres; exhaust smoke ∝ rpm². Render-only LCG noise.

## Shared math (`engine/render-math.js`, no DOM)
`Terrain` (ground copy, `surfY`, `nodeY`, `groundY`, `gy`, `profile2d`, `syncRuts`, `lump` cache), `lumpLayout`, `camPitch`, `zoomStep`, `camFollow`, `camHeave`, `viewOrigin`, `hubLocal`, `bodyPoint`. `renderer.js` keeps thin wrappers (`_surfY`, `groundY`, `_gy`, `_syncRuts`, `_profile2d`, `_lumpMesh` = shared geometry + 2.5D shading); tests read `R.terrain`.

## Known gaps / next
- Headless WebGL draws crash here (SwiftShader under proot): pixels only on the phone.
- On-device CDP (Termux `adb`, wireless debugging already paired): `adb forward tcp:9334 localabstract:chrome_devtools_remote_<pid>` (Chrome's socket appears once Chrome is open; plain `chrome_devtools_remote` may be another browser). The game served by `tools/serve.py` on the phone is reachable from phone Chrome at `127.0.0.1`. Landscape: CDP `Emulation.setDeviceMetricsOverride` (mobile, `landscapePrimary`); START = a `pointerup` on `.go`.
- `tools/gl-compare.html?atmo=…&level=…&vehicle=…&t=6&sr=1`: one sim into renderer.js 2.5D (top) + GL (below); `o2dCompare(lightOverrides)` returns per-region mean luma both ways (all / sky / ground / truck).
