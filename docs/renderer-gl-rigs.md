# Rig models built with the kit (GL)

Kit: `renderer-gl-rigkit.md` (parts, atlas tools, tiers). Goat: `renderer-gl-goat.md`. Look rules for every rig:
`rig-models-rules.md`. Status of the work: `rig-models-status.md`.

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

## V8 Truggy (crawler04, `look.model: "truggy"`)
- The front half of an old two-door coupe cut off behind the doors, on a tube back half. Drawn in a body frame at the
  Truggy_side ref's proportions (237 px/m: the front arch centre on the front axle, the roof on the physics roof) and stored
  `LIFT` = 0.10 m higher. Hubs, track, tyre size = the physics. Body half-width 0.95 m (front ref; greenhouse 0.86 at the
  belt leaning in to 0.66 at the roof, flares 1.04, mirrors 1.09), the tyres stand out to 1.116 = the widest point.
- ORIGINAL face (the ref resembles a real 1970s car): one full-width grille recess notched into the nose (mesh back, plain
  satin bars, thin bright lips), four small kit round lamps in pods, a single low ram scoop, bonnet pins, a straight slim
  bumper bar; no stripes, gills, badges or the ref's split grille / twin-nostril scoop.
- `body`: front clip + cab lower as one full-width shell (rounded shoulders: 3.5 cm bevel; the arches cut through as dark
  tunnels; cab floor at the belt), nose cheeks beside the grille, a crowned bonnet skin (loft), scoop, the leaning greenhouse
  (sheared extrusion `lean()`: side frames with a satin reveal, roof with drip rails, back wall + window), the windscreen
  between the A pillars (glass quad, cowl, bright header / sill, wipers), kit door handles; arch liners at z 0.39.
- Front arches: opened to 0.60 m round the hub's full-bump position (arch top = the ref's): the tyre top sits at the rocker
  line at rest, 0.42 m under the arch top; in the gap the frame rail (kick-up), the shock tower + coil-over, the liner.
- `fenders`: the kit's stepped flare (k 1, bolted, clean black). `frame`: rails low under the cab, kicked up over both axles
  (the rear kick-up carries the tube back), cross members, front shock towers, bump stops, link brackets.
- `cage` (dark grey, 6 cm): main hoop behind the cab + an X across it, rear stays down to the deck, the deck's outer loop +
  inner rails + cross tubes, uprights / kickers / outriggers down to the frame, steel deck plates over the tyres, and a SOLID
  sheet skirt under each outer deck rail (`SK` 0.50: a fender over the rear tyre, riveted, a tube along its lower edge).
  The rear coil-over's top eye sits on a gusset under the deck behind the skirt, so the spring runs up out of sight.
- `engine`: block + sump (shows through the arch gap), gearbox, transfer case (`drive`), the fuel cell between the rear
  rails (straps, sight gauges). `skid`: belly plate (= the physics belly, 0.08 m under the origin) + a front skid under the chin.
  `bumpers`: nose bar, frame horns, winch plate at the physics mount, a red hook; tube rear bumper. `winch`: drum + fairlead.
- `lights`: the four head lamps (`heads` = each pair's centre), amber fender markers, kit tail-lamp clusters on plates under
  the deck's rear corners, a red side marker on each skirt. `mirrors` (kit, bright). `exhaust`: headers out behind each front
  tyre into a side pipe under the sill, slash-cut end ahead of the rear tyre (`smoke`, twin, outboard of the chassis).
  `rack`: a farm jack on the near deck plate, the fuel cell's filler neck up through the deck well. `interior`: two bucket
  seats, dash, wheel, shifter. `lightbar` (roof front edge): built, not fitted.
- Atlas (body frame, x −2.35 .. 2.40, y 1.35 .. −0.30, z ±1.0): oxide red = the kit's muted paint × `TINT` + a grey-brown
  `WASH`, dead flat, kit `chalk` (pink-grey `CHALK`) on bonnet / roof / shoulders, a darker door, seams (doors, sill, crease,
  bonnet gaps, cowl vents), the ghost of a number panel on the door (decal slot), rust low / arch lip / cut cab edge / roof
  blooms, edge wear; `grime`: a dust band along the side, a film toward the sills, a fan behind each front tyre, the cab's
  back wall caked by the rear tyres.
- Rims bronze (`look.rim` `#a9844f`, `rimFinish: bronze`). Triangles: 11 700 as fitted, LOW 5 300.

## Fango GT (crawler05, `look.model: "fango"`)
- `engine/gl-fango.js`: a lifted mid-engine wedge coupe drawn in its own body frame at the Fango_S ref's proportions (223 px/m:
  both arch centres on the axles) and stored `LIFT` 0.14 m higher (roof 1.14 vs the physics 1.0; the flat floor ≈ the physics
  belly). Shape reference only: the Thrixel shell (`assets/raw/thrixel/fango`, never imported; user 2026-12-18).
- Lower body = a LOFT through cross-sections nose → tail (`section(x)`): plan width `hwF(x)` (nose taper 0.72, front fenders
  0.895, waist 0.835 at the cabin, rear haunches 0.92 = `BW`), a crisp character-line step (`CL(x)`: high over the front
  fender, dipping along the door, kicking up into the haunch), the side rolling in to a crisp shoulder, the top over to the
  centre (`yMid` / `yTop`: a valley bonnet between raised fender blisters, a haunch crown at the rear). The arches cut up into
  the sections' bottom edge (stations = the arch polyline points), a dark tunnel strip round each arch, a nose cap and a flat
  Kamm tail face. `zSide(x, y)` / `yOn(x, z)` place parts on the surface. Side skirt between the arches.
- Greenhouse + flying buttress = ONE leaning wall per side; one door pane set ~4 cm deep behind a proud black frame (reads
  in clay); windscreen set back between proud body-colour A pillars; roof scoop (the intake); filler cap on the buttress.
- Own cues (not the ref's / a Countach's): chevron vent slats in a V either side of a centre spine on the black engine
  cover; slanted "ladder" tail lamps (two red bars over a clear reverse bar in a black trapezoid housing); a low three-fin gill
  ahead of each rear wheel; the wedge broken by fender blisters and the hip kick; a small ducktail lip.
- Lamps: kit `headLampRect` in rounded pods (rrect section) on the nose corners, amber strips on the nose face, a clear strip
  under the ducktail. Twin polished tail pipes in the tail's mesh panel (`smoke` twin, behind the body).
- Flares: the kit flare section swept per point (`sweepV`) so it follows the body width (outer edge `flareZ` ≤ 1.006, tyre
  face 1.016), bolted. Bumpers: a chunky front bumper out to the physics winch mount; rocker band, lower nose / tail and that
  bumper are paint-kind, painted black in the atlas. Upgrade built, not fitted: roof light bar.
- Paint: aubergine (kit base × `TINT` + a grey-violet wash), dead flat, a LIGHT chalk bloom, wear on edges, rust only on the
  sills: `K.masks(..., { rust: 0.45, fade: 0.25 })` (alloy panels), graded grime + a fan behind each tyre. Faint door roundel.
- 8.9k triangles (LOW 4.4k), 2 draw calls. Rims silver alloy (truck JSON `look`).
- Tools (outside the repo): `/root/o2d_tools/thrixel/clay.js` `run()` = clay side-by-side vs a GLB, `painted()` = software
  atlas render of a kit model (no WebGL: the phone-free stand-in for painted shots). Copy to `tools/_clay.js`, drive via `rm/prev.sh`.
