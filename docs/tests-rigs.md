# Rig model tests (step 7)

Drives for model-7 trucks (rigs.md). X1 set and its hard limits: tests-x1.md.

## Drives (`O2D_ONLY="rig7|model-7"`, ~1 min; model-7 trucks only)
Hard limits: lift-off at ≤ 3 km/h in L- stops within 0.3 m; run-on from the L- cap ≤ 1.5 s; tool = sim (sag within 1 % of travel, tyre squat 4 mm, ride height 8 mm; flip angle 5 % in `x1 ramp angle vs theory`).
- `lint: model-7 trucks` (lint): the tuning block = `tools/rig-derive.mjs` on the truck's `identity` (no drift); sound profile + intake in the rig data.
- `x1 rig7 lift-off` (smoke): Jeep 3.00 km/h → 0.092 m; from the cap (4.62 km/h) 0.68 s / 0.56 m.
- `x1 rig7 tool = sim` (full): static sag, tyre squat (+ the 10 mm planck contact skin), ride height; steady 30° climb: front axle share = (b − h tan 30°) / L within 4 points (Jeep 32.9 %, theory 34.4 %; the old 35 % reaction would read ~41 %).
- `x1 rig7 cross-axle` (full): 12° target dirt (peak 0.68), lane offset ± 0.35 m at 2 × wheelbase: Jeep open = stuck at the first hump, limited-slip 40.1 s, rear locker 39.6 s, both 39.3 s; roll 9.2–9.6°, a wheel off the ground 7–8 s. Sway bar: lightest wheel 12.8 % of the weight with the bar off (Low), 10.8 % connected (H).
- `x1 rig7 landing + step 8 hooks` (full): 0.6 m drop, peak bump-stop force 0.80 × the corner load (Jeep); hooks present, `sagAdd` lowers its corner.
- Descents: `L- descent`, `engine braking every gear`, `gas-off holds` check model-7 rigs against `descentKmh()` (crank drag × ratio from the rig data, ± 15 % + 0.2 km/h).

### Step 7 re-bases (physical reason each)
- `traction: rock launches hard`: 2.5 → 2.0 m in the first second + reaches 93 % of the L+ cap. The engine's inertia (72 % of what L+ spins up) accelerates with the rig: 0.62 g, not grip-limited.
- `L- descent` 30°: the Jeep no longer runs past redline; 184:1 × its crank drag holds idle speed there.
- `engine inertia`: fall rates come from each rig's drag / inertia (data), the order from the measured fall; `audio lint` limiter: heaviest crank slowest, lightest fastest.
- `suspension: static sag`: against the rig's own block (sag, progression), not the baseline recipe; `x1 air rules`: the rig's own crawl set.
- `ghost contact` z span: the drawn reference is foreshortened by the chassis pitch like `_chassisZ` (the new Jeep sits 11°+ nose-up on the boulder).
- `webgl level02 drive`: steer 0.5 → 0.42 (same lateral reach as before; the outer tyre had reached the edge-profile zone, watchlist-render).
- `CFG_STOCK` (stock gear table fixture) also drops the rig's `caps`.
- Jeep data: `hardcore.wheelHit` 3.0 → 2.85 m/s: its heavier axles skim potholes; keeps the rule "no damage ≤ 30 km/h, damage ≥ 38 km/h".
