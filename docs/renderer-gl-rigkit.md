# Rig-model kit (GL, code-built rig bodies)

`engine/gl-rigkit.js` = what every code-built rig body shares. Models: `gl-goat.js` (Goat, `renderer-gl-goat.md`),
`gl-buggy.js` (Cage Frog), `gl-bogger.js` (Mud Hippo), `gl-truggy.js`, `gl-fango.js`: `renderer-gl-rigs.md`. Registry: `engine/gl-rigs.js` `RIG_MODELS` /
`rigModel(look.model)`. Render only: the sim never reads a model. Status of the rig-models work: `rig-models-status.md`.

## Add a rig
1. `engine/gl-<rig>.js`: a sliced build generator (`function*`, one section per `yield`) that fills an `Acc`, an atlas paint
   generator, and a descriptor `{ name, parts, accessories, off, art, paint, build, steps, textures, textureSteps }`.
2. Register it in `gl-rigs.js`; truck JSON `look.model: "<name>"`.
3. Record the art in the truck JSON `identity.art` (+ `identity.budget`): `tools/rig-derive.mjs <id>` then lists art vs physics.
4. Test `webgl rig bodies` (`kitFit`) runs on every registered model with `art`.

## Parts and attach points
- `KIT_PARTS` (a model lists its subset): body, frame, cage, fenders, bumpers, skid, sliders, winch, rack, ladder, snorkel,
  mirrors, lights, lightbar, glass, interior, engine, exhaust. `model.setPart(name, on)` re-merges (upgrades / damage);
  descriptor `off` = parts built but not fitted (upgrades); `accessories` = parts that may leave the side outline.
- `KIT_ATTACH`, returned by every build as `attach` (chassis frame, near side z > 0): bumperF, bumperR, skid, sliders,
  lightBar, lightsF, snorkel, cage (roll-cage feet, a list: the future cage upgrade of the body rigs), winch (= the physics
  winch mount), antenna, exhaust. The renderer puts the antenna whip at `attach.antenna` (Goat: none = the cowl).
- `heads` / `tails` = lens centres (renderer beams / glows). Optional build outputs: `shocks` = coil-over tops [front, rear]
  (near side, on a cage / frame bracket the model draws; else the physics mount under the panel, z clamped by `shockZ`);
  `smoke` = exhaust outlet {x, y, z, twin, xFar, yFar}; `drive` = {tc, tcF} transfer-case outputs (rear, front): the renderer
  draws a driveshaft from each to its axle's diff; `susp` (below); `lift`.
- Coil-overs (renderer, every rig): top eye on the sprung body, lower eye on a bracket on the axle tube just inboard of the
  knuckle (hub y + 5 cm), so they stretch and compress with the wheel travel.
- Everything a build returns is in the chassis frame. `Acc(..., lay, lift)`: a model drawn in its own body frame and stored
  `lift` m higher (a lifted body over the physics hubs); atlas uv and material fns keep the body frame.

## Shared parts (lifted out of the Goat: its geometry hash + atlas are identical before / after)
- `tailLamp(acc, part, x, z, hw, y0, y1, lite)`: housing 1.9 cm proud of a tail face, bezel frame, ridged lens grid (red
  tail / brake over clear reverse, per-cell glow); returns the lens centre.
- `headLampRound(...)` (bucket, chrome bowl + bulb, bezel ring, domed cover), `headLampRect(...)` (a pod standing off the panel:
  bucket walls, bright bowl + bulb, bezel frame, flat cover), `markerLamp(...)` (lens in a frame).
- `doorMirror(acc, part, s, B, {foot, arm, x0, x1, y0, y1, near, far, brace})`, `doorHandle(acc, part, x0, y, B, len, bar)`.
- `flareSection(B, ZO, k)` + `archFlare(acc, part, pts, sec, bolt, kind)`: the stepped flare (flange on the body side, flat
  shelf over the tread, slim lip) swept round an arch polyline, bolt heads on the flange.
- `exhaustStack(acc, part, {x, z, y0, y1, r, lean, bend, shield, boot})`: smooth polished pipe, swept bend back at the top,
  slash-cut end with a rolled lip + sooty bore, satin heat shield with clamp bands, boot; returns the outlet.
- Suspension pieces (the renderer poses them from the physics hubs for every rig): `suspTube()` (axle tubes, links, dampers,
  driveshafts), `suspDiff(r, pinion)` (ball, or a housing with pinion snout + cover), `suspCoil(R, wire, turns, segs, sides)`.
  A model's `susp` sizes them: {color, axleR, diffR, pinion, diffZ (offset diff), coilR, wire, turns, damperR, linkR,
  shaftR, links: [front, rear] frame brackets}; without it = the Jeep's sizes and the physics link pivot.
- `zyPlate(outer, holes, x0, x1)`: a plate in the z-y plane (lamp housings, bezels).

## Geometry
- `Acc(tex, paintHex, parts, lay)`: `add(part, geometry, kind | fn(cx, cy, cz, nx, ny, nz), crease)`; per triangle it
  writes uv (atlas region by the face normal: side / top / front / back, paint or grunge), vertex colour, roughness, metal,
  lamp kind. `both()` adds the far-side mirror.
