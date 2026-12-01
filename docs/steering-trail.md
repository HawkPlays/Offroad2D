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
- The berm + lip profile is lateral: sampled at the hub z, never along the heading (a heading-line sample turned the berm's side slope into a fore-aft ramp that rolled a parked truck back onto the trail in neutral). Neutral with the centre over the trail = no movement (test 'edge hang' (a2)). `lipUnder` (physics lanes) = highest lip under the whole tread (a tyre whose edge reaches the ridge rides up, never sinks through; off on shoulder/cliff). Renderer draws a stone kerb on lip / barrier crests only.
- A plain `lip` holds nothing: no z reset, no lateral-speed zeroing, no heading clamp. At 80 % steer the tyre climbs berm + ridge and the truck goes over with lockers in (test 'trail edges'; open diffs: the hanging tyres spin and it hangs). Released on the face it stays (L: engine brake; neutral: no fore-aft slope to roll down).
- `barrier` only: a tyre's OUTER EDGE can't cross the crest outward (`_lipCross`, wheel x + z checked against `edgeTypeAt`): z holds, then yaw, the nose eases straight. No lock-through, no speed escape.
- `shoulder`: the near tyres sit lower, the suspension roll (`bodyRoll`, + = near side down) leans the body out; a lip leans it in (berm). `cliff`: nothing before the drop.
- Support is judged by a tyre's load-bearing tread edge `|z| − hwT` (`vehicle._hwT()` = width/2 − `treadIn`, the shelf rule): it rests on the rim until that edge is past it. Past it the lane drops (`edgeDrop` −`dropH` 8 m, physics lanes only): a hanging tyre just droops (no contact, no damage). Past `rim + dropW` it also loses every other collider (`offEdge`; back only `TUNING.tip.offHyst` 0.05 m inside).
- The drop is sampled along the tread line (`zq`, no rate limit), so the rim face is a static step in x: a returning tyre rolling along its heading meets it as geometry and climbs it (hub above the rim top) or is stopped by it (drooped hub below the top: crawler02/03/05 with both near tyres truly hanging), never rises through it. A sideways sweep (steering, yaw pivot) that would sink a hanging tyre > `tMax` + `TUNING.tip.rimPen` 0.02 m into the face is refused in `_zBlocked`. Test 'edge hang' (b2): sink ≤ 2 cm beyond soft-tyre deflection. (The old lane rise at 1 m/s from 1.2 m down lifted the tyre with its tread already over the slab = clip, then pop.)
- Hanging tyres (`w.hang`, past rim + 0.15·dropW, hysteresis) cap the body lean toward that side at `TUNING.tip.hangLean` 0.12 rad (stiff damped stop in `_suspension`, never a clamp): the frame rests on the rim, no belly slam, no diagonal see-saw.
- Tip rule (`TUNING.tip`): support = tyres on the trail top + the belly resting on the rim, so the truck tips ONLY once its centre (trail z) is past the rim by `margin` 0.06 m: geometry, never live contacts (a tyre lifting as it rocks on 3 used to flip the tip on/off each frame and ratchet z out = the jitter-then-fall bug). One tyre, two of a side or a diagonal hanging with the centre over the trail = it hangs; it reverses back (test 'edge hang').
- `_startTip(sd)` latches (never flips back): a rigid pivot about the rim edge from rest, I = m(ρ² + a² + h²), h = chassis origin above the trail top. The drive's own sideways motion carries on (base z); the centre's swing and the drawn drop `rollDy` (renderer `_tz` adds it) are closed-form in the roll. The belly's contacts go once tipping.
- Release at `FALL.commit`·rollMax (far side rollMaxFar) → `_startFall`: every contact off; the drawn drop + its rate move into the planck bodies (position + velocity), roll rate and sideways speed carry on. Falling: roll coasts, then eases to a stop at `rollMax` 0.8 (far 0.55, decel ≥ `rollDecel`); z pushed out (`azOut`, ≤ `zOut`) until clear of rim + halfTrack + 0.3, then decays; vx decays `vxDrag`; nose pitches toward `noseDown` (≤ `noseRate`). No step in any rate (test: accel < 40).
- Body roll (`sRoll`) is held while tipping / falling; the renderer draws edge roll + body roll on the sprung parts, so the lean carries straight into the tip.
- FALL_DEPTH 1.2 m under `groundAt(x)` = `fell-off` event. Headlights off whenever falling or |roll| > 0.15.
- Renderer `_truckFrame` maps the extrusion vector through the roll so the body never collapses flat.
- `reset()`/`recover()` → `_edgeClear` (recover off the edge = back on the trail at `groundAt`).

## Lanes
- Each wheel collides only with its own lane collider (`addLane`, CAT.LANE<<k, 11 lane bits). Shared rigid ground = CAT.GROUND for chassis/logs.
- Chassis BELLY lane (`vehicle.belly`, `lane.belly` = half-width ~0.8·body, `win` = half-length + 0.6, yawed footprint): highest `laneOffset` across its width (zone steps / shelves, no ruts / drop, no raised edge: berm + lip never hold the frame), so it high-centres on blocks instead of sinking through.
- Lane vertices = ground + `laneOffset` (berms past `edge` + zone `dy`) − rut under the tyre footprint, refreshed ±`win` around the wheel every step.
- `laneOffset(T, zones, x, y, z, zq?, hw?)`: physics tyre lanes pass hw = half width − treadIn, so RAISED zones are also sampled at the tread edges. A tyre overlapping a shelf / step by > ~0.1 m rides it or hits its face. (Centre-line-only let a tyre drive 0.2 m inside a 0.9 m wall shelf = 'transparent boulder clipping'.)
- Zones `side` L/R = z<0 / z≥0, `z0/z1`; berm = own surface.
- trail.js exports: `TRAIL`, `zoneAtZ`, `laneOffset`, `edgeDrop(T, z)`, `laneZ`, `rutAt`, `rutUnder`, `camberAt`, `microNoise`, `isWall`.

## Side walls (forced steering)
- Partial-width logs/boulders (`z0/z1` on a log → `zs`). Physics `_zMiss` disables contacts with tyres (tire.z ± w/2), the chassis (`_zs` = z ± halfTrack) or logs whose z span misses.
- Lenient heading test: a tyre's span at the contact x along its heading `tire.h` (yaw + steer; z + dx·tan h) and the yawed chassis span `zsAt(x)` (`_chassisZ`). A miss by either = no contact (turned away = clear, turned in = slides along).
- Rounded boulder ends: a tyre (chassis) reaching < `LOG.glance` 0.16 (`glanceBody` 0.15) into a rock log's span gets no contact; `tire.glance` → vehicle nudges z out (≤ (0.3 + 1.5|vx|) m/s) = brushes past the tapered end.
- Lane zones (shelves/steps) sample `laneOffset(…, zq)` along the footprint (`lane.h/r`), least of centre/footprint (`zLogs`).
- Steep flank of a partial ROCK log caps tyre mu at `LOG.faceMu` (|ny| < `faceNy`: no wheelie up it).
- Wall shelves (`isWall`: partial, dy ≥ `wallDy` 0.6, not `climb`) have vertical x faces (`wallCh` 0.06 foot; physics inserts lane vertices at the corners). Tyre grip on the face `LOG.wallMu` 0.02 via `_wallFace`: any real grip × the impact's huge normal force threw the tyre straight up the wall. A 0.5 m ramp let a strong truck launch; a 0.3 m chamfer lifted big tyres onto it. Head-on = crash stop (+ damage/stall), no climb.
- Bridges: rope rails at `BRIDGE.rail` 1.85 are tyre walls (`_zBlocked`); entry/exit posts are partial-width (zs) ground fixtures.
