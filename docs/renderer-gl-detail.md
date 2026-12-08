# WebGL detail geometry (`engine/gl-detail.js`, `gl-wheel.js`, `gl-ground.js` boulders)

Look pass 3 (branch `webgl-proto`). Rule: visuals follow the physics shapes, never level / physics data. Where a tyre or the chassis can touch, the drawn surface stays within `TOL` = −7 % / +2 % of the physics radius (thickness for planks); elsewhere it is free. Displacement (`*_disp.bin`, renderer-gl-art.md) is applied ONCE when a mesh is built (no per-frame cost); the trail top is never displaced.

## Displacement (`dispMap`, `triDisp`)
- `dispMap(bytes, n)`: values centred on the map mean, box pyramid; `at(u, v, lod)` bilinear, wrapped; `lodFor(spacing, tile)` = the level whose texel ≈ the vertex spacing (no aliasing on coarse meshes).
- `triDisp(D, p, n, tile, lod)`: the three projections weighted like the triplanar shader ((|n| − 0.2)³), so bumps line up with the colour detail.
- Amplitudes `TUNING.render.gl.disp`: boulder 0.07 m, log 0.022 m, rock face 0.16 m (none in the top `faceTop` 0.22 m, full by `faceFull` 0.7 m), stones 0.05 m, plank grooves ≤ `groove` 0.012 m (down only).

## Boulders (partial rock logs)
- Boulder = a partial rock log (`z0/z1`): `boulderGeometry(r, z0, z1, seed)` (gl-ground.js, non-indexed; with the boulder displacement 64 around, rings every 0.06 m + 7 per end; untextured 40 / 0.1 m). Zones (attribute `zone`): 1 = contact (above centre − 0.35 r, inside the ends: tyre / chassis can touch) stays on the planck circle: 3D fbm lumps + shallow plane chips clamped to −2 / +0.6 x `boulderJit` (0.035) r; 2 = underside (buried / seated): lumps 0.12 r, chips 0.06-0.18 r; 0 = ends (E ≤ 0.45 m, ≤ 0.3 span; physics only brushes a shallow overlap, `LOG.glance`): superellipse taper (power 3-5, blunt, min 50-65 % radius), ragged, deep chips, off-centre domed fracture face. 14-21 seeded plane cuts = flat facets; `creaseNormals` 24° = sharp facet edges, smooth lumps. Colour (per vertex, `cav` = hollow / bump): per-boulder tone ±11 % + warm / cool, hollows darker, bumps + tops lighter, fbm mineral patches ±18 % + streaks, underside darker, soil stain near the ground line, roughness ±15 % by cavity. Texture: triplanar (object-space metres, |n|⁴, UDN normals x 1.4) + a 2.7x detail layer (30 %).
- Displacement (boulder map, `texM.boulder` 1.6 m, triplanar) before the contact clamp: the contact zone stays within −2 / +0.6 x `boulderJit` (−7.0 / +2.1 %).
- `_seatBoulder`: the 2D physics circle rests on the centre profile; the 3D lanes can sit up to ~6 cm lower -> underside vertices (below centre − 0.3 r) floating < 0.2 m + 0.4 r above the drawn ground drop to it − `seatIn` 0.02 (a settled foot; overhangs stay round). Re-seated + blob re-laid when the body moves > 1 cm / 0.01 rad.

## Rock strips (full-width rock logs) — `lumpStone`, `_stripMesh`
- Same slots as 2.5D (`lumpLayout`), each stone varied by its key: depth x 0.8-1.3 (overlaps), yaw ±0.35 rad, squareness (superellipse 0.7-1.05), fore / aft lean, front / back bulge, fbm lumps + rock displacement (triplanar, rock tile 3 m); 12 x 22 per stone, merged into one mesh in the log frame (one draw call), triplanar rock material, tone by height + cavity.
- Contact band (above centre − 0.35 r, above the drawn ground): distance from the circle centre ≤ r (1 + 2 %); the crown is pushed out to ≥ r (1 − 7 %). Feet flattened onto the drawn ground (− 4 cm) like 2.5D. Rebuilt when the log moves > 1 cm / 0.01 rad. Untextured: the 2.5D lumps (`_lumpGeo`).

