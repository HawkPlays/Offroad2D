# Audio (`engine/audio.js`, imports only tuning.js)

## Files
- `sfx/engine` (engine takes, crank, cooldown; per-truck overrides `sfx/engine/<id>/`), `sfx/vehicle` (gears, suspension, metal, axle, winch), `sfx/terrain` (tyre rolls, mud, water, boulder, pebble rattles), `sfx/ambient` (birds, wind), `sfx/engine/loops` (pre-cut steady engine loops, see Engine loops), `sfx/ui` (fail / finish jingles). `SFX` / `ENGINE_PROFILES` paths are relative to `sfx/`. New mp3 / ogg go into the right subfolder.

## API
- `createAudio({context?})` → `{preload(id, cfg), unlock(), update(v, dt, cfg.engine), setVehicle(id, cfg), reset(), setMuted, setVolumes({master, engine, world, ui}), jingle('fail'|'finish', userMute), stageFade(k), handoff(s), horn(on, cut?), impact(f), shift(kind, e), steerClick, setEngineOpts, samples, voices, destroy}`.
- `preload` runs at page load without a gesture: suspended context + samples + that truck's engine files decoded. `unlock()` on the first gesture (`window.OffroadNativeAudio.createContext()` if present).
- Buses `busEng` / `busWorld` / `busUi` × `vol.master`; impacts go through `g.impBus` (compressor −14 dB, 10:1, 2 ms) into the world bus. Jingles play on their own path behind result panels.
- Showroom: `stageFade(k)` parade gain (floor 0.04); `handoff(1.8)` crossfades old engine loops via a ghost gain.

## Engine
- `ENGINE_PROFILES` + `VEHICLE_PROFILE`: 01 jeep = `thar_jeep_driving` idle + rev sections (legacy path); the rest are ZONE engines: 02 `charger` = Dodge Charger V8 set (idle2 lope + rev); 03 `rally` = new_idle2 + new_rev, two mid notes from new_rev.mp3; 04 `barracuda`; 05 `fango` = its OWN takes only (`fango_*_new`: idle + rev denoised, roar made from its rev, crank), never another rig's loops. JSON `sound {profile}`. `sfx/engine/<id>/engine_*.mp3` overrides, `VOICES[id]`.
- Sections `[file, a, b]` looped in place (`sliceLoop`). Rev rate = idle rate / `revPitch`.
- Loop bank: note F = f_idle·rate·(rpm/idle)^pitchExp picks two entries, equal-power log-pitch crossfade; entries = 3 s `textureLoop`s grain-stitched at load (random phase-aligned grains, avoids audible repeats).
- Roar = `roarK(gas, rpm share)`: gas 50 → 90 % × rpm 45 → 98 % of the band, full at the limiter; full gas at low rpm (L- crawl) = none. Zone engines layer `zoneRoar`; the Jeep's rev loop opens + 30 % louder (load needs rpm, not only gas).
- Rev limiter (`LIMIT`, `limiter()`): rpm ≥ 98.5 % of the band under > 60 % gas (N: > 90 % rpm at full gas) → fuel cuts ~14 Hz on `g.engLim` (dip to 0.22 for ~30 ms, −70 cents), scheduled ahead on the audio clock.
- Pedal intent → smoothed rpm/throttle/load (`RPM_TAU`, `PEAK_HOLD`, steady pedal → `HELD_*` constant roar). `revLoop: false` (V8s) = idle-only `solo`. (Jeep only; zone engines follow the sim rpm).
- Flare = stab blip (`profile.flare`, legacy path, `BLIP_COOL`). Backfire (`new_rev_backfire.ogg`, `popCheck`) on 03 + 04 only: a lift-off from > 60 % gas at > 60 % rpm sometimes fires 1–2 pops (chance 0.7 × rpm share, cooldown 3–5 s). Not on the mild Jeep, the low-revving Bogger or the Fango.
- Zone engine (`profile.zones` [file, f0, rpm-share centre, gain], `zoneRoar` [file, f0, gain], `pitchExp`): pre-cut loops; note = f0 of zone 0 × (sim rpm / idle)^pitchExp (rpm smoothed only `ZONE_TAU` 60 ms: no intent / peak-hold shaping), each loop at note / its f0 (one pitch for all), equal-power crossfade between the two zones around the rpm share, roar layered by `roarK`. Pure maths: exported `zoneMix`.
- Engine loops (`tools/sfx-loops.mjs`, needs ffmpeg): `analyse <file> [len]` ranks steady windows (brightness cv + level sd, f0 by autocorrelation); `build [name part]` cuts the matching `MAP` entries (end moved to the best period match, 60 ms equal-power tail → pre-roll crossfade, ogg) into `sfx/engine/loops/` + `loops.json` (f0, rms). Options: `norm` rms, `f0` / `h` known note, `sweep` pitch-flatten, `tex` grain-stitch a take too short to loop, `drive` saturate (roar layers). `CLEAN` = gentle denoise (noise profile from a quiet stretch, ≤ 12 dB down, originals kept) into `sfx/engine/clean/`. `LEVEL` raises a starter recorded far under its catch (Fango crank ×17, level only: its starter sits near the noise floor, denoising it distorts).
- Takes with no plain steady slice: `new_rev.ogg` (level steady, pitch glides 179 → 209 Hz: flattened + stitched), `v8_dodge_chrgr_rev.ogg` (0.23 s: stitched), `brcuda_rev.mp3` mid range (two notes only, ~77 / ~130 Hz). `v8_dodge_chrgr_idle2.ogg`: 2 dB level swing = the cam lope, loops at 0.100–0.597. Better source: steady on-load holds of 2 s+ at ~2500 / ~4000 rpm.
- Sim rpm at steady gas is steady (≤ 1.3 % p2p, every rig, L / H, 70 / 100 %; full test `steady gas = steady sim rpm`): any 'rev loop' is in the samples.
- `CRANKS` {start, loop, catch, release, rate, gain}: the starter is ONE source (`crankLoop`: the file from `start` into its repeating pulse section, loop times = file times) for as long as the key is held; the engine catching plays `catch` with a `CATCH_XF` 150 ms crank→idle; released early it just stops. `rate` / `crankRate` fit the file's own start → catch time to the rig's `hardcore.crankTime`.
- Key-off: run-down (`dieView`: rpm sags to 0.3·idle over 0.75 s). Stall: the engine cuts to silence (`STALL_CUT`), then `engine_sputter.ogg` (`STALL_SPUTTER` slice) and `engine_die.ogg` right after, on the engine bus (`stallShots`; old dip run-down only while those are undecoded). Visual stall cues: smoke stops (engine off), lamps dim (renderer.md Headlights), render-only body lurch (`fx.body.stall*`, createBodyFx `out.lurch`; canvas pitch, GL body mesh). Cooldown clicking + heat-soak clinks after warm shutdown.
- Engine slider 0–150 %: 100 % = engine bus gain 0.5 (old 50 %); saved v1 prefs ×2 (`volEngV`). Gear whine `whine()` (`TUNING.whine` per gear, louder since r16, pitch ∝ rpm; H/N silent). H lug `sputter` = misfire path.

