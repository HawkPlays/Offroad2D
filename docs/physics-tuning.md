# Physics and tuning (`engine/physics.js`, `engine/tuning.js`, suspension in `engine/vehicle.js`)

## TUNING
- `engine/tuning.js` `TUNING` is the single tuning object. Put new numbers there, not inline.
- Keys: `sim render gears engDrag flywheel lug shift fourWD locks tyre rig7 slip surfaces dig whine softSurface terrain suspension weight variance water fx`.
- Per-truck overrides live in the truck JSON (vehicles.md). Drivetrain numbers: drivetrain.md.

## World and stepping
- `PhysicsWorld(level)`; no DOM.
- `step(frameDt)` → base steps (`FIXED_DT` 1/120). Each = `SUBSTEPS` 2 planck solves of `SUB_DT` 1/240 with `subStep` hooks (vehicle springs/dampers + driveline impulses). Base-step forces span both (autoClearForces off).
- One contact record per contact per base step (impulse summed, vn max; global `STEP_SEQ`: planck pools Contact objects across worlds). Records `{x,y,nx,ny,surface,mu,rr,impulse,vn,terrain}`.
- Exports: `stepFixed()`, `getStatic()` (+`trail`, `rough`, props/signs pass-through), `getDynamic(out?)` (+ `ruts {ver, nz, lane, runs[{run, d}]}`, `planks[i].b` = bridge index), `rutDepthAt(x, z?)` (binary search), `maxRutDepth()`, `surfaceAt(base,x,y,z?,ground?)`, `addLane/releaseLane`, `groundAt(x)`, `waterAt(x)`, `time`, `anchors`, `addLog()`, `addBridge(def)`, `hash()`, `RUT LOG TRAIL CAT LANES`.
- `events[]`: `winch-break stall crank start restart shutdown no-start axle-snap overheat cooled rollover damage out-of-fuel fell-off bridge-break impact lock-engage crank-cough`.

## Patched planck (`engine/vendor/planck.mjs`)
- A PATCHED COPY of planck@1.5.1. NEVER swap in or upgrade to stock planck: tyres go rigid and the wheel-hop / sag / acceptance tests fail. Re-apply the patch if upgrading.
- Changes (header comment lists them): soft tyre contacts `o2dK/o2dC/o2dD` on Contact (set in preSolve), soft-impulse branch in the velocity solver, past `o2dD` (bottomed) the hard stop still lets the tyre approach to `o2dD` + 0.5 mm (`softAllow`: it follows a ground dropping under it; a zero-approach stop hung it then dropped ~1 mm in one sub-step), position solver corrects only past `o2dD`, TOI skips soft contacts, reused EdgeShape in chain-vs-circle, edge-vs-circle end-vertex region always defers to the next chain edge (stock let both edges of a convex kink add a vertex contact = two soft springs = a 1 mm hub pop), fixtures flagged `o2dNoToi` (tyre lanes) skip TOI, TimeOfImpact `Date.now()` stats removed.
- Stock backup (not in git): `/root/o2d_tools/p2/planck.orig.mjs`.

## Tyres
- Grip model, tyre set, surfaces, rolling resistance: `tyres.md`.
- Tyre spring = soft planck contact, per axle from the tuning block (`tyreStiffness`, `tyreDamping`, rigid past `tyre.maxDefl`). Baseline kt = 6·k0 (4 felt best but failed the 'L+ capped' + 'wheelspin' launch tests), ζ 0.3, rigid past 0.16 R. Soft contacts skip TOI: TOI on resting soft tyres pumped a wheel-hop limit cycle.

## Corner suspension (`_suspension`, per sub-step)
- Every number comes from the rig's tuning block (`tuning.axles[]`, vehicles.md): k0, progression, preload, bump / rebound damping, digressive knee, bump stop, unsprung mass, tyre spring. `TUNING.suspension` (hz 0.95, sag, ζ …) is only the BASELINE recipe `deriveRig` uses for a new rig; `rollMax` / `rollI` stay global.
- Baseline recipe notes: 0.95 Hz for every truck (1.3 = toy bounce: a 0.4 m log at ~15 km/h launched all 4 tyres; damping, unsprung mass or tyre ζ did not fix that). Preload so static = sag 27.5 % (min 0.25 of corner weight at full droop). Keep rebound ζ < 0.8 (ground-hugging).
- Progressive k(x) = k0(1 + prog(x/T)²), bump stop +`bumpStopStiffness` in the last `bumpStopLength`, rope stops at 0 / T.
- Damping digressive `digress` 50 % above `digressV` 0.5 m/s.
- planck WheelJoint spring carries F(x) via an anchor offset `oSp` + tangent rate.
- Sway bars (model 7, `tuning.axles[].arb` N/m): each corner gets (x − x of the other side) × k from last sub-step's compressions (an exactly opposite pair); `arbDisc` bars let go in Low. Hooks: `w.sagAdd` (m), `w.stopF` / `w.stopPk` (N).
- Body ROLL = vehicle DOF `sRoll` (anchors shifted lz·sin roll; −Σ(F+cẋ)lz + Mgh sin φ − M a_lat h) → `getState().bodyRoll`.

