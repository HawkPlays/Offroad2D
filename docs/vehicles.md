# Vehicles

New truck = one JSON in `vehicles/` + a `content.json` `vehicles` entry mirrored in `engine/manifest.js` `FALLBACK_MANIFEST`.

## content.json entry
- `{id, file, name, chips? ≤ 2, trait? ≤ 20 ch, stats? {power, speed, grip, weight} 1–5}` (stats = start-screen spec plate; mirrored + test-checked). `vehicleSlots` 5.
- Display names are dumb/lovable and give a rough image of the truck: Grandpa's Goat, Mud Hippo, Cage Frog, Redline Rhino, Lost Italian.

## Trucks
- `crawler01` olive Jeep (C01): strongest Low (L = 4.4× H), best lowBrake, H tops at 43 km/h.
- `crawler02` orange Bogger: fastest trans, H 40 km/h, all Low ranges faster.
- `crawler03` blue Buggy: H tops at 55 km/h, quicker L/L-, tank 0.6, most rev tilt.
- `crawler04` red V8 Truggy (barracuda sound), 1.35 t, H 55 km/h, tuned only via its JSON, quicker L/L-, tank 0.75.
- `crawler05` purple Fango GT lifted wedge supercar (style wedge, 83 km/h H, weak Low, rally bank sound, tank 0.77, L+ ×0.8, winch 24 kN for L01 x 243.8).
- L- top speeds (km/h): 5.5 / 11.1 / 10.1 / 8.9 / 6.6.

## Truck JSON
- `name`, `chassis {mass, inertia, com, friction, shapes [{kind frame|hood|cab|bed, points ≤ 8 convex}]}`, `wheels`, `axles` ×2 front-first (mount, shockTop, linkPivot, `suspension`), `engine {…torqueCurve, redlineRpm}`, `drivetrain {lowRatio, highRatio, highTorque?, torqueScale?, ranges?, efficiency}`, `brakes`, `winch`, `intakeY?`.
- Optional: `hardcore {}` (keys of `DEFAULT_HARDCORE`), `fuel {}`, `dive {}`, `steer {}`, `track`, `sound {profile, horn?, rate?}`, `paint {body, bed, frame, trim, accent}`.
- `look {style jeep|bogger|buggy|truggy|wedge, tube, tread {lugs, depth, kind lug|paddle|block}, rim, beadlock, coil {spring, body}, links}`: render only (renderer.md).
- Drivetrain semantics (`torqueScale`, `ranges` multipliers): drivetrain.md.
- Suspension is derived from the axle-load split (physics-tuning.md); don't add per-truck spring rates.

## Showroom
- Start screen = showroom (`refs/Updated_UI.png`). Index `preview()` = own flat `SHOWROOM` world; a new truck spawns `SHOW_DROP` 0.5 m up (drops + settles, no damage). START builds a fresh run world.
- Picking a truck = `parade` in index `idle()`: the parked one starts and drives off right, the new one rolls in from the left, eases to x 0, keys off.
