# HUD, menu, controls, haptics (`engine/hud.js` + helpers)

## Principles
- ICON-FIRST: the player is a non-reader. Only numbers, names, blurbs/traits and short stuck tips stay text. `engine/icons.js` (`ICONS` 24-grid, `svg(name)`, `paintIcon(ctx, …)` for canvases).
- Samsung dark mode recolours CSS/SVG but not canvas: start-screen metal text, tags, START, emblems are painted (`PAINT`).
- One button family (gold bezel; state = LED/icon/ring colour). Riveted gunmetal + gold tokens (`--metal`, `--metal-hi`, `--edge`, `--bevel`, `--rivets`), icons stroke 2.3 two-tone.
- Per-frame HUD changes are compositor-only transforms on own layers (`will-change`). NO backdrop-filter in play (`--blur: none`; phone stutter). Pause/finish/menu panels keep blur. Wheel: no filter/shadow.
- Toasts never repeat the gauge status; ~30 % smaller at top 12 %.

## API
- `createHud(root, {onRecover (RESET tap = kit), onRestart (RESET hold), onTow (TOW hold), onPlayAgain, onMenu, onPause?, ui?, onUi?, onVolume?, cam?, onCam?, onShift?(tick|drive|key)})` → `{state (+gate, range, reverse, ignition, horn), resetControls(), update(v, redline), toast(text | {icon, badge?, val?, tone?, label?}, ms), hint, glow(ids), haptic(kind, k), showFinish(run) → score, showFailed(run), hideFinish, pause(open?), paused, ui, setSteerMode, recenterTilt, dodge, destroy, setRig, setRunInfo, setKits(left, max), setTow(offered), actions, setLocked, unlock, setDrive, shiftBlocked, lockEngaged, spot}`.
- `scoreRun({time, par, burned, fuel?, tank?, fuelRef?, damage})` → {total /1000 = time 400·(par/time) + fuel 300·(1 − burned/fuelRef) + condition 300, stars ≥ 850 / ≥ 650, legacy}. FINISH stars = three goals (`showFinish({goals: {finish, fuel, par}})`, save.md), filled left to right by COUNT; small ticks under them (flag / pump / clock) show which goals; the score is a record only. `burned` = `vehicle.fuelUsed` (refuels / repair refills never buy points back; dry = 0); `fuelRef` = `LX.fuelRef(level)` (a tank per 245 m, ≥ 1 tank); no `burned` = legacy tank − fuel. Time = `phys.time − vehicle.refuelTime` (refuel stops pause the level timer); par = level `par` or length / 1.2. The finish FUEL tile still shows fuel left.
- `createMenu(root, manifest, initial, onStart, onSelect?, {onMenu, blocked?})` → `{…, stage(), setRigs}`.

## Panels
- FINISH = showroom look: chequered-flag emblem `PAINT.emblem`, trophy = new best, tiles clock/pump/wrench/can, score + stars popping in with a `star` haptic, gold ↻ + ▶▶ next / ☰ levels; `.hud.finished` hides controls.
- FAILED = same panel (`.finished.failed`): facepalm emblem, cause pictogram, PROGRESS tile, gold ↻ RETRY = onPlayAgain, recover pill = `onFailReset`.
- MENU ☰ (Esc; `card.dataset.view`): ▶ resume (✕ on the start screen), LEVELS, STEERING › (btns|wheel|tilt + wheel sensitivity 50–200 % `ui.wheelSens` / tilt range ±12–40°), RESIZE › (wheel/gas/brake 70–140 %), GRAPHICS (AUTO→LOW→MED→HIGH, `ui.gfx`), SOUND › (mute, MASTER/ENGINE/WORLD/INTERFACE `ui.vol*`, vibration off/light/strong `ui.haptics`), CAM (2.5D/2D), SPOTTER, DEBUG. `UI_DEFAULTS`; glue saves `o2d.ui`; `paused` skips tick.
- Tap on the pause backdrop (press + release both outside the card) closes the menu.
- ↻ RESET: tap = field-repair kit with a small count (2 per run; 0 = dimmed, tap does nothing); pulses when both axles are snapped; hold = checkpoint respawn / restart. 🚚 TOW (same size, amber, beside RESET, key T hold) appears only while a next checkpoint exists. Both go through the input action layer (save.md).
- Tutorial glow (`glow(ids)`, level01 only): gold ring until the control is used (`tutUsed`) or 16 s.

