# Onboarding + Progression + Upgrades: handoff spec

Status: design, no code yet. Every number below comes from `engine/tuning.js`, `vehicles/*.json`, `levels/*.json`, `content.json` and the CLAUDE.md index as of `main` 400d266 (2026-11-29).

Template note: CLAUDE.md has no one-commit spec template, so each spec uses: **Goal · Files · Data / TUNING (exact keys + values) · Do · Accept · Needs**.

Naming: "Stage" in progression = one level (L01, L05, L02, L03). The 5 posts inside a level are "sections" (S1..S5) here, even though the code calls them `stages`.

---

## 1. One-page overview

**Loop.** Drive a stage → earn stars (icons: flag, clock, pump) + Bolts (currency) → spend Bolts on per-rig upgrades in the Garage → unlock the next stage with stars. Every stage stays finishable on a STOCK rig (the content crawl test already proves it); upgrades make it easier, faster or cheaper on fuel, never required.

**Onboarding = Level 01, no text.** One mechanic per obstacle, in this order: key start + 2WD → mud / 4WD → steep rock / L- + diff locks → recovery / winch, then one exam section with no cues. Cues are the existing control glow (`hud.glow`), the spotter inset, and two new diegetic things: ghost lines on the ground and a pulsing anchor tree. Every cue has a trigger, a fade rule and a hard timeout. A 4-step icon-only stuck ladder ends in a forward skip, so nobody gets stuck for more than 60 s.

**Progression.** 4 stages, 12 stars. L01 → L05 → L02 → L03. Unlock = previous stage finished + star gate (0 / 0 / 4 / 7). Rigs unlock by stars (0 / 2 / 4 / 7 / 10). Bolts pay for upgrades only.

**Upgrades.** 8 tracks × 3 tiers per rig, 12,400 Bolts per rig to max (~50 runs, ~3.5 h). 6 tracks only change existing rig-JSON keys (`wheels.grip`, `axles[].suspension.travel`, `winch.*`, `fuel.tank`, `drivetrain.torqueScale`). 2 tracks change global TUNING keys per rig (`suspension.zetaBump/zetaRebound`, `slip.tail.mud`), which needs engine feature E1. No physics code changes beyond those values.

**Assists.** Auto-lock, auto-gear, Recover+ (forward skip). Each cuts the Bolt payout; auto-gear and Recover+ also block stars.

### Spec order (one commit each)

| # | Spec | Needs |
|---|------|-------|
| 1 | P1 Profile store + migration | none |
| 2 | U1 Upgrade table + `applyUpgrades` (rig-JSON tracks) | P1 |
| 3 | E1 Per-rig TUNING overlay | none |
| 4 | U2 Damping + tread tracks on the overlay | U1, E1 |
| 5 | U3 Max-kit bounds test | U1, U2 |
| 6 | R1 Stars as objectives + fuel score fix | P1, U1 |
| 7 | R2 Bolts payout | R1 |
| 8 | R3 Stage + rig unlocks | R1 |
| 9 | G1 Garage screen | U1, R2 |
| 10 | E2 Cue engine (conditional glow, forced spotter, anchor pulse) | none |
| 11 | E3 Ghost lines | E2 |
| 12 | E4 Recover forward | none |
| 13 | O1 Stuck ladder | E2, E4 |
| 14 | O2 Level 01 cue data | E2, E3, **L01 redesign** |
| 15 | E5 Auto-gear + E6 Auto-lock | none |
| 16 | A1 Assist toggles + payout cuts | R2, E4, E5, E6 |

Specs 1–9 can ship before the level redesign lands. O2 must wait for it.

---

## 2. Bounds the numbers were checked against

From the repo (not new rules):

