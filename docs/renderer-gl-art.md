# WebGL art + look (`assets/gl`, `engine/gl-ground.js`)

GL look pass 2 (branch `webgl-proto`). Camera, interface, truck rig, pose: renderer-gl.md. Style brief: dark, earthy, deep shadows, nothing oversaturated.

## Pipeline (`tools/process-assets.mjs`)
- `node tools/process-assets.mjs [--list] [--only names] [--preview dir]` (node + ffmpeg + cwebp; ~20 s per ground texture). Source `assets/raw/` (git-ignored, FS case-insensitive: `Textures/` = `textures/`). Prints the raw -> use mapping, rebuilds `assets/gl/*.webp` + `manifest.json`, exit 1 on a seam ratio > 1.3 (offset test: |diff across the wrap| / |diff between neighbours|, ~1 = seamless).
- Skies, parallax layers, wheel: renderer-gl.md (unchanged). The old AI ground (`Dirt/Gravel/Mud/Rocks.jpg`) and the painted `Front_face.jpg` are mapped `skip` (not shipped).
- Ground (`PBR` list): `assets/raw/textures/<Name>(<source>).zip` (diffuse, normalGL, packed ARM: R AO, G rough, B metal; 8 or 16 bit) -> per class:
  - `tex_<c>.webp`: colour 1024², WebP q88. Low-frequency brightness flattened: colour x (mean / wrapped blur of the luminance, radius 1/10 of the tile)^`flat`; AO baked in (share `ao`); then each channel scaled so the mean = `mean` (sRGB; `sat` before it).
  - `tex_<c>_n.webp`: 1024², R G = tangent normal x y (OpenGL; z rebuilt in the shader; the wrapped-blur tilt removed), B = roughness. cwebp near-lossless 60 (~46 dB PSNR, ~30 % under lossless; lossy WebP = 4:2:0 = 19-28 dB on x / y, unusable). Metalness is 0 everywhere (not stored).
  - Seams: the half-offset blend (`seamless`) runs on all three maps with the same weights when the raw colour wraps > 1.25.
- Classes: dirt (forest_ground_06), mud (brown_mud_03, browner: mean 0.27/0.19/0.13, sat 1.25), rock (marble_cliff_05, warm grey), gravel (rock_ground), clay (rock_boulder_cracked), grassdirt (brown_mud_leaves_01; future top surface, no level uses it), boulder (rock_05), log1 / log2 (chinese / japanese cedar bark).
- Result (seam colour / normal, low-frequency spread raw -> out): every seam ≤ 1.26; spread dirt 0.008 -> 0.009 (the band + corner were flattened, the metric is near the floor), mud 0.056 -> 0.019, rock 0.015 -> 0.007 (hollow gone), gravel 0.030 -> 0.014, clay 0.015 -> 0.008, grassdirt 0.017 -> 0.008 (centre patch gone), boulder 0.015 -> 0.008. `assets/gl` ~15 MB (normals ~1-2.4 MB each).

## Ground material (`gl-ground.js`, no DOM)
- `SURF_TEX` (first regex hit): rock (rock, stone, boulder, slab, ledge, granite, concrete), clay (clay, slickclay), mud (mud, bog, swamp, slick*: slickmud, deepmud), gravel (gravel, scree, ford, water, river, shale), grassdirt (grass), dirt (rest). `ref` colour per class: tint = gradeHex(surface colour) / gradeHex(ref) per channel (0.5-1.6), so slickmud / slickclay / level-05 clay keep their own colour on the shared texture.
- `faceClass`: rock under rock / scree, gravel under gravel (ford), dirt under dirt / mud / clay / grassdirt.
- `groundMaterial(T, a, b, tileA, tileB)`: one MeshStandard program (`onBeforeCompile`, metalness 0) for top, face and boulders. Attributes `guv` (world metres), `gcA` / `gcB` (tint x shade per class), `gw` = (B weight, roughness scale). Colour = mix(texA·gcA, texB·gcB, gB); gB = the B weight sharpened ×1.3 + luminance difference ×1.2 + 2 octaves of world noise (a class edge is ragged, never a straight x = const line, which the oblique view shows as a diagonal); macro = ±~16 % low-frequency world noise (`gMacro` 0.22: breaks the tile repeat). Normal = blended map through a derivative TBN; roughness = map x `gw.y`.
- Tile size (`TUNING.render.gl.texM`, m per repeat): dirt 2.0, gravel 1.6, mud 2.4, rock 3.0, clay 2.4, grassdirt 2.0, boulder 1.6 (gravel stones 1-3 cm next to the 0.46 m tyre radius). Anisotropy `aniso` 8 on ground textures (4 elsewhere).
- Wet shine (`wet`): roughness x 0.42 for `slick*`, 0.5 ford, 0.78 mud.
- Upload: at `setLevel` the level's classes are `initTexture`d + `compile`d (no first-sight hitch; unused classes never reach the GPU).