## Start screen
- Showroom: riveted MENU pill, chrome+gold title, LEVEL // and VEHICLE // columns, riveted gold START (painted ▶). Fonts `fonts/` Exo 2 italic (OFL).
- Painted column headers (`PAINT.ihead`: icon + joke tag 'PICK YOUR POISON' / 'PICK YOUR SHITBOX', shrunk to fit; font clamp(10px, 2.7vmin, 22px)), difficulty dots (`PAINT.dots`), best = clock + time, SPEC plate (`PAINT.spec`, power/speed/grip/weight 5-notch bars; hidden when < 64 px room).
- Level `rigs` dims disallowed trucks (`.card.off`).

## Steering input
- `state.steer` = clamp(`steerIn[mode]` + right − left), `STEER_MODES` buttons | wheel | tilt. Steering flips CAM to 2.5D (C toggles).
- WHEEL: drag the rim, ±135° = ±1, input 0 on release; the drawn rim follows the real front angle (`v.steer/v.steerMax`).
- TILT (`engine/tilt.js`, pure, test 'tilt'): `devicemotion` (iOS sign auto-detect) else `deviceorientation` → screen axes by `screenAngle` → in-screen roll atan2(−sx, sy). Level screen = straight, NO calibration. 1€ filter → deadzone 2.5° + expo 0.25, lock at `tiltMax` → 30 ms low-pass. Fallback to WHEEL on genuine errors after `TILT_WAIT` 6 s; late data restores TILT. TILT wheel = see-through 0.55 indicator.
- Wheels `engine/wheels.js` (`WHEELS` keyed by `look.style`, `wheelSvg(style, paint, uid?)` → {body, cap, gloss}; baked gradients, no filters). `hud.setRig(cfg)`.

## Horn
- Centre cap in every steer mode = HORN (`state.horn`, `onHorn` → `audio.horn(on)`; key H). WHEEL: `HORN_CAP` 0.34 of radius, never touches steer input.
- A cap touch honks after `HORN_ARM` 40 ms; moving > `HORN_MOVE` 0.12·radius within `HORN_SWIPE` 220 ms = swipe → horn cut silently (`cutHorn`) + rim grab; a cap touch within `HORN_RECENT` 350 ms of releasing the rim = steering; every honk ≥ `HORN_TAP` 90 ms; a 2nd finger while steering honks at once; a honking thumb past `HORN_SLIDE` 0.5 hands over to a rim grab.