## Wood logs — `logGeometry`
- Bark band 40 around, rings every 7 cm (indexed); per log (seeded): radius x 0.965-1, furrows 9-16 around (depth 1.2-2.4 cm, wavy along z), bark displacement (the log's own bark map), 2-5 knots (raised ring + dimple, darker), 1-3 branch stubs on the lower sides (26-60 deg off straight down at build: never the contact zone; tapered, broken tip), ends broken (ragged, pulled in ≤ 2.4 % of the length) or split (2-3 V cracks in the bark edge + grooves across the end grain); end caps = 7 rings with growth-ring shade x `logCap`.
- Contact zone = above centre − 0.35 r (at build) and |z| ≤ rim + 5 cm: radius clamped into TOL. Nothing leaves the physics z span.
- Bark = the level's `wood` (a = log1, b = log2) as class A, mixed with patches of the other bark (class B, weight ≤ `barkMix` 0.75 by fbm); the renderer never picks the main bark. Bark roll: the knots / stubs / furrows differ per log (a circle is the same at any roll).

## Bridges — `_bridges`, `_planks`
- Per bridge one InstancedMesh: `plankGeometry(hw, hh, W)` = the physics plank box (len / 2, thickness / 2) x the deck half width `DECK_W` 1.9; top subdivided (5 cm x 12 cm), plank_h boards across the trail (u = z), board gaps cut DOWN by the plank_h displacement (≤ 1.2 cm), sides / ends / bottom darker. Instances = the physics planks (x, y, angle) every frame.
- Posts: the 4 physics entry / exit posts (ground fixtures `BoxShape(0.09, 0.7)` at (x ± 0.15, y + 0.55)) drawn as exact boxes at z ±(W + 0.02), plank_v grain along the post; middle posts (every ~3.5 m, visual) bound once to the plank under their station and riding it; rope rails = 6 instanced segments per span through the post tops, parabolic sag, a span stretched > 1.6x = snapped (hidden).
- Anchors (`_anchors`, winch points, level data): tree = tapered bark trunk + 5 lumpy crown spheres + strap; post = plank_v post + ring; at the far trail side (2.5D `zA`). Winch rope (`_rope`): drum -> hooked anchor, yellow under tension. Rock polygons (`_polygons`, level `polygons`): extruded across their lane span, rock material.

## Tyres + rims — `gl-wheel.js`
- `tyreGeometry`: 96 around; sidewall annulus from the rim bead (`hole` x r, from the face art) to the shoulder, bulging out `bulge` 2.2 cm mid-height, the art ring [hole .. 1] spread across it (its lug ring lands at the shoulder); rounded shoulders (`shoulder` 0.16 of the width); crown. The tread art covers shoulder to shoulder; lug relief from the tread art brightness (`_lugSampler`, canvas readback 128 x 64) cuts grooves IN by `lugDepth` 0.05 r (x 1.6 over the shoulders): the crown never exceeds the physics radius.
- `rimGeometry` (separate, spins with the tyre): bead flange -> barrel -> dish sunk `rimInset` 7.5 cm inside the sidewall (dark vents) -> hub boss + 6 hex lug nuts; steel (`look.rim`, metalness 0.55) or, for a face art with a drawn rim (Jeep), the art's centre on the dish.
- Art per truck: `look.tyreArt` (bogger / buggy / truggy / fango; crawler01 = default); tread + face normal maps (`normalScale` 1.2 / 1.1).
- `tyreMaterial`: MeshStandard + `uFloor` (x albedo: never pure black), fresnel `uRim`, headlight spill `uLamp` on the front tyres' forward faces (`_tyreLight`: `tyreNight` floor 0.06, rim 0.5, lamp 0.55, x (0.15 + 0.85 night share)).

## Tests
- `webgl boulders (headless)`: untextured boulders (pose, fit, seated).
- `webgl detail (headless, art + displacement)`: the real manifest + disp bins, dummy textures: boulders (+2.1 / −7.0 %), wood contact bark (−7.0 .. +2.0 %, nothing past the span), stones (top ≤ +2 %, crown ≥ −7 %), trail top = the shared surface (< 1e-4 m), rock-face rim strip undisplaced, deck top ≤ physics top, grooves ≤ 1.2 cm, tyre crown ≤ r; disp maps ≤ 32 KB.
- `webgl physics coverage (headless)`: every body + fixture of every level (with / without art) has a visual: chassis, tyres, logs (bbox at the body), planks (instances = physics planks), ground runs (inside a chunk), posts (exact box), polygons; anything unknown fails.