## Trail top + transitions
- uv = (arc length along the run's base profile, z) metres. Shade: lanes 1, berm `berm` 0.86, past the rim `faceK`.
- Surface change: a run's neighbour = the run whose last / first base point meets its first / last one (other surface). Chunks break `blendM` (1.2 m, ≤ half the run) into the run; such a chunk carries both runs (A = left run, B = right run); B weight 0.5 at the joint -> 1 / 0 at `blendM` (both sides agree at the joint).

## Front face
- Trail textures via `faceClass`, world uv = (x, y) m, tint per class (same rule). Shade by depth d below the rim top (`_faceShade`): `lipK` 0.4 strip for `lipH` 0.07 m (2 extra depth rows just past the rim), ramp to `faceK` 0.64 by 3·lipH, then to `faceDark` 0.3 over `faceFade` 4.5 m. Blends with the top's transition weights.

## Logs (visual only: the physics circle is the shape, level data untouched)
- Rock strip = a full-width rock log (no `z0/z1`): the 2.5D lump cluster across the trail (`lumpLayout` + `_lumpGeo`, Lambert, unchanged from 2.5D).
- Boulder = a partial rock log (`z0/z1`): `boulderGeometry(r, z0, z1, seed)` = the planck circle (radius r, body origin) swept over its z span, 22 around, rings every ~0.35 m + 4 over each rounded end (`end` 0.32 m, radius 42 % at the tip: physics only brushes a shallow overlap, `LOG.glance`). Per-boulder seed: 2nd-4th harmonic lumps + chips, radial ≤ `boulderJit` 0.035 r (x 1.6 on the ends), twist. Texture: triplanar (box projection in object-space metres, |n|⁴ weights, UDN normal blend; no stretch on the ends, no swimming when it moves), tile `texM.boulder`. Underside darker (x 0.62).
- `_seatBoulder`: the 2D physics circle rests on the centre profile; the 3D lanes can sit up to ~6 cm lower -> underside vertices (below centre − 0.3 r) floating < 0.2 m above the drawn ground drop to it − `seatIn` 0.02 (a settled foot; overhangs stay round). Re-seated + blob re-laid when the body moves > 1 cm / 0.01 rad.
- Wood (any other log; no surface = physics `wood`): bark cylinder (18 around), uv = (around m, along the log m: grain on the axis), tile `texM.log1/2` 1.2 m; end caps planar (x, y m) at `logCap` 0.5. Bark variant = the log's own level data `wood: 'a'` (log1, Chinese cedar, default) | `'b'` (log2, Japanese cedar); the renderer never picks one.
- Test `webgl boulders (headless)`: every boulder of every level: mesh at the physics pose, full-radius cross-section within 2·jit of the circle (+4.7 / −4.4 % r), every ring's lowest vertex at / under the drawn mesh.

## Light + shadow (`ATMOS` in renderer-gl.js)
- Per atmosphere: hemisphere (sky / ground / intensity), sun (colour, intensity, direction = shadow direction), ambient, rim (back light from behind the truck: `rim`, `ri`, `rd`), exposure, layer grade (`lay`, `haze`, `con`, `sat`). Low fill (hemi + ambient ≈ 0.3 of the sun) = deep shadows. Day + dusk: warm low sun (day 4.4 at ~38°, dusk 4.4 at ~18°, exp 1.1); overcast: soft (sun 1.6, hemi 1.8); night: cool moon 1.3 + hemi 1.0, rock stays dark; headlight spot `lampI` 6 day … `lampNightI` 26 night.
- Shadows: one sun shadow map (`shadow.map` 1024², PCF, bias −0.0004, normal bias 0.025), box centred on the view (half span ≥ 0.55 x the view width, ≥ `span` 9 m). Casters: truck, rock strips, boulders, logs, planks; receivers: everything.
- Contact shadows (`_blob`): a ground-hugging grid (soft radial texture, black, opacity) drawn over the terrain: truck (wheel footprint + r, opacity `blobTruck` 0.62 x (0.35 + 0.65 grounded share), follows yaw) and one per boulder (`blobRock` 0.55 x seat).
- Parallax layers: grade in linear (saturation `sat`, contrast `con` about 0.18), haze from the layer top (`layers[i][3]`) to its foot (`[4]`): mist between the ridges; near bushes 0.16 view-height tall at 0.33 (small for their depth), foot darkened (`[5]` 0.35) into the trail's shade.
- Brightness: `node tools/gl-luma.mjs` (phone CDP, report only, no bands yet): GL vs 2.5D mean luma per region. Last run (before the final night / overcast / dusk lift; level02, crawler01, t 6): all day 89 (0.71 of 2.5D), dusk 54 (0.51), overcast 72 (0.59), night 19 (0.42); the GL look is darker by brief. Phone: 60 fps with shadows (level02 dusk DPR 1.5: p99 16.8 ms, 87 draw calls; level05 day DPR 2: 110 dc).
