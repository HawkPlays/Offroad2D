# Levels: format, design rules, level-system keys

New level = one JSON in `levels/` + a `content.json` entry mirrored in `engine/manifest.js` `FALLBACK_MANIFEST` (test-checked).

## content.json
- `{levels: [{id, file, thumb?, name, difficulty?, blurb? ≤ 20 ch}], vehicles: [...] (vehicles.md), vehicleSlots?}`.
- Display names are deliberately dumb/lovable: L01 Log Jam Gulch, L02 Oh-No Gorge, L03 Cliff Says No, L05 Rut Roulette. Names live in content.json + manifest.js only; JSON `name` fields are unchanged.
- Teaser thumbs `levels/thumbs/<id>.jpg` = colour-graded scenery-only snapshots. No generator now (the canvas tool is gone; WATCHLIST): a new level needs a hand-made teaser.

## Level JSON (only `ground` required)
- `name, gravity, bottom, spawn {x,y,angle?}, finish {x}, par?`.
- `surfaces {name: {mu, rr, color, dig?, hold?, spinFloor?}}`: `hold` = hooked cap × mu, `spinFloor` = grip left at full spin; left out, a name takes both from the stock surface it contains (slickmud → mud), else 1.25 / the tyre's 0.70 (`tyres.md` table).
- `ground [{surface, points}]`: runs chain, x non-decreasing. `polygons` (rock: `lane` near|far|both).
- `zones [{x0?,x1?,y0?,y1?, surface, side? L|R|both, z0?, z1?, dy?, climb?}]`: first match wins; dy sums.
- `seed` (integer) turns on relief (relief.md): `fields [{x0, x1, kind 'boulders', density, size, rough, z0?, z1?}]` = boulder fields, `relief [{x0, x1, amount, ledges, roots}]` scales the per-surface relief, and every full-width rock log that is not `free` / `formation` becomes a bedded rock row (ground shape, no body). No seed = none of it.
- `logs`: `surface: rock` + `density` = boulder; `embed?`, `free?`, `z0?/z1?` partial width → side wall; `formation: true` boulder + `climb: true` zone = rock formation. Renderer: rock = chunk cluster over its span. `wood?: 'a' | 'b'` (wood logs only, visual: GL bark variant, default 'a'; lint `wood`).
- `bridges [{from, to, planks?, thickness, plankMass, surface, wood}]`: `wood` 'brown' | 'grey' = the GL plank pack (deck + approach slabs; visual only, lint `bridge-wood`). `anchors [{x, y, name?, kind? post | tree}]` (winch; `tree` draws a trunk + canopy with a strap ring at `y`, 2D + 2.5D), `laneOffset` [[x, h]] (two-lane cross slope), `scenery?` {pal forest|alpine|dry|canyon, pine/bush/fern shares, gap0/gapR, bright, auto}, `cans?` (unused in content).
- `stages [{x, name, hint?, glow?, stuck?, stuckAfter?}]`: posts; crossing toast = flag pictogram + stage number.
  - level01 tutorial is visual only: level `glow` ['key'] at spawn + stage `glow` control ids, no hint text (test).
  - `hint` (legacy) = banner on crossing.
  - `stuck` = short plain-English tip (≤ 70 ch) after `stuckAfter` (default 40 s) of TRYING (gas > 25 %, engine running) without 0.5 m of new progress, once per stage per run.
- First bridge of a level → one 'OLD BRIDGE — GO STEADY.' hint 12 m before (`bridgeTip`).
- Data-only (engine ignores): `obstacles[].hazards` (rock-hit | hard-landing | water-depth | overheat-climb | rollover-risk), extra tags (4wd-gate, line-choice, engine-braking, water, go-steady, off-camber), `rescue`.
- `routes [{x0, x1, gear?, kmh?, risk?, note?}]` or point form `[{x, gear?, kmh?}]` (from x to the next point entry; spans win): per-x hints for the content crawl bot (`LX.routeAt`; `gear` H | L+ | L | L-, `kmh` speed cap). The engine ignores them; `risk` / `note` stay data-only.
- `tutorial: true`: tutorial rules in the content tests (≥ 120 m, wall rules exempt, exactly one steep face = winch-required + anchor, icon-only stage hints). `par` (s) overrides the default trail length / 1.2 m/s.

## Level-system keys (`engine/levelx.js`, all optional)
A level without them behaves exactly as before.
- `rigs ["c01", …]` (vehicle ids or `cNN` = crawlerNN; `allowedRigs`/`pickRig`): start screen dims the other trucks (`menu.setRigs`, `.card.off`, glue `applyRigs`); `launch()` swaps a disallowed truck for the first allowed. Content crawls run only the allowed rigs.
- `controls {locked: [ids], unlocks: [{x, ctrl: id | [ids]}]}` (ids `4wd lockR lockF winch L- L L+ air`; H/N/R never lock) → `ControlLocks(def, done)`:
  - `update(x)` unlocks the first frame the truck CENTRE x ≥ unlock x; permanent for the run (`restore()` only unlocks).
  - `enforce(controls)` forces locked ones off (4WD/lockers false, winch 0, locked gate/range → H). `gateOk(slot)`.
  - HUD: `hud.setLocked(ids)` / `hud.unlock(ids)` (ui.md).
  - Completed level → save `unlocks[levelId]` (save.md); later plays ignore `controls`.
