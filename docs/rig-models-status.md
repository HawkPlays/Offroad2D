# Rig models: status

Resume file for a fresh session. Prompt: `Prompt-rig-models.txt` (phases A Buggy, B Bogger, C Truggy, D Fango; each ends
with screenshots, a commit and a STOP for review). Kit + model facts: `renderer-gl-rigkit.md`. Branch `step7-rig-identity`,
worktree `/root/o2d_step7` (shared checkout stays on `main`). Not pushed.

## Where it stands
- Phase A DONE 2026-12-18 (kit + Buggy), reviewed; the review's Buggy fixes are in phase B.
- Phase B review 1 (2026-12-18): Buggy approved (cage colour, tube count, coil-overs). Bogger read cartoony: reworked
  (underbody, real arches + wide flares, matte black rims, polished bent stacks, trim / bezels / handles / tailgate, upright
  screen, grime). Shots `B2_bogger_*`. STOPPED again for the user's review.
- Next (on the user's go): C = Truggy, then D Fango, then `docs/rig-models.md`, push, APK.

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
- Kit `engine/gl-rigkit.js`, registry `engine/gl-rigs.js` (goat, buggy, bogger), renderer `truck.model`, `_modelBuild`,
  `_modelLite`, `_modelQ`, model `shocks` (coil-over tops) and `smoke` (exhaust outlet, staggered twin stacks).
- Buggy `engine/gl-buggy.js` (crawler03), Bogger `engine/gl-bogger.js` (crawler02, `look.model: "bogger"`).
- Art records: `vehicles/crawler03.json` and `vehicles/crawler02.json` `identity` (art + budget; the Bogger's identity moved
  out of `tools/rig-identity.json`, which now holds crawler01 / 04 / 05). `node tools/rig-derive.mjs <id>` prints the gaps.
- Tests: `webgl rig bodies` (`kitFit`: 2 draw calls, part vocabulary, upgrades built but not fitted, widths, side view inside
  the art outline, lowest point = art belly, art record = model, attach points, lamps, 16k / 8.4k triangles).
- Preview tool `tools/rig-preview.html?rig=<id>` (REG for goat / buggy / bogger). Shots: `/root/Download/rig-models-shots/`.

## Numbers
- Buggy: 5 450 triangles fitted (5 900 every part), LOW 2 760 (3 000); 2 draw calls.
- Bogger: 5 370 fitted (5 810 every part), LOW 3 240 (3 440); 2 draw calls.
- Sim untouched: determinism test passes; only renderer / models / tests / data records changed.

## Frame cost
- S23U, level02 day, gl-compare background tab. Round 1 (`o2dBench(200)` p50 per page, Jeep / Bogger / Buggy alternated):
  MED Jeep 21.5 / 21.1 ms, Bogger 21.7 / 16.8, Buggy 20.9 / 21.0; LOW Jeep 10.0 / 9.5 / 11.1, Bogger 9.0 / 8.2,
  Buggy 9.3 / 15.0 / 12.9 / 10.4. Body on / off (`o2dAB`): MED Jeep 1.3, Buggy 1.7, Bogger 0.7 ms; LOW Jeep 0.1 / 0.8,
  Buggy 0.4 / 1.4. Draw calls 91-93.
- Reworked Bogger (5.4k tris + 2 driveshaft meshes), `o2dAB` same page: MED frame 17.6 ms (Jeep 25.8), body 0.1 (Jeep 3.8);
  LOW 18.2 (Jeep 19.7), body 1.4 (Jeep 1.3). The phone was loaded by another session all along (LOW frames 16-20 ms vs
  9-10 earlier): at or under the Jeep within the noise; re-measure on an idle phone before the merge.
## Art vs physics gaps (for step 7 phase C)
- Buggy: belly rail at −0.35 m (physics frame bottom −0.10); nose bumper hoop to x 2.11 (physics 1.90); tail −1.86 (−1.95);
  intake 1.0 (physics floods at the roof 1.35); sprung CoM (budget) x −0.37 y 0.31 vs 0 / 0.05; pitch inertia 660 vs 1050.
- Bogger: tail at −3.06 (physics −2.65: the ref's long bed); underbody (transfer-case skid) at −0.535, frame −0.32, rocker
  −0.235 (physics bottom −0.12); bed top 0.76 (0.80); cab back −0.53 (−0.85); body half-width 0.78 = the physics limit (the
  front ref reads ~1.0 m); intake (snorkel head) 1.55 vs the physics box top 1.45 and the planned identity `intake` 0.8;
  sprung CoM (budget) x 0.29 y 0.25 vs 0.1 / 0; pitch inertia 4 880 vs 4 400.
- Bogger tyres / arches: the physics tyre (r 0.62) is a touch bigger than the ref's arches (r ~0.59 round the hub), so the
  arches are opened to 0.70 m; for the "Mud Hippo" a bigger tyre (r ~0.66-0.70, ~1.35 m) would fill them like the ref
  (phase C: tyre size from the art, not the body shrunk). Bump travel 0.56 m lifts the tyre 0.34 m above the arch top: the
  flares clip the tread near full bump (phase C: travel / bump stop from the arch).
- The 2.5D camera looks down: parts under the body inboard of the rocker (frame, axles, diffs, driveshafts) hide behind it;
  only what hangs low or sits near the near side reads (skid, saddle tank, tyres). Lowering the body relative to the hubs
  would show more, at the cost of the arch fit.
- No gap: wheelbase, track, tyre size, hub heights, roofs.
## My calls (not confirmed by the user)
- Bogger stacks: the side ref shows both stacks behind the cab, the rear ref puts them at z ±0.35 inside the bed; built in
  the bed's front corners at z ±0.36, staggered 0.14 m in x so both read in side view; slash-cut tips high at the back as
  drawn; perforated shields from the front ref. Smoke from both tips.
- Bogger body registered roof-aligned at 181 px/m (arch centres = the wheelbase): the tyre top then meets the arch top at
  rest, so the ref's arches fit the physics tyres without moving the hubs.
- Bogger snorkel on the near side (the side ref) = intake 1.55 m; identity `intake` (0.8, planned before) left for phase C.
- Bogger body half-width held at the physics chassis width (0.78 m); flares out to 0.93 m.
- Buggy nerf bars (`sliders`) now built but not fitted (the refs show none); coil-overs near-vertical at the axles as the
  ref shows (the physics shock tops stay where they are).
- Thicker than real: Buggy tubes 6 cm (braces 4.4), Bogger stacks 13 cm, snorkel 11 cm, mirror stalks 2.8 cm.
- Bogger review fixes: arches opened past the ref to clear the physics tyre; flares to z 1.06 (not the full tyre width, so
  bump travel mostly passes outboard); the rims tinted from the tyre art (`look.rimTint`) rather than a new rim art;
  driveshafts drawn by the renderer (kit `drive`), the coil-overs stay (no leaf springs); the saddle tank added so the
  underbody reads at the game camera.

## Touches not asked for
- Buggy (phase A, kept): number roundel, unfitted light bar, farm jack, extinguisher, harness straps, whip antenna.
- Bogger: red tow hooks on the front bumper; a red jerry can + mud shovel strapped in the bed (the handle shows over the bed
  rail); a blank decal slot on the bed side (customisation); whip antenna on the bed's front corner; a saddle fuel tank.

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
