# WebGL renderer prototype (`engine/renderer-gl.js`)

Branch `webgl-proto`. three.js r170 bundled at `engine/vendor/three.mjs` (minified `three.module.min.js`, MIT, `three.LICENSE`); never from a CDN.

## Select
- `?r=gl` (glue: lazy `import()`); default `R_DEFAULT = 'canvas'` = `renderer.js`. Construction failure (no WebGL) = 2D fallback on a fresh canvas.
- `?fps=1`: overlay (glue, both renderers): fps, avg / worst frame ms, renderer + scale, GL draw calls + triangles (`renderer.stats()`), refreshed 2x / s.
- Built generic, tuned + tested on level02.

## Interface (renderer.js parity)
`setLevel`, `setVehicle`, `draw(frame)`, `setAtmosphere` (day / dusk / overcast / night, random if unknown), `setQuality` (low 1, med 1.5, high 2, auto min(DPR, 1.5); no AUTO stepping), `resize`, `clearFx`, `impact` (dust puff only), `setShowroom` (platform + backdrop, no swap dissolve), `quality`, `frameCap` (0), `dpr`, `atmoName`, `kind = 'gl'`.
No-ops: `showroomSwap`, `setCheckpoints`, `checkpointPass`, `lockKick`. Not drawn: spotter inset, debug overlay, props, signs, stage posts, anchors, water bands, flora, checkpoint flags, camera shake.
`headless: true` (or no `document`): scene graph built + posed, no WebGLRenderer (node tests).

## Camera (same side view as 2D)
- Framing = `render-math.js` `zoomStep` / `camFollow` / `camHeave` / `viewOrigin` (the 2D renderer calls the same functions): identical `ox, oy, ppm`.
- Perspective eye at `zRef + D` (zRef = truck z, D from `TUNING.render.gl.fov`) raised `elev` m, frustum cut off-axis so the plane z = zRef maps exactly like 2D (screen = ox + x·ppm, oy − y·ppm). Test: < 0.5 px.

## Scene
- Terrain: per ground run, chunks of `gl.chunk` base columns x depth rows (`gl.zStep` in the lanes, 0.1 berm, 0.04 lip, 6 rows over the rim drop, valley floor to rim + 3 m). y = `Terrain.nodeY` (berms, zone dy, camber, edges, ruts, rough) − `edgeDrop` past the rim. Vertex colour per surface (berm / wall shade, ford tint) x tiled `DataTexture` noise. Ruts: chunks within 6 m re-shaped every `gl.rutDt` s while ruts change. `meshY(x, z)` = the drawn triangle height (tests).
- Background: sky gradient quad (no fog, follows the camera) + 4 hill / tree-line strips at z −150 / −85 / −42 / −16 over the smoothed ground, scene fog per atmosphere.
- Rocks: `lumpLayout` + `Terrain.lump` (same seated meshes as 2.5D), merged per log, flat-shaded; other logs = cylinders; bridge planks = one InstancedMesh.
- Truck: `shape.shapes` extruded (frame 0.62 B, panels B = halfTrack − tyre/2 − 0.1; `look.tube` kinds = edge cages), cab side windows, head / tail lamp blocks, one SpotLight (headlight: `gl.lampI` day … `gl.lampNightI` night, fades with the engine).
- Pose (physics, no pitchGain): root = (x, y + rollDy, z), Euler `YXZ` (x = edge roll, y = −yaw, z = angle) = `render-math.bodyPoint`; body group + `bodyRoll`; wheel hubs = the physics wheel bodies (planar x, y incl. the yaw shift, trail z) mapped into the root frame; steer, spin (`angle − chassis angle`); shocks mount → hub.
- Tyre squash: the physics tyre is a soft contact (rigid circle sinks ~4-7 cm); the drawn tyre flattens along the ground normal by that sink (≤ 0.16 r) so the flat tread (width − 2·`treadIn`) sits on the shared surface. Test: ≤ 2 cm.
- FX: `THREE.Points` pools (soft sprite, per-particle alpha): tyre dust / mud clumps ∝ slip + speed on grounded tyres; exhaust smoke ∝ rpm². Render-only LCG noise.

## Shared math (`engine/render-math.js`, no DOM)
`Terrain` (ground copy, `surfY`, `nodeY`, `groundY`, `gy`, `profile2d`, `syncRuts`, `lump` cache), `lumpLayout`, `camPitch`, `zoomStep`, `camFollow`, `camHeave`, `viewOrigin`, `hubLocal`, `bodyPoint`. `renderer.js` keeps thin wrappers (`_surfY`, `groundY`, `_gy`, `_syncRuts`, `_profile2d`, `_lumpMesh` = shared geometry + 2.5D shading); tests read `R.terrain`.

## Known gaps / next
- Headless WebGL draws crash here (SwiftShader under proot): pixels only on the phone.
- On-device CDP: playtest APK sets `webContentsDebuggingEnabled`; needs `adb` (Termux `pkg install android-tools`, wireless debugging pair to localhost) + `adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>`.
