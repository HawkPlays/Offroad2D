# Rig models: status

Resume file for a fresh session. Prompt: `Prompt-rig-models.txt` (phases A Buggy, B Bogger, C Truggy, D Fango; each ends
with screenshots, a commit and a STOP for review). Kit + model facts: `renderer-gl-rigkit.md`. Branch `step7-rig-identity`,
worktree `/root/o2d_step7` (shared checkout stays on `main`). Not pushed.

## Where it stands
- Phase A DONE 2026-12-18 (kit + Buggy), reviewed; the review's Buggy fixes are in phase B.
- Phase B DONE: Buggy approved; Bogger closed out 2026-12-18 (review 3: faded paint + body widened to the ref, shots
  `B4_bogger_*`, no stop).
- Next: D Fango (on the user's go), then `docs/rig-models.md`, push, APK.

## Bogger round 3 (user list 2026-12-18, the Jeep = the quality bar)
1. Lift: body 0.45 m up over the physics hubs (model `LIFT`, kit `Acc` lift): tyre top ~0.5 m under the arch top at rest,
   the tyre just fills the arch at full bump. In the gap: frame kick-up, shock hoop, coil-over, dark liner; under the cab:
   link arms, driveshafts, offset diffs, axle tubes (renderer-posed, follow the wheel travel).
2. Rims matte black: `look.rim` `#141415`, `rimFinish.matte` rough 0.9 + specular × 0.35 (the sky's sheen greyed them).
3. Kit tail-lamp clusters, kit rectangular head lamps in bezels, barred grille. The Jeep's lamps, mirrors, handles, flares
   and the suspension pieces now live in the kit (+ a stack builder); Jeep geometry hash + atlas hashes identical.
4. Stacks: kit `exhaustStack` (smooth kinds on a clean atlas swatch: the grunge atlas was the lumpy look).
5. Screen 20° from vertical (was 32°; the side ref draws ~44°, the front ref and the user want it upright); polka-dot flecks
   replaced by the kit's graded `grime`.
## Bogger close-out (review 3, 2026-12-18)
- Paint was too clean and saturated: now old sun-faded orange (darker, greyer `TINT`), dead flat (roughness ~0.8, the sheen
  blots gone), kit `chalk` oxidation on everything that faces the sky, graded down the sides.
- Art leads: body half-width 0.78 → 1.0 m (front ref), greenhouse 0.93, flares 1.14, mirrors 1.20; the outer tyre face (1.30)
  stays the widest point. Test rule for kit bodies: shell ≤ `art.halfBody`, every part ≤ the tyre outer face ≤ 1.30 m.
## User decisions (phase A review, apply to every rig)
- Tube cages dark grey per the refs (kit kind `cageD`), only the tubes the refs show.
- Coil-overs mounted like real ones: top on a cage / frame bracket the model draws (`shocks`), lower eye on the axle, moving
  with the wheel travel (renderer, every rig).
- Budget per rig up to the Jeep's: 16 000 triangles fitted / 8 400 LOW, 2 draw calls (test limits); hard limit = phone frame
  cost ≤ the Jeep's (MED and LOW). Over it: stop and report.
- Art leads: each body drawn at its ref's true proportions; wheel centres, track, tyre sizes from the physics; the art
  recorded in the truck JSON `identity.art` (rig-derive format); art-vs-collision mismatches on this branch are expected
  (phase C derives the physics from the art). Test: art record = model, lowest drawn point = `art.bellyY`.
- Thicker-than-real parts are fine where they must read at the game camera (say where).
- raw/ layout: the proposal below is OK, but NOTHING moves until the branch merges into `main` (raw/ is shared and main's
  tools read the old paths): do the moves + the tool path updates in one commit at the merge.
- The phase A touches stay (Buggy roundel, unfitted light bar, jack, extinguisher, harness).

## What exists
- Kit `engine/gl-rigkit.js` (+ shared parts: lamps, mirror, handle, flare, stack, suspension pieces; smooth kinds; `grime`),
  registry `engine/gl-rigs.js` (goat, buggy, bogger), renderer `truck.model`, `_modelBuild`, `_modelLite`, `_modelQ`, model
  outputs `shocks`, `smoke`, `drive`, `susp`, `lift`.
- Buggy `engine/gl-buggy.js` (crawler03), Bogger `engine/gl-bogger.js` (crawler02, `look.model: "bogger"`). Docs:
  `renderer-gl-rigkit.md` (kit), `renderer-gl-rigs.md` (both models).
- Art records: `vehicles/crawler03.json` and `vehicles/crawler02.json` `identity` (art + budget). The Bogger's art record is
  written from the model: `node /root/o2d_tools/rm/artsync.mjs <root> crawler02`. `node tools/rig-derive.mjs <id>` = the gaps.
- Tests: `webgl rig bodies` (`kitFit`: 2 draw calls, part vocabulary, upgrades built but not fitted, widths, side view inside
  the art outline, lowest point = art belly, art record = model, attach points, lamps, 16k / 8.4k triangles).
- Preview tool `tools/rig-preview.html?rig=<id>` (REG for goat / buggy / bogger). Shots: `/root/Download/rig-models-shots/`.

## Numbers
- Buggy: 5 450 triangles fitted (5 900 every part), LOW 2 760 (3 000); 2 draw calls.
- Bogger: 10 600 fitted (11 100 every part), LOW 5 400 (5 600); 2 draw calls (+ the renderer's suspension meshes, as every rig).
- Sim untouched: determinism test passes; only renderer / kit / models / tuning (rim finish) / data records changed.

## Frame cost
- S23U, level02 day, gl-compare background tab. Round 1 (`o2dBench(200)` p50 per page, Jeep / Bogger / Buggy alternated):
  MED Jeep 21.5 / 21.1 ms, Bogger 21.7 / 16.8, Buggy 20.9 / 21.0; LOW Jeep 10.0 / 9.5 / 11.1, Bogger 9.0 / 8.2,
  Buggy 9.3 / 15.0 / 12.9 / 10.4. Body on / off (`o2dAB`): MED Jeep 1.3, Buggy 1.7, Bogger 0.7 ms; LOW Jeep 0.1 / 0.8,
  Buggy 0.4 / 1.4. Draw calls 91-93.
- Round 3 Bogger (10.6k tris, kit suspension pieces), `o2dAB` whole rig on / off (`truck.root.visible`), pages alternated,
  p50 ms, rig cost = on − off: MED Jeep 5.5 / 8.7, Bogger 6.3 / 7.1 (frame 27-29 vs 21-22); LOW Jeep 4.9 / 5.5 / 6.2 / 11.7,
  Bogger 6.3 / 5.3 / 3.8 / 4.1. Draw calls 93 / 94. At or under the Jeep within the noise (the empty-scene frame itself
  swung 10-22 ms between pages): re-measure on an idle phone before the merge.
## Art vs physics gaps (for step 7 phase C)
- Buggy: belly rail at −0.35 m (physics frame bottom −0.10); nose bumper hoop to x 2.11 (physics 1.90); tail −1.86 (−1.95);
  intake 1.0 (physics floods at the roof 1.35); sprung CoM (budget) x −0.37 y 0.31 vs 0 / 0.05; pitch inertia 660 vs 1050.
- Bogger BODY HEIGHT: the art body is 0.45 m above the collision shapes (art roof 1.90 vs the physics box 1.45, bonnet 1.31
  vs 0.86, bed top 1.21 vs 0.80, rocker 0.215 vs the physics bottom −0.12): a mud-truck stance over the physics hubs. Until
  phase C raises the collision shapes / CoM, the drawn cab sinks 0.45 m into whatever the physics roof touches (rollover,
  low obstacles) and the ground clearance looks bigger than it drives.
- Bogger: tail at −3.06 (physics −2.65: the ref's long bed); belly (transfer-case skid) at −0.095; cab back −0.53 (−0.85);
  BODY WIDTH: art half-width 1.0 m vs the collision / lane half-width 0.80 (`_chW`, the tyre inner faces): the drawn body
  hangs 0.20 m over each side of what collides (partial boulders, side walls, belly lane) and over the tyres' inner 0.20 m;
  intake (snorkel head) 2.0 vs the planned identity `intake` 0.8; the winch mount is the physics one (0.12), now 0.45 m under
  the bumper line (a cradle is drawn down to it); sprung CoM / inertia budget not redone for the lift.
- Bogger arches: opened to 0.70 m round a centre the hub reaches at full bump (the lift = the bump travel + 4 cm).
- The 2.5D camera is oblique (depth shifts right / down): the rocker hides the underbody inboard of it; see
  `renderer-gl-rigs.md` for what shows.
- No gap: wheelbase, track, tyre size, hub heights.
## My calls (not confirmed by the user)
- Bogger lift 0.45 m (the user: "more than the Jeep"): the largest that still lets the tyre fill the arch at full bump.
- Bogger stacks: polished silver (the user's words) although the refs draw them dark; in the bed's front corners at z ±0.36,
  staggered 0.14 m in x; "caps" read as a finished end (rolled lip, dark bore), no rain flap; a satin shield with clamps.
- Bogger diffs offset to the near side (z +0.22, both axles) with the transfer-case outputs in line: the driveshafts then
  show under the rocker at the game camera (a centred shaft is hidden).
- Bogger snorkel on the near side (the side ref) = intake 2.0 m; identity `intake` (0.8, planned before) left for phase C.
- Bogger width split: body 1.0, greenhouse 0.93 (7 cm tumblehome step), black bonnet centre 0.64, stacks at z ±0.50.
- Bogger paint numbers (`TINT` rgb 200 168 128 over the kit's muted base, `CHALK` 178 128 98): judged on phone shots only.
- Bogger rocker band + bumpers are paint-kind panels (black in the atlas): they wear and take the mud; the grime makes the
  rocker mostly brown, the ref draws it clean black.
- Head lamp bezels satin steel, grille bars satin black (the ref: all black, which did not read).
- The Buggy keeps its own lamps (approved look); only the Bogger and the Jeep use the kit lamps so far.
- Buggy nerf bars (`sliders`) built but not fitted (the refs show none); coil-overs near-vertical at the axles as the ref.
- Thicker than real: Buggy tubes 6 cm (braces 4.4), Bogger stacks 11.6 cm, snorkel 11 cm, coil wire 3.4 cm.

## Touches not asked for
- Buggy (phase A, kept): number roundel, unfitted light bar, farm jack, extinguisher, harness straps, whip antenna.
- Bogger: red tow hooks on the front bumper; a red jerry can + mud shovel strapped in the bed (the handle shows over the bed
  rail); a blank decal slot on the bed side (customisation); whip antenna on the bed's front corner; a tank behind the rear
  axle; bump stops; a step pad on the rear bumper.

## raw/ and refs: proposal (approved, applied only at the merge into main)
```
assets/raw/Refs/rigs/<goat|buggy|bogger|truggy|fango>/{side,front,back,...}.jpg
assets/raw/Refs/rigs/bogger/_future_alt_body/      (the modern Bogger)
assets/raw/Refs/mood/                              (top-level refs/: 4_vehicles, Biome, UI refs)
assets/raw/{Layers,Props,Sky,Textures,Tyres}/      (as now: the asset tools read them)
assets/raw/_old/                                   (retired sources, never deleted)
```
Already moved in phase A (nothing reads them): `Props/Grass/` → `_old/Props/Grass/`; the 3 Modern Bogger refs →
`Refs/_future_alt_body_modern_bogger/` (+ README). At the merge: the rest of the layout in one commit with the tool paths
(`tools/rig-preview.html` REG, `/root/o2d_tools/rm/compose.sh`).

## Traps
- Phone shots: the devtools socket name `chrome_devtools_remote` is shared by Chrome and Brave; whichever binds first gets
  it. A frozen browser: `adb shell am unfreeze <pid>` (`/root/o2d_tools/rm/shot.sh` loops it over both). When the phone is
  out of memory (other sessions' render tests) the socket accepts but never answers: wait, don't force-stop the browser.
- `assets/raw` is a symlink in the worktree (to the shared checkout), excluded in `.git/info/exclude`.
- `shot.sh` must unfreeze Chrome's sandboxed renderer processes too (not only the browser process), and a level02 page at
  q=high can get Chrome killed under memory pressure: reopen (monkey, then HOME; user OK 2026-12-18), WAIT=9000.
- A per-triangle kind fn used with `both()` must test the outer side with `nz * z`, not the sign of nz (the mirror flips it).
