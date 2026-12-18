# Grandpa's Goat body (GL, code-built)

`engine/gl-goat.js` builds crawler01's body in code (Three.js, no GLB). Shared parts (accumulator, primitives, merge, atlas paint tools, attach points):
`renderer-gl-rigkit.md`. `look.model: "goat"` in the truck JSON switches it on;
every other rig keeps the placeholder (`_rigParts`). Refs: `assets/raw/Refs/Jeep_empty_wells_side.jpg` (main) +
`Jeep_with_wheels_ref.jpg` (scale), style: `Style-brief-offroad2d.txt` (semi-realistic, worn, muted olive, no toy look).

## Fit
- Physics first: the body follows the chassis polygons (`goatOutline(shape)`: frame / hood / cab landmarks). Step 2b outline
  (classic cues need it; mass, COM and inertia stay set explicitly by `setMassData`): upright windscreen (cowl (0.7, 0.69) ->
  (0.53, 1.2), 18° rake, was 38°), flat bonnet / fender-top line 0.69 -> 0.66 (was a 0.68 -> 0.60 wedge), vertical grille face
  x 1.96 (was an 18° nose slant), hardtop roof 1.2 to the tail. `chassis.collide` rack strip (-1.9 .. 0.45, 1.34 .. 1.39):
  upside down it rests on the rack; the drawn rack top = the strip (rails, pods and cargo stay under its top).
- Ref trace: the side ref scaled by the tyre diameter (0.92 m = 530 px in the wheels ref, 576 px/m) and registered to the
  empty-wells side by translation; `tools/rig-preview.html` `o2dRigSil()` draws the side silhouette over it (hubs at ref px
  (688 / 2196, 1184) = the static hub height -0.32). The ref is a modern 4-door; the Goat is a 1980s-90s 2-door utility.
- Side view (test 'webgl rig bodies'): shell = every part except the accessories; its silhouette = the outline within 2 cm both
  ways (no clipping, no gaps: frame rails, sliders and the dark wheel-well liners fill the frame strip). Accessories that leave
  it: roof rack + cargo + lamp pods (to the strip top 1.39 m), snorkel (ahead of the A pillar, head above the roof), ladder (2 cm
  behind the tail), winch fairlead (at the physics winch mount (2.05, 0.05)). Mirrors sit inside it.
- Width: shell |z| ≤ `_chW` (halfTrack − tyreWidth / 2 = 0.596, the physics chassis z span) + 5 mm (hinges, handles are ≤ 5 mm
  proud); flares, mirrors, snorkel, rack ≤ the tyre outer face (halfTrack + tyreWidth / 2).
- Arches: `goatArch(x0, sill, r + 0.04, y1)` = a rounded trapezoid centred on the physics axle, holding the tyre at every hub
  height from full droop to full bump (`axles[].y1`); 7.7 cm clearance (unchanged by the flares, which only go outward).
- Coil-overs: `K.shockZ` = B − 0.07 keeps the spring tops inside the wells.

## Parts
`GOAT_PARTS`: body, frame, fenders (= the flares), bumpers, winch, sliders, rack, ladder, snorkel, mirrors, lights, glass,
interior, engine. `goat.setPart(name, on)` re-merges (upgrades / damage); `partPositions(name)` for tests.
- body: rear tub (sill, rear arch, the long door, up to the belt 0.66), separate front fenders (16 cm flat tops on the hood
  line, the front arch cut out) standing 5 cm proud of a flat bonnet, cowl panel, a flat vertical full-width grille panel
  (3 cm, mesh opening = the atlas grille, set back 1.2 cm; 2 round headlight holes), greenhouse 4.5 cm in from the body side
  (the beltline step) + a belt capping, drip rails, a separate upright windscreen frame (posts, header, bottom rail, 5.5 cm deep
  = the A pillar in side view; glass 2.6 cm in, rubber seal, 2 wipers, base hinges), side / rear glass set in rubber seals
  (1.6 / 2 cm in), exposed door hinges (strap, knuckle, body leaf) + tailgate hinges (far side), pull handles + lock barrel.