## Weight transfer
- Model 7 trucks (rigs.md): the whole wheel torque reacts on the chassis and nothing else is added: no `gearMul` lift, no brake dive, no engine-brake dive. The rest of this section = the old model.
- Drive reaction on the chassis = `driveReaction` 0.35 × wheel torque (DrivelineJoint `rho`).
- Per gear extra chassis torque (`TUNING.weight.gearMul` L- 4.1 / L 1.3 / L+ 1.1 / H 1 / R 1.3, `_pitchTorque`): (gearMul − 1)·0.35·T, low-passed per gear (`pitchTau` L- 0.2 s … H 0.04).
- Faded out as the nose is already up (`pitchFade` 4°→15°): unfaded L- stalled the Bogger on L01 x 244 and the Truggy on L02 x 22.
- On the gas T = COMMANDED wheel torque after the soft limiter (`_demT`); the L- governor trims delivered torque, so delivered torque barely lifted. Target: L- lift > L lift > H. Off the gas: delivered engine-braking torque, but only as much as the truck really decelerates (`_ebWheelT`, low-passed `_diveA`).
- Engine braking also dives (`weight.engBrake`: gain[gear] L- 1 … H 0.4 × min(Tb/R, m·real decel) × COM height, smoothstep 0.05..0.5 m/s, eased 0.15 s). A steady descent (no decel) does not dive: the fixed Tb dive unloaded the rear and 2WD slid down L01's 21.8° slope.
- Render-only pitch: `getState().pitchDyn` = body angle − axle-hub line; the renderer draws `angle + (TUNING.render.pitchGain 1.2 − 1)·pitchDyn`. Physics untouched.

## Terrain variance
- Two-lane terrain: level `laneOffset` [[x, h]] (near − far lane height at ±`laneZ` 0.8, linear cross slope via `camberAt`). Rock `polygons[].lane` near|far|both.
- 1–3 cm lane micro-noise (`edgeNoise` = `microNoise` eased out over `variance.noiseFade` 0.4 m inside the edge; tyre lanes on the trail top only, hard ground resampled ≤ 0.5 m). Deterministic. The drawn surface (render-math `surfY` / `nodeY`) carries the same noise per lane vertex (base points, linear between), so a drawn tyre sits on it.
- Relief (a level with a `seed`: bedded rock rows, boulder fields, ledges, roots, per-surface undulation): relief.md. It replaces `edgeNoise` by `reliefNoise` and adds patch heights on the tyre + belly lanes; no seed = the plain micro-noise above.
- `rough` zones: see level-format.md and renderer.md (`engine/rough.js`). Physics tyre lanes add rough on top of micro-noise (not the belly lane, not the shared chain) with ADAPTIVE vertices (`fitKnots`, ≤ `ROUGH.tol` 1 cm, slopes ≤ `maxSlope` 0.9; `roughBreaks`, `roughFitAt`). `_laneFill` caches noise + rough per vertex (value + z slope, applied to first order: no stair) while lane z moves < `LANE_DZ` 2 mm.
- Idle shake `variance.shakeRoll` = 0: chassis flat at 0 km/h (test 'idle at rest').
- `impact` events {kind bump|droop|rock, wheel, name, speed, impulse, surf}: bump > 1.5 m/s at `variance.bumpEvAt` 0.78 of travel + `bumpV` 1.0 (event only; the bump stop itself engages at `suspension.bumpAt`); droop strap armed by compression > 5 %, fired near 0 when extending > 0.25 m/s; rock vn > 1 m/s per-wheel cooldown.

