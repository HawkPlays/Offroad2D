# Audio (`engine/audio.js`, imports only tuning.js)

## Files
- `sfx/engine` (engine takes, crank, cooldown; per-truck overrides `sfx/engine/<id>/`), `sfx/vehicle` (gears, suspension, metal, axle, winch), `sfx/terrain` (tyre rolls, mud, water, boulder, pebble rattles), `sfx/ambient` (birds, wind), `sfx/engine/loops` (pre-cut steady engine loops, see Engine loops), `sfx/ui` (fail / finish jingles). `SFX` / `ENGINE_PROFILES` paths are relative to `sfx/`. New mp3 / ogg go into the right subfolder.

## API
- `createAudio({context?})` → `{preload(id, cfg), unlock(), update(v, dt, cfg.engine), setVehicle(id, cfg), reset(), setMuted, setVolumes({master, engine, world, ui}), jingle('fail'|'finish', userMute), stageFade(k), handoff(s), horn(on, cut?), impact(f), shift(kind, e), steerClick, setEngineOpts, samples, voices, destroy}`.
- `preload` runs at page load without a gesture: suspended context + samples + that truck's engine files decoded. `unlock()` on the first gesture (`window.OffroadNativeAudio.createContext()` if present).
- Buses `busEng` / `busWorld` / `busUi` × `vol.master`; impacts go through `g.impBus` (compressor −14 dB, 10:1, 2 ms) into the world bus. Jingles play on their own path behind result panels.
- Showroom: `stageFade(k)` parade gain (floor 0.04); `handoff(1.8)` crossfades old engine loops via a ghost gain.

## Engine
- `ENGINE_PROFILES` + `VEHICLE_PROFILE`: 01 jeep thar_jeep_driving; 02 charger v8 idle + brcuda rev loop; 03 rally = rpm-indexed LOOP BANK from new_rev.mp3; 04 barracuda = ZONE engine; 05 `fango` = rally bank with its own idle (`loops/fango_idle.ogg` from new_idle.ogg) + crank `new_crank_2.ogg`, pitchExp 0.72. JSON `sound {profile}`. `sfx/engine/<id>/engine_*.mp3` overrides, `VOICES[id]`.
- Sections `[file, a, b]` looped in place (`sliceLoop`). Rev rate = idle rate / `revPitch`.
- Loop bank: note F = f_idle·rate·(rpm/idle)^pitchExp picks two entries, equal-power log-pitch crossfade; entries = 3 s `textureLoop`s grain-stitched at load (random phase-aligned grains, avoids audible repeats).
- `profile.roar` [file,a,b] + `roarRate`: held-gas loop, equal-power handoff from idle when gas > .7 & rpm share > .3.
- Pedal intent → smoothed rpm/throttle/load (`RPM_TAU`, `PEAK_HOLD`, steady pedal → `HELD_*` constant roar). `revLoop: false` (V8s) = idle-only `solo`.
- Flare = stab blip (`BLIP_COOL` 0.6 s, `FLARE_FLOOR` 0.55). Pops (new_rev_bf.mp3) on 02–05: lift-off from > 60 % gas at > 40 % rpm band fires 1–3 pops (cooldown 2.4–4 s).
- Zone engine (`profile.zones` [file, f0, rpm-share centre, gain], `zoneRoar` [file, f0, gain], `pitchExp`): pre-cut loops; note = f0 of zone 0 × (sim rpm / idle)^pitchExp (rpm smoothed only `ZONE_TAU` 60 ms: no intent / peak-hold shaping), each loop at note / its f0 (one pitch for all), equal-power crossfade between the two zones around the rpm share, roar layered by gas (`ZONE_ROAR` 0.4 → 0.75, × rpm). Pure maths: exported `zoneMix`.
- Engine loops (`tools/sfx-loops.mjs`, needs ffmpeg): `analyse <file> [len]` ranks steady windows (brightness cv + level sd, f0 by autocorrelation); `build` cuts every `MAP` entry (end moved to the best period match, 60 ms equal-power tail → pre-roll crossfade, ogg) into `sfx/engine/loops/` + `loops.json` (f0, rms). The Truggy takes hold only two notes: idle ~77 Hz and a top ~130 Hz (rev / rev2 = same note, two timbres); no steady mid-rpm slice exists (brcuda_rev 0.1–2.4 s = blips, 3.9–4.5 s = a falling sweep). Better source: steady on-load holds at ~2500 / ~4000 rpm.
- Sim rpm at steady gas is steady (≤ 1.3 % p2p, every rig, L / H, 70 / 100 %; full test `steady gas = steady sim rpm`): any 'rev loop' is in the samples.
- `CRANKS` {start, loop, catch, release} (V8 = `_v2`), `CATCH_XF` 150 ms crank→idle.
- Key-off: run-down (`dieView`: rpm sags to 0.3·idle over 0.75 s). Stall: the engine cuts to silence (`STALL_CUT`), then `engine_sputter.ogg` (`STALL_SPUTTER` slice) and `engine_die.ogg` right after, on the engine bus (`stallShots`; old dip run-down only while those are undecoded). Visual stall cues: smoke stops (engine off), lamps dim to `fx.body.stallLamp`, render-only body lurch (`fx.body.stall*`, createBodyFx `out.lurch`; canvas pitch, GL body mesh). Cooldown clicking + heat-soak clinks after warm shutdown.
- Engine slider 0–150 %: 100 % = engine bus gain 0.5 (old 50 %); saved v1 prefs ×2 (`volEngV`). Gear whine `whine()` (`TUNING.whine` per gear, louder since r16, pitch ∝ rpm; H/N silent). H lug `sputter` = misfire path.

