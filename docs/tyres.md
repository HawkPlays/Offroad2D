# Tyres (`physics.js` preSolve, `TUNING.slip`, `TUNING.tyre`, `TUNING.surfaces`)

## Grip model
- Contact friction = surface `mu` × tyre `mu` (± 5 % per-wheel `valueNoise`) × **bite**. Planck's Coulomb contact stays; the model only sets its cap. Dev `O2D_NOSLIP=1` = bite 1.
- Slip ratio λ = patch slip speed / max(|hub speed along the ground|, `slip.vMin` 1.2 m/s), clamped 0..1. At a standstill a turning tyre still has a slip (sign rule); tread creeping under peakSlip × vMin (0.18 m/s) counts as hooked.
- **Hooked** (static): bite = `slip.breakLoose` 1.25. The tyre sticks up to 1.25 × its peak force. Pushed past that it slides, λ passes the tyre's `peakSlip` (0.15) and it is loose.
- **Loose**: bite follows `slipCurve`: 1 at peakSlip, smooth fall to the tyre's `spinFloor` (0.70) at full spin. It hooks up again only when λ is back at peakSlip (back off the gas). A surface may set its own `spinFloor`.
- Relaxation: loose bite moves to the curve over the tyre's `relax` (0.01 m) of slip distance (replaces the old 0.08 s low-pass). Hooking up is immediate (static friction is a state).
- `_placeWheels` (spawn, respawn, recover) resets every tyre to hooked.
- Rolling resistance = surface `rr` × tyre `crr` (hard ground) / `crrSoft` (soft) × load, as a friction torque on the wheel (joint motor toward zero spin): it slows a rolling tyre, can never push a stopped one, and holds a parked rig on a slight slope (user rule: neutral = still). `slip.rrFade` (m/s, default 0 = off) would fade it out below that tread speed: then a rig in neutral creeps on the lip (2 edge tests fail).
- No load sensitivity, no combined slip (side view).
- Tyre set (per rig `tuning.tyre`, defaults `TUNING.tyre`): `mu, peakSlip, spinFloor, crr, crrSoft, relax, inertia`. Runtime: `car.tyre` (live object every wheel reads), `car.tyreBase` (the rig's own), `car.setTyre(set)`, `blendTyre(a, b, k)` in `engine/rig.js` (air-down = blend of two sets; wheel inertia follows).
- Surfaces `TUNING.surfaces` {mu, rr}: rock 1.05 / 0.015, boulder 1.05 / 0.015 (rock logs), gravel 0.72 / 0.045, dirt 0.85 / 0.03, grassdirt 0.78 / 0.04, clay 0.40 / 0.06, mud 0.26 / 0.11, sand 0.55 / 0.15, planks 0.40 / 0.02 (legacy name wetwood), logs 0.60 / 0.02 (wood), ford 0.55 / 0.07, ice, berm, deepmud. A level's `surfaces` adds / overrides names.
- 45° rock (tan 1.0): hooked 1.31 climbs on a feathered gas in L- 4WD; loose (≤ 1.05, 0.74 spinning) slides back. Flooring it spins out.
- Tests: `tests-x1.md` (hard limits: break-loose 1.25, peak slip 0.15, floor 0.70, relaxation 0.01 m).