## Soft terrain and ruts (`RUT`, `TUNING.dig`)
- Mud preset "deep" = surface `deepmud` {mu 0.26, rr 0.08, dig 2, split 0.95, drag 0.3, rrSink 0}: `split` = near lane (+z) mu × (1 − split·z/laneZ) (far side grippy: open diffs spin the near tyre away); `drag` = a sunk tyre bulldozes (drag × load × sink/r on the hub, not the spin); `rrSink` per-surface override of `dig.rrSink` (0: the sink drag no longer brakes a spinning tyre = no free open-diff torque). Stopped in it: 2WD / open diffs stuck, 4WD + both lockers reverse out in ~4–5 s (even dug in), momentum in L / L+ passes (test 'deep mud'). Stock `mud` unchanged.
- Surface `dig` (`/mud|bog/` 1, `/clay/` 0.6) → per-run rut grid `d[i·nz + lane]` (TRAIL.nz lanes, soft flats resampled at `TRAIL.res`).
- Slip > `RUT.slip` 0.8 digs the lanes under that tyre: `kDig` 0.025 × excess slip × lane dig × load share × the tyre set's `dig` (aired down: 0.55, flotation), ≤ `maxRate` 0.3 m/s; ≤ `maxDepth` 0.35, walls ≤ `wall`, fades at grade `bank`.
- Rolling resistance ×(1 + 6·sink/r) from `rutDepthAt` under the tyre. Drag sink follows the rut at once, recovers at `dig.recover` 0.05 m/s only when patch slip < 0.8 m/s.
- `kDig` stays 0.025 (user): raising it LOWERS the H/L- dig ratio (L- digs linearly, H saturates); below ~0.024 the tethered mud test digs too little.

## Logs, boulders, bridges (`LOG`, `BRIDGE`)
- Presettle (`_presettle`, `TUNING.phys.presettle` 2 s cap): the level build steps the world (no truck yet) until every tethered log is sunk / frozen and quiet (~40 steps on the shipped levels; ≥ 36 with bridges), then resets `stepCount` / `time` / events: the run starts with everything at rest (no drop-in). Deterministic.
- Logs/boulders settle, then bed on a gravity-compensated spring-damper (`hz`/`zeta`, `vhz`, `twist`/`creep`). Keep zeta 0.85 + twist 0.25: stiffer hz/vhz launched a truck off a log in the determinism course.
- ROCK logs (boulders, ridges) freeze `setStatic()` at their bed pose once sunk (`t.frozen`). Terrain-resting ones sink `embed`×diameter, drop ground collision; never roll away (`free: true` = loose prop).
- `addBridge(def)`: slack plank chain on a parabola (`BRIDGE.sag`·span, `angDamp`); `bridges[]` {x0,x1,y,rail,planks,joints,intact}.
- Abutments (`abutGround`, at world build): under each deck end the ground is filled flush with the unloaded deck line (end tangent) for `BRIDGE.abut` 0.8 m into the span (1 cm under the deck at its inner end), then the authored gorge drops: no gap, no rock face under the deck end. Physics lanes, chassis chain and renderer (`getStatic().ground`) all see it. Test 'bridges: every bridge'.
- `_bridgeCheck`: on the deck faster than `breakSpeed` 9 m/s for `fastTime` 0.6 s (`br.fast`) or a hit > `breakVn` 4.5 → `breakBridge(k,x)` drops the plank nearest the hit, event `bridge-break` {cause speed|impact, v}. Steady crawling never breaks it.

## Water (`TUNING.water` {grip 0.30, buoy 0.35, cd 2500, cdW 600, maxG 0.5})
- Level `water [{x0, x1, y}]` → `phys.waterAt(x)`; vehicle `_water`.
- Per wheel d = clamp(y − (hub − r), 0, 2r) → `tire.grip ×= 1 − grip·d/2r` + quadratic wheel drag cdW·f·v|v|.
- Chassis box (`_box()`, 8 columns) → buoyancy buoy·weight·(submerged area / box area) at the submerged centroid + drag cd·frac·v|v|.
- ALL drag (wheels + body) is summed into ONE chassis force at the drag-weighted submerged centroid, capped at `maxG` × weight. Uncapped front-wheel drag hit 1.5–3 g and lifted the rear wheels; at COM height it would be zero.
- Intake = chassis-local (0, `cfg.intakeY` ?? box top) under the surface → `_stall('water')` + `hc.water` (cranking under water = no-start).
- State `st.wade {depth[4], sub, intake, y}`.

## Perf
- Alloc-free preSolve (shared WorldManifold, `velAt`), reused contact records. Remaining garbage = planck joint solver Vec2 temporaries.
- Lane fixtures skip TOI (`o2dNoToi`); static lane edges keep a tight broadphase margin `LANE_AABB` 0.02 m.
- Rough zones cost ≤ +30 % step time (test 'spec-00 rough').
- Tyre spring sharing (`physics.js` `_tyreSpring`): one tyre = one spring. Contacts of a tyre with (nearly) the same normal share `kt` / `ct` by depth; different normals (ground + a face) keep a full spring each. Before (until 2026-12-10) a tyre on a ground joint had two springs: twice as stiff, a parked wheel hopped 15 mm at 7 Hz and every joint kicked. Test 'tyre spring'.
