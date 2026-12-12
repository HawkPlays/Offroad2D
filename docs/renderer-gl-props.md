# GL trail-edge props (`engine/gl-props.js`)
Visual only; physics never reads them. Built in `RendererGL.setLevel` (`EdgeProps.build`), in 24 m sections (culling), seeded per level (`levelSeed`: name + ground extent; mulberry32), so a level looks the same every run. Tuning: `TUNING.render.gl.props`.

## Art
- `assets/raw/props/**` (transparent PNGs) -> `node tools/process-props.mjs` -> one atlas `assets/gl/props/props.webp` (2048x1024, ~640 KB) + `manifest.json` `props.items` (kind, rect px, raw size). Premultiplied resize, colour bled into clear texels.
- 10 debris, 4 grass, stump, rootHang (sparse), rootSide; the twig sheet is cut into 12 twigs automatically (alpha connected components, specks < 4 % dropped).

## Pieces
- Crumble ribbon (both edges, ground material: top class on the lip -> face class): lip slope -> crumbled rim (drawn edge `edgeMin..edgeMax` = 0..3.5 cm PAST the physics rim, never inside: a fall is where it looks) -> under-tip shadow (overhang) -> lighter jagged crumble bottom. Notches (`bite`) lower the rim a few cm but never cut the trail top. Rock: x `rockK`.
- Soil spills: tapered fans down the near face, sides take the face shade.
- Stones: one jittered icosahedron instanced (rock texture, per-instance tone), along the lip and on the face (rock face: top 20 cm only, it is displaced below). Soil clods at hanging-root tops.
- Cards (alpha test, sway shader): grass only at the rims (near: just past the rim; far: behind it), never on the trail top or the front face (`grassFace` 0), none on rock, bottom 16 % of the art (painted soil) cropped; hanging roots 20-40 cm from the lip, sideways roots just under it, face twigs (soil faces only); stumps beside the far rim on flat ground. Flip + tint for variety.
- Decals: debris patches + lying twigs flat on the trail top (whole patch on non-digging, non-water ground: ruts re-shape it).
- Keep-outs: water bands, bridge spans + 2.5 m.

## Density, tiers, wind
- Rates per metre x class density (`dens`, `stoneDens`): more on dirt, less on rock.
- LOW graphics: only the `lowShare` (40 %) core of each mesh (drawRange / instance count), no sway. Wind per atmosphere `wind` (overcast strongest, night calm); each clump its own phase + stiffness, base fixed, tip moves most.
- Test: 'webgl edge props (headless)'.
