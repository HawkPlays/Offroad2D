# Rig-model kit (GL, code-built rig bodies)

`engine/gl-rigkit.js` = what every code-built rig body shares. Models: `gl-goat.js` (Goat, own doc `renderer-gl-goat.md`),
`gl-buggy.js` (Cage Frog), `gl-bogger.js` (Mud Hippo), below. Registry: `engine/gl-rigs.js` `RIG_MODELS` / `rigModel(look.model)`. Render only: the sim
never reads a model. Status of the rig-models work: `rig-models-status.md`.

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
  `smoke` = exhaust outlet {x, y, z, twin, xFar, yFar} (staggered twin stacks; else the renderer's style default).
- Coil-overs (renderer, every rig): top eye on the sprung body, lower eye on a bracket on the axle tube just inboard of the
  knuckle (hub y + 5 cm), so they stretch and compress with the wheel travel.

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
- Budget per new rig (hard, test) = the Jeep's: every part fitted ≤ 16 000 triangles, LOW ≤ 8 400, 2 draw calls; and the
  phone frame cost (MED, LOW) ≤ the Jeep's.

## Tools
- `tools/rig-preview.html?rig=<id>` (no WebGL, headless OK): `o2dRigSil()` side view over the ref + physics outline
  (yellow) + art outline (orange) + tyres; `o2dRigView()` shaded 3/4; `o2dRigAtlas({map})` colour / masks / rough / normal;
  `o2dRigSlices(S)` paint cost per slice. Ref registration per model: `REG` in the file.
- `/root/o2d_tools/rm/`: `prev.sh` (previews), `shot.sh` (phone background-tab shots, unfreezes Chrome), `compose.sh`
  (shot next to its ref), `ghash.mjs` (geometry hash + triangles per part), `atlashash.sh`.

## Cage Frog (crawler03, `look.model: "buggy"`)
- Drawn at the Buggy_s ref's proportions (255 px/m, roof aligned): taller than the physics envelope, the belly rail at
  −0.32 m (physics frame bottom −0.10). Wheel centres, track, tyre size, winch mount = the physics shape.
- The dark grey tube cage is the chassis (`cage`, kind cageD), only the tubes the refs show: lower rail tail to nose (rear kink,
  front clip rise), A post + screen pillar + roof rail + main hoop as one bent tube per side, hood rail, belt rail, rear stay,
  tail post, nose post, door bar, the rail under the rear panel + a rear truss, the cowl edge, two front clip posts, the belly
  rail with 3 posts, cross members, harness bar, roof V, screen V, one rear X, shock hoop / cross with twin bracket tabs.
  Tube 6 cm (braces 4.4 cm): thicker than real, so it reads at the game camera.
- `body`: navy panels riveted inside the tubes (rear quarter, door triangle, cowl side), bonnet (loft, raised centre, a
  painted mesh vent on the front slope), nose panel, tail corners. Atlas: seams, rivets, fuel cap, a blank number roundel on
  the door panel (decal slot), bonnet pins, nose mesh; wear where the driver climbs in.
- `skid` (belly pan between the belly rails, rear ramp under the engine, plate under the front clip), `bumpers` (front hoop +
  tie-backs + lower bars, shackles; rear bar + tow tabs), `sliders` (nerf bars: built, not fitted; the refs show none),
  `winch` (drum behind the nose, fairlead through it at the physics mount), `rack` (a farm jack on the near rear stay),
  `lights` (round head lamps in the nose, tail lamps on the rear corners, amber side markers), `lightbar` (6 lamps on the roof
  tube: built, not fitted), `interior` (floor, dash, two seats on pedestals + harness, wheel, shifters, extinguisher),
  `engine` (block, upright radiator + fan over the fuel cell, air box on the harness bar = the intake at 1.0 m, centre tail
  pipe = `smoke`). Coil-overs: near-vertical, tops under the hood (front) and under the belt (rear).
- Triangles: 5 450 as fitted, LOW 2 760 (every part 5 900 / 3 000).

## Mud Hippo (crawler02, `look.model: "bogger"`)
- An old full-size pickup lifted over huge tyres, drawn at the Bogger_side ref's proportions (181 px/m by the arch centres,
  roof aligned: the tyre top meets the arch top at rest). Body half-width 0.78 m = the physics chassis half-width (tyre inner
  faces); the tyres stand outboard (outer face 1.30 m, the widest-rig rule); flares reach 0.93 m.
- `body`: front clip + cab lower as one shell (both arch notches through it, `well` liners at z 0.47 behind them), bed (thin
  walls with the rear arch, floor, wheel tubs, front wall, tailgate), greenhouse side frames with the window holes, roof, back
  wall with the rear window, vent window divider, matte black bonnet (loft, raised centre), grille surround (cells painted).
- `fenders` (black flares swept along both arches), `frame` (ladder rails), `bumpers` (black steel front bumper with a deep
  centre, red tow hooks, rear step bumper + hitch), `winch` (drum behind the bumper, fairlead at the physics mount),
  `lights` (rectangular head lamps, amber turn lamps, fender markers, tall tail lamps with reverse cells), `mirrors` (square
  heads on stalks), `snorkel` (near side: along the fender top, up the A pillar, head above the roof facing forward = intake
  1.55 m), `exhaust` (twin stacks rising through the front corners of the bed, staggered in x so both read in side view,
  slash-cut tips, perforated shields; `smoke` from both tips), `rack` (red jerry can + mud shovel in the bed), `interior`
  (bench seat, dash, big wheel, gear stick), `glass`; `lightbar` (roof) and `sliders` (rock sliders): built, not fitted.
- Atlas: worn orange, black bonnet top / skirt / nose, black rocker band + stripe, door gap, crease line, handle, fuel door,
  a blank decal slot on the bed (customisation), grille cells + lamp recesses, valance slots, tailgate stamping + handle;
  rust at the bed corners / arch lips / door bottoms, mud low + spray behind the tyres, wear on the door edge and bed caps.
- Coil-overs: tops on brackets under the front fender / under the bed floor, in front of the arch liners.
- Triangles: 3 720 as fitted, LOW 2 200 (every part 4 160 / 2 420). Paint `#e46f1c`; the kit mutes paint hard, so the atlas multiplies it back to the ref's burnt orange; the matte black bonnet is re-darkened after the masks (only a little chalk shows).