- frame: rails, kick-up, cross members, tail pipe; wheel-well liners far inboard (z = F − 0.1) so the arch shows the rail, a
  coil turret over each axle (braced out from the rail, high in the arch: the coil-over's top, `shocks`), bump stops, link
  brackets under the rails. The build returns `shocks`, `drive` (transfer-case outputs) and `susp` (axle 6.5 cm, diff housings
  with pinions offset 22 cm to the near side, links from the brackets): the renderer poses them (renderer-gl-rigkit.md).
- engine (an accessory: art BELOW the physics belly, down to −0.37; side-view fit exempt): gearbox + transfer case + skid,
  near-side fuel tank on straps, the exhaust down the near side into a muffler and the tail pipe. Fills the lifted
  underbody at the game camera.
- fenders: classic stepped flares swept round each arch: flange flat on the body (7 cm), a step out, a thin flat shelf over the
  inner half of the tread (to halfTrack + 5 % tyre width), a 3.6 cm lip; bolts on the flange (full build).
- bumpers: front flat steel bar (to the frame's top-front corner) + dark under-plate + low centre beam (winch gap), rear bar,
  hitch, D-rings.
- lights: round sealed-beam headlights in the grille panel: bucket, chrome reflector bowl + bulb (lit, `reflector` / `head`),
  a domed clear glass cover (glass pass) in a chrome bezel ring 1.5 cm proud; amber parkers in chrome rims. Tail lights: a tall
  rounded-rect housing on each rear corner of the tail face (outer edge flush with the body side), 1.9 cm proud (side-view
  fit), a dark glossy `bezel` frame, the lens 1 cm inside it: red tail / brake on top (70 %), clear reverse below, split by a
  housing bar. Lenses = a reflector grid (vertical sawtooth ridges ~1.1 cm pitch, 2 mm deep, in cells; kinds `tl0..6` /
  `rv0..6`: per-cell colour + glow weight, brighter at the lens centre + jitter; glossy). Tailgate seam + hinges sit inboard.
- Draw calls: 2 (opaque body + glass). Glass is far side first (sorted), double-sided, per-vertex tint + alpha (`GLASS`: windows
  0.48 -> 0.7 bottom -> top + dust, lamp covers clear 0.16): the cabin, cage and lit reflectors show.
- Triangles: full 16.7k, LOW 8.8k (`_goatLite()`: tier without `detail`; `_goatQ()` swaps on a tier change).
- Lamps: vertex attribute `pbr.z` (1 head, 2 tail, 3 amber, 4 reverse; tail / reverse k ± 0.3 = glow weight 1 + 2.5 x the
  offset) adds emissive from the renderer's `lampM.color` (head, stall dim, cranking dip), `tailM.color` (lamps on + brake
  brightening, `lampFx.tailLens`) and `truck.revC` (R + engine running, smoothed, `lampFx.revLens` [day, + x night, rate]; no
  glow sprite: no extra draw call); the head spot light stays. `_lampFx`
  (TUNING.render.gl.lampFx): a beam fan per head lens in the body's x-y plane (light in the air ahead, depth-tested), and
  camera-facing halo / core glows AT each head / tail lens, depth-tested and x how far the lens faces the camera. This view
  looks from behind-right, so the head lenses (facing +x) show only at hard right yaw (proud bezel + dome rim from ~20°, glows
  from ~25°; max yaw 35°), the tails while the tail face shows: no light through the body. `goat.heads` / `goat.tails` = lens
  centres. Rack pods are unlit lenses.
- Rope: the drawn rope starts at the physics winch mount = the fairlead; the drum carries rope wraps and a strand to it.

## Build cost
- Sliced + cached: `goatSteps` (geometry, a section per step) and `goatTextureSteps` (atlas paint a section per step, normal
  map 128 rows per step) are generators; results are cached per shape / tier / paint, so `setVehicle`, `prewarmRig` and a tier
  switch only merge (~60 ms) + upload. The warm-up (index.html) drains `renderer.rigSteps(shape)` between frames behind the
  loading screen (selected rig: both tiers). Phone CPU: geometry ~0.5 s full / 0.16 s LOW in slices of ≤ ~85 ms. Atlas paint
  (S23U, `tools/rig-preview.html` `o2dRigSlices(S)`, Chrome in front): ~0.3 s full / ~0.15 s LOW, max slice ~62 ms (the
  deferred canvas flush at the first mask blit); the step 2b masks added ~0.19 / ~0.09 s.

## Materials
- One `MeshStandardMaterial`: atlas `map` x vertex colour, baked `normalMap`, `roughnessMap` (G) x `pbr.x`, metalness = `pbr.y`;
  env map (`goatEnv` x `rimEnv`), wet patch. Headless: no textures (vertex colours = paint).
- Atlas (`goatTextures(S)`, 1024 full / 512 LOW, painted once on a canvas, cached): paint regions by projection (side x-y, top
  x-z, front / back z-y) + a neutral grunge set for trim (x vertex colour). Painted: olive mottling + grain, panel tones (door
  darker / greener, hardtop chalkier, front fenders warmer, bonnet sunnier), panel seams with grime in the gaps, edge chips
  (grey primer ring, bare steel or rusted core), wobbly tapering rust drips (hinges, window corners, drip rail, fuel door, under
  the tail lights), splatter fans round the arches, mesh grille (no slots, no badges), blank plate. Height -> normal: seams,
  hinges, dents, roof ribs, grille mesh, grain, blisters, pitting, mud crust.
- Masks (step 2b): per layout a small propensity canvas says WHERE (R rust: sill, arch surrounds wide enough to show past the
  flares, door bottom + window corners, drip rails, A pillar, belt step, cowl, bonnet / fender edges, tailgate bottom, under the
  tail lights; G dirt: low sides, round + behind the arches, the tail, top dust in the cowl / gutters / drip rails; B wear: door
  handle, sill step, arm rest, grab corners, fender tops at the cowl, tailgate handle + top, ladder standoffs), x value-noise
  fbm in metre space (`NZ`; shared scale across layouts) -> layers at 1/2 atlas res (1/4 LOW), scaled up: sun fade (chalky,
  rougher; top + upper cab), wear-through (grey primer -> bare steel, smoother), rust stain -> paint blisters (raised) ->
  rust-through (dark, pitted, rough), mud (dried light edge, dark wet core, rough, crust) or top dust. `goatTextures(S, paint,
  shape, true)` also returns `masks` (R wear, G rust, B dirt; atlas layout) for a later GLB bake; `o2dRigAtlas({map})` in
  `tools/rig-preview.html` shows colour / masks / rough / normal headless.
- Glass (plain old glass, not a tint): per pane bottom -> top gradient (`#0c1110` alpha 0.48 -> `#29322f` alpha 0.7: the seats
  and the lighter `cage` tubes show), then the glass shader (windows only, attribute `gq` = pane metres u / v / width (< 0 =
  windscreen) / height): blotchy dust film, thicker at the seals and the bottom, dried water spots, fine scratches, windscreen
  wiper arcs (cleaner inside, a dirt ridge at the sweep edge), a faint broken sheen; dust is matte (roughness up). Dirt level
  `uGDirt` (`goat.setGlassDirt(k)`, 0 clean .. 1 heavy): starts at `TUNING.render.gl.goatGlass.dirt` 0.3 (slight dust, a
  normal jeep); a later procedural-dirt step raises it with driving (1 = the heavy look). Env map x `goatEnv.glass`.
- Frame cost (S23U, o2dAB level02 day vs the placeholder, same page): MED p50 +2.2-2.6 ms (p90 equal), LOW +0.5 ms; draw calls
  106 vs 115 (fewer), +10k tris. Step 2b (o2dBench level02 day, new vs old): MED p50 12.4-13.5 vs 13.8 ms, LOW 6.3 vs 6.3: no
  measurable change. Phone timings swing ±40 %.
- Looks checked on the phone (gl-compare): day / dusk / night MED, day LOW, showroom.
