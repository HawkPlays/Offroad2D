# Vehicles

New truck = one JSON in `vehicles/` + a `content.json` `vehicles` entry mirrored in `engine/manifest.js` `FALLBACK_MANIFEST`.

## content.json entry
- `{id, file, name, chips? ≤ 2, trait? ≤ 20 ch, stats? {power, speed, grip, weight} 1–5}` (stats = start-screen spec plate; mirrored + test-checked). `vehicleSlots` 5.
- Display names are dumb/lovable and give a rough image of the truck: Grandpa's Goat, Mud Hippo, Cage Frog, Redline Rhino, Lost Italian.

## Trucks
- `crawler01` olive Jeep (C01): model 7 (rigs.md), deepest crawl gear (L- 184:1, 4.7 km/h), H tops at 43 km/h, tank 1.1. Hardtop: the cab collision roof runs at 1.2 m to the tail (no bed shape); GL body = `look.model: "goat"` (renderer-gl-goat.md).
- `crawler02` orange Bogger: fastest trans, H 40 km/h.
- `crawler03` blue Buggy: H tops at 55 km/h, taller L/L- rpm map, tank 0.6, most rev tilt.
- `crawler04` red V8 Truggy (barracuda sound), 1.35 t, H 55 km/h, tuned only via its JSON, taller L/L- rpm map, tank 0.75.
- `crawler05` purple Fango GT lifted wedge supercar (style wedge, 83 km/h H, weak Low, rally bank sound, tank 0.8, Low tops L- 5.7 / L 9.9 / L+ 15.5 km/h (ranges L- 0.91, L+ 1.05), winch 33.75 kN = ×1.25 like every rig; Jeep 30 kN, see drivetrain.md Winch).
- Stock Low caps L+ 15, L 10, L- 6.2 km/h with redline AT the cap; each rig's `ranges.speed` scales cap + rpm map (per-rig crawl speeds), `torque` / `brake` scale pull / engine braking.

## Truck JSON
- `name`, `chassis {friction, shapes [{kind frame|hood|cab|bed, points ≤ 8 convex}], collide? [{kind, points}]}`, `tuning {}` (below), `axles` ×2 front-first (mount, axis?, brakeBias, shockTop, linkPivot), `engine {…torqueCurve, redlineRpm}`, `brakes`, `winch`, `intakeY?`.
- `chassis.collide`: collision-only chassis fixtures (e.g. crawler01's roof-rack top strip, kind `rack`): not body panels, not in the body box (roll inertia, water box, intake), so mass / COM / inertia and every derived number stay; drawn by the matching part (the Goat's rack top = the strip).
- Optional: `hardcore {}` (keys of `DEFAULT_HARDCORE`), `fuel {}`, `dive {}`, `steer {}`, `track`, `sound {profile, horn?, rate?}`, `paint {body, bed, frame, trim, accent}`.
- `look {style jeep|bogger|buggy|truggy|wedge, tube, tread {lugs, depth, kind lug|paddle|block}, rim, rimFinish paint|steel|matte|gunmetal|bronze|alloy, beadlock, coil {spring, body}, links, tyreArt}`: render only (renderer.md). `tyreArt` = the GL tyre art set (bogger crawler02, buggy crawler03, truggy crawler04, fango crawler05; none = the default Jeep set; renderer-gl-detail.md).
- Drivetrain semantics (`torqueScale`, `ranges` multipliers): drivetrain.md.

