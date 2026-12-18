# Rig models: status

Resume file for a fresh session. Prompt: `Prompt-rig-models.txt` (phases A Buggy, B Bogger, C Truggy, D Fango; each ends
with screenshots, a commit and a STOP for review). Kit: `renderer-gl-rigkit.md`. Models: `renderer-gl-rigs.md`. LOOK RULES
for every rig (what the reviews settled; build Fango to them): `rig-models-rules.md`. Branch `step7-rig-identity`, worktree
`/root/o2d_step7` (shared checkout stays on `main`). Not pushed.

## Where it stands
- Phase A DONE (kit + Buggy), approved. Phase B DONE: Bogger closed out 2026-12-18 (faded paint, body widened to the ref,
  shots `B4_bogger_*`).
- Phase C DONE 2026-12-18: Truggy built (`engine/gl-truggy.js`), shots `C_truggy_*`.
- Phase D BUILT 2026-12-18: Fango (`engine/gl-fango.js`, crawler05 `look.model: fango`), shots `D_fango_*`. Review 1
  (user): keep the code body, Thrixel = shape reference only; variable width, haunches, sculpted nose, rounded pods, side
  skirt, window relief, own cues instead of the Countach ones. Rework done: clay `thrixel-trial-shots/clay2_*`, painted
  (software atlas render, phone unavailable) `D2_fango_paint_*`. STOPPED for review.
- Fango phone shots `D2_fango_*` (day, night, showroom, front, LOW) + frame cost (below) taken 2026-12-19.
- Touch-up pass DONE 2026-12-19 (user's list): Buggy roundel dirtier (kit `K.roundel`); Truggy convex sides (tumblehome +
  crown) + crowned bonnet + the kit roundel instead of the ghost panel; Jeep underbody (arch liners moved inboard, coil turrets
  in the arches, link brackets, real-size axles / offset diffs / driveshafts via `susp` + `drive`, near-side tank, transfer
  case, muffler: part `engine`, below the physics belly) and rust only where it forms (arch lips, sills, door bottoms, rack
  feet; `masks` rust 0.55); Bogger roof + bonnet edges rounded. Before / after: `rig-models-shots/E_touch/`. STOPPED for review.
- Pushed to origin step7-rig-identity 2026-12-19 (user: no merge into main, no APK yet). Next: `docs/rig-models.md` on the go.
- Open on D: front + LOW-tier shots and the frame cost vs the Jeep (phone Chrome lost its window; the user: background shots
  only, do not disturb the screen, skip if not possible: use `rm/shot4.sh`, it never starts Chrome); the side-by-side with
  the Thrixel shell (`assets/raw/thrixel/fango`).
- Pushed to origin step7-rig-identity 2026-12-19 (user: no merge into main, no APK yet). Next: `docs/rig-models.md` on the go.

