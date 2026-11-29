// engine/tuning.js — the ONE tuning object for the drivetrain / gearing / traction spec (Part 1) + sim timing + render scale.
// Pure data (no DOM, no planck): physics.js, vehicle.js, renderer.js, audio.js, hud.js and index.html read it.
// SI units everywhere (m, kg, s, N, rad); km/h only in the human-facing gear table (converted by kmh()).
// Every number here is a starting value to tune (spec: "Off-Road Drivetrain and Suspension Spec", part 1).
export const kmh = v => v / 3.6;

export const TUNING = {
  // -- simulation timing: fixed base step + accumulator, independent of display refresh (60 / 90 / 120 Hz) ----------------
  sim: {
    hz: 120,            // base fixed step (vehicle logic, lanes, winch, logs, ruts, bridges, events)
    substeps: 2,        // planck world solve (tyre contacts + suspension joints + driveline) runs 2 × per base step = 240 Hz
    maxFrameDt: 0.05,   // s: a frame's dt is clamped to this (tab hidden / hitch: the sim slows instead of exploding)
  },

  // -- render scale ----------------------------------------------------------------------------------------------------
  render: {
    PX_PER_M: 40,       // CSS px per metre at zoom 1.0 on the reference view height below (drawing is the only px conversion)
    refViewPx: 332,     // reference CSS view height: 332 / 40 = 8.3 m visible (scaled with the screen so every phone frames alike)
    zoomMin: 0.75,      // camera zoom at zoomAtKmh (1.0 at a standstill): zooms out smoothly with speed to see ahead
    zoomAtKmh: 55,
    zoomTau: 0.6,       // s: zoom follows the (low-passed) speed — no pumping on bumps
    lockKickPx: 2,      // lock engage: camera kick (CSS px) ...
    lockKickS: 0.08,    // ... over this many seconds
    treadBlurW: 15,     // rad/s: tread-blur band drawn over the lugs above this wheel speed (full at treadBlurW + treadBlurSpan)
    treadBlurSpan: 10,
    mudMax: 150,        // live mud particles (clumps / rooster tail) cap — inside the renderer's per-tier FX cap
    mudPerSlip: 8,      // mud spray spawn rate per tyre = mudPerSlip × slip speed (m/s) × mudDepth (surface dig) per second
  },

  // -- gearing: every gear = wheel-torque multiplier (× the truck's own H wheel torque) + a SURFACE-SPEED CAP -------------
  //   vCap     no driven wheel spins faster than vCap / r (per wheel: an unloaded open-diff wheel flares up to it, no further)
  //   ramp     s for the applied throttle to rise 0 -> 1 (release is instant)
  //   brakeG   in-gear engine braking (g of the whole truck's weight, at the wheels) when off the gas / over the cap
  //   ratioOf  rpm mapping borrowed from another gear (R = L's ratio); low gears map redline to vCap (engine pitch per gear)
  gears: {
    'L-': { torque: 5.0, vCapKmh: 7,  ramp: 0.6,  brakeG: 0.25 },
    L:    { torque: 3.0, vCapKmh: 16, ramp: 0.4,  brakeG: 0.18 },
    'L+': { torque: 1.8, vCapKmh: 30, ramp: 0.25, brakeG: 0.10 },
    H:    { torque: 1.0, vCapKmh: 55, ramp: 0.12, brakeG: 0.04 },
    R:    { torque: 3.0, vCapKmh: 10, ramp: 0.4,  brakeG: 0.18, ratioOf: 'L' },
    N:    { torque: 0,   vCapKmh: 0,  ramp: 0.12, brakeG: 0 },
  },
  // H lug penalty: below lugKmh of driven tread speed (engine rpm in H; a truck stuck with its wheels spinning fast is not lugging) the H torque is × lugMul (ramps back to 1 over lugBlendKmh above it: no 2.5× torque step);
  // on a climb steeper than sputterDeg with > sputterGas throttle it also sputters (power × (1 − sputterCut) in ~0.1 s slots)
  lug: { lugKmh: 15, lugMul: 0.4, lugBlendKmh: 2, sputterDeg: 15, sputterGas: 0.5, sputterChance: 0.45, sputterCut: 0.35 },

  // -- shifting (H-gate slots and the legacy controls.range) ---------------------------------------------------------------
  //   L- / L / L+ swap any time, at any speed. H <-> any L: |v| <= hiLoKmh AND gas <= offGas. Into / out of R: |v| <= revKmh.
  //   A request above its gate waits as pendingRange (gate pulses) while |v| <= gate × pendBand; faster = BLOCKED
  //   (event 'shift-blocked', the HUD knob springs back to the engaged slot) — re-request once slow enough.
  shift: { hiLoKmh: 8, offGas: 0.05, revKmh: 3.5, pendBand: 1.5 },

  // -- 4WD (part-time: the centre locks with it — there is no separate centre-lock control) --------------------------------
  //   Off = rear-driven only, fronts free-roll. Toggle any time up to maxKmh, except while a wheel is airborne AND
  //   spinning > airSpin m/s off ground speed (engagement waits). Hard ground: rolling drag × (1 + drag); fuel × fuel;
  //   steering rack slew × rack and a firmer HUD steering feel (+steerLoad): 2WD steers lighter. Traction capacity
  //   (~+40 %) is not a multiplier: it comes from driving the front axle too (tests measure it).
  fourWD: { maxKmh: 72, airSpin: 6, drag: 0.05, fuel: 1.12, rack: 0.85, steerLoad: 0.2 },

  // -- diff lockers (F, R). Open = equal split, torque limited by the weaker side (≈ 2·min C); locked = wL = wR (the grippy
  //   side takes it, ≈ C_near + C_far) — both solved inside the planck velocity solver (DrivelineJoint).
  //   F needs 4WD (undriven axle). Electronic-locker auto-out: above offKmh a requested lock disengages (HUD icon flashes)
  //   and re-engages below onKmh. Hard ground only (not mud / snow): yaw rate × yawF / yawR / yawAll (F+R+4WD) and
  //   rolling drag × (1 + scrub per engaged lock).
  locks: { offKmh: 20, onKmh: 18, yawF: 0.85, yawR: 0.90, yawAll: 0.70, scrub: 0.08 },

  // -- surfaces: soft = no 4WD / locker hard-ground penalties (mud, bog, clay, snow, sand, water) -------------------------
  softSurface: /mud|bog|clay|snow|sand|swamp|silt|water|river|ford/,

  // -- traction / slip (per tyre): Fx = N·μ·f(λ), λ = s / max(|v|, vMin), s = contact-patch slip speed ---------------------
  //   planck friction is Coulomb, so the rising side (λ < peak) is the solver's stick; past the peak μ × f falls (smooth)
  //   to the surface tail at λ >= tailAt. Tail by surface name (rock / mud class regexes), else dirt; level surfaces may
  //   set `tail`. tau = low-pass on the patch slip (no stick/slip chatter).
  slip: { peak: 0.2, tailAt: 0.6, vMin: 2, tau: 0.08, tail: { rock: 0.9, dirt: 0.75, mud: 0.55 },
    rock: /rock|stone|boulder|slab|ledge|granite|concrete/, mud: /mud|bog|clay|swamp|silt|snow/ },

  // -- mud digging: sink += kDig · max(0, s − slip0) · mudDepth · (load share) dt per rut cell under the tyre (physics RUT);
  //   sink lowers the wheel (the rut is a real hole) and rolling resistance × (1 + rrSink · sink / r)
  // kDig 0.1 -> 0.025 + maxRate 0.18 -> 0.3 m/s (2026-11-28): the old 0.18 m/s cap clipped H to ~1.6x L- (spec: ~10x); now ~10x
  dig: { kDig: 0.025, slip0: 0.8, maxRate: 0.3, rrSink: 6 },

  // ======================================== Part 2: terrain / suspension / weight / variance ===============================
  // -- two-lane terrain: each axle has a near (+z) and a far (−z) contact patch on its own lane collider (physics addLane)
  //   laneZ       nominal lane offset (m) the per-level cross-height laneOffset(x) is defined at: level `laneOffset`
  //               [[x, h], ...] (piecewise linear, default 0 = existing levels unchanged) = near-lane height − far-lane height
  //               at z = ±laneZ; applied as a linear cross-slope, held flat past |z| = camberEdge
  //   polygons    rock polygons may set `lane: 'near' | 'far' | 'both'` (default both): only that half's tyres touch them
  terrain: { laneZ: 0.8, camberEdge: 1.9 },

  // -- audio --------------------------------------------------------------------------------------------------------------
  //   gear whine: a straight-cut gear tone ∝ shaft speed, louder in the low gears (gain per gear), off in H / N
  whine: { 'L-': 0.09, L: 0.065, 'L+': 0.04, R: 0.07, H: 0, N: 0, order: 31, maxHz: 2400 },
};

/** Gear config for a committed range + direction (reverse -> 'R', neutral -> 'N'). */
export const gearOf = (range, reverse, neutral) => TUNING.gears[neutral ? 'N' : reverse ? 'R' : range] || TUNING.gears.H;
/** Surface tail of f(λ) for a surface name / def. */
export function slipTail(name, def) {
  const S = TUNING.slip;
  if (def && def.tail != null) return def.tail;
  return S.mud.test(name) ? S.tail.mud : S.rock.test(name) ? S.tail.rock : S.tail.dirt;
}
/** f(λ) / f(peak): 1 up to the peak, smooth fall to the tail at tailAt and beyond. */
export function slipCurve(lam, tail) {
  const S = TUNING.slip;
  if (lam <= S.peak) return 1;
  const k = Math.min(1, (lam - S.peak) / (S.tailAt - S.peak));
  return 1 - (1 - tail) * k * k * (3 - 2 * k);
}
/** Hard ground (4WD / locker penalties apply)? */
export const hardGround = name => !!name && !TUNING.softSurface.test(name);
