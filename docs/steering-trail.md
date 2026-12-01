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
- Held by the lip or a wall: z holds, the heading may not creep deeper (`zTry` test). The nose eases ≤ min(`berm`·|vx|, `bermMax` 0.5) rad/s in graded steps (`_easeOut` ¼/½/1).
- An eased/held heading zeroes `yawRate`. A carried easing step caused per-frame yaw flip-flop jitter against boulders.
- `vehicle._zBlocked(z, yaw)`: a tyre/chassis entering a partial log it already overlaps in x-y, or a lateral dy rise > `steer.wallStep` 0.25, holds z (then yaw) → slides along. On rock it never lets steering deepen an overlap (wood: only new entry).

## Edge lip and falls
- `TRAIL`: half 1.15, soft 1.0, `edge` 1.9, `lipZ` 2.65 crest, `rim` 2.7/2.85, `treadIn` 0.1. Lip `lipW` 0.2, `lipH` 0.14 cosine ridge in `laneOffset` via `lipAt`; berm `bermW` 0.6.
- Physics lanes add `lipUnder` = highest lip under the whole tread (speed bump: a tyre whose edge reaches it rides up, never sinks through; off while tipping, `lane.foot`). Renderer draws a stone kerb on the crest.
- A tyre's OUTER EDGE can't cross the crest outward (`_lipCross` holds z, then yaw, nose eases straight) unless ≥ 90 % lock is held into that edge for `lipTime` 1 s while rolling (`_lipNear`, `_force`) or it hits at lateral speed > `lipPop`.
- Tyres past `rim` (+`dropW`) lose their lane (`edgeDrop` −`dropH` 8 m, physics lanes only).
- One side over (or a diagonal hang: COM ≥ 12 cm outside the grounded tyres' support polygon, `_tipSide`; on 3 tyres it stays up) = tip-over roll about the other side (`tipH`, centre `drift`s out).
- Past `FALL.commit`·atan(halfTrack/tipH) → `_startFall`: every contact released, forward speed ×`vxKeep`, pitch spin ×`spinKeep`, nose pitches toward `noseDown` 0.95 rad (≤ `noseRate`), z eases out past rim + halfTrack (`zOut`: never drops through the trail; far side = behind the cliff), roll eases to `rollMax` 0.8 (far `rollMaxFar` 0.55), drift `FALL.vz` 0.35, planck gravity drops it.
- FALL_DEPTH 1.2 m under `groundAt(x)` = `fell-off` event. Headlights off whenever falling or |roll| > 0.15.
- Renderer `_truckFrame` maps the extrusion vector through the roll so the body never collapses flat.
- `_zBlocked` walls a hanging tyre from steering back only once it hangs > max(wallStep, 1.3·R) below the edge (a drooped tyre on 3-wheel support climbs back).
- `reset()`/`recover()` → `_edgeClear` (recover off the edge = back on the trail at `groundAt`).

## Lanes
- Each wheel collides only with its own lane collider (`addLane`, CAT.LANE<<k, 11 lane bits). Shared rigid ground = CAT.GROUND for chassis/logs.
- Chassis BELLY lane (`vehicle.belly`, `lane.belly` = half-width ~0.8·body, `win` = half-length + 0.6, yawed footprint): highest `laneOffset` across its width (zone steps / shelves / berms, no ruts / drop), so it high-centres on blocks instead of sinking through.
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
