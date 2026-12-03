# Lanes and side walls (2.5D collision across the trail)

Files: `engine/trail.js`, `engine/physics.js` (lanes, `_zMiss`), `engine/vehicle.js` (`_zBlocked`, `_chassisZ`). Edges / falls: `steering-trail.md`.

## Lanes
- Each wheel collides only with its own lane collider (`addLane`, CAT.LANE<<k, 11 lane bits). Shared rigid ground = CAT.GROUND for chassis/logs.
- Chassis BELLY lane: yawed, its underside at x is the drawn rectangle's cross-section (centred off the centre line, 1/cos yaw wide; none past the nose = no support), rim corner rounded over `edges.bellyRoundX` 0.3 m of x (a 0.25 m vertex staircase otherwise).
- (`vehicle.belly`, `win` = half-length + 0.6, yawed footprint, physics `_bellyAt`): the higher of the zone steps / shelves across the frame (`lane.belly` ~0.8·body half-width, 5 samples) and the edge envelope (berm + lip + drop) under the drawn body width (`lane.bodyW` = halfTrack − tyre/2 − 0.1, renderer `B`; corners `BELLY_RS` 0.02), both tilted by the body roll (`lane.tilt` = sin sRoll). No ruts / noise. It rests or high-centres on the lip / rim instead of sinking (test 'edge contact' (d): ≤ 2 cm). Its contact force × the touching offset u rolls the body back (`_bellyTau` in `_suspension`); u = weighted mean of the samples within `TUNING.edges.bellySpread` 2 cm of the highest (frame / skid compliance): a near-level belly landing on a ledge corner is a line contact with a centred lever (no roll kick), a rolled body or one on the lip / rim pushes on its low side. Vertical only: it never holds the truck sideways.
- Lane vertices = ground + `laneOffset` (berms past `edge` + zone `dy`) − rut under the tyre footprint, refreshed ±`win` around the wheel every step.
- `laneOffset(T, zones, x, y, z, zq?, hw?, edge?)`: edge false = no berm/lip (lanes add `edgeEnv`). Physics tyre lanes pass hw = half width − treadIn, so RAISED zones are also sampled at the tread edges. A tyre overlapping a shelf / step by > ~0.1 m rides it or hits its face. (Centre-line-only let a tyre drive 0.2 m inside a 0.9 m wall shelf = 'transparent boulder clipping'.)
- Zones `side` L/R = z<0 / z≥0, `z0/z1`; berm = own surface.
- trail.js exports: `TRAIL`, `zoneAtZ`, `laneOffset`, `edgeDrop(T, z)`, `edgeEnv`, `edgeEnvSlope`, `secLift`, `laneZ`, `rutAt`, `rutUnder`, `camberAt`, `microNoise`, `isWall`.

## Side walls (forced steering)
- Partial-width logs/boulders (`z0/z1` on a log → `zs`). Physics `_zMiss` disables contacts with tyres (tire.z ± w/2), the chassis (`_zs` = z ± `_chW()` = halfTrack − tyreWidth/2: the drawn body + axles) or logs whose z span misses.
- Lenient heading test: a tyre's span at the contact x along its heading `tire.h` (yaw + steer; z + dx·tan h) and the yawed chassis span `zsAt(x)` (`_chassisZ`: exact cross-section of the drawn rectangle at x; none past its nose). Test 'ghost contact'. A miss by either = no contact (turned away = clear, turned in = slides along).
- Rounded boulder ends: a tyre (chassis) reaching < `LOG.glance` 0.16 (`glanceBody` 0.15) into a rock log's span gets no contact; `tire.glance` → vehicle nudges z out (≤ (0.3 + 1.5|vx|) m/s) = brushes past the tapered end.
- Lane zones (shelves/steps) sample `laneOffset(…, zq)` along the footprint (`lane.h/r`), least of centre/footprint (`zLogs`). `lane.h` follows the tyre heading every step (never quantised: a held heading moved zq in steps).
- Steep flank of a partial ROCK log caps tyre mu at `LOG.faceMu` (|ny| < `faceNy`: no wheelie up it).
- Wall shelves (`isWall`: partial, dy ≥ `wallDy` 0.6, not `climb`) have vertical x faces (`wallCh` 0.06 foot; physics inserts lane vertices at the corners). Tyre grip on the face `LOG.wallMu` 0.02 via `_wallFace`: any real grip × the impact's huge normal force threw the tyre straight up the wall. A 0.5 m ramp let a strong truck launch; a 0.3 m chamfer lifted big tyres onto it. Head-on = crash stop (+ damage/stall), no climb.
- Bridges: rope rails at `BRIDGE.rail` 1.85 are tyre walls (`_zBlocked`); entry/exit posts are partial-width (zs) ground fixtures.