## World sounds
- New mp3s go in `./sfx` (`SFX`, loaded on unlock, `seamlessLoop`); synth fallback if missing.
- Surface loops by `surfaceCat` (stones/gravel/mud/wood, water deep/wet; per-tyre hysteresis `WET_HOLD` 0.6 s). Splash per tyre on entry after `WET_DRY` 1 s dry. Wading loops `LOOP.shallow/deep` (√speed).
- Engine ducking: −`WOOD_DUCK` 45 % on a bridge deck, −`WATER_DUCK` 30 % wading, sum ≤ 50 %.
- Wheel hits → `tyreHit(k, surface)` = thud + material layer (wood, rock, gravel, mud, dirt, metal; gated `HIT_MIN`/`BODY_VN`/`ROCK_VN`, `HIT_COOL`).
- Impacts (`fx.createImpactVoicer`, `TUNING.fx.sound`): RECORDED takes, 5 variants per class (bump metal slam, strap snap, rock boulder + tick), never the same twice in a row, rate ±10 %, ground layer by surface (`fx.matOf`), per-class cooldown 120–150 ms, cluster ducking ×0.5.
- `shifts()` = ONE sound per vehicle state edge (gate engaged = heavy shift, N = light, 4WD/locks = gear_shift_1); HUD slow-drag `shift('tick')` detent ≤ 1 per 60 ms; `shift('blocked')` = grind (no longer triggered by the vehicle).
- Suspension (`suspension()`, `SUSP`; takes `sfx/vehicle/susp/`): per axle one groan (6 takes) whose gain + pitch follow twist (compression L − R) × motion × load; per wheel a clink (5 slices cut at the sharp onsets of 4 takes) only above `clinkRate` 4.5 travel/s or on bottom-out, cooldown 0.3–0.5 s. Pitch 0.85–1.15 × `suspPitch(mass)` (heavier = deeper), lowpassed, silent for an airborne wheel. `chassisStress()` adds metallic groan bottom-out, spring rebound when worn.

## Ambient (`setAmbient(level, atmo)`, index.html at level build; null in the showroom)
- `AMBIENT[scenery.pal]` (forest / alpine / dry / canyon; level `ambient {}` overrides): wind bed 10–15 % and birds 20–25 % of `AMB_REF` (rms of an idling engine at the mixer), a bird every `every` s (random take of `set`, never twice in a row, ±20 % level, ±6 % pitch), none at night. Takes rms-normalised on load (`normGain`). World bus.
- Pebble rattles (`pebbles`): per grounded tyre on gravel / scree / rock (`PEBBLE_RE`), one short slice per ~`PEBBLE_STEP` m rolled (tread or ground speed), level by speed × load share; global `PEBBLE_COOL`. Never random-timed.
- Audio randomness = `Math.random` in audio.js only (never the sim).

## Horns
- `HORNS[cfg.sound.horn || look.style]` synth voices from the pure `hornGraph(ac, H, dest)` (OfflineAudioContext-testable; `mix`, `rasp`, `wob`, `air`).
- jeep nasal twin, bogger dual-trumpet air horn (E3 165 + G3 196 + reed 166.5; preview `refs/horns/bogger_horn_r13.wav`), buggy buzzy disc 415/440, truggy brassy twin, wedge clean Euro twin. Levels matched within ~2 dB (wedge −3). Held until release.
