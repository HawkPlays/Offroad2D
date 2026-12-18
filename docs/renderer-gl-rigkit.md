# Rig-model kit (GL, code-built rig bodies)

`engine/gl-rigkit.js` = what every code-built rig body shares. Models: `gl-goat.js` (Goat, own doc `renderer-gl-goat.md`),
`gl-buggy.js` (Cage Frog, below). Registry: `engine/gl-rigs.js` `RIG_MODELS` / `rigModel(look.model)`. Render only: the sim
never reads a model. Status of the rig-models work: `rig-models-status.md`.

## Add a rig
1. `engine/gl-<rig>.js`: a sliced build generator (`function*`, one section per `yield`) that fills an `Acc`, an atlas paint
   generator, and a descriptor `{ name, parts, accessories, off, art, paint, build, steps, textures, textureSteps }`.
2. Register it in `gl-rigs.js`; truck JSON `look.model: "<name>"`.
3. Record the art in the truck JSON `identity.art` (+ `identity.budget`): `tools/rig-derive.mjs <id>` then lists art vs physics.
4. Test `webgl rig bodies` (`kitFit`) runs on every registered model with `art`.

## Parts and attach points
- `KIT_PARTS` (a model lists its subset): body, frame, cage, fenders, bumpers, skid, sliders, winch, rack, ladder, snorkel,
  mirrors, lights, lightbar, glass, interior, engine. `model.setPart(name, on)` re-merges (upgrades / damage);
  descriptor `off` = parts built but not fitted (upgrades); `accessories` = parts that may leave the side outline.
- `KIT_ATTACH`, returned by every build as `attach` (chassis frame, near side z > 0): bumperF, bumperR, skid, sliders,
  lightBar, lightsF, snorkel, cage (roll-cage feet, a list: the future cage upgrade of the body rigs), winch (= the physics
  winch mount), antenna, exhaust. The renderer puts the antenna whip at `attach.antenna` (Goat: none = the cowl).
- `heads` / `tails` = lens centres (renderer beams / glows); `shockZ` optional (coil tops, default B − 0.07).

## Geometry
- `Acc(tex, paintHex, parts, lay)`: `add(part, geometry, kind | fn(cx, cy, cz, nx, ny, nz), crease)`; per triangle it
  writes uv (atlas region by the face normal: side / top / front / back, paint or grunge), vertex colour, roughness, metal,
  lamp kind. `both()` adds the far-side mirror.
- Primitives: `extr` (outline extruded along z, bevel), `box`, `cyl`, `tubePath` (spline), `pipe(points, r, seg, bend, n)`
  (bent tube: straight runs, rounded corners, no twist, open ends), `loft(rings, flip)` (skin over sections), `sweep`
  (section along a path), `sheet`, `inward` (seen from inside), `creaseNormals`.
- Material kinds `MAT`: c colour × atlas, r roughness, m metal, k lamp (1 head, 2 tail, 3 amber, 4 reverse), g = grunge
  atlas, x = brightness over the mid-grey grunge when textured (white parts: `cageW`). Tube-chassis kinds: cageW, panelIn,
  armor, mesh, red, alloy.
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
  top dust. `M` = the mask atlas (R wear, G rust, B dirt) for export.
- `textureSteps(model, S, paintHex, paint, masks)`: canvases, normal from height, cache. 1024 full, 512 LOW.
- The Goat's atlas is pixel-identical to before the kit (checked: `/root/o2d_tools/rm/atlashash.sh`); its texture cache is
  still its own (`goatTextureSteps`).

## Tiers
- LOW (`_modelLite()`: tier without `detail`) = `opts.lite`: fewer tube sides / bend steps, no small parts, 512 atlas.
- Budget per new rig (hard, test): every part fitted ≤ 11 000 triangles, LOW ≤ 5 500, 2 draw calls.

## Tools
- `tools/rig-preview.html?rig=<id>` (no WebGL, headless OK): `o2dRigSil()` side view over the ref + physics outline
  (yellow) + art outline (orange) + tyres; `o2dRigView()` shaded 3/4; `o2dRigAtlas({map})` colour / masks / rough / normal;
  `o2dRigSlices(S)` paint cost per slice. Ref registration per model: `REG` in the file.
- `/root/o2d_tools/rm/`: `prev.sh` (previews), `shot.sh` (phone background-tab shots, unfreezes Chrome), `compose.sh`
  (shot next to its ref), `ghash.mjs` (geometry hash + triangles per part), `atlashash.sh`.

## Cage Frog (crawler03, `look.model: "buggy"`)
- The white tube cage is the chassis (`cage` part): lower rails nose to tail, A post + screen pillar + roof rail + main hoop
  as one bent tube per side, bonnet rail (carries the front shock top), belt rail, doubled rear stays, tail post, braces,
  cross members, roof / screen / hoop / tail diagonals, gussets (full only). Tube 6 cm (braces 4.4 cm): thicker than real,
  so it reads at the game camera.
- `body`: navy panels riveted inside the tubes (rear quarter, door triangle, cowl side: thin plates, painted outside, dark
  inside), bonnet (loft, raised centre, scoop with a mesh mouth), nose panel, tail corners. Atlas: seams, rivets, fuel cap,
  a blank number roundel on the door panel (decal slot), bonnet pins, nose mesh; wear where the driver climbs in.
- `skid` (belly pan + ramps), `bumpers` (front bar + hoop + shackles, rear bar), `sliders` (nerf bars, out to 0.73 m),
  `winch` (drum + fairlead at the physics mount), `rack` (a farm jack on the near rear stay), `lights` (round head lamps in
  the nose, tail lamps on the rear corners, amber side markers), `lightbar` (6 lamps on the roof tube: built, not fitted),
  `interior` (floor, dash, two seats + harness, wheel, shifters, extinguisher), `engine` (block, upright radiator + fan,
  fuel cell, air box on the shoulder bar = the intake at 1.0 m, centre tail pipe at the renderer's smoke outlet).
- Wheel centres, track, tyre size, winch mount = the physics shape. Body = art (`BUGGY_ART`, mirrored in the truck JSON
  `identity.art`): inside the physics outline except the rear stays + belt (up to 0.23 m above the rear deck) and the scoop.
- Triangles: 5 320 as fitted (5 420 with the light bar), LOW 2 580 (2 690). Paint `#30457f` (atlas mutes it to the ref navy).
- Frame cost (S23U, `o2dAB` level02 day vs the placeholder, same page, background tab): MED p50 30.6 vs 28.2 ms, LOW 15.1
  vs 15.6; draw calls 93 vs 99.