- Primitives: `extr` (outline extruded along z, bevel), `box`, `cyl`, `tubePath` (spline), `pipe(points, r, seg, bend, n)`
  (bent tube: straight runs, rounded corners, no twist, open ends), `loft(rings, flip)` (skin over sections), `sweep`
  (section along a path), `sheet`, `inward` (seen from inside), `creaseNormals`.
- Material kinds `MAT`: c colour × atlas, r roughness, m metal, k lamp (1 head, 2 tail, 3 amber, 4 reverse), g = grunge
  atlas, x = brightness over the mid-grey grunge when textured (white parts: `cageW`). Tube-chassis kinds: cageD (dark grey
  powder-coat, the default tube), cageW, panelIn, armor, mesh, red, alloy.
- Smooth kinds (`u`: every vertex samples the atlas' clean swatch `CLEAN`, painted by `K.clean()`: no scuffs, flat normal):
  polish (polished pipe), shield, soot, trim (clean black), satin, cast, lampBowl. The grunge atlas reads lumpy on big smooth
  parts (stacks, snorkel, lamp housings): use these there. A model that uses them must call `K.clean()` in its paint.
- `assemble()`: 2 draw calls (`rig-body` opaque, `rig-glass`; glass hidden when empty), lamp emissive from the renderer's
  lamp colours, worn-glass shader (windows only).
- `geometrySteps(key, gen)` caches the built parts; a rig swap / tier switch only re-merges.
- Wheels are not part of a model: the shared tyre / rim builder `gl-wheel.js` (renderer-gl-detail.md) draws them from the
  truck's `look` (`tyreArt`, `rim`, `rimFinish`, `beadlock`): Bogger matte black, Buggy gunmetal, Truggy bronze, Fango alloy.

## Atlas (worn materials, exportable masks)
- Layout `LAY` (1024 px: side, top, front, back paint regions + 3 grunge regions), `makeLay(x, y, z)` = the same regions
  for another rig's metres.
- `atlasPainter(C, H, R, paintHex, lay)` = the paint tools on colour / height / roughness canvases: one seeded random stream
  (call order = the look), `bases()` (muted body colour, mottling, sun fade, grain; grunge scuffs + specks), `seam`,
  `raised`, `rectM`, `chipAlong`, `streak`, `rustSpot`, `masks(MASKS, mres, M)`.
- `masks`: per layout a propensity canvas (tools line / soft / spot / band / fill; channel 0 rust, 1 dirt, 2 wear; metres)
  × fbm noise in metre space → sun fade, wear-through (primer → bare steel), rust (stain → blisters → rust-through), mud or
  top dust. `M` = the mask atlas (R wear, G rust, B dirt) for export. 4th argument `{ rust, fade }` (default 1 / 1): factors on
  the rust the noise alone starts and on the base sun fade (Fango: alloy panels, rust only where the propensity says).
- `grime(L, amount(a, b), dir(a, b), mres)`: graded grime on a paint region: a smooth amount (metres) × fbm noise, stretched
  along `dir` (spray streaks) → a continuous film, thin = dried dust, thick = caked mud; no hard edge, no flecks.
- `roundel(L, x, y, r)`: a worn number roundel (decal slot): dirty off-white disc, a faint ring round the number area, the edge
  chipped back to the paint, dirt heavier low, matte (Buggy, Truggy). Draw it before the grime pass.
- `chalk(L, amount(a, b), tone, mres)`: chalky oxidation (old paint left in the sun): amount × fbm noise (big soft patches +
  a fine mottle) → the paint bleached toward `tone` and fully matte; heaviest on what faces the sky. No random stream.
- `textureSteps(model, S, paintHex, paint, masks)`: canvases, normal from height, cache. 1024 full, 512 LOW.
- The Goat's atlas is pixel-identical to before the kit (checked: `/root/o2d_tools/rm/atlashash.sh`); its texture cache is
  still its own (`goatTextureSteps`).

## Tiers
- LOW (`_modelLite()`: tier without `detail`) = `opts.lite`: fewer tube sides / bend steps, no small parts, 512 atlas.
- Budget per new rig (hard, test) = the Jeep's: every part fitted ≤ 16 000 triangles, LOW ≤ 8 400, 2 draw calls; and the
  phone frame cost (MED, LOW) ≤ the Jeep's. LOW coils = the Jeep's (84 segments, 4 sides).

## Tools
- `tools/rig-preview.html?rig=<id>` (no WebGL, headless OK): `o2dRigSil()` side view over the ref + physics outline
  (yellow) + art outline (orange) + tyres; `o2dRigView()` shaded 3/4; `o2dRigAtlas({map})` colour / masks / rough / normal;
  `o2dRigSlices(S)` paint cost per slice. Ref registration per model: `REG` in the file.
- `/root/o2d_tools/rm/`: `prev.sh` (previews), `shot.sh` (phone background-tab shots, unfreezes Chrome), `compose.sh`
  (shot next to its ref), `ghash.mjs` (geometry hash + triangles per part), `atlashash.sh`.
