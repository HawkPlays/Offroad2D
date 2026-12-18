# Rig models built with the kit (GL)

Kit: `renderer-gl-rigkit.md` (parts, atlas tools, tiers). Goat: `renderer-gl-goat.md`. Status of the work: `rig-models-status.md`.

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
- An old full-size pickup LIFTED over huge tyres. Drawn in a body frame at the Bogger_side ref's proportions (181 px/m by
  the arch centres, roof aligned) and stored `LIFT` = 0.45 m higher in the chassis frame: the tyre tops sit ~0.5 m under the
  arch tops at rest and just fill the arches at full bump. Hubs, track, tyre size = the physics. Body half-width 1.0 m = the
  front ref (greenhouse 0.93, flares 1.14, mirrors 1.20): it reaches 0.20 m over the tyres (inner faces 0.80, outer 1.30 = the
  widest point), which rise into the arch tunnels. Body height and width are art-vs-physics gaps (collision + lanes untouched).
- `body`: front clip + cab lower as one full-width shell up to the fender line (arches cut through, dark tunnels + underside),
  the raised black bonnet centre (loft, power bulge), cowl; bed (walls, rail caps, black corner caps, floor, tubs, front wall,
  tailgate with a proud stamping, cap and handle), arch well liners at z 0.47; greenhouse sides with sealed window holes,
  roof + drip rails, back wall + rear window, vent divider; the windscreen in its own frame on the cowl (A pillar 20° from
  vertical, glass in a rubber seal, wipers); grille = a black surround across the nose (mesh centre) with proud satin bars;
  valance slots; kit door handles; fuel door.
- `fenders`: the kit's stepped flare (k 1.35, out to z 1.14, steel bolts, clean black) round both arches; the rocker band
  (paint kind: black in the atlas, so it takes wear and grime).
- `frame`: ladder rails low under the cab and kicked up over each axle (the kick-ups cross the arch gaps: what shows of the
  frame at the game camera), cross members, a shock hoop + tab in each well (= `shocks`), bump stops, link brackets
  (= `susp.links`), body mounts. `engine`: sump, bell housing, gearbox, transfer case with both outputs on the near side
  (`drive`), skid plate (the belly, −0.095 m), a tank behind the rear axle.
- Renderer-posed (kit pieces, `susp`): axle tubes 8 cm, offset diffs with pinion + cover (z +0.22), long link arms from the
  frame brackets, fat coil-overs from the hoops, driveshafts from the transfer case; they follow the wheel travel.
- `bumpers` (paint kind, black in the atlas): front bar + a winch cradle under its centre (the fairlead is at the physics
  mount, 0.45 m under the bumper line), frame horns, red tow hooks; rear step bumper + pad + hitch. `lights`: kit rectangular
  head lamps in the grille's lamp panels, amber turn lamps, fender markers, kit tail-lamp clusters on the rear corners + a red
  side marker round each corner. `mirrors` (kit, with a brace), `snorkel` (clean black, near side, intake 2.0 m), `exhaust`
  (headers, a muffler each side, kit polished stacks through the bed front, staggered in x; `smoke` from both), `rack` (jerry
  can + shovel), `interior`, `glass`; `lightbar` and `sliders` built, not fitted.
- Atlas (body frame, y 1.70 .. −0.46, z ±1.10): old sun-faded orange = the kit's muted paint × `TINT` (darker, greyer than
  the ref's fresh paint), dead flat (roughness ~0.8, no sheen), kit `chalk` oxidation (`CHALK` tone: heavy on the roof, bonnet
  shoulders, bed rails; graded down the sides), panel tones, black bonnet centre / rocker / bumper regions (re-darkened after
  the masks + chalk), panel lines, fuel door, a blank decal slot;
  masks: rust low and on the arch lips / corners, edge wear, top dust (no mud patches); `grime`: a graded film heavier toward
  the sills + a fan thrown up and back by each tyre (hubs 0.45 m under the arch centres), lighter on the ends.
- Rims: `look.rimTint` (rim × `look.rim` `#141415`) + `rimFinish: matte` (rough 0.9, specular × 0.35): matte black.
- At the 2.5D camera (oblique: depth shifts right / down by cos 30° / sin 30°) the rocker hides the underbody inboard of it
  down to ~0.4 m under it at the centre line: the arch gaps show the liner, the frame kick-up and the coil-over; under the
  cab the link arms, the lower driveshafts and the diffs behind the tyres. The rest shows in the showroom and when it tilts.
- Triangles: 10 600 as fitted, LOW 5 400 (every part ~11 100 / 5 600). Paint `#e46f1c`.