- **Crawl speed.** L- `TUNING.gears['L-'].vCapKmh` = 7 for every rig. Low gears map redline to vCap (`_ratio`), so all 5 rigs crawl at the same 7 km/h. CLAUDE.md's "per-rig L- crawl speeds" are per-rig torque only (`drivetrain.torqueScale`). Upgrades must never raise L- above 7 km/h.
- **Fuel.** Careful crawl uses 10–35 % per level (13–31 % measured, 42–45 % L01 C01/Bogger with winching). The crawl bot must keep ≥ 10 % (`CRAWL_FUEL`). Full-gas mashing must burn ≥ 2× per metre. Burn/s is divided by `fuel.tank`.
- **Obstacle rules.** Ordinary risers: face ≤ 45° OR height ≤ 0.9 × wheel radius. Kept steep faces are tagged: L01 x 218.3 / 243.8 `winch-required`, L03 x 87.5 `truck-gated` (anchor 92.6), L05 x 102.3 `mash-gate` (0.57 m rise over 0.35 m = 58°, a 4WD-H masher must fail). Walls (`isWall`, dy ≥ 0.6) are crash stops with face grip `LOG.wallMu` 0.02, so grip can't climb them. Anchors ≤ 14 m ahead of their obstacle, ≤ 3 per level.
- **Mash tests.** A 2WD-H full-gas masher never finishes. A 4WD-H-locked masher fails, or pays snap / overheat / shock ≥ 0.8.
- **Damping.** `hardcore.shockDampingLoss` 0.9 made worn trucks porpoise, so 0.55 stays. Upgrades only raise ζ.
- **Dig.** `TUNING.dig.kDig` stays 0.025 (user 2026-11-29). No upgrade touches `dig.*`.

---

## 3. Upgrade tree (data + checks)

Tier 0 = stock. Multipliers apply to the rig's own stock value. "Abs cap" clamps after the multiplier.

| Track | Key changed | T1 | T2 | T3 | Abs cap | Cost T1/T2/T3 |
|---|---|---|---|---|---|---|
| Compound | `wheels.grip` | ×1.03 | ×1.05 | ×1.08 | ≤ 1.20 | 200 / 450 / 900 |
| Tread | `TUNING.slip.tail.mud` (per rig, E1) | 0.58 | 0.60 | 0.62 | < `tail.dirt` 0.75 | 200 / 450 / 900 |
| Travel | `axles[0,1].suspension.travel` | ×1.05 | ×1.10 | ×1.15 | ≤ 0.72 m | 200 / 450 / 900 |
| Damping | `TUNING.suspension.zetaBump` / `zetaRebound` (per rig, E1) | 0.33 / 0.75 | 0.36 / 0.80 | 0.40 / 0.85 | ≤ 0.40 / 0.85 | 200 / 450 / 900 |
| Winch line | `winch.maxLength` | +1 m | +2 m | +3 m | | 200 / 450 / 900 |
| Winch motor | `winch.maxPull` and `winch.reelSpeed` | ×1.08 / ×1.1 | ×1.15 / ×1.2 | ×1.20 / ×1.3 | pull ≤ 0.75 × `breakTension`; reel ≤ 2.0 m/s | 200 / 450 / 900 |
| Fuel tank | `fuel.tank` (default 1) | ×1.10 | ×1.20 | ×1.30 | | 200 / 450 / 900 |
| Low range | `drivetrain.torqueScale` | ×1.04 | ×1.07 | ×1.10 | ≤ 1.60 | 200 / 450 / 900 |

Per track 1,550, per rig 12,400. `breakTension`, `wheels.radius`, `wheels.mass`, `suspension.hz` and every `TUNING.gears` value stay fixed.

### Stock → T3 per rig

