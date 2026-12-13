# GL trail-edge props (`engine/gl-props.js`)
Visual only; physics never reads them. Built in `RendererGL.setLevel` (`EdgeProps.build`), in 24 m sections (culling), seeded per level (`levelSeed`: name + ground extent; mulberry32), so a level looks the same every run. Tuning: `TUNING.render.gl.props`.

## Art
- `assets/raw/props/**` (transparent PNGs) -> `node tools/process-props.mjs` -> one atlas `assets/gl/props/props.webp` (2048x1024, ~640 KB) + `manifest.json` `props.items` (kind, rect px, raw size). Premultiplied resize, colour bled into clear texels.
- 10 debris, 4 grass, stump, rootHang (sparse), rootSide; the twig sheet is cut into 12 twigs automatically (alpha connected components, specks < 4 % dropped).

## Edge line (`EdgeLine`, `R.edgeL`, `props.line`)
- The drawn rim wanders off the physics rim: long irregular waves (value noise 1.1 / 2.2 / 3.9 m) + small inward notches (`notch`). Inward at most the gap between the widest rig's outer tyre edge in the normal lane range (`TRAIL.half` + `tyreZ` 1.30 = Mega Bogger halfTrack + tyre/2; gap 0.40 m) and the rim, minus `inKeep` 0.15 (= 0.25 m); outward ≤ `out` 0.25. No inward bulge (outward only) within `clear` + `fade` of logs / rock strips, bridges, water, fords, anchors, signs, stage / finish posts, non-lip edge types.
- Terrain mesh (`_chunkY`, `_rockFace`): rows |z| ≤ zA unchanged, zA..rim scaled to zA..rim + off, the face / far drop translated by off; heights stay the physics heights of the original row. `offMesh` = the offset linear between a run's base columns (what the mesh draws); ribbon + props use it. `_groundAt` (falls) unwarps.
- Lip line: the face's dark lip strip and the ribbon's under-tip shade are patchy (`lipDark`: none in places, varied width / darkness); a lighter lip-top highlight (`lipHi`, `shHi`); spills start at the rim, stones / grass overlap it.

## Pieces
- Crumble ribbon (both edges, ground material: top class on the lip -> face class): lip slope -> crumbled rim (`edgeMin..edgeMax` = 0..3.5 cm past the DRAWN rim) -> under-tip shadow (overhang) -> lighter jagged crumble bottom. Notches (`bite`) lower the rim a few cm but never cut the trail top. Rock: x `rockK`.
- Soil spills: tapered fans down the near face, sides take the face shade.
- Stones: one jittered icosahedron instanced (rock texture, per-instance tone), in groups of 3-6 (`stoneGroup`: radius 2.5-7.5 cm skewed small, 30 % small 1-2 cm) along the lip (never inside the tyre track: |z| − r ≥ zA) and on the face (rock face: top 20 cm only, it is displaced below). Soil clods at hanging-root tops.
- Cards (alpha test, sway shader): grass in clusters of 2-4 clumps (`grassN`) with random bare gaps, sizes x 0.6-1.4, 40 % leaning (≤ `grassLean` rad, sheared), flip + tint; only at the rims (near: just past the rim; far: behind it) (far-bank tufts `bankShare` 0: past the far rim is the drop + haze, they floated), never on the trail top or the front face (`grassFace` 0), none on rock, bottom 16 % of the art (painted soil) cropped; hanging roots `rootW` 35-70 cm wide from the lip, sideways roots just under it, face twigs (soil faces only); stumps beside the far rim on flat ground. Flip + tint for variety.
- Decals: debris patches + lying twigs flat on the drawn trail top (whole patch on non-digging, non-water ground: ruts re-shape it); `debrisRim` 35 % of the debris reach the rim (under its grass).
- Decal material (`decal`): the atlas debris art desaturated (`sat`), contrast squeezed toward a warm earth mid (`con`, `mid`), alpha x 0.85, surface tint share 0.1 (raw: dark reddish-brown spots). Root tints near neutral.
- Keep-outs: water bands, bridge spans + 2.5 m.

## Density, tiers, wind
- Rates per metre x class density (`dens`, `stoneDens`): more on dirt, less on rock.
- LOW graphics: only the `lowShare` (40 %) core of each mesh (drawRange / instance count), no sway. Wind per atmosphere `wind` (overcast strongest, night calm); each clump its own phase + stiffness, base fixed, tip moves most.
- Cost (S23U, 2026-12-13, `tools/gl-compare.html` `o2dAB` = in-page on/off A/B, the only stable method: run-to-run swings are 2x): props + wet ground ≈ +0.6 ms p50 MED (540x243), +0.7 ms HIGH (720x324) on L01 x 20, ~0 on L03 x 66; props 35.0k tris / 13 calls in view (L01, was 32.6k / 13), L03 28.1k / 12 (+1: the river).
- Test: 'webgl edge props (headless)'.
