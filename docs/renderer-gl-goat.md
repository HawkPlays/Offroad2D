# Grandpa's Goat body (GL, code-built)

`engine/gl-goat.js` builds crawler01's body in code (Three.js, no GLB). `look.model: "goat"` in the truck JSON switches it on;
every other rig keeps the placeholder (`_rigParts`). Refs: `assets/raw/Jeep_empty_wells_side.jpg` (main) +
`Jeep_with_wheels_ref.jpg` (scale), style: `Style-brief-offroad2d.txt` (semi-realistic, worn, muted olive, no toy look).

## Fit
- Physics first: the body follows the chassis polygons (`goatOutline(shape)`: frame / hood / cab landmarks). The collision roof
  (cab) runs at the cab height 1.2 m to the tail (hardtop); mass, COM and inertia are set explicitly (`setMassData`), unchanged.
- Ref trace: the side ref scaled by the tyre diameter (0.92 m = 530 px in the wheels ref, 576 px/m; wheelbase 2.62 m ≈ 2.6) and
  registered to the empty-wells side by translation (scale 1.00). The ref is a 4-door; the Goat is a long 2-door (one long door,
  one long quarter window), roof 1.18 ≈ 1.2, then fitted to the physics: hood line, windscreen line, nose slant, frame nose wedge.
- Side view (test 'webgl rig bodies'): shell = every part except the accessories; its silhouette = the outline within 2 cm both
  ways (no clipping, no gaps: frame rails, sliders and the dark wheel-well liners fill the frame strip). Accessories that leave
  it: roof rack + cargo + lamp pods (to ~1.48 m), snorkel (ahead of the A pillar, head above the roof), ladder (2 cm behind the
  tail), winch fairlead (at the physics winch mount (2.05, 0.05), 4 cm proud of the nose slant). Mirrors sit inside it.
- Width: shell |z| ≤ `_chW` (halfTrack − tyreWidth / 2 = 0.596, the physics chassis z span) + 5 mm; flares, mirrors, snorkel,
  rack ≤ the tyre outer face (halfTrack + tyreWidth / 2): anything that reaches them already touches the tyre.
- Arches: `goatArch(x0, sill, r + 0.04, y1)` = a rounded trapezoid centred on the physics axle, holding the tyre at every hub
  height from full droop to full bump (`axles[].y1`); 7.7 cm clearance. Flares = a swept band round each arch (body side ->
  over the tyre's outer face), clipped to the outline; bolts on the full build.
- Coil-overs: `K.shockZ` = B − 0.07 keeps the spring tops inside the wells (they stood through the flares).

## Parts
`GOAT_PARTS`: body (tub, greenhouse, roof, pillars, hinges, handle), frame (rails, kick-ups, cross-members, skid, liners, tail
pipe), fenders, bumpers (+ D-rings, hitch), winch (drum + rope wraps, motor, gearbox, tie bars, fairlead, rope to the fairlead),
sliders, rack (+ jack, boards, lamp pods), ladder, snorkel (near side), mirrors, lights, glass, interior (dash, wheel, seats,
bench, cage). `goat.setPart(name, on)` re-merges (upgrades / damage); `partPositions(name)` for tests.
- Draw calls: 2 (opaque body + glass). Glass is far side first (sorted), double-sided, opacity 0.6: the cabin and cage show.
- Triangles: full ~11k, LOW ~5.5k (`_goatLite()`: tier without `detail`; `_goatQ()` swaps on a tier change, each built once).
- Lamps: vertex attribute `pbr.z` (1 head, 2 tail, 3 amber) adds emissive from the renderer's own `lampM.color` (head, stall dim,
  cranking dip) and `tailM.color`; the head spot light stays. Rack pods are unlit lenses.
- Rope: the drawn rope starts at the physics winch mount = the fairlead; the drum carries rope wraps and a strand to it.

## Materials
- One `MeshStandardMaterial`: atlas `map` x vertex colour, baked `normalMap`, `roughnessMap` (G) x `pbr.x`, metalness = `pbr.y`;
  env map (`goatEnv` x `rimEnv`), wet patch. Headless: no textures (vertex colours = paint).
- Atlas (`goatTextures(S)`, 1024 full / 512 LOW, painted once on a canvas, cached): paint regions by projection (side x-y, top
  x-z, front / back z-y) + a neutral grunge set for trim (x vertex colour). Painted: olive mottling + sun fade, panel seams, edge
  wear chips (more low down / round the door), rust spots + streaks (hinges, window corners, drip rail, sill), mud darker toward
  the bottom + splatter fans round the arches, dust on the top, mesh grille (no slots, no badges), blank plate. Height -> normal:
  seams, hinges, dents, hood vents, roof ribs, grille mesh, grain.
- Build cost (phone CPU): full ~0.5 s geometry + the atlas paint, at rig prewarm / first use.
- Frame cost (S23U, o2dAB level02 day vs the placeholder, same page): MED p50 +2.2-2.6 ms (p90 equal), LOW +0.5 ms; draw calls
  106 vs 115 (fewer), +10k tris. Phone timings swing ±40 %.
- Looks checked on the phone (gl-compare): day / dusk / night MED, day LOW, showroom.
