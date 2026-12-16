# GL performance: tiers, AUTO, stutter log, frame costs

## Graphics tiers (`TUNING.render.gl.tiers`, `RendererGL._tier`)
MENU -> GRAPHICS low / med / high, or AUTO (default). Every GL cost knob is per tier:

| knob | low | med | high | what it is |
|---|---|---|---|---|
| `dpr` | 1 | 1.5 | 2 | canvas scale cap (x CSS px, never above the screen's) |
| `shadow` | 0 | 1024 | 1024 | sun shadow map px; 0 = no sun shadow (contact blobs only). 768 vs 1024 measured no difference: the cost is the caster pass + PCF on every receiver |
| `env` | 0 | 1 | 1 | rim env map (PMREM, 256 cube, built at prewarm) |
| `stoch` | 0 | 1 | 1 | hex-stochastic ground tiling + the ~22 m macro term |
| `detail` | 0 | 1 | 1 | normal maps on ground / steep sides / boulders + the boulder detail layer (`GROUND_WET.gDet`) |
| `wet` | 0 | 1 | 1 | wet mud patches + puddles (4F) |
| `river` | 0 | 1 | 1 | gorge river pack (normals + height, 4G) |
| `props` | 0 | 1 | 1 | full trail-edge dressing + grass sway (0: the `lowShare` 40 % core, still) (4F) |
| `dust` | 0 | 1 | 1 | dust stirred by the truck's wake |
| `mud` / `mudCap` | 0.4 / 90 | 0.65 / 180 | 1 / 600 | mud clump rate x; no new clump while the dust pool holds `mudCap` (high = pool: unchanged) |

Measured (S23U, L01 overcast, gl-compare `cw=790` = 1185x534 at med, `o2dAB` in-page pairs = p50 ms of draw + 1-px readback, so CPU + GPU serialised; 2026-12-13; `/root/o2d_tools/p6/ab2.js`):

| pair | on / off ms | cost |
|---|---|---|
| sun shadow (caster pass ~2.1 + PCF on receivers) | 17.4 / 13.2 | +4.2 |
| detail (normal maps, boulder detail) | 17.0 / 15.0 | +2.0 |
| stoch (hex tiling) | 16.2 / 14.7 | +1.5 |
| props full vs lowShare core (4F) | 16.7 / 16.2 | +0.5 |
| wet ground (4F) | 17.3 / 16.8 | +0.5 |
| river pack (4G; L01 has no river; L03 earlier: +0.9 med / +0.4 high) | 18.0 / 17.8 | +0.2 |
| rim env map | 17.5 / 17.5 | 0 |
| grass sway (vertex only) | - | ≈ 0 |
| med vs low, both at dpr 1 | 13.4 / 7.9 | +5.5 |
| med dpr 1.5 vs 1.0 | 16.9 / 12.4 | +4.5 |
| high vs med | 22.3 / 17.0 | +5.3 |

So LOW at dpr 1 costs ~47 % of MED at 1.5 (an A07 at ~30 fps on MED lands near 60 on LOW, as its log showed). Real game on the S23U, HIGH, L01 driving 15 s: rAF gap p50 16.7 / p95 16.7 / p99 16.8 ms, no frame over 17.5 ms; JS work ~5 ms / frame (draw 3.8, of it three submit 2.9; physics 1.0).

A tier switch re-sizes the canvas; switching shadows on / off changes every lit program (a one-off compile hitch, logged as `shader +N`).

## AUTO (`engine/gl-auto.js`, `TUNING.render.gl.auto`)
- Ladder `steps` [tier, dpr], cheapest first: low@0.75, low@0.85, low@1, med@1, med@1.25, med@1.5 (HIGH is a manual pick only).
- Start: the device's saved step, else its benchmark pick, else `start`. Never the top on an unknown device.
- **Quality before frame rate**: at 60 fps the ladder never goes below `floor` (med@1). Weak device (bench top step > `weak` 16 ms; A07 17.2, S23U 11-14) -> 30 fps at the top step from the first run (`lock` 1). `floorBad` 4 bad windows at the floor (a good one takes back 0.25) -> 30 fps at the top step (`lock` 2). Under a lock the whole ladder adapts to 33 ms.
- Benchmark (`RendererGL.bench`, glue warm-up behind the loading screen, once per device, whatever graphics mode is selected (a fixed mode keeps its tier; the result waits for AUTO), ~0.5 s S23U / ≤ 1.8 s): the selected level's real scene at the spawn view, full size. 12 frames at the top step first (shader variants + GPU clocks: a cold GPU read 2-5x slow), then top-down per step: 1 re-tier frame, 3 batches x 5 frames back to back + one 1-px readback; best batch = ms / frame (pipelined: CPU submit or GPU, the slower). Only steps down to `floor` are measured. Pick = first step ≤ `budget` 14 ms (else the floor); ceiling = pick + 1; top step > `weak` = 30 fps. S23U: med@1.5 11.4 ms -> top.
- Windows of `win` 30 frames (0.5 s), measured on run frames only (dt > 0, not the showroom; gaps > 100 ms skipped). Trimmed mean (2 worst dropped: one GC / upload hitch is not a trend). BAD: > ref x 1.06, GOOD: ≤ ref x 1.025; ref = lowest window median clamped to [16.7, 1000/55] ms (33.3 while capped).
- Down fast: 1 bad window -> one step, two when > ref x 1.6; 1 s between steps down; the failed step becomes the ceiling. Up slowly: 24 good windows (12 s) -> one step, never above the ceiling. The first 0.6 s after a step / run start only learn (`hold()` in warmFrames).
- CPU lock (`lock`): the glue feeds each run frame's CPU ms as a 60 fps frame (`cpu60` = physics ms per step x 2 + the rest of the frame's JS). Median > 13 ms for 5 s -> `lock` 1, 30 fps for good on this device; the graphics steps still adapt under the cap.
- Memory: `o2d.gfx2.gl3` {step, ceil, cap, age, lock, bench} (older `gl` / `gl2` are dropped: every device benchmarks once again); every 3 launches without a step down undo one thing: `lock` 2 (-> 60 at the floor) or one ceiling step; `lock` 1 and the bench stay.
- Logs: stutter header `bench …` + `auto {mem}` + the last 12 windows (med / mean / ref / cpu / bad / good / slow); events `auto down -> n (window)`; perf rows' `gfx` (`a3` = step 3, `c` = capped, `l` / `m` / `h` = manual).
- Why A07 log 2026-12-14 capped at 57.6 s (`a0c`): the old rule capped after two 1 s windows whose MEAN was > 6 % over 16.7 ms, and never retried. At a0 the `late` column was already 18-23 ms (the GPU one frame behind: GPU-bound at the limit), so one 83 ms hitch window + one more tipped it. Work stayed 6-12 ms (not CPU). `late` grew 2 -> 19 ms over 25 s at the same or a lighter tier (a1 at 24 s, a0 at 37 s): the GPU got slower with time, which points to thermal throttling (GPU clocks), not the scene. The new ladder goes below x1 before any cap.