## User decisions (apply to every rig; the full list is rig-models-rules.md)
- Tube cages dark grey (`cageD`), only the tubes the refs show. Coil-overs mounted like real ones; a spring's top is either on
  a drawn tower in view or hidden behind a solid body edge (Truggy review: deck skirt, as the Buggy's panel).
- Budget per rig up to the Jeep's: 16 000 triangles fitted / 8 400 LOW, 2 draw calls (test); hard limit = phone frame cost ≤
  the Jeep's (MED and LOW). Over it: stop and report.
- Art leads: ref proportions including width; hubs, track, tyre sizes from the physics; the art recorded in the truck JSON
  `identity.art` (rig-derive format); collision / lanes untouched (phase C of step 7 derives the physics from the art).
- Paint never clean or saturated: faded, flat, chalky tops, graded grime. Truggy: original face, bronze rims.
- raw/ layout: the proposal below is OK, but NOTHING moves until the branch merges into `main` (one commit with tool paths).
- The user allows starting Chrome / Brave on the phone for shots whenever needed (2026-12-18).

## What exists
- Kit `engine/gl-rigkit.js` (shared parts, smooth kinds, atlas tools `grime` + `chalk`), registry `engine/gl-rigs.js` (goat,
  buggy, bogger, truggy, fango), renderer `truck.model`, `_modelBuild`, `_modelLite`, model outputs `shocks`, `smoke`, `drive`,
  `susp`, `lift`.
- Models: `gl-buggy.js` (crawler03), `gl-bogger.js` (crawler02), `gl-truggy.js` (crawler04), `gl-fango.js` (crawler05). Art records in each truck JSON
  `identity` (art + budget), written from the model: `node /root/o2d_tools/rm/artsync.mjs <root> <id>`;
  `node tools/rig-derive.mjs <id>` lists the gaps.
- Tests: `webgl rig bodies` (`kitFit`: 2 draw calls, part vocabulary, upgrades built but not fitted, shell ≤ `art.halfBody`,
  every part ≤ the tyre outer face ≤ 1.30 m, side view inside the art outline, lowest point = art belly, art record = model,
  attach points, lamps, 16k / 8.4k triangles); `webgl particles` (outlet behind / above the body or a side pipe outboard).
- Preview tool `tools/rig-preview.html?rig=<id>` (REG per model). Shots: `/root/Download/rig-models-shots/`.

## Numbers
- Triangles fitted (every part) / LOW: Buggy 5 450 (5 900) / 2 760; Bogger 10 600 (11 100) / 5 400; Truggy 14 830 (14 900) /
  5 470 (crowned sides); Fango 8 910 (8 970) / 4 430. 2 draw calls each (+ the renderer's suspension meshes, as every rig).
- Sim untouched: only renderer / kit / models / data records / tests changed. Smoke 76 + 1 known XFAIL.

## Frame cost (S23U, level02 day, gl-compare background tab, `o2dAB` whole rig on / off, p50 ms, rig cost = on − off)
- Round 3 Bogger: MED Jeep 5.5 / 8.7, Bogger 6.3 / 7.1; LOW Jeep 4.9 / 5.5 / 6.2 / 11.7, Bogger 6.3 / 5.3 / 3.8 / 4.1.
- 2026-12-19 (idle phone, pages alternated, rig cost on − off): Fango MED 4.1 vs Jeep 4.8, LOW 0.3 vs 2.4; Truggy after the
  crown (14.8k) MED 1.7 / 3.1 vs Jeep 3.9 / 2.7, LOW 0.3 vs 1.4. All at or under the Jeep.
- Truggy 2026-12-18 (pages alternated, before the deck skirts: + 330 triangles since): MED Jeep 11.5, Truggy 8.9 / 10.6
  (frame 34-38 vs 24-29); LOW Jeep 7.2 / 2.7, Truggy 0.8 / 2.2 (frame 15-21 vs 13-14). Draw calls 93-95. At or under the Jeep
  within the noise; the phone was loaded (Chrome got killed between pages): re-measure every rig on an idle phone before
  the merge.

## Art vs physics gaps (for step 7 phase C)
- Buggy: belly rail −0.35 m (physics −0.10); nose 2.11 (1.90); tail −1.86 (−1.95); intake 1.0 (physics floods at the roof
  1.35); sprung CoM (budget) x −0.37 y 0.31 vs 0 / 0.05; pitch inertia 660 vs 1050.
- Bogger HEIGHT: art body 0.45 m above the collision shapes (roof 1.90 vs 1.45, bonnet 1.31 vs 0.86, bed 1.21 vs 0.80,
  rocker 0.215 vs −0.12). WIDTH: art half-width 1.0 m vs the collision / lane half-width 0.80 (`_chW`). Tail −3.06 (−2.65);
  cab back −0.53 (−0.85); intake (snorkel) 2.0 vs identity `intake` 0.8; winch mount 0.45 m under the bumper line; sprung
  CoM / inertia budget not redone for the lift.
- Truggy HEIGHT: body lifted 0.10 m (roof 1.323 vs 1.22; rocker 0.15 vs the physics belly −0.08; the art belly skid = the
  physics belly). WIDTH: art half-width 0.95 m vs `_chW` 0.684 (+0.27 each side; tyre outer face 1.116). Nose 2.305 (2.15);
  tail −2.24 (−2.10); cab back −0.55 (−0.75); the physics `bed` box (to y 1.02) is an open tube deck at 0.86. Intake (scoop
  mouth) 0.965 (physics floods at the roof 1.22). Sprung CoM (budget): x 0.335 vs 0.10, y 0.43 vs −0.05; pitch inertia 1805
  vs 2000; mass 1393 vs 1458 kg.
- Fango HEIGHT: body lifted 0.14 m (roof 1.14 vs 1.0; scoop top 1.21; floor −0.07 vs the physics belly −0.12 = the art belly
  skid). WIDTH: art half-width 0.92 m (rear haunch; waist 0.835) vs `_chW` 0.64 (+0.28 each side; tyre outer face 1.016). Nose 2.285 (bumper, physics
  2.30); tail −2.225 (−2.30). The physics `bed` (to y 0.6) = the engine cover + buttresses (to 0.96 at the cab). Intake (roof
  scoop) 1.18 vs identity `intake` 0.45. Sprung mass budget 1350 kg vs 1500; CoM not compared yet.
- Every lifted / widened body: until phase C takes the art, the drawn shell overhangs what collides (sides, roof).
- No gap on any rig: wheelbase, track, tyre size, hub heights.

## My calls (not confirmed by the user)
- Bogger: lift 0.45 m; polished stacks at z ±0.50; diffs offset to the near side; snorkel near side; width split body 1.0 /
  greenhouse 0.93 / bonnet centre 0.64; rocker + bumpers paint-kind black; satin lamp bezels; paint numbers (`TINT`, `CHALK`).
- Truggy: scale 237 px/m (rear axle assumed under the deck at ref px 214) and LIFT 0.10; arch opened to 0.60 m (the ref's arch
  is 0.36 m: the physics tyre is 0.54); slim flares fitted (the ref has none); the face (quad round lamps, full-width barred
  grille, single ram scoop, straight bumper); side pipes under the sills instead of a tail pipe (test rule extended); deck
  skirts dark sheet steel, not body colour; the ref's upright handle over the deck read as the fuel cell's filler neck;
  body sides flat with a pressed crease (the ref's nose is more pointed in plan); oxide red numbers (`TINT`, `WASH`, `CHALK`).
- Fango: LIFT 0.14 (floor on the physics belly) and arches opened to r 0.53 (the ref's ~0.40); the width curve (`hwF`) and the
  character line (`CL`) shapes; the replacement cues (chevron vents, ladder tail lamps, rear gill, blisters + hip kick); paint lighter / more purple than the ref's near-black aubergine (readable at night) and only lightly
  weathered (identity "alloy precision": light bloom, rust on the sills only, kit `masks` opt); half-raised lamp pods (the
  ref's lamps are flush); bumper stretched to the winch mount; sub-frame + towers alloy-grey; no antenna (wedge style).
- The Buggy keeps its own lamps (approved look). Thicker than real: tubes 6 cm, Bogger stacks 11.6 cm, coil wire 3.4 cm.

## Touches not asked for
- Buggy (kept): number roundel, unfitted light bar, farm jack, extinguisher, harness straps, whip antenna.
- Bogger: red tow hooks; jerry can + shovel in the bed; a blank decal slot; whip antenna; rear tank; bump stops; step pad.
- Truggy: bonnet pins; a farm jack clamped on the deck plate; the ghost of a number panel on the door (decal slot); a red
  tow hook on the winch plate; a roof light bar built, not fitted (upgrade); whip antenna on the main hoop.

- Fango: roof scoop as the intake; half-raised lamp pods; a faint number roundel on the door (decal slot); a side scoop behind
  each door; red tow hooks; a roof light bar built, not fitted (upgrade).

## raw/ and refs: proposal (approved, applied only at the merge into main)
```
assets/raw/Refs/rigs/<goat|buggy|bogger|truggy|fango>/{side,front,back,...}.jpg
assets/raw/Refs/rigs/bogger/_future_alt_body/      (the modern Bogger)
assets/raw/Refs/mood/                              (top-level refs/: 4_vehicles, Biome, UI refs)
assets/raw/{Layers,Props,Sky,Textures,Tyres}/      (as now: the asset tools read them)
assets/raw/_old/                                   (retired sources, never deleted)
```
Already moved in phase A (nothing reads them): `Props/Grass/` → `_old/Props/Grass/`; the 3 Modern Bogger refs →
`Refs/_future_alt_body_modern_bogger/` (+ README). At the merge: the rest in one commit with the tool paths
(`tools/rig-preview.html` REG, `/root/o2d_tools/rm/compose.sh`).

## Traps
- Shots: `rm/shot4.sh` = background tab only (never starts / fronts Chrome; user 2026-12-18). "Could not find TabModelList" =
  Chrome has no window: no shot possible until the user opens Chrome.
- Phone shots: `/root/o2d_tools/rm/shot3.sh <out> "<query>" "<expr>"` (port 8081 = the worktree's `tools/serve.py`; it hangs
  now and then: restart it). Chrome in the background gets killed after 1-2 level02 pages (also at q=med): shot3 checks the
  devtools socket (`@chrome_devtools_remote` in /proc/net/unix; a bare `com.android.chrome` process without it is not the
  browser), restarts Chrome (monkey, 10 s, HOME), re-forwards 9334 and retries once. q=high level02 pages kill it at once.
- gl-compare builds lazily: an expression that never calls `ready()` (o2dGL / o2dView / o2dBench) measures nothing.
- `assets/raw` is a symlink in the worktree (to the shared checkout), excluded in `.git/info/exclude`; `refs/rm` → the shots.
- A per-triangle kind fn used with `both()` must test the outer side with `nz * z`, not the sign of nz (the mirror flips it).
- A paint-only edit needs no node test, but only the phone shows it; `prev.sh <id> ... "o2dRigAtlas()|atlas"` catches a
  throwing paint function in headless Chromium first.
