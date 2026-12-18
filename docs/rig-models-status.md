# Rig models: status

Resume file for a fresh session. Prompt: `Prompt-rig-models.txt` (phases A Buggy, B Bogger, C Truggy, D Fango; each ends
with screenshots, a commit and a STOP for review). Kit + Buggy facts: `renderer-gl-rigkit.md`. Branch `step7-rig-identity`,
worktree `/root/o2d_step7` (shared checkout stays on `main`). Not pushed.

## Where it stands
- Phase A DONE 2026-12-18: rig-model kit + Buggy (Cage Frog). STOPPED for the user's review.
- Next (on the user's go): B = Bogger, then C Truggy, D Fango, then `docs/rig-models.md`, push, APK.

## Phase A: what exists
- Kit `engine/gl-rigkit.js` extracted from the Goat (Goat geometry hash + painted atlas pixel-identical before / after),
  registry `engine/gl-rigs.js`, renderer generalised (`truck.model`, `_modelBuild`, `_modelLite`, `_modelQ`).
- Buggy `engine/gl-buggy.js`, `vehicles/crawler03.json` `look.model: "buggy"`, paint `#30457f`.
- Art record: `vehicles/crawler03.json` `identity` (moved out of `tools/rig-identity.json`): `art` (wheelbase, track, tyre
  size, hub heights, roof / belt / hood / belly heights, half-widths, intake, side outline polygons) + `budget` (sprung mass
  estimate). `node tools/rig-derive.mjs crawler03` prints the gaps.
- Tests: `webgl rig bodies` (`kitFit`: 2 draw calls, part vocabulary, default-off upgrade, widths, side view inside the
  recorded art outline, art record = model, attach points, lamps, 11k / 5.5k triangles); Goat: attach points.
- Tool `tools/rig-preview.html` (was goat-preview). Shots: `/root/Download/rig-models-shots/` (`A_buggy_day`, `_night`,
  `_showroom`, each `_vs_ref`; `A_buggy_day_low`; `v-front`, `v-rear`).

## Numbers (Buggy)
- 2 draw calls; 5 320 triangles as fitted, 5 420 with the light bar, LOW 2 580 (limits 11 000 / 5 500).
- Phone frame cost vs the placeholder, same page: MED + 2.4 ms p50 (Jeep was + 2.2–2.6), LOW equal; 6 fewer draw calls.
- Sim untouched: determinism test passes, no engine file outside the renderer / models changed.

## Art vs physics gaps (for step 7 phase C)
- Body outline: the rear stays and the belt rail stand up to 0.23 m outside the collision shapes (above the rear deck,
  behind the cab polygon); the bonnet scoop 3 cm above the hood line. Everything else is inside the physics outline.
- The ref is ~15 % taller for its length than the physics envelope: scaled by the wheelbase (255 px/m) its belly hangs at
  −0.32 m, the physics frame bottom is −0.10 m. The model keeps the physics bottom (no drawn part under the collision).
  Phase C could lower the frame by ~0.2 m (ground clearance 0.80 → 0.60 m) to match the ref.
- Intake: art 1.0 m (air box on the shoulder bar) = the identity's planned `intake`; the current physics floods at the
  roof (1.35 m).
- Sprung CoM (budget estimate): x −0.37 m (rear engine), y 0.31 m; physics 0 / 0.05. Pitch inertia 660 vs 1050 kg·m².
- Wheel centres, track, tyre size, hub heights, roof: no gap.

## My calls (not confirmed by the user)
- Cage colour: the prompt says white, the refs show dark grey tubes. Built white (worn powder-coat); panels navy per ref.
- Triangle budget: the prompt says "like the Jeep ~11k / L ~5.5k"; the Jeep is 16.0k / 8.4k. New rigs are held to 11k / 5.5k.
- Body fitted to the current physics envelope, not to the ref's taller proportions (gap listed above).
- Tubes 6 cm thick (real ~4.5 cm) for readability at the game camera.
- Buggy identity entry lives in the truck JSON now (the tool prefers it); the other three stay in `tools/rig-identity.json`
  until their phase.
- Rim colours: already in the truck JSONs (Bogger matte dark, Buggy gunmetal, Truggy bronze, Fango alloy); not changed.

## Touches not asked for
- A blank number roundel on the door panel (a decal slot for later numbers / customisation).
- The roof light bar as a built-but-not-fitted part on the kit's `lightBar` attach point (proves the upgrade path).
- A farm jack on the rear stay, a red extinguisher and harness straps (colour accents that read at phone size); the whip
  antenna on the rear roof corner through `attach.antenna`.

## raw/ and refs: proposal (not applied, waiting for an OK)
```
assets/raw/Refs/rigs/<goat|buggy|bogger|truggy|fango>/{side,front,back,...}.jpg
assets/raw/Refs/rigs/bogger/_future_alt_body/      (the modern Bogger)
assets/raw/Refs/mood/                              (top-level refs/: 4_vehicles, Biome, UI refs)
assets/raw/{Layers,Props,Sky,Textures,Tyres}/      (as now: the asset tools read them)
assets/raw/_old/                                   (retired sources, never deleted)
```
Moved 2026-12-18 (safe, nothing reads them): `Props/Grass/` (4 painted clumps, retired 2026-12-16) → `_old/Props/Grass/`;
the 3 Modern Bogger refs → `Refs/_future_alt_body_modern_bogger/` (+ README label). Not moved: `Props/Tree_1..4.jpg` (new
today, not read by any tool yet), `Textures/wave-normal-map-dual-water-opengl.zip` (source of `water_map_n.png`?), the rig
refs (tool paths point at them).

## Traps
- Phone shots: Chrome sits frozen in the background; `adb shell am unfreeze <pid>` revives it without touching the screen
  (`/root/o2d_tools/rm/shot.sh` loops it over every Chrome process). A killed Chrome needs one reopen (then HOME).
- `assets/raw` is a symlink in the worktree (to the shared checkout), excluded in `.git/info/exclude`.
- The kit's white tube kind uses vertex colours above 1 (`x` factor) to stay white over the mid-grey grunge atlas.