- `checkpoints [{x}]`: passing one (truck centre) snapshots `{car: Vehicle.checkpointState(), locked}` (x, every hc value except engine run/crank state, 4WD/lockers, gate/range).
  - Respawn / tow apply the DRIVABLE FLOOR (fuel to the next refuel zone or finish, shafts mended, damage capped; save.md). `fuelTarget` (optional, tank fraction burned) = the fuel-star goal, default 0.3 × fuelRef; `par` = the par star.
  - HOLD RESET = `respawnCheckpoint()` (last passed, else spawn) → `Vehicle.respawn(snap, x)`: on the ground (grade-aligned, highest surface under the footprint), z 0, zero velocity, `RECOVER.grace`, engine ALWAYS running (`startEngine()`; dry stays dead), timer keeps running, unlocks survive, `hud.setDrive()` syncs.
  - Levels without checkpoints keep hold = `start()`. A collapsed bridge still restarts.
  - Renderer `setCheckpoints` / `checkpointPass(i)`: post + flag on the far edge (amber, green once passed).
  - Validator `checkCheckpoints(level)`: slope ≤ 8° over ±1.5 m; no log, rough, water, dig surface/zone or rock polygon within ±3 m.
- `rough [{x0, x1, amp 0.02–0.30 (0.1), wave 0.4–3 (1.2), laneBias 0–1 (0.5), style wave|lumps|roots|potholes, kind?, seed}]` → `engine/rough.js` (`buildRough`, `roughAt(R, x, z)`): integer PRNG, no Math.random / trig (same on every device); shared C + far L + near R sequences blended across ±`laneZ`; 1.5 m end fades; faces clamped to `ROUGH.maxSlope` 0.9 (< 45°); trail top only. Physics: physics-tuning.md.
  - `kind` = preset (`ROUGH_PRESETS`, zone keys win): `potholes` = style potholes (even half-sine dips, `amp` 0.215 deep, `wave` 1.2 wide, 2–4 × wave of road between, laneBias 0.3). Jeep in H: no damage ≤ 30 km/h, shock damage from 38 km/h (test 'rough potholes').
