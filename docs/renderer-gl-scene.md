# WebGL scene parity (`engine/gl-scene.js` + `renderer-gl.js`)

Render only (physics untouched). Test 'webgl scene parity' (dev_prep), 'webgl fall', 'webgl rig bodies'.

## Water (`waterGeometry`, `waterMaterial`, `_sceneLevel`, `_sceneTick`)
- Level `water [{x0, x1, y}]`: a surface grid over x0..x1 x ±rim at y (attribute `wd` = depth over the drawn ground; < 0 = hidden under it) + the near face at z = rim from y down to the rim top (where the water stands above it). Ford ground runs (`ford|water|river` surface): a thin sheet `gl.water.ford` 5 cm over the drawn ground.
- Banks (`bankGeometry`): a level water band stands above the rim tops (dev_prep: 0.23 m), so an earth berm runs along the FAR trail edge just OUTSIDE the rim (the near side is the 2.5D cutaway: the murky front face) (rim − 2 cm .. + 0.6 m, never where a tyre on the trail rides), crest `bank` 5 cm over the water where the water stands above the rim top, flush elsewhere, tapering 0.6 m past the band ends; face dirt / mud material, darker + wetter at the waterline. The shallows fade to clear by depth (`fadeD` 0.12 m: no hard intersection line) with a faint foam contact line; a damp wet band (`wetBandGeometry`, vertex-alpha overlay) darkens the ground up to `wetH` 0.12 m above the waterline. Near face: murky brown, alpha `faceTopA` 0.45 at the top (the trail bed faintly visible) -> `faceA` 0.94 by `faceD` 0.35 m down, a lighter surface line.
- Look (`TUNING.render.gl.water`): muddy brown, never blue / grey (test: blue < 0.8 x min(red, green)); darker with depth (sqrt ramp to `deepD` 0.6 m); alpha 0.5 in the shallows (a submerged tyre shows through) -> 0.92 deep, 0 at the waterline (soft shore), broken dirty foam band `foamD` 7 cm. Normals at two scales: a big slow swell (gradient of 2 drifting noise octaves, `swellL` 2.6 m, slope `swellA`) + faint fine ripples (swell slope `swellA` 0.16; `assets/gl/water/tex_water_n.webp`, `nTile` 2.4 m, `nStr` 0.06: a strong fine map read as grey sandpaper), + ripple rings round each tyre in the water (`uRip`, strength eases with speed x immersion). Sky = a manual Schlick Fresnel term (sky light colour x `env`) against a VIRTUAL view 35° down toward the camera side: the oblique 2.5D camera looks horizontally, so three's own Fresnel / env map treated every pixel as grazing (white water); `rough` 0.55 keeps the direct sun sheen soft. Ford ground tint `fordCol` (GL `_surfCol`: a level's teal ford colour is ignored).
- Normal map source: `assets/raw/textures/water_map_n.png` (OpenGL tangent normals) -> `tools/process-assets.mjs` (lossless WebP, manifest `tex_water`, optional: no entry = flat water).
- Splash (`_emit`, renderer.js WATER_FX values `WFX`): entry splash per tyre (count / size by speed, ballistic muddy drops `water.splash` + a little mist), bow wave off the leading tyres above 1.5 m/s.

## Wet look (`wetUniforms`, `wetPatch`)
- Every lit rig material is patched once per rig: below the water line (chassis frame `uWet.x`, from `wade.y` while wading, only rises during one soak) albedo x (0.55, 0.48, 0.40), Standard roughness x 0.4, a darker band at the line; wetness `uWet.y` 1 while wading, dries linearly over `water.dry` 25 s. Tyres (front / rear materials): the whole tyre wets when that axle's tyres are in.

## Signs, stage posts, flags
- Signs (level `signs`, text = `strings` key, ≤ 12 ch): plank_v post + a 5 cm board, its front a canvas-painted texture (dark stained wood, cream icon + text, `boardTexture`; headless: plain board). z: far = anchor row − 0.1, edgeFar = −(edge + 0.25) (2.5D). Stage posts: board with the flag icon + number at the anchor row. Finish: a pole each side (±(rim − 0.25)) with a dull checkered cloth flag. Checkpoints (`setCheckpoints` / `checkpointPass`): post + amber cloth flag at the anchor row + 0.2, green once passed, a pass flashes it (~0.7 s). Cloth = `flagGeometry` strip waved per frame (`waveFlag`).

## Spotter
- `_spot`: a 2D overlay canvas (fixed, pointer-events none) right after the GL canvas; its data side is a renderer.js `Renderer` (setLevel / setVehicle / atmosphere, never drawn) that `spotter.js` reads exactly as in 2.5D (same box, modes, lamp throw). Cleared every frame it was on.

## Camera shake (`createShake`)
- renderer.js parity: trauma² x 1.3 % of the short side, 4-8 Hz two-sine, decay 1.8 /s; kicks: impact events (`impact`, capped `fx.camera.shakeMax`), chassis strike > 1.6 m/s, tyre strike > 2.4 m/s, bottom-out, axle snap 0.8, rope snap 0.6; `lockKick` = one half-sine dip. Reduced motion x 0.3. Offsets go into `viewOrigin`.

## Falls (`_fallClear`) and rig bodies
- Free fall only (the tip is an exact rim pivot): the rig's hull points (`_hullPts` per rig: extreme vertices along 26 directions per part, tyres as their outer cylinder, rims skipped) that would be inside the drawn trail move the whole rig OUT along its side (+z toward the camera / −z away) by the smallest shift that clears all of them (1 cm), never shrinking during the fall. Free fall drops all contacts, so a rear still over the trail used to sink 1.5 m through it.
- Bodies = the physics chassis (renderer-gl.md Truck).
