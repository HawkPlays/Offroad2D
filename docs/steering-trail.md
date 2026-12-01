# Lateral trail, steering, edge falls, side walls (2.5D)

Files: `engine/trail.js` (`TRAIL`), `engine/vehicle.js` (`DEFAULT_STEER`, per truck `steer {}`, `track?`), `engine/physics.js`.

## Model
- Kinematic layer over planck x-y. `controls.steer` −1..1 → front angle (≤ `maxSteer`, `rack`) → bicycle yaw (±`maxYaw` 20°).
- Yaw rate lags the bicycle rate by `yawLag` 0.15 s (`yawRate`).
- The heading turns about the REAR axle (`_rearLx`: z += −xr·Δsin yaw): rear tyres track inside, never swing out into walls/boulders.
- z' = vx·tan yaw, no z clamp.
- Held input = wheel angle held. Released = wheels ease to STRAIGHT only (`caster` 3.5 /s exp, ≤ `release`·`rack` rad/s, never past 0).
- Released steering KEEPS the heading: no yaw self-centring (user decision; a released lane change keeps drifting until steered back). Tests steer actively to hold a line. Test 'steering holds its angle'.
- Parked + released = wheels keep their angle.
- Each wheel (lx, lz = ±halfTrack) sits at its rotated (x, z); joint anchors slide lx(cos−1) − lz·sin along chassis x (left side leads turning right → angled log/ledge hits). Wheel z picks surfaces + its lane.

## Walls holding the truck
- Held by a `barrier` edge or a wall: z holds, the heading may not creep deeper (`zTry` test). The nose eases ≤ min(`berm`·|vx|, `bermMax` 0.5) rad/s in graded steps (`_easeOut` ¼/½/1).
- An eased/held heading zeroes `yawRate`. A carried easing step caused per-frame yaw flip-flop jitter against boulders.
- `vehicle._zBlocked(z, yaw)`: a tyre/chassis entering a partial log it already overlaps in x-y, or a lateral dy rise > `steer.wallStep` 0.25, holds z (then yaw) → slides along. On rock it never lets steering deepen an overlap (wood: only new entry).

