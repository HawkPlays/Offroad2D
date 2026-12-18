# Watchlist: Render / perf

Risks found but NOT changed. One line each: **system**: what | why it could get expensive later.
Rule: found-not-changed goes here; fix only if urgent. Fixed or proven wrong = delete the line (no history). Index: WATCHLIST.md.

- **End-of-L01 hitch (A07)**: 115 + 248 ms at ~123 s on L01, low CPU, no upload events; not reproduced on the S23U | cause unknown; waits for the next A07 log (`first draw` / `reupload` notes).
- **First-launch length**: the loading screen builds the selected level + every rig + the GPU bench; Goat geometry ~0.5 s of phone CPU; no measured A07 total | every new code-built body and denser level mesh lengthens it.
- **Level switch**: PLAY another level = full build 1.0–1.35 s on the S23U (est. 3–4 s on an A07), boulder / log meshes 375–500 ms of it | irregular boulder meshes land in exactly that part.
- **A07 thermal drift**: `late` 2 → 19 ms over 25 s at the same tier | AUTO caps to 30 fps; long levels (step 9) run mostly throttled.
- **Tier switch hitch**: shadows on / off recompiles every lit program | AUTO stepping mid-run shows as a one-off stall.
- **Relief meshes are static**: built once per level on the rut-free lane surface | a rut dug beside a root / ledge leaves the patch foot hanging a few cm; rocks do not dig, so rows / fields are safe.
- **Relief triangle count**: 20–37 k triangles per shipped level (rock rows), 72 k in dev_rocks, the same on every tier | long fields (step 9) on an A07-class GPU: add a far-distance mesh if the LOW tier needs it (collider stays as is).
- **Spotter**: draws bedded rocks (rows / fields) as a height plan; ledges and roots are not drawn | fine while they stay under 8 cm.
- **Generated pines / level `pine` props not drawn**: no photo pine art (a code-built cone tree read as cartoonish, user 2026-12-17); `scenery.pine` shares and the per-wheel DEBUG overlay are drawn nowhere | levels still author pines; real pine art = a new atlas item + far-card fit (tall cards behind the rim need the silhouette pin and a bigger atlas).
- **Showroom reflection = a second rig render** (`_srReflect`, MED / HIGH): half-res half-float target, the whole Goat body again | heavier rig models double their cost in the menu; HalfFloat RT on a GPU without float render targets would fail (no fallback).
- **Antenna re-bend per frame**: `poseAntenna` rewrites 30 vertices + bounding sphere whenever the tip moves | trivial now; a GLB body with its own antenna should drop it, not keep both.
- **Pump / marks are per-level meshes outside the sections**: one mesh per mark, 3 per pump, never culled by section | a level authoring dozens of marks adds dozens of draw calls; merge per level if that happens.
- **Level teaser thumbs have no generator** (`tools/level-thumbs.mjs` was canvas-only, deleted) | a new or reshaped level ships a stale / missing teaser; GL cannot draw headless here (SwiftShader segfault), so a new tool needs the phone.
- **Bedded rocks at the trail edge**: a rock mesh stands on the ground of each z line (edge profile rising toward the rim), the physics patch and the drawn tyre squash use the centre line's ground: beyond |z| ~2.0 a tyre shoulder draws up to 3 cm into the rock (limit 2 cm; `webgl level02 drive` steers 0.42 to stay inside) | step 9 fields near the edges will show it; fix = per-line ground in `reliefTyre` (physics) and `_squash`.
- **Buggy: NaN bounding-sphere warning at rig build** (THREE, twice, phone only = with the tyre art; same on `main` with the placeholder body; no NaN left in the scene) | a real NaN vertex would break culling of that mesh; find the source before more tyre-art work.
- **Rig art outside the collision shapes** (Buggy belly rail 0.22 m and nose 0.2 m past the physics, Bogger rocker 0.12 m under it, tail 0.41 m behind it; step 7 phase C derives the physics from `identity.art`) | until then rocks and ledges visibly cut into the drawn belly / bed and a drawn part can pass through the ground on its side / roof; every new model adds gaps.
- **Goat still has its own texture cache** (`goatTextureSteps`, not the kit's `textureSteps`) and its paint function mixes kit calls with Goat numbers (belt, sill) | two harnesses to keep in step; move it over when the Goat is next touched (atlas hash check: `/root/o2d_tools/rm/atlashash.sh`).
- **White parts = vertex colour above 1** (kit `MAT.x`) | relies on float colour attributes and no clamp before lighting; a material / tone-map change can blow them out.
- **Models drawn at the ref's proportions, hubs from the physics** (art leads since phase B) | if phase C moves wheel centres or tyre sizes, each model's `ART` nodes are edited by hand: no parametric link to the physics.
- **Coil-over tops from the model, lower eye on the axle** (renderer, every rig) | a model without `shocks` falls back to the physics mount clamped under the panel; a long-travel rig at full droop stretches the damper mesh past a real shock's length.
- **Two phone browsers share the devtools socket name** (Chrome + Brave both bind `chrome_devtools_remote`) | whichever binds first gets the shots; a hung one blocks the background-shot method until it answers.
