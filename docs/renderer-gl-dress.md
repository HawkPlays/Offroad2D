# GL level dressing ports (`engine/gl-dress.js`)
Render only (sim untouched): the visuals that only the dropped canvas renderer drew. Look rule (user, 2026-12-17): weathered, adult, photo-matched; no toy colours, no code-built cartoon trees. Tuning: `TUNING.render.gl.dress`.

## Refuel pump (level `refuel`)
- `buildPump` in `RendererGL._sceneLevel`: one per zone at `pumpX(q)` = max(x0, x1 − 0.8), z = `pumpZ` (middle of its pad), foot at the far rim top. Pad (`padGeometry`, `dress.pad`): the trail ground carried past the far rim, flush with the rim top, w + rounded ends along x, d deep, outer edge falling into the drop; ground material of the run's surface class. One vertex-colour mesh (concrete plinth, weathered rust-brown body, grey cap, hose tube, nozzle, dark display bezel) + a display plane + an additive glow card: 3 draw calls, casts / receives shadow.
- `tickPump` (`_sceneTick`): display dark; green pulsing (6 rad/s) + glow while `v.refuelling` and v.x inside the zone.
- Bushes / objects / edge-line bulges keep clear of the pad span; no far-rim crumble ribbon across it (`gl-props.js` padAt).

## Rock paint marks (level `marks`)
- `buildMarks`: one small mesh per mark (dot / arrow / x / bar strips, the 2.5D sizes in real metres across z), vertices on the drawn surface + `lift`, polygon offset. A mark on a rock boulder (logDefs rock, within its r and z0..z1) sits flat at the boulder top and follows it per frame (`tickMarks`, `frame.dyn.logs`). Colours: worn cream, dull red for `x`.

## Level props (`props`, `propFill`)
- `dressSection` per EdgeProps section (after `_bushes`), from levelx `buildProps` (same x / layer / kind / s / flip), own seeded stream (`rndL`): older dressing keeps its placement.
- Kinds: bush = bushKnee, fern, grass = tussock, stump (cards; stumps sunk `stumpSink` x height: roots buried); branch = thin branch, log = thick branch (2.4 m x s) = flat decals lying on the trail top (pulled inside the rim: never an upright card); `rock_*` = the instanced stone (own mesh, radius x `lv.rockR`); `pine` = not drawn (no photo pine art).
- Layers: far = past the drawn far rim + `lv.farZ` (base pinned under the far rim line like every far card); edgeFar / edgeNear = ±(edge + 0.12); near = past the near rim, height capped under the rig line (dropped if < 12 cm). Bush / fern / grass sway; tint x `props.bush.shade`. LOW: every 1 / lowShare-th bend card (rocks, logs, stumps kept).
- Generated flora (canvas `scenery` pine / bush / fern mix): bushes / grass / ferns come from the props dressing (`scenery.pal`); generated pines are not drawn (a low-poly cone tree was tried: too cartoonish).

## Antenna + cargo (rig secondary motion)
- `secStep`: the 2.5D springs (TUNING.fx.sec) driven by the low-passed chassis acceleration; reset on a camera jump and on setVehicle; frozen in the showroom.
- Antenna (`buildAntenna` / `poseAntenna`): every rig but the wedge; the Goat's on the cowl near side, else the cab's rear corner (B x 0.82); a 6-ring tapered tube re-bent only when the tip moves. Cargo: a jerry can on the Goat's roof rack, hops up by max(0, cY) (never into the rack).

## Showroom glass reflection
- `RendererGL._srReflect` (tier key `reflect`, LOW off): the rig rendered mirrored about the glass top (y = 0) into a `reflect.res` scale half-float target (scene matrices updated, rig root's matrixWorld premultiplied by scale(1, −1, 1), shadow map not re-rendered), then a quad on the stand top (x ± 3.6, z ± 1.6) samples it at screen position: alpha `a` fading to 0 over H m below the near tyres' contact line, darkened by `dark` (premultiplied). +1 rig render per showroom frame.

## Tests
- 'webgl dressing (headless)': pump spot + display states, marks on the surface, level props count / edge heights, antenna per rig, Goat cargo, antenna whip on a launch.