| Rig | grip | travel (ride +m) | maxLength | maxPull (÷ break) | reel | tank | torqueScale |
|---|---|---|---|---|---|---|---|
| crawler01 | 1.00 → 1.08 | 0.36 → 0.414 (+0.039) | 16 → 19 | 24 000 → 28 800 (0.72) | 0.9 → 1.17 | 1 → 1.3 | 1.467 → **1.60** (capped) |
| crawler02 | 1.10 → 1.188 | 0.56 → 0.644 (+0.061) | 20 → 23 | 36 000 → 43 200 (0.72) | 0.8 → 1.04 | 1 → 1.3 | 1.26 → 1.386 |
| crawler03 | 1.05 → 1.134 | 0.62 → **0.713** (+0.067) | 18 → 21 | 20 000 → 24 000 (0.75) | 1.8 → **2.0** (capped) | 0.6 → 0.78 | 0.92 → 1.012 |
| crawler04 | 1.05 → 1.134 | 0.50 → 0.575 (+0.054) | 17 → 20 | 22 000 → 26 400 (0.73) | 1.2 → 1.56 | 0.75 → 0.975 | 1.17 → 1.287 |
| crawler05 | 1.00 → 1.08 | 0.45 → 0.518 (+0.049) | 18 → 21 | 20 000 → 24 000 (0.75) | 1.8 → **2.0** (capped) | 0.7 → 0.91 | 1.10 → 1.21 |

Ride gain = (1 − `sag` 0.275) × Δtravel.

### Checks

