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
- Ladder `steps` [tier, dpr], cheapest first: low@1, med@1, med@1.25, med@1.5 (AUTO never goes above med@1.5; HIGH is a manual pick).
- Measures run frames only (`draw` with dt > 0, not the showroom): intervals in windows of 60; gaps > 100 ms (pauses, loads) skipped.
- Window BAD: mean > ref x 1.06; GOOD: mean <= ref x 1.025 (ref = lowest window median, clamped to [16.7, 1000/55] ms; 33.3 when capped).
- 2 bad windows in a row -> one step down (two when the mean > ref x 1.6); the failed step becomes the ceiling. 10 good windows -> one step up, never above the ceiling. 4 s cool-down between steps, 2.5 s of learning after one. Below step 0: 30 fps cap (`frameCap`). No flapping: a failed step is not retried this launch.
- Memory: `o2d.gfx2.gl` {step, ceil, cap, age} (glue localStorage, shared key with the canvas renderer's own fields); the next launch starts there; every 3 launches without a step down undo one step (cap, then one ceiling step).
- Logs: console `[auto] step DOWN -> n`, stutter event `auto down -> n`, `A.log` (last 40 windows), perf rows' `gfx` column (`a3` = AUTO step 3, `c` = capped, `l` / `m` / `h` = manual).
- Why AUTO never stepped down before (A07 log, 30 fps on AUTO): the GL renderer had no AUTO stepping at all (auto = a fixed min(DPR, 1.5)).

## Showroom on LOW
Start-screen 3D showroom on LOW (or AUTO at step 0): once the parked rig has been still 1.2 s (`SR_STILL`), no sim and no draw (the canvas keeps its last frame); a truck pick / parade / resize / menu open wakes it. The GL showroom level (`level.showroom`) builds no ground chunks / edge props / compile: the world is hidden there.

## Prewarm + run-start warm frames
- `prewarm(dyn)` (level load + art arrival): logs / stones / decks built, every texture `initTexture`d, the whole level + rig + particle pools + backdrop compiled and drawn into a 64² target through a camera spanning the level, with everything hidden made visible for it (winch rope, contact blobs, flags: their programs + shadow-depth variants), + the atmosphere's rim env map (PMREM).
- `warmFrames(frame, 3)` (glue `start()`, behind the menu / at a respawn): 3 real frames at full size with dt 0, each GPU-finished (1-px readback): the full-size shadow pass, env map, first presents. Stutter event `warm frames 3 N ms`.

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
- Minimum spec: the physics rate is fixed (120 Hz, 2 world sub-steps), so a device needs ~4 steps per 30 fps frame: the A04 (~18 ms physics at 30 fps) leaves ~15 ms for LOW rendering + glue: 30 fps (AUTO's cap) is its ceiling, not 60.