## Showroom on LOW
Start-screen 3D showroom on LOW (or AUTO at step 0): once the parked rig has been still 1.2 s (`SR_STILL`), no sim and no draw (the canvas keeps its last frame); a truck pick / parade / resize / menu open wakes it. The GL showroom level (`level.showroom`) builds no ground chunks / edge props / compile: the world is hidden there.

## Prewarm, warm frames, kept scenes, loads
- `prewarm(dyn)` (level load + art arrival): logs / stones / decks built at the settled poses, every texture `initTexture`d, particle pools spawned, everything hidden shown and frustum culling off, `compile`, then one draw of the whole level into a 64² corner of the REAL canvas framebuffer (not a render target: the A07 still stalled 800 ms at the first sight of an object after a 64² RT prewarm; GPU drivers build per-target pipelines / variants), with the sun shadow box widened over the whole level (every caster's depth pass), + the rim env map (PMREM).
- Loading screen (app start): the warm-up runs `levelSteps` / `prewarmSteps(dyn, true)` / `benchSteps` (generators; `setLevel` / `prewarm` / `bench` drain them in one go) and yields a frame every `warmSliceMs` of work: logs one by one, one texture per step, `warmBatch` objects join the first draw per step. It stays until `settle.frames` showroom frames in a row came within `settle.gapMs` (≤ `settle.maxMs`). The tyre spins by CSS transform (compositor: not stopped by the main thread; `engine/loading.js`).
- `warmFrames(frame, n)` (glue `start()`: 2, 1 for a kept scene): real full-size frames at dt 0, GPU-finished; then the spotter inset drawn once at full strength and cleared (its first fade-in was a 29 ms draw + 132 / 203 ms GPU stalls at 122 s in the A07 log); AUTO `hold()`.
- After the prewarm every frame logs `shader +N` (program compiled), `upload tex +N geo +N` (texture / geometry first used: reseats too) in the stutter events. `first draw <object/material>` (shadow pass marked) and `reupload` = an object + material or texture version first drawn mid-run (`_traceDraws`); the glue adds `hud toast / hint` and `event <type>` notes.
- Spotter overlay: the full-screen 2D canvas is only cleared when the spotter drew last frame (faded out = no raster each frame).
- Kept scenes (`setLevel({key})`, glue key = level id): the same key again (REPLAY, restart, broken-bridge restart) keeps the scene and resets run state (`_levelReset`: ruts gone + rutted chunks re-shaped, logs moved by the run rebuilt at the settled poses, fx, wet look, ripples, spotter, camera). The showroom parks the level (`_park`: world children + `LEVEL_FIELDS`), PLAY on the same level restores it (`_unpark`); another level drops it. Programs / textures stay alive (materials are never disposed).
- Load lines (stutter `loads (ms)`): PLAY / REPLAY / MENU / warm-up: fetch, phys, level, rig, settle, prewarm (logs, tex, compile, draw, env), audio, warm, total to the first frame.

| load (ms to first frame) | S23U | S23U CPU x5 | S23U CPU x8 |
|---|---|---|---|
| PLAY (level parked by the menu) | 116-231 | 327-584 | 616-966 |
| REPLAY | 90-127 | 359 | 762 |
| MENU | 24-39 | 141 | 261 |
| PLAY another level (full build, HIGH) | 1000-1350 | - | - |

A full build is mostly `setLevel` (chunks, props: ~300 ms S23U), log / boulder meshes (~375-500 ms) and the prewarm draw (~400 ms at HIGH: first GPU upload of every buffer). The warm-up (loading screen) builds the selected level once, so the first PLAY is a kept-scene load.

## Stutter log (`engine/stutter.js`, with the FPS overlay)
- Slow frames (rAF gap > 25 ms), ≤ 300 in a ring + the first 40 of each run (`pin()` at `start()`: 10 s) kept apart, so level-start hitches survive.
- Columns: `gap` (rAF to rAF), `late` (vsync timestamp -> callback start: the main thread was busy: last frame's style / layout / paint / commit, input, GC, a blocked GPU command buffer), `work` (JS from callback start), steps, `phys`, `draw`, then per system: glue `state` (car.getState + getDynamic), `audio`, `hud` (HUD + DOM writes), `logic` (rules, stages, tips, pops); renderer (a breakdown of draw) `cam`, `rig` (pose + tyre squash), `rope`, `chunk` (rut re-shape, logs / planks), `fx`, `scene` (props tick, blobs, backdrop, flags, water), `gl` (three render submit), `spot`; `other` = work − phys − draw − glue keys; `gc_mb` = JS heap drop since the last frame (a GC hint, `performance.memory`).
- Perf rows (2 / s): fps, avg / worst ms, scale, draw calls, tris, mean late / work / phys / draw / other per frame, gfx.
- Old logs (before 2026-12-13): `work_ms` was measured from the rAF timestamp, so it included `late`: that was most of the "unaccounted" CPU (work 28-45 vs phys + draw 7-14).

## CPU hot spots fixed (2026-12-13, phone CDP profile of the real game)
- three re-derived the shader program of every transparent DoubleSide material twice a frame (it draws them back then front and sets `needsUpdate`): contact blobs, backdrop quads, water face now `forceSinglePass` (flat sheets: same picture; ~10 % of draw JS).
- Tyre squash probed the drawn ground ~265 times per wheel per frame (≈ 13 % of frame JS): probes beyond |dx| > r skipped (can't be inside the tyre), depth-outer order + a 2-entry edge-noise vertex cache in `Terrain.surfY` (same numbers), and the last result kept while the hub, radius and ruts are unchanged (parked). Blobs: grid kept while the placement is unchanged.
- Run start: logs / bridge planks settle (drop up to ~0.35 m) in a run's first ~0.5 s, and every rock strip / boulder was re-seated (mesh rebuilt) as it moved: one 150 ms frame on the S23U (`chunk` column). Now the prewarm builds them at the settled poses (glue `settledDyn`: a throwaway truck-less world stepped 36 frames, cached per level; same poses as the run to < 0.01 mm), and a moved strip / boulder only follows rigidly until it has been still `reseat.still` 8 frames, then re-seats, ≤ `reseat.perFrame` 2 per draw. S23U run start after: no frame over 16 ms of JS after the start frame.
- Returning to the menu built the showroom level's ground + props (~100 ms S23U, the A07's 291 ms `mat …` frame; likely the A04's 914 ms hitch): `level.showroom` skips them (~1 ms).

## Physics (A04: ~4.5 ms per 1/120 s step)
- Exact caches only (determinism hash unchanged on L01 / L02 / L03 / L05): lanes-walls.md "Exact caches". Straight running: the edge-envelope search drops from ~19 % of a step to ~1 %; steering along an edge it still costs ~20 %.
- Profile of a step (node, L01, steering along the edges): edge envelope 19-22 %, planck solver ~15 %, broadphase ~8 %, laneOffset 4-6 %, `_laneFill` 4 %, GC 2-5 %.
- Minimum spec (2026-12-14): 60 fps needs the CPU part of a frame (2 physics steps + glue + draw JS) under ~13 ms; AUTO measures it (`cpu60`) and locks 30 fps for good below that. A04-class (~4.5 ms per step: ~9 ms physics alone per 60 fps frame + draw) = locked 30 fps at LOW. A07-class (CPU fine, GPU-bound) = 60 fps at low@0.75-1 / med@1, 30 only on a sustained GPU drop (thermal) with retries. Anything slower than an A04 is below the minimum spec.