## Controls layout
- Left thumb: steering wheel with BRAKE under it (`.left-col`) + round hook WINCH (`--rbtn` 46–64 px; `--padL`).
- Right thumb: H-GATE shifter beside GAS; the KEY / 4WD / locks tray sits right-aligned just left of the shifter. Pedals analog 0..1 vertical slide (bottom `PEDAL_MIN` 0.18 → top 1), `.pedal-fill` = applied value.
- Tray `.hud-zone.bc` (`measure()` right-aligns it to the shifter, shrinking to fit the gap): KEY (ignition switch face with turning key: off 0°, run 60°, crank 90° wiggle; `.off` amber pulse / `.crank` / `.run` green / `.fail` red) → `state.ignition++`; 4WD; ONE AXLE-LOCK button (tap / keys 2 3 cycle open → R → F → F+R; F steps skipped in 2WD, front wheels blink `.nof`; 4WD off releases F).
- AIR button (`.btn.air`, slim like the lock button, last in the tray; key P; action `air`): tap cycles the request road → trail → crawl → road (`state.air`, glue → `controls.air`). Pips = request (3 green = road, 2 / 1 amber = trail / crawl); a small white outlined psi number under the pips (`.air-psi`, no background; the tyre icon sits lower to make room) = the REAL pressure, whole psi, text only when it changes; the drawn tyre squats and bulges with the real pressure (transform); blue chevrons out = letting air out, green chevrons in = compressor; pips blink while the request waits for a stop; red engine badge = air-up needs the engine. `commit` haptic when the pressure is reached. Lockable (`air`). `resetControls()` = road; `setDrive` leaves it (survives respawn / tow).
- H-gate `.shifter.hgate`: `GATE_POS`/`GATE_SEGS`: L+ L L- left column, N mid-rail, H R right column. Drag follows the gate graph, release = nearest slot, tap = jump; slow drags (< `TICK_SPEED` 0.45 px/ms) tick each slot. Knob leans into the drag (`placeKnob`). `.sync` pulse while pending; letters gold = requested, green = engaged.
- Keys: A/D ←/→ steer, S/↓/Space brake, W/↑ gas (held-code sets; Ctrl/Alt/Meta ignored; blur/hidden/pause release), K/I key (hold to crank), P tyre air, 4/L cycle range, Q Z step, V R, N neutral (next level on the finish panel), O spotter, G debug, C cam, H horn. MENU: ←/→ steer mode, T, Enter.
- Control locks (level `controls`): `hud.setLocked(ids)` dims 35 % (`.locked`), taps/keys silently ignored, locked H-gate slots dimmed + unreachable (drag stops short, keys skip them); one locked locker = the button toggles the other only. `hud.unlock(ids)` fades back + one `.unlk` ring pulse.

## Gauges
- 198 px riveted plate at the RIGHT edge: FUEL + DMG vertical bars with icons (`scaleY`, no %), speed 23 px / gear 17 px, rig glyph 72×36. Bars + icons hue green→yellow→red (`hueBar` → `--h`).
- FUEL `.low` < 20 % amber, `.crit` < 10 % red. DMG = `overallDamage(h)` (worst of body/worst shock/axle stress + ¼ the rest; `.crit`, `.hit`).
- `.lamps` battery/oil/check-engine (all lit while cranking, battery+oil on failed start/stall, oil red when boiling, check at body > 0.5 or misfire).
- Engine-catch SWEEP (`sweepT0` 0.9 s: the rpm bar jumps to full in 80 ms, then falls back). `.speed` nowrap tabular, `.w3` for 3 digits (stops the gauge resizing).
- No text status line: warnings on the rig glyph (wheel spin/lock/air, shock dmg, axle stress/snap dashed red, `.rig-eng` warm/hot, `.rig-box` bog/t-hot/x-hot).
- Winch row = hook + load bar + stall mark (rope red when snapped).

## Haptics (`engine/haptics.js`)
- `navigator.vibrate`, Android only (APK: needs the `VIBRATE` permission, added to the manifest in `build-apk.yml`; the WebView drops it silently without, and in Silent ringer mode); crisp 7–16 ms pulses, STRONG doubles; kinds tick/toggle/commit/catch/cough/pop(k)/star/thump(k)/crash(k)/rope/bridge/stall/snap/crashStall with priority + cooldown. NOT on tipping or LEVEL FAILED.
- Steering: WHEEL = tick per `STEER_DETENT` 22° + `steerCenter` + `steerLock`; TILT = notch + lock + `steerResist`; `steerLoad` firms pulses. `tactile` kinds also fire `onTactile` → `audio.steerClick`.
- Glue maps physics events (`HAPTIC`) + `renderer.onKick` trauma ≥ 0.12 → thump. `window.OffroadNativeHaptics` takes every cue.

- DEBUG tile (FPS row + copyable ⧉ LOG) is ON by default while playtesting (`OPTIONS` `on`).

## Future
- Language pack: remind the user at a later dev stage.
