# Fango GT body (GL, code-built kit model)

Kit: `renderer-gl-rigkit.md`. Other rigs: `renderer-gl-rigs.md`. Status: `rig-models-status.md`.

## Model (crawler05, `look.model: "fango"`)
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
