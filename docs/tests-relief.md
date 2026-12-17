# Relief tests (step 6c)

Run: `O2D_ONLY="relief" node tests/physics-tests.js --verbose` (all of them, ~12 min single process); model: relief.md.

## Hard limits (never loosen)
- Drawn mesh vs collider: ≤ 5 mm on a tyre's centre line; a 0.3 m tyre never sinks > 5 mm into drawn rock; a 0.4 m wheel rests within 10 mm of where the drawn rock holds it (hub height on the lane vs on the mesh, every 2 cm). A patch's declared mesh error (`P.err`, ≤ `meshTol` 3 mm) bounds the measured one.
- `webgl renderer: level02 drive` measures drawn treads against terrain mesh + relief meshes (the relief on physics' 5 tread lines): ≤ 2 cm, ≥ 20 samples on a rock mesh.
- `webgl detail`: bedded rows are relief meshes (covered by `webgl relief`, 5 mm); the −7 / +2 % rule stays for a rock strip that is still a log body (none shipped).
- Long drives raise the wall-clock hang guard (`capGuard`): relief drives (stuck runs last their whole time), the level02 GL drive.
- Parked on relief: drift < 1 cm in 30 s, speed < 2 mm/s, body height steady within 0.5 mm.
- Cross-axle section: every rig passes with lockers; body roll 5–30°; an axle crosses up ≥ 0.3 × travel; a wheel unloads below 5 % of the weight.
- Same level + seed = the same tables; the same line twice = the identical run; no seed = no relief.

## Tests
- `relief: mesh = physics` (smoke): every patch of level01 / 02 / 03 / 05 + dev_rocks. (1) `reliefMesh` triangles vs the bilinear surface on a jittered lattice; (2) lane colliders (a narrow tyre = the centre line, and a 0.3 m tyre, 4 depths each) vs the mesh under the tread, 5 points per lane edge, against a twin world with the patch heights zeroed (same lane vertices). Also: no seed = no relief + every log a body; same seed = same tables, another seed = other shapes.
- `webgl relief` (smoke, headless GL, with / without art): one mesh per patch; every vertex within 5 mm of lane surface + patch height (ground-level vertices sit 4 mm low by design); same geometry on the low tier.
- `x1 relief articulation` (full): flat dirt, two staggered half-width fields (x 12–21 far side, 17–26 near side, size 0.34, density 0.7), L- 4WD lockers, gas 0.6, speed cap 1.3 m/s. Then the same section on 7° mud (gas 0.45, cap 1.0 m/s): locked, open diffs, open diffs at crawl pressure.
- `x1 relief line choice` (full): even field (size 0.28, density 0.45), lines z −0.6 / +0.6 held: front-wheel height history ≥ 3 cm rms apart, roll history ≥ 1° rms apart. Split field (z < −0.75: size 0.4, density 0.7; z > 0.75: size 0.14, density 0.35; clear between), lines −0.7 / +0.7: on the low line the busier front wheel climbs ≤ 0.6 × as much and the peak roll is lower.
- `x1 relief hold` (full): every rig, brake held and in L- with the engine off, on undulating 20° dirt, inside a field on 10°, and with the front axle on a rock row on 10°.
- `x1 relief dev_rocks` (full): the crawl bot finishes dev_rocks with every rig (winch allowed, anchors along it).
- `determinism: a recorded input stream` (smoke) has a dev_rocks boulder-field case; lint rule `relief` (level-lint.md).

## Step 6c baseline (2026-12-17, full suite `--jobs 3 --crawl-hz 120`)
Content crawl, before → after (sim s; every run passes both ways; fuel within 0.02 tank):

| level | Goat | Bogger | Buggy | Truggy | Fango |
|---|---|---|---|---|---|
| level01 | 239 → 239 | 197 → 198 | 196 → 196 | 200 → 201 | 212 → 212 |
| level02 | 228 → 229 | 180 → 180 | 188 → 187 | 192 → 192 | 204 → 204 |
| level03 | 226 → 228 | 189 → 178 | 182 → 183 | 188 → 189 | 202 → 203 |
| level05 | 214 → 215 | 180 → 182 | 179 → 179 | 183 → 183 | 194 → 194 |

- Columns = crawler01 .. crawler05. Winch use unchanged (level01: once per rig) except level03 + crawler02: 1 → 0. Cause (real, kept): the rock rows at x 239.4 / 242.9 were a 30 cm full-width circle; under the Bogger's tyre lanes (z −0.6 / 1.5) the stones now stand 22–28 cm (72–100 % stones, the full-height one elsewhere), flanks no steeper, nothing above the old circle. Old: spun out at x 240.4 → stuck 12 s → winch; new: brief spin at 240.6, climbs on.
- dev_rocks crawl: 142 / 115 / 119 / 122 / 127 s, all pass.

Cross-axle section (dirt, locked | 7° mud: locked / open / open at crawl pressure):

| rig | time | roll | cross-up | least load | mud locked | mud open | open, crawl psi |
|---|---|---|---|---|---|---|---|
| crawler01 | 21.2 s | 15.6° | 0.60 | 0 % | 24.7 s | stuck | 26.4 s |
| crawler02 | 16.7 s | 10.2° | 0.37 | 0 % | 21.7 s | stuck | 23.4 s |
| crawler03 | 17.1 s | 16.5° | 0.39 | 0 % | 22.4 s | stuck | 23.0 s |
| crawler04 | 17.5 s | 13.7° | 0.39 | 2.1 % | 23.0 s | 24.1 s | 23.1 s |
| crawler05 | 18.1 s | 15.3° | 0.45 | 3.0 % | 22.1 s | 22.6 s | 22.7 s |

- Line choice, even field (lines ±0.6): same time (≤ 0.1 s apart), front-wheel height histories 9.3–9.7 cm rms apart, roll 3.0–5.7° rms apart. Split field, tall / low line: peak roll 11.9–16.9° / 2.8–4.5°, front wheel climbs 2.0–2.3 m / 1.0–1.1 m, least wheel load 0 % / 9–13 %, time within 0.6 s.
- Hold: 0.00 mm drift in 30 s, every rig, all 6 cases (dirt 20°, field 10°, rock row 10°; brake and L-).
- Mesh = physics: mesh vs surface ≤ 2.78 mm (declared ≤ 3.00); tread sinks ≤ 2.68 mm; a 0.4 m wheel rests ≤ 2.5 mm off on shipped levels, 9.64 mm in the dev field; GL vertices ≤ 4.10 mm (4 mm = the ground-level sink). level02 GL drive: treads within 9 mm (470 samples on rock meshes).
- Step cost, A/B in one process (bench3, 12 cases, best of 5 on the phone): mean 1.1714 → 1.2182 ms / step (+4.0 %); per case −1.0 .. +6.8 %, except level01 + crawler02 +21.6 % (real, every run). Cause: the bench parks the Bogger against the x 13 boulder with its rear tyres on the auto root at x 7.9–8.1 (columns 6 cm apart): each tyre touches 5 lane edges instead of 2 (7 → 10 contacts). Same code with roots off: −7.2 % vs with. Not fixed (mean < 10 %).