- **Crawl bound (7 km/h).** No track touches `gears`. Low range is torque only. Pass.
- **Fuel bound.** Tank ×1.3 turns the lowest measured crawl (13 %) into 10.0 %, so fuel still shows on the gauge and the 10 % floor test only gets easier. L01 42–45 % becomes 32–35 %, back inside the 10–35 % band. Mash ≥ 2× per metre is a ratio, so the tank doesn't change it. Tread T3 (mud tail 0.62) cuts some of the spin waste. **U3 must re-measure mash ≥ 2× with max kit.** Pass by arithmetic; tread needs the sim.
- **Fuel score exploit.** `scoreRun` gives fuel 300 × `fuel / tank`, and `tank` there is the level's starting fill (`phys.tank`), not the rig's. A bigger tank lowers the fraction burned, so it would buy score directly. R1 fixes this by scoring the stock-equivalent burn. **Bug today if a tank upgrade ships alone.**
- **Riser rule (height ≤ 0.9 R).** Radius never changes. Pass.
- **Mash-gate L05 x 102.3 (58°).** Effective rock μ at T3 is at most 1.05 × 1.188 × 1.05 (jitter) = 1.31 (Bogger), against tan 58° = 1.60. Low range only affects L-/L/L+/R, not the H masher. **U3 must confirm a 4WD-H-locked masher with max kit still fails or pays ≥ 0.8.** Likely pass; needs the sim.
- **2WD-H masher.** Grip + tread can help it through mud. **U3 must confirm it never finishes with max kit.**
- **Walls.** Face grip is fixed 0.02 (`LOG.wallMu`), so grip upgrades can't climb shelves. Pass.
- **Truck-gated L03 ledge x 87.5.** Upgrades may let a gated rig climb it unwinched. That is allowed (it's what upgrades are for), but U3 logs which rigs pass at stock vs max kit so the redesign thread knows.
- **Winch reach.** Stock ropes are already 16–20 m against the 14 m anchor rule. +3 m only lets you hook a little earlier. A long rope can't skip a gate: L05's mash-gate anchors sit 18.8 m behind (83.5) and 42.2 m ahead (144.5), out of reach even at 23 m. The rope only pulls toward an anchor ahead (`attach` scores anchors behind as +maxLength). Pass.
- **Winch snap.** Pull ≤ 0.75 × break, so the motor stalls before the rope snaps. Reel is capped at 2.0 m/s, about the L- crawl speed of 1.94 m/s. **U3: no `winch-break` on L01 x 218.3 / 243.8 or L03 x 87.5 at full reel.**
- **Low range bind.** More L- torque means more axle stress on locked rock, and more nose lift (`gearMul` L- 3.8, faded by `pitchFade` 4°→15°). **U3: crawl bot with max kit shows no `axle-snap` and no `rollover` on any level.**
- **Travel.** Up to +0.067 m ride height raises the COM a little. **U3: no tip-over at the 4 off-camber spots** (L01 x 120–134, L02 208–228, L03 117–136, L05 143–161). Softer derived k0 (need ∝ T) is expected and not a bug.

---

## 4. Progression

### Stage order + difficulty curve

| Stage | Level | Why here (repo data) | Unlock |
|---|---|---|---|
| 1 | L01 Log Jam Gulch | Tutorial, `winchOk`, plain mud μ 0.26, cues | start |
| 2 | L05 Rut Roulette | Clay ruts (dig 0.6, μ 0.4), one mash-gate, no winch needed, no bridge fail state | finish L01 |
| 3 | L02 Oh-No Gorge | slickmud μ 0.24, 3 bridges that collapse (> 9 m/s or > 4.5 m/s hit), 3 anchors | 4★ total |
| 4 | L03 Cliff Says No | slickclay μ 0.20, truck-gated ledge, 0.39 m / 53° step stair, `winchOk` | 7★ total |

**Assumption (redesign thread):** the order follows today's levels. If the redesign changes which level is hardest, keep these gates and re-sort by: lowest surface μ, then whether a fail state exists (bridge or fall), then truck-gated or winch-required count.

Inside a level: S1 easiest, S5 hardest, and an anchor is never in S1 (existing rule, L01 excepted).

### Stars (replace score-threshold stars)

Icon objectives, each earned once per stage and kept forever:

- **Flag:** finish.
- **Clock:** time ≤ level `par` (L01 220, L05 220, L02 230, L03 224 s). Blocked by auto-gear and Recover+.
- **Pump:** stock-equivalent fuel used ≤ `fuelPar[rig]`. Blocked by Recover+.

Stock-equivalent fuel used = (1 − `hc.fuel`) × (rig tank ÷ stock tank). The upgraded tank empties more slowly, so this turns it back into stock fractions. `fuelPar[rig]` = 1.3 × the crawl bot's stock use on that level, measured by U3's tool, so a careful human gets it and a masher doesn't.

`scoreRun` stays (0–1000) for Bolts and NEW BEST, with its fuel term switched to the stock-equivalent value.

### Bolts (currency)

Run payout = round(B × (0.5 + score/1000) × assistMul), B = 100 / 140 / 180 / 220 for stages 1–4. Each star earned for the first time pays +150 (12 × 150 = 1,800). A failed run (fell off, bridge) pays 0.25 × B × distance share. Replays pay in full; there are no timers or energy.

### Rigs (by stars, not Bolts)

crawler01 at 0★, crawler02 at 2★, crawler04 at 4★, crawler03 at 7★, crawler05 at 10★. Upgrades are per rig.

### Pacing targets (score 650 on a first clear, 800 on a replay)

| Milestone | ~Run | ~Bolts so far | Typical buy |
|---|---|---|---|
| L01 first clear (2★) | 1–2 | 450 | 2 × T1 |
| L05 unlocked + cleared | 5 | 1,500 | T1 on 4–5 tracks |
| L02 unlocked (4★) | 7 | 2,300 | first T2 |
| L03 unlocked (7★) | 12 | 4,000 | a third of one rig |
| 12★ | 25 | 8,500 | |
| One rig maxed | ~50 | 12,400 | ~3.5 h at ~4 min a run |

U3's tool prints the real per-run payouts from bot times and scores. Tune B, not upgrade costs, if pacing is off.

### Assists (MENU toggles, default off, saved in profile)

| Assist | What it does | Payout | Stars |
|---|---|---|---|
| Auto-lock | E6 engages R (+F in 4WD) lockers on sustained slip, releases on hard ground | × 0.85 | all |
| Auto-gear | E5 picks L-/L/H by grade and speed, and 4WD in mud | × 0.80 | no clock |
| Recover+ | RESET held 1 s while stuck jumps to the next clear spot ahead ≤ 12 m (E4) | × 0.5 for that run | flag only |

The normal RESET tap (recover in place / back off, unlimited, `REPAIR` charge) stays free. Casual players should never pay for getting un-wedged. Multipliers stack (auto-lock + auto-gear = × 0.68). An "assist" badge shows on the FINISH panel.

---

## 5. Onboarding (Level 01)

### Teaching obstacles (roles the redesign must provide)

| Section | Role | Mechanic | Geometry the redesign must give (assumptions flagged) |
|---|---|---|---|
| S1 | Start pad + easy dirt roll | key start, 2WD, gas, steering | ≥ 15 m dirt, grade ≤ 8°, one gentle partial boulder to steer around. **Today:** dirt x 2–32 fits. |
| S2 | Mud wallow | 4WD | ≥ 6 m `mud` (dig 1) on a ≤ 5° rise that a stock C01 in 2WD stalls in (rear spin, λ > 0.3), and that 4WD H or L crosses. **Today** mud is only 3 m (x 32–35): too short. |
| S3 | Rock step stair + cross-axle | L-, then F/R locks | ≥ 3 rock risers 0.5–0.65 m (face ≤ 45°, inside the riser rule), then one cross-axle dip that lifts one wheel (laneOffset or a side zone dy ±0.3) where open diffs flare. **Today:** steps x 48.8–84.8 fit the stair; no cross-axle spot sits right after them. |
| S4 | Recovery face | winch | one `winch-required` riser (> 0.9 R or > 45°), anchor 1–14 m ahead, visible on screen from the face. **Today:** x 218.3 + anchor 219.5 fits. |
| S5 | Exam | mixed, no cues | one each of mud, step and off-camber; cues only come back through the stuck ladder. **Today:** x 237+ has the 1.72 m winch face, which would make the exam a second winch lesson. Assume the redesign moves it. |

### Cues (all icon / diegetic, no text)

| Cue | Trigger | Shows | Fades when | Timeout |
|---|---|---|---|---|
| C1 key | spawn, engine off (exists: `level.glow ['key']`) | KEY ring + dash bulb check | first key turn | none until started |
| C2 gas | engine running, speed < 0.3 m/s for 2 s | GAS pad ring + ghost line 10 m ahead | 3 m driven | 16 s |
| C3 4WD | in S2 mud, 2WD, rear λ > 0.3 for 1.0 s | 4WD ring, rig-glyph rear wheels pulse, mud ghost line on the firm lane | 4WD on + 2 m progress | 16 s |
| C4 L- | ≤ 4 m before the first S3 riser, range H | shifter ring + a ghost knob moving H → N → L column → L- (no letters) | range L- engaged | 16 s, repeats once at the next riser if still in H |
| C5 locks | S3 cross-axle, any wheel off the ground or flaring (ω > 1.5 × the axle mate) for 0.5 s | lock button ring, spotter forced ON (lifted wheel already drawn), lifted wheel blinks on the rig glyph | R lock (or F+R) engaged + 2 m | 16 s |
| C6 winch | S4 face, no 0.5 m progress for 4 s while trying | anchor tree pulses gold, ghost rope from winch mount to anchor, hook button ring | rope attached | until attached or the stuck ladder takes over |

Forced spotter returns to the player's `ui.spot` setting 3 s after its cue fades.

**Retirement (per profile `learned[cue]`).** A cue shows on the first 3 runs of L01. It retires early once the player does the action unprompted twice (before the trigger fires). Retired cues only come back through the stuck ladder, on any level.

### Stuck ladder (fail-safe)

Uses the existing `trying` timer (gas > 25 %, engine running, < 0.5 m new progress). It resets on progress.

1. **8 s:** re-fire the current section's cue (glow + ghost line + forced spotter). Tutorial only.
2. **20 s:** icon strip top-centre: the 2–3 control icons that solve this section in order (for example 4WD → L- → padlock). No words. All levels, replacing the text `stuck` tips; the tip strings stay as `aria-label`.
3. **35 s:** RESET pulses (back off and retry). If an anchor is within `maxLength`, also C6.
4. **60 s, or 3 RESET taps within one section:** RESET shows the ⏭ badge, and holding it jumps forward (E4) to the next post. In L01 this is free and marks that cue "not learned". Elsewhere it counts as Recover+.

Engine off with no key turn for 8 s re-pulses the KEY ring (already red on a failed start).

---

## 6. Engine features needed (separate from data)

- **E1 Per-rig TUNING overlay.** `cfg.tuning` = partial TUNING (whitelist `suspension.zetaBump`, `suspension.zetaRebound`, `slip.tail.mud`). Vehicle ctor merges it for `_suspension` init (vehicle.js:308/315 reads `TUNING.suspension` once). Tyres get `tire.tailMud`, which physics.js:653 uses instead of `slipTail` when the surface is mud-class. `TUNING` itself never mutates.
- **E2 Cue engine.** `level.cues[]` {id, x0, x1, when, glow[], spot?, anchor?, ghost?, until, maxS} evaluated each frame in index glue from `getState()` (λ, wheel air, range, fourWD, locks, progress timer). Calls the existing `hud.glow`, plus a new `hud.forceSpot(on)` and `renderer.pulseAnchor(i)`.
- **E3 Ghost lines.** `renderer.ghost(points[[x, z]], kind 'tyre'|'rope', a)`: faint dashed tyre-track decals on `_surfY`, alpha fades over 0.5 s, batched in one path, drawn after slab detail. Rope kind = straight dashed line from the winch mount to the anchor.
- **E4 Recover forward.** `vehicle.recover(lift, heal, dir = +1)` searches FORWARD ≤ 12 m (0.25 m steps, never onto a bridge span or past finish) using the same `_surfaceTop` + margin test as `RECOVER`. Ends with `grace` 1.5 s.
- **E5 Auto-gear.** Pure `engine/assist.js` port of the test crawl bot's gear rule: L- on faces steeper than ~26° or pitch > 11°, L on soft or slow, H above 12 km/h on ≤ 8° grade. 4WD on in mud. It requests through `controls.range` so the shift gates still apply.
- **E6 Auto-lock.** Same module: 4WD engaged + λ > 0.3 for 0.3 s under 18 km/h → lock R, then F. Release after 3 s of no slip on hard ground (the yaw penalty). The existing auto-out above 20 km/h stays.

---

## 7. One-commit specs

### P1 Profile store + migration
- **Goal:** one saved progress object.
- **Files:** new `engine/profile.js` (pure, no DOM, injected storage), `index.html` (load at boot).
- **Data:** localStorage `o2d.profile` = `{v: 1, bolts: 0, stars: {levelId: {flag, clock, pump}}, rigs: {id: {ups: {compound, tread, travel, damping, line, motor, tank, low}}}, learned: {cueId: n}, assists: {autoLock: false, autoGear: false, recoverPlus: false}}`.
- **Do:** `load(store)` / `save(store, p)` / `migrate(bests)`. Any old `o2d.bests` entry with a time → `flag: true`. Corrupt or blocked storage → defaults, as `loadBests` does.
- **Accept:** node test with a fake store (round trip, corrupt JSON → defaults, migration). `o2d.bests` is kept untouched for NEW BEST.
- **Needs:** none.

### U1 Upgrade table + `applyUpgrades` (rig-JSON tracks)
- **Goal:** a stock cfg plus tiers gives the run cfg.
- **Files:** `content.json` (+ `upgrades`), `engine/manifest.js` `FALLBACK_MANIFEST` mirror, new `engine/upgrades.js` (pure), `index.html` (`start()` builds the Vehicle from `applyUpgrades(cfg, profile.rigs[id].ups)`; showroom preview stays stock).
- **Data:** the §3 table for compound, travel, line, motor, tank, low: `{track: {key, op: 'mul'|'add', tiers: [..], cap, cost: [200, 450, 900]}}`.
- **Do:** deep-copy, never mutate the fetched cfg. Clamp to caps (pull ≤ 0.75 × breakTension).
- **Accept:** node test: crawler01 T3 everything → grip 1.08, travel 0.414, maxLength 19, maxPull 28 800, reel 1.17, tank 1.3, torqueScale 1.60. crawler03 reel 2.0. The manifest mirror test still passes. Tier 0 equals the stock object.
- **Needs:** P1.

### E1 Per-rig TUNING overlay
- see §6 E1.
- **Files:** `engine/vehicle.js` (ctor suspension merge, tyre `tailMud`), `engine/physics.js` (line ~653 tail pick).
- **Accept:** with no `cfg.tuning`, `hash()` after the determinism course is bit-identical to `main` (no behaviour change). With `{suspension: {zetaRebound: 0.85}}`, a single-corner drop shows a lower rebound overshoot.
- **Needs:** none.

### U2 Damping + tread tracks
- **Files:** `content.json` + mirror, `engine/upgrades.js`.
- **Data:** damping → `cfg.tuning.suspension.zetaBump` 0.33 / 0.36 / 0.40, `zetaRebound` 0.75 / 0.80 / 0.85. Tread → `cfg.tuning.slip.tail.mud` 0.58 / 0.60 / 0.62.
- **Accept:** node test on values. Tail stays < `TUNING.slip.tail.dirt`.
- **Needs:** U1, E1.

### U3 Max-kit bounds test
- **Goal:** prove §2 still holds with every track at T3. Print fuel pars and pacing numbers.
- **Files:** `tests/physics-tests.js` (local only: `tests/` is gitignored), new `tools/pars.mjs`.
- **Do:** a `content max-kit` test per level × rig with the crawl bot + `applyUpgrades(all T3)`. Writes `fuelPar` = 1.3 × stock crawl use into each level JSON (`fuelPar: {crawler01: …}`).
- **Accept:** crawl finishes with ≥ 10 % fuel; no `axle-snap` / `rollover` / `fell-off`; no `winch-break` at L01 x 218.3 / 243.8 and L03 x 87.5; 2WD-H masher never finishes; 4WD-H-locked masher fails or pays ≥ 0.8 on L05 x 102.3; mash ≥ 2× per metre; logs L03 x 87.5 pass/fail per rig at stock vs max. If any check fails, drop that track's T3 to T2 values and re-run only the failing test.
- **Needs:** U1, U2.

### R1 Stars as objectives + fuel score fix
- **Files:** `engine/hud.js` (`scoreRun` fuel term, FINISH tiles: 3 star icons flag/clock/pump light up in turn; menu `.card-stars` reads `profile.stars`), `index.html` (finish → profile).
- **Data:** level `par` (existing), `fuelPar[rig]` (from U3; fallback 0.35 until measured).
- **Do:** `fuelUsedStock = (1 − fuel) × rigTank / stockTank`; `scoreRun` fuel = 300 × (1 − fuelUsedStock). Stars per §4.
- **Accept:** node test: T3 tank with the same absolute burn gives the same score as stock. A finish over par gets flag + pump but no clock. Stars never go away once earned.
- **Needs:** P1, U1.

### R2 Bolts payout
- **Files:** `engine/profile.js` (`payout(run)`), `engine/hud.js` (bolt tile on FINISH / FAILED, +N count-up), `engine/icons.js` (`bolt` icon).
- **Data:** B = {level01: 100, level05: 140, level02: 180, level03: 220} in `content.json` levels[].`bolts`; first-star bonus 150; fail 0.25 × B × dist/total; assistMul per §4.
- **Accept:** node test: L01, score 650, 2 new stars → 415. Assist auto-gear on → × 0.8 before the star bonus. The star bonus is never paid twice.
- **Needs:** R1.

### R3 Stage + rig unlocks
- **Files:** `engine/hud.js` (`createMenu`: locked cards get a padlock + "★ n" painted on canvas, `PAINT`), `content.json` (`unlock: {after?, stars}` per level and per vehicle; level order L01, L05, L02, L03), mirror.
- **Data:** levels 0 / after L01 / 4★ / 7★; rigs 0 / 2 / 4 / 7 / 10 ★.
- **Accept:** a fresh profile shows only L01 + crawler01. `?level=` / `?vehicle=` URL overrides still bypass locks (dev).
- **Needs:** R1.

### G1 Garage screen
- **Files:** `engine/hud.js` (new pause-card view `garage`, opened from the start screen beside SPEC), `engine/icons.js` (tyre, tread, spring, damper, rope, winch, pump, gear icons), `style.css`.
- **Do:** a grid of 8 tracks. Each has an icon, 3 pips, the next cost in bolts, and a ▶ buy button greyed when short of Bolts. The SPEC plate bars preview the change while a track is selected. Icon-first, numbers only.
- **Accept:** buying deducts Bolts and saves. The next START uses the new cfg. Max tier hides the cost.
- **Needs:** U1, R2.

### E2 Cue engine · E3 Ghost lines · E4 Recover forward
- See §6. Each one is its own commit, with a node test (E2: cue state machine on scripted `getState()` frames; E3: stub-canvas draw call count ≤ 2 extra fills; E4: stuck on L01 x 218.3 face → lands ≥ 1 m past it, clear of logs).

### O1 Stuck ladder
- **Files:** `index.html` (replace the `stuck` text hint with ladder steps), `engine/hud.js` (`iconStrip(ids, ms)`, RESET ⏭ badge).
- **Data:** level `stages[].solve: [iconIds]` (for example `['fourWD', 'L-', 'padlock']`), written next to the existing `stuck` text, which becomes the `aria-label`. Thresholds 8 / 20 / 35 / 60 s, 3 RESETs.
- **Accept:** a scripted stall shows each step at its time and resets on 0.5 m progress. No DOM text node appears in play.
- **Needs:** E2, E4.

### O2 Level 01 cue data
- **Files:** `levels/level01.json` only (`cues`, ghost points, `stages[].glow` removed in favour of cues).
- **Data:** C1–C6 from §5 with x ranges from the redesigned L01.
- **Accept:** a fresh profile on stock C01 sees C1→C6 in order. A scripted "expert" input (does every action before its trigger) sees only C1. The L01 content crawl test still passes.
- **Needs:** E2, E3, **L01 redesign merged**.

### E5/E6 Auto-gear + auto-lock
- See §6. Each one is its own commit.
- **Accept:** with only E5 + E6 driving and a human-style gas (hold 0.6), every level finishes on stock crawler01 within 2 × par.

### A1 Assist toggles
- **Files:** `engine/hud.js` (MENU tiles: padlock-A, gear-A, ⏭), `index.html` (wire to E4/E5/E6, pass assistMul + star blocks into R1/R2).
- **Accept:** each toggle saves and shows its badge on FINISH. Payout and star rules match the §4 table.
- **Needs:** R2, E4, E5, E6.

---

## 8. Open assumptions

1. "Stage 1" = Level 01. If it meant L01's first section only, all 4 lessons would have to fit in 42 m, which is too tight to stage one obstacle each.
2. Teaching-obstacle geometry in §5 depends on the L01 redesign. Today L01 fails two of the five roles (S2 mud is 3 m; S5 is a second winch face).
3. Stage order L01 → L05 → L02 → L03 uses today's levels.
4. Pacing numbers are targets from the formula, not measured. U3 prints the real ones.
5. Checks marked "needs the sim" were not run here: `tests/` is gitignored and not in the repo, so U3 runs locally.