## Edge types, lip and falls
- `TRAIL`: half 1.15, soft 1.0, `edge` 1.9, `lipZ` 2.65 crest, `rim` 2.85, `treadIn` 0.1. Lip `lipW` 0.2, `lipH` 0.14 cosine ridge via `lipAt`; berm `bermW` 0.6, `bermH` 0.22. Spawn / `_edgeClear` clamp z to ±`half`.
- Level `edges` (level-format.md) pick `lip` (default) / `shoulder` / `barrier` / `cliff` per x and side: `edgeOffset(T, E, x, z)` replaces the old berm + lip term inside `laneOffset` (E rides on `zones.edges` like `camber`; `Physics.edgeTypeAt(x, z)`). Tuning: `TUNING.edges {shoulderDeg 20, ramp 1}`.
- Rounded sections (`trail.js edgeEnv`): a tyre's y-z section = flat tread (half-width hw − `treadIn`) + a quarter-ellipse shoulder/sidewall `treadIn` wide and `TUNING.edges.sidewall` 0.5 × radius tall (`vehicle._sideH()`). Its lane height over the edge = the ENVELOPE of the cross-profile (berm + lip + drop) under the whole section: max over u of G(z + u) − lift(u). Continuous by construction: it climbs the ridge on its shoulder, rests flat on the crest, rolls off the rim corner round its sidewall. Exact critical points (lip crest, rim corner) are added to the 17 cosine-spaced samples. Test 'edge contact'.
- The berm + lip are sampled about the hub z, never along the heading (a heading-line berm became a fore-aft ramp that rolled a parked truck in neutral). The drop is sampled along the heading line (`zq`) under the flat tread only (rim face = an x-step for a returning tyre) and about the hub z under the shoulder (else a yawed hanging tyre's shoulder rubbed a fore-aft ramp off the corner behind it = creep in neutral).
- Side push (`vehicle._edgeSlide`): each loaded tyre feels the envelope slope s under it (`edgeEnvSlope`, = ground slope at the touching point, capped `slopeMax` 3). Side grip holds `sideMu` 0.6·load; the excess (|s| − sideMu)·load slides the truck downhill (`vSlide`, brakes at `slideDecel` 2.5, ≤ `slideMax` 0.8 m/s). Berms (≤ 0.47) hold a parked truck; the lip faces (~1.1) and the rim corner roll a tyre off: released on the outer face it rolls over the corner and hangs, on the inner face back down onto the berm. A drive moving the truck up the slope (lateral speed against the push, full at `climbV` 0.1 m/s) overrides it: pushed = climbs. Renderer draws a stone kerb on lip / barrier crests only.
- A plain `lip` holds nothing: no z reset, no lateral-speed zeroing, no heading clamp. At 80 % steer the tyre climbs berm + ridge and the truck goes over with lockers in (test 'trail edges'; open diffs: the hanging tyres spin and it hangs). Stopped with a tyre on the berm it stays (L: engine brake; neutral: berm slope < sideMu).
- `barrier` only: a tyre's OUTER EDGE can't cross the crest outward (`_lipCross`, wheel x + z checked against `edgeTypeAt`): z holds, then yaw, the nose eases straight. No lock-through, no speed escape.
- `shoulder`: the near tyres sit lower, the suspension roll (`bodyRoll`, + = near side down) leans the body out; a lip leans it in (berm). `cliff`: nothing before the drop.
- Past the rim the ground drops (`edgeDrop` −`dropH` 8 m, physics lanes only): once its whole section is past the corner a tyre just droops (no contact, no damage). Hang / off flags use the load-bearing tread edge `|z| − hwT` (`vehicle._hwT()` = width/2 − `treadIn`): past `rim + dropW` a tyre also loses every other collider (`offEdge`; back only `TUNING.tip.offHyst` 0.05 m inside).
- A hanging tyre moving back in sideways (`_zBlocked`, any z change) may raise the envelope under it at most `TUNING.tip.rimPen` 0.008 m above where it is now (its bottom or the ground it rests on) per step; refused, `_lateral` takes the largest allowed fraction (½ … 1/16) of the step: it rides up the corner on its sidewall curve, ≤ 1 cm per sub-step, or the face stops it. (Allowing tMax + 2 cm sank it into the face and popped it out: a staircase up the drop.) Test 'edge hang' (b2): sink ≤ 2 cm beyond soft-tyre deflection.
- Hanging tyres (`w.hang`, past rim + 0.15·dropW, hysteresis) cap the body lean toward that side at `TUNING.tip.hangLean` 0.12 rad (stiff damped stop in `_suspension`, never a clamp): the frame rests on the rim, no belly slam, no diagonal see-saw.
- Tip rule (`TUNING.tip`): support = tyres on the trail top + the belly resting on the rim, so the truck tips ONLY once its centre (trail z) is past the rim by `margin` 0.06 m: geometry, never live contacts (a tyre lifting as it rocks on 3 used to flip the tip on/off each frame and ratchet z out = the jitter-then-fall bug). One tyre, two of a side or a diagonal hanging with the centre over the trail = it hangs; it reverses back (test 'edge hang').
- `_startTip(sd)` latches (never flips back): a rigid pivot about the rim edge from rest, I = m(ρ² + a² + h²), h = chassis origin above the trail top. The drive's own sideways motion carries on (base z); the centre's swing and the drawn drop `rollDy` (renderer `_tz` adds it) are closed-form in the roll. Tyre and belly lanes are held where the tip started (the belly on the rim is the pivot; dropping it, or the far tyres sliding out onto the berm with the swing, slammed the bump stops).
- Release at `FALL.commit`·rollMax (far side rollMaxFar) → `_startFall`: every contact off; the drawn drop + its rate move into the planck bodies (position + velocity), roll rate and sideways speed carry on. Falling: roll coasts, then eases to a stop at `rollMax` 0.8 (far 0.55, decel ≥ `rollDecel`); z pushed out (`azOut`, ≤ `zOut`) until clear of rim + halfTrack + 0.3, then decays; vx decays `vxDrag`; nose pitches toward `noseDown` (≤ `noseRate`). No step in any rate (test: accel < 40).
- Body roll (`sRoll`) is held while tipping / falling; the renderer draws edge roll + body roll on the sprung parts, so the lean carries straight into the tip.
- FALL_DEPTH 1.2 m under `groundAt(x)` = `fell-off` event. Headlights off whenever falling or |roll| > 0.15.
- Renderer `_truckFrame` maps the extrusion vector through the roll so the body never collapses flat.
- `reset()`/`recover()` → `_edgeClear` (recover off the edge = back on the trail at `groundAt`).

## Lanes
- Each wheel collides only with its own lane collider (`addLane`, CAT.LANE<<k, 11 lane bits). Shared rigid ground = CAT.GROUND for chassis/logs.
- Chassis BELLY lane (`vehicle.belly`, `win` = half-length + 0.6, yawed footprint, physics `_bellyAt`): the higher of the zone steps / shelves across the frame (`lane.belly` ~0.8·body half-width, 5 samples) and the edge envelope (berm + lip + drop) under the drawn body width (`lane.bodyW` = halfTrack − tyre/2 − 0.1, renderer `B`; corners `BELLY_RS` 0.02), both tilted by the body roll (`lane.tilt` = sin sRoll). No ruts / noise. It rests or high-centres on the lip / rim instead of sinking (test 'edge contact' (d): ≤ 2 cm). Its contact force × the touching offset u rolls the body back (`_bellyTau` in `_suspension`). Vertical only: it never holds the truck sideways.
- Lane vertices = ground + `laneOffset` (berms past `edge` + zone `dy`) − rut under the tyre footprint, refreshed ±`win` around the wheel every step.
- `laneOffset(T, zones, x, y, z, zq?, hw?, edge?)`: edge false = no berm/lip (lanes add `edgeEnv`). Physics tyre lanes pass hw = half width − treadIn, so RAISED zones are also sampled at the tread edges. A tyre overlapping a shelf / step by > ~0.1 m rides it or hits its face. (Centre-line-only let a tyre drive 0.2 m inside a 0.9 m wall shelf = 'transparent boulder clipping'.)
- Zones `side` L/R = z<0 / z≥0, `z0/z1`; berm = own surface.
- trail.js exports: `TRAIL`, `zoneAtZ`, `laneOffset`, `edgeDrop(T, z)`, `edgeEnv`, `edgeEnvSlope`, `secLift`, `laneZ`, `rutAt`, `rutUnder`, `camberAt`, `microNoise`, `isWall`.

## Side walls (forced steering)
- Partial-width logs/boulders (`z0/z1` on a log → `zs`). Physics `_zMiss` disables contacts with tyres (tire.z ± w/2), the chassis (`_zs` = z ± halfTrack) or logs whose z span misses.
- Lenient heading test: a tyre's span at the contact x along its heading `tire.h` (yaw + steer; z + dx·tan h) and the yawed chassis span `zsAt(x)` (`_chassisZ`). A miss by either = no contact (turned away = clear, turned in = slides along).
- Rounded boulder ends: a tyre (chassis) reaching < `LOG.glance` 0.16 (`glanceBody` 0.15) into a rock log's span gets no contact; `tire.glance` → vehicle nudges z out (≤ (0.3 + 1.5|vx|) m/s) = brushes past the tapered end.
- Lane zones (shelves/steps) sample `laneOffset(…, zq)` along the footprint (`lane.h/r`), least of centre/footprint (`zLogs`).
- Steep flank of a partial ROCK log caps tyre mu at `LOG.faceMu` (|ny| < `faceNy`: no wheelie up it).
- Wall shelves (`isWall`: partial, dy ≥ `wallDy` 0.6, not `climb`) have vertical x faces (`wallCh` 0.06 foot; physics inserts lane vertices at the corners). Tyre grip on the face `LOG.wallMu` 0.02 via `_wallFace`: any real grip × the impact's huge normal force threw the tyre straight up the wall. A 0.5 m ramp let a strong truck launch; a 0.3 m chamfer lifted big tyres onto it. Head-on = crash stop (+ damage/stall), no climb.
- Bridges: rope rails at `BRIDGE.rail` 1.85 are tyre walls (`_zBlocked`); entry/exit posts are partial-width (zs) ground fixtures.