## World sounds
- New mp3s go in `./sfx` (`SFX`, loaded on unlock, `seamlessLoop`); synth fallback if missing.
- Surface loops by `surfaceCat` (stones/gravel/mud/wood, water deep/wet; per-tyre hysteresis `WET_HOLD` 0.6 s). Splash per tyre on entry after `WET_DRY` 1 s dry. Wading loops `LOOP.shallow/deep` (√speed).
- Engine ducking: −`WOOD_DUCK` 45 % on a bridge deck, −`WATER_DUCK` 30 % wading, sum ≤ 50 %.
- Wheel hits → `tyreHit(k, surface)` = thud + material layer (wood, rock, gravel, mud, dirt, metal; gated `HIT_MIN`/`BODY_VN`/`ROCK_VN`, `HIT_COOL`).
- Impacts (`fx.createImpactVoicer`, `TUNING.fx.sound`): RECORDED takes, 5 variants per class (bump metal slam, strap snap, rock boulder + tick), never the same twice in a row, rate ±10 %, ground layer by surface (`fx.matOf`), per-class cooldown 120–150 ms, cluster ducking ×0.5.
- `shifts()` = ONE sound per vehicle state edge (gate engaged = heavy shift, N = light, 4WD/locks = gear_shift_1); HUD slow-drag `shift('tick')` detent ≤ 1 per 60 ms; `shift('blocked')` = grind (no longer triggered by the vehicle).
- `chassisStress()`: susp squeak, metallic groan bottom-out, spring rebound when worn.

## Ambient (`setAmbient(level, atmo)`, index.html at level build; null in the showroom)
- `AMBIENT[scenery.pal]` (forest / alpine / dry / canyon; level `ambient {}` overrides): wind bed 10–15 % and birds 20–25 % of `AMB_REF` (rms of an idling engine at the mixer), a bird every `every` s (random take of `set`, never twice in a row, ±20 % level, ±6 % pitch), none at night. Takes rms-normalised on load (`normGain`). World bus.
- Pebble rattles (`pebbles`): per grounded tyre on gravel / scree / rock (`PEBBLE_RE`), one short slice per ~`PEBBLE_STEP` m rolled (tread or ground speed), level by speed × load share; global `PEBBLE_COOL`. Never random-timed.
- Audio randomness = `Math.random` in audio.js only (never the sim).

## Horns
- `HORNS[cfg.sound.horn || look.style]` synth voices from the pure `hornGraph(ac, H, dest)` (OfflineAudioContext-testable; `mix`, `rasp`, `wob`, `air`).
- jeep nasal twin, bogger dual-trumpet air horn (E3 165 + G3 196 + reed 166.5; preview `refs/horns/bogger_horn_r13.wav`), buggy buzzy disc 415/440, truggy brassy twin, wedge clean Euro twin. Levels matched within ~2 dB (wedge −3). Held until release.