## Tuning block (`tuning`, `engine/rig.js`)
- ONE block per rig holds every number that makes it drive the way it does. Rig identity work = data edits here, not code.
- `chassis {mass, inertia, com [x, y], track}` (sprung mass kg, pitch inertia about the CoM, CoM in chassis coords, wheel-centre track m).
- `tyre {radius, width, maxDefl, inertia, mu, peakSlip, spinFloor, crr, crrSoft, relax}`: geometry (radius / width frozen for art), carcass bottoms at `maxDefl` m, and the tyre SET: wheel spin inertia, peak grip multiplier, peak slip ratio, grip share left at full spin, rolling-resistance multiplier hard / soft ground, relaxation length m (physics-tuning.md Tyres). The set is live at runtime: `car.tyre`, `car.setTyre()`, `blendTyre()`.
- `air {…}` (optional): overrides `TUNING.air` keys for this rig (presets `psi`, times, the crawl set `mul` / `add`; tyres.md "Air"). No rig sets it yet (step 7).
- `axles [front, rear]` each `{travel, sag, stiffness k0 N/m, progression, preload N, damping, reboundDamping N·s/m, digressV, digress, bumpStopStiffness N/m, bumpStopLength m, unsprungMass kg, tyreStiffness N/m, tyreDamping N·s/m}`. Spring law F(x) = preload + k0 (x + progression·x³ / 3T²), stop engages `bumpStopLength` before full bump. `sag` = static compression share of travel (spawn pose only): keep it consistent with spring + preload (`node tools/rig-tuning.mjs --check`).
- `engine {inertia}` (flywheel), `drivetrain {lowRatio, highRatio, highTorque?, lowMult, torqueScale?, lowSpeed, lowBrake, efficiency, ranges?}` (semantics: drivetrain.md).
- Model 7 trucks (`model: 7`, rigs.md): the block is WRITTEN by `node tools/rig-derive.mjs --write <id>` from the truck's `identity` (lint test: no drift). Extra keys: `chassis.intakeY`, `tyre.mass`, `axles[].arb | arbDisc`, `drivetrain {highRatio, efficiency, lowEfficiency, caps {L-, L, L+ km/h}, diff}`, `air.mul {stiff, comp}`; `torqueScale`, `highTorque`, `ranges` are gone there.
- `resolveRig(cfg)` mirrors the block onto the fields the engine / renderer / tests read (`cfg.chassis.mass`, `cfg.wheels.radius | width | inertia | grip`, `cfg.axles[i].suspension`, `cfg.engine.inertia`, `cfg.drivetrain`, `cfg.track`). Every loader calls it (index `loadEntry`, tests `loadJSON`, level-lint); the Vehicle constructor too (idempotent, `cfg._rig`).
- The numbers were filled 2026-12-16 with exactly what the old in-code derivation produced (bit-identical sim): springs 0.95 Hz from the axle-load split, sag 27.5 %, ζ 0.45 / 0.75, unsprung 8 % of the corner, tyre spring 6·k0 ζ 0.3. `deriveRig(cfg)` / `node tools/rig-tuning.mjs --derive <id>` reproduces that baseline for a new or re-massed rig.
- `node tools/rig-tuning.mjs [ids]` = report per rig (corner mass, ride Hz, ζ, sag, stop, tyre spring, CoM height, theoretical back-flip / side-tip angles).

## Showroom
- Start screen = showroom (`refs/Updated_UI.png`). Index `preview()` = own flat `SHOWROOM` world; a new truck spawns `SHOW_DROP` 0.5 m up (drops + settles, no damage). START builds a fresh run world.
- Picking a truck = `parade` in index `idle()`: the parked one starts and drives off right, the new one rolls in from the left, eases to x 0, keys off.
- GL placeholder bodies (`renderer-gl.js _rigParts`, by `look.style`): the physics outlines + glass, flares, bumpers, lamps and per-rig parts (Jeep spare + roof rack, Bogger stacks + light bar + bed rails, Buggy cage + seats + rear engine, Truggy bed + cage + spare, Fango wing + louvres + light strips). Wheel arches are cut into the outlines round each tyre at full bump (`arches`, `cut`, from `getShape().axles`), with a flare band and a dark inner well. One merged mesh per colour. `swapBody` replaces the whole group with a 3D model (the Goat: `look.model`, renderer-gl-goat.md).