- Mud preset "deep": surface `deepmud` (zones / ground) — stopped in it, 2WD or open diffs stay stuck; 4WD + both lockers reverse out; momentum in L / L+ passes. Physics: physics-tuning.md.
- `water [{x0, x1, y}]` (surface height; ground keeps its own surface). Physics: physics-tuning.md. Intake heights above ground at rest: C01 1.94, C02 2.26, C03 2.21, C04 2.11, C05 1.83 m (a 0.45 m ford never reaches the body).
- `edges [{x0, x1, side near|far|both (both), type}]` (trail.js `buildEdges`, `edgeOffset`; `TUNING.edges`; validator `checkEdges`): the trail-edge profile per x range and side. First match wins; no entry = `lip`. A type blends in over `TUNING.edges.ramp` 1 m at each end (no step in the lanes). Engine + renderer only: no shipped level uses it yet. Physics/steering: steering-trail.md.
  - `lip` (default): berm 0.22 m + lip ridge 0.14 m + drop at the rim. NO hold: a tyre climbs the ridge (a real x-ramp: the lane samples the edge at the tyre's heading line) or rolls off; the truck falls past the rim.
  - `shoulder`: no berm/lip; from `TRAIL.edge` 1.9 the ground slopes down and outward `shoulderDeg` 26° (0.95 m wide, 0.46 m deep at the rim), then drops. The body leans out (+0.1 rad parked at z 1.45) and can go over.
  - `barrier`: the lip geometry + the hard sideways limit: a tyre's outer edge cannot cross the crest (z, then heading held, nose eases straight). The only type that holds; renderer draws a heavier kerb with bigger stones so the player sees what stops them.
  - `cliff`: no berm, no lip, no berm surface: flat to the rim, then a direct drop.
- `refuel [{x0, x1, rate?}]` (`LX.refuelAt` / `checkRefuel`; `TUNING.refuel` rate 0.08 tank/s, vStop 0.1 m/s): auto-fill, no HUD button. Fills only while the chassis centre is inside, speed < 0.1 m/s and the engine off (not cranking); turning the key stops it. The level timer pauses while filling (`vehicle.refuelTime`); the score counts fuel BURNED (`vehicle.fuelUsed`, ui.md), refills go to `fuelAdded`. Renderer: a fuel pump at the zone's far end (far edge), display green while filling (renderer-gl-dress.md). `cans` stay in the code, unused.
- `marks [{x, z, kind dot | arrow | x | bar}]`: paint blazes on the rock top at (x, z) (drawn surface or boulder top), flat in the ground plane; visual only (renderer-gl-dress.md).
- `props [{x, layer, kind, s?, flip?}]`, `propFill [{x0, x1, layer, kinds, density, seed}]`, `propClear [{x0, x1, layers}]`: visual only; drawn with the props-atlas art (renderer-gl-dress.md; `pine` = not drawn, no pine art), on top of the GL edge props' own seeded set (renderer-gl-props.md).
- `signs [{x, layer edgeFar | far, icon, key?}]`: `key` = `strings/en.json` entry (≤ 12 uppercase ch; no literal `text`); validator `checkSigns(level, ICONS, strings)`. `sections [{x}]` (optional) = section start points for the lint section rules (default: the stage posts). Static rules + limits: level-lint.md.
- Dev level `levels/dev_prep.json` (~300 m, not in the manifest; `?level=dev_prep`): locked start, unlocks x 40 (L- L L+) / 95 (4WD + lockers; winch stays locked), checkpoints 118 / 236, 0.45 m ford x 52–64, rough lumps/wave/roots, prop fill/clear, 2 signs.

## Obstacle rules
- Ordinary risers: face ≤ 45° (run ≥ rise; a rear tyre cannot climb ~57° on rock μ 1.05) or height ≤ 0.9 wheel radius.
- At most one steep face (> 45°, rising, > 0.9 × 0.46 m; ground runs + full-width zone steps; bridge gorges exempt) per level, tagged in `obstacles [{x, kind, tag: winch-required | truck-gated | mash-gate, anchor?}]` within 1.5 m. Tutorial levels: exactly one, `winch-required` with its anchor. A tagged `anchor` must lie AHEAD of the obstacle within 14 m (test: the rope pulls toward the anchor).
- Mash gate = chamfered ledges (~0.6 m, 57° face, 3–3.5 m pitch) that bog 2WD H. Ledges stop mashers; ramps and mud don't.
- Winch anchors: ≤ 3 per level, at hang-ups only (ruts / off-camber / ≥ 20° 3 m climb within 14 m before), never stage 1 (tutorial excepted). `winchOk` levels (L01, L03) may need the winch; L02/L05 may not.
- Line-choice kit (mix ≥ 3 kinds per level, not one obstacle repeated): rock formation (climbable block dy 0.38 × 3.4 m + boulder), partial boulder (wall), side wall shelf (zone dy 0.9), climbable side ledge (dy ~0.4), sunken bog (side zone dy −0.2 + mud), half-width trunk (wood partial log), full-width step block (zone dy 0.55 both lanes), bridges (slams / > 32 km/h collapse them).
- Bridges: physics fills an abutment under each deck end (no gap / rock face under it). Keep the approach clear: no zone step, log, rock polygon or rough within 2.5 m before the entry or 1.5 m after the exit, and the ground meets the deck end within 12° (test 'bridges: every bridge', every rig crosses in L and L+).
- Boulders: r 0.8–0.88, `embed` 0.1 (tyres meet them at/below the equator → unbashable), z 0.75..2.5 / −2.5..−0.75, alternate sides ≥ 15 m apart.
- Content levels: continuous undulating trails with exactly 5 stages, ≥ 245 m (tutorial ≥ 120 m). A flat span (< 3 % slope) > 6 m past the spawn pad needs a `rough` zone over it; refuel zones, checkpoints (± 3 m) and bridge spans are exempt. Chamfer step corners; re-run the content tests after edits.

## Shipped levels
- L01 Timber Gulch (current; to be replaced by the 900 m tutorial: Jeep only, 14 sections in 5 stages, `tutorial: true`): hand-edited JSON (no generator script in the repo). Two winch walls x 218.35 / 243.85, so it fails the one-steep-face rule until it is replaced. 34° dirt 4WD hill x 56–63.4 (2WD crawl stops), Doorstep mash gate x 92.9 (3 chamfered 0.57 m rock ledges, last face 57°), 12 m ford, Old Mill Bridge (`wood`) x 150.5–165.1 over a 3 m gorge with 45° DIRT banks + mud bed (a rock gorge let a 2WD-H masher climb out), 26° gravel chute x 210–217.7, anchors at both crests. Par 220; stage 5 glows 4WD/shifter/locks/winch (test).
- L03: ledge x 87.5 truck-gated + anchor 92.6; full-width step block 87.5; bridge x 93.7–100.7 with a clear approach.
- L05: last stair x 102.3 kept 57° as the mash gate.
- L02: clay climb x 74–84 at gradient 0.27 (clay μ 0.3); 18 m bridge.
- Off-camber spots (tagged): L01 x168–192, L02 x208–228, L03 x117–136, L05 x143–161.
