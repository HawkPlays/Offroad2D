# Watchlist: Tests

Risks found but NOT changed. One line each: **system**: what | why it could get expensive later.
Rule: found-not-changed goes here; fix only if urgent. Fixed or proven wrong = delete the line (no history). Index: WATCHLIST.md.

- **Re-based fixtures**: rollover quarter-pipe R 7.8 → 7.0, c01 back-flip pipe R 4 → 4.5, "0.85 R ledge no wheelspin" count redefined (2 % filtered → 5 % loose-with-bite) | limits kept on paper, but each re-base can hide drift; the landing is chaotic in R, so the next physics change may need another.
- **Knife-edge crawl**: level03 + Hippo winches on the last scree climb or not depending on scree hold (1.18 vs 1.0 / 1.1 / 1.25) and step rate | a pass / winch flip there is noise, yet it reads as a regression in every crawl table.
- **Crawl step rate**: 90 Hz is no longer outcome-equal to 120 Hz (level03 + c02) | quick 90 Hz looks can mislead; the 90 vs 120 check is due after every physics change.
- **Expected-fail `lip at an angle`**: crawler05 15 / 22° jolt, never investigated | may be a real lip bug that relief / edge work makes worse.
- **Expected-fail `part 2 weight transfer`**: L- lift-off dip < L | parked for tyre air / rig identity; still open after 6b.
- **Wall-clock hang guard under `--jobs 3`**: a test that runs ~40 s alone passes the default 60 s per world on a hot phone (seen: level02 GL drive 74 s, a stuck relief drive 62 s; both now raise it with `capGuard`) | any other long single-world test can trip the same way and read as a FAIL: re-run it alone before trusting it.
- **Props vs bedded rows**: edge props keep clear of rocks through `getStatic().logSpans` (x / r of every level log); boulder `fields` are not in it | step 9 fields at the trail edge can get grass / stumps drawn into rocks.
- **Expected-fail level01 `faces`**: two winch walls | clears only with the new 900 m level01.
- **Masher runs are chaotic**: fuel ratio judged over all levels; level03 has no masher sample (first gate stops every 4WD masher) | never tune physics to them; a level change can flip the ratio check.
- **Bench noise**: phone throttles, `bench.mjs` ± 10 % | a "within ~10 %" cost limit sits inside the noise: needs best-of-N on a cool phone.
- **Step-cost bench traps**: a scripted-gas run stalls on the first log and then times a dead, half-asleep truck (rest pose decides the cost: each chassis polygon whose box overlaps terrain adds collide + TOI work); two rig models in one node process cost the second ~5–12 % (JIT) | measure a real drive (crawl bot over whole levels, `O2D_CRAWL=1`), one rig and one root per process, roots alternated.
- **GL not testable headless**: SwiftShader draws segfault under proot | GL tests are geometry-only; every look change needs a phone background-tab shot.
- **Full suite length**: 25–40 min on the phone with `--jobs 3`; workers re-read engine + test files as they start | editing during a run corrupts it; each new crawl / X1 drive adds minutes.
- **Relief hold reads 0.00 mm**: every parked case sleeps exactly still | the test would not see a slow creep that the stiction hold masks; revisit if holds change.
- **Phone screenshots**: Chrome's devtools socket only answers while Chrome is not frozen by Android (it stops when the user is in another app) | background-tab shots fail at random; retry, never bring Chrome to the front.
- **Canvas parity references gone**: GL camera / framing / squash / splash / mud-spray checks no longer compare against the canvas renderer; the GL camera test checks against its own `_ox/_oy` formula | a framing change made consistently in both places passes unnoticed; phone looks are the only reference now.
- **Phone background shots depend on `am unfreeze`** (Android freezes the background Chrome; a memory-heavy level can still get it killed) | each look check costs a retry loop; a killed browser needs a reopen that takes the screen for a few seconds.
