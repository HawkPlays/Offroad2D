// tests/physics-tests.js — headless physics test-suite (no rendering).
//   Node   : node tests/physics-tests.js            (exit code 1 on any FAIL)
//   Browser: open tests/index.html                  (results printed into the page + console)
const isNode = typeof process !== 'undefined' && !!(process.versions && process.versions.node);
if (isNode) {
  const { register } = await import('node:module');
  register('./https-loader.mjs', import.meta.url);   // lets Node import https://esm.sh modules
}
if (isNode && !process.env.O2D_NAMES && process.argv.slice(2).some(x => /^--jobs(=|$)/.test(x))) await (await import('./run-parallel.js')).main();   // --jobs N: worker processes (exits)
if (isNode && process.env.O2D_HZ) (await import('../engine/tuning.js')).TUNING.sim.hz = +process.env.O2D_HZ;   // dev: coarser / finer base step (the crawl-step experiment, tests.md)
const PHYS = await import('../engine/physics.js');
const { PhysicsWorld, FIXED_DT, MAX_FRAME_DT, RUT, TRAIL, TYRE, TUNING } = PHYS;
const SPS = Math.round(1 / FIXED_DT), F60 = SPS / 60;   // base steps per second; base steps per old 1/60 s step (scripts keyed to 60 Hz)
const TRAILMOD = await import('../engine/trail.js');
const ROUGHM = await import('../engine/rough.js');
const clamp01 = v => Math.max(0, Math.min(1, v));
const { Vehicle, DEFAULT_HARDCORE, SHIFT_SPEED, gearsFor, freeRev, DEFAULT_STEER: DEFAULT_STEER_T } = await import('../engine/vehicle.js');

const RIGM = await import('../engine/rig.js'), { resolveRig } = RIGM;
const RIGD = await import('../tools/rig-derive.mjs');   // step 7: identity -> tuning block + report (docs/rigs.md)
const rigOf = j => (j && j.tuning && j.axles ? resolveRig(j) : j);   // truck JSON: tuning block -> the fields the engine reads
async function loadJSON(rel) {
  const url = new URL(rel, import.meta.url);
  if (isNode) {
    const fs = await import('node:fs/promises');
    return rigOf(JSON.parse(await fs.readFile(url, 'utf8')));
  }
  return rigOf(await (await fetch(url)).json());
}

// ---- tiny harness ------------------------------------------------------------------------------
const results = [];
const out = line => {
  console.log(line);
  if (!isNode) { const el = document.getElementById('out'); if (el) el.textContent += line + '\n'; }
};
const n2 = v => (Number.isFinite(v) ? v.toFixed(2) : String(v));
const n3 = v => (Number.isFinite(v) ? v.toFixed(3) : String(v));

/** A test body calls check(label, condition, detail) any number of times. */
const ONLY = isNode && process.env.O2D_ONLY ? new RegExp(process.env.O2D_ONLY, 'i') : null;   // dev: O2D_ONLY=<regex> runs matching tests only
// CLI: `node tests/physics-tests.js --only water,dev_prep` (or `--only water --only start`): runs tests whose name contains any
// of the words (case-insensitive); combines with O2D_ONLY (both must match)
const ONLY_WORDS = (() => {
  if (!isNode) return null;
  const a = process.argv.slice(2), w = [];
  for (let i = 0; i < a.length; i++) {
    const m = /^--only(?:=(.*))?$/.exec(a[i]);
    if (m) w.push(...String(m[1] ?? a[++i] ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
  }
  return w.length ? w : null;
})();
// tiers (cumulative): lint = no physics, < 30 s | smoke = one short run per system (target < 5 min on the phone) | full = everything (merges).
// `--tier lint|smoke|full` (default full). `--list` prints name / system / tier without running. `--jobs N` = N worker processes (full tier).
const TIERS = ['lint', 'smoke', 'full'];
const SYSTEMS = ['suspension', 'drivetrain', 'braking', 'winch', 'steering', 'edges', 'lanes', 'terrain', 'rough', 'water', 'damage', 'recover', 'determinism',
  'level', 'levelsys', 'content', 'fx', 'render', 'audio', 'ui', 'save', 'actions', 'stars', 'kit', 'softlock'];
const argVal = name => { const a = isNode ? process.argv.slice(2) : []; const i = a.findIndex(x => x === name || x.startsWith(name + '=')); return i < 0 ? null : (a[i].includes('=') ? a[i].split('=')[1] : a[i + 1]); };
const TIER = argVal('--tier') || (isNode && process.env.O2D_TIER) || 'full';
if (!TIERS.includes(TIER)) throw new Error(`--tier ${TIER}: use ${TIERS.join(' | ')}`);
const LIST = isNode && process.argv.includes('--list');
const NAMES = isNode && process.env.O2D_NAMES ? new Set(JSON.parse(process.env.O2D_NAMES)) : null;   // worker mode (--jobs): exact test names to run
const VERBOSE = !isNode || process.argv.includes('--verbose') || !!process.env.O2D_VERBOSE;   // terse by default: check detail only for FAILing tests (or --verbose)
const VEH_ONLY = isNode && process.env.O2D_VEH ? new RegExp(process.env.O2D_VEH, 'i') : null;
const DIAG = isNode && !!process.env.O2D_DIAG;   // dev: per-second crawl-bot trace
const CRAWL_ONLY = isNode && !!process.env.O2D_CRAWL;   // dev: content test runs only the planned crawl bot (results of the other checks meaningless)
const LV_ONLY = isNode && process.env.O2D_LEVELS ? new RegExp(process.env.O2D_LEVELS, 'i') : null;   // dev: content test on matching levels only (run levels in parallel processes)
// ---- hang guard: every PhysicsWorld stops (throws -> the test FAILs with an EXCEPTION, the suite carries on) after
//      SIM_GUARD.maxSteps base steps or SIM_GUARD.wallMs of wall clock since its first step. Default 60 s / O2D_SIMLIMIT + 60 s
//      of sim; the content test raises both per crawl run to (finish - spawn) / 1.2 + 120 s (capGuard; O2D_WALL_CRAWL overrides the wall).
const SIM_GUARD = { wallMs: +(isNode && process.env.O2D_WALL || 60) * 1000, maxSteps: (+(isNode && process.env.O2D_SIMLIMIT || 330) + 60) * TUNING.sim.hz };
const WALL_CRAWL = +(isNode && process.env.O2D_WALL_CRAWL || 600) * 1000;   // used only when O2D_WALL_CRAWL is set
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
{
  const step0 = PhysicsWorld.prototype.stepFixed;
  PhysicsWorld.prototype.stepFixed = function () {
    if (this._gN == null) { this._gN = 0; this._gT0 = now(); }
    if (++this._gN > SIM_GUARD.maxSteps) throw new Error(`hang guard: world ran ${this._gN - 1} steps (max ${SIM_GUARD.maxSteps})`);
    if ((this._gN & 255) === 0 && now() - this._gT0 > SIM_GUARD.wallMs) throw new Error(`hang guard: world ran ${((now() - this._gT0) / 1000).toFixed(0)} s wall (max ${SIM_GUARD.wallMs / 1000} s)`);
    return step0.call(this);
  };
}
/** A drivetrain test that measures gas-off engine braking / coasting ON THE FLAT: the flat brake hold (TUNING.hold.flatDeg) is off for it. */
function testNoFlatHold(name, tag, fn) {
  test(name, tag, (...a) => { const d = TUNING.hold.flatDeg; TUNING.hold.flatDeg = -1; try { return fn(...a); } finally { TUNING.hold.flatDeg = d; } });
}
// Expected failures: { test: name prefix, check: label regex (omit = every check of the test), reason }. A listed failure is reported
// XFAIL (not counted as FAIL); a listed check that passes prints "XPASS" (remove the entry). Keep in sync with docs/tests.md.
const EXPECTED_FAIL = [
  { test: 'lint: manifest mirror', check: /level01.*faces/, reason: 'old level01 has 2 winch walls; clears with the new 900 m level01' },
  { test: 'lip at an angle', reason: 'crawler05 15 / 22 deg jolt; pre-existing, not investigated' },
  { test: 'part 2 weight transfer', reason: 'L- lift-off dip < L; revisit at tyre air / rig identity' },
];
function test(name, tag, fn) {
  const [sys, tier] = tag;
  if (!SYSTEMS.includes(sys) || !TIERS.includes(tier)) throw new Error(`test "${name}": bad tag [${tag}] (system ${SYSTEMS.join(' ')}; tier ${TIERS.join(' ')})`);
  if (LIST) { out(`${tier.padEnd(5)} ${sys.padEnd(11)} ${name}`); return; }
  if (TIERS.indexOf(tier) > TIERS.indexOf(TIER)) return;
  if (NAMES && !NAMES.has(name)) return;
  if (ONLY && !ONLY.test(name)) return;
  if (ONLY_WORDS && !ONLY_WORDS.some(w => name.toLowerCase().includes(w))) return;
  SIM_GUARD.wallMs = +(isNode && process.env.O2D_WALL || 60) * 1000;   // per-test default (content raises it)
  SIM_GUARD.maxSteps = (+(isNode && process.env.O2D_SIMLIMIT || 330) + 60) * TUNING.sim.hz;
  const t0 = now(), checks = [];
  const check = (label, ok, detail = '') => checks.push({ label, ok: !!ok, detail });
  check.report = (label, detail = '') => checks.push({ label, ok: true, info: true, detail });   // report-only: never fails
  let error = null;
  try { fn(check); } catch (e) { error = e; }
  const xf = EXPECTED_FAIL.filter(e => name.startsWith(e.test));
  const isX = c => !c.info && xf.some(e => !e.check || e.check.test(c.label));
  const real = checks.filter(c => !c.info && !isX(c) && !c.ok).length;
  const ok = !error && checks.some(c => !c.info) && real === 0;
  const xfailed = checks.filter(c => isX(c) && !c.ok).length, xpassed = checks.filter(c => isX(c) && c.ok).length;
  const xfail = ok && xfailed > 0;
  const secs = (now() - t0) / 1000;
  results.push({ name, ok, secs, xfail });
  out(`${xfail ? 'XFAIL' : ok ? 'PASS' : 'FAIL'}  ${name}  [${secs.toFixed(1)}s]`);
  if (xfail) out(`      expected fail: ${xf.map(e => e.reason).join('; ')}`);
  if (ok && xpassed && !xfailed) out(`      XPASS: expected-fail entry now passes, remove it from EXPECTED_FAIL`);
  if (ok && !VERBOSE) return;
  for (const c of checks) if (VERBOSE || !c.ok || c.info) out(`      ${c.info ? 'info' : c.ok ? 'ok  ' : isX(c) ? 'XF  ' : 'FAIL'} ${c.label}${c.detail ? '  [' + c.detail + ']' : ''}`);
  if (error) out(`      EXCEPTION ${error && error.stack ? error.stack : error}`);
}

// ---- scenario helpers --------------------------------------------------------------------------
const CFG = await loadJSON('../vehicles/crawler01.json');
// mechanism tests (shift gates, weight transfer, lateral...) pin the STOCK gear table: they run crawler01 without its per-truck drivetrain.ranges
// stock fixture: no range multipliers, no tip-in lag (that has its own test: 'engine inertia'), so gear ramps / digging are measured bare
const CFG_STOCK = { ...CFG, engine: { ...CFG.engine, tipIn: 0 }, drivetrain: { ...CFG.drivetrain, ranges: undefined, caps: undefined } };   // the stock gear table (no per-rig Low caps)
const LEVELS_P2 = {};   // Part 2 tests read the shipped levels (content.json order: no hard-coded ids)
for (const l of (await loadJSON('../content.json')).levels) LEVELS_P2[l.id] = await loadJSON('../' + l.file);
const clone = o => JSON.parse(JSON.stringify(o));
const SLOPE_X0 = 10;

const flat = (surface = 'rock', extra = {}) => ({ ground: [{ surface, points: [[-200, 0], [400, 0]] }], ...extra });
/** Flat ground up to x = SLOPE_X0, then a constant incline. */
function slope(deg, surface = 'rock', extra = {}) {
  const t = Math.tan(deg * Math.PI / 180);
  return { ground: [{ surface, points: [[-200, 0], [SLOPE_X0, 0], [SLOPE_X0 + 300, 300 * t]] }], ...extra };
}
const onSlope = (deg, x) => ({ x, y: (x - SLOPE_X0) * Math.tan(deg * Math.PI / 180), angle: deg * Math.PI / 180 });

function make(level, spawn = { x: 0, y: 0 }, cfg = CFG_STOCK) {
  const phys = new PhysicsWorld(level);
  const car = new Vehicle(phys, cfg, spawn);
  car.startEngine();                                   // spawns are engine-off (key ignition); scenarios start running
  return { phys, car };
}
/** Step 7 (model 7 rigs): gas-off descent speed (km/h) the engine holds in a Low gear = where its crank drag x the gear's ONE ratio
 *  (x TUNING.flywheel.drag, closed throttle) carries the slope pull, never under the idle speed. Physics from the rig data. */
const isM7 = cfg => (cfg.model | 0) >= 7;
function descentKmh(cfg, g, deg) {
  const e = cfg.engine, c = resolveRig(cfg), cap = gearsFor(c.drivetrain)[g].vCapKmh, R = c.wheels.radius, ratio = e.redlineRpm * Math.PI / 30 * R / (cap / 3.6);
  const M = c.chassis.mass + 2 * (c.axles[0].suspension.unsprungMass + c.axles[1].suspension.unsprungMass), pull = M * 9.81 * Math.sin(deg * Math.PI / 180) * R / ratio;
  const rpm = Math.max(e.idleRpm, (pull / TUNING.flywheel.drag - (e.friction ?? 25)) / (e.compression ?? 50) * e.redlineRpm);
  return rpm / e.redlineRpm * cap;
}
/** Model 7: Low-gear wheel torque per H wheel torque = ratio(gear) x lowEfficiency / ratio(H) (one ratio per gear). */
function lowMult7(cfg, g) {
  const c = resolveRig(cfg), e = c.engine, R = c.wheels.radius, w = e.redlineRpm * Math.PI / 30, G = gearsFor(c.drivetrain);
  return w * R / (G[g].vCapKmh / 3.6) * (c.drivetrain.lowEfficiency ?? TUNING.rig7.effLow) / Math.max(c.drivetrain.highRatio, w * R / (G.H.vCapKmh / 3.6));
}
/** Model 7: deceleration (m/s²) the engine gives the rig right after lifting off at `rpm` in a Low gear: crank drag x ratio over
 *  the engine's inertia at the wheels + the rig's own. (Builds over ~0.25 s as the nose dives; a short window reads 55-100 % of it.) */
function liftDecel7(cfg, g, rpm) {
  const c = resolveRig(cfg), e = c.engine, R = c.wheels.radius, ratio = e.redlineRpm * Math.PI / 30 * R / (gearsFor(c.drivetrain)[g].vCapKmh / 3.6);
  const M = c.chassis.mass + 2 * (c.axles[0].suspension.unsprungMass + c.axles[1].suspension.unsprungMass);
  return TUNING.flywheel.drag * ((e.friction ?? 25) + (e.compression ?? 50) * rpm / e.redlineRpm) * ratio * R / (e.inertia * ratio * ratio + M * R * R + 4 * c.wheels.inertia);
}
/** Shift like a driver: off the gas for the shift itself (TUNING.shift: H <-> L needs the gas off), so a scenario that sets
 *  range + throttle together starts in that range when stopped. Speed gates still apply (moving = pendingRange). */
function shiftTo(car, range) { const t = car.controls.throttle; car.controls.range = range; car._shift(0); car.controls.throttle = t; }
/** Step `seconds` of fixed steps; each(stepIndex) is called after every step (return false to stop early). */
function run(phys, seconds, each) {
  const n = Math.round(seconds / FIXED_DT);
  for (let i = 0; i < n; i++) { phys.stepFixed(); if (each && each(i) === false) return; }
}
const allFinite = s => [s.x, s.y, s.angle, s.vx, s.vy, s.rpm, ...s.wheels.flatMap(w => [w.x, w.y, w.omega])].every(Number.isFinite);
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

// ---- 1. suspension compression / rebound -------------------------------------------------------
test('suspension: static sag, compression, damped rebound', ['suspension', 'smoke'], check => {
  const { phys, car } = make(flat());
  run(phys, 3);
  const s0 = car.getState();
  const g = 9.81, c = CFG.chassis, xf = CFG.axles[0].mount[0], xr = CFG.axles[1].mount[0];
  const loads = [c.mass * g * (c.com[0] - xr) / (xf - xr) / 2, c.mass * g * (xf - c.com[0]) / (xf - xr) / 2];
  const stat = s0.wheels.map(w => w.travel);
  // Part 2 spring law (TUNING.suspension): F(x) = F0 + k0 (x + prog x³/3T²), preload F0 derived so the static load sits at `sag`
  const SU = TUNING.suspension;
  s0.wheels.forEach((w, i) => {
    const I = car.axleInfo[w.axle], T = I.travel, x = w.travel, F = I.F0 + I.k0 * (x + I.prog / 3 * x * x * x / (T * T));   // step 7: the rig's own block (sag, progression), not the baseline recipe
    check(`${w.name} static sag = TUNING sag (spring law F(x) carries the corner load)`, Math.abs(w.compression - I.cStatic / T) < 0.01 && Math.abs(F - loads[w.axle]) < 0.02 * loads[w.axle],
      `travel ${n3(x)} m = ${n2(w.compression * 100)}% of travel, F ${F.toFixed(0)} N vs load ${loads[w.axle].toFixed(0)} N`);
  });
  check('wheel loads sum to vehicle weight', Math.abs(s0.wheels.reduce((a, w) => a + w.load, 0) - car.mass * g) < 300,
    `sum ${s0.wheels.reduce((a, w) => a + w.load, 0).toFixed(0)} N vs ${(car.mass * g).toFixed(0)} N`);
  // shove the body down: suspension must compress, then rebound and settle back
  car.chassis.setLinearVelocity({ x: 0, y: -1.6 });
  let maxC = [0, 0, 0, 0], minAfter = [9, 9, 9, 9], peaked = false;
  run(phys, 3, i => {
    const s = car.getState();
    s.wheels.forEach((w, k) => {
      if (w.travel > maxC[k]) maxC[k] = w.travel;
      if (i > 30 * F60 && w.travel < minAfter[k]) minAfter[k] = w.travel;
    });
  });
  const s1 = car.getState();
  s1.wheels.forEach((w, k) => {
    check(`${w.name} compresses under load`, maxC[k] > stat[k] + 0.05, `peak ${n3(maxC[k])} m vs static ${n3(stat[k])} m`);
    check(`${w.name} rebound is damped (overshoot < 6 cm)`, minAfter[k] > stat[k] - 0.06, `min after peak ${n3(minAfter[k])} m`);
    check(`${w.name} returns to static height`, Math.abs(w.travel - stat[k]) < 0.006, `final ${n3(w.travel)} m`);
  });
});

// ---- 2. landing stability ----------------------------------------------------------------------
test('landing: 1.6 m drop settles upright, bump stops hold', ['suspension', 'full'], check => {
  const { phys, car } = make(flat(), { x: 0, y: 1.6 });
  let maxComp = 0, minY = 9, maxAng = 0, finite = true, maxLoad = 0;
  run(phys, 5, () => {
    const s = car.getState();
    finite = finite && allFinite(s);
    for (const w of s.wheels) { maxComp = Math.max(maxComp, w.compression); maxLoad = Math.max(maxLoad, w.load); }
    minY = Math.min(minY, s.y); maxAng = Math.max(maxAng, Math.abs(s.angle));
  });
  const s = car.getState();
  check('state stays finite', finite);
  check('suspension uses most of its travel on impact', maxComp > 0.75, `peak ${n2(maxComp * 100)}%`);
  check('bump stops limit travel', maxComp < 1.06, `peak ${n2(maxComp * 100)}% of travel`);
  check('pitch stays controlled', maxAng < 0.3, `max |pitch| ${n3(maxAng)} rad`);
  check('comes to rest upright', Math.abs(s.angle) < 0.03 && Math.hypot(s.vx, s.vy) < 0.05,
    `pitch ${n3(s.angle)} rad, speed ${n3(Math.hypot(s.vx, s.vy))} m/s`);
  check('all four wheels grounded at rest', s.wheels.every(w => w.grounded));
  check('chassis never sank into the ground', minY > 0.35, `min chassis y ${n3(minY)} m`);
});

// ---- 3. tyre grip vs mud wheelspin -------------------------------------------------------------
test('traction: rock grips, mud spins', ['terrain', 'smoke'], check => {
  const drive = surface => {
    const { phys, car } = make(flat(surface));
    run(phys, 1.5);
    const x0 = car.getState().x;
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'L+' });
    const slips = [];
    run(phys, 1, () => slips.push(mean(car.getState().wheels.map(w => w.slip))));   // 1 s: L+ tops out at its 15 km/h cap
    const s = car.getState();
    return { dist: s.x - x0, slip: mean(slips), speed: s.speed, rpm: s.rpm, bite: Math.min(...s.wheels.map(w => w.bite)) };
  };
  const rock = drive('rock'), mud = drive('mud'), dirt = drive('dirt');
  // tyre bite (TUNING.slip): a hooked tyre keeps its static bite (>= the peak); spinning at full slip it falls to the tyre's spin floor
  const ice = drive('ice'), FL = TUNING.tyre.spinFloor, FM = TUNING.surfaces.mud.spinFloor;
  check('bite: hooked rock = static (>= 1), spinning ice -> the tyre spin floor (0.70), spinning mud -> the mud floor (0.55)', rock.bite >= 1 && Math.abs(ice.bite - FL) < 0.03 && FM === 0.55 && Math.abs(mud.bite - FM) < 0.03,
    `rock ${n3(rock.bite)} ice ${n3(ice.bite)} mud ${n3(mud.bite)}`);
  /* step 7 re-base (was > 2.5 m): the engine's inertia is on the shaft now (72 % of what L+ has to spin up, rig 28 %), so the first second is 0.62 g instead of grip-limited; it still reaches the cap inside the second */
  check('rock: launches hard', rock.dist > 2.0 && rock.speed > 0.93 * 15 / 3.6, `${n2(rock.dist)} m in 1 s, v=${n2(rock.speed)} m/s`);
  // Low ranges redline AT their cap (drivetrain.md): full gas runs the engine to the limiter at 15 km/h, past its torque peak,
  // and the L+ ratio reflects twice the engine inertia it did with redline at 30 km/h -- an L+ launch on dirt grips like rock
  // (creep slip only); a loose surface still spins: mud >= 1.5x dirt, its tyres at the cap (limiter) while the truck lags
  check('wheelspin: dirt grips like rock in L+ (no more than rock creep), mud >= 1.5x dirt', dirt.slip <= rock.slip * 1.2 && dirt.slip * 1.5 <= mud.slip, `rock ${n2(rock.slip)} dirt ${n2(dirt.slip)} mud ${n2(mud.slip)} m/s`);
  const capL = TUNING.gears['L+'].vCapKmh / 3.6;
  check('mud: wheels spin up to the L+ cap (rev limiter) while the truck lags below half of it', mud.rpm >= 0.97 * CFG.engine.redlineRpm && mud.speed < 0.5 * capL,
    `mean slip ${n2(mud.slip)} m/s, rpm ${mud.rpm.toFixed(0)}, truck ${n2(mud.speed)} m/s (cap ${n2(capL)})`);
  check('mud: much slower progress', mud.dist < 0.6 * rock.dist && mud.dist > 0.2, `${n2(mud.dist)} m vs rock ${n2(rock.dist)} m`);
});

// ---- 4. 2WD vs 4WD -----------------------------------------------------------------------------
test('transfer case: 4WD climbs a slippery 20° slope (feathered L-), 2WD (rear) cannot', ['drivetrain', 'full'], check => {
  const climb = fourWD => {   // slip curve: full gas spins any gear out on mu 0.5 -> a careful 25 % in L- (torque under the 4WD grip limit)
    const { phys, car } = make(slope(20, 'slick', { surfaces: { slick: { mu: 0.5, rr: 0.01 } } }), onSlope(20, 30));
    car.controls.brake = 1;
    run(phys, 1.5);
    const x0 = car.getState().x;
    shiftTo(car, 'L-'); Object.assign(car.controls, { brake: 0, throttle: 0.25, fourWD, range: 'L-' });
    const front = [], rear = [], fslip = [], rslip = [];
    run(phys, 6, () => {
      const w = car.getState().wheels;
      front.push(w[0].driveTorque + w[1].driveTorque); rear.push(w[2].driveTorque + w[3].driveTorque);
      fslip.push((w[0].slip + w[1].slip) / 2); rslip.push((w[2].slip + w[3].slip) / 2);
    });
    return { dx: car.getState().x - x0, front: mean(front), rear: mean(rear), fslip: mean(fslip), rslip: mean(rslip), hold: x0 };
  };
  const two = climb(false), four = climb(true);
  check('brakes hold the vehicle on the slope first', Math.abs(two.hold - four.hold) < 0.05 && two.hold > 29, `x=${n2(two.hold)}`);
  check('4WD: climbs', four.dx > 3, `dx ${n2(four.dx)} m`);
  check('4WD: front axle receives drive torque', four.front > 500, `front ${four.front.toFixed(0)} N·m, rear ${four.rear.toFixed(0)} N·m`);
  check('2WD: no drive torque on front axle', Math.abs(two.front) < 5, `front ${two.front.toFixed(0)} N·m, rear ${two.rear.toFixed(0)} N·m`);
  check('2WD: rear wheels spin, vehicle does not climb', two.rslip > 1 && two.dx < 0.5, `rear slip ${n2(two.rslip)} m/s, dx ${n2(two.dx)} m`);
  check('4WD beats 2WD', four.dx > two.dx + 3, `4WD ${n2(four.dx)} m vs 2WD ${n2(two.dx)} m`);
});

// ---- 5. open vs locked differentials -----------------------------------------------------------
test('differentials: open diff stalls on split-mu, lockers transfer torque to the gripping side', ['drivetrain', 'full'], check => {
  // Left wheels on ice, right wheels on rock, 10° climb.
  const climb = (lockF, lockR) => {
    const { phys, car } = make(slope(10, 'rock', { zones: [{ surface: 'ice', side: 'L' }] }), onSlope(10, 30));
    car.controls.brake = 1;
    run(phys, 1.5);
    const x0 = car.getState().x;
    shiftTo(car, 'L'); Object.assign(car.controls, { brake: 0, throttle: 1, fourWD: true, range: 'L', lockF, lockR });   // L: cap 16 km/h, under the 20 km/h locker auto-out
    const tL = [], tR = [], dW = [], sL = [], sR = [];
    run(phys, 4, () => {
      const w = car.getState().wheels;
      tL.push(w[0].driveTorque + w[2].driveTorque); tR.push(w[1].driveTorque + w[3].driveTorque);
      dW.push(Math.abs(w[2].omega - w[3].omega)); sL.push(w[2].slip); sR.push(w[3].slip);
    });
    const s = car.getState();
    return { dx: s.x - x0, tL: mean(tL), tR: mean(tR), dW: mean(dW), sL: mean(sL), sR: mean(sR), surfL: s.wheels[2].surface, surfR: s.wheels[3].surface };
  };
  const open = climb(false, false), locked = climb(true, true), rearOnly = climb(false, true);
  check('split-mu zone applies per side', open.surfL === 'ice' && open.surfR === 'rock', `L on ${open.surfL}, R on ${open.surfR}`);
  check('open: both sides get (nearly) equal torque', Math.abs(open.tL - open.tR) < 0.12 * Math.max(Math.abs(open.tL), Math.abs(open.tR), 1),
    `L ${open.tL.toFixed(0)} N·m, R ${open.tR.toFixed(0)} N·m`);
  check('open: ice-side wheel spins away the drive', open.sL > 2 && open.dW > 3, `L slip ${n2(open.sL)} m/s, |wL-wR| ${n2(open.dW)} rad/s`);
  check('open: vehicle fails to climb', open.dx < 0.5, `dx ${n2(open.dx)} m`);
  check('locked: wheel speeds equal across the axle', locked.dW < 0.05, `|wL-wR| ${n3(locked.dW)} rad/s`);
  check('locked: torque goes to the gripping side', locked.tR > 4 * Math.max(locked.tL, 1), `L ${locked.tL.toFixed(0)} N·m, R ${locked.tR.toFixed(0)} N·m`);
  check('locked: vehicle climbs', locked.dx > 4, `dx ${n2(locked.dx)} m`);
  check('R-Lock alone also climbs (rear axle delivers)', rearOnly.dx > 2 && rearOnly.dx <= locked.dx + 0.3, `dx ${n2(rearOnly.dx)} m`);
});

// ---- 6. winch ----------------------------------------------------------------------------------
test('winch: range limit, pull, tension limit, breakage', ['winch', 'smoke'], check => {
  const deg = 28, lvl = () => slope(deg, 'slick', { surfaces: { slick: { mu: 0.35, rr: 0.02 } } });
  const anchorAt = x => ({ x, y: (x - SLOPE_X0) * Math.tan(deg * Math.PI / 180) + 0.6 });
  // (a) cannot climb without the winch
  {
    const { phys, car } = make(lvl(), onSlope(deg, 30));
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 1, fourWD: true, lockF: true, lockR: true, range: 'L+' });
    run(phys, 4);
    check('control: slope is unclimbable under engine power', car.getState().x < 30.3, `x ${n2(car.getState().x)} (start 30)`);
  }
  // (b) range limit + pull
  {
    const { phys, car } = make(lvl(), onSlope(deg, 30));
    check('anchor beyond max rope length is refused', car.winch.attach(anchorAt(60)) === false && !car.winch.attached,
      `maxLength ${car.winch.maxLength} m`);
    const ok = car.winch.attach(anchorAt(43));
    check('anchor in range attaches', ok && car.winch.attached, `rope ${n2(car.winch.length)} m`);
    const len0 = car.winch.length;
    run(phys, 2);                                   // rope must hold the vehicle on the slope
    const hold = { x: car.getState().x, speed: car.getState().speed, tension: car.winch.tension };
    const m = car.winch.mountWorld(), a = car.winch.anchorWorld();
    check('rope holds the vehicle (no reeling)', Math.abs(hold.speed) < 0.05 && Math.hypot(a.x - m.x, a.y - m.y) < len0 + 0.15,
      `speed ${n3(hold.speed)} m/s, span ${n2(Math.hypot(a.x - m.x, a.y - m.y))} m / rope ${n2(len0)} m, tension ${(hold.tension / 1000).toFixed(1)} kN`);
    car.controls.winch = 1;
    let maxT = 0;
    run(phys, 8, () => { maxT = Math.max(maxT, car.winch.tension); });
    const s = car.getState();
    const want = 0.55 * car.winch.reelSpeed * 8;    // ~55 % of the free reel speed under this load
    check('reeling in drags the vehicle up the slope', s.x - hold.x > want, `dx ${n2(s.x - hold.x)} m in 8 s (want > ${n2(want)})`);
    check('rope shortened', car.winch.length < len0 - want, `${n2(len0)} m -> ${n2(car.winch.length)} m`);
    check('tension stays under the motor stall limit, rope intact', maxT < car.winch.maxPull && maxT > 5000 && !car.winch.broken,
      `peak ${(maxT / 1000).toFixed(1)} kN (stall ${car.winch.maxPull / 1000} kN, break ${car.winch.breakTension / 1000} kN)`);
    car.controls.winch = 0; run(phys, 0.2);
    car.controls.winch = 1; run(phys, 0.1); car.controls.winch = 0; run(phys, 0.1);
    check('short tap releases the rope', !car.winch.attached);
  }
  // (c) shock load snaps the rope
  {
    const { phys, car } = make(flat('rock', { anchors: [{ x: 9, y: 0.8 }] }));
    run(phys, 1);
    car.controls.winch = 1; run(phys, 0.05); car.controls.winch = 0;
    check('button attaches to nearest level anchor', car.winch.attached, `rope ${n2(car.winch.length)} m`);
    car.winch.length += 2.0;                          // slack
    shiftTo(car, 'L+'); Object.assign(car.controls, { reverse: true, throttle: 1, fourWD: true, range: 'L+' }); // back away hard
    let peak = 0;
    run(phys, 3, () => { peak = Math.max(peak, car.winch.tension); });
    const ev = phys.events.find(e => e.type === 'winch-break');
    check('rope breaks when tension exceeds the limit', car.winch.broken && !car.winch.attached && !!ev,
      ev ? `snapped at ${(ev.tension / 1000).toFixed(1)} kN (limit ${car.winch.breakTension / 1000} kN)` : `peak ${(peak / 1000).toFixed(1)} kN`);
    const x1 = car.getState().x;
    run(phys, 1);
    check('vehicle is free after the break', car.getState().x < x1 - 1, `x ${n2(x1)} -> ${n2(car.getState().x)}`);
  }
});

// ---- 6b. crashes stall the engine; ramps / landings never do; reverse gear is slow ------------------------------
test('crash stall + reverse: head-on into a wall stalls, a ramp at speed does not; reverse tops out slow', ['drivetrain', 'full'], check => {
  const drive = (pts, secs) => {
    const { phys, car } = make({ ground: [{ surface: 'rock', points: pts }] }, { x: 0, y: 0 });
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    let stall = null, vmax = 0;
    run(phys, secs, () => { vmax = Math.max(vmax, car.getState().speed); for (const e of phys.events) if (e.type === 'stall') stall = stall || e; phys.events.length = 0; });
    return { stall, vmax, s: car.getState() };
  };
  const wall = drive([[-50, 0], [14, 0], [14, 1.6], [40, 1.6]], 6);
  check('full gas into a 1.6 m wall: crash stalls the engine (cause impact)', wall.stall && wall.stall.cause === 'impact' && !wall.s.engineOn,
    `stall ${wall.stall ? wall.stall.cause : 'none'}, hit at up to ${n2(wall.vmax * 3.6)} km/h`);
  const ramp = drive([[-50, 0], [14, 0], [22, 2.9], [60, 2.9]], 7);
  check('full gas up a 20° ramp: no stall', !ramp.stall && ramp.s.engineOn && ramp.s.x > 22, `x ${n2(ramp.s.x)} m, ${ramp.stall ? 'stalled ' + ramp.stall.cause : 'running'}`);
  const { phys, car } = make(flat(), { x: 0, y: 0 });
  shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H', reverse: true });
  run(phys, 8);
  const v = Math.abs(car.getState().speed) * 3.6;
  check('reverse in H tops out <= 12 km/h', v > 6 && v <= 12, `${n2(v)} km/h`);
});

// ---- 6c. H-gate shifter (controls.gate: H L+ L L- N R) --------------------------------------------
test('H-gate: N instant; L-/L/L+ any time; H<->L <= 8 km/h off the gas; R near-stop; a request above its gate pends (never refused) and commits once slow', ['drivetrain', 'smoke'], check => {
  const { phys, car } = make(flat(), { x: 0, y: 0 });
  const c = car.controls, st = () => car.getState(), kmh = () => st().speed * 3.6;
  const blocked = () => phys.events.filter(e => e.type === 'shift-blocked').length;
  Object.assign(c, { gate: 'H', fourWD: true, throttle: 1 });
  run(phys, 4);
  const v0 = st().speed;
  c.gate = 'N'; run(phys, 1 / 30);
  check('into N while moving: immediate', st().gear === 'N' && !st().pendingRange, `gear ${st().gear}, pending ${st().pendingRange}`);
  run(phys, 1.5);
  const sN = st();
  check('N: no drive (coasts, no engine braking) and the engine free-revs', sN.speed > 0.6 * v0 && sN.speed < v0 + 0.05 && sN.rpm > 0.6 * CFG.engine.redlineRpm,
    `v ${n2(v0)} -> ${n2(sN.speed)} m/s, rpm ${n2(sN.rpm)}`);
  const b0 = blocked(), k0 = kmh();
  c.gate = 'R'; run(phys, 1 / 30);
  check('R requested at speed: PENDING (no shift-blocked event, stays in N)', blocked() === b0 && st().gear === 'N' && st().pendingRange === 'R', `${n2(k0)} km/h, gear ${st().gear}, pending ${st().pendingRange}`);
  c.throttle = 0; c.brake = 1; let kR = null;
  run(phys, 5, () => { if (st().gear === 'R') { kR = kmh(); return false; } });
  check('pending R commits by itself once <= 3.5 km/h (L ratio)', st().gear === 'R' && st().range === 'L' && !st().pendingRange && kR !== null && Math.abs(kR) <= 3.55,
    `committed at ${kR === null ? '-' : n2(kR)} km/h, gear ${st().gear}, range ${st().range}`);
  run(phys, 2);
  c.brake = 0; c.throttle = 1; run(phys, 4);
  const vr = kmh();
  check('R drives backward, capped ~10 km/h', vr < -8 && vr > -11, `${n2(vr)} km/h`);
  c.gate = 'H'; run(phys, 1 / 30);
  check('H while reversing at 10 km/h: pending, still R', st().gear === 'R' && st().pendingRange === 'H', `gear ${st().gear}, pending ${st().pendingRange}`);
  c.throttle = 0; c.brake = 0.3;
  run(phys, 6, () => { if (st().gear === 'H') return false; });
  check('pending H commits at the near-stop', st().gear === 'H' && !st().pendingRange && Math.abs(kmh()) <= 3.6, `committed at ${n2(kmh())} km/h, gear ${st().gear}`);
  // low gears swap at any speed
  c.brake = 1; run(phys, 3); c.brake = 0;
  c.gate = 'L'; run(phys, 1 / 60); c.throttle = 1; run(phys, 4);
  const kL = kmh();
  c.gate = 'L-'; run(phys, 1 / 60);
  const g1 = st().gear;
  c.gate = 'L+'; run(phys, 1 / 60);
  check('L -> L- -> L+ at ~10 km/h (its cap, above the 8 km/h H gate): each instant', kL > 9 && g1 === 'L-' && st().gear === 'L+' && !st().pendingRange, `${n2(kL)} km/h: ${g1} then ${st().gear}`);
  // H <-> L: <= 8 km/h AND off the gas
  run(phys, 4);
  c.gate = 'H'; run(phys, 1 / 60);
  const k30 = kmh();   // L+ cap 15 km/h
  check('L+ -> H at ~15 km/h (its cap): pending (not refused), still L+', st().gear === 'L+' && st().pendingRange === 'H' && k30 > 12 && blocked() === b0, `${n2(k30)} km/h, gear ${st().gear}, pending ${st().pendingRange}`);
  c.throttle = 0; c.brake = 0.6; let k8 = null;
  run(phys, 8, () => { if (st().gear === 'H') { k8 = kmh(); return false; } });
  check('pending H from 30 km/h engages by itself at <= 8 km/h off the gas', st().gear === 'H' && !st().pendingRange && k8 !== null && k8 <= 8.05, `committed at ${k8 === null ? '-' : n2(k8)} km/h`);
  c.gate = 'L+'; run(phys, 1 / 30); c.brake = 1; run(phys, 2); c.brake = 0;   // back to L+ at a stop
  c.throttle = 0.15; run(phys, 4, () => { if (kmh() > 6) return false; }); c.throttle = 0;
  c.brake = 0; c.throttle = 0.15; c.gate = 'H'; run(phys, 0.15);   // gentle gas: with Part 1 torque L+ gains > 4 km/h in 0.3 s at full-ish gas and leaves the pend band
  check('L+ -> H at < 8 km/h with gas on: pending (gate pulses)', st().gear === 'L+' && st().pendingRange === 'H', `${n2(kmh())} km/h, gear ${st().gear}, pending ${st().pendingRange}`);
  c.throttle = 0; let kc = null;
  run(phys, 3, () => { if (st().gear === 'H') { kc = kmh(); return false; } });
  check('gas lifted: H commits once at <= 8 km/h', st().gear === 'H' && !st().pendingRange && kc !== null && kc <= 8.05, `committed at ${kc === null ? '-' : n2(kc)} km/h, gear ${st().gear}`);
});

// ---- 6d. RESET-tap recovery on an obstacle --------------------------------------------------------
const L03 = await loadJSON('../levels/level03.json'), BOGGER = await loadJSON('../vehicles/crawler02.json');
test('recover on a boulder: backs off to clear ground, no damage / stall, repeatable', ['recover', 'smoke'], check => {
  const phys = new PhysicsWorld(L03), car = new Vehicle(phys, BOGGER, { x: 2, y: phys.groundAt(2) + 0.4, z: 1.2 });
  car.startEngine(); shiftTo(car, 'L-'); Object.assign(car.controls, { fourWD: true, range: 'L-' });
  // crawls (L-) into the L03 partial boulder (x 9.5) and hangs against / on it (Part 2 corner suspension: it no longer rides up
  // onto the face at full L speed -- that ride-up came from the old full drive reaction lifting the nose; L full gas = crash stall)
  run(phys, 1.5); car.controls.throttle = 1; run(phys, 8);
  const x0 = car.chassis.getPosition().x, h0 = car.getState().hardcore.body;
  car.controls.throttle = 0;
  let worst = 0, stalls = 0, xs = [];
  for (let k = 0; k < 3; k++) {
    car.recover(0.9, 0); xs.push(car.chassis.getPosition().x);
    run(phys, 2, () => { for (const e of phys.events.splice(0)) if (e.type === 'stall') stalls++; });
    worst = Math.max(worst, car.getState().hardcore.body - h0);
  }
  check('hung against / on the boulder before the RESET tap', x0 > 6 && x0 < 10.5, `x ${n2(x0)}`);
  check('recovers behind the boulder (footprint clear)', xs.every(x => x < 9.5 - 0.84 - 2.4), xs.map(n2).join(' '));
  check('no damage, no stall from 3 RESET taps', worst < 0.005 && stalls === 0 && car.engineRunning(), `body +${n3(worst)}, stalls ${stalls}`);
  const p = new PhysicsWorld(flat()), c2 = new Vehicle(p, CFG, { x: 0, y: 0 }); run(p, 1.5); c2.recover(0.9, 0);
  check('open ground: recovers in place', Math.abs(c2.chassis.getPosition().x) < 0.1, n2(c2.chassis.getPosition().x));
});

// ---- 7. chassis rollover -----------------------------------------------------------------------
test('rollover: roof/chassis collision, stuck on roof, recover', ['recover', 'full'], check => {
  // (a) dropped upside-down: must rest on its roof with wheels in the air
  {
    const NOCRASH = { ...clone(CFG), hardcore: { ...(CFG.hardcore || {}), crashBody: Infinity, crashWheel: Infinity } };   // fixture: roof physics, not crash stalls
    const { phys, car } = make(flat(), { x: 0, y: 3.2, angle: Math.PI }, NOCRASH);
    let finite = true;
    run(phys, 4, () => { finite = finite && allFinite(car.getState()); });
    const s = car.getState(), x0 = s.x;
    check('state stays finite', finite);
    check('rests upside-down on the roof', s.upsideDown && Math.abs(Math.abs(wrap(s.angle)) - Math.PI) < 0.35 && s.chassisContacts.length > 0,
      `pitch ${n2(wrap(s.angle))} rad, ${s.chassisContacts.length} roof contacts, chassis y ${n2(s.y)} m`);
    check('roof holds the body off the ground', s.y > 0.8 && s.wheels.every(w => !w.grounded), `chassis y ${n2(s.y)} m`);
    Object.assign(car.controls, { throttle: 1, fourWD: true });
    run(phys, 2);
    const s2 = car.getState();
    check('stuck: throttle only spins the wheels', Math.abs(s2.x - x0) < 0.6 && Math.abs(s2.wheels[2].omega) > 5,
      `dx ${n2(s2.x - x0)} m, wheel w ${n2(s2.wheels[2].omega)} rad/s`);
    car.controls.throttle = 0;
    car.recover();
    run(phys, 3);
    const s3 = car.getState();
    check('recover() puts it back on its wheels', !s3.upsideDown && Math.abs(s3.angle) < 0.05 && s3.wheels.every(w => w.grounded),
      `pitch ${n3(s3.angle)} rad`);
  }
  // (b) full throttle into a quarter-pipe: goes past vertical, falls over backwards onto its roof
  {
    const R = isM7(CFG) ? 5.5 : 7.0, pts = [[-100, 0], [20, 0]];   /* step 7 (model 7 Jeep: taller CoM, full drive reaction, H at 90 %): 6 .. 8 loop right round onto the wheels, 5.2 / 5.5 / 5.6 end upside down */   /* tyre core (2026-12-16): 6.6 .. 7.4 end on the roof, 7.8 now lands back on its wheels */   // Part 2 (corner suspension, lighter unsprung wheels): R 6 / highTorque 0.66 now fell back onto its wheels; Goat hardtop (roof to the tail): R 4 stalls at 117° on the roof's tail corner and falls back; Goat 2b (rack strip 1.39 m + upright screen): R 4-7 stall at 114-143° on the rack's tail end (chaotic), R 7.8 flips onto the rack
    for (let k = 1; k <= 12; k++) { const a = k * Math.PI / 24; pts.push([20 + R * Math.sin(a), R - R * Math.cos(a)]); }
    pts.push([20 + R, R + 6]);
    const cfg = clone(CFG); cfg.drivetrain.highTorque = 1;   // fixture: 4H pull + pipe radius picked so the flip ends on the roof (not a full loop)
    cfg.hardcore = { ...(cfg.hardcore || {}), crashBody: Infinity, crashWheel: Infinity };   // fixture: the flip itself, not the crash stall
    const { phys, car } = make({ ground: [{ surface: 'rock', points: pts }] }, { x: 0, y: 0 }, cfg);
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });   // no lockers: they would snap at this speed
    let maxPitch = 0, finite = true;
    run(phys, 7, () => { const s = car.getState(); finite = finite && allFinite(s); maxPitch = Math.max(maxPitch, s.angle); });
    car.controls.throttle = 0;
    run(phys, 8);
    const s = car.getState();
    check('quarter-pipe climb pitches past vertical (backflip)', maxPitch > 1.9 && finite, `max pitch ${n2(maxPitch)} rad (${(maxPitch * 57.3).toFixed(0)}°)`);
    // (model 7 Jeep: it comes to rest upside down on the rack's front edge with the front tyres touching: <= 2 tyres down, body on the ground)
    check('lands and stays on its roof, wheels in the air', s.upsideDown && (isM7(CFG) ? s.wheels.filter(w => w.grounded).length <= 2 && s.chassisContacts.length > 0 : s.wheels.every(w => !w.grounded)) && Math.hypot(s.vx, s.vy) < 0.1,
      `pitch ${n2(wrap(s.angle))} rad, speed ${n3(Math.hypot(s.vx, s.vy))} m/s, grounded wheels ${s.wheels.filter(w => w.grounded).length}, ${s.chassisContacts.length} body contacts`);
  }
});

// ---- 8. fixed-timestep determinism -------------------------------------------------------------
test('determinism: identical runs, frame-rate independence, dt clamp', ['determinism', 'full'], check => {
  const DET_CFG = { ...CFG_STOCK, hardcore: { ...(CFG_STOCK.hardcore || {}), crashBody: Infinity, crashWheel: Infinity } };
  const course = () => ({
    ground: [
      { surface: 'dirt', points: [[-20, 0], [6, 0], [7, 0.35], [10, 0.35], [10.6, 0.8], [14, 0.8]] },
      { surface: 'mud', points: [[14, 0.8], [18, 0.2], [24, 0.2], [30, 2.2]] },
      { surface: 'rock', points: [[30, 2.2], [34, 2.2], [35, -1.5], [40, -1.5], [41, 2.2], [80, 2.2]] },
    ],
    zones: [{ x0: 14, x1: 30, surface: 'ice', side: 'L' }],
    logs: [{ x: 4, y: 0.35, r: 0.3 }, { x: 12, y: 1.2, r: 0.35 }],
    bridges: [{ from: [34, 2.2], to: [41, 2.2], planks: 9 }],
    anchors: [{ x: 33, y: 3.2 }],
  });
  const script = (car, i) => {
    const c = car.controls;
    c.throttle = (i % 200) < 150 ? 1 : 0;
    c.brake = (i % 400) > 370 ? 1 : 0;
    c.fourWD = i > 60; c.lockR = i > 240; c.lockF = i > 420; c.range = i >= 130 && i < 700 ? 'L+' : 'H';   // High launch: clears the logs
    c.winch = i > 500 && i < 620 ? 1 : 0;
  };
  const fixedRun = () => {
    // (step 7: no crash stall in this fixture. Both models hit the first log at ~25 km/h and stalled there; the old Jeep then coasted
    //  to x 6.4 with a dead engine, the new one stops on the log. With the engine alive the script drives the whole course)
    const { phys, car } = make(course(), { x: -15, y: 0 }, DET_CFG);   // run-up: H lugs (x 0.4) below 15 km/h, so the logs need momentum
    const trace = [];
    for (let i = 0; i < 900 * F60; i++) { script(car, Math.floor(i / F60)); phys.stepFixed(); if ((i + 1) % (150 * F60) === 0) trace.push(phys.hash()); }
    return { trace, x: car.getState().x, finite: allFinite(car.getState()) };
  };
  const a = fixedRun(), b = fixedRun();
  check('two identical runs produce bit-identical state', a.trace.join() === b.trace.join(), `hashes ${a.trace.join(' ')}`);
  check('the run actually exercised the course (logs, step)', a.finite && a.x > 6, `final x ${n2(a.x)} m`);
  // variable frame times must land on the same states (inputs keyed to the step counter)
  const frameRun = dts => {
    const { phys, car } = make(course(), { x: -15, y: 0 }, DET_CFG);
    const pre = () => script(car, Math.floor(phys.stepCount / F60));
    phys.preStep.unshift(pre);
    let k = 0;
    while (phys.stepCount < 900 * F60) {                              // bounded: frames that never yield a step (dt <= 0 / NaN) must not spin forever
      phys.step(dts[k++ % dts.length]);
      if (k > 900 * F60 * 10) throw new Error(`hang guard: ${k} frames for ${phys.stepCount} steps`);
    }
    return { hash: phys.hash(), steps: phys.stepCount };
  };
  const f30 = frameRun([1 / 30]), f144 = frameRun([1 / 144]), jit = frameRun([0.004, 0.021, 0.009, 0.033, 0.016]);
  check('30 fps, 144 fps and jittery frames give the same state as fixed stepping',
    f30.hash === a.trace[5] && f144.hash === a.trace[5] && jit.hash === a.trace[5],
    `fixed ${a.trace[5]} 30fps ${f30.hash} 144fps ${f144.hash} jitter ${jit.hash}`);
  const { phys } = make(flat());
  const n = phys.step(5.0);
  check('a huge frame time is clamped', n === Math.round(MAX_FRAME_DT / FIXED_DT), `step(5 s) ran ${n} fixed steps (max ${Math.round(MAX_FRAME_DT / FIXED_DT)})`);
  check('sub-step frame runs zero steps and accumulates', phys.step(0.004) === 0 && phys.accumulator > 0, `accumulator ${n3(phys.accumulator)} s`);
});

// ---- 9. hardcore: drivetrain bind / axle stress / transfer-case heat ----------------------------
test('hardcore bind: lockers on rock at full throttle snap a shaft; feathering, mud and open diffs do not', ['damage', 'full'], check => {
  const ev = (phys, type) => phys.events.filter(e => e.type === type);
  // (a) 2WD + R-Lock on rock, full throttle in Low: rear shaft stress builds, then snaps -> no drive at all
  {
    const { phys, car } = make(flat('rock'));
    run(phys, 0.5);
    shiftTo(car, 'L'); Object.assign(car.controls, { throttle: 1, lockR: true, range: 'L' });   // L (16 km/h cap): stays under the locker auto-out
    let snapT = -1, rising = true, prev = 0;
    run(phys, 20, i => {
      const a = car.getState().hardcore.axleStress[1];
      if (snapT < 0 && a < prev - 1e-9) rising = false;
      prev = a;
      if (snapT < 0 && car.getState().hardcore.axleBroken[1]) snapT = i * FIXED_DT;
      return snapT < 0;
    });
    const snaps = ev(phys, 'axle-snap');
    check('rear shaft stress rises monotonically while binding', rising);
    check('rear axle shaft snaps under sustained full-throttle bind', snapT > 2 && snapT < 20 && snaps.length === 1 && snaps[0].axle === 'rear',
      `snapped after ${n2(snapT)} s (${snaps.map(e => e.axle).join(',')})`);
    const t = [];
    run(phys, 1, () => { const w = car.getState().wheels; t.push(Math.abs(w[2].driveTorque) + Math.abs(w[3].driveTorque)); });
    const s = car.getState();
    check('snapped rear axle (2WD) delivers no drive, engine free-revs', mean(t) < 5 && s.rpm > 0.8 * CFG.engine.redlineRpm,
      `rear |T| ${mean(t).toFixed(1)} N·m, rpm ${s.rpm.toFixed(0)}`);
    car.reset();
    const r = car.getState().hardcore;
    check('reset() repairs the shaft', !r.axleBroken[1] && r.axleStress[1] === 0);
  }
  // (b) controls: same 12 s without lockers / on mud / feathered throttle -> no shaft stress damage
  const stress = (surface, ctl, secs = 12) => {
    const { phys, car } = make(flat(surface));
    run(phys, 0.5);
    shiftTo(car, 'L+'); Object.assign(car.controls, { range: 'L+', fourWD: true }, ctl);
    let maxA = 0;
    run(phys, secs, () => { const h = car.getState().hardcore; maxA = Math.max(maxA, h.axleStress[0], h.axleStress[1]); });
    return { maxA, snaps: ev(phys, 'axle-snap').length };
  };
  const open = stress('rock', { throttle: 1 }), mud = stress('mud', { throttle: 1, lockF: true, lockR: true });
  const feather = (() => {   // lockers on rock, ~1 m/s crawl with 40 % throttle
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'L+'); Object.assign(car.controls, { range: 'L+', fourWD: true, lockF: true, lockR: true });
    let maxA = 0;
    run(phys, 20, () => { const s = car.getState(); car.controls.throttle = s.speed > 1.2 ? 0 : 0.4; maxA = Math.max(maxA, ...s.hardcore.axleStress); });
    return { maxA, snaps: ev(phys, 'axle-snap').length };
  })();
  check('open diffs on rock: no shaft stress', open.maxA === 0 && open.snaps === 0, `max ${n3(open.maxA)}`);
  check('lockers on mud (low grip): no shaft stress', mud.maxA < 0.01 && mud.snaps === 0, `max ${n3(mud.maxA)}`);
  check('lockers on rock, feathered crawl: no snap', feather.maxA < 0.3 && feather.snaps === 0, `max ${n3(feather.maxA)}`);
  // (c) 4WD flat-out in High on rock: transfer case overheats -> forced 2WD, cools -> 4WD back
  {
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    let hotT = -1;
    run(phys, 25, i => { if (car.getState().hardcore.xferHot) { hotT = i * FIXED_DT; return false; } });
    const f = [];
    run(phys, 1, () => { const w = car.getState().wheels; f.push(Math.abs(w[0].driveTorque) + Math.abs(w[1].driveTorque)); });
    check('transfer case overheats under sustained 4WD bind', hotT > 3 && ev(phys, 'overheat').some(e => e.part === 'xfer'), `hot after ${n2(hotT)} s`);
    check('overheated transfer case drops to 2WD (front gets no drive)', mean(f) < 5 && car.controls.fourWD, `front |T| ${mean(f).toFixed(1)} N·m`);
    car.controls.throttle = 0; car.controls.brake = 1;
    run(phys, 15);
    check('it cools down and 4WD re-engages', !car.getState().hardcore.xferHot && ev(phys, 'cooled').some(e => e.part === 'xfer'),
      `heat ${n2(car.getState().hardcore.xferHeat)}`);
  }
});

// ---- 10. hardcore: torque converter (4H bogging, transTemp), Low range, restart ------------------
const ev = (phys, type) => phys.events.filter(e => e.type === type);
/** Vehicle held by its brakes on a `deg` rock incline, then full throttle (4WD) in the given range. */
function hillStart(deg, low, cfg = CFG) {
  const { phys, car } = make(slope(deg), onSlope(deg, 30), cfg);
  car.controls.brake = 1;
  run(phys, 1.5);
  const x0 = car.getState().x;
  shiftTo(car, low ? 'L+' : 'H'); Object.assign(car.controls, { brake: 0, throttle: 1, fourWD: true, range: low ? 'L+' : 'H' });
  return { phys, car, x0 };
}
/** Full-throttle 4H run-up on the flat into a `deg` rock ramp starting at SLOPE_X0. */
function runUp(deg, cfg = CFG, each) {
  const { phys, car } = make(slope(deg), { x: -60, y: 0 }, cfg);
  shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
  let vIn = 0, maxX = -60;
  run(phys, 14, i => { const s = car.getState(); if (s.x < SLOPE_X0) vIn = s.speed; maxX = Math.max(maxX, s.x); if (each) each(car, s, i); if (s.x > SLOPE_X0 + 30) return false; });
  return { phys, car, vIn, up: maxX - SLOPE_X0 };
}
testNoFlatHold('torque converter: 4H bogs (no stall) on steep climbs, transTemp slips the drive; Low crawls; momentum carries 4H', ['drivetrain', 'full'], check => {
  const H = hillStart(26, false), Hc = CFG.hardcore;
  run(H.phys, 1);
  let s = H.car.getState();
  check('4H from standstill on 26° rock: bogs at converter stall rpm instead of stalling',
    s.engineOn && !H.phys.events.some(e => e.type === 'stall') && s.rpm > 2100 && s.rpm < 2400 && s.hardcore.bog > 0.5 && s.engineTorque > 0,
    `rpm ${s.rpm.toFixed(0)} (stall ${Hc.tcStallRpm}), bog ${n2(s.hardcore.bog)}, Te ${s.engineTorque.toFixed(0)} N·m`);
  check('bogged: does not climb', s.x - H.x0 < 0.5, `dx ${n2(s.x - H.x0)} m`);
  const t1 = s.hardcore.transTemp;
  let hotT = -1, mono = true, prev = t1, dxHot = 0;
  run(H.phys, 10, i => { const h = H.car.getState().hardcore; mono = mono && h.transTemp >= prev - 1e-9; prev = h.transTemp;
    if (h.transHot) { hotT = 1 + i * FIXED_DT; dxHot = H.car.getState().x - H.x0; return false; } });
  check('bogging builds transTemp until the transmission overheats', t1 > 0.05 && mono && hotT > 1.5 && hotT < 10 && ev(H.phys, 'overheat').some(e => e.part === 'trans'),
    `transTemp ${n2(t1)} after 1 s, hot after ${n2(hotT)} s`);
  check('H lug penalty (x 0.4 < 15 km/h): it cannot hold 26° on the gas, rolls back', dxHot < -1, `dx ${n2(dxHot)} m when hot`);
  H.car.controls.brake = 1;                          // overheated: driver holds it on the brakes...
  run(H.phys, 2);
  s = H.car.getState();
  check('overheated: 4H drive torque slips to 0 (engine still running)', s.engineOn && Math.abs(s.wheelTorque) < 1 && s.hardcore.transHot,
    `Tw ${s.wheelTorque.toFixed(1)} N·m, transTemp ${n2(s.hardcore.transTemp)}`);
  const x1 = s.x;                                     // ...and shifts to Low
  H.car.controls.throttle = 0; shiftTo(H.car, 'L+'); Object.assign(H.car.controls, { brake: 0, range: 'L+' });   // lift, shift, gas
  run(H.phys, 0.05); H.car.controls.throttle = 1;
  let cooledT = -1;
  run(H.phys, 6, i => { if (cooledT < 0 && !H.car.getState().hardcore.transHot) cooledT = i * FIXED_DT; });
  s = H.car.getState();
  check('brake + Low: climbs the 26° grade while the transmission cools', s.x - x1 > 4 && !s.stalled, `dx ${n2(s.x - x1)} m in 6 s (Low)`);
  check('cools below transRecover -> 4H drive back', cooledT > 0 && s.hardcore.transTemp <= DEFAULT_HARDCORE.transRecover && ev(H.phys, 'cooled').some(e => e.part === 'trans'),
    `cooled after ${n2(cooledT)} s, transTemp ${n2(s.hardcore.transTemp)}`);
  // a gentle grade: 4H still pulls from a standstill on the lugged torque; the flat launch never bogs for long
  const G = hillStart(10, false);
  run(G.phys, 6);
  check('4H from standstill on 10° (lugged torque holds ~17°): climbs, no overheat', G.car.getState().x - G.x0 > 10 && !G.car.getState().hardcore.transHot,
    `dx ${n2(G.car.getState().x - G.x0)} m, transTemp ${n2(G.car.getState().hardcore.transTemp)}`);
  {
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    run(phys, 4);
    const f = car.getState();
    check('4H launch on the flat: converter locks up, no bog / heat', f.speed > 5 && f.hardcore.bog === 0 && f.hardcore.transTemp < 0.05 && f.rpm > Hc.tcStallRpm,
      `v ${n2(f.speed)} m/s, rpm ${f.rpm.toFixed(0)}, transTemp ${n3(f.hardcore.transTemp)}`);
  }
  // momentum: a fast run-up carries a 30° climb in 4H; killing the speed on the ramp bogs it
  const M = runUp(30);
  check('4H run-up carries a 30° climb (locked converter)', M.up > 20 && !M.car.getState().hardcore.transHot, `${n2(M.vIn * 3.6)} km/h in, ${n2(M.up)} m up the ramp`);
  const S = hillStart(30, false);
  run(S.phys, 3);
  check('same 30° ramp from a standstill in 4H: bogs', S.car.getState().x - S.x0 < 0.5 && S.car.getState().hardcore.bog > 0.5, `dx ${n2(S.car.getState().x - S.x0)} m`);
  let killAt = -1;
  const K = runUp(30, CFG, (car, st, i) => {                // a "bump": scrub the speed 4 m up the ramp, then full gas again
    if (killAt < 0 && st.x > SLOPE_X0 + 4) killAt = i;
    car.controls.brake = killAt >= 0 && i - killAt < 40 * F60 ? 1 : 0;
  });
  check('speed killed mid-climb: falls back into the bog, does not carry on', K.up < 15 && K.up < 0.5 * M.up && K.car.getState().hardcore.bog > 0.5,
    `${n2(K.up)} m up the ramp, bog ${n2(K.car.getState().hardcore.bog)}`);
  // L+: its 15 km/h cap (C01 4H tops at its own 43 km/h), engine braking 0.10 g vs H 0.04 g on lift
  const top = (cfg, low) => {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg);
    shiftTo(car, low ? 'L+' : 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: low ? 'L+' : 'H' });
    let v = 0; run(phys, low ? 5 : 9, () => { v = Math.max(v, car.getState().speed); });
    car.controls.throttle = 0;
    const v0 = car.getState().speed; run(phys, 0.15);
    return { v, dec: (v0 - car.getState().speed) / 0.15 };
  };
  const tH = top(CFG, false), tL = top(CFG, true), r = tL.v / tH.v;
  check('L+: capped at its 15 km/h vCap (below the 4H top)', Math.abs(tL.v * 3.6 - TUNING.gears['L+'].vCapKmh) < 1.5 && r < 0.8, `${n2(tL.v * 3.6)} vs ${n2(tH.v * 3.6)} km/h (${n2(r)}x)`);
  check('L+: stronger engine braking on throttle lift than H', tL.dec > 1.5 * tH.dec, `${n2(tL.dec)} vs ${n2(tH.dec)} m/s² (High)`);
  // a stalled engine never restarts on GAS: only a key crank (crankTime) brings it back
  const R = hillStart(10, false);
  run(R.phys, 0.5);
  R.car._stall('test');
  run(R.phys, 0.5);
  s = R.car.getState();
  check('stalled: engine dead, no drive torque (only dead-engine drag)', !s.engineOn && s.engineTorque === 0 && s.stalled, `rpm ${s.rpm.toFixed(0)}, Te ${s.engineTorque}`);
  R.car.controls.throttle = 0; run(R.phys, 0.3); R.car.controls.throttle = 1; run(R.phys, 0.5);
  check('GAS release + tap does NOT restart a stalled engine', R.car.getState().stalled && !R.car.getState().engineOn);
  R.car.controls.brake = 1; R.car.controls.ignition++; run(R.phys, 0.1);
  check('key turn cranks (crank event, still not running)', R.car.getState().hardcore.cranking && !R.car.getState().engineOn && ev(R.phys, 'crank').length === 1);
  R.car.controls.throttle = 0; run(R.phys, CFG.hardcore.crankTime + 0.6);
  check('engine catches after crankTime, back at idle', R.car.getState().engineOn && !R.car.getState().stalled && ev(R.phys, 'restart').length === 1
    && Math.abs(R.car.getState().rpm - CFG.engine.idleRpm) < 150, `rpm ${R.car.getState().rpm.toFixed(0)}`);
});

// ---- 10b. ignition key: engine-off spawn, crank -> idle, shutdown, lug stalls need a crank ---------------------
const RIG_CFG = {};
for (const id of ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05']) RIG_CFG[id] = await loadJSON(`../vehicles/${id}.json`);
test('steady gas = steady sim rpm: every rig, L / H x 70 % / 100 % gas on flat rock, rpm p2p < 3 % over 4 s once settled (engine sound must not rev-loop)', ['drivetrain', 'full'], check => {
  for (const id of Object.keys(RIG_CFG)) {
    const cfg = RIG_CFG[id];
    for (const range of ['L', 'H']) for (const thr of [0.7, 1]) {
      const { phys, car } = make(flat(), { x: 0, y: 0 }, cfg); shiftTo(car, range); car.controls.throttle = thr;
      const r = []; run(phys, 12, i => { if (i * FIXED_DT >= 8) r.push(car.getState().rpm); });
      const m = mean(r), p2p = (Math.max(...r) - Math.min(...r)) / m;
      check(`${id} ${range} ${thr * 100} %: rpm p2p < 3 %`, Number.isFinite(m) && m > 0 && p2p < 0.03, `${m.toFixed(0)} rpm, p2p ${(p2p * 100).toFixed(1)} %`);
    }
  }
});
test('ignition: spawns engine-off, key cranks to idle / shuts off; Low lugging + a boiled converter stall, only the key restarts', ['drivetrain', 'full'], check => {
  {
    const phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, CFG, { x: 0, y: 0 });
    run(phys, 1);
    let s = car.getState();
    check('spawn: engine off (rpm 0, no idle, not cranking)', !s.engineOn && s.rpm < 1 && !s.hardcore.cranking && s.hardcore.engineOff && !s.stalled, `rpm ${s.rpm.toFixed(0)}`);
    const x0 = s.x; car.controls.throttle = 1; run(phys, 2);
    s = car.getState();
    check('engine off: full GAS does nothing (no torque, no fuel burn)', Math.abs(s.x - x0) < 0.05 && s.engineTorque === 0 && s.fuel === 1, `dx ${n3(s.x - x0)} m`);
    car.controls.throttle = 0; car.controls.ignition++; run(phys, 0.3);
    s = car.getState();
    check('key turn: cranks (starter rpm below idle, crank event)', s.hardcore.cranking && !s.engineOn && s.rpm > 50 && s.rpm < CFG.engine.idleRpm && ev(phys, 'crank').length === 1,
      `rpm ${s.rpm.toFixed(0)} after 0.3 s`);
    run(phys, CFG.hardcore.crankTime + 0.3);
    s = car.getState();
    check('catches after crankTime -> idle (start event)', s.engineOn && ev(phys, 'start').length === 1 && Math.abs(s.rpm - CFG.engine.idleRpm) < 120, `rpm ${s.rpm.toFixed(0)}`);
    car.controls.throttle = 1; run(phys, 2);
    check('running: drives', car.getState().x - x0 > 2, `dx ${n2(car.getState().x - x0)} m`);
    car.controls.throttle = 0; car.controls.ignition++; run(phys, 1.5);
    s = car.getState();
    check('key again: shutdown event, engine off, rpm falls to 0', !s.engineOn && s.rpm < 20 && !s.stalled && ev(phys, 'shutdown').length === 1, `rpm ${s.rpm.toFixed(0)}`);
    car.startEngine(); car.reset();
    check('reset(): engine off again', !car.getState().engineOn && car.getState().hardcore.engineOff);
  }
  {  // Low: power-braking (Low torque out-pulls the brakes) lugs the engine to a stall; GAS alone never restarts it
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', fourWD: true, brake: 1, throttle: 1 });
    let stallT = -1; run(phys, 5, i => { if (stallT < 0 && car.getState().stalled) stallT = i * FIXED_DT; });
    const e = ev(phys, 'stall');
    check('Low power-braking (full brake + full gas): lugs to a stall in ~1-3 s', stallT > 0.6 && stallT < 3.5 && e.length === 1 && e[0].cause === 'brake', `stalled after ${n2(stallT)} s (${e.map(x => x.cause)})`);
    car.controls.brake = 0;
    for (let k = 0; k < 3; k++) { car.controls.throttle = 0; run(phys, 0.4); car.controls.throttle = 1; run(phys, 0.4); }
    check('stalled: GAS taps never restart it', car.getState().stalled && !car.getState().engineOn && car.getState().engineTorque === 0);
    car.controls.throttle = 0; car.controls.ignition++; run(phys, CFG.hardcore.crankTime + 0.6);
    check('key crank restarts it (restart event)', car.getState().engineOn && ev(phys, 'restart').length === 1);
    car.controls.throttle = 0.6; run(phys, 4);
    check('restarted in Low: crawls, no new stall', car.getState().speed > 1 && ev(phys, 'stall').length === 1, `v ${n2(car.getState().speed)} m/s`);
  }
  {  // Low dragged backward against the gear (no gas, e.g. sliding back off a ledge): the back-driven engine stalls
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', fourWD: true });
    run(phys, 0.5);
    const R = CFG.wheels.radius, push = () => { car.chassis.setLinearVelocity({ x: -2, y: car.chassis.getLinearVelocity().y }); for (const w of car.wheels) w.body.setAngularVelocity(2 / R); };
    phys.postStep.push(push);                          // after each solve: the next step reads a back-driven shaft
    run(phys, 3);
    phys.postStep.splice(phys.postStep.indexOf(push), 1);
    const e = ev(phys, 'stall');
    check('Low, no gas, rolled back at 2 m/s against the gear: stalls (cause lug)', e.length === 1 && e[0].cause === 'lug' && car.getState().stalled, e.map(x => x.cause).join());
  }
  {  // R: rolling BACKWARD (R's own drive direction) never lugs, gas or not, down a hill or off a ledge; dragged FORWARD in R it stalls
    const back = [];
    for (const [tag, lv, sp] of [['20° hill', slope(20), onSlope(20, 30)], ['0.8 m ledge', { ground: [{ surface: 'rock', points: [[-200, 0], [0, 0], [0.05, 0.8], [200, 0.8]] }] }, { x: 4, y: 0.8 }]])
      for (const gas of [0, 0.5, 1]) {
        const { phys, car } = make(lv, sp);
        Object.assign(car.controls, { gate: 'R', brake: 1, fourWD: true }); car._shift(0); run(phys, 1);
        Object.assign(car.controls, { brake: 0, throttle: gas });
        let vmin = 0; run(phys, 5, () => { vmin = Math.min(vmin, car.getState().vx * 3.6); });
        back.push(`${tag} gas ${gas}: ${n2(vmin)} km/h${ev(phys, 'stall').length ? ' STALL' : ''}`);
      }
    check('R rolling backward (down a 20° hill / off a 0.8 m ledge, gas 0 / 0.5 / 1, up to ~10-13 km/h): no stall', back.every(r => !r.includes('STALL')) && back.some(r => parseFloat(r.split(': ')[1]) < -9), back.join(', '));
    const { phys, car } = make(flat('rock'));
    Object.assign(car.controls, { gate: 'R', fourWD: true }); car._shift(0); run(phys, 0.5);
    const R = CFG.wheels.radius, push = () => { car.chassis.setLinearVelocity({ x: 2, y: car.chassis.getLinearVelocity().y }); for (const w of car.wheels) w.body.setAngularVelocity(-2 / R); };
    phys.postStep.push(push); run(phys, 3); phys.postStep.splice(phys.postStep.indexOf(push), 1);
    const e = ev(phys, 'stall');
    check('R, no gas, dragged forward at 2 m/s (engine spun backward): stalls (cause lug)', e.length === 1 && e[0].cause === 'lug', e.map(x => x.cause).join() || 'no stall');
  }
  {  // 4H: bogged until the transmission boils, still floored -> the engine stalls
    const H = hillStart(26, false);
    let hotT = -1, stallT = -1;
    run(H.phys, 20, i => { const s = H.car.getState(); if (hotT < 0 && s.hardcore.transHot) hotT = i * FIXED_DT; if (stallT < 0 && s.stalled) { stallT = i * FIXED_DT; return false; } });
    const e = ev(H.phys, 'stall');
    check('4H bog: no stall while the converter is merely hot; floored past transHot it stalls', hotT > 1 && stallT > hotT + 2 && e.length === 1 && e[0].cause === 'trans',
      `trans hot ${n2(hotT)} s, stalled ${n2(stallT)} s`);
  }
  {  // dry tank: engine dies, cranks but never catches
    const { phys, car } = make(flat('rock'));
    car.hc.fuel = 1e-6; car.controls.throttle = 1; run(phys, 0.5);
    check('running dry kills the engine (stall + out-of-fuel)', car.getState().stalled && ev(phys, 'out-of-fuel').length === 1 && ev(phys, 'stall').some(x => x.cause === 'fuel'));
    car.controls.ignition++; run(phys, CFG.hardcore.crankTime + 0.6);
    check('dry: key cranks but no-start', !car.getState().engineOn && ev(phys, 'no-start').length === 1);
  }
});

// ---- 11. hardcore: impact / rollover damage --------------------------------------------------------
test('hardcore damage: hard hits and rollovers bend shocks and crush the body; damage cuts power', ['damage', 'smoke'], check => {
  const drop = h => { const { phys, car } = make(flat(), { x: 0, y: h }); run(phys, 3); return car.getState().hardcore; };
  const d16 = drop(1.6), d4 = drop(4);
  check('1.6 m drop: no damage', d16.body === 0 && Math.max(...d16.shock) === 0);
  check('4 m drop: bent shocks, body intact', Math.min(...d4.shock) > 0.03 && d4.body === 0, `shocks ${d4.shock.map(n2).join('/')}`);
  // full throttle (High) into a 1.2 m rock wall
  {
    const { phys, car } = make({ ground: [{ surface: 'rock', points: [[-200, 0], [40, 0], [40, 1.2], [400, 1.2]] }] }, { x: 15, y: 0 });
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    let vHit = 0;
    run(phys, 6, () => { const s = car.getState(); if (s.wheels[0].x < 39.4) vHit = s.speed; });
    const h = car.getState().hardcore;
    check('slamming a rock wall crushes the body', h.body > 0.15 && phys.events.some(e => e.type === 'damage'), `body ${n2(h.body)} at ~${n2(vHit)} m/s`);
    check('front shocks take the hit, rear ones are spared', h.shock[0] > h.shock[2] + 0.05, `shocks ${h.shock.map(n2).join('/')}`);
  }
  // rollover onto the roof; recover keeps damage, reset repairs
  {
    const { phys, car } = make(flat(), { x: 0, y: 2.5, angle: Math.PI });
    run(phys, 3);
    const h = car.getState().hardcore;
    check('rolling onto the roof: rollover damage once', phys.events.filter(e => e.type === 'rollover').length === 1 && h.body >= car.hcCfg.rollDamage,
      `body ${n2(h.body)}`);
    const b = h.body;
    car.recover(); run(phys, 2);
    check('recover() keeps the damage (hardcore)', car.getState().hardcore.body === b && !car.getState().upsideDown);
    car.reset();
    check('reset() repairs everything', car.getState().hardcore.body === 0 && Math.max(...car.getState().hardcore.shock) === 0);
  }
  // effects: body damage cuts power, shock damage sags the suspension
  const accel = body => {
    const { phys, car } = make(flat('rock'));
    run(phys, 0.5);
    car.hc.body = body;
    const x0 = car.getState().x;
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    run(phys, 2);
    return car.getState().x - x0;
  };
  const fresh = accel(0), wrecked = accel(1);
  check('a wrecked body loses power (slower launch)', wrecked < 0.85 * fresh, `${n2(wrecked)} m vs ${n2(fresh)} m in 2 s`);
  const sag = dmg => { const { phys, car } = make(flat()); car.hc.shock = [dmg, dmg, dmg, dmg]; run(phys, 3); return mean(car.getState().wheels.map(w => w.travel)); };
  const s0 = sag(0), s1 = sag(1);
  check('blown shocks sag onto their (warped, early) bump stops', s1 > s0 + 0.015, `static travel ${n3(s0)} -> ${n3(s1)} m`);
  // a blown front pair drops the nose; blown shocks keep bouncing after a drop instead of settling
  { const { phys, car } = make(flat()); car.hc.shock = [1, 1, 0, 0]; run(phys, 3);
    check('blown front shocks: the nose sags', car.getState().angle < -0.01, `pitch ${n2(car.getState().angle * 57.3)}°`); }
  const bounce = dmg => {
    const { phys, car } = make(flat(), { x: 0, y: 0.6 }); car.hc.shock = [dmg, dmg, dmg, dmg];
    let e = 0; run(phys, 3, i => { if (i > SPS) e += Math.abs(car.getState().vy) / F60; });
    return e / 120;
  };
  const b0 = bounce(0), b1 = bounce(0.7);
  check('damaged shocks bounce erratically (more residual body motion)', b1 > 1.5 * b0, `mean |vy| ${n3(b0)} -> ${n3(b1)} m/s`);
  // misfires: heavy damage sputters under full throttle; a fresh truck never misfires
  const misfires = body => {
    const { phys, car } = make(flat('rock')); run(phys, 0.5); car.hc.body = body;
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    let n = 0; run(phys, 3, () => { if (car.getState().hardcore.misfire) n++; });
    return n;
  };
  const m0 = misfires(0), m1 = misfires(0.9);
  check('wrecked engine bay misfires under full throttle, fresh one never', m0 === 0 && m1 > 10, `${m0} vs ${m1} misfire steps in 3 s`);
  // e-locker auto-out (TUNING.locks): requested lockers disengage above 20 km/h (HUD flashes), re-engage below 18 km/h —
  // so the old > 25 km/h fast-locker snap can no longer happen in H; no axle snaps from a full-gas H run with both requested
  {
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, lockF: true, lockR: true, range: 'H' });
    let outAt = -1, snapped = false;
    let after = 0;   // stop 1 s after the auto-out (a long full-gas 4WD run heats the transfer case -> 2WD, which drops F)
    run(phys, 12, () => { const s = car.getState(); if (outAt < 0 && s.lockAuto) outAt = s.speed * 3.6; snapped = snapped || s.hardcore.axleBroken.some(b => b); if (outAt > 0 && ++after > SPS) return false; });
    const snap = () => { const g = car.getState(); return { lockAuto: g.lockAuto, lockFOn: g.lockFOn, lockROn: g.lockROn }; };   // getState() is reused
    const fast = snap();
    Object.assign(car.controls, { throttle: 0, brake: 1 }); run(phys, 5);
    const slow = snap();
    check('lockers auto-disengage above ~20 km/h (flagged for the HUD), re-engage when slow; no fast-locker snap',
      outAt > 19 && outAt < 22 && fast.lockAuto && !fast.lockFOn && !fast.lockROn && slow.lockFOn && slow.lockROn && !slow.lockAuto && !snapped,
      `out at ${n2(outAt)} km/h, fast: F ${fast.lockFOn} R ${fast.lockROn}; stopped: F ${slow.lockFOn} R ${slow.lockROn}; snapped ${snapped}`);
  }
});
function car_default_gain() { return DEFAULT_HARDCORE.lockerFastGain; }

// ---- 12. content: manifest + level02 design intents ------------------------------------------------
const { FALLBACK_MANIFEST, mergeManifest } = await import('../engine/manifest.js');
const LX = await import('../engine/levelx.js');   // spec-00 level-system helpers (control locks, checkpoints, props, signs)
const { ICONS: ICONS_C } = await import('../engine/icons.js');   // content sign validator
const LINT = await import('../tools/level-lint.js');          // static content rules + their named limits
/** Content bot caps scale with the trail: (finish - spawn) / 1.2 + 120 s of sim per crawl run, and the same in s of wall clock
 *  (O2D_SIMLIMIT / O2D_WALL_CRAWL override). */
const crawlCap = lv => (lv.finish.x - lv.spawn.x) / 1.2 + 120;
function capGuard(secs) {
  SIM_GUARD.maxSteps = (secs + 60) * TUNING.sim.hz;
  SIM_GUARD.wallMs = isNode && process.env.O2D_WALL_CRAWL ? WALL_CRAWL : secs * 1000;
}
/** Crawl fuel budget per 100 m of trail, in stock-tank % (tank-aware: tank fractions burned x the rig's fuel.tank, so a small
 *  tank (Buggy 0.6) gets a bigger share of its own tank). Refuels are tracked apart (added), never netted against the burn. */
const FUEL_PER_100M = LINT.LIMITS.fuel.per100m;   // named in tools/level-lint.js LIMITS
/** Bot control policy under level `controls` (spec-00): a locked control is never used; each one is used from the frame it
 *  unlocks. Crawl: 4WD on, both lockers on while under 15 km/h, the wanted gear or the nearest unlocked one (L- -> L -> L+ -> H),
 *  winch only if unlocked. On a level without `controls` this is exactly the old set-once 4WD + lockers (speed 0 at start). */
const LOW_FALLBACK = { 'L-': ['L-', 'L', 'L+', 'H'], L: ['L', 'L+', 'L-', 'H'], 'L+': ['L+', 'L', 'L-', 'H'], H: ['H'] };
function botGear(locks, want) { return LOW_FALLBACK[want] ? LOW_FALLBACK[want].find(g => locks.gateOk(g)) : want; }
function crawlCtl(locks, c, speed) {
  if (!locks.isLocked('4wd')) c.fourWD = true;
  if (Math.abs(speed) < 15 / 3.6) { if (!locks.isLocked('lockF')) c.lockF = true; if (!locks.isLocked('lockR')) c.lockR = true; }
  locks.enforce(c);
}
const MANIFEST = await loadJSON('../content.json');
const LEVELS = {};
for (const l of MANIFEST.levels) LEVELS[l.id] = await loadJSON('../' + l.file);
const VEHICLES = {};
for (const v of MANIFEST.vehicles) VEHICLES[v.id] = await loadJSON('../' + v.file);
const groundY = (lv, x) => {
  for (const r of lv.ground) for (let i = 1; i < r.points.length; i++) {
    const a = r.points[i - 1], b = r.points[i];
    if (a[0] <= x && b[0] >= x && b[0] > a[0]) return a[1] + (b[1] - a[1]) * (x - a[0]) / (b[0] - a[0]);
  }
  return 0;
};
// Line-picking driver for the content bots (a sensible player). Hard: partial-width rock boulders (z0 / z1) and tall
// side shelves (zone dy >= 0.3) are walls. Soft: lane zones that rut or sink (dig surface or dy < 0) are avoided when a
// wall-free line allows; Among wall-free trail z it
// scores distance from its own z + soft lanes + a pull to the centre (hysteresis keeps the target); a P-loop on heading steers.
const CRAWL_FUEL = LINT.CRAWL_FUEL;   // the planned crawl still has this much fuel at the finish (fuel = part of the plan, never a squeeze)
function linePlanner(lv, car, opt = {}) {
  const hard = [], soft = [], half = q => [q.side === 'R' ? 0 : (q.z0 ?? -9), q.side === 'L' ? 0 : (q.z1 ?? 9)];
  const dig = n => /mud|bog|clay/.test(n) || ((lv.surfaces || {})[n] || {}).dig > 0;
  for (const l of lv.logs || []) if ((l.z0 != null || l.z1 != null) && /rock/.test(l.surface || '')) hard.push({ x0: l.x - l.r, x1: l.x + l.r, lo: l.z0 ?? -9, hi: l.z1 ?? 9 });
  for (const q of lv.zones || []) {
    const [lo, hi] = half(q), lane = q.side === 'L' || q.side === 'R' || q.z0 != null || q.z1 != null;
    if ((q.dy || 0) >= 0.3 && !q.climb) hard.push({ x0: q.x0 - 0.25, x1: q.x1 + 0.25, lo, hi });   // climb: formation block (drive over)
    else if (lane && ((q.dy || 0) < 0 || dig(q.surface))) soft.push({ x0: q.x0, x1: q.x1, lo, hi });
  }
  for (const br of lv.bridges || []) for (const sd of [-1, 1]) {      // bridge rope rails (1.85) + entry posts: walls beside the deck
    const x0 = Math.min(br.from[0], br.to[0]) - 1.5, x1 = Math.max(br.from[0], br.to[0]) + 0.3;
    hard.push(sd > 0 ? { x0, x1, lo: 1.75, hi: 9 } : { x0, x1, lo: -9, hi: -1.75 });
  }
  const ht = car.halfTrack, hw = car.tyreWidth / 2, c = car.controls, foot = ht + hw;
  const hit = (z, o, m) => !(z + foot + m < o.lo || z - foot - m > o.hi);
  const zs = Array.from({ length: 45 }, (_, k) => -1.1 + k * 0.05);
  let tgt = 0;
  return s => {
    const rx = Math.min(s.wheels[2].x, s.wheels[3].x) - s.wheels[2].radius, fx = Math.max(s.wheels[0].x, s.wheels[1].x);
    const H = hard.filter(o => o.x1 + 0.3 > rx && o.x0 < s.x + 8), S = soft.filter(o => o.x1 > rx && o.x0 < fx + 5);
    let ok = zs.filter(z => H.every(o => !hit(z, o, 0.15)));
    if (!ok.length && H.length) ok = zs.filter(z => !hit(z, H[0], 0.15));
    if (!ok.length) ok = zs;
    const wet = (z, o) => Math.max(0, Math.min(z + foot, o.hi) - Math.max(z - foot, o.lo)) / foot;   // footprint share in the lane
    const score = z => Math.abs(z - s.z) * 0.6 + Math.abs(z) * 0.15 + S.reduce((a, o) => a + 1.2 * wet(z, o), 0)
      + 4 * Math.max(0, Math.abs(z) + foot - 1.75);                                                    // outer tyre up on the slick berm
    let best = ok[0];
    for (const z of ok) if (score(z) < score(best)) best = z;
    if (!ok.some(z => Math.abs(z - tgt) < 0.026) || score(tgt) > score(best) + 0.3) tgt = best;
    const want = Math.max(-0.33, Math.min(0.33, 1.6 * (tgt - s.z)));
    c.steer = Math.max(-1, Math.min(1, 4 * (want - s.yaw)));
  };
}
test('content: every level x truck spawns and settles on 4 wheels (ground runs continuous)', ['content', 'smoke'], check => {
  for (const [id, lv] of Object.entries(LEVELS)) {
    if (LV_ONLY && !LV_ONLY.test(id)) continue;
    const cont = lv.ground.every((r, i) => i === 0 || (r.points[0][0] === lv.ground[i - 1].points.at(-1)[0] && r.points[0][1] === lv.ground[i - 1].points.at(-1)[1]));
    for (const [vid, vcfg] of Object.entries(VEHICLES)) {
      const { phys, car } = make(lv, lv.spawn, vcfg);
      run(phys, 2);
      const s = car.getState();
      check(`${id} + ${vid}: ground runs continuous, spawn settles on 4 wheels`, cont && s.wheels.every(w => w.grounded) && Math.abs(s.angle) < 0.1 && lv.finish.x > lv.spawn.x,
        `${lv.name}, finish x ${lv.finish.x}`);
    }
  }
});
const crawlBot = (lv, cfg = CFG, secs = crawlCap(lv), steer = true, init = null) => {   // 4WD + lockers + L, feathered gas, winch when stuck, release past the anchor; routes hints; refuel stops
  if (isNode && process.env.O2D_SIMLIMIT) secs = Math.min(secs, +process.env.O2D_SIMLIMIT);   // dev: hard cap of simulated seconds per crawl run
  capGuard(secs);
  const { phys, car } = make(lv, lv.spawn, cfg), c = car.controls, line = linePlanner(lv, car), locks = new LX.ControlLocks(lv.controls);
  if (init) init(car, phys);                                        // optional start-state hook (soft-lock test: damage, fuel, drivable floor)
  const filled = new Set();                                         // refuel zones already topped up this run
  let fuelStop = null, keyOff = false;
  crawlCtl(locks, c, 0); c.range = botGear(locks, process.env.O2D_BOTRANGE || 'L');   // dev: O2D_BOTRANGE / O2D_BOTV (speed cap) / O2D_BOTB (feather below this bite)
  const unlockAt = {};
  let best = 0, bestI = 0, wOn = false, tap = 0, res = 'stuck', winched = false, winchX = null;
  let thr = 0.3, slipT = 0, lowT = 0;
  run(phys, secs, i => {
    const s = car.getState();
    // feathered like a careful driver, but only on SUSTAINED slip (a momentary grip dip while crawling a riser is not a reason to lift):
    // a driven tyre past slip lam > BOTLAM for > BOTHOLD s eases the gas off (3 /s, floor 0.12); gas creeps back (0.8 /s) when the slip ends.
    // dev: O2D_BOTMODE=off (no back-off, gas to 1) | old (instant: bite < O2D_BOTB 0.95 = the previous bot) | sustained (default)
    const rt = LX.routeAt(lv, s.x);                                 // level `routes` hint here: gear + speed cap
    const mode = process.env.O2D_BOTMODE || 'sustained', vMax = rt && rt.kmh ? rt.kmh / 3.6 : +(process.env.O2D_BOTV || 1.6);
    let bite = 1, slipHot = false; for (const w of s.wheels) if (w.grounded) { bite = Math.min(bite, w.bite); if (Math.abs(w.lam) > +(process.env.O2D_BOTLAM || 0.3)) slipHot = true; }
    slipT = slipHot ? slipT + FIXED_DT : 0;
    const back = mode === 'off' ? false : mode === 'old' ? bite < +(process.env.O2D_BOTB || 0.95) : slipT > +(process.env.O2D_BOTHOLD || 0.3);
    thr = s.speed > vMax ? 0 : back ? Math.max(0.12, thr - 3 * FIXED_DT) : Math.min(mode === 'off' ? 1 : 0.8, Math.max(thr, 0.12) + 0.8 * FIXED_DT);
    // gear by terrain: L- while any grounded tyre sits on a face steeper than ~26° (contact normal) or the chassis is pitched > 11°, held 1.5 s; L on easy ground (dev: O2D_BOTRANGE pins a gear)
    const steep = Math.abs(s.angle) > 0.2 || s.wheels.some(w => w.grounded && w.contacts[0] && w.contacts[0].ny < 0.9);
    if (steep) lowT = 1.5 * SPS; else if (lowT > 0) lowT--;
    for (const id of locks.update(s.x)) unlockAt[id] = s.x;          // spec-00 level control unlocks (truck centre x)
    crawlCtl(locks, c, s.speed);
    c.range = botGear(locks, process.env.O2D_BOTRANGE || (rt && rt.gear) || (lowT > 0 ? 'L-' : 'L'));
    c.throttle = car.pendingRange ? 0 : thr;                        // an H <-> L shift (a gear unlocked while rolling) needs the gas off
    // refuel zone (level `refuel`), tank not full: stop inside it, key off, wait till full (no re-crank; the no-progress clock is
    // paused), then crank and go on
    const rz = LX.refuelAt(lv, s.x);
    if (!fuelStop && rz && !filled.has(rz) && s.fuel < 0.98 && s.x >= rz.x0 + 0.6 && s.x <= rz.x1 - 1) { fuelStop = rz; keyOff = false; }
    c.brake = 0;
    if (fuelStop) {
      c.throttle = 0; c.brake = 1; c.winch = 0;
      if (Math.abs(s.speed) < 0.05 && s.engineOn && !keyOff) { c.ignition++; keyOff = true; }   // one key turn: engine off
      bestI = i;
      if (s.fuel >= 0.999 || s.x < fuelStop.x0 || s.x > fuelStop.x1) { filled.add(fuelStop); fuelStop = null; c.brake = 0; }
    }
    if (steer) line(s);
    if (DIAG && steer && i % SPS === 0) out(`  t ${n2(phys.time)} lane z ${n2(s.z)} 4WD ${+s.fourWDOn} lockF ${+s.lockFOn} lockR ${+s.lockROn} Tq(FL/FR/RL/RR) ${s.wheels.map(w => w.driveTorque.toFixed(0)).join('/')} ground ${s.wheels.map(w => (w.grounded ? 1 : 0)).join('')} | x ${n2(s.x)} z ${n2(s.z)} v ${n2(s.speed)} ${s.gear}${s.fourWDOn ? '4' : '2'} F${+s.lockFOn}R${+s.lockROn} thr ${n2(s.throttle)} slip ${s.wheels.map(w => n2(w.slip)).join('/')} bite ${s.wheels.map(w => n2(w.bite)).join('/')} ${s.wheels.map(w => w.surface).join('/')} ny ${s.wheels.map(w => w.contacts[0] ? n2(w.contacts[0].ny) : '-').join('/')} Tw ${s.wheelTorque.toFixed(0)} W ${+car.winch.attached} len ${n2(car.winch.length)} T ${(car.winch.tension||0).toFixed(0)} wOn ${+wOn} pitch ${n2(s.angle*57.3)}`);
    if (!fuelStop && !s.engineOn && !s.hardcore.cranking && !s.hardcore.dry) c.ignition++;   // re-crank a stall (never mid refuel)
    if (s.x > best + 0.3) { best = s.x; bestI = i; }
    if (!wOn && !fuelStop && i - bestI > +(process.env.O2D_BOTWINCH || 12) * SPS) wOn = true;   // truly stuck = no 0.3 m of progress for 12 s (was 2.5 s: a pause on a riser read as 'needs the winch')
    // hooked up: keep reeling (gas <= 0.3) until the rope is in or the truck is at the anchor (a winch is slow: releasing on the
    // first bit of progress left a slack rope at the lip); not hooked (no anchor in reach): give up once it moves again
    if (wOn && (car.winch.attached ? car.winch.length <= car.winch.minLength + 0.05 || s.x > s.winch.ax - 1.2 : i - bestI < 30 * F60)) wOn = false;
    c.winch = wOn && !fuelStop && !locks.isLocked('winch') ? 1 : 0;
    if (!wOn && s.winch.attached && (s.x > s.winch.ax - 1.2 || car.winch.length <= car.winch.minLength + 0.05)) { tap++; c.winch = tap < 4 ? 1 : 0; if (tap > 8) tap = 0; } else if (!wOn) tap = 0;
    if (c.winch) c.throttle = Math.min(c.throttle, 0.3);         // winching: gas <= 0.3 (a careful driver: no slack / shock load)
    winched = winched || car.winch.attached;
    if (car.winch.attached && winchX == null) { winchX = s.x; bestI = i; }   // hooked: the no-progress clock restarts (a rope over a ledge lifts the nose before x moves)
    if (Math.cos(s.angle) < -0.2) { res = 'flip'; return false; }
    if (s.x > lv.finish.x) { res = 'pass'; return false; }
    if (i - bestI > 900 * F60) return false;
  });
  const s = car.getState();
  // used = burned by the engine; added = refuel zones (separate ledger); tRun = level timer (refuel stops excluded)
  return { res, x: s.x, fuel: s.fuel, t: phys.time, tRun: phys.time - car.refuelTime, winched, winchX, used: car.fuelUsed, added: car.fuelAdded, refuels: filled.size, unlockAt };
};
test('content: 5-stage continuous trails are crawlable on a budget (crawl bot, mashers, fuel band)', ['content', 'full'], check => {
  // static content rules (manifest mirror, truck schema, stages, faces, signs, anchors, fuel plan, strings...) = tools/level-lint.js (lint tier)
  // continuous 5-stage trails: stage posts, no long bare flats past the spawn pad, split lanes, embedded rocks, off-camber
  // (long crawl / masher runs raise SIM_GUARD per run: capGuard)
  // mindless masher: full gas in H, steers the same line round boulders, never winches (only re-cranks a stall);
  // fourWD = also 4WD + both lockers
  const mashBot = (lv, cfg, fourWD = false, secs = 120) => {
    capGuard(crawlCap(lv));
    const { phys, car } = make(lv, lv.spawn, cfg), c = car.controls, line = linePlanner(lv, car), locks = new LX.ControlLocks(lv.controls);
    const mashCtl = () => { if (fourWD) for (const [k, id] of [['fourWD', '4wd'], ['lockF', 'lockF'], ['lockR', 'lockR']]) if (!locks.isLocked(id)) c[k] = true; locks.enforce(c); };
    mashCtl();
    let best = 0, bestI = 0, res = 'stuck';
    run(phys, secs, i => {
      const s = car.getState();
      c.throttle = 1;
      locks.update(s.x); mashCtl();                                    // spec-00: never a locked control; unlocked ones from that frame
      line(s);
      if (!s.engineOn && !s.hardcore.cranking && !s.hardcore.dry) c.ignition++;   // stalled: re-crank with the key
      if (s.x > best + 0.3) { best = s.x; bestI = i; }
      if (Math.cos(s.angle) < -0.2) { res = 'flip'; return false; }
      if (s.x > lv.finish.x) { res = 'pass'; return false; }
      if (i - bestI > 900 * F60) return false;
    });
    const s = car.getState(), ev = new Set(phys.events.map(e => e.type)), shock = Math.max(...s.hardcore.shock);
    const penalty = ['axle-snap', 'overheat', 'out-of-fuel', 'rollover'].filter(k => ev.has(k)).concat(shock >= 0.8 ? [`shock ${n2(shock)}`] : []);
    return { res, x: s.x, t: phys.time, penalty, used: car.fuelUsed };
  };
  const tag = r => `${r.res} x ${n2(r.x)}${r.penalty && r.penalty.length ? ' ' + r.penalty.join('/') : ''}`;
  const fuelRuns = {}, mashRuns = {};
  const VIDS = Object.keys(VEHICLES);
  for (const id of MANIFEST.levels.map(l => l.id).filter(id => !LV_ONLY || LV_ONLY.test(id))) {
    const lv = LEVELS[id], tut = !!lv.tutorial, rigs = LX.allowedRigs(lv, VIDS) || VIDS;
    const crawl = {}, mash = {}, mash4 = {}, straight = {};
    for (const vid of rigs) {                                         // level `rigs`: only the allowed rigs run it
      const vcfg = VEHICLES[vid];
      if (VEH_ONLY && !VEH_ONLY.test(vid)) continue;                 // dev: O2D_VEH=<regex> trucks only
      const w0 = Date.now(); crawl[vid] = crawlBot(lv, vcfg);
      out(`  [crawl] ${id} ${vid}: ${crawl[vid].res === 'stuck' ? 'stalled at x=' + n2(crawl[vid].x) : crawl[vid].res} ${crawl[vid].winched ? ', winch at x=' + n2(crawl[vid].winchX) : ''} (sim ${n2(crawl[vid].t)} s, used ${n2(crawl[vid].used)}, wall ${((Date.now() - w0) / 1000).toFixed(0)} s)`);
      if (CRAWL_ONLY) continue;                                      // dev: O2D_CRAWL=1 runs the planned crawl only (fast bot iteration)
      mash[vid] = mashBot(lv, vcfg); mash4[vid] = mashBot(lv, vcfg, true);
      if (!tut) straight[vid] = crawlBot(lv, vcfg, 300, false);      // tutorial: exempt from the wall rules
    }
    // the line matters (static kit rules: lint 'line-choice'): the same crawl without steering never finishes
    if (!tut) check(`${id}: the same crawl without steering never finishes`, Object.values(straight).every(b => b.res !== 'pass'),
      Object.entries(straight).map(([v, b]) => `${v} ${b.res} x ${n2(b.x)}`).join(', '));
    check(`${id}: every allowed rig (${rigs.length}) crawls it (4WD, lockers, L / routes, winch if stuck, refuel stops) with >= ${CRAWL_FUEL * 100} % fuel${lv.winchOk ? '' : ', no winch needed'}`,
      Object.values(crawl).every(b => b.res === 'pass' && b.fuel >= CRAWL_FUEL && (lv.winchOk || !b.winched)),
      Object.entries(crawl).map(([v, b]) => `${v} ${b.res}${b.res === 'pass' ? '' : ' x ' + n2(b.x)} ${n2(b.tRun)} s ${Math.round(b.fuel * 100)}%${b.winched ? ' W' : ''}${b.refuels ? ` (${b.refuels} refuel +${Math.round(b.added * 100)}%)` : ''}`).join(', '));
    fuelRuns[id] = crawl; mashRuns[id] = mash4;
    check(`${id}: mashing full gas in 2WD H never finishes (ledges bog the converter, trans overheats)`,
      Object.values(mash).every(b => b.res !== 'pass'), Object.entries(mash).map(([v, b]) => `${v} ${tag(b)}`).join(', '));
    check(`${id}: mashing full gas in 4WD H + lockers fails or pays (axle snap, overheat, bent shocks)`,
      Object.values(mash4).every(b => b.res !== 'pass' || b.penalty.length > 0), Object.entries(mash4).map(([v, b]) => `${v} ${tag(b)}`).join(', '));
  }
  // fuel: every level starts full; a careful crawl stays inside a per-100 m budget per rig (tank-aware, refuels
  // tracked apart from the burn); mashing full gas burns fuel far faster per minute (lifted throttle, Low range and no wheelspin save it)
  const order = MANIFEST.levels.map(l => l.id).filter(id => !LV_ONLY || LV_ONLY.test(id)), per = [], mashPer = [];
  for (const id of order) for (const b of Object.values(fuelRuns[id] || {})) per.push(b.used / Math.max(1, b.tRun));
  for (const id of order) for (const b of Object.values(mashRuns[id] || {})) if (b.t > 20 && b.x - LEVELS[id].spawn.x > 40) mashPer.push(b.used / b.t);   // a masher that wrecked itself on the first boulder is no fuel sample
  const avg = a => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
  const burn100 = (id, v, b) => b.used * ((VEHICLES[v].fuel || {}).tank ?? 1) * 100 / ((LEVELS[id].finish.x - LEVELS[id].spawn.x) / 100);   // stock-tank % per 100 m
  const rows = order.flatMap(id => Object.entries(fuelRuns[id] || {}).map(([v, b]) => ({ id, v, b, p: burn100(id, v, b) })));
  const perTruck = () => { const m = {}; for (const r of rows) (m[r.v] ||= []).push(r.p); return Object.entries(m).map(([v, a]) => `${v} ${Math.min(...a).toFixed(1)}-${Math.max(...a).toFixed(1)}`).join(', '); };
  // --jobs splits this test per level: the masher-vs-crawl burn rate is one number over ALL levels (a level whose first gate stops
  // every masher has no sample of its own), so a split worker hands its samples to the runner, which judges it as this line does
  const SPLIT = isNode && !!process.env.O2D_SPLIT;
  if (SPLIT) out(`  [fuel-samples] ${JSON.stringify({ per, mash: mashPer })}`);
  check(`fuel: start tanks; a careful crawl burns ${FUEL_PER_100M[0]}-${FUEL_PER_100M[1]} % of a stock tank per 100 m (x rig tank; refuels apart), full-gas mashing burns >= 1.8x faster`,
    order.every(id => (LEVELS[id].tank ?? 1) === 1) && rows.every(r => r.p >= FUEL_PER_100M[0] && r.p <= FUEL_PER_100M[1]) && (SPLIT || (mashPer.length > 0 && avg(mashPer) >= 1.8 * avg(per))),
    `per 100 m: ${perTruck()}; refuelled ${rows.filter(r => r.b.added > 0).map(r => `${r.id}/${r.v} +${Math.round(r.b.added * 100)}%`).join(' ') || 'none'}; per minute crawl ${(avg(per) * 6000).toFixed(1)} %, mash ${(avg(mashPer) * 6000).toFixed(1)} %`);
});


// ---- 11b. lint tier: static content rules (tools/level-lint.js), no physics --------------------------------------------
const STRINGS = await loadJSON('../strings/en.json');
const { setStrings } = await import('../engine/strings.js');
setStrings(STRINGS);                                           // sign keys resolve to text in the render tests
const LINT_DATA = { manifest: MANIFEST, fallback: FALLBACK_MANIFEST, levels: LEVELS, vehicles: VEHICLES, strings: STRINGS, icons: ICONS_C };
test('lint: manifest mirror, trucks, strings, every MANIFEST level (tools/level-lint.js)', ['content', 'lint'], check => {
  for (const r of LINT.lintAll(LINT_DATA)) { check(`${r.scope}: ${r.rule}`, r.ok, r.detail); if (r.warn) check.report(`${r.scope}: ${r.rule} (warn)`, r.detail); }
});
const GLAUTO = await import('../engine/gl-auto.js'), STUT = await import('../engine/stutter.js');
test('gl auto: bench start, fast down (two when far over), slow up below the ceiling, quality floor -> 30 fps, weak device 30 from the start, CPU lock 30, memory; stutter columns', ['render', 'lint'], check => {
  const P = TUNING.render.gl.auto, top = P.steps.length - 1;
  const feed = (A, ms, s, w) => { const ch = []; for (let i = 0; i < Math.round(s * 1000 / ms); i++) { const d = A.tick(typeof ms === 'function' ? ms(i) : ms, w); if (d) ch.push([d, A.step, A.cap, +A.t.toFixed(1)]); } return ch; };
  check('ladder cheapest first (render scales below 1 on low), ends at med 1.5, never high', P.steps[0][0] === 'low' && P.steps[0][1] < 1 && P.steps[top][0] === 'med' && P.steps[top][1] === 1.5 && P.steps.every(s => s[0] !== 'high'), JSON.stringify(P.steps));
  for (const k of ['low', 'med', 'high']) check(`tier ${k} has every knob`, ['dpr', 'shadow', 'env', 'stoch', 'detail', 'wet', 'river', 'props', 'dust'].every(n => n in TUNING.render.gl.tiers[k]));
  const F = P.floor, done = o => ({ ...o, ms: [] });
  check('floor = med at scale 1: 60 fps never runs a lower picture', P.steps[F][0] === 'med' && P.steps[F][1] === 1);
  let A = GLAUTO.createGlAuto(P);
  check('unknown device (no bench, no memory): starts at `start`, not at the top', A.step === P.start && A.step < top, A.step);
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: 4 }) });
  check('bench pick = start step, ceiling one above', A.step === 4 && A.ceil === 5 && A.cap === 0, JSON.stringify(A.mem()));
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top, weak: true }) });
  check('weak device: 30 fps at the top step from the start', A.cap === 30 && A.lock === 1 && A.step === top, JSON.stringify(A.mem()));
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top }) });
  check('steady 60 fps: no step in 60 s', feed(A, 16.7, 60).length === 0 && A.step === top);
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top }) }); feed(A, 16.7, 3); const c1 = feed(A, 21, 1);
  check('~48 fps: one step down within ~1 s of lag', c1.length >= 1 && c1[0][1] === top - 1 && c1[0][3] < 4.2, JSON.stringify(c1));
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top }) }); feed(A, 16.7, 3); feed(A, i => i % 15 ? 16.7 : 50, 20);
  check('one hitch per 0.5 s window (trimmed) is not a step down', A.step === top, A.log.slice(-2).join(' / '));
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top }) }); feed(A, 16.7, 3); feed(A, 21, 1); const st = A.step, ce = A.ceil; const c3 = feed(A, 16.7, 60);
  check('steps up slowly (≥ 10 s of good frames) and never above the ceiling (no flapping)', A.step <= ce && ce === st && c3.every(c => c[0] > 0 && c[3] - 4 >= 10), `step ${A.step} ceil ${ce} ${JSON.stringify(c3)}`);
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: top }) }); feed(A, 16.7, 3); const c4 = feed(A, 21, 8);
  check('60 not held at the floor: 30 fps at the top step, never below the floor on the way', A.cap === 30 && A.lock === 2 && A.step === top && c4.every(c => c[1] >= F), JSON.stringify(c4));
  const c5 = feed(A, 33.4, 60);
  check('at 30: steady, no retry of 60', c5.length === 0 && A.cap === 30 && A.step === top, JSON.stringify(c5));
  let B = GLAUTO.createGlAuto(P, A.mem()); check('memory: next launch starts at 30, same step', B.step === top && B.cap === 30);
  for (let i = 0; i < P.relax; i++) B = GLAUTO.createGlAuto(P, B.mem());
  check('relax: a run-time lock is undone (60 at the floor) after `relax` launches', B.cap === 0 && B.lock === 0 && B.step === F, JSON.stringify(B.mem()));
  A = GLAUTO.createGlAuto(P, { bench: done({ pick: F }) }); feed(A, 16.7, 2, 9); const c6 = feed(A, 16.7, 8, 16);
  check('CPU over a 60 fps frame (work60 > cpu60 for lockAfter windows): locked 30 fps', A.lock === 1 && A.cap === 30 && c6.length === 1, JSON.stringify(c6));
  feed(A, 33.4, 90, 16); B = GLAUTO.createGlAuto(P, A.mem()); for (let i = 0; i < 2 * P.relax; i++) B = GLAUTO.createGlAuto(P, B.mem());
  check('CPU lock: saved, never relaxed', A.cap === 30 && B.lock === 1 && B.cap === 30, JSON.stringify(B.mem()));
  check('pauses (> 100 ms) are not frames', GLAUTO.createGlAuto(P).tick(500) === 0);
  const S = STUT.createStutter(); S.on = true; S.pin(); S.begin(0, 2); S.end({ now: 10, end: 5, physMs: 1, drawMs: 1, scene: 'run' });
  S.begin(50, 55); S.sys.hud = 2; S.sys.gl = 0.5; S.end({ now: 50, end: 70, steps: 4, physMs: 3, drawMs: 4, scene: 'run' });
  const r = S.pinned[0]; check('stutter: late = vsync -> callback, work from the callback, other = work - phys - draw - glue keys, run start pinned',
    r && r.late === 5 && r.work === 15 && r.other === 6 && r.sys[STUT.SYS.indexOf('hud')] === 2 && S.rows.length === 0, JSON.stringify(r));
});
const FS_ = await import('node:fs');
test('lint: every sfx file named in engine/audio.js exists (sfx/<category>/...)', ['content', 'lint'], check => {
  const src = FS_.readFileSync(new URL('../engine/audio.js', import.meta.url), 'utf8');
  const refs = [...new Set([...src.matchAll(/'([a-z]+\/[\w.-]+\.(?:mp3|ogg))'/g)].map(m => m[1]))];
  check('audio.js names >= 30 sample paths', refs.length >= 30, refs.length);
  for (const f of refs) check(`sfx/${f}`, FS_.existsSync(new URL('../sfx/' + f, import.meta.url)));
  for (const f of FS_.readdirSync(new URL('../vehicles/', import.meta.url)).filter(f => f.endsWith('.json')))   // per-truck recordings are listed, never probed
    for (const p of Object.values((JSON.parse(FS_.readFileSync(new URL('../vehicles/' + f, import.meta.url), 'utf8')).sound || {}).files || {})) check(`${f}: sfx/${p}`, FS_.existsSync(new URL('../sfx/' + p, import.meta.url)));
  const loose = FS_.readdirSync(new URL('../sfx/', import.meta.url)).filter(f => /\.(mp3|ogg|wav)$/.test(f));
  check('no loose samples in sfx/ root', loose.length === 0, loose.join(','));
});
const AUDM = await import('../engine/audio.js'), FXMOD = await import('../engine/fx.js');
test('audio lint: zone engine (pre-cut steady loops): files + loops.json f0, pitch follows rpm continuously, equal-power zones, roar by gas x rpm; Fango own set only; limiter, pops, cranks, suspension rules; ambient per biome', ['audio', 'lint'], check => {
  const meta = JSON.parse(FS_.readFileSync(new URL('../sfx/engine/loops/loops.json', import.meta.url), 'utf8'));
  for (const [name, P] of Object.entries(AUDM.ENGINE_PROFILES)) {
    for (const e of [...(P.zones || []), ...(P.zoneRoar ? [P.zoneRoar] : []), ...(P.bank || []).filter(e => e[0].startsWith('engine/loops/'))]) {
      const f0 = P.bank && P.bank.includes(e) ? e[3] : e[1], m = meta[e[0]];
      check(`${name}: ${e[0]} exists + in loops.json, f0 within 3 % of the measured one`, FS_.existsSync(new URL('../sfx/' + e[0], import.meta.url)) && m && Math.abs(f0 / m.f0 - 1) < 0.03, m ? `${f0} vs ${m.f0}` : 'missing');
    }
  }
  const B = AUDM.ENGINE_PROFILES.barracuda, Z = B.zones.map(([, f, at]) => ({ f, at })), idle = 750, red = 5800;
  check('Truggy (crawler04) uses the zone engine', AUDM.profileFor('crawler04', { sound: { profile: 'barracuda' } }).zones === B.zones);
  const a = AUDM.zoneMix(Z, 4800, idle, red, 0.7, B.pitchExp), b = AUDM.zoneMix(Z, 4800, idle, red, 0.7, B.pitchExp);
  check('steady rpm + gas = one fixed mix (no time-based modulation)', JSON.stringify(a) === JSON.stringify(b));
  let prev = null, jump = 0, mono = true, ep = 0;
  for (let rpm = idle; rpm <= red; rpm += 10) {
    const m = AUDM.zoneMix(Z, rpm, idle, red, 0.7, B.pitchExp);
    if (prev) { jump = Math.max(jump, m.note / prev.note - 1); if (m.note <= prev.note) mono = false; }
    ep = Math.max(ep, Math.abs(m.gain.reduce((s, g) => s + g * g, 0) - 1)); prev = m;
  }
  check('note rises with rpm everywhere, <= 0.7 % per 10 rpm (continuous, no zone step)', mono && jump < 0.007, `max step ${(jump * 100).toFixed(2)} %`);
  check('zone crossfade is equal power (sum of gain^2 = 1)', ep < 1e-9, ep);
  const K = AUDM.roarK, sweep = t => { let p = -1, ok = true; for (let r = 0; r <= 1; r += 0.02) { const k = K(t, r); if (k < p) ok = false; p = k; } return ok; };
  check('roar = high gas AND the top of the rev range: 0 at full gas up to 75 % of redline, 0 at redline off the gas, rises with rpm, full at the limiter', K(1, 0.75) === 0 && K(0.5, 1) === 0 && K(1, 0.86) > 0.3 && K(1, 0.86) < 0.7 && K(1, 1) > 0.999 && sweep(1) && AUDM.zoneMix(Z, 0.74 * red, idle, red, 1, B.pitchExp).roar === 0 && AUDM.zoneMix(Z, red, idle, red, 1, B.pitchExp).roar > 0.99, `${K(1, 0.86).toFixed(2)}`);
  { const hz = id => 1 / AUDM.limiterPeriod(VEHICLES[id].engine), H = ['crawler01', 'crawler02', 'crawler04', 'crawler03', 'crawler05'].sort((a, b) => VEHICLES[b].engine.inertia - VEHICLES[a].engine.inertia || (a < b ? -1 : 1)).map(hz), L = AUDM.LIMIT;   /* step 7: ordered by the rigs' crank inertia (data), heaviest first */
    check('limiter = an rpm bounce, not a gate: 7-20 Hz by crank inertia (Jeep slowest, Fango fastest), level dip <= 3 dB, every glide >= 10 ms', H.every(h => h >= 7 && h <= 20) && H[0] === Math.min(...H) && H[H.length - 1] === Math.max(...H) && L.cut >= 0.7 && L.min >= 0.01 && L.cents <= -60 && L.len < 0.5, H.map(h => h.toFixed(1)).join(' ')); }
  const WM = AUDM.whineMix;
  check('gear whine: none in N or standing, follows driveline speed + load, still there without load (decel), stronger in low range', WM('N', 3, 3, 1).gain === 0 && WM('L', 0, 2.8, 1).gain === 0 && WM('L', 2, 2.8, 1).gain > WM('L', 1, 2.8, 1).gain && WM('L', 2, 2.8, 0.35).gain > WM('L', 2, 2.8, 0).gain && WM('L', 2, 2.8, 0).gain > 0.03 && WM('L-', 1.2, 1.7, 0.2).gain > 5 * WM('H', 10, 15, 0.2).gain && WM('L', 2, 2.8, 0).f > WM('L', 1, 2.8, 0).f);
  const L = AUDM.atLimiter;
  check('limiter: only at the redline under gas (hysteresis), N at full free rev; never at part gas / below', L(1, 1, false) && !L(0.95, 1, false) && L(0.97, 1, false, true) && !L(1, 0.4, false) && L(0.92, 1, true) && !L(0.92, 0.8, true));
  const VJ = id => JSON.parse(FS_.readFileSync(new URL(`../vehicles/${id}.json`, import.meta.url), 'utf8')), PF = id => AUDM.profileFor(id, VJ(id));
  const F = PF('crawler05'), files = P => [...(P.zones || []), ...(P.zoneRoar ? [P.zoneRoar] : [])].map(e => e[0]).concat(P.crank);
  check('Fango (crawler05): its own idle / rev / roar / crank only, all cut from fango_* takes', files(F).every(f => /fango/.test(f)) && files(F).filter(f => meta[f]).every(f => /clean\/fango_(idle|rev)/.test(meta[f].src)) && files(F).length === 4, files(F).join());
  check('no loop is shared between rigs; pops only on the Bogger, Truggy + Fango', new Set(['crawler02', 'crawler03', 'crawler04', 'crawler05'].flatMap(id => PF(id).zones.map(z => z[0]))).size === ['crawler02', 'crawler03', 'crawler04', 'crawler05'].reduce((n, id) => n + PF(id).zones.length, 0)
    && ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => PF(id).pops).join() === 'crawler02,crawler04,crawler05');
  for (const id of ['crawler02', 'crawler03', 'crawler04', 'crawler05']) {          // every loop audible in its zone plays near its own pitch
    const P = PF(id), e = VJ(id).engine, z = P.zones.map(([, f, at]) => ({ f, at })); let lo = 9, hi = 0;
    for (let rpm = e.idleRpm; rpm <= e.redlineRpm; rpm += 20) { const m = AUDM.zoneMix(z, rpm, e.idleRpm, e.redlineRpm, 1, P.pitchExp, P.voice.rate, P.voice.maxRate); m.gain.forEach((g, i) => { if (g > 0.5) { lo = Math.min(lo, m.rate[i]); hi = Math.max(hi, m.rate[i]); } }); }
    check(`${id}: audible loops stay within rate 0.5-2.1`, lo >= 0.5 && hi <= 2.1, `${lo.toFixed(2)}-${hi.toFixed(2)}`);
    const C = AUDM.CRANKS[P.crank], ct = VJ(id).hardcore.crankTime;
    check(`${id}: crankTime 0.8-1.1 s, crank file has start < loop < catch`, ct >= 0.8 && ct <= 1.1 && C && C.start < C.loop[1] && C.loop[0] < C.loop[1] && C.loop[1] <= C.catch[0] + 1e-9, `${ct}`);
  }
  { const n = 48000, d = Float32Array.from({ length: n }, (_, i) => Math.sin(i / 20)), buf = { sampleRate: 48000, numberOfChannels: 1, length: n, getChannelData: () => d };
    const c = AUDM.crankLoop({ createBuffer: (ch, len, sr) => { const o = new Float32Array(len); return { length: len, sampleRate: sr, duration: len / sr, getChannelData: () => o }; } }, buf, 0.4, 0.9), o = c.b.getChannelData(0);
    check('held crank: plays the file unchanged up to the loop tail, loops at the FILE times, seamless wrap', o[1000] === d[1000] && Math.abs(c.loopStart - 0.4) < 1e-4 && Math.abs(c.loopEnd - 0.9) < 1e-4 && Math.abs(o[o.length - 1] - d[Math.round(0.4 * 48000) - 1]) < 0.03); }
  const G = AUDM.groanDrive, H = AUDM.clinkHit;
  check('suspension: groans need twist + motion, grow with load, silent airborne; clinks only above the rate threshold or on bottom-out, silent airborne; heavier = deeper',
    G(0.4, 1, 1) > 0.4 && G(0.4, 0, 1) === 0 && G(0.05, 2, 1) === 0 && G(0.4, 1, 1.3) > G(0.4, 1, 1) && G(0.4, 1, 1, false) === 0
    && H(2, 0.6, 0.5) === 0 && H(3, 0.6, 0.5) > 0 && H(8, 0.6, 0.5) > 0 && H(2, 0.97, 0.9) >= 0.5 && H(8, 0.97, 0.9, false) === 0 && AUDM.suspPitch(2300) < AUDM.suspPitch(1400) && AUDM.suspPitch(900) > 1);
  for (const id of Object.keys(LEVELS_P2)) { const pal = (LEVELS_P2[id].scenery || {}).pal || 'forest';
    const A = AUDM.AMBIENT[pal]; check(`${id}: ambient biome '${pal}': wind 10-15 %, birds 20-25 % of engine, every 8-30 s`, A && A.wind >= 0.1 && A.wind <= 0.15 && A.birds >= 0.2 && A.birds <= 0.25 && A.every[0] >= 8 && A.every[1] <= 30); }
});
test('audio lint: backfire timing (createPopper) -- overrun = irregular pops that die out, limiter = ragged bursts, none without high revs; every take exists', ['audio', 'lint'], check => {
  const mk = seed => { let r = seed * 9301 + 49297; return () => (r = (r * 9301 + 49297) % 233280) / 233280; };
  // the revs wind down as the rig's own free crank does (vehicle.js freeRev)
  const lift = (gas, rn, secs, seed, id = 'crawler04') => { const e = VEHICLES[id].engine, span = e.redlineRpm - e.idleRpm, p = AUDM.createPopper(mk(seed)), o = []; let r = e.idleRpm + rn * span;
    for (let t = 0; t < secs; t += 1 / 60) p.over(gas, rn, 1 / 60); for (let t = 0; t < 8; t += 1 / 60) { r = freeRev(e, r, e.idleRpm, 0, 1, 1 / 60); const q = (r - e.idleRpm) / span, v = p.over(0, q, 1 / 60); if (v) o.push({ t, rn: q, ...v }); } return { o, p }; };
  const runs = id => Array.from({ length: 60 }, (_, i) => lift(1, 1, 1.5, i + 1, id).o), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const L = runs('crawler04'), n = L.map(l => l.length), gaps = L.flatMap(l => l.slice(1).map((e, i) => e.t - l[i].t)), last = id => avg(runs(id).map(l => l[l.length - 1].t));
  check('after a full-rev pull (Truggy): 2-12 pops, first <= 0.35 s, only while the revs are up (> 10 % of the band)', Math.min(...n) >= 2 && Math.max(...n) <= 12 && L.every(l => l[0].t <= 0.35 && l.every(e => e.rn >= 0.1)), `${Math.min(...n)}-${Math.max(...n)}`);
  check('spread over the decay: the heavy V8s pop longer than the Fango (> 1.2x)', last('crawler02') > 1.2 * last('crawler05') && last('crawler04') > 1.2 * last('crawler05'), ['crawler02', 'crawler04', 'crawler05'].map(i => n2(last(i))).join(' '));
  check('gaps irregular (shortest < 0.2 s, longest > 0.5 s), levels vary > 2x, weaker late than early', Math.min(...gaps) < 0.2 && Math.max(...gaps) > 0.5 && Math.max(...L.flat().map(e => e.k)) > 2 * Math.min(...L.flat().map(e => e.k)) && avg(L.flat().filter(e => e.rn > 0.5).map(e => e.k)) > avg(L.flat().filter(e => e.rn < 0.4).map(e => e.k)));
  check('held at high revs in gear (downhill): the pops still run out within 8 s', (() => { const p = AUDM.createPopper(mk(3)); for (let i = 0; i < 90; i++) p.over(1, 1, 1 / 60); for (let i = 0; i < 480; i++) p.over(0, 0.9, 1 / 60); return !p.running; })());
  check('low revs or part gas: nothing; gas back on ends it', lift(1, 0.6, 2, 1).o.length === 0 && lift(0.5, 1, 2, 1).o.length === 0 && (() => { const { p } = lift(1, 1, 0, 1); for (let i = 0; i < 90; i++) p.over(1, 1, 1 / 60); p.over(0, 1, 1 / 60); p.over(0.5, 0.5, 1 / 60); return !p.running; })());
  const p = AUDM.createPopper(mk(4)); let k = 0, miss = 0; for (let i = 0; i < 400; i++) p.lim() ? k++ : miss++;
  check('limiter: 60-85 % of the cuts pop (ragged, not a machine gun)', k / 400 > 0.6 && k / 400 < 0.85 && miss > 0, (k / 400).toFixed(2));
  const pp = AUDM.ENGINE_PROFILES.fango.pops, files = [...pp.bang, ...pp.tick];
  check('>= 5 bangs + >= 4 ticks, all on disk, the player\'s own clean take among them', pp.bang.length >= 5 && pp.tick.length >= 4 && files.includes('engine/new_rev_backfire.ogg') && files.every(f => FS_.existsSync(new URL('../sfx/' + f, import.meta.url))));
});
test('audio lint: tyre crunch + steering scrub -- by surface, wheel speed and load; quiet dirt; scrub only while the wheels turn, at low speed; takes on disk', ['audio', 'lint'], check => {
  const M = (surface, omega, load = 3000, n = 4) => AUDM.crunchMix(Array.from({ length: 4 }, (_, i) => ({ grounded: i < n, surface, omega, radius: 0.5, load })), 12000), C = AUDM.crunchCat;
  check('surface families', C('rock') === 'rock' && C('scree') === 'gravel' && C('slickclay') === 'mud' && C('dirt') === 'dirt' && C('berm') === 'dirt' && ['wood', 'wetwood', 'ford', 'ice', 'glass', ''].every(n => C(n) === null));
  check('stopped = silent, grows with wheel speed and load, less with wheels in the air, settles at speed', M('rock', 0).rock === 0 && M('rock', 1).rock < M('rock', 3).rock && M('rock', 2, 1500).rock < M('rock', 2, 4500).rock && M('rock', 2, 3000, 2).rock < M('rock', 2).rock && M('rock', 24).rock < 0.5 * M('rock', 4).rock);
  check('wheelspin on the spot crunches (wheel speed, not truck speed); dirt far quieter than gravel', M('gravel', 4).gravel > 0.8 && AUDM.CRUNCH.gain.dirt < 0.4 * AUDM.CRUNCH.gain.gravel);
  const S = AUDM.scrubLevel;
  check('scrub: needs a turning wheel, full at the standing steer rate, gone at speed, unloaded axle silent', S(0, 0) === 0 && S(1.05, 0) > 0.95 && S(1.4, 3) === 0 && S(-1, 0) > 0.9 && S(1, 0, 0) === 0);
  const F = [...Object.entries(AUDM.CRUNCH.takes).flatMap(([k, v]) => v.map(t => `roll_${k}_${t}`)), ...Object.values(AUDM.SCRUB.takes).flat()];
  check('every take on disk', F.every(f => FS_.existsSync(new URL(`../sfx/terrain/tyres/${f}.ogg`, import.meta.url))), F.join());
});
test('fx lint: stall lurch (render only) -- running -> stalled kicks a nose-down pitch ~stallDeg that rocks back and settles; key-off does not', ['fx', 'lint'], check => {
  const FX = FXMOD.createBodyFx(), T = TUNING.fx.body, I = { on: true, stalled: false, rpm: 800, idleRpm: 800, torque: 0, mass: 1500 };
  for (let i = 0; i < 60; i++) FX.step(I, 1 / 60);
  I.on = false; I.stalled = true; let mn = 0, mx = 0, end = 0;
  for (let i = 0; i < 180; i++) { const o = FX.step(I, 1 / 60); mn = Math.min(mn, o.lurch); mx = Math.max(mx, o.lurch); end = o.lurch; }
  const deg = x => x * 180 / Math.PI;
  check('first swing nose-down ~stallDeg (+-25 %)', Math.abs(-deg(mn) / T.stallDeg - 1) < 0.25, `${deg(mn).toFixed(2)} deg`);
  check('rocks back (overshoot nose-up) then settles < 0.05 deg in 3 s', mx > 0 && Math.abs(deg(end)) < 0.05, `${deg(mx).toFixed(2)} / ${deg(end).toFixed(3)}`);
  const K = FXMOD.createBodyFx(), J = { ...I, on: true, stalled: false };
  for (let i = 0; i < 30; i++) K.step(J, 1 / 60);
  J.on = false; let k = 0; for (let i = 0; i < 60; i++) k = Math.max(k, Math.abs(K.step(J, 1 / 60).lurch));
  check('key-off: no lurch', k === 0, k);
});
test('fx lint: engine start (render only) -- body ROLL only: starter tremor, then one damped twist as it catches (no hop, no pitch, no swing back), one puff; warm is milder than cold; an instant start (respawn) moves nothing', ['fx', 'lint'], check => {
  const T = TUNING.fx.body, D = Math.PI / 180, I = { on: false, cranking: true, rpm: 300, idleRpm: 800, torque: 0, torqueMax: 400, mass: 1400 };
  const start = (F, crank, off = 0.5) => { let puffs = 0, pk = 0, tp = 0, back = 0, late = 0, trem = 0, other = 0, o; Object.assign(I, { on: false, cranking: crank, rpm: 300 });
    for (let t = 0; t < off; t += 1 / 60) { o = F.step(I, 1 / 60); trem = Math.max(trem, Math.abs(o.twist)); } Object.assign(I, { on: true, cranking: false, rpm: 800 });
    for (let i = 0; i < 120; i++) { o = F.step(I, 1 / 60); if (o.caught) puffs++; const a = -o.twist / D; if (a > pk) { pk = a; tp = i / 60; } if (i > 6) back = Math.max(back, -a); if (i > 30) late = Math.max(late, Math.abs(a)); other = Math.max(other, Math.abs(o.lurch), Math.abs(o.dy)); }
    return { puffs, pk, tp, back, late, trem: trem / D, other }; };
  const F = FXMOD.createBodyFx(), c = start(F, true); for (let i = 0; i < 60 * 50; i++) F.step(I, 1 / 60);
  const w = start(F, true), r = start(FXMOD.createBodyFx(), false);
  check('cold: peak 1-2 deg within 0.12 s, hardly any swing back (< 0.2 deg), < 0.2 deg after 0.5 s, one puff', c.puffs === 1 && c.pk > 1 && c.pk < 2 && c.tp <= 0.12 && c.back < 0.2 && c.late < 0.2, JSON.stringify(c));
  check('tremor while cranking is tiny (0.05-0.2 deg); nothing pitches or hops', c.trem > 0.05 && c.trem < 0.2 && c.other === 0, JSON.stringify(c));
  check('warm: milder twist, smoother after it', w.pk < 0.75 * c.pk && w.late < c.late, JSON.stringify(w));
  check('no crank: nothing', r.puffs === 0 && r.pk === 0 && r.trem === 0, JSON.stringify(r));
});
test('fx lint: exhaust soot -- black only floored + held down at low rpm in gear; normal driving, free revs, N, light gas and a dead engine stay clean', ['fx', 'lint'], check => {
  const f = (throttle, rpm, o = {}) => FXMOD.sootOf({ engineOn: true, gear: 'H', throttle, rpm, ...o }, 5000);
  check('floored + bogged = black', f(1, 1900) > 0.95 && f(1, 2250) > 0.95);
  check('everything else = clean', f(0.5, 1900) === 0 && f(1, 3600) === 0 && f(1, 5000) === 0 && f(1, 1900, { gear: 'N' }) === 0 && f(1, 1900, { neutral: true }) === 0 && f(1, 1900, { engineOn: false }) === 0 && f(0, 800) === 0);
});
test('fx lint: lamp level -- 1 running at any rpm, 65 % stalled, dips while cranking, flickers only while lugging toward a stall', ['fx', 'lint'], check => {
  const L = FXMOD.lampLevel, v = (o, h = {}) => ({ engineOn: true, stalled: false, rpm: 900, ...o, hardcore: { lugStall: 0, cranking: false, ...h } });
  const span = q => { let a = 9, b = -9; for (let t = 0; t < 4; t += 1 / 60) { const k = L(q, t); a = Math.min(a, k); b = Math.max(b, k); } return [a, b]; };
  check('running: exactly 1 at every rpm', [700, 900, 3000, 6000].every(rpm => { const [a, b] = span(v({ rpm })); return a === 1 && b === 1; }));
  check('stalled 0.65, key off 0', L(v({ engineOn: false, stalled: true }), 1) === 0.65 && L(v({ engineOn: false }), 1) === 0);
  const c = span(v({ engineOn: false, stalled: true }, { cranking: true })), g = span(v({}, { lugStall: 0.6 })), g0 = span(v({}, { lugStall: 0.05 }));
  check('cranking: below the stall level, pulsing', c[1] < 0.65 && c[1] - c[0] > 0.1, c.join(' - '));
  check('lugging: subtle flicker (dips <= 30 %), none below the lug threshold', g[0] >= 0.7 && g[1] - g[0] > 0.1 && g0[0] === 1, g.join(' - '));
});
test('key + spawn: the key must be held crankTime to start (early release = short crank, no start, latched for bots); spawn in N holds on a 20° slope until the first gas in gear; N picked later rolls', ['drivetrain', 'smoke'], check => {
  const D = Math.PI / 180, bad = [];
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const phys = new PhysicsWorld(flat()), car = new Vehicle(phys, cfg, { x: 0, y: 0 }), c = car.controls, T = cfg.hardcore.crankTime; run(phys, 0.3);
    const ev = t => phys.events.splice(0).filter(e => e.type === t).length;
    c.keyHeld = true; c.ignition++; run(phys, 0.5 * T); c.keyHeld = false; run(phys, 2);
    if (car.getState().engineOn || car.getState().hardcore.cranking || phys.events.filter(e => e.type === 'crank-abort').length !== 1) bad.push(`${id}: early release`);
    ev(''); c.keyHeld = true; c.ignition++; let t = 0; run(phys, 3, i => { t = i / SPS; return !car.getState().engineOn; });
    if (Math.abs(t - T) > 0.05) bad.push(`${id}: caught after ${n2(t)} s, want ${T}`);
    run(phys, 1); if (!car.getState().engineOn) bad.push(`${id}: still holding the key shut it off`);
  }
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const tn = Math.tan(20 * D), x = SLOPE_X0 + 20, phys = new PhysicsWorld(slope(20)), car = new Vehicle(phys, cfg, { x, y: (x - SLOPE_X0) * tn, angle: 20 * D }), c = car.controls;
    c.gate = 'N'; run(phys, 1); const x0 = car.getState().x; c.ignition++; run(phys, 2.5); c.throttle = 0.6; run(phys, 1); const rev = car.getState().rpm; c.throttle = 0; run(phys, 0.5); c.gate = 'L'; run(phys, 2);
    const d = car.getState().x - x0; c.gate = 'N'; run(phys, 2); const roll = car.getState().x - x0;
    if (Math.abs(d) > 0.03 || rev < 1.5 * cfg.engine.idleRpm || roll > -0.5) bad.push(`${id}: held ${n3(d)} m, rev ${n2(rev)}, N later ${n2(roll)} m`);
  }
  check('held key starts, early release does not; N spawn holds', !bad.length, bad.join('; '));
});
test('tyre spring: one per tyre, shared by its contacts -- parked on a joint of two ground segments no wheel hops (every rig, shallow dip / crest joints + the level02 start)', ['suspension', 'smoke'], check => {
  const hop = (lv, cfg, spawn) => { const phys = new PhysicsWorld(lv), car = new Vehicle(phys, cfg, spawn); car.controls.brake = 1; run(phys, 4); const a = [], b = []; let two = 0;
    run(phys, 1, () => car.getState().wheels.forEach((w, i) => { a[i] = Math.min(a[i] ?? 1e9, w.y); b[i] = Math.max(b[i] ?? -1e9, w.y); if (w.contacts.length > 1) two++; })); return { mm: 1000 * Math.max(...b.map((v, i) => v - a[i])), two }; };
  let two = 0;
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const xr = cfg.axles[1].mount[0], r = { start: hop(LEVELS.level02, cfg, LEVELS.level02.spawn) };
    for (const [n, k] of [['dip', 0.01], ['crest', -0.01]]) for (const dx of [-0.004, 0.004]) r[n + dx] = hop({ ground: [{ surface: 'dirt', points: [[-40, 0], [xr + dx, 0], [40, k * (40 - xr)]] }] }, cfg, { x: 0, y: 0 });
    for (const q of Object.values(r)) two += q.two;
    check(`${id}: every wheel still (< 0.5 mm in 1 s)`, Object.values(r).every(q => q.mm < 0.5), Object.entries(r).map(([k, q]) => `${k} ${n2(q.mm)}`).join(', '));
  }
  check('the fixtures do park tyres on two contacts', two > 0, two);
});
test('overheated climb: limp power and missed slots sag the pull smoothly (no shoves); on loose scree easing the gas is what frees a spinning truck', ['damage', 'full'], check => {
  const lv = { ground: [{ surface: 'scree', points: [[-60, 0], [0, 0], [400, 160]] }], surfaces: { scree: { mu: 0.5, rr: 0.04 } } };
  const go = (gas, heat) => { const phys = new PhysicsWorld(lv), car = new Vehicle(phys, VEHICLES.crawler04, { x: 12, y: 4.8, angle: Math.atan(0.4) }), c = car.controls; car.startEngine(); c.gate = 'L+'; c.fourWD = c.lockF = c.lockR = true; c.brake = 1; run(phys, 1.5);
    const x0 = car.getState().x; c.brake = 0; c.throttle = gas; car.hc.engine = heat; const pw = [], v = []; run(phys, 8, i => { if (i % Math.round(SPS / 10) === 0) { const s = car.getState(); pw.push(s.hardcore.power); v.push(s.speed); } }); return { dx: car.getState().x - x0, hot: car.hc.engineHot, pw, v }; };
  const h = go(1, 0.98), step = a => Math.max(...a.slice(1).map((q, i) => Math.abs(q - a[i]))), acc = h.v.slice(8).map((q, i, a) => (i ? (q - a[i - 1]) * 10 : 0));
  check('full gas at the boil: overheats, power never steps > 0.3 in 0.1 s, ends in limp', h.hot && step(h.pw) <= 0.3 && h.pw[h.pw.length - 1] < 0.5, `step ${n2(step(h.pw))}, end ${n2(h.pw[h.pw.length - 1])}`);
  check('no shoves: acceleration never jumps > 1 m/s² between 0.1 s slots', step(acc) <= 1, n2(step(acc)));
  const easy = Math.max(...[0.4, 0.45].map(g => go(g, 0).dx)), full = go(1, 0).dx;
  check('cold: 40-45 % gas climbs further than full gas', easy > full + 1, `${n2(easy)} vs ${n2(full)} m`);
});
test('crank: an empty tank churns for as long as the key is held and never catches (fuel arriving: it does); a hot engine cranks longer with stumbles and always catches, hotter = longer', ['drivetrain', 'smoke'], check => {
  const bad = [];
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const mk = () => { const phys = new PhysicsWorld(flat()), car = new Vehicle(phys, cfg, { x: 0, y: 0 }); run(phys, 0.3); phys.events.length = 0; return { phys, car, c: car.controls, n: t => phys.events.filter(e => e.type === t).length }; };
    const d = mk(); d.car.hc.fuel = 0; d.car.hc.dry = true; d.c.keyHeld = true; d.c.ignition++; let churn = true; run(d.phys, 8, () => { if (d.phys.time > 0.5 && !d.car.getState().hardcore.cranking) churn = false; });
    if (!churn || d.car.getState().engineOn || d.n('no-start')) bad.push(`${id}: dry crank stopped by itself`);
    d.c.keyHeld = false; run(d.phys, 0.2); if (d.car.getState().hardcore.cranking || d.n('no-start') !== 1 || !d.car.getState().hardcore.noStart) bad.push(`${id}: dry release`);
    d.c.keyHeld = true; d.c.ignition++; run(d.phys, 3); d.car.hc.fuel = 0.5; d.car.hc.dry = false; run(d.phys, 0.2); if (!d.car.getState().engineOn) bad.push(`${id}: fuel arrived, no catch`);
    const hold = (heat, hot) => { const h = mk(); h.car.hc.engine = heat; h.car.hc.engineHot = hot; h.c.keyHeld = true; h.c.ignition++; let t = -1; run(h.phys, 6, i => { if (h.car.getState().engineOn) { t = i / SPS; return false; } }); return { t, cough: h.n('crank-cough') }; };
    const c0 = hold(0, false), c1 = hold(0.5, false), c2 = hold(1, true);
    if (!(c0.cough === 0 && c1.cough >= 1 && c2.cough > c1.cough && c0.t > 0 && c1.t > c0.t + 0.3 && c2.t > c1.t && c2.t < 3.5)) bad.push(`${id}: cold ${JSON.stringify(c0)} warm ${JSON.stringify(c1)} hot ${JSON.stringify(c2)}`);
  }
  check('every rig', !bad.length, bad.join('; '));
});
test('steering rate: wheels move from the first step, centre -> full lock ~0.4 s rolling, slower standing, never past the rate limit', ['steering', 'smoke'], check => {
  const bad = [];
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const go = v0 => { const phys = new PhysicsWorld(flat()), car = new Vehicle(phys, cfg, { x: 0, y: 0 }), c = car.controls; car.startEngine(); c.gate = 'L+'; run(phys, 0.5); c.throttle = v0 ? 0.7 : 0; if (!v0) c.brake = 1; run(phys, v0 ? 3 : 0.5);
      c.steer = 1; let first = 0, t90 = 0, peak = 0, last = 0; run(phys, 1.2, i => { const s = car.getState(), r = (s.steer - last) * SPS; if (i === 0) first = s.steer; peak = Math.max(peak, r); last = s.steer; if (!t90 && s.steer > 0.995 * s.steerMax) { t90 = (i + 1) / SPS; } }); return { first, t: t90, peak, v: car.getState().speed }; };
    const m = go(true), p = go(false);
    if (!(m.first > 0 && p.first > 0 && m.t > 0.33 && m.t < 0.47 && p.t > m.t * 1.15 && p.t < 0.65)) bad.push(`${id}: rolling ${n2(m.t)} s (${n2(m.v)} m/s), standing ${n2(p.t)} s, first step ${n3(m.first)}`);
  }
  check('every rig', !bad.length, bad.join('; '));
});
test('engine heat: load x rpm - cooling: floored 2WD wheelspin climb in L overheats (20-60 s), careful 4WD crawl up 15° and H cruising / flat out stay cold', ['damage', 'full'], check => {
  const drive = (id, lv, gate, w4, secs, gas) => { const phys = new PhysicsWorld(lv), car = new Vehicle(phys, VEHICLES[id], { x: 0, y: 0 }), c = car.controls; car.startEngine(); c.gate = gate; c.fourWD = c.lockR = w4; run(phys, 1);
    let hot = null, pk = 0; run(phys, secs, i => { const s = car.getState(); c.throttle = gas(s); pk = Math.max(pk, s.hardcore.engineHeat); if (s.hardcore.engineHot) hot = i / SPS; return hot == null; }); return { hot, pk }; };
  const climb = (surface, deg) => ({ ground: [{ surface, points: [[-60, 0], [8, 0], [900, 892 * Math.tan(deg * Math.PI / 180)]] }] });
  for (const id of ['crawler01', 'crawler04']) {
    const a = drive(id, climb('mud', 20), 'L', false, 70, () => 1), b = drive(id, climb('rock', 15), 'L-', true, 40, s => (s.speed < 1.1 ? 0.5 : 0.1)), h = drive(id, flat('dirt'), 'H', false, 40, () => 1);
    check(`${id}: wheelspin climb hot in 20-60 s`, a.hot >= 20 && a.hot <= 60, `${a.hot} s`);
    check(`${id}: careful crawl <= 0.1, H flat out <= 0.1`, b.pk <= 0.1 && h.pk <= 0.1, `${n2(b.pk)} ${n2(h.pk)}`);
  }
});
test('lint: every assets/gl manifest file exists, sorted into a type folder (sky / layers / ground / rock / wood / wheels / water / props)', ['content', 'lint'], check => {
  const base = new URL('../assets/gl/', import.meta.url), man = JSON.parse(FS_.readFileSync(new URL('manifest.json', base), 'utf8'));
  let n = 0;
  for (const [k, e] of Object.entries(man)) for (const key of ['file', 'normal', 'disp']) if (e && e[key]) {
    n++; check(`${k}.${key} ${e[key]}`, /^(sky|layers|ground|rock|wood|wheels|water|props)\/[\w.-]+$/.test(e[key]) && FS_.existsSync(new URL(e[key], base)));
  }
  check('manifest lists >= 50 files', n >= 50, n);
  const loose = FS_.readdirSync(base).filter(f => /\.(webp|bin|png)$/.test(f));
  check('no loose files in assets/gl root', loose.length === 0, loose.join(','));
});
test('lint: every rule fires on a bad fixture (and the clean level passes)', ['content', 'lint'], check => {
  const ctx = { vehicles: VEHICLES, strings: STRINGS, icons: ICONS_C, vehicleIds: Object.keys(VEHICLES) }, base = LEVELS.level02;
  const rows = lv => LINT.lintLevel('fx', lv, ctx), fails = (lv, rule) => rows(lv).filter(r => !r.ok).map(r => r.rule).includes(rule);
  check('clean fixture (level02) passes every rule', rows(clone(base)).every(r => r.ok), rows(clone(base)).filter(r => !r.ok).map(r => r.rule).join(','));
  const sp = base.spawn.x, mut = (rule, fn) => { const lv = clone(base); fn(lv); check(`rule ${rule} fires`, fails(lv, rule)); };
  { // slope-grip (warn-only): a 2 m dirt stretch at 45° (> atan 0.85 = 40.4°) is listed, the lint still passes; 35° dirt is clean
    const ramp = deg => ({ ...clone(base), surfaces: {}, zones: [], ground: [{ surface: 'dirt', points: [[-20, 0], [sp + 30, 0], [sp + 32, 2 * Math.tan(deg * Math.PI / 180)], [base.finish.x + 20, 2 * Math.tan(deg * Math.PI / 180)]] }] });
    const s45 = LINT.steepSlopes(ramp(45)), s35 = LINT.steepSlopes(ramp(35)), row = LINT.lintLevel('fx', ramp(45), ctx).find(r => r.rule === 'slope-grip');
    check('rule slope-grip lists a sustained slope over its surface grip (warn, never fails): 45° dirt listed, 35° dirt clean', s45.length === 1 && Math.abs(s45[0].cap - 40.36) < 0.05 && s45[0].surface === 'dirt' && s35.length === 0 && row && row.ok && row.warn, JSON.stringify(s45).slice(0, 160));
  }
  mut('stages', lv => lv.stages.pop());
  mut('length', lv => { lv.finish.x = sp + 100; });
  mut('section-len', lv => { lv.stages[2].x = lv.stages[1].x + 10; });
  mut('flats', lv => { lv.ground = [{ surface: 'rock', points: [[-200, 0], [lv.finish.x + 50, 0]] }]; lv.rough = []; lv.bridges = []; lv.checkpoints = []; });
  mut('rough', lv => { lv.rough = [{ x0: 20, x1: 30, amp: 0.9, style: 'lumps' }]; });
  mut('relief', lv => { lv.fields = [{ x0: 20, x1: 30, size: 0.9 }]; });
  mut('kit', lv => { lv.zones = []; });
  mut('line-choice', lv => { lv.logs = []; lv.zones = []; });
  mut('faces', lv => { lv.zones.push({ x0: 120, x1: 130, dy: 1.0, surface: lv.zones[0].surface }); });
  mut('step-height', lv => { lv.zones.push({ x0: 120, x1: 130, dy: 3.0, surface: lv.zones[0].surface }); lv.anchors.push({ x: 125, y: 0, name: 'T' }); lv.obstacles = [{ x: 120, kind: 'wall', tag: 'winch-required', anchor: 125 }]; });
  mut('gap', lv => { const r = lv.ground.find(g => g.points[0][0] < 150 && g.points.at(-1)[0] > 151); if (!r) throw new Error('fixture: no run at x 150'); const i = r.points.findIndex(q => q[0] > 150), y = LX.groundYOf(lv, 150); r.points.splice(i, 0, [150, y], [150.1, y - 1], [150.9, y - 1], [151, y]); });
  mut('anchors', lv => { lv.anchors = [0, 1, 2, 3].map(k => ({ x: 120 + k, y: 0 })); });
  mut('anchor-dist', lv => { lv.obstacles = [{ x: lv.anchors[0].x - 30, kind: 'wall', tag: 'winch-required', anchor: lv.anchors[0].x }]; });
  mut('bridge-wood', lv => { lv.bridges[0].wood = 'oak'; });
  mut('bridge-wood', lv => { delete lv.bridges[1].wood; });
  mut('signs', lv => { lv.signs = [{ x: 30, layer: 'far', icon: 'flag', text: 'LITERAL' }, { x: 40, layer: 'far', icon: 'flag', key: 'sign.nope' }]; });
  mut('checkpoints+edges', lv => { lv.checkpoints = [{ x: 60 }]; lv.edges = [{ x0: 5, x1: 2, type: 'lip' }]; });
  mut('fuel-plan', lv => { lv.finish.x = sp + 1500; });
  mut('stuck-tips', lv => { lv.stages[0].stuck = 'x'.repeat(80); });
  const tut = clone(base); tut.tutorial = true; tut.signs = []; tut.checkpoints = [];
  check('rule section-kit fires (tutorial: a checkpoint + a sign in every section)', fails(tut, 'section-kit'));
  const long = { ...STRINGS, 'sign.long': 'THIRTEEN CHARS', 'sign.low': 'lower' }, sg = LX.checkSigns({ signs: [{ x: 1, layer: 'far', icon: 'flag', key: 'sign.long' }, { x: 2, layer: 'far', icon: 'flag', key: 'sign.low' }, { x: 3, layer: 'far', icon: 'flag', key: 'sign.4wd' }] }, ICONS_C, long);
  check('strings: key text > 12 ch or lower case flagged, a valid key passes', !sg[0].ok && !sg[1].ok && sg[2].ok, sg.map(g => g.why.join('/') || 'ok').join(' | '));
  const g = LINT.lintGlobal({ ...LINT_DATA, fallback: { ...FALLBACK_MANIFEST, levels: FALLBACK_MANIFEST.levels.slice(1) }, strings: { ...STRINGS, 'sign.x': 'WAY TOO LONG FOR A SIGN' } }).filter(r => !r.ok).map(r => r.rule);
  check('manifest mirror + strings en rules fire', g.includes('mirror') && g.includes('en'), g.join(','));
});


// ---- 11c. determinism on recorded input (future ghost replays: the sim must stay deterministic) --------------------------
// A policy run RECORDS the controls every base step; two replays of that stream (same level, same rig) must end bit-identical
// in position, fuel, damage, time and the whole body / rut hash. Math.random and Date.now throw while the sim steps.
const DEV_DET = await loadJSON('../levels/dev_prep.json');
const DEV_ROCKS_DET = await loadJSON('../levels/dev_rocks.json');
test('determinism: a recorded input stream replayed twice ends in the identical state (position, fuel, damage, time) on a level with rough + water + ruts', ['determinism', 'smoke'], check => {
  const CK = ['throttle', 'brake', 'reverse', 'fourWD', 'lockF', 'lockR', 'low', 'range', 'winch', 'steer', 'ignition'];
  const scale = isNode && process.env.O2D_DET_SECS ? +process.env.O2D_DET_SECS / 10 : 1;   // dev: O2D_DET_SECS = seconds of the longer runs
  const fp = (phys, car) => { const s = car.getState(); return { hash: phys.hash(), t: phys.time, steps: phys.stepCount, x: s.x, y: s.y, z: s.z, angle: s.angle, fuel: s.fuel, hc: JSON.stringify(car.hc), shock: s.hardcore.shock.join() }; };
  const diff0 = (X, Y) => Object.keys(X).filter(k => X[k] !== Y[k]).join(','), diff = diff0;
  const trapped = fn => { const R = Math.random, D = Date.now; Math.random = () => { throw new Error('Math.random in the sim'); }; Date.now = () => { throw new Error('Date.now in the sim'); }; try { return fn(); } finally { Math.random = R; Date.now = D; } };
  for (const [name, lv, cfg, x0, secs] of [['level02 spawn + Jeep', LEVELS.level02, VEHICLES.crawler01, null, 8], ['dev_prep ford x 51 + Buggy', DEV_DET, VEHICLES.crawler03, 51, 10], ['dev_prep rough x 122 + Hippo', DEV_DET, VEHICLES.crawler02, 122, 8], ['dev_rocks boulder field x 24 + Frog', DEV_ROCKS_DET, VEHICLES.crawler03, 23.5, 8]]) {
    const spawn = x0 == null ? lv.spawn : { x: x0, y: LX.groundYOf(lv, x0) + 0.6, angle: 0 }, n = Math.round(secs * scale * SPS), rec = [];
    // record: steering line planner, gas pulsed, gears cycling, 4WD + lockers on, winch pulses, a full-gas burst, a key re-crank
    const { phys, car } = make(lv, spawn, cfg), c = car.controls, line = linePlanner(lv, car);
    const A = trapped(() => {
      for (let i = 0; i < n; i++) {
        const t = i / SPS, s = car.getState();
        c.throttle = t % 6 < 4 ? 0.55 : t % 6 < 5 ? 1 : 0; c.brake = t % 6 > 5.2 ? 0.6 : 0; c.fourWD = t > 1; c.lockR = t > 2 && t < 7; c.lockF = t > 3 && t < 5;
        c.range = t < 4 ? 'L' : t < 6 ? 'L-' : 'L+'; c.winch = t > 6.5 && t < 7.5 ? 1 : 0; if (i === Math.round(5 * SPS)) c.ignition++;
        line(s);
        rec.push(CK.map(k => c[k]));
        phys.stepFixed();
      }
      return fp(phys, car);
    });
    const replay = () => { const R = make(lv, spawn, cfg); return trapped(() => { for (let i = 0; i < n; i++) { CK.forEach((k, j) => { R.car.controls[k] = rec[i][j]; }); R.phys.stepFixed(); } return fp(R.phys, R.car); }); };
    const B = replay(), C = replay();
    if (x0 == null) {                                                // the check can fail: one flipped input (full throttle for 1 s) must change the fingerprint; the traps throw
      const R = make(lv, spawn, cfg), D = trapped(() => { for (let i = 0; i < n; i++) { CK.forEach((k, j) => { R.car.controls[k] = rec[i][j]; }); if (i > 2 * SPS && i < 3 * SPS) R.car.controls.throttle = 1; R.phys.stepFixed(); } return fp(R.phys, R.car); });
      let thrown = 0; trapped(() => { try { Math.random(); } catch (_) { thrown++; } try { Date.now(); } catch (_) { thrown++; } });
      check('sensitivity: one changed input changes the fingerprint; Math.random / Date.now traps throw', !!diff0(A, D) && thrown === 2, `diff ${diff0(A, D)}`);
    }
    check(`${name}: ${n} steps, replay 1 == recording == replay 2 (state, fuel, damage, time, hash)`, !diff(A, B) && !diff(B, C) && A.x > spawn.x + 1,
      `x ${n2(A.x)} z ${n2(A.z)} fuel ${n3(A.fuel)} t ${n2(A.t)} hash ${A.hash}${diff(A, B) ? ' DIFF ' + diff(A, B) : ''}${diff(B, C) ? ' DIFF2 ' + diff(B, C) : ''}`);
  }
});

// ---- 13. save module, input actions, stars, field-repair kit, drivable floor, tow, no soft-lock -------------------------------
const SV = await import('../engine/save.js');
const AC = await import('../engine/actions.js');
const RR = await import('../engine/runrules.js');
const RMATH = await import('../engine/render-math.js'), RMATH_LOOK = (await import('../engine/fx.js')).lookAhead;
const { applyDriveFloor } = await import('../engine/vehicle.js');
const HUD_R = await import('../engine/hud.js');

test('save: versioned schema, migrate(), legacy keys imported once (bests, unlocks, settings), records keep the best, stats, junk / blocked storage', ['save', 'lint'], check => {
  const ids = () => 'p-test';
  // (a) fresh: versioned, a profile id, saved
  const mem = SV.memoryAdapter(), s0 = new SV.Save(mem, { idGen: ids });
  check('fresh save: version, profile, written to the adapter', s0.data.version === SV.SAVE_VERSION && s0.profile === 'p-test' && JSON.parse(mem.get(SV.SAVE_KEY)).profile === 'p-test');
  // (b) migrate: junk / unknown fields are dropped, a newer version is left alone
  const m = SV.migrate({ version: 0, levels: { a: { bits: { x: 15, y: 'no' }, time: 'bad', kitUses: -3 } }, unlocks: { a: 1, b: 0 }, stats: { k: 2, z: 'q' }, junk: 1 }, ids);
  check('migrate cleans junk (bits masked to 3, bad time dropped, negative kit uses 0, false unlocks gone)', m.version === 1 && m.levels.a.bits.x === 7 && !('y' in m.levels.a.bits) && m.levels.a.time === undefined && m.levels.a.kitUses === 0 && m.unlocks.a && !m.unlocks.b && m.stats.k === 2 && !('z' in m.stats) && !('junk' in m));
  check('a newer save version is never rewritten', SV.migrate({ version: 99, x: 1 })._future === true);
  // (c) legacy: o2d.bests / o2d.unlocksDone / settings folded in, old keys removed after the new blob reads back
  const old = SV.memoryAdapter({ 'o2d.bests': JSON.stringify({ L1: { time: 61.5, vehicle: 'Jeep', score: 900, vs: { crawler01: 900, crawler03: 700 } }, L2: { time: 80 } }),
    'o2d.unlocksDone': JSON.stringify({ L1: true }), 'o2d.cam': '2D', 'o2d.vehicle': 'crawler02', 'o2d.gfx': 'x' });
  const s1 = new SV.Save(old, { idGen: ids });
  check('legacy bests -> time, vehicle name, score, per-truck star bits (900 = 3, 700 = 2), old time-only best = 1 star on every truck', s1.level('L1').time === 61.5 && s1.level('L1').timeVehicle === 'Jeep' && s1.stars('L1', 'crawler01') === 3 && s1.stars('L1', 'crawler03') === 2 && s1.stars('L1', 'crawler02') === 0 && s1.stars('L2', 'anything') === 1,
    JSON.stringify(s1.level('L1')));
  check('legacy unlocks + settings imported; o2d.* legacy keys removed', s1.unlocked('L1') && !s1.unlocked('L2') && s1.setting('o2d.cam') === '2D' && s1.setting('o2d.vehicle') === 'crawler02' && ['o2d.bests', 'o2d.unlocksDone', 'o2d.cam', 'o2d.vehicle', 'o2d.gfx'].every(k => old.get(k) == null));
  const s1b = new SV.Save(old, { idGen: () => 'other' });
  check('reload keeps everything (same profile id)', s1b.profile === 'p-test' && s1b.level('L1').time === 61.5 && s1b.setting('o2d.cam') === '2D');
  // (d) records keep the best of each; stars union per truck
  const s2 = new SV.Save(SV.memoryAdapter(), { idGen: ids });
  const r1 = s2.record('L', { vehicle: 'v1', vehicleName: 'One', time: 100, burned: 0.3, damage: 0.4, score: 700, bits: 1, kitUses: 1 });
  const r2 = s2.record('L', { vehicle: 'v1', vehicleName: 'One', time: 120, burned: 0.2, damage: 0.1, score: 600, bits: 6, kitUses: 0 });
  const L = s2.level('L');
  check('first run is a new best; slower run is not', r1.isNew && r1.prev === null && !r2.isNew && r2.prev === 100);
  check('records: best time 100, LOWEST burned 0.2, LOWEST damage 0.1, best score 700, kit uses 1, runs 2', L.time === 100 && L.burned === 0.2 && L.damage === 0.1 && L.score === 700 && L.kitUses === 1 && L.runs === 2, JSON.stringify(L));
  check('stars union per truck (1 | 6 = 3 stars); another truck has none; menu view', s2.stars('L', 'v1') === 3 && s2.stars('L', 'v2') === 0 && s2.bests().L.stars.v1 === 3 && s2.bests().L.vehicle === 'One');
  // (e) stats + kit use + unlock persist through the adapter
  s2.bump('tows'); s2.bump('tows', 2); s2.addKitUse('L'); s2.unlock('L'); s2.setSetting('o2d.ui', '{"a":1}');
  const s3 = new SV.Save(s2.adapter, { idGen: ids });
  check('stats counter map, kit uses, unlocks, settings persist', s3.stat('tows') === 3 && s3.stat('kitUses') === 1 && s3.level('L').kitUses === 2 && s3.unlocked('L') && s3.setting('o2d.ui') === '{"a":1}' && s3.stat('nothing') === 0);
  // (f) corrupt / throwing storage never throws
  const bad = { get() { throw new Error('blocked'); }, set() { throw new Error('blocked'); }, remove() { throw new Error('blocked'); } };
  let ok = true; try { const s = new SV.Save(bad, { idGen: ids }); s.record('L', { vehicle: 'v', time: 1, bits: 1 }); s.bump('x'); } catch (_) { ok = false; }
  const junk = new SV.Save(SV.memoryAdapter({ 'o2d.save': '{{{' }), { idGen: ids });
  check('blocked storage + corrupt blob: no throw, fresh save', ok && junk.profile === 'p-test' && junk.data.version === 1);
});

test('actions: controls map to named actions (tap / hold), keys, unsubscribe; tow = hold only', ['actions', 'lint'], check => {
  let now = 0, q = [];
  const timer = { set: (f, ms) => { q.push({ f, at: now + ms }); return q.length - 1; }, clear: h => { if (q[h]) q[h] = null; } };
  const adv = ms => { now += ms; for (const t of q) if (t && t.at <= now) { const f = t.f; q[q.indexOf(t)] = null; f(); } };
  const A = AC.createActions({ timer }), got = [];
  for (const n of AC.ACTIONS) A.on(n, e => got.push(`${e.name}:${e.phase}`));
  A.press('reset'); adv(100); const r1 = A.release('reset');
  check('RESET tap -> kit (tap)', r1 === 'tap' && got.join() === 'kit:tap', got.join());
  got.length = 0; A.press('reset'); adv(900); const r2 = A.release('reset');
  check('RESET hold 800 ms -> restart once, no kit on release', r2 === 'hold' && got.join() === 'restart:hold', got.join());
  got.length = 0; A.press('tow'); adv(500); const r3 = A.release('tow'); adv(2000);
  check('TOW released early -> nothing (no tap action, timer cancelled)', r3 === null && got.length === 0, got.join());
  A.press('tow'); adv(AC.CONTROLS.tow.ms + 5); A.release('tow');
  check('TOW held -> tow once', got.join() === 'tow:hold', got.join());
  got.length = 0; A.key('KeyR', false, true); A.key('KeyR', true, true); A.key('KeyT', false, true); adv(1300); A.key('KeyT', false, false);
  check('keys: R = kit, Shift+R = restart, T hold = tow', got.join() === 'kit:fire,restart:fire,tow:hold', got.join());
  check('unknown control / key do nothing', !A.press('nope') && A.release('nope') === null && !A.key('KeyQ', false, true));
  const off = A.on('kit', () => got.push('late')); off(); got.length = 0; A.fire('kit');
  check('unsubscribe works', !got.includes('late'));
});

test('stars: finish / fuel target / under par are three own goals; a tow voids par; score is only a record', ['stars', 'lint'], check => {
  const lv = { spawn: { x: 2 }, finish: { x: 247 }, par: 200 }, tgt = RR.fuelTarget(lv);
  check('fuel target default = TUNING.run.fuelTargetK x fuelRef; level `fuelTarget` overrides; par default length / 1.2', Math.abs(tgt - TUNING.run.fuelTargetK * LX.fuelRef(lv)) < 1e-9 && RR.fuelTarget({ ...lv, fuelTarget: 0.1 }) === 0.1 && Math.abs(RR.parOf({ spawn: { x: 0 }, finish: { x: 120 } }) - 100) < 1e-9);
  const bits = o => RR.goalBits(RR.runGoals({ time: 150, par: 200, burned: tgt / 2, target: tgt, ...o }));
  check('finish only (slow + thirsty) = 1 star; each other goal is its own star', bits({ time: 300, burned: tgt * 2 }) === 1 && bits({ time: 300 }) === 3 && bits({ burned: tgt * 2 }) === 5 && bits({}) === 7);
  check('boundaries: time == par and burned == target count', bits({ time: 200, burned: tgt }) === 7);
  check('a tow voids the par star only; a dry run never meets the fuel goal', bits({ towed: true }) === 3 && bits({ dry: true }) === 5);
  check('star count of bits', SV.starCount(0) === 0 && SV.starCount(5) === 2 && SV.starCount(7) === 3);
  const sc = HUD_R.scoreRun({ time: 100, par: 100, burned: 0.1, fuel: 1, damage: 0 });
  check('the 1000-pt score still exists (record) and no longer decides stars', sc.total > 0 && sc.total <= 1000);
});

test('finish line: driving input cut (gas, steer, winch, own brake), a gentle fixed brake rolls the truck to a stop', ['stars', 'smoke'], check => {
  const { phys, car } = make(flat('dirt'), { x: 0, y: 0 }), c = car.controls;
  shiftTo(car, 'H'); Object.assign(c, { throttle: 1, fourWD: true });
  run(phys, 4);
  const v0 = car.getState().speed, cut = RR.finishControls({ throttle: 1, steer: -1, winch: 1, brake: 1 });
  check('finishControls: no gas / steer / winch, brake = TUNING.run.finishBrake (a stomped pedal does not pass)', cut.throttle === 0 && cut.steer === 0 && cut.winch === 0 && cut.brake === TUNING.run.finishBrake, JSON.stringify(cut));
  let t = 0, maxV = v0, stopT = null, yaw0 = car.getState().yaw || 0;
  run(phys, 20, i => { Object.assign(c, { throttle: 1, steer: 1, brake: 0 }); RR.finishControls(c); t = (i + 1) * FIXED_DT; const s = car.getState(); maxV = Math.max(maxV, s.speed);
    if (stopT === null && Math.abs(s.speed) < 0.05) stopT = t; });
  const s = car.getState();
  check(`from ${n2(v0 * 3.6)} km/h the truck rolls to a stop (no speed gain, stopped < 15 s, not instantly) and keeps its heading`, v0 > 3 && maxV <= v0 + 0.05 && stopT !== null && stopT < 15 && stopT > 0.5 && Math.abs(s.speed) < 0.05 && Math.abs((s.yaw || 0) - yaw0) < 0.02,
    `stop ${stopT === null ? '-' : n2(stopT)} s, max ${n2(maxV * 3.6)} km/h, yaw ${n3((s.yaw || 0) - yaw0)}`);
});

test('camera reverse: R or rolling back eases the look-ahead behind the truck (revTau), forward eases it back; no jump', ['render', 'lint'], check => {
  const S = { cam: { x: 0, y: 0, vx: 0, vy: 0, ready: false } }, C = TUNING.fx.camera, dt = 1 / 60;
  const step = v => { RMATH.camFollow(S, v, 0, dt, null, 20, 10, null, 0); return S.cam.x - v.x; };
  const fwd = { x: 0, y: 0, speed: 2, gear: 'L' }; for (let i = 0; i < 180; i++) step(fwd);
  const a0 = step(fwd), seq = [];
  const back = { x: 0, y: 0, speed: -1, gear: 'L' }; for (let i = 0; i < 300; i++) seq.push(step(back));   // rolling back in gear
  const jump = Math.max(...seq.map((x, i) => Math.abs(x - (i ? seq[i - 1] : a0))));
  const fin = seq[seq.length - 1], tgtB = RMATH_LOOK(back.speed) - 2 * C.lookBase;
  check(`rolling back: the camera lead ${n2(a0)} m -> ${n2(fin)} m (behind the truck, target ${n2(tgtB)}), eased (max ${n2(jump)} m a frame, swing spread over > 20 frames)`, fin < 0 && Math.abs(fin - tgtB) < 0.1 && jump < 0.05 * (a0 - fin));
  const seq2 = []; for (let i = 0; i < 300; i++) seq2.push(step(fwd));
  const jump2 = Math.max(...seq2.map((x, i) => Math.abs(x - (i ? seq2[i - 1] : fin))));
  check(`forward again: lead back to ${n2(seq2[seq2.length - 1])} m (was ${n2(a0)}), eased (max ${n2(jump2)} m a frame)`, Math.abs(seq2[seq2.length - 1] - a0) < 0.1 && jump2 < 0.05 * (a0 - fin));
  S._revK = 0; for (let i = 0; i < 300; i++) step({ x: 0, y: 0, speed: 0, gear: 'L' });
  const p0 = step({ x: 0, y: 0, speed: 0, gear: 'L' }); let pR = 0; for (let i = 0; i < 300; i++) pR = step({ x: 0, y: 0, speed: 0, gear: 'R' });
  check('R selected while stopped also swings the look behind', p0 > 0 && pR < 0, `${n2(p0)} -> ${n2(pR)}`);
});

// field fixture: flat rock level with 3 checkpoints, a refuel zone and a finish; the car starts at x
const rulesLevel = () => ({ ...flat('rock'), spawn: { x: 2, y: 0 }, finish: { x: 300 }, checkpoints: [{ x: 50 }, { x: 120 }, { x: 200 }], refuel: [{ x0: 150, x1: 160 }], tank: 1 });
const hurt = (car, d = 1) => { const hc = car.hc; hc.body = d; hc.shock = [d, d, d, d]; hc.axleBroken = [true, true]; hc.axle = [1, 1]; hc.engineHot = true; hc.engine = 1; hc.xferHot = true; hc.transHot = true; hc.misfire = true; };

test('kit: RESET tap = 2 uses per run (heals 60 %, snapped shaft stays), 0 left = nothing; respawns never refill it', ['kit', 'smoke'], check => {
  const lv = rulesLevel(), { phys, car } = make(lv, { x: 10, y: 0 }, CFG);
  const R = new RR.RunRules(lv, car);
  check('starts with TUNING.run.kitMax (2) uses', R.kitLeft === 2 && R.kitMax === TUNING.run.kitMax);
  car.hc.body = 0.8; car.hc.shock = [0.5, 0, 0, 0]; car.hc.axleBroken = [true, false];
  check('use 1 heals body 0.8 -> 0.32, shock 0.5 -> 0.2; a snapped shaft stays snapped', R.useKit() && Math.abs(car.hc.body - 0.32) < 1e-9 && Math.abs(car.hc.shock[0] - 0.2) < 1e-9 && car.hc.axleBroken[0] && R.kitLeft === 1);
  run(phys, 1); R.update(60);                                          // passed checkpoint 0
  check('use 2', R.useKit() && R.kitLeft === 0);
  const before = JSON.stringify([car.hc.body, car.hc.shock, car.chassis.getPosition().x]);
  check('use 3: nothing happens (no heal, no move, count stays 0)', !R.useKit() && JSON.stringify([car.hc.body, car.hc.shock, car.chassis.getPosition().x]) === before && R.kitLeft === 0 && R.kitUsed === 2);
  R.respawn(); R.respawn();
  check('respawns do not restore kit uses (snapshot-safe)', R.kitLeft === 0 && R.respawns === 2);
});

test('kit: after a RESET tap the truck is parked (N, engine off, held on a slope) and the key starts it; a wrecked one gets no help', ['kit', 'smoke'], check => {
  const deg = 10, sl = Math.tan(deg * Math.PI / 180), lv = { ...flat('rock'), ground: [{ surface: 'rock', points: [[-40, -40 * sl], [80, 80 * sl]] }], finish: { x: 70 } };
  for (const neutral of [true, false]) {
    const phys = new PhysicsWorld(lv), car = new Vehicle(phys, CFG, { x: 0, y: 0 }), R = new RR.RunRules(lv, car), c = car.controls, lab = neutral ? 'N' : 'shifter locked in H';
    car.startEngine(); c.gate = neutral ? 'L' : 'H'; run(phys, 1); c.throttle = 1; run(phys, 1.5);      // stuck with the foot down
    R.useKit(neutral); const x0 = car.getState().x; run(phys, 3);
    const s = car.getState();
    check(`${lab}: engine off, not stalled, stays put 3 s on ${deg}° (<= 0.15 m)`, !s.engineOn && !s.stalled && c.gate === (neutral ? 'N' : 'H') && c.throttle === 0 && Math.abs(s.x - x0) < 0.15, `dx ${n3(s.x - x0)} on ${s.engineOn} gate ${c.gate}`);
    c.ignition++; run(phys, 3); check(`${lab}: one key turn starts it, still held`, car.engineRunning() && Math.abs(car.getState().x - x0) < 0.2, `dx ${n3(car.getState().x - x0)}`);
    if (neutral) c.gate = 'L'; run(phys, 0.5); c.throttle = 0.8; run(phys, 3);
    check(`${lab}: drives off on the gas`, car.getState().x > x0 + 0.5, `dx ${n2(car.getState().x - x0)}`);
  }
  const { phys, car } = make(lv, { x: 0, y: 0 }, CFG), R = new RR.RunRules(lv, car); run(phys, 0.5); car.hc.body = TUNING.run.wreck;
  const x = car.chassis.getPosition().x;
  check('body damage at TUNING.run.wreck: no repair, no move, no use spent', R.wrecked() && !R.canKit() && !R.useKit() && R.kitLeft === R.kitMax && car.hc.body === TUNING.run.wreck && car.chassis.getPosition().x === x);
});

test('engine inertia: free revs in N fall at the rig\'s own rate (Jeep < Bogger < Truggy < Buggy < Fango) and rise in the same order; Jeep tip-in lag; in gear the rpm stays on the wheels', ['drivetrain', 'smoke'], check => {
  const want = { crawler01: 1200, crawler02: 1800, crawler04: 2500, crawler03: 3500, crawler05: 5000 }, ids = Object.keys(want), R = {};
  for (const id of ids) {
    const cfg = VEHICLES[id], e = cfg.engine, phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, cfg, { x: 0, y: 0 }), c = car.controls;
    c.gate = 'N'; run(phys, 0.3); car.startEngine(); run(phys, 0.2);
    const span = e.redlineRpm - e.idleRpm, at = k => e.idleRpm + k * span, time = (done, o = {}) => { let t = 0; while (!done() && t < 6) { run(phys, FIXED_DT); t += FIXED_DT; if (o.at && t >= o.at - 1e-9 && o.thr == null) o.thr = car.getState().throttle; } return t; };
    const q = { at: 0.15 }; c.throttle = 1; time(() => car.rpm > at(0.2), q); const up = 0.6 * span / time(() => car.rpm > at(0.8)); run(phys, 1.5);
    const r0 = car.rpm; c.throttle = 0; const dn = (r0 - 1.05 * e.idleRpm) / time(() => car.rpm <= 1.05 * e.idleRpm);
    R[id] = { up, dn, thr: q.thr };
    // step 7: the fall rate is the rig's own crank drag over its own crank inertia (data): t = I ∫ dω / (friction + compression x rpm / redline)
    const fr = e.friction ?? 25, cm = e.compression ?? 50, tFall = e.inertia * Math.PI / 30 * e.redlineRpm / cm * Math.log((fr + cm * r0 / e.redlineRpm) / (fr + cm * 1.05 * e.idleRpm / e.redlineRpm));
    want[id] = (r0 - 1.05 * e.idleRpm) / tFall;
    check(`${id}: falls ~${want[id].toFixed(0)} rpm/s from the top to idle (+-12 %; drag / inertia of the rig data)`, Math.abs(dn / want[id] - 1) < 0.12 && r0 > at(0.9), `down ${dn.toFixed(0)} up ${up.toFixed(0)} rpm/s, top ${r0.toFixed(0)}`);
    // in gear: rolling in L- off the gas the crank sits on the shaft speed
    c.gate = 'L'; c.throttle = 1; run(phys, 3); c.throttle = 0; run(phys, 0.4); let off = 0;
    run(phys, 1, () => { off = Math.max(off, Math.abs(car.rpm - Math.max(e.idleRpm, car._capShaft() * car._ratio() * 30 / Math.PI))); });
    check(`${id}: in gear, gas off: rpm within 8 % of the band of the wheels' shaft speed`, off < 0.08 * span, `${off.toFixed(0)} rpm`);
  }
  const byFall = ids.slice().sort((a, b) => R[a].dn - R[b].dn);   // (by the measured fall: slowest crank first)
  check('rise: same order as the fall', byFall.every((id, i) => !i || R[id].up > R[byFall[i - 1]].up), byFall.map(i => `${i} ${R[i].up.toFixed(0)}`).join(' '));
  const tip = id => { const phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, VEHICLES[id], { x: 0, y: 0 }); car.controls.gate = 'N'; car.startEngine(); run(phys, 0.2); car.controls.throttle = 1; let t = 0; while (car._thr < 0.63 && t < 1) { run(phys, FIXED_DT); t += FIXED_DT; } return t; };
  const T = ids.map(tip); check('tip-in: the Jeep answers ~0.1 s later than the others', T.slice(1).every(t => T[0] - t > 0.05 && T[0] - t < 0.15 && t < 0.1), T.map(n3).join(' '));
});

test('drivable floor: respawn / tow clear shafts + heat, cap damage, raise fuel to the next refuel / finish; the engine starts and the truck drives', ['kit', 'smoke'], check => {
  const lv = rulesLevel(), F = TUNING.run.floor, tank = (CFG.fuel || {}).tank ?? 1;
  const need = x => RR.fuelFloor(lv, x, tank);
  check('fuel floor: to the finish ~ 100 m x burn100 / tank + reserve; to the next refuel zone (not past it); inside a zone = reserve only; capped at 1',
    Math.abs(need(200) - (100 / 100 * F.burn100 / tank + F.reserve)) < 1e-9 && Math.abs(need(100) - (50 / 100 * F.burn100 / tank + F.reserve)) < 1e-9 && Math.abs(need(155) - F.reserve) < 1e-9 && RR.fuelFloor(lv, 0, 0.1) === 1,
    `${need(200)} ${need(100)} ${need(155)}`);
  const hc = applyDriveFloor({ ...JSON.parse(JSON.stringify(make(lv, { x: 5, y: 0 }, CFG).car.hc)), body: 0.9, shock: [1, 0.2, 0, 0], axleBroken: [true, false], fuel: 0 }, { damage: 0.5, fuel: 0.3 });
  check('applyDriveFloor: shafts mended, body / shocks capped at 0.5 (lower stays), fuel raised to 0.3, never lowered', !hc.axleBroken[0] && hc.body === 0.5 && hc.shock[0] === 0.5 && hc.shock[1] === 0.2 && hc.fuel === 0.3 && applyDriveFloor({ ...hc, fuel: 0.9 }, { fuel: 0.3 }).fuel === 0.9);
  // respawn from checkpoint 1 with everything broken + an empty tank
  {
    const { phys, car } = make(lv, { x: 10, y: 0 }, CFG), R = new RR.RunRules(lv, car);
    run(phys, 0.5); car.respawn(car.checkpointState(), 125); car.hc.fuel = 0.03; R.update(125);   // drove past checkpoints 0 and 1 (snapshot: 3 % fuel)
    run(phys, 0.5); hurt(car); car.hc.fuel = 0; car.hc.dry = true;
    R.respawn();
    const s = car.getState(), h = s.hardcore;
    check('respawn at checkpoint 1: x 125, shafts mended, hot flags off, body <= 0.3, fuel >= floor, engine running', Math.abs(s.x - 125) < 1 && !h.axleBroken[0] && !h.axleBroken[1] && !h.engineHot && !h.xferHot && !h.transHot && h.body <= 0.3 && Math.max(...h.shock) <= 0.3 && s.fuel >= need(125) - 1e-3 && car.engineRunning() && !h.dry,
      `need ${need(125)} fuel ${s.fuel} x ${s.x} body ${h.body} ax ${h.axleBroken} hot ${h.engineHot} ${h.xferHot} ${h.transHot} sh ${h.shock} run ${car.engineRunning()} dry ${h.dry}`);
    car.controls.throttle = 0.8; car.controls.range = 'L'; car.controls.fourWD = true; const x0 = s.x; run(phys, 4);
    check('and it drives: > 1 m in 4 s on the gas', car.getState().x > x0 + 1 && car.engineRunning(), `dx ${n2(car.getState().x - x0)}`);
  }
  // tow: next checkpoint, floor applied, par voided, fee hook 0 now; none after the last
  {
    const { phys, car } = make(lv, { x: 10, y: 0 }, CFG), R = new RR.RunRules(lv, car);
    run(phys, 0.5); hurt(car); car.hc.fuel = 0.01; car.hc.dry = false;
    check('tow offered before the last checkpoint; none passed yet -> first checkpoint is next', R.canTow() && R.cpIdx === -1);
    const t1 = R.tow(), s = car.getState();
    check('tow -> checkpoint 0 (x 50): floor applied, engine running, par voided, fee 0, cp counted as passed', t1 && Math.abs(s.x - 50) < 0.5 && !s.hardcore.axleBroken[0] && s.fuel >= need(50) - 1e-3 && car.engineRunning() && R.towed && t1.fee === 0 && R.cpIdx === 0 && R.tows === 1);
    R.tow(); R.tow();
    check('three tows reach the last checkpoint (x 200); then canTow is false and tow() does nothing', Math.abs(car.getState().x - 200) < 0.5 && !R.canTow() && R.tow() === null && R.tows === 3 && R.cpIdx === 2);
    check('fee hook: min(cap, perM x dist); 0 with the shipped tuning', RR.towFee(100) === 0 && RR.towFee(100, { perM: 2, cap: 150 }) === 150 && RR.towFee(10, { perM: 2, cap: 150 }) === 20 && RR.towFee(-5, { perM: 2, cap: 150 }) === 0);
    R.respawn();
    check('respawn after a tow returns to the towed-to checkpoint (kept as the new snapshot)', Math.abs(car.getState().x - 200) < 0.5);
  }
  // determinism: the same action script twice = the same state
  const script = () => { const { phys, car } = make(lv, { x: 10, y: 0 }, CFG), R = new RR.RunRules(lv, car); car.controls.throttle = 0.5; car.controls.range = 'L';
    run(phys, 1); hurt(car, 0.7); R.useKit(); run(phys, 1); R.tow(); run(phys, 1); R.respawn(); run(phys, 1); R.tow(); run(phys, 1); const s = car.getState();
    return [s.x, s.y, s.fuel, s.hardcore.body, s.angle, phys.time].map(v => v.toFixed(9)).join(); };
  const d1 = script(), d2 = script();
  check('deterministic: kit + tow + respawn script replayed = identical state', d1 === d2, `${d1} vs ${d2}`);
});

test('no soft-lock: every MANIFEST level, from the spawn and every checkpoint, a badly damaged + low-fuel truck gets the floor and finishes', ['softlock', 'full'], check => {
  const VIDS = Object.keys(VEHICLES);
  for (const id of MANIFEST.levels.map(l => l.id).filter(id => !LV_ONLY || LV_ONLY.test(id))) {
    const lv = LEVELS[id], rig = (LX.allowedRigs(lv, VIDS) || VIDS).find(v => !VEH_ONLY || VEH_ONLY.test(v));
    if (!rig) continue;
    const starts = [{ x: lv.spawn.x, what: 'spawn' }, ...(lv.checkpoints || []).map((c, i) => ({ x: c.x, what: `cp${i}` }))], res = [];
    for (const st of starts) {
      const secs = (lv.finish.x - st.x) / 1.2 + 120;
      const r = crawlBot(lv, VEHICLES[rig], secs, true, (car, phys) => {   // wreck the truck + drain the tank, then what a respawn does: the floor
        const R = new RR.RunRules(lv, car); hurt(car); car.hc.fuel = 0.01; car.hc.dry = false;
        car.respawn(car.checkpointState(), st.x, R.floorAt(st.x));
      });
      res.push(`${st.what} ${r.res}${r.res === 'pass' ? '' : ' x ' + n2(r.x)} fuel ${Math.round(r.fuel * 100)}%`);
      check(`${id} (${rig}) from ${st.what} (x ${n2(st.x)}): finishes`, r.res === 'pass', res[res.length - 1]);
    }
  }
});

// ---- 12b. archetypes: Rock Crawler / Mega Bogger / Rock Buggy ------------------------------------
testNoFlatHold('archetypes: crawler Low torque + braking, bogger trans spike + heavy tyres, buggy 4H speed + momentum', ['drivetrain', 'full'], check => {
  const A = { crawler01: VEHICLES.crawler01, crawler02: VEHICLES.crawler02, crawler03: VEHICLES.crawler03 };
  const ids = Object.keys(A);
  const mult = {}, brake = {}, spike = {}, top = {};
  for (const id of ids) {
    const { car } = make(flat(), { x: 0, y: 0 }, A[id]);
    mult[id] = car.gearScale('L+') / car.gearScale('H');
    // 4L throttle-lift engine braking (deceleration from Low top speed)
    {
      const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, A[id]);
      shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'L+' });
      run(phys, 5); car.controls.throttle = 0;
      const v0 = car.getState().speed; run(phys, 0.15); brake[id] = (v0 - car.getState().speed) / 0.15;
    }
    // stopped dead on a 26° rock incline in 4H: time until the transmission overheats
    { const H = hillStart(26, false, A[id]); let t = -1; run(H.phys, 10, i => { if (H.car.getState().hardcore.transHot) { t = i * FIXED_DT; return false; } }); spike[id] = t; }
    { const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, A[id]); shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
      let v = 0; run(phys, 10, () => { v = Math.max(v, car.getState().speed); }); top[id] = v; }
  }
  const f = o => ids.map(id => `${id} ${n2(o[id])}`).join(', ');
  // Part 1: Low torque = TUNING.gears x the truck's own `torqueScale` (per-truck multipliers lowMult/lowBrake are gone); engine braking = TUNING brakeG for every truck
  check('Low torque multipliers = TUNING.gears L+ x torqueScale; crawler > bogger > buggy',
    ids.every(id => Math.abs(mult[id] - (isM7(A[id]) ? lowMult7(A[id], 'L+') : TUNING.gears['L+'].torque * (A[id].drivetrain.torqueScale ?? 1))) < 1e-6) && mult.crawler01 > mult.crawler02 && mult.crawler02 > mult.crawler03, f(mult));   // (model 7: ratio L+ / ratio H x the low-range efficiency)
  const bG = TUNING.gears['L+'].brakeG * 9.81;
  check('4L engine braking = brakeG for every truck (same gear table: L+ 0.10 g + rolling drag)',
    ids.every(id => { if (!isM7(A[id])) return brake[id] > 0.8 * bG && brake[id] < 1.4 * bG; const w = liftDecel7(A[id], 'L+', A[id].engine.redlineRpm); return brake[id] > 0.55 * w && brake[id] < 1.2 * w; }),   // model 7: crank drag x ratio on the engine's inertia (first 0.15 s: still building)
    `${f(brake)} m/s² (brakeG ${n2(bG)}${ids.filter(id => isM7(A[id])).map(id => `; ${id} physics ${n2(liftDecel7(A[id], 'L+', A[id].engine.redlineRpm))}`).join('')})`);
  check('Mega Bogger: fastest transTemp spike stopped dead on a 26° incline', spike.crawler02 > 0 && ids.every(id => id === 'crawler02' || (spike[id] > spike.crawler02 * 1.3)),
    `hot after ${f(spike)} s`);
  check('Mega Bogger: heaviest tyres (highest wheel inertia per radius²)',
    ids.every(id => id === 'crawler02' || A[id].wheels.inertia / A[id].wheels.radius ** 2 < A.crawler02.wheels.inertia / A.crawler02.wheels.radius ** 2));
  check('Rock Buggy: highest 4H top speed', ids.every(id => id === 'crawler03' || top[id] < (isM7(A[id]) !== isM7(A.crawler03) ? 0.82 : 0.8) * top.crawler03)   /* (phase B mix: the model-7 Jeep's stiffer tyres roll 3 % further per turn than the Buggy's old soft ones; same model = 0.8 again) */, `${f(top.crawler01 ? Object.fromEntries(ids.map(i => [i, top[i] * 3.6])) : top)} km/h`);
  const bm = runUp(35, A.crawler03);
  check('Rock Buggy: 4H momentum climb up a 35° rock ramp', bm.up > 20, `${n2(bm.vIn * 3.6)} km/h in, ${n2(bm.up)} m up`);
  const bb = hillStart(18, false, A.crawler03), cc = hillStart(18, false, A.crawler01);
  run(bb.phys, 5); run(cc.phys, 5);
  check('Rock Buggy: bogs from a dead stop on 18° rock in 4H and slides back more than the Rock Crawler (H lug x0.4 below 15 km/h: nobody pulls it any more)',
    bb.car.getState().x - bb.x0 < 0.5 && bb.car.getState().hardcore.bog > 0.5 && bb.car.getState().x - bb.x0 < cc.car.getState().x - cc.x0,
    `buggy dx ${n2(bb.car.getState().x - bb.x0)} m, crawler dx ${n2(cc.car.getState().x - cc.x0)} m`);
  const c22 = hillStart(23, false, A.crawler01); run(c22.phys, 3);
  check('Rock Crawler: bogs above 22° in 4H', c22.car.getState().x - c22.x0 < 0.5 && c22.car.getState().hardcore.bog > 0.5, `dx ${n2(c22.car.getState().x - c22.x0)} m on 23°`);
});

// ---- 12c. default drivetrain, H / L+ / L / L- ranges, fuel ------------------------------------------
testNoFlatHold('drivetrain defaults 2WD/H; L+ / L / L- capped 15 / 10 / 6.2 km/h (= redline, every rig), torque 1.4 / 2 / 3x, rising engine braking; fuel punishes revs', ['drivetrain', 'full'], check => {
  {
    const { car } = make(flat()), s = car.getState();
    check('fresh truck: 2WD, F/R lockers open, gear H, full tank', !s.fourWD && !s.lockF && !s.lockR && s.gear === 'H' && s.range === 'H' && s.fuel === 1, `${s.gear} ${s.fourWD ? '4WD' : '2WD'}`);
  }
  {  // H <-> L only <= 8 km/h off the gas: a faster request waits as pendingRange (legacy controls.range never blocks)
    const { phys, car } = make(flat('rock'));
    shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'H' });
    run(phys, 3);
    car.controls.range = 'L-'; run(phys, 0.2);
    const m = car.getState(), mv = { range: m.range, pend: m.pendingRange, v: m.speed };
    Object.assign(car.controls, { throttle: 0, brake: 1 }); run(phys, 6);
    const s = car.getState();
    check('moving H -> L- request stays pending, commits once slow + off the gas', mv.range === 'H' && mv.pend === 'L-' && mv.v > 1 && s.range === 'L-' && s.pendingRange === null,
      `at ${n2(mv.v)} m/s: ${mv.range} (pending ${mv.pend}) -> stopped: ${s.range}`);
    car.controls.range = 'H'; run(phys, 0.05); car.controls.range = 'L-';
    car.reset(); car.startEngine();
    // backward: reversing, then coasting backward (negative speed) also keeps the request pending until stopped
    shiftTo(car, 'H'); Object.assign(car.controls, { brake: 0, throttle: 1, reverse: true, fourWD: true, range: 'H' }); run(phys, 3);
    const rv = car.getState().speed;
    car.controls.range = 'L'; run(phys, 0.2);
    const snap = () => { const g = car.getState(); return { speed: g.speed, range: g.range, pendingRange: g.pendingRange, gear: g.gear }; };   // getState() is reused
    const r1 = snap(); car.controls.throttle = 0; run(phys, 0.1);
    const r2 = snap();
    Object.assign(car.controls, { brake: 1 }); run(phys, 6);
    const r3 = snap();
    Object.assign(car.controls, { brake: 0, throttle: 1 }); run(phys, 3);
    const r4 = snap();
    check('rolling backward: request stays pending (reversing + coasting), commits once stopped, reverse still drives in L',
      rv < -1 && r1.range === 'H' && r1.pendingRange === 'L' && r2.speed < -SHIFT_SPEED && r2.pendingRange === 'L' && r3.range === 'L' && r3.pendingRange === null
        && r4.gear === 'R' && r4.range === 'L' && r4.speed < -0.5,
      `reverse ${n2(rv)} m/s: ${r1.range} (pending ${r1.pendingRange}), coast ${n2(r2.speed)} m/s pending ${r2.pendingRange} -> stopped ${r3.range}, then ${n2(r4.speed)} m/s in ${r4.gear}/${r4.range}`);
    car.reset();
    check('reset(): back to H, no pending shift', car.range() === 'H' && car.getState().pendingRange === null && car.controls.range === 'H');
  }
  const top = {}, brake = {}, mult = {};
  for (const r of ['L+', 'L', 'L-']) {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, CFG);   // own ranges
    shiftTo(car, r); Object.assign(car.controls, { throttle: 1, fourWD: true, range: r });
    mult[r] = car.gearScale(r) / car.gearScale('H');
    let v = 0; run(phys, 6, () => { v = Math.max(v, car.getState().speed); }); top[r] = v * 3.6;
    car.controls.throttle = 0; const v0 = car.getState().speed; run(phys, 0.15); brake[r] = (v0 - car.getState().speed) / 0.15 / Math.max(v0, 0.1);
  }
  const f = o => ['L+', 'L', 'L-'].map(r => `${r} ${n2(o[r])}`).join(', ');
  const G = gearsFor(CFG.drivetrain);   // the truck's own ranges (crawler01 L / L- tuned)
  check('surface-speed caps = the truck\'s own gears (L+ 15, L 10, L- 6.2 for every rig)', ['L+', 'L', 'L-'].every(r => Math.abs(top[r] - G[r].vCapKmh) < Math.max(1, 0.06 * G[r].vCapKmh)), `${f(top)} km/h`);
  // full gas on the flat: every rig reaches the rev limiter at each Low range's top speed (rpm map = the cap)
  {
    const rows = [];
    for (const id of ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05']) {
      const cfg = VEHICLES[id];
      for (const r of ['L-', 'L', 'L+']) {
        const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg);
        shiftTo(car, r); Object.assign(car.controls, { throttle: 1, fourWD: true, range: r }); run(phys, 6);
        const s = car.getState();
        rows.push({ id, r, v: s.speed * 3.6, rpm: s.rpm / cfg.engine.redlineRpm, cap: car.gears[r].vCapKmh, want: cfg.drivetrain.caps ? cfg.drivetrain.caps[r] : TUNING.gears[r].vCapKmh * (cfg.drivetrain.ranges?.[r]?.speed ?? 1) });   // (model 7: the rig's own caps)
      }
    }
    check('full gas on the flat: every rig, every Low range at redline (>= 97 %) at its own cap (stock L- 6.2 / L 10 / L+ 15 x the rig\'s ranges.speed, -6 %)',
      rows.every(o => o.rpm >= 0.97 && o.v > 0.94 * o.cap && o.v < o.cap + 0.3 && Math.abs(o.cap - o.want) < 1e-9),
      rows.map(o => `${o.id} ${o.r} ${n2(o.v)} ${Math.round(o.rpm * 100)}%`).join(', '));
  }
  check('torque multipliers = the truck\'s gears (stock L+ 1.8, L 3.0, L- 5.0 x ranges) x torqueScale x H', ['L+', 'L', 'L-'].every(r => Math.abs(mult[r] - (isM7(CFG) ? lowMult7(CFG, r) : G[r].torque * (CFG.drivetrain.torqueScale ?? 1))) < 1e-9), f(mult));   // (model 7: one ratio per gear)
  {  // per-truck ranges: multipliers on the stock gear; no key = stock (same object); H / R / N never change
    const GS = TUNING.gears, r2 = gearsFor({ ranges: { 'L-': { torque: 2, brake: 3 } } }), none = gearsFor({});
    const LEG = isM7(CFG) ? VEHICLES.crawler02 : CFG;   // `ranges` multipliers = the old model: an old-model rig stands in while the Jeep is model 7
    const { car } = make(flat('rock'), { x: 0, y: 0 }, { ...LEG, drivetrain: { ...LEG.drivetrain, ranges: { 'L-': { torque: 2 } } } });
    const st = make(flat('rock'), { x: 0, y: 0 }, { ...LEG, drivetrain: { ...LEG.drivetrain, ranges: undefined } }).car;
    check('drivetrain.ranges: override scales torque / brakeG of that range only (cap = rpm map stays stock); no key = TUNING.gears exactly',
      none === GS && r2['L-'].vCapKmh === GS['L-'].vCapKmh && r2['L-'].torque === GS['L-'].torque * 2 && r2['L-'].brakeG === GS['L-'].brakeG * 3
        && r2.L === GS.L && r2.H === GS.H && r2.R === GS.R && st.gears === GS
        && Math.abs(car.gearScale('L-') / st.gearScale('L-') - 2) < 1e-9 && Math.abs(car.gearScale('L') - st.gearScale('L')) < 1e-9
        && car.gears.R.vCapKmh === GS.R.vCapKmh && car.gears.R.torque === GS.R.torque, `L- vCap ${r2['L-'].vCapKmh} km/h, torque ${r2['L-'].torque}`);
  }
  check('L- has the strongest engine braking (relative decel)', brake['L-'] > brake.L && brake.L > brake['L+'] * 0.9, f(brake));
  // fuel: smooth crawl vs redline wheelspin (mud, tethered behind -> spins in place)
  const burn = (thr, range, secs, surface = 'rock') => {
    const { phys, car } = make(flat(surface));
    shiftTo(car, range); Object.assign(car.controls, { throttle: thr, fourWD: true, range });
    let dryAt = -1; run(phys, secs, i => { if (dryAt < 0 && car.getState().hardcore.dry) dryAt = i * FIXED_DT; });
    return { car, phys, fuel: car.getState().fuel, dryAt };
  };
  const crawl = burn(0.3, 'L', 30), rev = burn(1, 'H', 30, 'ice');
  check('fuel: full-gas ice wheelspin burns > 4x a 30 % crawl in L', (1 - rev.fuel) > 4 * (1 - crawl.fuel), `used ${n3(1 - rev.fuel)} vs ${n3(1 - crawl.fuel)} in 30 s`);
  const dry = burn(1, 'H', 300, 'ice');
  check('fuel: redline wheelspin empties the tank (< 4 min: a whole level of mashing ~half a tank) -> out-of-fuel event, no torque',
    dry.dryAt > 0 && dry.dryAt < 240 && ev(dry.phys, 'out-of-fuel').length === 1 && Math.abs(dry.car.engineTorque) < 1e-9, `dry after ${n2(dry.dryAt)} s`);
  dry.car.recover(); const kept = dry.car.getState().fuel; dry.car.reset();
  check('fuel: recover keeps the empty tank, reset refuels', kept === 0 && dry.car.getState().fuel === 1);
  // level start tank: sets the start fill; reset refills to it
  {
    const { phys, car } = make(flat('rock', { tank: 0.4 }), { x: 0, y: 0 });
    const f0 = car.getState().fuel; shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 0.5 }); run(phys, 4);
    const f1 = car.getState().fuel; car.reset();
    check('fuel: level tank sets the start fill; burning lowers it; reset refills to the level tank', f0 === 0.4 && f1 < 0.4 && car.getState().fuel === 0.4, `start ${n2(f0)}, after ${n3(f1)}, reset ${n2(car.getState().fuel)}`);
    const small = clone(CFG); small.fuel = { tank: 0.5 };
    const used = cfg => { const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg); shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 1 }); run(phys, 10); return 1 - car.getState().fuel; };
    const one = clone(CFG); one.fuel = { tank: 1 };   // crawler01 ships tank 1.1
    const u1 = used(one), u2 = used(small);
    check('fuel: a truck fuel.tank of 0.5 burns its tank twice as fast', Math.abs(u2 / u1 - 2) < 0.02, `${n3(u1)} vs ${n3(u2)} per 10 s`);
  }
});

// ---- 12b. L- engine braking: idle governor + rpm-rising engine drag (no target-speed hold) -----------------------------------
/** A constant rock DOWNHILL (+x) of `deg` from x = SLOPE_X0. */
function downhill(deg, surface = 'rock') {
  const t = Math.tan(deg * Math.PI / 180);
  return { ground: [{ surface, points: [[-200, 200 * t], [SLOPE_X0, 0], [SLOPE_X0 + 300, -300 * t]] }] };
}
test('L- descent: every rig, 2WD + 4WD, gas off on 0 / 5 / 12 / 20° rock: flat hold (no creep), speed rises steadily with grade (Jeep ~1.6 / ~2.9 / ~4.0, cap 4.7), 30° passes redline (needs the brake); gas = plain throttle (full = redline, no hold, no floor)', ['braking', 'full'], check => {
  const RIGS = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => !VEH_ONLY || VEH_ONLY.test(id));
  const bad = [], rows = [], gasRows = [];
  // per-rig crawl range speeds (drivetrain.ranges) scale each rig's L- cap and its drag ratio: absolute km/h bands only for the Jeep
  // (cap 6.2 x 0.76 = 4.71, nominal 1.6 / 2.9 / 4.0 km/h, +-~28 %); the other rigs: 0 on the flat, rising with grade, no stall
  const BAND = { 0: [-0.05, 0.05], 5: [1.2, 2.2], 12: [2.3, 3.6], 20: [3.5, 4.8] }, CAPJ = gearsFor(CFG.drivetrain)['L-'].vCapKmh;
  const ride = (cfg, deg, gas, fw, secs = 9) => {
    const t = Math.tan(deg * Math.PI / 180), x = SLOPE_X0 + 20;
    const { phys, car } = make(downhill(deg), { x, y: -(x - SLOPE_X0) * t, angle: -deg * Math.PI / 180 }, cfg);
    shiftTo(car, 'L-'); Object.assign(car.controls, { brake: 1, throttle: 0, fourWD: fw, range: 'L-' });
    run(phys, 1.5);
    Object.assign(car.controls, { brake: 0, throttle: gas });
    let mn = Infinity, mx = 0, sum = 0, n = 0, stall = false;
    run(phys, secs, i => {
      const s = car.getState(), v = Math.sign(s.vx) * Math.hypot(s.vx, s.vy) * 3.6;
      if (!s.engineOn) stall = true;
      if (i * FIXED_DT > secs - 4) { mx = Math.max(mx, v); mn = Math.min(mn, v); sum += v; n++; }
    });
    return { mean: sum / n, mn, mx, stall };
  };
  for (const id of RIGS) {
    const cfg = id === 'crawler01' ? CFG : VEHICLES[id];
    for (const fw of [false, true]) {
      const tag = `${id.slice(-2)} ${fw ? '4WD' : '2WD'}`, ms = [];
      for (const deg of [0, 5, 12, 20]) {
        const want = isM7(cfg) && deg > 0 ? descentKmh(cfg, 'L-', deg) : 0;   // model 7: crank drag x ratio (L- holds the idle speed on every grade)
        const r = ride(cfg, deg, 0, fw), [lo, hi] = want ? [0.85 * want - 0.2, 1.15 * want + 0.2] : id === 'crawler01' || deg === 0 ? BAND[deg] : [0, Infinity];
        ms.push(r.mean);
        if (r.stall || r.mean < lo || r.mean > hi || (deg > 0 && r.mn < 0.3)) bad.push(`${tag} ${deg}°: ${n2(r.mean)} (${n2(r.mn)}-${n2(r.mx)})${r.stall ? ' STALL' : ''}`);
      }
      rows.push(`${tag} ${ms.map(n2).join('/')}`);
      if (!ms.every((v, i) => i === 0 || v > ms[i - 1] + (isM7(cfg) ? (i === 1 ? 0.4 : -0.1) : 0.8))) bad.push(`${tag}: not rising with grade ${ms.map(n2).join('/')}`);   // (model 7: rolls on every grade, never slower on a steeper one)
    }
  }
  check('gas off: 0° stays at 0 (flat hold, no idle creep) every rig; Jeep 5° 1.2-2.2, 12° 2.3-3.6, 20° 3.5-4.8 km/h; every rig rises +0.8 km/h per grade step, 2WD + 4WD, no stall',
    !bad.length, bad.join('; ') || rows.join(', '));
  const steep = ride(CFG, 30, 0, true, 8);
  // step 7 re-base: the Jeep's 184:1 gear multiplies its crank drag to more than the 30° pull, so it holds the idle speed there too
  //  (before: a drag budget in g of the rig's weight let it run past redline)
  if (isM7(CFG)) { const w30 = descentKmh(CFG, 'L-', 30); check('30° gas off (4WD, Jeep): the deepest gear still holds its descent speed (crank drag x ratio)', Math.abs(steep.mean - w30) < 0.15 * w30 + 0.2, `${n2(steep.mean)} km/h (physics ${n2(w30)})`); }
  else check('30° gas off (4WD): runs past redline (the engine cannot hold it: needs the brake)', steep.mean > CAPJ * 1.1, `${n2(steep.mean)} km/h (Jeep redline ${n2(CAPJ)})`);
  const g0 = ride(CFG, 0, 1, true, 6), gp = ride(CFG, 0, 0.4, true, 6), g12 = ride(CFG, 12, 1, true, 6), o12 = ride(CFG, 12, 0, true, 6), p12 = ride(CFG, 12, 0.4, true, 6);
  gasRows.push(`flat full ${n2(g0.mean)} / 0.4 ${n2(gp.mean)}, 12° off ${n2(o12.mean)} / 0.4 ${n2(p12.mean)} / full ${n2(g12.mean)}`);
  check('gas (Jeep): full = its redline cap (0.9-1.065 x 4.71) on the flat and 12°; 0.4 on the flat between creep and full; partial gas on 12° never held below the gas-off speed (no governor)',
    g0.mean > CAPJ * 0.9 && g0.mean < CAPJ * 1.065 && g12.mean > CAPJ * 0.9 && g12.mean < CAPJ * 1.065 && gp.mean > CAPJ * 0.24 && gp.mean < g0.mean - 1 && p12.mean > o12.mean - 0.3, gasRows.join(''));
  check('no descent-governor keys left (holdG / descentKmh): engine drag dragG + idle governor creepG (TUNING.engDrag) instead',
    !Object.values(TUNING.gears).some(g => 'holdG' in g || 'descentKmh' in g || 'dragG' in g) && TUNING.engDrag.dragG > 0 && TUNING.engDrag.creepG > 0);
});
// ---- 12b'. engine braking in EVERY gear: one rpm-drag model x the gear ratio (TUNING.engDrag); no hold / speed target downhill
test('engine braking every gear: gas off from standstill on a descent, every gear rolls (no in-gear hold / speed target); speed rises with grade and with gear (L- < L < L+ < H), H nearly free-wheels', ['braking', 'full'], check => {
  const RIGS = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => !VEH_ONLY || VEH_ONLY.test(id)), GEARS = ['L-', 'L', 'L+', 'H'], DEGS = [5, 12, 20];
  const bad = [], rows = [];
  const ride = (cfg, deg, g) => {   // braked to a stop facing downhill, then brake off, gas off: mean speed over 4-8 s (or until the slope ends)
    const t = Math.tan(deg * Math.PI / 180), x = SLOPE_X0 + 5;
    const lv = { ground: [{ surface: 'rock', points: [[-200, 200 * t], [SLOPE_X0, 0], [SLOPE_X0 + 400, -400 * t]] }] };
    const { phys, car } = make(lv, { x, y: -(x - SLOPE_X0) * t, angle: -deg * Math.PI / 180 }, cfg);
    shiftTo(car, g); Object.assign(car.controls, { brake: 1, throttle: 0, fourWD: true, range: g });
    run(phys, 1.5); car.controls.brake = 0;
    let sum = 0, n = 0, v1 = 0;
    run(phys, 8, i => { const s = car.getState(), v = Math.sign(s.vx) * Math.hypot(s.vx, s.vy) * 3.6; if (i * FIXED_DT < 1) v1 = v; if (i * FIXED_DT > 4) { sum += v; n++; } });
    return { mean: sum / n, v1 };
  };
  // per-rig range speeds (drivetrain.ranges) squeeze / stretch the gear-to-gear cap ratio: the x1.4 per gear is scaled by the rig's cap ratio vs the stock table
  const cap = (id, g) => TUNING.gears[g].vCapKmh * (VEHICLES[id].drivetrain?.ranges?.[g]?.speed ?? 1), fx = (id, g, p) => 1.4 * (cap(id, g) / cap(id, p)) / (TUNING.gears[g].vCapKmh / TUNING.gears[p].vCapKmh);
  for (const id of RIGS) {
    const cfg = VEHICLES[id], m = {};
    for (const g of GEARS) { m[g] = {}; for (const d of DEGS) { const r = ride(cfg, d, g); m[g][d] = r.mean; if (d === 5 && r.v1 < 0.5) bad.push(`${id} ${g} 5°: held (${n2(r.v1)} km/h after 1 s)`); } }
    if (isM7(cfg)) {   // model 7: each Low gear holds the speed where its crank drag x ratio carries the pull (physics from the rig data); H as before
      for (const g of ['L-', 'L', 'L+']) for (const d of DEGS) { const w = descentKmh(cfg, g, d); if (Math.abs(m[g][d] - w) > 0.15 * w + 0.2) bad.push(`${id} ${g} ${d}°: ${n2(m[g][d])} km/h, physics ${n2(w)}`); }
      for (const d of DEGS) for (let i = 1; i < GEARS.length; i++) if (!(m[GEARS[i]][d] > m[GEARS[i - 1]][d] + 0.3)) bad.push(`${id} ${d}°: ${GEARS[i]} not faster than ${GEARS[i - 1]}`);
      if (!(m.H[12] > 20)) bad.push(`${id} H 12°: ${n2(m.H[12])} km/h (should nearly free-wheel)`);
      rows.push(`${id.slice(-2)} ` + GEARS.map(g => `${g} ${DEGS.map(d => m[g][d].toFixed(1)).join('/')}`).join(', '));
      continue;
    }
    for (const g of GEARS) for (let i = 1; i < DEGS.length; i++) if (!(m[g][DEGS[i]] > m[g][DEGS[i - 1]] + 1)) bad.push(`${id} ${g}: not rising with grade ${DEGS.map(d => n2(m[g][d])).join('/')}`);
    for (const d of DEGS) for (let i = 1; i < GEARS.length; i++) if (!(m[GEARS[i]][d] > fx(id, GEARS[i], GEARS[i - 1]) * m[GEARS[i - 1]][d])) bad.push(`${id} ${d}°: ${GEARS[i]} ${n2(m[GEARS[i]][d])} not faster than ${GEARS[i - 1]} ${n2(m[GEARS[i - 1]][d])}`);
    if (!(m.H[12] > 20)) bad.push(`${id} H 12°: ${n2(m.H[12])} km/h (should nearly free-wheel)`);
    rows.push(`${id.slice(-2)} ` + GEARS.map(g => `${g} ${DEGS.map(d => m[g][d].toFixed(1)).join('/')}`).join(', '));
  }
  check('5 / 12 / 20°: every gear rolls from rest, faster with grade (+1 km/h) and with gear (x1.4 per gear, scaled by the rig range-speed ratio), H > 20 km/h at 12°, every rig', !bad.length, bad.join('; ') || rows.join(' | '));
  check('one model: no per-gear dragG / creepG keys (TUNING.engDrag x ratio)', !GEARS.some(g => 'dragG' in TUNING.gears[g] || 'creepG' in TUNING.gears[g]) && TUNING.engDrag.ref === 'L-');
});

// ---- 6a. winch wall: a 55° x 1.8 m rock wall, anchor 7 m past its top; the Jeep (30 kN) winches up slowly; no snap from gas or
//      angle (a side pull is slow: pull x cos); only a shock load snaps the rope
test('winch slack take-up: slack reels ~3x the loaded speed, eases down with no shock load; re-attaching is not a faster tighten', ['winch', 'full'], check => {
  const { phys, car } = make(flat('rock', { anchors: [{ x: 12, y: 0.8 }] }), { x: 0, y: 0 });
  const W = car.winch, rs = W.reelSpeed;
  car.controls.brake = 1; run(phys, 0.5);
  W.attach({ x: 12, y: 0.8 });
  const d0 = Math.hypot(12 - W.mountWorld().x, 0.8 - W.mountWorld().y);
  W.length = d0 + 3;                                         // 3 m of slack
  car.controls.winch = 1;
  const l0 = W.length; run(phys, 0.5); const fast = (l0 - W.length) / 0.5;
  check('slack: line speed ~3x the loaded speed', fast > 2.4 * rs && fast < 3.1 * rs, `${n2(fast)} m/s vs reel ${rs}`);
  let maxT = 0, maxDl = 0, prev = W.length;
  run(phys, 4, () => { maxT = Math.max(maxT, W.tension); maxDl = Math.max(maxDl, prev - W.length); prev = W.length; });
  check('taut: no shock load (peak tension < 60 % of break, rope intact)', maxT < 0.6 * W.breakTension && !W.broken && W.attached, `peak ${(maxT / 1000).toFixed(1)} kN`);
  // re-attach: release with 2 m of slack, press again: the paid-out line is kept (not snapped taut)
  car.controls.winch = 0; run(phys, 0.1);
  W.detach(); W.attach({ x: 12, y: 0.8 });
  const dNow = Math.hypot(12 - W.mountWorld().x, 0.8 - W.mountWorld().y);
  W.length = dNow + 2; W.detach(); W.attach({ x: 12, y: 0.8 });
  check('re-attach keeps the paid-out line (slack stays slack)', W.length >= dNow + 1.95, `${n2(W.length)} m vs span ${n2(dNow)} m`);
});

test('winch wall: Jeep 30 kN (others x1.25) climbs a 55° x 1.8 m wall on the rope alone in 20-55 s; gas helps (no snap from gas); a rope off the heading pulls x cos (slower, no snap); only a shock load snaps it; > maxLength never hooks', ['winch', 'full'], check => {
  const W = 20, H = 1.8, run1 = H / Math.tan(55 * Math.PI / 180), top = W + run1;
  const lvl = { ground: [{ surface: 'rock', points: [[-200, 0], [W, 0], [top, H], [W + 200, H]] }], anchors: [{ x: top + 7, y: H + 0.6 }] };
  const OLD = { crawler01: 24000, crawler02: 36000, crawler03: 20000, crawler04: 22000, crawler05: 27000 };
  const pulls = Object.entries(OLD).map(([id, o]) => `${id.slice(-2)} ${VEHICLES[id].winch.maxPull / 1000}/${o / 1000}`);
  check('maxPull: Jeep 30 kN, every rig x 1.25 of its old pull', CFG.winch.maxPull === 30000 && Object.entries(OLD).every(([id, o]) => Math.abs(VEHICLES[id].winch.maxPull / o - 1.25) < 1e-9), pulls.join(', '));
  const go = (gas, yaw = 0) => {
    const { phys, car } = make(clone(lvl), { x: W - 1 - CFG.winch.mount[0], y: 0 }, CFG);
    if (yaw) { car.yaw = yaw; car._lateralSync(); }
    shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', fourWD: true, lockF: true, lockR: true });
    run(phys, 1);
    Object.assign(car.controls, { winch: 1, throttle: gas });
    let t = null, att = false, k = 1;
    run(phys, 60, i => {
      att = att || car.winch.attached;
      if (car.winch.attached && car.winch.tension > 0.3 * car.winch.maxPull) k = Math.min(k, car.winch.pullK);
      const s = car.getState();
      if (Math.min(s.wheels[2].x, s.wheels[3].x) > top + 0.3) { t = (i + 1) * FIXED_DT; return false; }
      if (car.winch.broken) return false;
    });
    return { t, att, snap: !!phys.events.find(e => e.type === 'winch-break'), k };
  };
  const a = go(0), b = go(0.3), c = go(1), d = go(0, 0.5);
  const f = o => `${o.t ? n2(o.t) + ' s' : 'no pass'}${o.snap ? ' SNAP' : ''}`;
  check('winch only (no gas): attaches, climbs past the wall top in 20-55 s (far-edge rope angle), rope intact', a.att && a.t >= 20 && a.t <= 55 && !a.snap, f(a));
  check('winch + gas 0.3 / full gas: faster, no snap (gas never snaps the rope by itself)', b.t != null && b.t < a.t && !b.snap && !c.snap, `0.3 ${f(b)}, full ${f(c)}`);
  check('rope ~29° off the heading (yaw 0.5 rad): pull x cos (<= 0.9), slower than straight, no snap', !d.snap && d.k < 0.9 && (d.t == null || d.t > a.t), `${f(d)}, pullK ${n2(d.k)}`);
  check('no gas / angle snap keys left (TUNING.winch gone)', !TUNING.winch);   // slack take-up lives in TUNING.winchSlack
  const { car } = make(flat('rock'), { x: 0, y: 0 }, CFG), m = car.winch.mountWorld();
  check('an anchor beyond the rope (Jeep maxLength <= 18 m) never hooks up', car.winch.maxLength <= 18 && car.winch.attach({ x: m.x + 18.2, y: m.y }) === false && !car.winch.attached, `maxLength ${car.winch.maxLength} m`);
});

// ---- 12c. slope hold (stiction): stopped on a slope, in gear off the gas / braked, it stays put -----------------------------
/** Stopped (braked 2 s, settled) on a `deg` rock incline (facing up), then `mode` for 1 s settle + 10 s: x / z drift (m). */
function parkDrift(cfg, deg, mode, extra = {}, yaw = 0, opt = {}) {
  const t = Math.tan(deg * Math.PI / 180), x = SLOPE_X0 + 20;
  const { phys, car } = make(slope(deg, opt.surface || 'rock', extra), { x, y: (x - SLOPE_X0) * t, angle: deg * Math.PI / 180 }, cfg);
  if (yaw) { car.yaw = yaw; car._lateralSync(); }
  const rg = mode === 'brake' ? 'L' : mode;
  shiftTo(car, rg); Object.assign(car.controls, { brake: 1, throttle: 0, range: rg, fourWD: !!opt.fourWD });
  run(phys, 2);
  if (opt.off) car.ignition();                         // key off: parked in gear, engine dead
  car.controls.brake = mode === 'brake' ? 1 : 0;
  run(phys, 1);
  const s0 = car.getState(), x0 = s0.x, z0 = s0.z;
  run(phys, opt.secs || 10);
  const s = car.getState();
  return { dx: s.x - x0, dz: s.z - z0 };
}
const RIGS_ALL = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'];
// ---- 12b. bridges: ends blend into the ground (abutments, clear approach), every rig crosses every shipped bridge ------------
test('bridges: every bridge in every level: abutment flush with the deck end (no gap / rock under it), clear approach (2.5 m in, 1.5 m out: no step, log, rock); every rig crosses in L and L+ without wedging', ['level', 'full'], check => {
  const bad = [], geo = [], rows = [];
  const IN = 2.5, OUT = 1.5;
  for (const lid of Object.keys(LEVELS)) {
    const lv = LEVELS[lid];
    (lv.bridges || []).forEach((B, bi) => {
      const phys = new PhysicsWorld(lv), tag = `${lid} b${bi}`, ax = B.from[0], bx = B.to[0];
      // abutments: the ground right under each deck end follows the unloaded deck line (<= 3 cm under it) for BRIDGE.abut m
      const pl = phys.bridges[bi].planks, first = pl[0], last = pl[pl.length - 1];
      for (const [e, pk, dir] of [[B.from, first, 1], [B.to, last, -1]]) {
        const a = pk.getAngle(), k = Math.tan(a);
        let gap = 0;
        for (let u = 0.05; u <= PHYS.BRIDGE.abut - 0.05; u += 0.05) { const x = e[0] + dir * u; gap = Math.max(gap, e[1] + k * (x - e[0]) - phys.groundAt(x)); }
        geo.push(`${tag} ${dir > 0 ? 'in' : 'out'} gap ${n3(gap)}`);
        if (gap > 0.03) bad.push(`${tag} ${dir > 0 ? 'entry' : 'exit'}: ${n3(gap)} m gap under the deck end`);
      }
      // clear approach: no zone step, log, rock polygon or rough within IN m before the entry / OUT m after the exit
      const near = (x0, x1) => (x1 > ax - IN && x0 < ax) || (x0 < bx + OUT && x1 > bx);
      for (const z of lv.zones || []) if (z.dy && near(z.x0, z.x1)) bad.push(`${tag}: zone dy ${z.dy} at ${z.x0}-${z.x1}`);
      for (const l of lv.logs || []) if (near(l.x - l.r, l.x + l.r)) bad.push(`${tag}: log at ${l.x}`);
      for (const p of lv.polygons || []) { const xs = p.points.map(q => q[0]); if (near(Math.min(...xs), Math.max(...xs))) bad.push(`${tag}: polygon at ${Math.min(...xs)}`); }
      for (const r of lv.rough || []) if (near(r.x0, r.x1)) bad.push(`${tag}: rough at ${r.x0}`);
      // grade: the approach meets the deck end within 12° (no lip / kink at the joint)
      for (const [e, pk, dir] of [[B.from, first, -1], [B.to, last, 1]]) {
        const gx = e[0] + dir * 0.6, g = Math.atan2((phys.groundAt(gx) - e[1]) * dir, 0.6), d = pk.getAngle();
        if (Math.abs(g - d) > 12 * Math.PI / 180) bad.push(`${tag} ${dir < 0 ? 'entry' : 'exit'} kink ${n2((g - d) * 180 / Math.PI)}°`);
      }
      // crossing: every rig, 4WD + lockers, L at half gas and L+ flat out, from 5 m before the deck
      for (const id of RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id))) for (const [g, gas] of [['L', 0.5], ['L+', 1]]) {
        const x0 = ax - 5, { phys: P, car } = make(lv, { x: x0, y: groundY(lv, x0) }, VEHICLES[id]);
        shiftTo(car, g); Object.assign(car.controls, { range: g, fourWD: true, lockF: true, lockR: true, throttle: gas });
        let pass = false, pmax = 0, low = 0, body = false;
        run(P, 40, () => {
          const s = car.getState();
          if (s.x > ax - 3) pmax = Math.max(pmax, Math.abs(s.angle) * 180 / Math.PI);
          // past the abutments only the deck may carry a tyre (any other contact = down in the gorge / on the rock under the deck)
          const A = PHYS.BRIDGE.abut + 0.05;
          for (const w of s.wheels) for (const c of w.contacts || []) if (c.x > ax + A && c.x < bx - A && c.surface !== (B.surface || 'wetwood')) low = Math.max(low, P.groundAt(ax) - c.y);
          for (const c of s.chassisContacts || []) if (c.x > ax && c.x < bx && c.surface !== (B.surface || 'wetwood') && c.surface !== 'wood') body = true;
          if (Math.min(s.wheels[2].x, s.wheels[3].x) > bx + 0.5) { pass = true; return false; }   // rear axle off the deck (a wall shelf past the exit wants steering)
        });
        const r = `${tag} ${id.slice(-2)} ${g}: ${pass ? 'pass' : 'STUCK x ' + n2(car.getState().x)} pitch ${n2(pmax)}°${low ? ' GORGE ' + n2(low) : ''}${body ? ' BODY' : ''}`;
        rows.push(r);
        if (!pass || pmax > 30 || low || body) bad.push(r);
      }
    });
  }
  check('abutments flush, approaches clear, no kink at the joint', !bad.some(b => !b.includes(': pass') && !b.includes('STUCK')), bad.filter(b => !/ L\+?: /.test(b)).join('; ') || geo.join(', '));
  check('every rig crosses every bridge (L half gas, L+ full): pitch <= 30°, no tyre on rock under the deck, no body on the ground', !bad.some(b => / L\+?: /.test(b)), bad.filter(b => / L\+?: /.test(b)).join('; ') || `${rows.length} crossings ok`);
  check.report('crossings', rows.join(', '));
});

// ---- 6e. RESET tap frees ANY stuck state ----------------------------------------------------------------------------------
test('RESET tap: flipped, wedged nose-up (57°) with the body in the ground, chassis sunk, stalled, on a bridge deck: upright on the trail, wheels down, engine on, drives away', ['recover', 'full'], check => {
  const rows = [], bad = [];
  const Vec2 = PHYS.planck.Vec2, pose = (car, x, y, ang) => { car.chassis.setTransform(Vec2(x, y), ang); car.chassis.setLinearVelocity(Vec2(0, 0)); car.chassis.setAngularVelocity(0); car._placeWheels(); };
  const L03B = LEVELS.level03, bx = L03B.bridges[0].from[0], bdeck = L03B.bridges[0].from[1];
  const cases = [
    ['flipped', flat('rock'), 0, car => { pose(car, 0, 1.2, Math.PI); }],
    ['wedged 57° body in ground', flat('rock'), 0, car => { pose(car, 0, 0.6, 1.0); car.z = 0.3; }],
    ['chassis sunk 0.4 m', flat('rock'), 0, car => { const p = car.chassis.getPosition(); pose(car, p.x, p.y - 0.4, 0); }],
    ['stalled + off the trail', flat('rock'), 0, car => { car._stall('lug'); car.z = 3.5; }],
    // (poses never overlap the deck planks: teleporting a chassis into the chain blasts planks away, which no drive can do)
    ['wedged at the L03 bridge entry', L03B, bx - 2, car => { pose(car, bx - 2.9, bdeck + 0.6, 1.0); car.z = 0.25; car._stall('impact'); }],
    ['tilted + stalled on the L03 bridge deck', L03B, bx - 1.2, (car, phys) => {   // crawl to mid-deck, then knock it askew (a gentle drop:
      car.controls.throttle = 0.5; run(phys, 12, () => car.getState().x < bx + 3.5); car.controls.throttle = 0;   // > breakVn snaps the deck)
      const p = car.chassis.getPosition(); pose(car, p.x, p.y + 0.25, -0.35); car.z = 1.2; car._stall('lug'); }],
  ];
  for (const [name, lvl, x0, wedge] of cases) {
    const phys = new PhysicsWorld(lvl), car = new Vehicle(phys, CFG, { x: x0, y: phys.groundAt(x0) });
    car.startEngine(); shiftTo(car, 'L'); car.controls.fourWD = true;
    run(phys, 1);
    wedge(car, phys); run(phys, 1);
    car.recover(0.9, 0);
    run(phys, 2);
    const s = { ...car.getState() }, ga = car._topAt(s.x - 1, s.z), gb = car._topAt(s.x + 1, s.z), onDeck = s.x > bx && s.x < L03B.bridges[0].to[0] && lvl === L03B;
    const grade = Math.atan2(gb - ga, 2), tilt = Math.abs(wrap(s.angle - grade));
    const grounded = s.wheels.filter(w => w.grounded).length, deckOk = !onDeck || s.y > bdeck - 0.6;
    const x1 = s.x;
    Object.assign(car.controls, { throttle: 0.6 }); run(phys, 3);
    const moved = car.getState().x - x1;
    const ok = tilt < (onDeck ? 0.25 : 0.12) && grounded === 4 && Math.abs(s.z) <= TRAIL.half + 1e-6 && s.engineOn && !s.upsideDown && deckOk && moved > 0.5;
    rows.push(`${name}: tilt ${n2(tilt * 57.3)}° wheels ${grounded} z ${n2(s.z)} engine ${+s.engineOn} moved ${n2(moved)} m${onDeck ? ' deck y ' + n2(s.y) : ''}${s.upsideDown ? " UPSIDE-DOWN" : ""}${deckOk ? "" : " OFF-DECK"} x ${n2(s.x)}`);
    if (!ok) bad.push(rows[rows.length - 1]);
  }
  check('every stuck state: upright on the grade (<= 7°), 4 wheels down, z on the trail, engine on, drives off (> 0.5 m in 3 s)', !bad.length, bad.join('; ') || rows.join('; '));
});

test('slope hold: stopped on 10 / 20 / 30° rock, every rig, braked or in gear (L- / L / L+ / H) off the gas: drift <= 2 cm in 10 s', ['braking', 'full'], check => {
  const bad = { brake: [], gear: [] }, worst = { brake: 0, gear: 0 };
  for (const id of RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id))) for (const deg of [10, 20, 30]) for (const mode of ['brake', 'L-', 'L', 'L+', 'H']) {
    const d = parkDrift(VEHICLES[id], deg, mode), k = mode === 'brake' ? 'brake' : 'gear', m = Math.hypot(d.dx, d.dz);
    worst[k] = Math.max(worst[k], m);
    if (m > 0.02) bad[k].push(`${id} ${deg}° ${mode}: ${n3(d.dx)} m`);
  }
  check('braked (all four brakes, near-standstill stiction up to the tyre grip): <= 2 cm', !bad.brake.length, bad.brake.join('; ') || `worst ${n3(worst.brake)} m`);
  check('in gear, no gas, no brake: the engine static hold (L- strongest ... H weakest) keeps it within 2 cm', !bad.gear.length, bad.gear.join('; ') || `worst ${n3(worst.gear)} m`);
});
test('respawn: _teleport (RESET / checkpoint) zeroes the body-roll damper state (sRoll / sRollV): no roll kick after a respawn', ['recover', 'smoke'], check => {
  const roll = poke => {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0.5 });
    run(phys, 1);
    if (poke) { car.sRoll = 0.08; car.sRollV = 1.5; }
    car.recover(0.9, 0);
    const a = [car.sRoll, car.sRollV];
    const tr = []; run(phys, 1, () => { tr.push(car.getState().bodyRoll); });
    return { a, tr };
  };
  const A = roll(false), B = roll(true), d = Math.max(...A.tr.map((r, i) => Math.abs(r - B.tr[i])));
  check('sRoll = sRollV = 0 right after the respawn; the 1 s roll trace matches an unpoked respawn', B.a[0] === 0 && B.a[1] === 0 && d < 1e-9, `after ${B.a.map(n3).join(' / ')}, max roll diff ${d.toExponential(1)}`);
});
test('slope hold 45°: stopped on 45° rock, every rig: braked, and in gear (L- / L) with the engine OFF in 4WD: drift <= 2 cm in 10 s', ['braking', 'full'], check => {
  const bad = { brake: [], off: [] }, worst = { brake: 0, off: 0 };
  for (const id of RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id))) for (const mode of ['brake', 'L-', 'L']) {   // L+ / H staticG (0.6 / 0.55 g) < sin 45° = 0.71 g: they roll, by design
    const k = mode === 'brake' ? 'brake' : 'off', d = parkDrift(VEHICLES[id], 45, mode, {}, 0, { fourWD: true, off: k === 'off' }), m = Math.hypot(d.dx, d.dz);
    worst[k] = Math.max(worst[k], m);
    if (!(m <= 0.02)) bad[k].push(`${id} ${mode}: ${n3(d.dx)} m`);
  }
  check('45° braked (4WD): <= 2 cm', !bad.brake.length, bad.brake.join('; ') || `worst ${n3(worst.brake)} m`);
  check('45° in gear, engine off, 4WD, no brake: <= 2 cm', !bad.off.length, bad.off.join('; ') || `worst ${n3(worst.off)} m`);
});
// ---- X1 set (step 6a tyre core; docs/tests.md "X1 set"): the fixed crawler drives re-run after every tyre / rig tuning change ----
// Limits marked HARD are the spec's numbers (slope hold 1 cm / 30 s, break-loose 1.25, peak slip 0.15, spin floor 0.70, relaxation 0.01 m).
const planck = PHYS.planck;
const X1R = RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id));
const X1S = TUNING.surfaces || { rock: { mu: 1.05 }, dirt: { mu: 0.85 }, mud: { mu: 0.26 } };
const noJitter = fn => { const V = TUNING.variance, a = V.noiseAmp, j = V.muJitter; V.noiseAmp = 0; V.muJitter = 0; try { return fn(); } finally { V.noiseAmp = a; V.muJitter = j; } };
const tyreOf = car => car.tyre || { mu: car.cfg.wheels.grip ?? 1, peakSlip: 0.15, spinFloor: 0.7, relax: 0.01 };
const { rigReport } = await import('../tools/rig-tuning.mjs');

test('x1 slope hold: every rig parked on the steepest slope (45° rock in 4WD; dirt / mud at their grip cap), brake held, or in gear (L- / L) with the engine off: drift < 1 cm in 30 s', ['braking', 'full'], check => {
  const rows = [], bad = [], cap = n => Math.floor(Math.atan(X1S[n].mu) * 180 / Math.PI);
  for (const id of X1R) {
    const r = [];
    for (const [surf, deg, mode] of [['rock', 45, 'brake'], ['rock', 45, 'L-'], ['rock', 45, 'L'], ['dirt', cap('dirt'), 'brake'], ['mud', cap('mud'), 'brake']]) {
      const d = parkDrift(VEHICLES[id], deg, mode, {}, 0, { fourWD: true, off: mode !== 'brake', secs: 30, surface: surf }), m = Math.hypot(d.dx, d.dz);
      r.push(`${surf} ${deg}° ${mode === 'brake' ? 'brake' : mode + ' off'} ${(m * 1000).toFixed(1)}`);
      if (!(m < 0.01)) bad.push(`${id} ${surf} ${deg}° ${mode}: ${(m * 1000).toFixed(1)} mm`);
    }
    rows.push(`${id}: ${r.join(', ')}`);
  }
  check('HARD: drift < 1 cm in 30 s, every rig, every case', !bad.length, bad.join('; ') || 'all under 10 mm');
  check.report('drift mm in 30 s', rows.join(' | '));
});

test('x1 tyre curve: a locked tyre breaks loose at 1.25 x its peak force, slides at the 0.70 spin floor, grip climbs back to the peak and it hooks up at slip 0.15; bite follows over ~0.01 m of slip', ['terrain', 'smoke'], check => noJitter(() => {
  const S = TUNING.slip, VM = S.vMin, BL = S.breakLoose ?? 1.25, g = 9.81, rows = [];
  for (const id of ['crawler01', 'crawler02', 'crawler05'].filter(id => X1R.includes(id))) {
    const cfg = { ...VEHICLES[id], brakes: { ...VEHICLES[id].brakes, torque: 60000 } };   // wheels locked solid: the tyre alone decides
    const mk = () => { const phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, cfg, { x: 0, y: 0 }); car.controls.brake = 1; run(phys, 1.5); return { phys, car }; };
    const push = (car, v) => { for (const b of [car.chassis, ...car.wheels.map(w => w.body)]) b.setLinearVelocity(planck.Vec2(v, 0)); };
    // 1. break-loose: a slowly growing pull on the chassis (eased to the peak force, then +0.02 x peak per s) until the hubs have slid 1 cm
    let A = mk(); const TY = tyreOf(A.car), muP = X1S.rock.mu * TY.mu, W = A.car.weight; let brk = NaN;
    const hubX = car => mean(car.wheels.map(w => w.body.getPosition().x)); let xRef = 0;
    run(A.phys, 30, i => { const t = i * FIXED_DT, F = muP * W * (t < 2 ? 0.5 * t : 1 + 0.02 * Math.max(0, t - 3)); A.car.chassis.applyForce(planck.Vec2(F, 0), A.car.chassis.getWorldCenter(), true);
      if (t < 3) xRef = hubX(A.car); else if (hubX(A.car) - xRef > 0.01) { brk = F / (muP * W); return false; } });
    // 2. slide from 4 m/s: deceleration at full slip (floor), near the peak, and the speed where the tyres hook up again
    A = mk(); push(A.car, 4);
    const tr = []; let vHook = NaN, was = true, bHook = NaN;
    run(A.phys, 5, () => { const v = A.car.forwardSpeed(), loose = A.car.wheels.some(w => w.tire.loose); tr.push(v); if (was && !loose && v < 1) vHook = v; if (v < 1) was = loose; if (loose) bHook = mean(A.car.wheels.filter(w => w.tire.loose).map(w => w.tire.bite)); return v > 0.01; });
    const dec = (v1, v0) => { const i1 = tr.findIndex(v => v <= v1), i0 = tr.findIndex(v => v <= v0); return (tr[i1] - tr[i0]) / ((i0 - i1) * FIXED_DT) / (muP * g); };
    const floor = dec(3.5, 1.6); let nearPeak = 0;                 // λ 1 (floor); best 50 ms of the slide below vMin = the grip near the peak
    for (let i = tr.findIndex(v => v <= VM), w = Math.round(0.05 / FIXED_DT); i + w < tr.length && tr[i + w] > Math.max(vHook, 0.05); i++) nearPeak = Math.max(nearPeak, (tr[i] - tr[i + w]) / (w * FIXED_DT) / (muP * g));
    // 3. relaxation: slide from 0.8 m/s, bite sampled every sub-step vs slip distance: distance to cover 63 % of the way to its target
    A = mk(); push(A.car, 0.8);
    const t0 = A.car.wheels[2].tire, smp = []; let d = 0;
    A.phys.subStep.push(h => { d += (t0.slip || 0) * h; smp.push([d, t0.bite, t0.lam]); });
    run(A.phys, 0.25);
    const b0 = BL, k = smp.findIndex(([, b]) => b < b0 - 1e-6), relax = (() => {   // first moving sample; per-sample target = the curve at that slip ratio
      if (k < 0) return NaN;
      for (let i = k; i < smp.length; i++) { const tgt = 1 - (1 - TY.spinFloor) * (x => x * x * (3 - 2 * x))(Math.max(0, Math.min(1, (smp[i][2] - TY.peakSlip) / (1 - TY.peakSlip)))); if ((smp[i][1] - tgt) / (b0 - tgt) < 1 / Math.E) return smp[i][0] - smp[k - 1 < 0 ? 0 : k - 1][0]; }
      return NaN; })();
    rows.push(`${id}: break ${n3(brk)}x floor ${n3(floor)} near-peak ${n3(nearPeak)} hook at slip ${n3(vHook / VM)} relax ${(relax * 1000).toFixed(1)} mm`);
    check(`${id} HARD: breaks loose at 1.25 x the peak force (+-4 %)`, Math.abs(brk - 1.25) < 0.05, n3(brk));
    check(`${id} HARD: full slide = spin floor 0.70 of the peak (+-0.04)`, Math.abs(floor - TY.spinFloor) < 0.04 && Math.abs(TY.spinFloor - 0.7) < 1e-9, n3(floor));
    check(`${id}: a real peak: sliding slower than vMin the grip climbs (best 50 ms > 1.15 x the full-spin grip, <= 1.1) and the bite is back near the peak (0.9 .. 1) when it hooks up`, nearPeak > 1.15 * floor && nearPeak < 1.1 && bHook >= 0.9 && bHook <= 1 + 1e-9, `${n3(nearPeak)} vs ${n3(floor)}, bite at hook-up ${n3(bHook)}`);
    check(`${id} HARD: hooks up only once the slip is back at peak slip 0.15 (never above it)`, vHook / VM <= 0.15 + 1e-9 && vHook / VM > 0.04 && Math.abs(TY.peakSlip - 0.15) < 1e-9, n3(vHook / VM));
    check(`${id} HARD: relaxation length ~0.01 m (bite covers 63 % of the way within 5 .. 20 mm of slip)`, relax >= 0.005 && relax <= 0.02 && Math.abs(TY.relax - 0.01) < 1e-9, `${(relax * 1000).toFixed(1)} mm`);
  }
  check.report('tyre curve', rows.join(' | '));
}));

test('x1 tyre set: the per-rig set is live (setTyre / blendTyre): a blended set changes the measured spin floor and peak grip, the base set restores it, deterministic', ['terrain', 'smoke'], check => noJitter(() => {
  const { blendTyre, tyreSet, TYRE_KEYS } = RIGM, g = 9.81;
  const cfg = { ...VEHICLES.crawler01, brakes: { ...VEHICLES.crawler01.brakes, torque: 60000 } };
  // locked-wheel slide from 4 m/s on rock: deceleration at full slip / (surface mu x g) = tyre mu x spin floor
  const slide = set => { const phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, cfg, { x: 0, y: 0 }); car.controls.brake = 1; run(phys, 1.5); if (set) car.setTyre(set);
    for (const b of [car.chassis, ...car.wheels.map(w => w.body)]) b.setLinearVelocity(planck.Vec2(4, 0)); const tr = []; run(phys, 3, () => { tr.push(car.forwardSpeed()); return tr[tr.length - 1] > 1.5; });
    const i1 = tr.findIndex(v => v <= 3.5), i0 = tr.findIndex(v => v <= 1.6); return { k: (tr[i1] - tr[i0]) / ((i0 - i1) * FIXED_DT) / (X1S.rock.mu * g), car, hash: phys.hash() }; };
  const base = slide(null), B = base.car.tyreBase, aired = tyreSet({ mu: 1.2, peakSlip: 0.25, spinFloor: 0.9, crr: 0.8, crrSoft: 0.6, relax: 0.03, inertia: B.inertia * 1.1 }), half = blendTyre(B, aired, 0.5);
  const h = slide(half), back = slide({ ...B }), again = slide(half);
  check('tuning.tyre of the truck JSON is the base set (every key a number)', TYRE_KEYS.every(k => Number.isFinite(B[k])) && B.peakSlip === 0.15 && B.spinFloor === 0.7 && B.relax === 0.01, JSON.stringify(B));
  check('blendTyre(base, other, 0.5) is the midpoint of every key', TYRE_KEYS.every(k => Math.abs(half[k] - (B[k] + aired[k]) / 2) < 1e-12), JSON.stringify(half));
  check('a slide on the blended set decelerates at its own mu x floor (1.1 x 0.8), the base set at 1.0 x 0.7 (+-0.04)', Math.abs(base.k - B.mu * B.spinFloor) < 0.04 && Math.abs(h.k - half.mu * half.spinFloor) < 0.04, `base ${n3(base.k)} blended ${n3(h.k)}`);
  check('setTyre(base) restores the base behaviour exactly; the same swap twice = the same state (deterministic); wheel inertia follows the set', back.hash === base.hash && again.hash === h.hash && h.hash !== base.hash && Math.abs(h.car.wheels[0].body.getInertia() - half.inertia) < 1e-9,
    `hash base ${base.hash} restored ${back.hash} blended ${h.hash} / ${again.hash}, wheel I ${n3(h.car.wheels[0].body.getInertia())}`);
}));

test('x1 surface hold: on a tilt table a braked rig stays put up to the hooked cap of its surface, atan(hold x mu x tyre mu), and slides there, +-1.5° (tyre mu 1: rock 52.7°, dirt 43.1°, gravel 35.8°, sand 28.8°, clay 22.8°, mud 15.3°)', ['braking', 'full'], check => noJitter(() => {
  const rows = [], bad = [], g = 9.81, want = { rock: 1.25, dirt: 1.1, gravel: 1, sand: 1, clay: 1.05, mud: 1.05 };
  for (const id of ['crawler01', 'crawler02'].filter(id => !VEH_ONLY || VEH_ONLY.test(id))) for (const surf of Object.keys(want)) {
    const sf = X1S[surf], hold = sf.hold ?? TUNING.slip.breakLoose, cap = Math.atan(hold * sf.mu * (VEHICLES[id].wheels.grip ?? 1)) * 180 / Math.PI;
    // tilt table: gravity swung nose-up (fast to 6° under the cap, then 0.5°/s), stock brakes held; slide = backward faster than 0.1 m/s
    const { phys, car } = make(flat(surf), { x: 0, y: 0 }, VEHICLES[id]); car.controls.brake = 1; car.controls.fourWD = true; run(phys, 1.5);
    let deg = 0, at = NaN;
    run(phys, 60, () => { deg += (deg < cap - 6 ? 8 : 0.5) * FIXED_DT; const r = deg * Math.PI / 180; phys.world.setGravity(planck.Vec2(-g * Math.sin(r), -g * Math.cos(r)));
      if (car.forwardSpeed() < -0.1) { at = deg; return false; } });
    rows.push(`${id} ${surf} cap ${cap.toFixed(1)}° slides at ${at.toFixed(1)}°`);
    if (!(hold === want[surf] && Math.abs(at - cap) < 1.5)) bad.push(`${id} ${surf} (hold ${hold}): cap ${cap.toFixed(1)}°, slides at ${at.toFixed(1)}°`);
  }
  check('every surface: the rig first slides within 1.5° of its cap (not before, not later); hold = rock 1.25, dirt 1.1, clay / mud 1.05, gravel / sand 1.0', !bad.length, bad.join('; ') || 'all');
  check.report('surface hold', rows.join(' | '));
}));

test('x1 spin-out recovery: floored against a rock step the driven tyres break loose and fall to the spin floor; back off the gas: they hook up; rolling resistance stops a coasting rig and never moves a parked one', ['terrain', 'full'], check => noJitter(() => {
  const rows = [];
  for (const id of X1R) {
    const cfg = VEHICLES[id], R = cfg.wheels.radius, fx = cfg.axles[0].mount[0], H = 2 * R;
    const { phys, car } = make({ ground: [{ surface: 'rock', points: [[-50, 0], [8, 0], [8.02, H], [100, H]] }] }, { x: 8 - fx - R - 0.05, y: 0 }, cfg);
    run(phys, 1); shiftTo(car, 'L-');
    const TY = tyreOf(car), rear = [car.wheels[2], car.wheels[3]], tread = w => Math.abs(w.body.getAngularVelocity()) * R;
    Object.assign(car.controls, { range: 'L-', throttle: 1, fourWD: false, lockR: true });
    const b1 = [], v1 = []; run(phys, 3, i => { if (i > 2 * SPS) for (const w of rear) { b1.push(w.tire.bite ?? 1); v1.push(tread(w)); } });
    const loose1 = rear.every(w => w.tire.loose), bite1 = mean(b1), spin1 = mean(v1);
    car.controls.throttle = 0; let tHook = NaN; run(phys, 2, i => { if (!(tHook >= 0) && rear.every(w => !w.tire.loose)) tHook = i * FIXED_DT; });
    const loose2 = rear.some(w => w.tire.loose), bite2 = Math.min(...rear.map(w => w.tire.bite ?? 1)), spin2 = Math.max(...rear.map(tread));
    car.controls.throttle = 0.08; run(phys, 1.5);
    const loose3 = rear.some(w => w.tire.loose);
    rows.push(`${id}: floored bite ${n2(bite1)} tread ${n2(spin1)} m/s -> off gas hooked in ${n2(tHook)} s bite ${n2(bite2)} tread ${n2(spin2)} m/s; feathered ${loose3 ? 'LOOSE' : 'hooked'}`);
    check(`${id}: floored (L-, rear drive, locked) both rear tyres spin and lose grip (bite at the spin floor ${TY.spinFloor} +-0.05)`, loose1 && Math.abs(bite1 - TY.spinFloor) < 0.05 && spin1 > 0.8, `loose ${loose1} bite ${n2(bite1)} tread ${n2(spin1)} m/s`);
    check(`${id}: the spin winds down with the engine (flywheel carry, TUNING.flywheel): the hook-up in L- takes > 0.3 s`, tHook > 0.3, `${n2(tHook)} s`);
        check(`${id}: off the gas they hook up again (within 2 s, tread stopped, grip back at >= 95 % of the peak) and stay hooked on a feathered gas`, !loose2 && tHook < 2 && spin2 < 0.2 && bite2 >= 0.95 && !loose3, `hooked ${!loose2} after ${n2(tHook)} s, bite ${n2(bite2)}, tread ${n2(spin2)} m/s`);
  }
  // rolling resistance is a friction torque: parked in neutral nothing moves; coasting, the mud stops it far sooner than rock
  const coast = surf => { const { phys, car } = make(flat(surf), { x: 0, y: 0 }, VEHICLES.crawler01); run(phys, 1); car.controls.gate = 'N'; run(phys, 0.5); const x0 = car.getState().x; run(phys, 3); const still = Math.abs(car.getState().x - x0);
    for (const b of [car.chassis, ...car.wheels.map(w => w.body)]) b.setLinearVelocity(planck.Vec2(3, 0)); for (const w of car.wheels) w.body.setAngularVelocity(-3 / VEHICLES.crawler01.wheels.radius);
    const xa = car.getState().x; let t = 0; run(phys, 20, () => { t += FIXED_DT; return Math.abs(car.forwardSpeed()) > 0.05; }); return { still, dist: car.getState().x - xa, t }; };
  const cr = coast('rock'), cm = coast('mud');
  check('neutral on flat rock / mud: parked = no creep (< 1 mm in 3 s); coasting from 3 m/s the mud stops it in under a third of the rock distance', cr.still < 0.001 && cm.still < 0.001 && cm.dist < cr.dist / 3 && cm.dist > 0.5,
    `still rock ${(cr.still * 1000).toFixed(2)} mm mud ${(cm.still * 1000).toFixed(2)} mm; coast rock ${n2(cr.dist)} m mud ${n2(cm.dist)} m`);
  check.report('spin-out', rows.join(' | '));
}));

test('x1 step climb + 45° rock: every rig climbs a 0.6 R rock step (L-, 4WD, lockers, half gas) and drives up 45° rock from a standstill on it in 4WD on a feathered gas (lockers or open diffs)', ['terrain', 'full'], check => {
  const rows = [];
  for (const id of X1R) {
    const cfg = VEHICLES[id], R = cfg.wheels.radius, fx = cfg.axles[0].mount[0], rx = cfg.axles[1].mount[0], H = +(0.6 * R).toFixed(2);
    // step climb: time until the rear axle is past the edge
    const a = make({ ground: [{ surface: 'rock', points: [[-50, 0], [8, 0], [8.02, H], [100, H]] }] }, { x: 8 - fx - R - 0.3, y: 0 }, cfg);
    run(a.phys, 1); shiftTo(a.car, 'L-'); Object.assign(a.car.controls, { range: 'L-', throttle: 0.5, fourWD: true, lockF: true, lockR: true });
    let tUp = NaN, loose = 0, n = 0; run(a.phys, 12, i => { for (const w of a.car.wheels) { n++; if (w.tire.loose && w.tire.bite < 0.95) loose++; } if (a.car.getState().x + rx > 8.3) { tUp = i * FIXED_DT; return false; } });
    // 45° rock: parked on it (brake), then a feathered gas in L- 4WD for 12 s (eases in toward ~2.5 km/h, lifts while any tyre is loose);
    // with both lockers, and with open diffs
    const climb = locks => { const b = make(slope(45, 'rock'), onSlope(45, 30), cfg); b.car.controls.brake = 1; b.car.controls.fourWD = true; run(b.phys, 1.5); shiftTo(b.car, 'L-');
      Object.assign(b.car.controls, { range: 'L-', brake: 0, throttle: 0.2, fourWD: true, lockF: locks, lockR: locks }); const x0 = b.car.getState().x; let pit = 0, thr = 0.2, back = 0;
      run(b.phys, 12, () => { const v = b.car.forwardSpeed(), ls = b.car.wheels.some(w => w.tire.loose); thr = Math.max(0, Math.min(1, thr + (ls ? -2.5 : Math.max(-0.6, Math.min(0.35, 1.2 * (0.7 - v)))) * FIXED_DT)); b.car.controls.throttle = thr;
        pit = Math.max(pit, b.car.chassis.getAngle()); back = Math.max(back, x0 - b.car.chassis.getPosition().x); });
      const st = b.car.getState(); return { d: (st.x - x0) / Math.cos(Math.PI / 4), pit: pit * 180 / Math.PI, up: !st.upsideDown, back: back / Math.cos(Math.PI / 4) }; };
    const c = climb(true), o = climb(false);
    rows.push(`${id}: step ${H} m in ${n2(tUp)} s (loose ${n2(loose / Math.max(1, n) * 100)} %), 45° locked ${n2(c.d)} m (back ${n2(c.back)}), open ${n2(o.d)} m (back ${n2(o.back)}), pitch ${n2(c.pit)}°`);
    check(`${id}: climbs the ${H} m rock step (0.6 R) at half gas within 12 s`, tUp < 12, `${n2(tUp)} s`);
    check(`${id}: 45° rock, 4WD + lockers, feathered gas in L-: climbs > 3 m along the slope in 12 s, never slides back > 0.6 m, nose stays down (pitch < 60°)`, c.d > 3 && c.back < 0.6 && c.pit < 60 && c.up, `${n2(c.d)} m, back ${n2(c.back)} m, max pitch ${n2(c.pit)}°`);
    check(`${id}: 45° rock, 4WD with open diffs, feathered: also climbs (> 2 m, back < 0.6 m)`, o.d > 2 && o.back < 0.6 && o.up, `${n2(o.d)} m, back ${n2(o.back)} m`);
  }
  check.report('step + 45° rock', rows.join(' | '));
});

// -- step 6b: tyre air (TUNING.air). Drives at road / trail / crawl pressure; the numbers in the checks are hard limits ------------
const AIR = TUNING.air, AIR_N = ['road', 'trail', 'crawl'];
const X1A = {
  /** Climb limit: driving up a tilt table (gravity swung nose-up, 0.5°/s near the limit) in L- 4WD + lockers on a feathered gas;
   *  the steepest angle it still climbs at (> 0.1 m/s) before it stops or slides back. */
  climb(cfg, surf, air, from) {
    const g = 9.81, { phys, car } = make(flat(surf), { x: 0, y: 0 }, cfg); run(phys, 1); car.setAir(air); shiftTo(car, 'L-');
    Object.assign(car.controls, { range: 'L-', throttle: 0.3, fourWD: true, lockF: true, lockR: true }); run(phys, 1.5);
    let deg = 0, top = 0, thr = 0.3, bad = 0;
    run(phys, 90, () => { deg += (deg < from ? 6 : 0.5) * FIXED_DT; const r = deg * Math.PI / 180; phys.world.setGravity(planck.Vec2(-g * Math.sin(r), -g * Math.cos(r)));
      const v = car.forwardSpeed(), ls = car.wheels.some(w => w.tire.loose); thr = Math.max(0, Math.min(1, thr + (ls ? -2.5 : Math.max(-0.6, Math.min(0.6, 1.2 * (0.7 - v)))) * FIXED_DT)); car.controls.throttle = thr;
      if (v > 0.1) { top = deg; bad = 0; } else if (deg > from && (bad += FIXED_DT) > 3) return false; });
    return top;
  },
  /** Launch: parked on a slope (brake), then floored (L, 4WD, lockers): metres along the slope in `secs` (negative = slid back). */
  launch(cfg, surf, deg, air, secs = 5) {
    const { phys, car } = make(slope(deg, surf), onSlope(deg, 30), cfg); car.controls.brake = 1; car.controls.fourWD = true; run(phys, 1.5); car.setAir(air); shiftTo(car, 'L');
    Object.assign(car.controls, { range: 'L', brake: 0, throttle: 1, fourWD: true, lockF: true, lockR: true }); const x0 = car.getState().x; run(phys, secs);
    return (car.getState().x - x0) / Math.cos(deg * Math.PI / 180);
  },
  /** 45° rock from a standstill, feathered gas in L- 4WD (as 'x1 step climb + 45° rock'): metres along the slope in 12 s. */
  rock45(cfg, air, locks) {
    const b = make(slope(45, 'rock'), onSlope(45, 30), cfg); b.car.controls.brake = 1; b.car.controls.fourWD = true; run(b.phys, 1.5); b.car.setAir(air); shiftTo(b.car, 'L-');
    Object.assign(b.car.controls, { range: 'L-', brake: 0, throttle: 0.2, fourWD: true, lockF: locks, lockR: locks }); const x0 = b.car.getState().x; let thr = 0.2, loose = 0, n = 0;
    run(b.phys, 12, () => { const v = b.car.forwardSpeed(), ls = b.car.wheels.some(w => w.tire.loose); thr = Math.max(0, Math.min(1, thr + (ls ? -2.5 : Math.max(-0.6, Math.min(0.35, 1.2 * (0.7 - v)))) * FIXED_DT)); b.car.controls.throttle = thr; n++; if (ls) loose++; });
    return { d: (b.car.getState().x - x0) / Math.cos(Math.PI / 4), loose: loose / n };
  },
  /** Braked on a tilt table (as 'x1 surface hold'): the angle the rig first slides at. */
  slide(cfg, surf, air, from) {
    const g = 9.81, { phys, car } = make(flat(surf), { x: 0, y: 0 }, cfg); car.controls.brake = 1; car.controls.fourWD = true; run(phys, 1.5); car.setAir(air);
    let deg = 0, at = NaN;
    run(phys, 60, () => { deg += (deg < from ? 8 : 0.5) * FIXED_DT; const r = deg * Math.PI / 180; phys.world.setGravity(planck.Vec2(-g * Math.sin(r), -g * Math.cos(r))); if (car.forwardSpeed() < -0.1) { at = deg; return false; } });
    return at;
  },
  /** Rock step (h x R) at half gas in L- 4WD + lockers: seconds until the rear axle is past the edge (NaN = not within 12 s). */
  step(cfg, air, h = 0.6, drv = { fourWD: true, lockF: true, lockR: true }) {
    const R = cfg.wheels.radius, fx = cfg.axles[0].mount[0], rx = cfg.axles[1].mount[0], H = +(h * R).toFixed(2);
    const a = make({ ground: [{ surface: 'rock', points: [[-50, 0], [8, 0], [8.02, H], [100, H]] }] }, { x: 8 - fx - R - 0.3, y: 0 }, cfg);
    run(a.phys, 1); a.car.setAir(air); shiftTo(a.car, 'L-'); Object.assign(a.car.controls, { range: 'L-', throttle: 0.5, ...drv });
    let tUp = NaN; run(a.phys, 12, i => { if (a.car.getState().x + rx > 8.3) { tUp = i * FIXED_DT; return false; } });
    return tUp;
  },
  /** Standing-start rock step (h x R): front tyres parked against the face, then a feathered gas in L- (lifts while a driven tyre
   *  is loose): true when the FRONT axle is up on the step within 10 s. Quasi-static, so it is grip that decides. */
  stepStand(cfg, air, h, drv = { fourWD: false, lockR: true }) {
    const R = cfg.wheels.radius, fx = cfg.axles[0].mount[0], H = +(h * R).toFixed(3);
    const a = make({ ground: [{ surface: 'rock', points: [[-50, 0], [8, 0], [8.02, H], [100, H]] }] }, { x: 8 - fx - R - 0.03, y: 0 }, cfg);
    a.car.controls.brake = 1; run(a.phys, 1); a.car.setAir(air); shiftTo(a.car, 'L-'); Object.assign(a.car.controls, { range: 'L-', brake: 0, throttle: 0.1, ...drv });
    let thr = 0.1, up = false;
    run(a.phys, 10, () => { const ls = a.car.wheels.some(w => w.tire.loose); thr = Math.max(0, Math.min(1, thr + (ls ? -2.5 : 0.25) * FIXED_DT)); a.car.controls.throttle = thr;
      if (a.car.getState().x + fx > 8.25) { up = true; return false; } });
    return up;
  },
  /** Hard pack (flat dirt): coast-down metres from 5 m/s in neutral; L+ top speed km/h floored; fuel (tank share) per 100 m at a
   *  steady 20 km/h in H 2WD. */
  hard(cfg, air) {
    const R = cfg.wheels.radius;
    const a = make(flat('dirt'), { x: 0, y: 0 }, cfg); run(a.phys, 1); a.car.setAir(air); a.car.controls.gate = 'N'; run(a.phys, 0.5);
    for (const b of [a.car.chassis, ...a.car.wheels.map(w => w.body)]) b.setLinearVelocity(planck.Vec2(5, 0)); for (const w of a.car.wheels) w.body.setAngularVelocity(-5 / R);
    const xa = a.car.getState().x; run(a.phys, 60, () => Math.abs(a.car.forwardSpeed()) > 0.05); const coast = a.car.getState().x - xa;
    const b = make(flat('dirt'), { x: 0, y: 0 }, cfg); run(b.phys, 1); b.car.setAir(air); shiftTo(b.car, 'L+'); Object.assign(b.car.controls, { range: 'L+', throttle: 1 }); run(b.phys, 8);
    let vs = 0, n = 0; run(b.phys, 2, () => { vs += b.car.forwardSpeed(); n++; }); const top = vs / n * 3.6;
    const c = make(flat('dirt'), { x: 0, y: 0 }, cfg); run(c.phys, 1); c.car.setAir(air); let thr = 0.5;
    const hold = () => { thr = Math.max(0, Math.min(1, thr + 0.8 * (20 / 3.6 - c.car.forwardSpeed()) * FIXED_DT)); c.car.controls.throttle = thr; };
    run(c.phys, 12, hold); const x0 = c.car.getState().x, f0 = c.car.fuelUsed; run(c.phys, 60, () => { hold(); return c.car.getState().x - x0 < 100; });
    return { coast, top, fuel: (c.car.fuelUsed - f0) / (c.car.getState().x - x0) * 100 };
  },
};
test('x1 air rules: road -> crawl takes 4 s, crawl -> road 8 s, only while stopped, up only with the engine running; trail = 0.405 of the crawl deflection; back at road the tyre set is the base set; pressure survives a checkpoint respawn / tow, a reset starts at road; replay-identical', ['terrain', 'smoke'], check => {
  const { airK, airedTyre, TYRE_KEYS } = RIGM, cfg = VEHICLES.crawler01, P = AIR.psi;
  const mk = () => { const o = make(flat('dirt'), { x: 0, y: 0 }, cfg); o.car.controls.brake = 1; run(o.phys, 1.5); return o; };
  const until = (o, fn, max = 20) => { let t = NaN; run(o.phys, max, i => { if (fn()) { t = (i + 1) * FIXED_DT; return false; } }); return t; };
  // timing, stopped + engine running
  const a = mk(), car = a.car, base = { ...car.tyre };
  car.controls.air = 2; const tDown = until(a, () => car.air.psi === P[2]), setCrawl = { ...car.tyre }, want = airedTyre(car.tyreBase, car.airCfg);   // (the rig's own crawl set: tuning.air)
  check('road -> crawl: 4 s (+-0.05), then the tyre set is the crawl set (base x TUNING.air mul + add), k = 1', Math.abs(tDown - AIR.downS) < 0.05 && car.air.k === 1 && TYRE_KEYS.every(k => Math.abs(setCrawl[k] - want[k]) < 1e-12), `${n2(tDown)} s, set ${JSON.stringify(setCrawl)}`);
  car.controls.air = 0; const tUp = until(a, () => car.air.psi === P[0]);
  check('crawl -> road: 8 s (+-0.05); back at road pressure every tyre-set key equals the base set exactly (road results unchanged)', Math.abs(tUp - AIR.upS) < 0.05 && car.air.k === 0 && TYRE_KEYS.every(k => car.tyre[k] === base[k]) && car.wheels.every(w => w.tire.kt === w.info.kt && w.tire.tMax === w.info.tMax), `${n2(tUp)} s`);
  car.controls.air = 1; const tTrail = until(a, () => car.air.psi === P[1]), kT = car.air.k;
  check('road -> trail (18 psi): 14 / 22 of the 4 s; deflection share k = 0.405 (deflection ~ 1 / (psi + carcass 4))', Math.abs(tTrail - AIR.downS * (P[0] - P[1]) / (P[0] - P[2])) < 0.05 && Math.abs(kT - 0.405) < 0.002 && Math.abs(airK(P[1]) - kT) < 1e-12, `${n2(tTrail)} s, k ${n3(kT)}`);
  // stopped only: driving, the pressure does not move in either direction; it carries on at the next stop
  const b = mk(), cb = b.car; shiftTo(cb, 'L'); Object.assign(cb.controls, { range: 'L', brake: 0, throttle: 0.5 }); run(b.phys, 1.5); cb.controls.air = 2; run(b.phys, 5);
  const movePsi = cb.air.psi, moveWait = cb.air.wait, vMove = cb.forwardSpeed();
  Object.assign(cb.controls, { throttle: 0, brake: 1 }); const tStop = until(b, () => cb.air.psi === P[2], 12);
  cb.controls.air = 0; Object.assign(cb.controls, { brake: 0, throttle: 0.5 }); run(b.phys, 0.3); const p1 = cb.air.psi; run(b.phys, 5);
  check('moving (> 0.15 m/s): no air goes out or in (wait = move); stopped again the change runs', movePsi === P[0] && moveWait === 'move' && vMove > 1 && tStop < 8 && cb.air.psi === p1 && cb.forwardSpeed() > 1, `driving at ${n2(vMove)} m/s psi ${movePsi} (${moveWait}); stopped: crawl after ${n2(tStop)} s; driving up-request psi ${n2(p1)} -> ${n2(cb.air.psi)}`);
  // a stuck rig with spinning tyres is not stopped
  const sp = make({ ground: [{ surface: 'ice', points: [[-50, 0], [8, 0], [8.02, 3], [100, 3]] }] }, { x: 8 - cfg.axles[0].mount[0] - cfg.wheels.radius - 0.05, y: 0 }, cfg); run(sp.phys, 1); shiftTo(sp.car, 'L');
  Object.assign(sp.car.controls, { range: 'L', throttle: 1, fourWD: true }); run(sp.phys, 2); sp.car.controls.air = 2; run(sp.phys, 4);
  check('chassis still against a wall but the tyres spinning: not stopped, no change', sp.car.air.psi === P[0] && Math.abs(sp.car.forwardSpeed()) < 0.15 && sp.car.air.wait === 'move', `v ${n2(sp.car.forwardSpeed())} psi ${sp.car.air.psi} ${sp.car.air.wait}`);
  // engine off: air goes out, none comes in (compressor) until the engine runs
  const e = mk(), ce = e.car; ce.hc.off = true; ce.controls.air = 2; const tOff = until(e, () => ce.air.psi === P[2]);
  ce.controls.air = 0; run(e.phys, 5); const offPsi = ce.air.psi, offWait = ce.air.wait; ce.startEngine(); const tOn = until(e, () => ce.air.psi === P[0]);
  check('engine off: airing down works (4 s); airing up is refused (pressure unchanged after 5 s, wait = engine) and runs once the engine does (8 s)', Math.abs(tOff - AIR.downS) < 0.05 && offPsi === P[2] && offWait === 'engine' && Math.abs(tOn - AIR.upS) < 0.05, `down ${n2(tOff)} s; off: psi ${offPsi} (${offWait}); on: road after ${n2(tOn)} s`);
  // the compressor loads the idle: more fuel while it runs
  const f = mk(), cf = f.car; const u0 = cf.fuelUsed; run(f.phys, 4); const idle = cf.fuelUsed - u0; cf.setAir(2); cf.controls.air = 0; const u1 = cf.fuelUsed; run(f.phys, 4); const comp = cf.fuelUsed - u1;
  check('compressor running: idle fuel x 1.6 (+-0.05)', Math.abs(comp / idle - AIR.idleFuel) < 0.05, `x ${n2(comp / idle)}`);
  // persistence: checkpoint respawn + tow keep the pressure and the request; reset() (restart) = road
  const r = mk(), cr = r.car; const snap = cr.checkpointState(); cr.controls.air = 1; until(r, () => cr.air.psi === P[1]);
  cr.respawn(snap, 5, { damage: 0.3 }); run(r.phys, 1); const afterResp = cr.air.psi, reqResp = cr.controls.air;
  cr.respawn(cr.checkpointState(), 20, { damage: 0.3 }); run(r.phys, 1); const afterTow = cr.air.psi;
  cr.reset(); const afterReset = cr.air.psi, reqReset = cr.controls.air, setReset = TYRE_KEYS.every(k => cr.tyre[k] === cr.tyreBase[k]);
  check('checkpoint respawn + tow keep the pressure (and the request); reset = road pressure, request road, base set', afterResp === P[1] && reqResp === 1 && afterTow === P[1] && afterReset === P[0] && reqReset === 0 && setReset, `respawn ${afterResp} tow ${afterTow} reset ${afterReset}`);
  // getState + determinism: the same input stream (air cycled while stopped and while moving) twice = the same state
  const drive = () => { const o = mk(), c = o.car; shiftTo(c, 'L'); c.controls.range = 'L';
    run(o.phys, 12, i => { const t = i * FIXED_DT; c.controls.air = t < 3 ? 1 : t < 7 ? 2 : 0; c.controls.brake = t < 2 || (t > 6 && t < 9) ? 1 : 0; c.controls.throttle = c.controls.brake ? 0 : 0.6; });
    const st = c.getState(); return { hash: o.phys.hash(), x: st.x, psi: st.air.psi, k: st.air.k, fuel: st.fuel, want: st.air.want }; };
  const d1 = drive(), d2 = drive();
  check('getState().air = {psi, k, flow, wait, want}; replayed input (air changed stopped and moving) = identical hash, x, pressure, fuel', d1.hash === d2.hash && d1.x === d2.x && d1.psi === d2.psi && d1.fuel === d2.fuel && d1.want === 0 && d1.psi > P[2] && d1.psi < P[0], `psi ${n2(d1.psi)} x ${n2(d1.x)} hash ${d1.hash}`);
  // input action layer: tap on the 'air' control / key P fire the 'air' action
  const act = AC.createActions(); let n = 0; act.on('air', () => n++); act.press('air'); act.release('air'); act.key('KeyP', false, true);
  check("action layer: the 'air' control tap and key P each fire 'air' once", n === 2 && AC.ACTIONS.includes('air'), `${n}`);
  const lk = new LX.ControlLocks({ locked: ['air'] }), cc = { air: 2 }; lk.enforce(cc);
  check("level control lock 'air': the request is forced back to road", cc.air === 0 && LX.LOCKABLE.includes('air'), `${cc.air}`);
});

test('x1 air soft ground: aired down the rig climbs clearly steeper mud, sand and gravel (tilt-table climb limit) and launches on slopes where road pressure slides back', ['terrain', 'full'], check => {
  const rows = [], A3 = [0, 1, 2], bad = [];
  const LIM = { mud: [2, 0.5], sand: [4, 1.5], gravel: [2, 0.8] };   // min gain of the climb limit (deg): [crawl, trail] vs road
  for (const id of X1R) { const cfg = VEHICLES[id], tr = id === 'crawler01' || X1R.length === 1;   // trail: one rig (the blend is linear in k)
    for (const surf of ['mud', 'sand', 'gravel']) {
      const c = A3.map(a => a === 1 && !tr ? NaN : noJitter(() => X1A.climb(cfg, surf, a, Math.atan(X1S[surf].mu - X1S[surf].rr) * 180 / Math.PI - 6)));
      rows.push(`${id} ${surf} climb ${c.map(n2).join(' / ')}°`);
      if (!(c[2] - c[0] >= LIM[surf][0] && (!tr || (c[1] - c[0] >= LIM[surf][1] && c[2] > c[1])))) bad.push(`${id} ${surf} ${c.map(n2).join(' / ')}`);
    }
    const m = A3.map(a => X1A.launch(cfg, 'mud', 10, a)), sd = A3.map(a => X1A.launch(cfg, 'sand', 24, a));
    rows.push(`${id} mud 10° launch ${m.map(n2).join(' / ')} m, sand 24° launch ${sd.map(n2).join(' / ')} m`);
    if (!(m[0] < 0 && m[2] > 0.5 && m[2] - m[0] > 2.5 && m[1] > m[0])) bad.push(`${id} mud launch ${m.map(n2).join(' / ')}`);
    if (!(sd[0] < 0 && sd[2] > 5 && sd[1] > sd[0])) bad.push(`${id} sand launch ${sd.map(n2).join(' / ')}`);
  }
  check('every rig, road / crawl (trail: Jeep): climb limit gain crawl >= mud 2°, sand 4°, gravel 2° (trail >= 0.5 / 1.5 / 0.8°); floored launch in 5 s: 10° mud road slides back, crawl > 0.5 m up (> 2.5 m better than road); 24° sand road slides back, crawl > 5 m; trail in between', !bad.length, bad.join('; ') || 'all');
  check.report('air soft', rows.join(' | '));
});

test('x1 air rock: aired down gives a small gain on rock (braked tilt-table hold +0.8..1.8°, climb limit up, standing-start step a little taller) and still climbs 45° rock', ['terrain', 'full'], check => {
  const rows = [], bad = []; let sum = 0;
  for (const id of X1R) { const cfg = VEHICLES[id], R = cfg.wheels.radius;
    const c = [0, 2].map(a => noJitter(() => X1A.climb(cfg, 'rock', a, 44))), sl = [0, 1, 2].map(a => noJitter(() => X1A.slide(cfg, 'rock', a, 46)));
    const tall = a => { let best = 0; for (let h = 0.70; h < 1.001; h += 0.02) { if (noJitter(() => X1A.stepStand(cfg, a, h))) best = h; else break; } return best; };   // up to the first miss
    const s0 = tall(0), s2 = tall(2), r45 = X1A.rock45(cfg, 2, true), z = a => { const o = make(flat('rock'), { x: 0, y: 0 }, cfg); o.car.controls.brake = 1; run(o.phys, 1); o.car.setAir(a); run(o.phys, 2); return o.car.getState().y; };
    const drop = (z(0) - z(2)) * 1000; sum += s2 - s0;
    rows.push(`${id} rock hold ${sl.map(n2).join(' / ')}°, climb limit ${c.map(n2).join(' / ')}°, standing step ${n2(s0)} -> ${n2(s2)} R, 45° at crawl ${n2(r45.d)} m, ride height -${drop.toFixed(0)} mm`);
    const tips = rigReport(cfg).flipBack < Math.atan(1.25 * X1S.rock.mu * (cfg.wheels.grip ?? 1)) * 180 / Math.PI + 3;   // tips over backwards before the tyres slide: no grip reading
    if (!tips && !(sl[2] - sl[0] >= 0.8 && sl[2] - sl[0] <= 1.8 && sl[1] > sl[0] && sl[1] < sl[2])) bad.push(`${id} hold ${sl.map(n2).join(' / ')}`);
    if (!(c[1] >= c[0] + 0.3)) bad.push(`${id} climb ${c.map(n2).join(' / ')}`);
    if (!(s2 >= s0 - 1e-9)) bad.push(`${id} step ${n2(s0)} -> ${n2(s2)}`);
    if (!(r45.d > 3)) bad.push(`${id} 45° ${n2(r45.d)} m`);
    if (!(drop > 5 && drop < 25)) bad.push(`${id} ride height ${drop.toFixed(1)} mm`);
  }
  check('every rig: braked tilt-table slide angle on rock crawl - road 0.8..1.8° (theory +1.2°: grip x 1.045; not for a rig that tips over backwards first), trail in between; driving climb limit (L- 4WD lockers, feathered) crawl >= road + 0.3°; tallest standing-start step (rear drive, feathered) crawl >= road; 45° rock at crawl > 3 m in 12 s; the softer carcass sits 5..25 mm lower', !bad.length, bad.join('; ') || 'all');
  check('standing-start step: summed over the rigs the tallest step is higher aired down (>= +0.04 R in total)', sum >= 0.02 * Math.min(2, X1R.length) - 1e-9, `+${n2(sum)} R over ${X1R.length} rigs`);
  check.report('air rock', rows.join(' | '));
});

test('x1 air hard pack: aired down costs on firm dirt: coast-down distance, L+ top speed (rolling radius -2..4 %), fuel per 100 m', ['terrain', 'full'], check => {
  const rows = [], bad = [];
  for (const id of X1R) { const h = [0, 1, 2].map(a => X1A.hard(VEHICLES[id], a));
    rows.push(`${id} dirt coast ${h.map(x => n2(x.coast)).join(' / ')} m, L+ top ${h.map(x => n2(x.top)).join(' / ')} km/h, fuel ${h.map(x => (x.fuel * 100).toFixed(3)).join(' / ')} %/100 m`);
    const sp = 1 - h[2].top / h[0].top;
    if (!(h[2].coast < 0.6 * h[0].coast && h[1].coast < 0.85 * h[0].coast && h[1].coast > h[2].coast)) bad.push(`${id} coast ${h.map(x => n2(x.coast)).join(' / ')}`);
    if (!(sp >= 0.02 && sp <= 0.04 && h[1].top < h[0].top)) bad.push(`${id} top ${h.map(x => n2(x.top)).join(' / ')}`);
    if (!(h[2].fuel > 1.1 * h[0].fuel && h[1].fuel > 1.01 * h[0].fuel && h[2].fuel > h[1].fuel)) bad.push(`${id} fuel ${h.map(x => (x.fuel * 100).toFixed(3)).join(' / ')}`);
  }
  check('every rig on flat dirt: coast from 5 m/s crawl < 60 % (trail < 85 %) of road; L+ top speed 2..4 % lower at crawl; fuel per 100 m at 20 km/h crawl > +10 %, trail > +1 %', !bad.length, bad.join('; ') || 'all');
  check.report('air hard pack', rows.join(' | '));
});

test('x1 ramp angle vs theory (W2): on a tilt table the parked rig lifts its front wheels at atan(CoM-to-rear-patch / CoM height) (lift-off suspension pose) within 5 %', ['suspension', 'full'], check => noJitter(() => {
  const rows = [], g = 9.81;
  for (const id of X1R) {
    const cfg = { ...VEHICLES[id], brakes: { ...VEHICLES[id].brakes, torque: 60000 } }, rep = rigReport(cfg), th = rep.flipBack;
    // tilt table: flat grippy ground, gravity swung nose-up at 0.5°/s (quasi-static), brakes locked; lift = both front tyres under 1 % of the weight
    const phys = new PhysicsWorld({ ...flat('grip'), surfaces: { grip: { mu: 6, rr: 0.01, color: '#888' } } }), car = new Vehicle(phys, cfg, { x: 0, y: 0 }); car.controls.brake = 1; car.controls.fourWD = true; run(phys, 1.5);
    let deg = 30, sim = NaN;
    run(phys, 130, () => { deg += 0.5 * FIXED_DT; const r = deg * Math.PI / 180; phys.world.setGravity(planck.Vec2(-g * Math.sin(r), -g * Math.cos(r)));
      const st = car.getState(); if (st.wheels[0].load + st.wheels[1].load < 0.01 * car.weight * Math.cos(r)) { sim = deg; return false; } });
    const off = (sim - th) / th;
    rows.push(`${id}: theory ${n2(th)}° (rigid W2 ${n2(rep.flipRigid)}°) sim ${n2(sim)}° (${(off * 100).toFixed(1)} %)`);
    check(`${id}: front lifts at ${n2(sim)}° vs theory ${n2(th)}° (few % = solver; ~20 % = a CoM / inertia bug)`, Math.abs(off) < 0.05, `${(off * 100).toFixed(1)} %, rigid-pose W2 ${n2(rep.flipRigid)}°`);
  }
  check.report('back-flip angle', rows.join(' | '));
}));

// ---- step 7 rig model (truck JSON `model: 7`, docs/rigs.md): tool = data = sim; lift-off / run-on; weight transfer; cross-axle; landing + hooks
const M7R = () => Object.keys(VEHICLES).filter(id => isM7(VEHICLES[id]) && (!VEH_ONLY || VEH_ONLY.test(id)));
test('lint: model-7 trucks: the tuning block = what tools/rig-derive.mjs derives from the truck\'s identity; sound profile + intake in the rig data', ['content', 'lint'], check => {
  const d = RIGD.drift();
  check('no drift (node tools/rig-derive.mjs --write <id> after an identity edit)', d.length === 0, d.join(', '));
  for (const id of M7R()) { const c = VEHICLES[id]; check(`${id}: sound.profile + intake height set in the truck JSON`, !!(c.sound && c.sound.profile) && Number.isFinite(c.intakeY), `${c.sound && c.sound.profile}, intake ${c.intakeY}`); }
});
test('x1 rig7 lift-off: in L- at <= 3 km/h the rig stops within 0.3 m of lifting off; from the L- cap the engine winds down first (run-on <= 1.5 s)', ['drivetrain', 'smoke'], check => {
  const rows = [];
  for (const id of M7R()) {
    const cfg = VEHICLES[id], cap = gearsFor(cfg.drivetrain)['L-'].vCapKmh;
    const lift = at => { const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg), c = car.controls; shiftTo(car, 'L-'); Object.assign(c, { range: 'L-', fourWD: true });
      run(phys, 1); let x0 = null, t0 = 0, v0 = 0, stop = null;
      run(phys, 16, i => { const s = car.getState(), v = s.speed * 3.6, t = i * FIXED_DT;
        if (x0 === null) { c.throttle = at ? (v < at ? 0.45 : 0.3) : 1; if (at ? v >= at && t > 2 : t > 5) { c.throttle = 0; x0 = s.x; t0 = t; v0 = v; } }
        else if (Math.abs(s.speed) < 0.02) { stop = { d: s.x - x0, t: t - t0, v0 }; return false; } });
      return stop || { d: Infinity, t: Infinity, v0 }; };
    const a = lift(Math.min(3, 0.9 * cap)), b = lift(0);
    check(`${id}: lift-off at <= 3 km/h in L-: stopped within 0.3 m`, a.v0 <= 3.05 && a.d < 0.3, `${n2(a.v0)} km/h -> ${n3(a.d)} m in ${n2(a.t)} s`);
    check(`${id}: lift-off at the L- cap: runs on with the engine (further than the crawl stop), stopped within 1.5 s`, b.t <= 1.5 && b.d > a.d, `${n2(b.v0)} km/h -> ${n3(b.d)} m in ${n2(b.t)} s`);
    rows.push(`${id}: 3 km/h ${n3(a.d)} m / cap ${n2(b.v0)} km/h ${n2(b.t)} s ${n2(b.d)} m`);
  }
  check.report('x1 rig7 lift-off', rows.join(' | '));
});
test('x1 rig7 hill start: the on-gas hold is static friction, not a pin: it holds still under light gas and hands over to the drive with <= 2 cm of roll-back, never pushes forward or holds back a descent; a push, a slope past the tyre grip or past the gear\'s staticG still moves the rig', ['braking', 'smoke'], check => {
  const rows = [];
  for (const id of M7R()) {
    const cfg = VEHICLES[id], G = gearsFor(cfg.drivetrain);
    // parked braked 2 s on a slope (deg > 0 = nose up), then brake off + the gas script; dx = along x from the release
    const go = (deg, surf, gear, gas, { push = 0, secs = 4 } = {}) => {
      const t = Math.tan(deg * Math.PI / 180), a = Math.atan(t);
      const { phys, car } = make({ ground: [{ surface: surf, points: [[-300, -300 * t], [600, 600 * t]] }] }, { x: 20, y: 20 * t, angle: a }, cfg), c = car.controls;
      shiftTo(car, gear); Object.assign(c, { range: gear, fourWD: true, lockF: true, lockR: true, brake: 1, throttle: 0 });
      run(phys, 2); c.brake = 0;
      const x0 = car.getState().x, F = push * car.weight; let mn = 0, mx = 0, dx = 0;
      run(phys, secs, i => { c.throttle = gas(i * FIXED_DT);
        if (F) car.chassis.applyForce(planck.Vec2(-F * Math.cos(a), -F * Math.sin(a)), car.chassis.getWorldCenter(), true);
        dx = car.getState().x - x0; mn = Math.min(mn, dx); mx = Math.max(mx, dx); });
      return { dx, mn, mx };
    };
    const still = r => r.mn > -0.01 && r.mx < 0.01, mm = r => `${(r.mn * 1000).toFixed(1)} .. ${(r.mx * 1000).toFixed(1)} mm`;
    const h45 = go(45, 'rock', 'L', () => 0.1), h30 = go(30, 'rock', 'L-', () => 0.05), h10 = go(10, 'rock', 'L-', () => 0.02);
    check(`${id}: light gas under the slope pull (45° L 0.1, 30° L- 0.05, 10° L- 0.02): stays within 1 cm for 4 s, never forward`, still(h45) && still(h30) && still(h10), `${mm(h45)} | ${mm(h30)} | ${mm(h10)}`);
    const lift = go(30, 'rock', 'L-', t => t < 2 ? 0.05 : 0);
    check(`${id}: gas lifted while it holds: the gas-off gear hold takes over without a step (within 1 cm)`, still(lift), mm(lift));
    const st = go(45, 'rock', 'L', t => Math.min(0.3, 0.3 * t));
    check(`${id}: hill start on 45° rock, gas eased in over 1 s: roll-back <= 2 cm, then it climbs (> 0.3 m in 4 s)`, st.mn > -0.02 && st.dx > 0.3, `back ${(st.mn * 1000).toFixed(1)} mm, +${n2(st.dx)} m`);
    const dn = go(-20, 'rock', 'L-', () => 0.05);
    check(`${id}: nose down 20°, light gas: rolls on (one-sided, it never holds back a descent)`, dn.dx > 0.5 && dn.mn > -0.005, `+${n2(dn.dx)} m`);
    const pu = go(30, 'rock', 'L-', () => 0.05, { push: 1.2, secs: 2 });
    check(`${id}: no pin: a 1.2 x weight push down the slope moves it (> 1 m in 2 s)`, pu.dx < -1, `${n2(pu.dx)} m`);
    const mud = go(35, 'mud', 'L-', () => 0.05, { secs: 2 });
    check(`${id}: tyre grip is the limit: 35° mud slides (> 1 m in 2 s)`, mud.dx < -1, `${n2(mud.dx)} m`);
    if (G['L+'].staticG < Math.sin(Math.PI / 4)) { const lp = go(45, 'rock', 'L+', () => 0.05);
      check(`${id}: the gear's staticG is the limit: L+ (${G['L+'].staticG} g) on 45° rock rolls back (> 0.5 m in 4 s)`, lp.dx < -0.5, `${n2(lp.dx)} m`); }
    rows.push(`${id}: hold ${mm(h45)}, start back ${(st.mn * 1000).toFixed(1)} mm`);
  }
  check.report('x1 rig7 hill start', rows.join(' | '));
});
test('x1 rig7 tool = sim: static sag, ride height and tyre squat as tools/rig-derive.mjs says; steady 30° climb: front axle share = (b - h tan) / L (full drive reaction, W1)', ['suspension', 'full'], check => noJitter(() => {
  const rows = [];
  for (const id of M7R()) {
    const cfg = VEHICLES[id], D = RIGD.reportOf(id), R = cfg.wheels.radius;
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg); run(phys, 4);
    const st = car.getState(), ax = i => { const w = st.wheels.filter(q => q.axle === i); return { comp: mean(w.map(q => q.comp)), hub: mean(w.map(q => q.y)) }; };
    for (const i of [0, 1]) { const a = ax(i), T = cfg.axles[i].suspension.travel;
      check(`${id} ${i ? 'rear' : 'front'}: static sag ${n2(D.ax[i].sagMm)} mm (tool) within 1 % of travel; tyre squat ${n2(D.ax[i].squat)} mm within 4 mm`, Math.abs(a.comp * 1000 - D.ax[i].sagMm) < 10 * T && Math.abs((R + RIGD.SKIN - a.hub) * 1000 - D.ax[i].squat) < 4, `sim sag ${n2(a.comp * 1000)} mm, squat ${n2((R + RIGD.SKIN - a.hub) * 1000)} mm (hub height + the 10 mm contact skin)`); }
    check(`${id}: ride height (chassis origin) = tool within 8 mm`, Math.abs(st.y - D.geo.oy) < 0.008, `${n3(st.y)} vs ${n3(D.geo.oy)} m`);
    // W1: steady crawl up 30° rock (L-, 4WD, lockers): mean normal-load share of the front axle
    const deg = 30, s2 = make(slope(deg), onSlope(deg, SLOPE_X0 + 6), cfg), c = s2.car.controls; shiftTo(s2.car, 'L-'); Object.assign(c, { range: 'L-', fourWD: true, lockF: true, lockR: true, throttle: 0.4 });
    run(s2.phys, 3); let f = 0, a = 0, n = 0, v = 0;
    run(s2.phys, 4, () => { const q = s2.car.getState(); f += q.wheels[0].load + q.wheels[1].load; a += q.wheels[0].load + q.wheels[1].load + q.wheels[2].load + q.wheels[3].load; v += q.speed; n++; });
    const xr = cfg.axles[1].mount[0], want = (D.comX - xr - D.h * Math.tan(deg * Math.PI / 180)) / D.L, got = f / a;
    check(`${id}: 30° steady climb: front axle carries ${n2(want * 100)} % (theory, CoM h ${n2(D.h)} m) within 4 points`, Math.abs(got - want) < 0.04 && v / n > 0.2, `sim ${n2(got * 100)} % at ${n2(v / n * 3.6)} km/h`);
    rows.push(`${id}: sag ${n2(ax(0).comp * 1000)} / ${n2(ax(1).comp * 1000)} mm, origin ${n3(st.y)} m, 30° front share ${n2(got * 100)} % (theory ${n2(want * 100)})`);
  }
  check.report('x1 rig7 tool = sim', rows.join(' | '));
}));
test('x1 rig7 cross-axle on target dirt (peak 0.68): open diffs strand, limited-slip and lockers pass; a disconnected sway bar keeps the light wheel loaded', ['drivetrain', 'full'], check => noJitter(() => {
  const rows = []; let stranded = 0;
  for (const id of M7R()) {
    const cfg0 = VEHICLES[id], L = cfg0.axles[0].mount[0] - cfg0.axles[1].mount[0], lam = 2 * L, x0 = 12, n = 4, deg = 12, t = Math.tan(deg * Math.PI / 180), lo = [[0, 0], [x0 - 1, 0]];
    for (let x = x0; x <= x0 + n * lam + 1e-6; x += lam / 8) lo.push([x, 0.35 * Math.sin(2 * Math.PI * (x - x0) / lam)]);   // near - far lane height: one diagonal pair high, the other in the holes
    lo.push([x0 + n * lam + 1, 0], [200, 0]);
    const lv = { ground: [{ surface: 'dirt7', points: [[-50, -50 * t], [200, 200 * t]] }], surfaces: { dirt7: { mu: 0.68, rr: 0.03 } }, laneOffset: lo }, xe = x0 + n * lam + 3, res = {};
    for (const mode of ['open', 'lsd', 'lockR', 'lockFR']) {
      const cfg = clone(cfg0); cfg.drivetrain.diff = mode === 'lsd' ? { front: 'lsd', rear: 'lsd', lsd: 0.45, lsdPre: 120 } : { front: 'open', rear: 'open' };
      const { phys, car } = make(lv, { x: 4, y: 4 * t, angle: Math.atan(t) }, cfg), c = car.controls; shiftTo(car, 'L-'); Object.assign(c, { range: 'L-', fourWD: true, lockR: mode.startsWith('lock'), lockF: mode === 'lockFR' });
      run(phys, 1); c.throttle = 0.45; let roll = 0, lift = 0, tt = null, xm = 0;
      capGuard(200);
      run(phys, 60, i => { const s = car.getState(); xm = Math.max(xm, s.x); if (s.x > x0 && s.x < xe - 3) { roll = Math.max(roll, Math.abs(s.bodyRoll || 0) * 57.3); if (Math.min(...s.wheels.map(w => w.load)) < 50) lift += FIXED_DT; } if (s.x > xe) { tt = i * FIXED_DT; return false; } });
      res[mode] = { tt, xm, roll, lift };
    }
    if (res.open.tt === null) stranded++;
    check(`${id}: both lockers cross the section`, res.lockFR.tt !== null, `${res.lockFR.tt === null ? 'stuck at x ' + n2(res.lockFR.xm) : n2(res.lockFR.tt) + ' s'}`);
    check(`${id}: limited-slip (0.45 + preload) gets further than open diffs`, res.lsd.tt !== null || res.lsd.xm > res.open.xm + 1, `lsd ${res.lsd.tt === null ? 'x ' + n2(res.lsd.xm) : n2(res.lsd.tt) + ' s'}, open ${res.open.tt === null ? 'x ' + n2(res.open.xm) : n2(res.open.tt) + ' s'}`);
    rows.push(`${id}: ` + Object.entries(res).map(([m, r]) => `${m} ${r.tt === null ? 'STUCK x ' + n2(r.xm) : n2(r.tt) + ' s'} roll ${n2(r.roll)}° lift ${n2(r.lift)} s`).join(', '));
    // sway bar: parked with the near front wheel on a 0.25 m one-lane block; a bar that lets go in Low leaves the lightest wheel more load
    if (cfg0.axles[0].suspension.arbDisc) {
      const fx = cfg0.axles[0].mount[0], R = cfg0.wheels.radius, h = 0.25, perch = rg => { const lv2 = { ground: [{ surface: 'rock', points: [[-50, 0], [100, 0]] }], polygons: [{ surface: 'rock', lane: 'near', points: [[10 - h, 0], [10, h], [11.4, h], [11.4 + h, 0]] }] };
        const { phys, car } = make(lv2, { x: 10 - h - fx - R - 0.4, y: 0 }, cfg0); run(phys, 0.8); shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.35, fourWD: true, lockF: true, lockR: true });
        run(phys, 14, () => car.getState().x + fx < 10.7); Object.assign(car.controls, { throttle: 0, brake: 1 }); run(phys, 1.5); if (rg === 'H') { car.controls.range = 'H'; car._shift(0); } run(phys, 2.5);
        const s = car.getState(); return { min: Math.min(...s.wheels.map(w => w.load)) / car.weight, roll: Math.abs(s.bodyRoll || 0) * 57.3, rg: s.range }; };
      const lowR = perch('L-'), hi = perch('H');
      check(`${id}: front sway bar connected in H, let go in Low: the lightest wheel carries more with it off`, hi.rg === 'H' && lowR.min > hi.min + 0.005, `Low ${n2(lowR.min * 100)} % of the weight (roll ${n2(lowR.roll)}°), H ${n2(hi.min * 100)} % (roll ${n2(hi.roll)}°)`);
    }
  }
  check('open diffs strand at least one rig (the section tests something)', stranded > 0 || !M7R().length, `${stranded} stranded`);
  check.report('x1 rig7 cross-axle', rows.join(' | '));
}));
test('x1 rig7 landing + step 8 hooks: 0.6 m drop: peak bump-stop force per corner, upright, settled; wheel state carries stopF / stopPk / comp / rim / tMax; sagAdd lowers its corner', ['suspension', 'full'], check => {
  const rows = [];
  for (const id of M7R()) {
    const cfg = VEHICLES[id], { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg); run(phys, 3);
    const s0 = car.getState(), c0 = s0.wheels.map(w => w.comp);
    check(`${id}: at rest: no bump-stop force, no rim contact, hooks present`, s0.wheels.every(w => w.stopF === 0 && w.stopPk === 0 && w.rim === false && w.tMax > 0 && Number.isFinite(w.comp) && w.sagAdd === 0), JSON.stringify(s0.wheels.map(w => [w.stopF, w.rim])));
    car.wheels[0].sagAdd = 0.03; run(phys, 2); const s1 = car.getState();
    check(`${id}: sagAdd 3 cm on one corner: it sits lower (more compression), the others barely move`, s1.wheels[0].comp > c0[0] + 0.012 && Math.abs(s1.wheels[3].comp - c0[3]) < 0.02, `${n3(c0[0])} -> ${n3(s1.wheels[0].comp)} m`);
    const d = make(flat('rock'), { x: 0, y: 0.6 }, cfg); let pk = 0, up = true; run(d.phys, 4, () => { const q = d.car.getState(); for (const w of q.wheels) pk = Math.max(pk, w.stopPk); if (Math.abs(q.angle) > 0.5) up = false; });
    const q = d.car.getState(), W4 = d.car.weight / 4;
    check(`${id}: 0.6 m drop: the stops take the hit (peak force recorded), lands upright and comes to rest`, pk > 0 && up && Math.abs(q.vy) < 0.05, `peak stop ${n2(pk / W4)} x the corner load`);
    rows.push(`${id}: 0.6 m drop peak stop force ${n2(pk / W4)} x corner load`);
  }
  check.report('x1 rig7 landing', rows.join(' | '));
});
test('x1 articulation + settle: one front wheel on a block, the other three stay loaded; a 0.5 m drop settles in one swing', ['suspension', 'full'], check => noJitter(() => {
  const rows = [];
  for (const id of X1R) {
    const cfg = VEHICLES[id], R = cfg.wheels.radius, fx = cfg.axles[0].mount[0], T = cfg.axles[0].suspension.travel;
    // articulation: crawl the near front wheel onto a one-lane block (45° ramps), stop, read the wheel loads
    const perch = h => { const lv = { ground: [{ surface: 'rock', points: [[-50, 0], [100, 0]] }], polygons: [{ surface: 'rock', lane: 'near', points: [[10 - h, 0], [10, h], [11.4, h], [11.4 + h, 0]] }] };
      const { phys, car } = make(lv, { x: 10 - h - fx - R - 0.4, y: 0 }, cfg); run(phys, 0.8); shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.35, fourWD: true, lockF: true, lockR: true });
      run(phys, 14, () => car.getState().x + fx < 10.7); Object.assign(car.controls, { throttle: 0, brake: 1 }); run(phys, 2.5);
      const st = car.getState(), ld = st.wheels.map(w => w.load / car.weight); return { on: st.x + fx > 10.3 && st.x + fx < 11.4, min: Math.min(...ld), roll: (st.bodyRoll || 0) * 180 / Math.PI }; };
    let best = 0, at = null; for (const h of [0.15, 0.25, 0.35, 0.45, 0.55]) { const r = perch(h); if (r.on && r.min > 0.02) { best = h; at = r; } else break; }
    // settle: 0.5 m drop on flat rock; after the first touchdown: time until the body stays within 1 cm, and the count of swings > 1 cm
    const { phys, car } = make(flat('rock'), { x: 0, y: 0.5 }, cfg), ys = []; run(phys, 4, () => { ys.push(car.chassis.getPosition().y); });
    const yf = ys[ys.length - 1], i0 = ys.findIndex((y, i) => i > 0 && y > ys[i - 1]);                       // first rebound = the body's lowest point
    let last = i0; for (let i = i0; i < ys.length; i++) if (Math.abs(ys[i] - yf) > 0.01) last = i;
    let swings = 0; for (let i = i0 + 1; i < ys.length - 1; i++) if ((ys[i] - ys[i - 1]) * (ys[i + 1] - ys[i]) < 0 && Math.abs(ys[i] - yf) > 0.01) swings++;
    rows.push(`${id}: 4 wheels loaded up to a ${best} m block (${n2(best / T)} x travel${at ? `, min load ${n2(at.min * 100)} %, roll ${n2(at.roll)}°` : ''}); drop settles ${n2((last - i0) * FIXED_DT)} s after the bottom, ${swings} swing(s)`);
    check(`${id}: articulation: all four wheels stay loaded with one front wheel on a block >= 0.4 x its travel`, best >= 0.4 * T - 1e-9, `${best} m of ${T} m travel`);
    check(`${id}: 0.5 m drop: settled within 1.5 s of the bottom of the stroke, <= 2 swings past 1 cm`, (last - i0) * FIXED_DT < 1.5 && swings <= 2, `${n2((last - i0) * FIXED_DT)} s, ${swings} swings`);
  }
  check.report('articulation + settle', rows.join(' | '));
}));
test('cross-slope hold: lanes 0.6 m apart (~21° across), stopped heading 0 / 0.25 rad, flat or 20° up, braked, or in L- / H (20° up; Low gears creep on the flat): z drift <= 2 cm in 10 s', ['braking', 'full'], check => {
  const bad = []; let worst = 0;
  for (const id of RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id))) for (const deg of [0, 20]) for (const yaw of [0, 0.25]) for (const mode of deg ? ['brake', 'L-', 'H'] : ['brake']) {   // Low gears creep on the flat (idle governor)
    const d = parkDrift(VEHICLES[id], deg, mode, { laneOffset: [[-200, 0.6], [400, 0.6]] }, yaw);
    worst = Math.max(worst, Math.abs(d.dz));
    if (Math.abs(d.dz) > 0.02 || Math.abs(d.dx) > 0.02) bad.push(`${id} ${deg}° yaw ${yaw} ${mode}: dz ${n3(d.dz)} dx ${n3(d.dx)} m`);
  }
  check('no sideways (z) or fore-aft drift > 2 cm', !bad.length, bad.join('; ') || `worst |dz| ${n3(worst)} m`);
});

// ---- 13a. gas-off brake holds (TUNING.hold): key start, flat, past the rim; the winch changes none of them ---------------------------
test('gas-off holds: key start holds until the first gas (L- / L / L+, flat); flat gas-off stops and stays; 12° descent still rolls; tyre over the lip holds 10 s, reverses out; winching uphill gas off: no rollback', ['braking', 'smoke'], check => {
  const bad = [];
  for (const rg of ['L-', 'L', 'L+']) {                              // (1) key start (crank), brakes off, gas off: speed stays 0 until the gas
    const phys = new PhysicsWorld(flat()), car = new Vehicle(phys, CFG_STOCK, { x: 0, y: 0 });
    shiftTo(car, rg); car.controls.range = rg; car.controls.ignition++; run(phys, 2.5);
    const s0 = car.getState(), x0 = s0.x; run(phys, 6);
    const idle = car.getState();
    if (!s0.engineOn || Math.abs(idle.x - x0) > 0.02 || Math.abs(idle.speed) > 0.02) bad.push(`${rg} start: ${n3(idle.x - x0)} m on ${s0.engineOn ? 'idle' : 'engine off'}`);
    car.controls.throttle = 0.5; run(phys, 3); const g = car.getState().x - x0;
    if (g < 0.2) bad.push(`${rg} gas: ${n3(g)} m`);
  }
  {                                                                  // (2) flat, gas released while moving: stops, then stays at 0
    const { phys, car } = make(flat()); shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 1 }); run(phys, 4);
    const v = car.getState().speed; car.controls.throttle = 0; run(phys, 5);
    const a = car.getState(); run(phys, 5); const b = car.getState();
    if (v < 1 || Math.abs(a.speed) > 0.02 || Math.abs(b.x - a.x) > 0.02) bad.push(`flat release: ${n2(v)} m/s -> ${n3(a.speed)}, drift ${n3(b.x - a.x)} m`);
  }
  {                                                                  // (3) 12° descent gas off: engine braking unchanged (rolls ~ 4.4 km/h in L-)
    const t = Math.tan(12 * Math.PI / 180), x = SLOPE_X0 + 20, { phys, car } = make(downhill(12), { x, y: -(x - SLOPE_X0) * t, angle: -12 * Math.PI / 180 });
    shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0 }); run(phys, 9);
    const v = Math.abs(car.getState().vx) * 3.6;
    const w12 = isM7(car.cfg) ? descentKmh(car.cfg, 'L-', 12) : 0;   // model 7: the speed the engine holds (physics), still rolling
    if (w12 ? Math.abs(v - w12) > 0.15 * w12 + 0.2 : v < 3 || v > 6.5) bad.push(`12° descent: ${n2(v)} km/h`);
  }
  {                                                                  // (4) front tyre over the lip (past the rim), gas off: no fall in 10 s; reverse out
    const { phys, car } = make(flat('rock')), q = car.wheels[1], yaw = 0.3;
    car.yaw = yaw; car.z = TRAIL.rim + 0.1 + car._hwT() - (q.lx * Math.sin(yaw) + q.lz * Math.cos(yaw)); car._lateralSync(); car._edgeSync();
    shiftTo(car, 'L'); car.controls.range = 'L'; run(phys, 10);
    let s = car.getState(); const x0 = s.x;
    if (s.falling || s.tipping || s.fell || Math.abs(s.x - x0) > 0.02) bad.push('lip hold: fell / tipped');
    Object.assign(car.controls, { reverse: true, throttle: 0.6 }); run(phys, 6); s = car.getState();
    if (s.falling || s.tipping || s.fell || s.x > x0 - 0.3) bad.push(`lip reverse: x ${n3(s.x - x0)}`);
  }
  {                                                                  // (5) 20° uphill, gas off, winch reeling a slack rope: the hold stays on (no rollback)
    const x = SLOPE_X0 + 20, t = Math.tan(20 * Math.PI / 180), { phys, car } = make(slope(20, 'rock', { anchors: [{ x: x + 12, y: 12 * t + 0.6, tag: 'tree' }] }), { x, y: (x - SLOPE_X0) * t, angle: 20 * Math.PI / 180 });
    shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 0, brake: 0 }); run(phys, 2);
    const x0 = car.getState().x; car.controls.winch = 1; run(phys, 1.5); const s = car.getState();
    if (s.x - x0 < -0.03) bad.push(`winch uphill: rollback ${n3(s.x - x0)} m`);
    if (!s.gear || car.controls.range !== 'L' || car.neutral) bad.push('winch changed the gear');
  }
  check('start / flat / lip holds, winch-proof, descent engine braking unchanged', !bad.length, bad.join('; '));
});

// ---- 13b. rough kind 'potholes' preset -------------------------------------------------------------------------------------
// ---- step 6c: bedded rocks + terrain relief (engine/relief.js; docs/relief.md, docs/tests-x1.md) ---------------------------
const DEV_ROCKS = await loadJSON('../levels/dev_rocks.json'), REL = await import('../engine/relief.js'), TR = TRAILMOD;
const REST_R = 0.4;                                                             // resting-tyre measure: a wheel smaller than any rig's (0.46 m)
const RELIEF_MM = 5, RELIEF_REST_MM = 10;                                      // hard limit: drawn mesh vs collider (was up to 60 mm: -7 % / +2 % of r)
/** Height of a reliefMesh at (x, z) by its own triangles (bucketed by patch column); -1 = no triangle there (flat ground: 0). */
function meshHeightFn(P, M) {
  const B = Array.from({ length: P.nx }, () => []), col = x => { let i = 0, hi = P.nx - 1; while (hi - i > 1) { const m = (i + hi) >> 1; if (P.xs[m] <= x) i = m; else hi = m; } return i; };
  for (let t = 0; t < M.idx.length; t += 3) { const a = M.idx[t], b = M.idx[t + 1], c = M.idx[t + 2]; B[col((M.x[a] + M.x[b] + M.x[c]) / 3)].push(t); }
  return (x, z) => {
    const c0 = col(x);                                                 // (the mesh is float32: a point on a column line may fall a hair into the next column)
    for (let q = Math.max(0, c0 - 1); q <= Math.min(P.nx - 1, c0 + 1); q++) for (const t of B[q]) {
      const a = M.idx[t], b = M.idx[t + 1], c = M.idx[t + 2], x1 = M.x[a], z1 = M.z[a], x2 = M.x[b], z2 = M.z[b], x3 = M.x[c], z3 = M.z[c];
      const d = (z2 - z3) * (x1 - x3) + (x3 - x2) * (z1 - z3); if (Math.abs(d) < 1e-12) continue;
      const u = ((z2 - z3) * (x - x3) + (x3 - x2) * (z - z3)) / d, v = ((z3 - z1) * (x - x3) + (x1 - x3) * (z - z3)) / d, w = 1 - u - v;
      if (u >= -1e-3 && v >= -1e-3 && w >= -1e-3) return u * M.h[a] + v * M.h[b] + w * M.h[c];
    }
    return -1;
  };
}
/** Drawn height of the GL relief meshes at (x, z): the highest triangle of RendererGL.reliefObjs over that point (world y, the
 *  real vertex buffers; -Infinity = no relief mesh there). Triangles are bucketed on a 0.1 m (x, z) grid. */
function drawnReliefFn(G) {
  const cell = 0.1, B = new Map();
  for (const o of G.reliefObjs || []) {
    const P = o.geometry.attributes.position.array, I = o.geometry.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], T = [P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[c], P[c + 1], P[c + 2], 0];
      T[9] = (T[5] - T[8]) * (T[0] - T[6]) + (T[6] - T[3]) * (T[2] - T[8]); if (Math.abs(T[9]) < 1e-9) continue;   // edge-on in plan
      const r0 = Math.floor(Math.min(T[2], T[5], T[8]) / cell), r1 = Math.floor(Math.max(T[2], T[5], T[8]) / cell);
      for (let q = Math.floor(Math.min(T[0], T[3], T[6]) / cell), q1 = Math.floor(Math.max(T[0], T[3], T[6]) / cell); q <= q1; q++) for (let r = r0; r <= r1; r++) { const k = q * 512 + r + 256; let L = B.get(k); if (!L) B.set(k, L = []); L.push(T); }
    }
  }
  return (x, z) => {
    const L = B.get(Math.floor(x / cell) * 512 + Math.floor(z / cell) + 256); let y = -Infinity; if (!L) return y;
    for (const T of L) {
      const u = ((T[5] - T[8]) * (x - T[6]) + (T[6] - T[3]) * (z - T[8])) / T[9], v = ((T[8] - T[2]) * (x - T[6]) + (T[0] - T[6]) * (z - T[8])) / T[9], w = 1 - u - v;
      if (u >= -1e-3 && v >= -1e-3 && w >= -1e-3) y = Math.max(y, u * T[1] + v * T[4] + w * T[7]);   // (float32 mesh: loose edge tolerance)
    }
    return y;
  };
}
test('relief: mesh = physics: every patch of every seeded level (rock rows, boulder fields, ledges, roots): the drawn mesh lies within 5 mm of the tyre lane collider under the tread; no seed = no relief', ['terrain', 'smoke'], check => {
  const T = TR.TRAIL, rim = T.rim ?? 2.85, rows = [];
  for (const [id, lv] of [...Object.entries(LEVELS), ['dev_rocks', DEV_ROCKS]]) {
    const A = new PhysicsWorld(lv), B = new PhysicsWorld(lv), R = A.relief;
    if (!check(`${id}: has a seed and relief patches; bedded rock rows have no body`, !!R && R.patches.length > 0 && A.logs.length === (lv.logs || []).filter(l => !REL.isBedded(l)).length, R ? `${R.patches.length} patches, ${A.logs.length} log bodies of ${(lv.logs || []).length}` : 'no relief')) continue;
    for (const P of B.relief.patches) P.H.fill(0);                    // B: the same lane vertices, no patch height
    let eMesh = 0, eLine = 0, sink = 0, float = 0, sumF = 0, nF = 0, n5 = 0, nS = 0, hTop = 0, tris = 0, eDecl = 0, restHi = 0, restLo = 0, nR = 0;
    // lanes: a narrow tyre (its centre line alone: the shape itself) + a 0.3 m tyre (rides the highest of its tread lines), 4 depths each
    const W = 0.3, e = W / 2 - TUNING.relief.tread, WN = 2 * TUNING.relief.tread, zs = [-2.3, -0.37, 0.21, 0.8], ws = [WN, WN, WN, WN, W, W, W, W];
    const LA = ws.map((w, k) => A.addLane(zs[k % 4], w)), LB = ws.map((w, k) => B.addLane(zs[k % 4], w));
    for (const P of R.patches) {
      const M = REL.reliefMesh(P, rim), mh = meshHeightFn(P, M); tris += M.idx.length / 3; eDecl = Math.max(eDecl, P.err); hTop = Math.max(hTop, P.hmax);
      // (1) mesh vs the bilinear surface, on a jittered lattice over the patch
      for (let a = 0; a < P.nx - 1; a++) for (let k = 0; k < 6; k++) {
        const x = P.xs[a] + (P.xs[a + 1] - P.xs[a]) * TR.valueNoise(a * 3.1 + k, 7.7) * 0.49 + (P.xs[a + 1] - P.xs[a]) * 0.5, z = (rim - 0.01) * TR.valueNoise(a * 1.7 + 3, k * 5.3 + 1);
        const m = mh(x, z), h = REL.reliefAt(R, x, z); eMesh = Math.max(eMesh, Math.abs((m < 0 ? 0 : m) - h)); nS++;
      }
      // (2) the lane colliders (tyre 0.3 m wide at 7 depths) vs the mesh under the tread lines, along every lane edge in the patch
      ws.forEach((w, zi) => {
        const z = zs[zi % 4], lines = w === W ? [-e, -e / 2, 0, e / 2, e] : [0], pts = [];
        for (let r = 0; r < LA[zi].chains.length; r++) {
          const ca = LA[zi].chains[r], cb = LB[zi].chains[r]; if (!ca) continue;
          const Va = ca.shape.m_vertices, Vb = cb.shape.m_vertices;
          for (let i = 0; i < ca.x.length - 1; i++) {
            if (ca.x[i + 1] <= P.x0 || ca.x[i] >= P.x1) continue;
            if (w === W) pts.push([ca.x[i], Va[i].y - Vb[i].y, ca.x[i + 1], Va[i + 1].y - Vb[i + 1].y]);
            for (let k = 0; k <= 4; k++) {
              const t = k / 4, x = ca.x[i] + (ca.x[i + 1] - ca.x[i]) * t, ph = (Va[i].y - Vb[i].y) * (1 - t) + (Va[i + 1].y - Vb[i + 1].y) * t;
              let m = 0; for (const d of lines) { const v = mh(Math.min(P.x1, Math.max(P.x0, x)), z + d); if (v > m) m = v; }
              const d = ph - m; nS++;
              if (w !== W) eLine = Math.max(eLine, Math.abs(d)); else { sink = Math.max(sink, -d); float = Math.max(float, d); sumF += Math.abs(d); nF++; if (Math.abs(d) > RELIEF_MM / 1000) n5++; }
            }
          }
        }
        // (3) where a tyre RESTS: a wheel of radius REST_R (smaller than any rig's) lowered onto the lane collider and onto the drawn
        // mesh under its tread lines, every 2 cm along the patch: its hub height differs by what a player could see (a notch between
        // two stones narrower than the tyre can reach is in neither)
        if (w !== W || !pts.length) return;
        const h = 0.005, xa = P.x0 - REST_R, n = Math.ceil((P.x1 - P.x0 + 2 * REST_R) / h) + 1, C = new Float64Array(n), Mh = new Float64Array(n);
        for (const [x0, y0, x1, y1] of pts) for (let k = Math.max(0, Math.ceil((x0 - xa) / h)), k1 = Math.min(n - 1, Math.floor((x1 - xa) / h)); k <= k1; k++) { const x = xa + k * h; C[k] = y0 + (y1 - y0) * (x1 > x0 ? (x - x0) / (x1 - x0) : 0); }
        for (let k = 0; k < n; k++) { const x = xa + k * h; if (x < P.x0 || x > P.x1) continue; let m = 0; for (const d of lines) { const v = mh(x, z + d); if (v > m) m = v; } Mh[k] = m; }
        const kr = Math.floor(REST_R / h);
        for (let k = kr; k < n - kr; k += 4) {
          let hc = -Infinity, hm = -Infinity;
          for (let q = -kr; q <= kr; q++) { const s = Math.sqrt(REST_R * REST_R - q * h * q * h), a = C[k + q] + s, b = Mh[k + q] + s; if (a > hc) hc = a; if (b > hm) hm = b; }
          restHi = Math.max(restHi, hc - hm); restLo = Math.max(restLo, hm - hc); nR++;
        }
      });
    }
    rows.push(`${id}: ${R.patches.length} patches (${['row', 'field', 'ledge', 'lip', 'root'].map(k => `${R.patches.filter(P => P.kind === k).length} ${k}`).join(', ')}), tallest ${n2(hTop)} m, ${tris} triangles; mesh vs surface ${n2(eMesh * 1000)} mm (declared ${n2(eDecl * 1000)}); lane collider vs mesh: centre line ${n2(eLine * 1000)} mm; 0.3 m tread: sinks ${n2(sink * 1000)} mm, a ${REST_R} m wheel rests ${n2(restHi * 1000)} mm high / ${n2(restLo * 1000)} mm low at most, the collider spans notches up to ${n2(float * 1000)} mm above their floor (mean ${n2(sumF / Math.max(1, nF) * 1000)} mm, ${n2(100 * n5 / Math.max(1, nF))} % of samples past ${RELIEF_MM} mm), ${nS} samples`);
    check(`${id}: drawn mesh within ${RELIEF_MM} mm of the patch surface everywhere (and within its declared error)`, eMesh <= RELIEF_MM / 1000 && eMesh <= eDecl + 1e-4 && eDecl <= RELIEF_MM / 1000, `${n2(eMesh * 1000)} mm, declared ${n2(eDecl * 1000)} mm`);
    check(`${id}: lane collider on a tyre's centre line within ${RELIEF_MM} mm of the drawn mesh (4 depths, every lane edge)`, eLine <= RELIEF_MM / 1000, `${n2(eLine * 1000)} mm`);
    // (between two lane vertices the collider is the straight line between two highest-of-5 heights: over a notch between two
    // stones it can lie well above the notch floor -- a place no tyre reaches. What counts is where the tyre rests: (3))
    check(`${id}: a 0.3 m tyre never sinks more than ${RELIEF_MM} mm into the drawn rock under its tread; a wheel of radius ${REST_R} m rests within ${RELIEF_REST_MM} mm of where the drawn rock holds it`, sink <= RELIEF_MM / 1000 && nR > 100 && restHi <= RELIEF_REST_MM / 1000 && restLo <= RELIEF_REST_MM / 1000, `sink ${n2(sink * 1000)} mm; rests up to ${n2(restHi * 1000)} mm high / ${n2(restLo * 1000)} mm low (${nR} hub positions); over a notch the collider is up to ${n2(float * 1000)} mm above its floor, mean ${n2(sumF / Math.max(1, nF) * 1000)} mm`);
  }
  // opt-in: a level without a seed has no relief and keeps every rock log as a body
  const { seed, ...bare } = LEVELS.level03, U = new PhysicsWorld(bare);
  check('no seed: no relief, every log is a body, lane noise = the plain micro-noise', U.relief === null && U.logs.length === (bare.logs || []).length && U._noiseAt(31.3, 0.4, 0.15) === TR.edgeNoise(TR.TRAIL, 31.3, 0.4), `${U.logs.length} bodies`);
  // same seed = the same shapes; another seed = other shapes
  const sig = lv => { const R = new PhysicsWorld(lv).relief; let h = 0; for (const P of R.patches) for (let k = 0; k < P.H.length; k++) h = (Math.imul(h, 31) + Math.round(P.H[k] * 1e6)) | 0; for (const v of R.und.a1) h = (Math.imul(h, 31) + Math.round(v * 1e7)) | 0; return h; };
  check('same level + seed = identical relief tables; another seed = other shapes', sig(DEV_ROCKS) === sig(JSON.parse(JSON.stringify(DEV_ROCKS))) && sig(DEV_ROCKS) !== sig({ ...DEV_ROCKS, seed: DEV_ROCKS.seed + 1 }));
  check.report('relief patches', rows.join(' | '));
});

/** Fixture: flat (or sloped) ground with relief + one or more boulder fields; spawn before the first field. */
const reliefLevel = (fields, extra = {}, surface = 'dirt') => ({ ground: [{ surface, points: [[-40, 0], [160, 0]] }], seed: 6300, fields, spawn: { x: 2, y: 0 }, ...extra });
/** Drive a rig through x0..x1 on a held line z (gas `gas`, speed cap v): -> { ok, t, roll, minLoad, liftT, art, trace } */
function reliefDrive(lv, cfg, { z = 0, x1, gas = 0.6, v = 1.3, lock = true, range = 'L-', secs = 90, air = 0 } = {}) {
  capGuard(secs + 60);                                               // a stuck run drives its whole time: the default 60 s of wall clock is too tight on a loaded phone (--jobs 3)
  const { phys, car } = make(lv, lv.spawn, cfg), c = car.controls;
  if (z) { car.z = z; car._lateralSync(); }
  if (air) { car.setAir(air); c.air = air; }                          // tyre pressure preset (1 trail, 2 crawl), set at once
  run(phys, 0.8); shiftTo(car, range); Object.assign(c, { range, fourWD: true, lockF: lock, lockR: lock });
  const o = { ok: false, t: 0, roll: 0, minLoad: 9, liftT: 0, art: 0, trace: [], trace1: [], rollT: [], slip: 0, n: 0 }, T = cfg.axles[0].suspension.travel;
  run(phys, secs, () => {
    const s = car.getState(); c.throttle = s.speed > v ? 0 : gas;
    if (s.x < lv.fields[0].x0 - 2) return;
    o.n++; o.roll = Math.max(o.roll, Math.abs(s.bodyRoll || 0) * 180 / Math.PI);
    const ld = s.wheels.map(w => w.load / car.weight), m = Math.min(...ld); o.minLoad = Math.min(o.minLoad, m); if (m < 0.01) o.liftT += FIXED_DT;
    for (let a = 0; a < car.wheels.length; a += 2) o.art = Math.max(o.art, Math.abs(car.wheels[a].comp - car.wheels[a + 1].comp) / T);
    for (const w of s.wheels) if (w.grounded && Math.abs(w.lam) > 0.3) { o.slip += FIXED_DT / 4; }
    if (o.n % 6 === 0) { o.trace.push(s.wheels[0].y - LX.groundYOf(lv, s.wheels[0].x)); o.trace1.push(s.wheels[1].y - LX.groundYOf(lv, s.wheels[1].x)); o.rollT.push((s.bodyRoll || 0) * 180 / Math.PI); }
    if (s.x > x1) { o.ok = true; o.t = o.n * FIXED_DT; o.z = s.z; return false; }
  });
  return o;
}
const CROSS = [{ x0: 12, x1: 21, kind: 'boulders', density: 0.7, size: 0.34, rough: 0.5, z1: -0.1 }, { x0: 17, x1: 26, kind: 'boulders', density: 0.7, size: 0.34, rough: 0.5, z0: 0.1 }];
test('x1 relief articulation: a cross-axle boulder section (staggered half-width fields, rocks <= 0.34 m): every rig crawls it in L- with lockers; the body rolls, the axles cross up and a wheel unloads; on 7° mud the lockers decide it (open diffs spin and stop)', ['suspension', 'full'], check => {
  const rows = [], all = [], t7 = Math.tan(7 * Math.PI / 180), mud = { ...reliefLevel(CROSS), ground: [{ surface: 'mud', points: [[-40, 0], [8, 0], [160, 152 * t7]] }] };
  for (const id of X1R) {
    const cfg = VEHICLES[id], lv = reliefLevel(CROSS), a = reliefDrive(lv, cfg, { x1: 30 }), M = { x1: 30, gas: 0.45, v: 1.0, secs: 80 };
    const m1 = reliefDrive(mud, cfg, M), m0 = reliefDrive(mud, cfg, { ...M, lock: false }), mA = reliefDrive(mud, cfg, { ...M, lock: false, air: 2 }), f = r => (r.ok ? n2(r.t) + ' s' : 'stuck') + ` (spin ${n2(r.slip)} s)`;
    rows.push(`${id}: dirt, locked ${a.ok ? n2(a.t) + ' s' : 'STUCK'}, roll ${n2(a.roll)}°, axle cross-up ${n2(a.art)} x travel, least wheel load ${n2(a.minLoad * 100)} % (lifted ${n2(a.liftT)} s); 7° mud: locked ${f(m1)}, open ${f(m0)}, open + crawl pressure ${f(mA)}`);
    check(`${id}: crawls the cross-axle section (L-, 4WD, lockers, gas 0.6)`, a.ok, `${n2(a.t)} s`);
    check(`${id}: the body rolls 5..30° (twist is visible, no rollover)`, a.roll >= 5 && a.roll <= 30, `${n2(a.roll)}°`);
    check(`${id}: an axle crosses up >= 0.3 x its travel (left vs right wheel)`, a.art >= 0.3, `${n2(a.art)}`);
    check(`${id}: a wheel unloads below 5 % of the rig's weight (wheel lift)`, a.minLoad < 0.05, `${n2(a.minLoad * 100)} %`);
    check(`${id}: 7° mud: with lockers it crawls the section`, m1.ok, f(m1));
    check(`${id}: 7° mud: open diffs are never the better choice (not faster by > 0.5 s, no less wheelspin)`, !m0.ok || (m0.t >= m1.t - 0.5 && m0.slip >= m1.slip - 0.05), `open ${f(m0)} vs locked ${f(m1)}`);
    all.push({ m1, m0, mA });
  }
  if (all.length === RIGS_ALL.length) {                                // the whole fleet (no rig filter)
    const stuck = all.filter(r => !r.m0.ok), freed = stuck.filter(r => r.mA.ok);
    check('7° mud: lockers decide it for most rigs: >= 3 of 5 are stuck with open diffs; crawl pressure frees >= 2 of those', stuck.length >= 3 && freed.length >= 2, `${stuck.length} stuck with open diffs, ${freed.length} of them freed at crawl pressure`);
  }
  check.report('x1 relief articulation', rows.join(' | '));
});

const FIELD1 = [{ x0: 12, x1: 36, kind: 'boulders', density: 0.45, size: 0.28, rough: 0.5 }];
// tall rocks on the far third, low rocks on the near third, a clear strip between: each line puts one side of the rig on its rocks
const FIELD_SPLIT = [{ x0: 12, x1: 36, kind: 'boulders', density: 0.7, size: 0.4, rough: 0.6, z1: -0.75 }, { x0: 12, x1: 36, kind: 'boulders', density: 0.35, size: 0.14, rough: 0.3, z0: 0.75 }];
test('x1 relief line choice: two lines 1.2 m apart over the same boulder field meet different rocks (wheel-height and roll histories differ); with tall rocks on one side and low rocks on the other the low line is the easy one; the same line twice is identical', ['terrain', 'full'], check => {
  const rows = [], rms = (A, B) => { const n = Math.min(A.length, B.length); let d = 0; for (let i = 0; i < n; i++) d += (A[i] - B[i]) ** 2; return Math.sqrt(d / Math.max(1, n)); };
  const cl = T => { let u = 0; for (let i = 1; i < T.length; i++) u += Math.max(0, T[i] - T[i - 1]); return u; }, up = r => Math.max(cl(r.trace), cl(r.trace1));   // metres the busier front wheel climbed over the rocks
  for (const id of X1R) {
    const cfg = VEHICLES[id], lv = reliefLevel(FIELD1), L = reliefDrive(lv, cfg, { z: -0.6, x1: 40 }), Rr = reliefDrive(lv, cfg, { z: 0.6, x1: 40 }), L2 = reliefDrive(lv, cfg, { z: -0.6, x1: 40 });
    const dh = rms(L.trace, Rr.trace), dr = rms(L.rollT, Rr.rollT);
    const sp = reliefLevel(FIELD_SPLIT), hard = reliefDrive(sp, cfg, { z: -0.7, x1: 40 }), easy = reliefDrive(sp, cfg, { z: 0.7, x1: 40 });
    rows.push(`${id}: even field, lines -0.6 / +0.6: ${n2(L.t)} / ${n2(Rr.t)} s, peak roll ${n2(L.roll)} / ${n2(Rr.roll)}°, histories apart: front wheel height ${n2(dh * 100)} cm rms, roll ${n2(dr)}° rms; split field, tall line / low line: ${hard.ok ? n2(hard.t) + ' s' : 'stuck'} / ${n2(easy.t)} s, peak roll ${n2(hard.roll)} / ${n2(easy.roll)}°, front wheel climbs ${n2(up(hard))} / ${n2(up(easy))} m, least wheel load ${n2(hard.minLoad * 100)} / ${n2(easy.minLoad * 100)} %`);
    check(`${id}: even field: both lines are passable`, L.ok && Rr.ok);
    check(`${id}: even field: the two lines are different drives: front wheel height history >= 3 cm rms apart and roll history >= 1° rms apart`, dh >= 0.03 && dr >= 1, `${n2(dh * 100)} cm, ${n2(dr)}°`);
    check(`${id}: split field: the low line is passable and easier: the front wheel climbs <= 0.6 x as much as on the tall line and the peak roll is lower`, easy.ok && up(easy) <= 0.6 * up(hard) && easy.roll < hard.roll, `climb ${n2(up(easy))} vs ${n2(up(hard))} m, roll ${n2(easy.roll)} vs ${n2(hard.roll)}°, ${n2(easy.t)} vs ${hard.ok ? n2(hard.t) : 'stuck'} s`);
    check(`${id}: the same line driven twice = the identical run`, L.t === L2.t && L.roll === L2.roll && L.trace.every((v, i) => v === L2.trace[i]));
  }
  check.report('x1 relief line choice', rows.join(' | '));
});

test('x1 relief hold: relief never makes a parked rig creep or jitter: on undulating 20° dirt, inside a boulder field on 10° and with the front axle on a rock row, brake held or in gear with the engine off: drift < 1 cm in 30 s, at rest', ['braking', 'full'], check => {
  const rows = [];
  for (const id of X1R) {
    const cfg = VEHICLES[id], out = [];
    for (const [tag, deg, extra, x] of [['dirt 20°', 20, { seed: 6300 }, 20],
      ['field 10°', 10, { seed: 6300, fields: [{ x0: SLOPE_X0 + 10, x1: SLOPE_X0 + 34, density: 0.6, size: 0.3 }] }, 21.3], ['rock row 10°', 10, { seed: 6300, logs: [{ x: SLOPE_X0 + 20 + cfg.axles[0].mount[0], y: 20 * Math.tan(10 * Math.PI / 180) + 0.4, r: 0.3, surface: 'rock', embed: 0.45 }] }, 20]]) {
      for (const mode of ['brake', 'L-']) {
        const t = Math.tan(deg * Math.PI / 180), X = SLOPE_X0 + x, lv = slope(deg, 'dirt', extra);
        const { phys, car } = make(lv, { x: X, y: (X - SLOPE_X0) * t + 0.45, angle: deg * Math.PI / 180 }, cfg);
        const rg = mode === 'brake' ? 'L' : mode; shiftTo(car, rg); Object.assign(car.controls, { brake: 1, throttle: 0, range: rg, fourWD: true });
        run(phys, 3); if (mode !== 'brake') { car.ignition(); car.controls.brake = 0; } run(phys, 2);
        const s0 = car.getState(); let vmax = 0, ymin = Infinity, ymax = -Infinity;
        run(phys, 30, i => { if (i > 25 * SPS) { const s = car.getState(); vmax = Math.max(vmax, s.speed); ymin = Math.min(ymin, s.y); ymax = Math.max(ymax, s.y); } });
        const s = car.getState(), d = Math.hypot(s.x - s0.x, s.z - s0.z);
        out.push(`${tag} ${mode} ${n2(d * 1000)} mm`);
        check(`${id} ${tag}, ${mode === 'brake' ? 'brake held' : 'in L-, engine off'}: drift < 1 cm in 30 s; at rest (speed < 2 mm/s, body height steady within 0.5 mm over the last 5 s)`, d < 0.01 && vmax < 0.002 && ymax - ymin < 0.0005, `${n2(d * 1000)} mm, ${n2(vmax * 1000)} mm/s, ${n2((ymax - ymin) * 1000)} mm`);
      }
    }
    rows.push(`${id}: ${out.join(', ')}`);
  }
  check.report('x1 relief hold', rows.join(' | '));
});

test('x1 relief dev_rocks: every rig finishes the dev level (roots, field, slab ledges, cross-axle, tall field, rock rows) with the crawl bot; the winch is allowed (anchors along it), no flip', ['content', 'full'], check => {
  const rows = [];
  for (const id of X1R) {
    const r = crawlBot(DEV_ROCKS, VEHICLES[id]);
    rows.push(`${id}: ${r.res}${r.winched ? ', winch at x=' + n2(r.winchX) : ''} (sim ${n2(r.t)} s, fuel used ${n2(r.used)})`);
    check(`${id}: finishes dev_rocks`, r.res === 'pass', `${r.res} at x ${n2(r.x)}`);
  }
  check.report('x1 relief dev_rocks crawl', rows.join(' | '));
});

test('rough potholes preset: kind potholes = half-sine dips (faces <= 45°); the Jeep in H takes no damage at <= 30 km/h, takes damage at >= 38 km/h', ['rough', 'smoke'], check => {
  const RM = ROUGHM;
  const Z = RM.buildRough([{ x0: 0, x1: 100, kind: 'potholes', seed: 3 }])[0], Z2 = RM.buildRough([{ x0: 0, x1: 100, kind: 'potholes', amp: 0.1 }])[0];
  let mn = 0, mx = 0, sl = 0;
  for (let x = 0; x <= 100; x += 0.02) { const h = RM.roughAt([Z], x, 0); mn = Math.min(mn, h); mx = Math.max(mx, h); if (x > 0) sl = Math.max(sl, Math.abs(h - RM.roughAt([Z], x - 0.02, 0)) / 0.02); }
  const P = RM.ROUGH_PRESETS.potholes;
  check('preset: style potholes, dips only (no bumps), faces <= maxSlope, zone keys override', Z.style === 'potholes' && Z.amp === P.amp && Z2.amp === 0.1 && mx <= 1e-9 && mn < -0.6 * P.amp && sl <= RM.ROUGH.maxSlope + 1e-6,
    `amp ${Z.amp} (override ${Z2.amp}), h ${n3(mn)}..${n3(mx)} m, max slope ${n3(sl)}`);
  const drive = (kmh, seed) => {
    const lvl = { ground: [{ surface: 'dirt', points: [[-200, 0], [600, 0]] }], rough: [{ x0: 60, x1: 160, kind: 'potholes', seed }] };
    const { phys, car } = make(lvl, { x: 0, y: 0 }, CFG);
    shiftTo(car, 'H');
    let vmax = 0;
    run(phys, 40, () => {
      const s = car.getState(), v = s.speed * 3.6;
      car.controls.throttle = clamp01((kmh - v) * 0.5 + (s.x < 60 ? 0.2 : 0.35));
      if (s.x > 60 && s.x < 160) vmax = Math.max(vmax, v);
      return s.x < 165;
    });
    const h = car.hc;
    return { dmg: h.body + h.shock.reduce((a, b) => a + b, 0), vmax };
  };
  const slow = [], fast = [];
  for (const seed of [1, 2, 3, 4]) {
    const a = drive(29.5, seed), b = drive(38.5, seed);
    slow.push(`s${seed} ${n3(a.dmg)} @<=${n2(a.vmax)}`); fast.push(`s${seed} ${n3(b.dmg)}`);
    if (a.dmg > 0 || a.vmax > 30.5) slow.bad = true;   // cruise at 29.5 (+-0.5)
    if (!(b.dmg > 0.005)) fast.bad = true;
  }
  check('<= 30 km/h through 100 m of potholes: no damage (4 seeds)', !slow.bad, slow.join(', '));
  check('38 km/h: shock damage (4 seeds)', !fast.bad, fast.join(', '));
});

// ---- 13a. deep mud preset (surface deepmud) ---------------------------------------------------------------------------------
test('deep mud: stopped mid-mud, 2WD or open diffs stay stuck; 4WD + both lockers reverse out within 10 s (even dug in); momentum in L / L+ passes; stock mud unchanged', ['terrain', 'full'], check => {
  const M0 = 20, M1 = 30, lvl = () => ({ ground: [{ surface: 'dirt', points: [[-200, 0], [400, 0]] }], zones: [{ x0: M0, x1: M1, surface: 'deepmud' }] });
  const bad = [], rows = [];
  const until = (phys, car, secs, done) => { let t = null; run(phys, secs, i => { if (done(car.getState())) { t = (i + 1) * FIXED_DT; return false; } }); return t; };
  const stopMid = (cfg, fw) => {   // crawl in (L, 0.6 gas), brake to a stop mid-mud
    const { phys, car } = make(lvl(), { x: 12, y: 0 }, cfg);
    shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', fourWD: fw, throttle: 0.6 });
    until(phys, car, 30, s => s.x > (M0 + M1) / 2);
    Object.assign(car.controls, { throttle: 0, brake: 1 }); run(phys, 2);
    car.controls.brake = 0;
    return { phys, car };
  };
  for (const id of RIGS_ALL.filter(id => !VEH_ONLY || VEH_ONLY.test(id))) {
    const cfg = VEHICLES[id], r = [];
    for (const [name, fw, rev] of [['2WD fwd', false, false], ['2WD rev', false, true], ['4WD open fwd', true, false], ['4WD open rev', true, true]]) {
      const { phys, car } = stopMid(cfg, fw), x0 = car.getState().x;
      Object.assign(car.controls, { reverse: rev, throttle: 1 });
      const t = until(phys, car, 15, s => (rev ? s.x < M0 - 2.5 : s.x > M1 + 2.5));
      r.push(`${name} ${t ? 'OUT' : 'stuck'} ${n2(car.getState().x - x0)}`);
      if (t) bad.push(`${id} ${name} got out in ${n2(t)} s`);
      if (name === '2WD fwd') {      // dug in: 4WD + both lockers, reverse
        Object.assign(car.controls, { throttle: 0, fourWD: true, lockF: true, lockR: true }); run(phys, 0.5);
        Object.assign(car.controls, { reverse: true, throttle: 1 });
        const t2 = until(phys, car, 10, s => s.x < M0 - 2.5);
        r.push(`dug-in 4WD lock rev ${t2 ? n2(t2) + ' s' : 'STUCK'}`);
        if (!t2) bad.push(`${id} dug-in 4WD+locks reverse stuck`);
      }
    }
    {
      const { phys, car } = stopMid(cfg, true);
      Object.assign(car.controls, { lockF: true, lockR: true, reverse: true, throttle: 1 });
      const t = until(phys, car, 10, s => s.x < M0 - 2.5);
      r.push(`4WD lock rev ${t ? n2(t) + ' s' : 'STUCK'}`);
      if (!t) bad.push(`${id} 4WD+locks reverse stuck`);
    }
    for (const g of ['L', 'L+']) {   // momentum: 2WD, open diffs, rolling in at the gear's cap
      const { phys, car } = make(lvl(), { x: -15, y: 0 }, cfg);
      shiftTo(car, g); Object.assign(car.controls, { range: g, throttle: 1 });
      const t = until(phys, car, 40, s => s.x > M1 + 2.5);
      r.push(`momentum ${g} ${t ? 'pass' : 'FAIL'}`);
      if (!t) bad.push(`${id} momentum ${g} 2WD stopped at x ${n2(car.getState().x)}`);
    }
    rows.push(`${id.slice(-2)}: ${r.join(', ')}`);
  }
  check('deep mud: 2WD / open diffs stuck, 4WD + lockers reverse out <= 10 s, momentum L / L+ passes (every rig)', !bad.length, bad.join('; ') || 'ok');
  check.report('runs', rows.join(' | '));
  const m = PHYS.DEFAULT_SURFACES.mud;
  check('stock mud unchanged (mu 0.26, rr 0.11, no split / drag / rrSink)', m.mu === 0.26 && m.rr === 0.11 && !m.split && !m.drag && m.rrSink == null && m.dig == null, JSON.stringify(m));
});

// ---- 13. soft terrain: wheelspin digs ruts -------------------------------------------------------
test('soft terrain: wheelspin digs ruts into mud (collider sinks), gentle crawl stays on top', ['terrain', 'full'], check => {
  // rope to a post behind the truck: full throttle spins in place. Both lockers: all four tyres spin and dig (open diffs flare one
  // tyre per axle and the flaring one can swap sides mid-run, so the deepest cell stalled for seconds while the other side dug on)
  const tethered = (level = flat('mud')) => {
    const { phys, car } = make(level);
    run(phys, 1);
    car.winch.attach({ x: -6, y: 0.9 });
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'L+', lockF: true, lockR: true });
    const depth = [], slip = [];
    let minBot = 9;
    run(phys, 12, i => {                               // 12 s: the L+ cap (15 km/h, was 30) halves the spin speed and the dig rate
      const s = car.getState();
      for (const w of s.wheels) minBot = Math.min(minBot, w.y - w.radius);
      slip.push(mean(s.wheels.map(w => w.slip)));
      if ((i + 1) % SPS === 0) depth.push(phys.maxRutDepth());
    });
    return { phys, car, depth, minBot, slip: mean(slip), max: phys.maxRutDepth() };
  };
  const a = tethered();
  check('held in place on mud at full throttle: high wheelspin', a.slip > 2 && !a.car.winch.broken, `mean slip ${n2(a.slip)} m/s`);
  check('rut depth increases every second under sustained wheelspin', a.depth[0] > 0.02 && a.depth.every((d, i) => !i || d > a.depth[i - 1]),
    `max depth ${a.depth.map(n3).join(' -> ')} m`);
  check('the truck digs itself into a deep rut, capped at maxDepth', a.max > 0.25 && a.max <= RUT.maxDepth + 1e-9, `${n3(a.max)} m (cap ${RUT.maxDepth} m)`);
  check('collider follows the rut: tyres sink below the original surface', a.minBot < -0.2, `lowest tyre bottom ${n3(a.minBot)} m`);
  check('the rut sits under the spinning wheels', a.car.getState().wheels.every(w => a.phys.rutDepthAt(w.x) > 0.15),
    a.car.getState().wheels.map(w => n2(a.phys.rutDepthAt(w.x))).join('/'));
  const b = tethered();
  check('rutting is deterministic', b.phys.hash() === a.phys.hash() && b.max === a.max, `${a.phys.hash()} vs ${b.phys.hash()}`);
  // gentle crawl: speed-capped 30 % throttle keeps the tread below the dig threshold
  {
    const { phys, car } = make(flat('mud'));
    shiftTo(car, 'L+'); Object.assign(car.controls, { fourWD: true, range: 'L+' });
    const x0 = car.getState().x;
    run(phys, 8, () => { car.controls.throttle = car.getState().speed > 1.2 ? 0 : 0.3; });
    check('gentle crawl on mud stays on top (no rut)', phys.maxRutDepth() < 0.01 && car.getState().x - x0 > 5,
      `depth ${n3(phys.maxRutDepth())} m, dx ${n2(car.getState().x - x0)} m`);
  }
  const rock = tethered(flat('rock')), off = tethered(flat('mud', { surfaces: { mud: { dig: 0 } } }));
  check('rock never ruts', rock.phys.ruts.length === 0 && rock.max === 0);
  check('surface dig: 0 disables rutting', off.phys.ruts.length === 0 && off.max === 0 && off.slip > 2, `slip ${n2(off.slip)} m/s`);
});

// ---- 13b. Part 1 spec: per-wheel vCap, ramps, engine braking in g, 4WD / locker gates + hard-ground penalties, mud dig -----------
testNoFlatHold('part 1: open-diff wheel flares only to vCap, per-gear ramps + engine braking, F needs 4WD, locker yaw/scrub on hard ground only, H digs ~10x faster than L-', ['drivetrain', 'full'], check => {
  const G = TUNING.gears, g = 9.81, R0 = CFG.wheels.radius;
  // (a) split-mu climb, open diffs in L: the ice wheel spins up to the L cap and no further (mean-shaft limit let it reach 2x)
  {
    const { phys, car } = make(slope(10, 'rock', { zones: [{ surface: 'ice', side: 'L' }] }), onSlope(10, 30));
    car.controls.brake = 1; run(phys, 1.5);
    shiftTo(car, 'L'); Object.assign(car.controls, { brake: 0, throttle: 1, fourWD: true, range: 'L' });
    // forward (driven) tread only: the truck slides back on the ice side, its gripping wheels roll BACKWARD at ground speed
    let top = 0; run(phys, 4, () => { for (const w of car.getState().wheels) top = Math.max(top, w.surfaceSpeed); });
    const cap = G.L.vCapKmh / 3.6;
    check('open diff: the unloaded / slick wheel flares up to vCap, not past it', top > 0.85 * cap && top < 1.06 * cap, `fastest tread ${n2(top * 3.6)} km/h (cap ${G.L.vCapKmh})`);
  }
  // (b) throttle ramp per gear (0 -> 1 in ramp s) + engine braking in g on lift
  const ramp = r => { const { phys, car } = make(flat('rock')); shiftTo(car, r); Object.assign(car.controls, { range: r, throttle: 1 }); run(phys, 0.06); return car.getState().throttle; };
  const rH = ramp('H'), rLm = ramp('L-');
  check('throttle ramp: H 0.12 s, L- 0.6 s to full', Math.abs(rH - 0.06 / G.H.ramp) < 0.03 && Math.abs(rLm - 0.06 / G['L-'].ramp) < 0.03, `after 0.06 s: H ${n2(rH)}, L- ${n2(rLm)}`);
  const lift = r => {
    const { phys, car } = make(flat('rock')); shiftTo(car, r); Object.assign(car.controls, { range: r, throttle: 1, fourWD: true });
    run(phys, 5); car.controls.throttle = 0; const v0 = car.getState().speed; run(phys, 0.2);
    return (v0 - car.getState().speed) / 0.2 / g;
  };
  const dLm = lift('L-'), dL = lift('L');
  const ED = TUNING.engDrag, kL = G['L-'].vCapKmh / G.L.vCapKmh;   // L's drag = L-'s x ratio(L) / ratio(L-) (redline at the cap)
  if (isM7(CFG)) {   // model 7: crank drag x ratio on the engine's own inertia: the deeper gear multiplies more drag but carries far more inertia, so L slows the rig harder than L-
    const wLm = liftDecel7(CFG_STOCK, 'L-', CFG.engine.redlineRpm) / g, wL = liftDecel7(CFG_STOCK, 'L', CFG.engine.redlineRpm) / g;
    check('engine braking on lift: L- and L at redline = crank drag x ratio over the inertia at the wheels (55-120 % in the first 0.2 s)', dLm > 0.55 * wLm && dLm < 1.2 * wLm && dL > 0.55 * wL && dL < 1.2 * wL, `L- ${n3(dLm)} g (physics ${n3(wLm)}), L ${n3(dL)} g (${n3(wL)})`);
  } else check('engine braking on lift (+ rolling drag): L- at redline ~ dragG 0.28 g, L ~ 0.62 x that', Math.abs(dLm - ED.dragG) < 0.06 && Math.abs(dL - kL * ED.dragG) < 0.06 && dL < dLm, `L- ${n3(dLm)} g, L ${n3(dL)} g`);
  // (c) F locker needs 4WD; yaw + scrub penalties on hard ground, none on mud
  const pen = surface => {
    const { phys, car } = make(flat(surface)); shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', fourWD: true, lockF: true, lockR: true });
    run(phys, 0.5); const w = car.wheels[2], s0 = car.getState();
    const out = { yaw: car._yawMul, rr: w.rr / car.phys.surface(w.surface).rr, f: s0.lockFOn, r: s0.lockROn };
    car.controls.fourWD = false; run(phys, 0.1); out.f2 = car.getState().lockFOn; return out;
  };
  const rk = pen('rock'), md = pen('mud'), L = TUNING.locks, F4 = TUNING.fourWD;
  check('F locker engages only with 4WD (2WD drops it, R stays)', rk.f && rk.r && !rk.f2, `4WD F ${rk.f}, 2WD F ${rk.f2}`);
  check('hard ground, 4WD + F + R: yaw x 0.70, rolling drag x (1 + 0.05 + 2 x 0.08)', Math.abs(rk.yaw - L.yawAll) < 1e-6 && Math.abs(rk.rr - (1 + F4.drag + 2 * L.scrub)) < 1e-6,
    `yaw x ${n3(rk.yaw)}, drag x ${n3(rk.rr)}`);
  check('mud: no locker / 4WD penalty', Math.abs(md.yaw - 1) < 1e-6 && md.rr < 1 + 1e-6 + TUNING.dig.rrSink * 0.05 / R0, `yaw x ${n3(md.yaw)}, drag x ${n3(md.rr)}`);
  // (d) mud: rolling into a bog in H the tyres spin up toward the 55 km/h cap (~15 m/s slip) and dig a hole in < 2 s;
  //     L- (<= ~2 m/s of slip) digs far slower. The truck is held in place (a bog it can't drive out of).
  const deep = r => {
    const { phys, car } = make(flat('mud'), { x: 0, y: 0 }); run(phys, 0.5); shiftTo(car, r); Object.assign(car.controls, { range: r, throttle: 1, fourWD: true });
    const w0 = r === 'H' ? -(20 / 3.6) / CFG.wheels.radius : 0;   // H arrives with the tyres already turning (~20 km/h tread; forward = -w)
    for (const w of car.wheels) w.body.setAngularVelocity(w0);
    let d = 0; run(phys, 2, () => { car.chassis.setLinearVelocity({ x: 0, y: car.chassis.getLinearVelocity().y }); d = phys.maxRutDepth(); });
    return d;
  };
  const dH = deep('H'), dLo = deep('L-');
  check('H digs a hole in mud in under 2 s; L- digs much slower', dH > 0.15 && dH > 5 * Math.max(dLo, 1e-3), `rut after 2 s: H ${n3(dH)} m, L- ${n3(dLo)} m`);
});

// ---- 14. 2.5D lateral steering: trail z, yaw, rotated wheel sampling, split-mu, independent lane ruts -------------
test('steering holds its angle while input is held (no recentre / overshoot), recentres smoothly on release', ['steering', 'smoke'], check => {
  const D2R = Math.PI / 180;
  for (const [name, v] of [['left', -0.6], ['right', 0.6], ['full left', -1]]) {
    const { phys, car } = make(flat(), { x: 0, y: 0, z: 0 });
    run(phys, 1);
    shiftTo(car, 'L'); Object.assign(car.controls, { throttle: 0.5, fourWD: true, range: 'L', steer: v });
    let a0 = null, minA = 9, maxA = -9, held = true;
    run(phys, 3, () => {
      const s = car.getState(); if (Math.abs(s.steer) > 0.2 * Math.abs(v) * 32 * D2R && a0 === null) a0 = s.steer;
      if (a0 !== null) { held = held && Math.sign(s.steer) === Math.sign(v) && Math.abs(s.steer) >= Math.abs(a0) - 0.5 * D2R; }
    });
    const s = car.getState();
    check(name + ': wheel angle holds (no centring while held)', held && Math.abs(s.steer) > 0.9 * Math.abs(v) * 32 * D2R, `steer ${(s.steer / D2R).toFixed(1)}°, held ${held}`);
    check(name + ': yaw keeps its side (no flip)', Math.sign(s.yaw) === Math.sign(v), `yaw ${(s.yaw / D2R).toFixed(1)}°`);
    car.controls.steer = 0; let flips = 0, prev = Math.sign(s.steer), mono = true, last = Math.abs(s.steer);
    run(phys, 4, () => { const a = car.getState().steer, sg = Math.sign(a); if (sg && sg !== prev) flips++; if (sg) prev = sg; if (Math.abs(a) > last + 1e-3 && sg === Math.sign(v)) mono = false; last = Math.abs(a); });
    check(name + ': release recentres without overshoot', flips === 0 && mono, `flips ${flips}, monotonic ${mono}, end ${(car.getState().steer / D2R).toFixed(1)}°`);
  }
});
test('lateral steering: z / yaw across the trail, wheels sampled at their rotated (x, z), split-mu and lane ruts', ['steering', 'full'], check => {
  const D2R = Math.PI / 180, T = TRAIL, h = s => Math.abs(s.wheels[1].lz);
  // (a) steer right while rolling (from the left side of the trail): heading builds to the ±20° limit, z moves right, left side
  // leads; release -> the wheels straighten but the truck KEEPS its heading (keeps drifting right); steering back actively
  // straightens it
  {
    const { phys, car } = make(flat(), { x: 0, y: 0, z: -T.half });
    run(phys, 1);
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 0.6, fourWD: true, range: 'L+', steer: 0 });   // L+ 0.6 gas: rpm request ~11.7 km/h
    run(phys, 2); car.controls.steer = 1;                              // run-up: at speed the heading limit is maxYaw (crawl yaw only below ~11 km/h)
    let maxYaw = 0, lead = 0, zMax = -9, front = 0;
    run(phys, 1.6, () => {
      const s = car.getState();
      maxYaw = Math.max(maxYaw, s.yaw); zMax = Math.max(zMax, s.z); front = Math.max(front, s.wheels[0].steer);
      if (s.yaw > 19.9 * D2R) lead = s.wheels[0].x - s.wheels[1].x;
    });
    const s1 = car.getState(), ys = s1.yaw, x1 = s1.x;
    check('steer right: heading reaches the 20° limit (never beyond)', maxYaw > 19.9 * D2R && maxYaw <= 20.05 * D2R, `max yaw ${n2(maxYaw / D2R)}°`);
    check('steer right: truck moves right across the trail (z +)', s1.z > 0.2 && zMax - s1.z < 1e-9, `z ${n3(s1.z)} m after ${n2(x1)} m`);
    check('front wheels turn, rears do not', front > 25 * D2R && s1.wheels[2].steer === 0, `front ${n2(front / D2R)}°`);
    check('yawed: left wheels lead the right ones by ~2·halfTrack·sin(yaw)', Math.abs(lead - 2 * h(s1) * Math.sin(20 * D2R)) < 0.06,
      `FL-FR dx ${n3(lead)} m, expected ${n3(2 * h(s1) * Math.sin(20 * D2R))} m`);
    check('wheel z = truck z + rotated offsets', Math.abs(s1.wheels[0].z - (s1.z + CFG.axles[0].mount[0] * Math.sin(ys) - h(s1) * Math.cos(ys))) < 1e-9,
      `FL z ${n3(s1.wheels[0].z)} m`);
    car.controls.steer = 0;
    const zr = car.getState().z; let yMin = 9;
    run(phys, 1.2, () => { yMin = Math.min(yMin, car.getState().yaw); });
    const s2 = car.getState();
    check('released mid lane change: wheels recentre, the truck keeps its heading and keeps drifting (no snap back straight)',
      Math.abs(s2.steer) < 3 * D2R && yMin > ys - 0.5 * D2R && s2.z > zr + 0.5, `yaw ${n2(ys / D2R)}° -> min ${n2(yMin / D2R)}°, steer ${n2(s2.steer / D2R)}°, z ${n3(zr)} -> ${n3(s2.z)} m`);
    run(phys, 2.5, () => { car.controls.steer = Math.max(-1, Math.min(1, -4 * car.getState().yaw)); });   // the driver steers it straight
    const s3 = car.getState(); car.controls.steer = 0;
    check('steering back actively straightens the heading', Math.abs(s3.yaw) < 1.5 * D2R && !s3.offEdge, `yaw ${n2(s3.yaw / D2R)}°, z ${n3(s3.z)} m`);
    // held into the edge: no invisible clamp -- the berm only eases the nose, the truck climbs it, its tyres roll past the rim
    // and lose their ground (edgeDrop), it tips about the inner tyres from rest (no snap / pop) and falls -> 'fell-off'
    Object.assign(car.controls, { steer: 1, lockF: true, lockR: true });   // lockers: with open diffs both near tyres over the rim spin and it hangs
    let zm = 0, berm = false, firstOff = -1, rel = -1, upMax = 0, roll0 = null, fell = null;
    phys.events.length = 0;
    run(phys, 7, () => {
      const s = car.getState(), vy = car.chassis.getLinearVelocity().y;
      zm = Math.max(zm, s.z); berm = berm || s.wheels.some(w => w.surface === 'berm');
      if (firstOff < 0 && s.offEdge) firstOff = phys.time;
      if (firstOff >= 0 && rel < 0) upMax = Math.max(upMax, vy);
      if (rel < 0 && car.offEdge) rel = phys.time;                  // chassis centre past the rim: ground contact released
      if (roll0 === null && Math.abs(s.roll) > 1e-6) roll0 = Math.abs(s.roll);
      for (const e of phys.events.splice(0)) if (e.type === 'fell-off' && !fell) fell = { t: phys.time, side: e.side };
    });
    check('held into the edge: climbs the berm and passes the rim (no clamp at TRAIL.half)', berm && zm > T.rim - h(car.getState()) && firstOff > 0,
      `z max ${n3(zm)} m (rim ${T.rim}), berm ${berm}, first tyre off at ${n2(firstOff)} s`);
    check('going over: no pop -- chassis never kicked upward while the tyres lose ground (vy < 1 m/s), roll starts from rest',
      upMax < 1 && roll0 !== null && roll0 < 0.01, `max vy ${n3(upMax)} m/s, first roll step ${n3((roll0 ?? 0) / D2R)}°, released at ${n2(rel)} s`);
    check('falls: fell-off event (right side) once the chassis is FALL_DEPTH under the trail', !!fell && fell.side === 'R' && car.getState().fell,
      fell ? `at ${n2(fell.t)} s, chassis y ${n2(car.getState().y)} m` : 'no event');
    car.controls.steer = 0; car.controls.throttle = 0;
    car.recover();
    run(phys, 2);
    const sr = car.getState();
    check('recover() after a fall: back on the trail, level, contacts restored', Math.abs(sr.z) <= T.half && !sr.fell && !sr.offEdge && sr.roll === 0 && sr.wheels.every(w => w.grounded),
      `z ${n3(sr.z)} m, y ${n2(sr.y)} m, grounded ${sr.wheels.filter(w => w.grounded).length}/4`);
  }
  // (b) split-mu by position: ice on the left half of a 10° climb, open diffs. Centred: left tyres on ice -> stuck.
  //     Moved over to the right (z = TRAIL.soft): all four tyres sample z > 0 (rock) -> climbs on open diffs.
  const climb = z => {
    const { phys, car } = make(slope(10, 'rock', { zones: [{ surface: 'ice', side: 'L' }] }), { ...onSlope(10, 30), z });
    car.controls.brake = 1;
    run(phys, 1.5);
    const x0 = car.getState().x;
    shiftTo(car, 'L+'); Object.assign(car.controls, { brake: 0, throttle: 1, fourWD: true, range: 'L+' });
    const dW = [];
    run(phys, 4, () => { const w = car.getState().wheels; dW.push(Math.abs(w[2].omega - w[3].omega)); });
    const s = car.getState();
    return { dx: s.x - x0, dW: mean(dW), surf: s.wheels.map(w => w.surface).join('/'), z: s.wheels.map(w => n2(w.z)).join('/') };
  };
  const mid = climb(0), right = climb(T.soft);
  check('centred: left tyres on ice, open diff spins them, no climb', mid.dx < 0.5 && mid.dW > 3 && /^ice\/rock\/ice\/rock$/.test(mid.surf),
    `${mid.surf} at z ${mid.z}, dx ${n2(mid.dx)} m, |wL-wR| ${n2(mid.dW)} rad/s`);
  check('moved right: every tyre on rock, open diffs climb', right.dx > 4 && right.dW < 1.0 && /^rock\/rock\/rock\/rock$/.test(right.surf),
    `${right.surf} at z ${right.z}, dx ${n2(right.dx)} m, |wL-wR| ${n2(right.dW)} rad/s`);
  // (c) angled log: yawed 20° the left front tyre meets the log well before the right front one
  {
    const { phys, car } = make(flat('rock', { logs: [{ x: 7, y: 0.25, r: 0.25 }] }), { x: 0, y: 0, z: -1.1 });
    run(phys, 1.6);
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 0.6, fourWD: true, range: 'L+', lockF: true, lockR: true, steer: 1 });
    let tL = -1, tR = -1, xs = null, maxDy = 0;
    run(phys, 6, i => {
      const s = car.getState(), hit = w => w.contacts.some(c => c.surface === 'wood');
      if (tL < 0 && hit(s.wheels[0])) { tL = i; xs = { yaw: s.yaw, dx: s.wheels[0].x - s.wheels[1].x }; }
      if (tR < 0 && hit(s.wheels[1])) tR = i;
      if (tL >= 0 && tR < 0) maxDy = Math.max(maxDy, s.wheels[0].y - s.wheels[1].y);
      if (tR >= 0 && i > tR + 30 * F60) return false;
    });
    check('angled log: front-left tyre climbs it first, front-right later', tL >= 0 && tR > tL + 6 && maxDy > 0.1,
      `FL hit at ${n2(tL * FIXED_DT)} s (yaw ${xs ? n2(xs.yaw / D2R) : '-'}°, FL ahead ${xs ? n3(xs.dx) : '-'} m), FR at ${n2(tR * FIXED_DT)} s, FL up to ${n3(maxDy)} m above FR`);
  }
  // (d) ruts per lane: tethered wheelspin on mud whose right half is firm rock -> deep left ruts, untouched right lanes + centre
  {
    const { phys, car } = make(flat('mud', { zones: [{ surface: 'rock', side: 'R' }] }));
    run(phys, 1);
    car.winch.attach({ x: -6, y: 0.9 });
    shiftTo(car, 'L+'); Object.assign(car.controls, { throttle: 1, fourWD: true, range: 'L+' });
    run(phys, 8);                          // 8 s: the L+ cap (15 km/h, was 30) halves the spin speed and the dig rate
    const s = car.getState(), at = (w, z) => phys.rutDepthAt(w.x, z);
    const L = [s.wheels[0], s.wheels[2]].map(w => at(w, w.z)), R = [s.wheels[1], s.wheels[3]].map(w => at(w, w.z));
    check('left (mud) lanes rut under the spinning left tyres', L.every(d => d > 0.15), L.map(n3).join('/'));
    check('right (rock) lanes and the centre hump stay untouched', R.every(d => d === 0) && at(s.wheels[0], 0) < 0.005,
      `R ${R.map(n3).join('/')} m, centre ${n3(at(s.wheels[0], 0))} m`);
    check('left tyres sink into their own ruts, right ones stay on top', s.wheels[0].y < s.wheels[1].y - 0.12 && s.wheels[2].y < s.wheels[3].y - 0.12,
      `FL ${n3(s.wheels[0].y)} vs FR ${n3(s.wheels[1].y)} m`);
  }
  // (e) partial-width boulder (rock log z0..z1 = left lane) and a tall left rock shelf (zone dy): walls you steer around
  {
    const BX = 9, rk = { x: BX, y: 0.9, r: 0.85, surface: 'rock', density: 2600, length: 1.6, embed: 0.1, z0: -3, z1: -0.45 };
    const lane = (z, ctl, secs = 14, level = flat('rock', { logs: [rk] })) => {
      const { phys, car } = make(level, { x: 0, y: 0, z });
      run(phys, 1.6);
      if (ctl.range) shiftTo(car, ctl.range);
      Object.assign(car.controls, ctl);
      let yMax = -9, edge = 9, low = 9, zIn = 9;
      run(phys, secs, () => {
        const s = car.getState();
        yMax = Math.max(yMax, s.y); low = Math.min(low, ...s.wheels.map(w => w.y));
        if (s.x > BX && s.x < 18) zIn = Math.min(zIn, s.z);
        for (const w of [s.wheels[0], s.wheels[2]]) if (Math.abs(w.x - BX) < rk.r + w.radius) edge = Math.min(edge, w.z - car.tyreWidth / 2);
        // turn in, then hold the line by steering the heading straight (released steering would keep the heading and drift on)
        if (car.controls.steerAt != null && s.x > car.controls.steerAt) car.controls.steer = s.z > -0.6 ? -1 : Math.max(-1, Math.min(1, -4 * s.yaw));
      });
      return { s: car.getState(), yMax, edge, low, zIn };
    };
    const crawlC = { throttle: 0.8, fourWD: true, lockF: true, lockR: true, range: 'L-' };   // ~5 km/h
    const straight = lane(0, crawlC), beside = lane(0.9, crawlC);
    check('boulder in the left lane: a centred crawl stalls against it', straight.s.x < BX - 0.5, `x ${n2(straight.s.x)} m (boulder at ${BX} m)`);
    check('steered right of it (z 0.9) the truck rolls past untouched', beside.s.x > BX + 6 && beside.edge > rk.z1, `x ${n2(beside.s.x)} m, left tyre edge >= ${n3(beside.edge)} m`);
    const bash = lane(0, { throttle: 1, fourWD: true, lockF: true, lockR: true }, 8);
    check('4H full gas: no wheelie up its flank (stopped, chassis not launched)', bash.s.x < BX + 0.5 && bash.yMax < 1.6, `x ${n2(bash.s.x)} m, chassis y max ${n3(bash.yMax)} m`);
    const wall = lane(0.9, { ...crawlC, steerAt: BX - 3 });
    check('steering into it alongside: it is a side wall, tyres never slide into its lane', wall.edge > rk.z1 - 0.02 && wall.s.x > BX + 4,
      `left tyre edge >= ${n3(wall.edge)} m (wall ${rk.z1}), x ${n2(wall.s.x)} m`);
    const shelf = lane(0.9, { ...crawlC, steerAt: 6 }, 18, flat('rock', { zones: [{ x0: 7, x1: 20, surface: 'rock', z1: -0.45, dy: 0.9 }] }));
    check('tall shelf (dy 0.9) beside the lane: steering into it holds z, no tyre falls through its collider; past it the truck turns in',
      shelf.zIn > 0.3 && shelf.low > 0.2 && shelf.s.x > 18 && shelf.s.z < 0, `z >= ${n3(shelf.zIn)} m alongside, lowest hub ${n3(shelf.low)} m, then z ${n3(shelf.s.z)} m at x ${n2(shelf.s.x)} m`);
  }
});

/** Run fn with the Part 2 terrain micro-noise off (suspension-response fixtures: the 1-3 cm bumps it adds are tested on their own). */
const quiet = fn => { const V = TUNING.variance || {}, a = V.noiseAmp; V.noiseAmp = 0; try { return fn(); } finally { V.noiseAmp = a; } };

// ---- Part 2 (1): two-lane terrain ---------------------------------------------------------------------------------
// ---- trail edge types (level `edges`): lip (default, no hold) | shoulder | barrier | cliff ---------------------------------------
test('trail edges: lip never holds (tyre climbs, stays put in neutral, rolls off); shoulder leans out; barrier holds; cliff is flat', ['edges', 'smoke'], check => {
  const D2R = Math.PI / 180, T = TRAIL, TR = TRAILMOD;
  const lvl = type => flat('rock', type ? { edges: [{ x0: -300, x1: 600, side: 'both', type }] } : {});
  const L = (car, ctl) => { shiftTo(car, 'L'); Object.assign(car.controls, { fourWD: true, range: 'L', ...ctl }); };
  const maxZ = car => Math.max(...car.getState().wheels.map(w => w.z));
  // (a) pure profile: lip = berm + ridge, barrier = the same, shoulder slopes down TUNING.edges.shoulderDeg to the rim, cliff flat
  const h = (type, z, x = 0) => TR.laneOffset(T, Object.assign([], { edges: TR.buildEdges([{ x0: -50, x1: 50, side: 'both', type }]) }), x, 0, z);
  const slope = Math.tan(TUNING.edges.shoulderDeg * D2R);
  check('edge profiles: lip = berm + ridge (barrier identical), shoulder slopes down outward, cliff is flat to the rim',
    Math.abs(h('lip', T.lipZ) - (T.bermH + T.lipH)) < 1e-9 && Math.abs(h('barrier', T.lipZ) - h('lip', T.lipZ)) < 1e-12 && Math.abs(h('cliff', T.lipZ)) < 1e-12
      && Math.abs(h('shoulder', T.rim) + slope * (T.rim - T.edge)) < 1e-9 && h('shoulder', 2.3) < -0.1 && Math.abs(h('shoulder', 1.5)) < 1e-12,
    `lip crest ${n3(h('lip', 2.65))}, shoulder at rim ${n3(h('shoulder', T.rim))} (${TUNING.edges.shoulderDeg}°, ${n2(T.rim - T.edge)} m wide), cliff ${n3(h('cliff', 2.65))}`);
  // (b) entries: x range, side, first match wins, blended in over `ramp` (no step); no entry = lip
  const E = TR.buildEdges([{ x0: 10, x1: 20, side: 'near', type: 'cliff' }, { x0: 0, x1: 30, side: 'both', type: 'shoulder' }, { x0: 5, x1: 4, type: 'cliff' }, { x0: 0, x1: 9, type: 'nope' }]);
  const ty = (x, z) => TR.edgeTypeAt(E, x, z);
  check('edges: side + x range select the type, first match wins, no entry = lip, bad entries dropped',
    E.length === 2 && ty(15, 2) === 'cliff' && ty(15, -2) === 'shoulder' && ty(25, 2) === 'shoulder' && ty(-5, 2) === 'lip' && ty(40, -2) === 'lip' && TR.edgeTypeAt(null, 0, 2) === 'lip',
    `15/+2 ${ty(15, 2)}, 15/-2 ${ty(15, -2)}, 25/+2 ${ty(25, 2)}, -5/+2 ${ty(-5, 2)}`);
  const ck = LX.checkEdges({ edges: [{ x0: 0, x1: 5, side: 'near', type: 'cliff' }, { x0: 3, x1: 1, type: 'lip' }, { x0: 0, x1: 5, side: 'up', type: 'zzz' }] });
  check('checkEdges validator: good entry ok, reversed x / bad side / bad type flagged', ck[0].ok && !ck[1].ok && !ck[2].ok && ck[2].why.length === 2, JSON.stringify(ck.map(c => c.why)));
  let step = 0; for (let x = -1; x < 2; x += 0.01) step = Math.max(step, Math.abs(TR.edgeOffset(T, TR.buildEdges([{ x0: 0, x1: 50, type: 'shoulder' }]), x + 0.01, 2.3) - TR.edgeOffset(T, TR.buildEdges([{ x0: 0, x1: 50, type: 'shoulder' }]), x, 2.3)));
  check('edge type changes blend in (no step in the lane at x0)', step < 0.01, `max step ${n3(step)} m per cm of x`);
  // (c) lip: 80 % steer into the edge in L is NOT held: the heading stays at its limit, the tyre goes up the berm + ridge and over, the truck
  //     falls (lockers in: with open diffs the hanging near tyres would spin and leave it hanging, its centre still over the trail)
  {
    const { phys, car } = make(lvl(null), { x: 0, y: 0, z: 0 });
    run(phys, 1); L(car, { throttle: 0.5, steer: 0.8, lockF: true, lockR: true });
    let tCross = -1, yawAtCross = 0, fell = false, minVz = 9, yMax = 0;
    run(phys, 9, () => {
      const s = car.getState(); fell = fell || s.fell;
      if (tCross < 0 && maxZ(car) > T.lipZ + 0.02) { tCross = phys.time; yawAtCross = s.yaw; }
      if (tCross < 0 && s.wheels.some(w => w.z > T.lipZ - 0.5)) minVz = Math.min(minVz, s.vz);
      yMax = Math.max(yMax, ...s.wheels.map(w => w.y));
    });
    check('lip: no hold -- a tyre crosses the crest at 80 % steer with the heading still at its limit, and the truck falls',
      tCross > 0 && yawAtCross > 19.9 * D2R && minVz > 0.2 && fell, `crossed at ${n2(tCross)} s, yaw ${n2(yawAtCross / D2R)}°, slowest lateral speed near the crest ${n2(minVz)} m/s, fell ${fell}`);
  }
  // (d) lip: a tyre that has climbed the face stays there when the drive lets go: in L the engine brake holds it; in NEUTRAL nothing
  //     drives it either (the berm + lip profile is lateral, sampled at the hub z: its side slope is no fore-aft ramp)
  for (const free of [false, true]) {
    const { phys, car } = make(lvl(null), { x: 0, y: 0, z: 0.5 });
    run(phys, 1); L(car, { throttle: 0.06, steer: 1 });
    run(phys, 10, () => car.getState().wheels[1].z < 2.0);
    const q = () => { const s = car.getState(); return { x: s.x, z: s.z, fy: s.wheels[1].y, ly: s.wheels[0].y, fz: s.wheels[1].z }; };
    Object.assign(car.controls, { throttle: 0, steer: 0, brake: 1 }); run(phys, 0.5);   // stop it (off the gas every gear idle-creeps)
    const up = q(); car.controls.brake = 0; if (free) { car.controls.fourWD = false; car.controls.gate = 'N'; }
    run(phys, 3);
    const end = q();
    if (!free) check('lip: throttle released in L, the engine brake holds the tyre on the face', up.x - end.x < 0.3, `x ${n2(up.x)} -> ${n2(end.x)}`);
    else check('lip: the tyre climbed the face (hub above its far-side partner) and stays there in neutral (no self-driving: < 5 cm)',
      up.fy - up.ly > 0.05 && Math.abs(up.x - end.x) < 0.05 && Math.abs(end.z - up.z) < 0.05, `up: hub +${n2(up.fy - up.ly)} m, x ${n2(up.x)} z ${n2(up.z)}; end: x ${n2(end.x)} z ${n2(end.z)}`);
  }
  // (e) barrier: the old hold -- the outer tyre edge never crosses the crest however long steering is held, no fall; only on its own side
  for (const [side, steer] of [['both', 1], ['near', 1], ['near', -1]]) {
    const E2 = { edges: [{ x0: -300, x1: 600, side, type: 'barrier' }] };
    const { phys, car } = make(flat('rock', E2), { x: 0, y: 0, z: 0 });
    run(phys, 1); L(car, { throttle: 0.5, steer });
    let wz = 0, wzMin = 0; run(phys, 7, () => { for (const w of car.getState().wheels) { wz = Math.max(wz, w.z); wzMin = Math.min(wzMin, w.z); } });
    const s = car.getState(), held = steer > 0 || side === 'both';
    check(`barrier (${side} side) steered ${steer > 0 ? 'near' : 'far'} full lock for 7 s: ${held ? 'held at the crest, no fall' : 'far side is a plain lip: goes over'}`,
      held ? wz <= T.lipZ + 1e-6 && !s.offEdge && !s.fell : wzMin < -T.lipZ - 0.02, `max z ${n3(wz)}, min z ${n3(wzMin)}, crest ${T.lipZ}, fell ${s.fell}`);
  }
  // (f) shoulder: the ground drops away outward, so the body leans out (+ roll = near side down) where a lip leans it in; held on, it goes over
  {
    const lean = type => { const { phys, car } = make(lvl(type), { x: 0, y: 0 }); car.z = 1.45; car._lateralSync(); run(phys, 4);   // (spawn z is clamped to the trail half-width)
      const s = car.getState(); return { r: s.bodyRoll, y: Math.max(...s.wheels.map(w => w.y)) }; };
    const sh = lean('shoulder'), lp = lean(null);
    check('shoulder: truck parked with its near tyres on the slope leans OUT (body roll > 0.03), a lip leans it IN', sh.r > 0.03 && lp.r < 0 && sh.r - lp.r > 0.06,
      `shoulder roll ${n3(sh.r)} rad, lip ${n3(lp.r)} rad`);
    const { phys, car } = make(lvl('shoulder'), { x: 0, y: 0, z: 0 });
    run(phys, 1); L(car, { throttle: 0.5, steer: 0.8 });
    let rMax = 0, fell = false, upMax = 0, y0 = car.getState().wheels[1].y; run(phys, 8, () => { const s = car.getState(); rMax = Math.max(rMax, s.bodyRoll); fell = fell || s.fell; upMax = Math.max(upMax, s.wheels[1].y - y0); });
    check('shoulder: driven on, it leans out, the outer tyre never climbs anything, and the truck goes over the rim', rMax > 0.12 && upMax < 0.06 && fell, `max lean ${n3(rMax)} rad, outer hub rise ${n3(upMax)} m, fell ${fell}`);
  }
  // (g) cliff: no berm, no ridge -- the outer hub never rises before the drop
  {
    const rise = type => { const { phys, car } = make(lvl(type), { x: 0, y: 0, z: 0 }); run(phys, 1); L(car, { throttle: 0.5, steer: 0.8, lockF: true, lockR: true });   /* lockers: open diffs hang over the drop */ const y0 = car.getState().wheels[1].y; let up = 0, fell = false; run(phys, 8, () => { const s = car.getState(); fell = fell || s.fell; if (!s.offEdge) up = Math.max(up, s.wheels[1].y - y0); }); return { up, fell }; };
    const cl = rise('cliff'), lp = rise(null);
    check('cliff: the outer tyre rolls straight to the drop (no climb) and falls; a lip makes it climb first', cl.fell && cl.up < 0.05 && lp.up > cl.up + 0.15, `cliff rise ${n3(cl.up)} m, lip rise ${n3(lp.up)} m, cliff fell ${cl.fell}`);
  }
});
// ---- edge hang vs tip-over: hanging tyres only droop; the truck tips only with its centre of mass past the rim -----------------
test('edge hang: one tyre hanging parked 10 s stays put (braked + neutral); two of a side hanging reverse back without sinking into the rim; centre past the rim falls smoothly', ['edges', 'full'], check => {
  const T = TRAIL, TR = TRAILMOD, ids = Object.keys(VEHICLES).sort(), dt = FIXED_DT;
  const dmg = s => s.hardcore.body + s.hardcore.shock.reduce((a, b) => a + b, 0);
  /** Park the truck with its yaw so the given tyre (wheel index) sits `dz` past the rim (edge: its load-bearing tread edge, |z| −
   *  (width/2 − treadIn), which decides whether it rests on the rim; else its centre); the others stay on the trail. */
  const park = (id, yaw, wi, dz, edge = false) => {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, VEHICLES[id]);
    const q = car.wheels[wi];
    car.yaw = yaw; car.z = T.rim + dz + (edge ? car._hwT() : 0) - (q.lx * Math.sin(yaw) + q.lz * Math.cos(yaw)); car._lateralSync(); car._edgeSync();
    car.controls.brake = 1;
    return { phys, car };
  };
  const nearF = 1, nearR = 3;                                        // wheel order: front far, front near, rear far, rear near
  // (a) one tyre hanging (front near, its load-bearing tread 0.2 m past the rim, the other three on the trail), parked 10 s: no tip,
  //     no damage, no jitter
  {
    const rows = ids.map(id => {
      const { phys, car } = park(id, 0.3, nearF, 0.2, true);
      let z0 = null, tip = false, rollV = 0, bodyV = 0, hangTouch = 0, fell = false;
      run(phys, 10, i => {
        const s = car.getState();
        tip = tip || s.tipping || s.falling; fell = fell || s.fell;
        if (i * dt > 1) {                                            // (after the first second: it settles onto its springs)
          if (z0 === null) z0 = s.z; rollV = Math.max(rollV, Math.abs(car.rollV)); bodyV = Math.max(bodyV, Math.abs(s.bodyRollV)); if (s.wheels[nearF].grounded) hangTouch++; }
      });
      const s = car.getState();
      return { id, ok: !tip && !fell && dmg(s) === 0 && rollV === 0 && bodyV < 0.05 && hangTouch === 0 && Math.abs(s.z - z0) < 0.01,
        d: `${id}: tip ${tip}, dmg ${n3(dmg(s))}, body roll rate ${n3(bodyV)} rad/s, hanging tyre contact steps ${hangTouch}, z drift after settling ${n3(s.z - z0)} m` };
    });
    check('(a) one tyre hanging, parked 10 s: no tip / fall, no damage, the hanging tyre just droops (no contact), roll rate ~0, z stays (every truck)',
      rows.every(r => r.ok), rows.filter(r => !r.ok).map(r => r.d).join('; ') || rows.map(r => r.d).slice(0, 2).join('; '));
  }
  // (a2) one tyre hanging (front near heading out / rear near heading in, load-bearing tread 0.2 m past the rim), gearbox in NEUTRAL,
  //      brake off, 10 s: nothing but gravity + tyre contact acts, the centre is over the trail -> it doesn't move, no damage
  {
    const rows = [];
    for (const [wi, yaw] of [[nearF, 0.3], [nearR, -0.3]]) for (const id of ids) {
      const { phys, car } = park(id, yaw, wi, 0.2, true);
      run(phys, 1);
      car.controls.brake = 0; car.controls.gate = 'N';
      const s0 = car.getState(), x0 = s0.x, z0 = s0.z, yaw0 = s0.yaw;
      let tip = false, vMax = 0, x1 = null, z1 = null;              // x1 / z1: 0.5 s after the release (the springs' one release settle)
      run(phys, 10, i => { const s = car.getState(); tip = tip || s.tipping || s.falling || s.fell; vMax = Math.max(vMax, Math.abs(s.vx));
        if (x1 === null && i * dt >= 0.5) { x1 = s.x; z1 = s.z; } });
      const s = car.getState(), dx = s.x - x0, dz = s.z - z0, cx = s.x - x1, cz = s.z - z1;
      rows.push({ ok: !tip && car.gearKey() === 'N' && Math.abs(cx) < 0.01 && Math.abs(cz) < 0.01 && Math.abs(dx) < 0.02 && Math.abs(dz) < 0.02
          && Math.abs(s.yaw - yaw0) < 1e-3 && dmg(s) === 0,
        d: `${id} ${wi === nearF ? 'front' : 'rear'}: release settle x ${n3(x1 - x0)} m, then moved x ${n3(cx)} z ${n3(cz)} m (total ${n3(dx)} / ${n3(dz)}, peak ${n3(vMax)} m/s), gear ${car.gearKey()}, tip ${tip}, dmg ${n3(dmg(s))}` });
    }
    check('(a2) one tyre hanging (front or rear), NEUTRAL, brake off, 10 s: no creep (< 1 cm after a 0.5 s release settle, < 2 cm total), no damage (every truck)',
      rows.every(r => r.ok), rows.filter(r => !r.ok).map(r => r.d).join('; ') || rows.map(r => r.d).slice(0, 2).join('; '));
  }
  // (b) both near tyres hanging (0.1 m past the rim, heading 0.15 rad out), centre of mass over the trail: it rests (no tip, no
  //     damage), then reverses (4WD L, lockers) back onto the trail -- the rim lifts the hanging tyres back up
  {
    const rows = ids.map(id => {
      const { phys, car } = park(id, 0.15, nearR, 0.1);
      const hung = car.wheels[nearF].z > T.rim && car.wheels[nearR].z > T.rim && car.z < T.rim;
      let tip = false;
      run(phys, 3, () => { tip = tip || car.getState().tipping; });
      const d0 = dmg(car.getState());
      car.controls.brake = 0; shiftTo(car, 'L');
      Object.assign(car.controls, { fourWD: true, lockF: true, lockR: true, range: 'L', reverse: true, throttle: 0.4 });
      run(phys, 8, () => { tip = tip || car.getState().tipping; });
      const s = car.getState(), on = s.wheels.every(w => Math.abs(w.z) < T.rim - 0.3 && w.grounded);
      return { id, ok: hung && !tip && !s.fell && d0 === 0 && on, d: `${id}: hung ${hung}, tip ${tip}, dmg parked ${n3(d0)}, end z ${n2(s.z)} m, all tyres on ${on}` };
    });
    check('(b) two near tyres hanging, centre over the trail: rests without tipping or damage, then reverses back onto the trail (every truck)',
      rows.every(r => r.ok), rows.filter(r => !r.ok).map(r => r.d).join('; ') || rows.map(r => r.d).slice(0, 2).join('; '));
  }
  // (b2) both near tyres truly hanging (load-bearing treads past the rim, heading 0.15 rad out), reversed back (R, 4WD, lockers): a
  //      returning tyre meets the rim face as geometry (climbs it or is stopped), never passes through it -- its bottom never sinks
  //      more than 2 cm into the ground under it (rim top / lip under the tread, drop by the load-bearing edge), beyond its own
  //      soft-tyre deflection (contact force / kt, at most tMax)
  {
    const rows = ids.map(id => {
      const { phys, car } = park(id, 0.15, nearR, 0.1, true);
      const hwT = car._hwT(), hung = car.wheels[nearF].hang && car.wheels[nearR].hang;
      run(phys, 3);
      car.controls.brake = 0;
      Object.assign(car.controls, { fourWD: true, lockF: true, lockR: true, gate: 'R', throttle: 0.4 });
      let pen = 0, at = '';
      run(phys, 6, i => {
        const s = car.getState();
        for (let k = 0; k < 4; k++) {
          const o = s.wheels[k], z = o.z, info = car.axleInfo[o.axle];
          const g = TR.edgeEnv(T, null, o.x, z, z, car.tyreWidth / 2, Math.min(T.treadIn, car.tyreWidth / 2), 0, undefined, car._sideH()) + (Math.abs(z) < T.edge ? TR.microNoise(o.x, z) : 0);   // ground under the rounded tread (envelope)
          let F = 0; for (const c of o.contacts) F += c.force;
          const p = g - (o.y - o.radius) - Math.min(info.tMax, F / info.kt);
          if (p > pen) { pen = p; at = `tyre ${k} at z ${n3(z)}, t ${n2(i * dt)} s`; }
        }
      });
      const s = car.getState(), back = s.wheels.every(w => Math.abs(w.z) < T.rim - 0.3 && w.grounded);
      return { id, ok: hung && pen <= 0.02 && !s.tipping && !s.fell, d: `${id}: hung ${hung}, max sink ${n3(pen)} m${at ? ` (${at})` : ''}, ${back ? 'back on the trail' : `stopped by the rim face (z ${n2(s.z)})`}` };
    });
    check('(b2) two near tyres truly hanging, reversed back: no tyre sinks into the rim face / ground under it (<= 2 cm beyond its soft-tyre deflection) (every truck)',
      rows.every(r => r.ok), rows.map(r => r.d).join('; '));
  }
  // (c) driven (4WD L, lockers, 80 % steer) until the centre is past the rim: tips from rest, falls; the hand-over from the lane
  //     physics to the free fall is smooth -- drawn height (y + rollDy), z and drawn roll (edge + body) change rate without a step
  for (const sd of [1, -1]) {
    const rows = ['crawler01', 'crawler03'].map(id => {
      const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, VEHICLES[id]);
      run(phys, 1); shiftTo(car, 'L');
      Object.assign(car.controls, { fourWD: true, lockF: true, lockR: true, range: 'L', throttle: 0.3, steer: 0.8 * sd });
      const H = []; let t0 = -1, tFall = -1, zTip = 0, r0 = null;
      run(phys, 10, i => {
        const s = car.getState();
        if (t0 < 0 && s.tipping) { t0 = i; zTip = s.z; }
        if (t0 >= 0 && r0 === null && s.roll) r0 = Math.abs(s.roll);
        if (tFall < 0 && s.falling) tFall = i;
        if (t0 >= 0) H.push([s.y + s.rollDy, s.z, s.roll + s.bodyRoll]);
        return !(s.fell && i > tFall + 30);
      });
      const acc = k => { let m = 0; for (let i = 2; i < H.length; i++) m = Math.max(m, Math.abs(H[i][k] - 2 * H[i - 1][k] + H[i - 2][k]) / dt / dt); return m; };
      const aY = acc(0), aZ = acc(1), aR = acc(2), s = car.getState();
      return { id, ok: t0 > 0 && sd * zTip > T.rim && s.fell && r0 < 0.01 && aY < 40 && aZ < 40 && aR < 40,
        d: `${id}: tip at z ${n3(zTip)} (rim ${T.rim}), first roll step ${n3(r0 ?? 0)} rad, fell ${s.fell}; max accel y ${n2(aY)} m/s², z ${n2(aZ)} m/s², roll ${n2(aR)} rad/s²` };
    });
    check(`(c) ${sd > 0 ? 'near' : 'far'} side: tips only once the centre is past the rim, from rest, falls; tip -> fall hand-over without snap (accel < 40)`,
      rows.every(r => r.ok), rows.map(r => r.d).join('; '));
  }
});
// ---- edge contact: the tyre / body cross-section rides the envelope of the trail cross-profile (trail.js edgeEnv) ---------------
test('edge contact: rounded tyre crosses the lip out and back without a height step (<= 1 cm per sub-step), rolls off the lip face when released, body underside never sinks > 2 cm into the edge', ['edges', 'full'], check => {
  const T = TRAIL, TR = TRAILMOD, ids = Object.keys(VEHICLES).sort();
  const flatRock = () => ({ ground: [{ surface: 'rock', points: [[-200, 0], [400, 0]] }] });
  const park = (id, yaw, wi, dz, edge = false) => {                // as 'edge hang': wheel wi `dz` past the rim (edge: its load-bearing tread edge)
    const { phys, car } = make(flatRock(), { x: 0, y: 0 }, VEHICLES[id]);
    const q = car.wheels[wi];
    car.yaw = yaw; car.z = T.rim + dz + (edge ? car._hwT() : 0) - (q.lx * Math.sin(yaw) + q.lz * Math.cos(yaw)); car._lateralSync(); car._edgeSync();
    car.controls.brake = 1;
    return { phys, car };
  };
  const drive = (car, ctl) => { shiftTo(car, 'L'); Object.assign(car.controls, { brake: 0, fourWD: true, lockF: true, lockR: true, range: 'L', ...ctl }); };
  // (a) pure profile: the envelope under every truck's tyre section is continuous across berm, lip and rim corner (< 1 cm per mm of
  //     z while the section still overlaps the trail top; the old rim drop under the tread edge was 4 cm per mm), flat on the crest
  {
    const rows = ids.map(id => {
      const { car } = make(flatRock(), { x: 0, y: 0 }, VEHICLES[id]);
      const hw = car.tyreWidth / 2, rs = Math.min(T.treadIn, hw), rv = car._sideH(), E = z => TR.edgeEnv(T, null, 0, z, z, hw, rs, 0, undefined, rv);
      let mx = 0, prev = E(1.5);
      for (let z = 1.501; z - hw < T.rim; z += 0.001) { const e = E(z); mx = Math.max(mx, Math.abs(e - prev)); prev = e; }
      return { id, mx, crest: E(T.lipZ) };
    });
    check('(a) profile envelope under each tyre section: no step (< 1 cm per mm of z) up to leaving the rim corner, rests on the crest',
      rows.every(r => r.mx < 0.01 && Math.abs(r.crest - (T.bermH + T.lipH)) < 1e-9), rows.map(r => `${r.id} ${n3(r.mx * 1000)} mm/mm`).join(', '));
  }
  // (b) driven across: per sub-step, while a near tyre touches its lane over the lip / rim zone, the hub (the drawn tyre) never moves
  //     more than 1 cm and the collider never rises more than 1 cm into it (above its old height or the tyre bottom, at a fixed x: a pop;
  //     rolling up a face in x is contact);
  //     out = steered over the lip and off the rim corner,
  //     back = both near tyres hanging (heading 0.15 rad out), reversed back onto the trail (the corner is climbed, never popped up)
  const laneH = (lane, x) => {
    for (const c of lane.chains) {
      if (!c) continue;
      const X = c.x, n = X.length; if (x < X[0] || x > X[n - 1]) continue;
      let i = 0, j = n - 1; while (j - i > 1) { const m = (i + j) >> 1; if (X[m] <= x) i = m; else j = m; }
      const V = c.shape.m_vertices; return V[i].y + (V[j].y - V[i].y) * (x - X[i]) / (X[j] - X[i]);
    }
    return NaN;
  };
  const watch = car => {                                             // per-sub-step probe on the near tyres (wheels 1, 3)
    const W = [1, 3].map(k => car.wheels[k]), R = car.cfg.wheels.radius, last = [null, null], m = { hub: 0, rise: 0, n: 0, at: '' };
    const sub = car._subStep.bind(car);
    car._subStep = (h, k) => {
      W.forEach((w, j) => {
        const P = w.body.getPosition(), L = laneH(w.lane, P.x);
        const on = !car.tip && !car.falling && Math.abs(w.z) + car.tyreWidth / 2 > T.lipZ - T.lipW && P.y - R <= L + 0.005;
        const q = last[j];
        if (on && q) { const d = Math.abs(P.y - q.y); m.n++; if (d > m.hub) { m.hub = d; m.at = `z ${n3(w.z)}`; } m.rise = Math.max(m.rise, laneH(w.lane, q.x) - Math.max(q.L, q.y - R)); }
        last[j] = on ? { y: P.y, L, x: P.x } : null;
      });
      return sub(h, k);
    };
    return m;
  };
  for (const dir of ['out', 'back']) {
    const rows = ids.map(id => {
      let phys, car, m;
      if (dir === 'out') {
        ({ phys, car } = make(flatRock(), { x: 0, y: 0 }, VEHICLES[id]));
        car.z = 1.2; car._lateralSync(); run(phys, 1); drive(car, { throttle: 0.3, steer: 0.5 });
        m = watch(car); run(phys, 10, () => !car.tip);
      } else {
        ({ phys, car } = park(id, 0.15, 3, 0.1)); run(phys, 2); drive(car, { reverse: true, throttle: 0.4 });
        m = watch(car); run(phys, 8);   // the rim guard lets the corner be climbed only rimPen per step
      }
      const s = car.getState(), ok = m.n > 100 && m.hub <= 0.01 && m.rise <= 0.01 && (dir === 'out' ? car.tip : s.wheels.every(w => Math.abs(w.z) < T.rim - 0.3 && w.grounded));
      return { ok, d: `${id}: hub ${n2(m.hub * 100)} cm (${m.at}), ground rise ${n2(m.rise * 100)} cm, ${m.n} sub-steps${dir === 'back' ? `, end z ${n2(s.z)}` : ''}` };
    });
    check(`(b) ${dir === 'out' ? 'driven out over the lip and off the rim corner (until the tip)' : 'two near tyres hanging, reversed back onto the trail'}: hub step <= 1 cm per sub-step while touching, ground never rises > 1 cm into it (every truck)`,
      rows.every(r => r.ok), rows.map(r => r.d).join('; '));
  }
  // (c) released in NEUTRAL with the near tyres touching the lip on its steep face (touching point between crest and rim / foot and
  //     crest, picked from the envelope): gravity rolls them off -- outer face: over the rim corner, they hang (no tip); inner face: back
  //     down onto the berm, where its slope (< TUNING.edges.sideMu) holds the truck
  for (const side of ['outer', 'inner']) {
    const rows = ids.map(id => {
      const { phys, car } = make(flatRock(), { x: 0, y: 0 }, VEHICLES[id]);
      const hw = car.tyreWidth / 2, rs = Math.min(T.treadIn, hw), rv = car._sideH(), A = { u: 0 };
      const lo = side === 'outer' ? T.lipZ + 0.02 : T.lipZ - T.lipW + 0.02, hi = side === 'outer' ? T.rim - 0.02 : T.lipZ - 0.02;
      const sl = z => TR.edgeEnvSlope(T, null, 0, z, hw, rs, rv);
      let zt = 0, best = 0;
      for (let z = lo - hw; z <= hi + hw; z += 0.002) { TR.edgeEnv(T, null, 0, z, z, hw, rs, 0, A, rv); const c = z + A.u; if (c < lo || c > hi) continue; const s = sl(z); if (side === 'outer' ? s < best : s > best) { best = s; zt = z; } }
      car.z = zt - car.halfTrack; car._lateralSync(); car._edgeSync(); car.controls.gate = 'N';
      const z0 = car.wheels[1].z; let tip = false;
      run(phys, 4, () => { tip = tip || !!car.tip || !!car.falling; });
      const w = car.wheels[1], dz = w.z - z0, s1 = sl(w.z);
      const ok = Math.abs(best) > TUNING.edges.sideMu && !tip && car.gearKey() === 'N' && (side === 'outer' ? dz > 0.1 && w.hang : dz < -0.05 && Math.abs(s1) < TUNING.edges.sideMu);
      return { ok, d: `${id}: tyre at z ${n3(z0)} (slope ${n2(best)}) -> ${n3(w.z)} (slope ${n2(s1)})${w.hang ? ' hanging' : ''}${tip ? ' TIPPED' : ''}` };
    });
    check(`(c) near tyres released in neutral on the lip's ${side} face roll off it (${side === 'outer' ? 'over the rim corner, hanging, no tip' : 'down onto the berm and stop'}) (every truck)`,
      rows.every(r => r.ok), rows.map(r => r.d).join('; '));
  }
  // (d) body underside (chassis polygons, rolled with the body roll, across the drawn body width ±bodyW) vs the trail cross-profile
  //     (berm + lip + drop): never more than 2 cm below it in edge-hang, reverse-back and recover runs; the belly does rest on the edge
  const bodyPen = car => {
    const P = car.phys, A = car.chassis, xf = A.getTransform(), bl = car.belly, bw = bl.bodyW, sr = Math.sin(car.sRoll), th = Math.tan(car.yaw);
    const polys = []; let x0 = Infinity, x1 = -Infinity;
    for (let fx = A.getFixtureList(); fx; fx = fx.getNext()) polys.push(fx.getShape().m_vertices.map(v => {
      const q = { x: xf.p.x + xf.q.c * v.x - xf.q.s * v.y, y: xf.p.y + xf.q.s * v.x + xf.q.c * v.y }; x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); return q; }));
    let pen = -Infinity;
    for (let x = x0 + 0.01; x < x1; x += 0.05) {
      let yl = Infinity;
      for (const V of polys) for (let i = 0; i < V.length; i++) { const a = V[i], b = V[(i + 1) % V.length]; if ((a.x - x) * (b.x - x) <= 0 && a.x !== b.x) yl = Math.min(yl, a.y + (b.y - a.y) * (x - a.x) / (b.x - a.x)); }
      if (!Number.isFinite(yl)) continue;
      const g = P.groundAt(x), zq = car.z + Math.max(-bl.r, Math.min(bl.r, x - bl.x)) * th;
      for (let u = -bw; u <= bw + 1e-9; u += bw / 20) pen = Math.max(pen, g + TR.laneOffset(T, P.dyZones, x, g, zq + u) - TR.edgeDrop(T, Math.abs(zq + u)) - (yl - u * sr));
    }
    return pen;
  };
  {
    const rows = ids.map(id => {
      let pen = -Infinity, belly = 0;
      const probe = (car, phys, secs) => run(phys, secs, () => { if (car.tip || car.falling) return; pen = Math.max(pen, bodyPen(car)); if (car.chassis.getUserData().contacts.some(c => c.lane === car.belly && c.impulse > 0)) belly++; });
      { const { phys, car } = park(id, 0.3, 1, 0.2, true); probe(car, phys, 3); }
      { const { phys, car } = park(id, 0.15, 3, 0.1); probe(car, phys, 3); drive(car, { reverse: true, throttle: 0.4 }); probe(car, phys, 5); }
      { const { phys, car } = park(id, 0.15, 3, 0.1, true); probe(car, phys, 3); car.recover(); probe(car, phys, 2); }
      return { ok: pen <= 0.02, belly, d: `${id}: deepest ${n2(pen * 100)} cm, belly contact ${belly} steps` };
    });
    check('(d) body underside never more than 2 cm into the edge profile: one tyre hanging, two hanging + reverse back, recover (every truck); it rests on the lip / rim',
      rows.every(r => r.ok) && rows.some(r => r.belly > 0), rows.map(r => r.d).join('; '));
  }
});
test('part 2 two-lane terrain: per-level laneOffset (near − far) tilts only where set; one-lane rock polygons; content spots subtle + tagged', ['level', 'smoke'], check => {
  const TT = TUNING.terrain, h = 0.1;
  const hubDy = lvl => { const { phys, car } = make(lvl); run(phys, 2); const s = car.getState();
    return { f: s.wheels[1].y - s.wheels[0].y, r: s.wheels[3].y - s.wheels[2].y, ht: car.halfTrack }; };
  const plain = quiet(() => hubDy(flat('rock'))), tilt = quiet(() => hubDy(flat('rock', { laneOffset: [[-50, h], [50, h]] }))), off = quiet(() => hubDy(flat('rock', { laneOffset: [[30, 0], [32, h], [40, h]] })));
  const want = h * tilt.ht / TT.laneZ;
  check('no laneOffset: near and far hubs level (existing levels unchanged)', Math.abs(plain.f) < 1e-3 && Math.abs(plain.r) < 1e-3, `front ${n3(plain.f)} rear ${n3(plain.r)} m`);
  check(`laneOffset ${h} m: near hubs sit ~${n3(want)} m above the far ones (both axles)`, Math.abs(tilt.f - want) < 0.03 && Math.abs(tilt.r - want) < 0.03, `front ${n3(tilt.f)} rear ${n3(tilt.r)} m`);
  check('laneOffset elsewhere on the level: none here', Math.abs(off.f) < 1e-3 && Math.abs(off.r) < 1e-3, `front ${n3(off.f)} m`);
  const poly = lane => { const { phys, car } = make(flat('rock', { polygons: [{ surface: 'rock', lane, points: [[5, 0], [5.4, 0.3], [7, 0.3], [7.4, 0]] }] }));
    shiftTo(car, 'L'); Object.assign(car.controls, { throttle: 0.6, range: 'L', fourWD: true, lockF: true, lockR: true });
    let far = 0, near = 0; run(phys, 8, () => { const s = car.getState(); far = Math.max(far, s.wheels[0].y - s.wheels[1].y); near = Math.max(near, s.wheels[1].y - s.wheels[0].y); });
    return { far, near, x: car.getState().x }; };
  const pf = poly('far'), pn = poly('near'), pb = poly('both');
  check('lane:"far" rock: far tyres ride over it, near ones pass beside it', pf.far > 0.2 && pf.near < 0.05 && pf.x > 8, `far up ${n3(pf.far)} near up ${n3(pf.near)} m, x ${n2(pf.x)}`);
  check('lane:"near" rock: the mirror', pn.near > 0.2 && pn.far < 0.05 && pn.x > 8, `near up ${n3(pn.near)} far up ${n3(pn.far)} m`);
  check('lane:"both" (default): both sides climb it together', pb.far < 0.05 && pb.near < 0.05 && pb.x > 8, `side diff ${n3(Math.max(pb.far, pb.near))} m`);
  for (const id of Object.keys(LEVELS_P2)) {
    const lv = LEVELS_P2[id], lo = lv.laneOffset || [];
    const hMax = Math.max(0, ...lo.map(p => Math.abs(p[1]))), tags = (lv.obstacles || []).filter(o => o.kind === 'off-camber');
    const tagged = lo.every(p => !p[1] || tags.some(o => Math.abs(o.x - p[0]) < 15));
    check(`${id}: cross height subtle (<= 0.15 m) and every spot tagged (obstacles kind off-camber)`, hMax <= 0.15 && tagged, `max ${n3(hMax)} m, ${tags.length} tag(s)`);
  }
});

// ---- Part 2 (2): corner springs + unsprung mass + tyre spring -------------------------------------------------------
const VEH_P2 = {};
for (const id of ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05']) VEH_P2[id] = await loadJSON(`../vehicles/${id}.json`);
test('part 2 corner springs: derived per truck; settles at 25-30 % sag without jitter within 1 s; ledge drop = droop, one clunk, one rebound; body roll', ['suspension', 'full'], check => {
  const SU = TUNING.suspension, { SUB_DT } = PHYS;
  for (const [id, cfg] of Object.entries(VEH_P2)) {
    const phys = new PhysicsWorld(flat('dirt')), car = new Vehicle(phys, cfg, { x: 0, y: 0 });   // engine off (spawn state)
    const I = car.axleInfo, c = cfg.chassis;
    const hzOk = I.every(a => a.hz <= SU.hz + 1e-9 && a.hz >= 0.75 * SU.hz), mu = I.every(a => Math.abs(a.mu - SU.unsprung * a.mC) < 1e-6);
    const kt = I.every(a => Math.abs(a.kt - SU.tireK * a.k0) < 1e-6), pre = I.every(a => a.F0 >= SU.minPreload * a.mC * 9.81 - 1);
    check(`${id}: corner rate from its own mass split (${I.map(a => a.hz.toFixed(2)).join('/')} Hz <= ${SU.hz}, >= -25 %), unsprung ${n2(SU.unsprung * 100)} % of the corner, tyre ${SU.tireK}x, preload >= ${SU.minPreload * 100} %`,
      (isM7(cfg) || (hzOk && mu && kt && pre)) && Math.abs(I[0].mC + I[1].mC - c.mass / 2) < 1e-6,   /* model 7: the block comes from the rig's identity (lint: no drift), not this recipe */ `corner ${I.map(a => a.mC.toFixed(0)).join('/')} kg, unsprung ${I.map(a => a.mu.toFixed(1)).join('/')} kg, F0 ${I.map(a => a.F0.toFixed(0)).join('/')} N`);
    run(phys, 1);
    let vy = 0, om = 0, sv = 0, p0 = Infinity, p1 = -Infinity, r0 = Infinity, r1 = -Infinity;
    run(phys, 1, () => { const s = car.getState(); vy = Math.max(vy, Math.abs(s.vy)); om = Math.max(om, Math.abs(s.omega)); for (const w of s.wheels) sv = Math.max(sv, Math.abs(w.susSpeed));
      p0 = Math.min(p0, s.angle); p1 = Math.max(p1, s.angle); r0 = Math.min(r0, s.bodyRoll); r1 = Math.max(r1, s.bodyRoll); });
    const sag = car.getState().wheels.map(w => w.compression);
    check(`${id}: at rest 25-30 % sag, no jitter after 1 s (body < 1 cm/s, shocks < 1 cm/s, pitch / roll still)`, sag.every(x => x >= 0.25 && x <= 0.3) && vy < 0.01 && om < 0.01 && sv < 0.01 && p1 - p0 < 1e-3 && r1 - r0 < 1e-3,
      `sag ${sag.map(x => n2(x * 100)).join(' ')} %, 1-2 s max |vy| ${n3(vy * 1000)} mm/s |w| ${n3(om * 1000)} mrad/s shock ${n3(sv * 1000)} mm/s`);
    // ledge drop (0.6 m, rolled off in L at its 10 km/h cap = the old half-gas speed): wheels droop to the strap with ONE clunk
    // each, the body lands, rebounds once and settles (faster launches off it fly and land harder: a second small bounce -- a jump)
    const lv = { ground: [{ surface: 'rock', points: [[-50, 0.6], [10, 0.6], [10.05, 0], [200, 0]] }] }, Vn = TUNING.variance || {}, na = Vn.noiseAmp; Vn.noiseAmp = 0;
    const { phys: p2, car: c2 } = make(lv, { x: 5, y: 0.6 }, cfg);
    shiftTo(c2, 'L'); Object.assign(c2.controls, { throttle: 1, range: 'L', fourWD: true });
    const on = [false, false, false, false], clunk = [0, 0, 0, 0], tr = []; let droop = 0;
    run(p2, 9, () => { const s = c2.getState(); tr.push([s.x, s.y]);
      for (let k = 0; k < 4; k++) { const f = -c2.wheels[k].droop.m_impulse / SUB_DT; if (!on[k] && f > 300) { on[k] = true; clunk[k]++; } else if (on[k] && f < 50) on[k] = false; }
      droop = Math.max(droop, s.wheels.filter(w => w.compression < 0.02).length); });
    Vn.noiseAmp = na;
    const i0 = tr.findIndex(t => t[0] > 10 - cfg.axles[1].mount[0] + 0.6), ys = tr.slice(i0).map(t => t[1]), ext = [];
    for (let i = 1; i < ys.length - 1; i++) if ((ys[i] - ys[i - 1]) * (ys[i + 1] - ys[i]) < 0) ext.push(ys[i]);
    const sw = []; for (let i = 1; i < ext.length; i++) sw.push(Math.abs(ext[i] - ext[i - 1]));
    check(`${id}: 0.6 m ledge drop -> droop to the strap, one clunk per wheel (no chatter), one rebound (not a sine wave)`,
      droop >= 2 && clunk.every(n => n <= 1) && clunk.reduce((a, b) => a + b, 0) >= 2 && sw.length >= 2 && sw[1] <= 0.35 * sw[0] && (sw[2] || 0) <= 0.12 * sw[0],
      `clunks ${clunk.join(',')}, heave swings ${sw.slice(0, 4).map(a => (a * 1000).toFixed(0)).join(' ')} mm`);
  }
  // body roll: on a cross slope the body leans with it (lane heights), loads stay near even (corner springs, not a rigid frame)
  const h = 0.12, { phys, car } = make(flat('rock', { laneOffset: [[-50, h], [50, h]] }));
  run(phys, 3);
  const s = car.getState(), slope = Math.atan2(h * car.halfTrack / TUNING.terrain.laneZ, 2 * car.halfTrack);
  const lo = s.wheels[0].load + s.wheels[2].load, hi = s.wheels[1].load + s.wheels[3].load;
  check('cross slope: the body rolls with the ground (near side up), loads stay within 25 % side to side', s.bodyRoll < 0 && Math.abs(-s.bodyRoll - slope) < 0.4 * slope && Math.abs(lo - hi) < 0.25 * (lo + hi) / 2,
    `roll ${n2(s.bodyRoll * 57.3)}° vs ground ${n2(slope * 57.3)}°, low side ${lo.toFixed(0)} N / high side ${hi.toFixed(0)} N`);
});

// ---- Part 2 (3): weight transfer + pitch --------------------------------------------------------------------------
test('part 2 weight transfer: drive reaction (0.35 x wheel torque) lifts the nose on launch (L- slow), L- lift-off dips it, steep H climbs unload the front', ['suspension', 'full'], check => {
  const W = TUNING.weight, D = 180 / Math.PI;
  const launch = (rg, rho = W.driveReaction, cfg = CFG_STOCK) => {
    const keep = W.driveReaction; W.driveReaction = rho;
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg); W.driveReaction = keep;
    car.controls.brake = 1; run(phys, 1.5); const a0 = car.getState().angle; car.controls.brake = 0;
    shiftTo(car, rg); Object.assign(car.controls, { throttle: 1, range: rg, fourWD: true });
    let pk = 0, tp = 0, i0 = 0; run(phys, 1, i => { const a = car.getState().angle - a0; if (a > pk) { pk = a; tp = (i + 1) / SPS; } });
    run(phys, 1); const as = car.getState().angle; car.controls.throttle = 0;   // steady at the gear's cap, then lift off
    let dip = 0; run(phys, 1.5, () => { dip = Math.min(dip, car.getState().angle - as); });
    return { pk: pk * D, tp, dip: -dip * D };
  };
  const lm = quiet(() => launch('L-')), l = quiet(() => launch('L')), h = quiet(() => launch('H')), lm0 = quiet(() => launch('L-', 0));
  check('launch: the nose lifts in L- and builds over its slow throttle ramp (peak >= 0.25 s), more than in H over the first second',
    lm.pk > 0.5 && lm.tp >= 0.25 && lm.pk > h.pk, `L- ${n2(lm.pk)}° @ ${n2(lm.tp)} s, L ${n2(l.pk)}° @ ${n2(l.tp)} s, H ${n2(h.pk)}° @ ${n2(h.tp)} s`);
  check('L- launch lift is visibly larger than L (>= 1.15x) and than H', lm.pk >= 1.15 * l.pk && lm.pk > 2 * h.pk, `L- ${n2(lm.pk)}°, L ${n2(l.pk)}°, H ${n2(h.pk)}°`);
  check('the drive reaction is part of it: driveReaction 0 lifts less', lm0.pk < lm.pk - 0.1, `L- ${n2(lm.pk)}° vs ${n2(lm0.pk)}° without the reaction`);
  check('lifting off in L- dips the nose (engine braking 0.25 g + its reaction), more than in L', lm.dip > 0.4 && lm.dip > l.dip, `L- ${n2(lm.dip)}°, L ${n2(l.dip)}°`);
  const px = lm.dip * TUNING.render.pitchGain / D * 1.2 * TUNING.render.PX_PER_M;   // on screen, 1.2 m from the pitch centre (nose / tail)
  check('L- throttle-release dip reads ~2-3 px on screen (render pitch gain applied, 1.2 m lever)', px >= 1.8 && px <= 4, `${n2(lm.dip)}° physics -> ${n2(px)} px`);
  // steep face (36°): parked on it the front already carries less than on flat; climbing it in H under full gas it carries less
  // than the same climb coasting (the drive reaction unloads it). Fast trucks only: the run-up must carry them up coasting too
  const A = 36 / D, t = Math.tan(A), x0 = 25, x1 = x0 + 5 / t, lv = { ground: [{ surface: 'rock', points: [[-50, 0], [x0, 0], [x1, 5], [x1 + 60, 5]] }] };
  for (const id of ['crawler03', 'crawler04']) {
    const cfg = VEH_P2[id], share = s => (s.wheels[0].load + s.wheels[1].load) / Math.max(1, s.wheels.reduce((a, w) => a + w.load, 0));
    const ps = new PhysicsWorld(lv), cs = new Vehicle(ps, cfg, { x: (x0 + x1) / 2, y: ((x0 + x1) / 2 - x0) * t, angle: A }); cs.controls.brake = 1; run(ps, 3);
    const pf = new PhysicsWorld(flat('rock')), cf = new Vehicle(pf, cfg, { x: 0, y: 0 }); run(pf, 2);
    const climb = coast => {
      const { phys, car } = make(lv, { x: 0, y: 0 }, cfg); shiftTo(car, 'H'); Object.assign(car.controls, { throttle: 1, range: 'H', fourWD: true });
      let n = 0, sum = 0; run(phys, 10, () => { const s = car.getState(); if (coast && s.wheels[0].x >= x0) car.controls.throttle = 0;
        if (s.wheels[2].x > x0 + 0.7 && s.wheels[0].x < x1 - 0.7 && s.wheels.reduce((a, w) => a + w.load, 0) > 500) { sum += share(s); n++; } });
      return n ? sum / n : NaN;
    };
    const gas = climb(false), co = climb(true), parked = share(cs.getState()), fl = share(cf.getState());
    check(`${id}: 36° face -- parked front share < flat; climbing in H under gas < coasting up it`, parked < fl - 0.1 && gas < co - 0.02,
      `flat ${n2(fl)}, parked ${n2(parked)}, H gas ${n2(gas)}, coasting ${n2(co)}`);
  }
});

// ---- Part 2 (4): slip / mud / rocks ---------------------------------------------------------------------------------
test('part 2 slip + mud: H digs ~8x L-, slow drag recovery; L- climbs a 0.85 R ledge without wheelspin; lifted wheel flares on an open diff, the locker crawls up', ['terrain', 'full'], check => {
  const DG = TUNING.dig;
  // (a) dig rate: held in place in a bog, 2 s of full gas
  const deep = r => {
    const { phys, car } = make(flat('mud')); run(phys, 0.5); shiftTo(car, r); Object.assign(car.controls, { range: r, throttle: 1, fourWD: true });
    if (r === 'H') for (const w of car.wheels) w.body.setAngularVelocity(-(20 / 3.6) / CFG.wheels.radius);   // rolls in with the tyres turning
    let d = 0, t15 = null; run(phys, 2, i => { car.chassis.setLinearVelocity({ x: 0, y: car.chassis.getLinearVelocity().y }); d = phys.maxRutDepth(); if (t15 == null && d >= 0.15) t15 = (i + 1) / SPS; });
    return { d, t15 };
  };
  const H = deep('H'), Lm = deep('L-'), ratio = H.d / Math.max(Lm.d, 1e-4);
  check('H digs a 0.15 m hole in under 2 s, ~8x the digging of L- (5-14x)', H.t15 != null && H.t15 < 2 && ratio >= 5 && ratio <= 14, `H ${n3(H.d)} m (0.15 m at ${H.t15 == null ? '-' : n2(H.t15)} s), L- ${n3(Lm.d)} m, ratio ${n2(ratio)}`);
  // (b) drag sink: follows the rut up, recovers slowly (TUNING.dig.recover) once the tread stops spinning
  {
    const { phys, car } = make(flat('mud')); run(phys, 0.5); shiftTo(car, 'H'); Object.assign(car.controls, { range: 'H', throttle: 1, fourWD: true });
    for (const w of car.wheels) w.body.setAngularVelocity(-(20 / 3.6) / CFG.wheels.radius);
    run(phys, 0.5, () => { car.chassis.setLinearVelocity({ x: 0, y: car.chassis.getLinearVelocity().y }); });
    car.controls.throttle = 0; run(phys, 0.5); shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.4, lockF: true, lockR: true });
    const w = car.wheels[2]; let lag = 0, out = null;
    run(phys, 6, i => { const d = phys.rutDepthAt(w.body.getPosition().x, w.z); lag = Math.max(lag, w.sink - d); if (out == null && d < 0.002 && w.sink < 0.002 && lag > 0) out = (i + 1) / SPS; });
    check('drag sink recovers slowly (lags the rut by > 1 cm leaving the hole), then clears', lag > 0.01 && out != null, `max lag ${n3(lag)} m, clear at ${out == null ? '-' : n2(out)} s (recover ${DG.recover} m/s)`);
  }
  for (const [id, cfg] of Object.entries(VEH_P2)) {
    // (c) L- (4WD + lockers) climbs a vertical rock ledge of 0.85 x its tyre radius without wheelspin; L cannot
    const R0 = cfg.wheels.radius, Hh = +(0.85 * R0).toFixed(2), fx = cfg.axles[0].mount[0] + R0;
    const ledge = rg => {
      const { phys, car } = make({ ground: [{ surface: 'rock', points: [[-50, 0], [8, 0], [8.02, Hh], [100, Hh]] }] }, { x: 8 - fx - 0.03, y: 0 }, cfg);
      run(phys, 1); shiftTo(car, rg);                                  // front tyres resting against the face (a crawler creeps up to it)                                  // settled on its springs first (the spawn drop is not a launch)
      Object.assign(car.controls, { range: rg, throttle: 1, fourWD: true, lockF: true, lockR: true });
      let spin = 0, n = 0, sum = 0; run(phys, 8, () => { for (const w of car.wheels) if (w.body.getUserData().contacts.length) { const s = Math.abs(w.tire.slip || 0); n++; sum += s; if (w.tire.loose && w.tire.bite < 0.95) spin++; } });   // spinning = broken loose and past the peak (bite under 95 % of the peak, TUNING.slip)
      return { up: car.getState().wheels[2].x > 8.3, spin: spin / Math.max(1, n), mean: sum / Math.max(1, n) };
    };
    const lm = ledge('L-'), l = ledge('L');
    check(`${id}: L- climbs a ${Hh} m ledge (0.85 R) with no wheelspin`, lm.up && lm.spin < 0.05 && lm.mean < 0.1,
      `L- up ${lm.up}, spinning ${n2(lm.spin * 100)} % of tyre-steps, mean patch slip ${n3(lm.mean)} m/s`);
    // L at full gas: report only. It was never a pure torque limit (the Fango already crawled it in L at 70 % gas; full gas only
    // stalled against the face at the old 16 km/h ceiling); with the 10 km/h L cap the Fango crawls it at full gas too
    check.report(`${id}: L at full gas on the same ledge`, `L up ${l.up}`);
    // (d) rear-right tyre hanging over a pit on an 8° rock climb, 2WD (rear driven): open diff = it flares to vCap and the truck
    //     can't climb; rear locker = the grounded tyre drives and it crawls up
    const sl = 8 * Math.PI / 180, t = Math.tan(sl), rx = cfg.axles[1].mount[0], cap = gearsFor(cfg.drivetrain).L.vCapKmh / 3.6;
    const pit = lock => {
      const lv = { ground: [{ surface: 'rock', points: [[-50, 0], [0, 0], [200, 200 * t]] }], zones: [{ x0: 5 + rx - 1, x1: 5 + rx + 1.2, side: 'R', surface: 'rock', dy: -1.4 }] };
      const { phys, car } = make(lv, { x: 5, y: 5 * t, angle: sl }, cfg);
      car.controls.brake = 1; run(phys, 1.5); car.controls.brake = 0; const hang = !car.getState().wheels[3].grounded;
      shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 1, fourWD: false, lockR: lock });
      let fl = 0; run(phys, 2, () => { const s = car.getState(); fl = Math.max(fl, Math.abs((s.wheels[3].omega - s.omega) * R0)); });
      run(phys, 4); return { hang, dx: car.getState().x - 5, fl };
    };
    const op = pit(false), lk = pit(true);
    check(`${id}: lifted wheel -- open diff flares it to vCap and stalls the climb; locked, it crawls up`, op.hang && op.dx < 0.3 && op.fl > 0.9 * cap && op.fl < 1.1 * cap && lk.dx > 5,
      `hanging ${op.hang}, open: dx ${n2(op.dx)} m, flare ${n2(op.fl)} m/s (vCap ${n2(cap)}); locked: dx ${n2(lk.dx)} m`);
  }
});

// ---- Part 2 (5): variance + impact events ---------------------------------------------------------------------------
test('part 2 variance + impacts: 1-3 cm micro-noise, ±5 % grip jitter, idle chassis still; bump / droop / rock impact events (no spam at rest)', ['suspension', 'full'], check => {
  const V = TUNING.variance;
  // (a) micro-noise on the tyre lanes: deterministic, ~1-3 cm, flat on average
  const { phys, car } = make(flat('rock')); run(phys, 0.1);
  const ln = car.wheels[0].lane, c = ln.chains[0], ys = c.shape.m_vertices.map(v => v.y).filter((y, i) => Math.abs(c.x[i]) < 150);
  const mx = Math.max(...ys.map(Math.abs)), sd = Math.sqrt(mean(ys.map(y => y * y)));
  const again = make(flat('rock')).car.wheels[0].lane.chains[0].shape.m_vertices.map(v => v.y).filter((y, i) => Math.abs(c.x[i]) < 150);
  check('lane micro-noise: peak <= 3 cm, rms 0.5-2 cm, bit-identical run to run', mx <= 0.03 && sd >= 0.005 && sd <= 0.02 && again.every((y, i) => y === ys[i]),
    `peak ${n3(mx * 100)} cm, rms ${n3(sd * 100)} cm over ${ys.length} vertices`);
  // (b) grip jitter: each tyre within ±muJitter of the base grip, wheels differ, varies with distance
  const g = []; shiftTo(car, 'L'); Object.assign(car.controls, { throttle: 0.6, range: 'L', fourWD: true });
  run(phys, 6, () => { for (const w of car.wheels) g.push(w.tire.grip / (CFG.wheels.grip ?? 1) - 1); });
  const gmax = Math.max(...g.map(Math.abs)), gsd = Math.sqrt(mean(g.map(x => x * x)));
  check(`grip jitter within ±${V.muJitter * 100} % and actually varies`, gmax <= V.muJitter + 1e-9 && gsd > 0.005, `max ${n3(gmax * 100)} %, rms ${n3(gsd * 100)} %`);
  // (c) no idle chassis shake (user 2026-11-29: ~30 Hz twitch at rest = jitter): idling at rest, body roll / y / pitch are flat (no oscillation, no frame-to-frame flip)
  const atRest = (on) => { const { phys: p, car: k } = make(flat('rock')); if (!on) k.hc.off = true; run(p, 2.5);
    const a = { r: [], y: [], p: [] }; run(p, 1.5, () => { const st = k.getState(); a.r.push(st.bodyRoll); a.y.push(st.y); a.p.push(st.angle); });
    const pp = x => Math.max(...x) - Math.min(...x); return { roll: pp(a.r) * 180 / Math.PI, y: pp(a.y) * 1000, pitch: pp(a.p) * 180 / Math.PI }; };
  const off = atRest(false), idle = atRest(true);
  check('idle at rest: chassis flat (roll < 0.01°, pitch < 0.02°, y < 1 mm p-p), same as engine off', idle.roll < 0.01 && idle.pitch < 0.02 && idle.y < 1 && off.roll < 0.01, `idle roll ${n3(idle.roll)}° pitch ${n3(idle.pitch)}° y ${n3(idle.y)} mm; off roll ${n3(off.roll)}°`);
  // (d) impact events
  const evs = (lv, sp, rg, thr, secs, cfg = CFG_STOCK) => {   // mechanism test: the stock gear table (a rig's range speeds change how the rear hops off a boulder)
    const { phys: p, car: k } = make(lv, sp, cfg); run(p, 1); p.events.length = 0;
    shiftTo(k, rg); Object.assign(k.controls, { throttle: thr, range: rg, fourWD: true, lockF: true, lockR: true });
    const out = []; run(p, secs, () => { for (const e of p.events.splice(0)) if (e.type === 'impact') out.push(e); }); return out;
  };
  const kind = (a, q) => a.filter(e => e.kind === q);
  const rest = evs(flat('rock'), { x: 0, y: 0 }, 'L', 0, 4);
  const jump = evs({ ground: [{ surface: 'dirt', points: [[-50, 1.6], [10, 1.6], [10.05, 0], [200, 0]] }] }, { x: 0, y: 1.6 }, 'H', 1, 6);
  const rocks = evs({ ground: [{ surface: 'dirt', points: [[-50, 0], [100, 0]] }], logs: [{ x: 6, y: 0.3, r: 0.3, surface: 'rock', density: 2600 }, { x: 11, y: 0.35, r: 0.35, surface: 'rock', density: 2600 }] }, { x: 0, y: 0 }, 'L', 1, 10);
  const shape = e => e.wheel >= 0 && e.wheel < 4 && typeof e.name === 'string' && e.speed > 0 && e.impulse >= 0;
  check('at rest: no impact events', rest.length === 0, `${rest.length}`);
  const bj = kind(jump, 'bump'), dj = kind(jump, 'droop');
  check(`jump landing: bump-stop impacts above ${V.bumpV} m/s, {wheel, speed, impulse}`, bj.length >= 2 && bj.every(e => e.speed > V.bumpV && e.impulse > 0 && shape(e)),
    bj.map(e => `${e.name} ${n2(e.speed)} m/s ${e.impulse.toFixed(0)} Ns`).join(', '));
  check('airborne: one droop clunk per wheel (no chatter)', dj.length >= 2 && dj.length <= 8 && [0, 1, 2, 3].every(w => dj.filter(e => e.wheel === w).length <= 2) && dj.every(shape),
    `${dj.length} droop events`);
  const rk = kind(rocks, 'rock');
  check(`boulders: rock-hit impacts above ${V.rockV} m/s with a per-wheel cooldown, droop not spamming`, rk.length >= 2 && rk.every(e => e.speed > V.rockV && shape(e)) && kind(rocks, 'droop').length <= 8,
    `${rk.length} rock, ${kind(rocks, 'droop').length} droop`);
});

// ---- tilt steering: gravity-vector roll (engine/tilt.js, pure; hud.js wires devicemotion / deviceorientation) ------
const { screenRoll, tiltSteer, TiltFilter, upFromEuler, tiltRoll, TILT } = await import('../engine/tilt.js');
test('tilt: gravity roll is screen-relative, recline-independent, either landscape side; filter + curve + iOS sign', ['ui', 'smoke'], check => {
  const D = Math.PI / 180;
  // device-frame reaction-to-gravity vector (m/s²) of a phone at screen angle a, rolled r (clockwise) in its plane, reclined p
  const dev = (r, p, a, g = 9.81) => {
    const sx = -Math.sin(r * D) * Math.cos(p * D), sy = Math.cos(r * D) * Math.cos(p * D), sz = Math.sin(p * D), c = Math.cos(a * D), s = Math.sin(a * D);
    return [g * (sx * c + sy * s), g * (-sx * s + sy * c), g * sz];
  };
  let worst = 0, centre = 0;
  for (const a of [90, 270]) for (const p of [0, 20, 45, 60, 65]) {
    for (const r of [-30, -15, -5, 5, 15, 30]) worst = Math.max(worst, Math.abs(screenRoll(...dev(r, p, a), a) - r));
    centre = Math.max(centre, Math.abs(screenRoll(...dev(0, p, a), a)));
  }
  check('roll exact for 0-65° recline on both landscape sides', worst < 0.01 && centre < 1e-9, `worst error ${worst.toExponential(1)}°, centre ${centre.toExponential(1)}°`);
  const flatEdge = screenRoll(-Math.sin(8 * D), 0, Math.cos(8 * D), 0);
  check('lying flat: tilting the edges reads the edge tilt (no atan2 blow-up)', Math.abs(flatEdge - 8) < 0.01, `${n3(flatEdge)}°`);
  const eu = Math.abs(tiltRoll(30, -12, 90) - screenRoll(...upFromEuler(30, -12), 90));
  check('deviceorientation fallback shares the pipeline', eu < 1e-9 && Number.isFinite(tiltRoll(90, 0, 0)), `diff ${eu}`);
  const st = [0, 2, TILT.dead, 3, 6, 12, 20, 25, 40].map(d => tiltSteer(d, 25));
  const mono = st.every((v, i) => !i || v >= st[i - 1]);
  check('deadzone + curve: 0 inside the deadzone, smooth start, monotonic, full lock at tiltMax, odd',
    st[2] === 0 && st[3] > 0 && st[3] < 0.01 && mono && st[7] === 1 && st[8] === 1 && tiltSteer(-12, 25) === -st[5],
    st.map(v => v.toFixed(3)).join(' '));
  const run2 = (sgn, jitterAmp = 0) => {                       // 2 s held at 15° then a 0.25 s turn to -20°, 60 Hz, seeded jitter
    const f = new TiltFilter(); let seed = 7, t = 0, rest = [], lag = null;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * jitterAmp;
    for (let i = 0; i < 180; i++, t += 1 / 60) {
      const r = i < 120 ? 15 : Math.max(-20, 15 - (i - 120) * 35 / 15);
      const v = dev(r, 40, 90).map(x => sgn * x + rnd());
      const out = f.push(...v, t, 90, true);
      if (i >= 90 && i < 120) rest.push(out);
      if (lag == null && i > 120 && out < -18) lag = (i - 135) / 60;
    }
    return { mean: mean(rest), sd: Math.sqrt(mean(rest.map(x => (x - mean(rest)) ** 2))), lag, inv: f.inv };
  };
  const an = run2(1), ios = run2(-1), noisy = run2(1, 0.6), raw = 0.6 / Math.sqrt(3) / 9.81 / Math.cos(40 * D) / D;
  check('Android sign kept, iOS (gravity, not its reaction) detected + flipped: same roll', an.inv === 1 && ios.inv === -1 && Math.abs(an.mean - 15) < 0.05 && Math.abs(ios.mean - 15) < 0.05,
    `android ${n3(an.mean)}°, ios ${n3(ios.mean)}°`);
  check('1€ filter: hand jitter (±0.6 m/s²) damped >= 2.5x at rest, a quick 35° turn lands within 0.15 s', noisy.sd < raw / 2.5 && Math.abs(noisy.mean - 15) < 1 && an.lag != null && an.lag < 0.15,
    `rest sd ${n3(noisy.sd)}° (raw ~${n3(raw)}°), turn lag ${an.lag == null ? '-' : n3(an.lag)} s`);
  const f2 = new TiltFilter(), r0 = f2.push(0, 0, 0, 0, 90), r1 = f2.push(NaN, 1, 1, 0.1, 90);
  check('bad samples (zero / NaN) are ignored', r0 === 0 && r1 === 0 && f2.v === null, `${r0} ${r1}`);
});

// ---- Part 3 (1): camera spring, impact event -> effect mapping + throttling ---------------------------------------------
const FX = await import('../engine/fx.js');
const HUD_M = await import('../engine/hud.js');
const OVERLAY2D = await import('../engine/overlay2d.js'), SPOTTER_M = await import('../engine/spotter.js');
const P3 = (() => {   // stub 2D canvas / DOM (no DOM in node) for the headless GL renderer tests
  const noop = () => {}, ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : (k === 'measureText' ? () => ({ width: 10 }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : /Gradient/.test(k) ? () => ({ addColorStop: noop }) : noop), set: (t, k, v) => { t[k] = v; return true; } });
  return { noop, ctx, cv: { getContext: () => ctx, width: 800, height: 400, style: {}, getBoundingClientRect: () => ({ width: 800, height: 400 }), addEventListener: noop } };
})();
if (isNode) Object.assign(globalThis, { window: globalThis, devicePixelRatio: 1, document: { createElement: () => ({ getContext: () => P3.ctx, width: 8, height: 8, style: {} }), documentElement: { clientWidth: 800 } } });
test('part 3 feel: camera spring math, impact events -> effects (throttled, clamped)', ['fx', 'smoke'], check => {
  const T = TUNING.fx, C = T.camera;
  // camera spring: critically damped = no overshoot to a step; trails a constant-speed target by ~lag
  const om = FX.omegaForLag(C.lag, C.zeta), s = { x: 0, v: 0 };
  let over = 0; for (let i = 0; i < 240; i++) { FX.springStep(s, 1, 1 / 60, om, C.zeta); over = Math.max(over, s.x - 1); }
  check('camera spring: step response converges, no overshoot (critically damped)', over < 1e-6 && Math.abs(s.x - 1) < 1e-3, `overshoot ${over.toExponential(1)}, end ${n3(s.x)}`);
  const r = { x: 0, v: 0 }, vT = 5; let tgt = 0; for (let i = 0; i < 600; i++) { tgt += vT / 60; FX.springStep(r, tgt, 1 / 60, om, C.zeta); }
  const lag = (tgt - r.x) / vT;
  check(`camera lag at constant speed = ${C.lag} s (±10 %)`, Math.abs(lag - C.lag) < 0.1 * C.lag, `lag ${n3(lag)} s`);
  const big = { x: 0, v: 0 }; FX.springStep(big, 1, 0.05, om, C.zeta);
  const dd = [{ x: 0, v: 0 }, { x: 0, v: 0 }]; FX.springStep(dd[0], 1, 0.05, om, C.zeta); for (let i = 0; i < 3; i++) FX.springStep(dd[1], 1, 0.05 / 3, om, C.zeta);
  check('spring step is dt-stable (exact: one 50 ms step = three 17 ms steps)', Math.abs(dd[0].x - dd[1].x) < 1e-9, `${n3(dd[0].x)} vs ${n3(dd[1].x)}`);
  check('look-ahead: in the direction of travel, ∝ speed, clamped', FX.lookAhead(0) === C.lookBase && FX.lookAhead(4) > FX.lookAhead(1) && FX.lookAhead(100) === C.lookBase + C.lookMax && FX.lookAhead(-3) < FX.lookAhead(0),
    `${FX.lookAhead(0)} / ${n2(FX.lookAhead(4))} / ${FX.lookAhead(100)} / ${n2(FX.lookAhead(-3))}`);
  const zoomAt = kmh => { const u = Math.min(1, kmh / TUNING.render.zoomAtKmh); return 1 - (1 - TUNING.render.zoomMin) * u * u * (3 - 2 * u); };
  check('speed zoom: 1.0x at 0 km/h, 0.75x at 55 km/h, monotonic', zoomAt(0) === 1 && Math.abs(zoomAt(55) - 0.75) < 1e-9 && zoomAt(20) > zoomAt(40), `${zoomAt(0)} ${zoomAt(55)}`);
  // impact events -> effects
  const fx = FX.createImpactFx(), ev = (kind, speed, impulse, wheel = 0) => ({ type: 'impact', kind, wheel, speed, impulse });
  const a = fx.handle(ev('bump', 3, 300), 1), ka = a && a.k;
  check('bump hit: shake + dust + thud sound + vibrate, strength ∝ speed / impulse', !!a && a.trauma > 0 && a.dust > 0 && a.snd === 'bump' && a.vib === 'thump' && a.vibK > 0.5, a ? `k ${n2(a.k)} trauma ${n2(a.trauma)} dust ${a.dust}` : 'null');
  fx.reset(); const lo = { ...fx.handle(ev('bump', 1.6, 80), 5) }; fx.reset(); const hi = { ...fx.handle(ev('bump', 3, 300), 5) };
  check('stronger impact = more shake / dust / vibrate', hi.trauma > lo.trauma && hi.dust >= lo.dust && hi.vibK > lo.vibK, `${n2(lo.trauma)} -> ${n2(hi.trauma)}`);
  fx.reset(); const huge = fx.handle(ev('rock', 50, 1e6), 9);
  check('shake clamped (trauma <= shakeMax even for absurd impulses)', huge.trauma <= C.shakeMax + 1e-9 && huge.k === 1, `trauma ${n2(huge.trauma)} <= ${C.shakeMax}`);
  fx.reset(); const kinds = ['bump', 'droop', 'rock'].map(k => fx.handle(ev(k, 5, 400), 20) && k);
  check('droop = strap clunk sound, rock = rock hit; each kind fires independently', kinds.join() === 'bump,droop,rock' && fx.handle(ev('droop', 5, 400), 20.03) === null && fx.handle(ev('droop', 5, 400), 20 + T.impact.minGap + 0.001) !== null, kinds.join());
  fx.reset(); let n = 0; for (let i = 0; i < 100; i++) if (fx.handle(ev('rock', 5, 400), 30 + i * 0.01)) n++;   // 100 events in 1 s
  check(`throttle: one effect per kind per ${T.impact.minGap * 1000} ms (100 events / 1 s -> ${Math.ceil(1 / T.impact.minGap)} max)`, n >= 10 && n <= Math.ceil(1 / T.impact.minGap) + 1, `${n} of 100`);
  fx.reset(); check('weak events (k < minK) are dropped; unknown kinds ignored', fx.handle(ev('bump', 0.1, 1), 40) === null && fx.handle({ type: 'impact', kind: 'zzz', speed: 9, impulse: 9 }, 40) === null);
  // real physics events: a ledge drop must produce a droop/bump effect (event schema still matches the mapping)
  const { phys, car } = make({ ground: [{ surface: 'rock', points: [[-50, 0.7], [10, 0.7], [10.05, 0], [200, 0]] }] }, { x: 5, y: 0.7 }, VEH_P2.crawler02);
  Object.assign(car.controls, { throttle: 0.4, range: 'L', fourWD: true }); const fx2 = FX.createImpactFx(); let got = 0, kindsSeen = new Set();
  run(phys, 8, () => { for (const e of phys.events.splice(0)) if (e.type === 'impact') { const f = fx2.handle(e, phys.time); if (f) { got++; kindsSeen.add(f.snd); } } });
  check('physics impact events map to effects on a real ledge drop (droop clunk)', got >= 1 && kindsSeen.has('droop'), `${got} effects: ${[...kindsSeen].join()}`);
});

// ---- Part 3 (4/5): audio voicing of impact events (mock AudioContext), mute, per-gear whine, lock / 4WD gating + cues -------
const AUD = await (async () => {   // recursive-Proxy AudioContext: counts node creation, no sound (node has no WebAudio)
  const calls = {}, mk = name => new Proxy(function () {}, { get: (t, k) => (k === 'then' ? undefined : k === Symbol.toPrimitive ? () => 0 : k === 'duration' ? 1 : k === 'getChannelData' ? () => new Float32Array(t.__len || 4800) : mk(name + '.' + String(k))), set: () => true,
    apply: (t, th, a) => { calls[name] = (calls[name] || 0) + 1; return mk(name + '()'); } });
  const ctx = new Proxy({ currentTime: 0, sampleRate: 48000, state: 'running' }, { get: (t, k) => k in t ? t[k] : k === 'destination' ? mk('dest') : k === 'createBuffer' ? (c, l, r) => ({ duration: l / r, length: l, sampleRate: r, numberOfChannels: c, getChannelData: () => new Float32Array(l) }) : (...a) => { calls[String(k)] = (calls[String(k)] || 0) + 1; return mk(String(k)); } });
  const { createAudio } = await import('../engine/audio.js');
  return { calls, audio: isNode ? createAudio({ context: ctx }) : null };
})();
test('part 3 audio + controls: impact sounds (bump thud / strap clunk / rock), mute, gear whine tiers; F-lock needs 4WD, lock engage event, auto-out > 20 km/h', ['audio', 'smoke'], check => {
  const { calls, audio } = AUD, nodes = () => (calls.createOscillator || 0) + (calls.createBufferSource || 0);
  audio.unlock();
  const snd = k => { const n0 = nodes(); const r = audio.impact({ snd: k, k: 0.8 }); return { r, n: nodes() - n0 }; };
  const b = snd('bump'), d = snd('droop'), r = snd('rock');
  check('bump-stop thud, droop-strap clunk and rock hit each voice a sound (3 distinct voicings)', b.r && d.r && r.r && b.n > 0 && d.n > 0 && r.n > 0 && !(b.n === d.n && d.n === r.n), `nodes ${b.n} / ${d.n} / ${r.n}`);
  audio.setMuted(true); const m = snd('bump'); audio.setMuted(false);
  check('mute silences impacts; unmute restores', m.r === false && m.n === 0 && snd('bump').r === true);
  const W = TUNING.whine;
  check('gear whine: clearly different per gear, louder in the low gears, faint in H, silent in N', W['L-'] > W.L && W.L > W['L+'] && W['L+'] > 4 * W.H && W.N === 0 && W['L-'] / W['L+'] > 1.8, `L- ${W['L-']} L ${W.L} L+ ${W['L+']} H ${W.H}`);
  // lock gating (vehicle is the authority; HUD mirrors it): F needs 4WD, R free; engage event; auto-out > offKmh, back < onKmh
  const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, VEH_P2.crawler02); run(phys, 1);
  const L = TUNING.locks, ev = []; const grab = () => { for (const e of phys.events.splice(0)) ev.push(e.type); };
  Object.assign(car.controls, { lockF: true, lockR: false, fourWD: false }); run(phys, 0.5, grab); const noF = { lockFOn: car.getState().lockFOn };   // getState() is one reused object
  car.controls.fourWD = true; run(phys, 0.5, grab); const withF = { lockFOn: car.getState().lockFOn };
  check('F-lock greyed / inactive without 4WD, engages with 4WD (and fires lock-engage once)', !noF.lockFOn && withF.lockFOn && ev.filter(t => t === 'lock-engage').length === 1, `2WD F ${noF.lockFOn} -> 4WD F ${withF.lockFOn}, events ${ev.filter(t => t === 'lock-engage').length}`);
  car.controls.lockR = true; car.controls.lockF = false; car.controls.fourWD = false; run(phys, 0.5, grab);
  check('R lock needs no 4WD', car.getState().lockROn);
  const chk = (kmh, was) => { car._lockOut = was; car.chassis.setLinearVelocity({ x: kmh / 3.6, y: 0 }); const wv = kmh / 3.6 / CFG.wheels.radius; for (const w of car.wheels) w.body.setAngularVelocity(-wv); run(phys, 0.05, grab); return car.getState().lockAuto; };
  check(`locks auto-release above ${L.offKmh} km/h (flash flag), stay out until < ${L.onKmh}, back below it`, chk(L.offKmh + 4, false) === true && chk((L.offKmh + L.onKmh) / 2, true) === true && chk(L.onKmh - 6, true) === false, `${chk(24, false)} ${chk(19, true)} ${chk(12, true)}`);
});

test('part 3 bump-stop events: a 0.9 m drop fires them on most trucks (not only the Jeep), none at gentle driving; cluster ducks', ['fx', 'full'], check => {
  const fxo = FX.createImpactFx(), S = TUNING.fx.sound, row = [], plays = [];
  for (const [id, cfg] of Object.entries(VEH_P2)) {
    const lv = { ground: [{ surface: 'rock', points: [[-50, 0.9], [10, 0.9], [10.05, 0], [200, 0]] }] };
    const { phys: p2, car: c2 } = make(lv, { x: 5, y: 0.9 }, cfg); shiftTo(c2, 'L'); Object.assign(c2.controls, { throttle: 0.5, range: 'L', fourWD: true });
    const vc = FX.createImpactVoicer(); fxo.reset(); let nb = 0, aud = 0, ducked = 0, kmax = 0;
    run(p2, 7, () => { for (const e of p2.events.splice(0)) if (e.type === 'impact') { if (e.kind === 'bump') nb++; const f = fxo.handle(e, p2.time); if (f) { kmax = Math.max(kmax, f.k); const pl = vc.plan(f, p2.time, () => 0.5); if (pl) { aud++; if (pl.mul < 1) ducked++; } } } });
    row.push({ id: id.slice(-2), nb, aud, ducked, kmax }); plays.push(aud);
  }
  const fired = row.filter(r => r.nb > 0).length;
  check('0.9 m ledge drop: bump-stop events on >= 3 of 5 trucks (was the Jeep only)', fired >= 3, row.map(r => `${r.id}:${r.nb}`).join(' '));
  check('audible impacts per drop <= 6 over all kinds (cooldown + throttle), the later ones ducked ×0.5', Math.max(...plays) <= 6 && row.every(r => r.aud <= 4 || r.ducked >= 1), row.map(r => `${r.id}:${r.aud} (${r.ducked} ducked)`).join(' '));
  const { phys, car } = make(flat('dirt')); shiftTo(car, 'L'); Object.assign(car.controls, { throttle: 0.4, range: 'L', fourWD: true }); let n = 0;
  run(phys, 6, () => { for (const e of phys.events.splice(0)) if (e.type === 'impact' && e.kind === 'bump') n++; });
  check('no bump events driving gently on flat ground', n === 0, `${n}`);
});

test('part 3 impact sounds: 4-5 variants per class, pitch ±10 %, per-class cooldown, cluster ducking (x0.5), recorded takes per surface, limiter bus', ['audio', 'full'], check => {
  const S = TUNING.fx.sound; let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  check('every class has 4-5 variants (bump / strap / rock) and a ground layer set per surface (rock / dirt / mud)', ['bump', 'strap', 'rock'].every(c => S.v[c].length >= 4 && S.v[c].length <= 5) && ['rock', 'dirt', 'mud'].every(m => S.under[m].length >= 3), `${['bump', 'strap', 'rock'].map(c => S.v[c].length)}`);
  const vc = FX.createImpactVoicer(), seen = new Set(), bases = S.v.bump.flat().map(x => x); let t = 0, rep = 0, last = '', dev = 0, devMax = 0;
  for (let i = 0; i < 80; i++, t += 1) { const p = vc.plan({ snd: 'bump', k: 0.7, mat: 'rock' }, t, rnd); const key = p.layers.map(l => l.take + l.off).join(); seen.add(key); if (key === last) rep++; last = key;
    const l = p.layers[0], d = Math.min(...bases.filter(x => x[0] === l.take && x[4] === l.off).map(x => Math.abs(l.rate / x[2] - 1))); dev = Math.max(dev, d); if (d > 0.04) devMax++; }
  check('bump: all 5 variants used, never the same one twice in a row', seen.size >= 5 && rep === 0, `${seen.size} combos, ${rep} repeats`);
  check('pitch varies within ±10 % of the variant rate (not constant)', dev <= S.pitch + 1e-9 && devMax > 10, `max dev ${(dev * 100).toFixed(1)} %, ${devMax}/80 beyond 4 %`);
  const peak = (f, now = 0) => { const q = FX.createImpactVoicer(); const p = q.plan(f, now, rnd); return Math.max(...p.layers.map(l => l.g)); };
  check('volume scales with strength (impulse / speed -> k)', peak({ snd: 'bump', k: 1, mat: 'rock' }) > 1.6 * peak({ snd: 'bump', k: 0.2, mat: 'rock' }), `${peak({ snd: 'bump', k: 0.2 }).toFixed(2)} -> ${peak({ snd: 'bump', k: 1 }).toFixed(2)}`);
  const timbre = (snd, mat) => { const q = FX.createImpactVoicer(); const p = q.plan({ snd, k: 0.8, mat }, 0, rnd); return p.layers.map(l => l.take).join(); };
  const tb = { bump: timbre('bump', 'rock'), strap: timbre('droop', 'rock'), rock: timbre('rock', 'rock'), bumpDirt: timbre('bump', 'dirt'), bumpMud: timbre('bump', 'mud'), rockMud: timbre('rock', 'mud') };
  check('different timbre per class / surface: bump = metal, rock = boulder, dirt under-layer = low-passed boulder, mud = squelch', /metal/.test(tb.bump) && /metal/.test(tb.strap) && /^boulder/.test(tb.rock) && /mud/.test(tb.bumpMud) && /mud/.test(tb.rockMud) && !/mud/.test(tb.bumpDirt) && S.under.dirt.every(v => v[0][3] > 0 && v[0][3] <= 550 && v[0][2] < 0.8), JSON.stringify(tb));
  const q = FX.createImpactVoicer(), a = q.plan({ snd: 'bump', k: 0.8, mat: 'rock' }, 10, rnd);
  check('same-class repeat inside the cooldown is dropped, after it plays', q.plan({ snd: 'bump', k: 0.8 }, 10 + S.cool.bump * 0.5, rnd) === null && q.plan({ snd: 'bump', k: 0.8 }, 10 + S.cool.bump + 0.01, rnd) !== null && S.cool.bump >= 0.12 && S.cool.bump <= 0.15, `cool ${S.cool.bump}`);
  const c = FX.createImpactVoicer(), muls = []; [0, 0.2, 0.4, 0.6, 0.9, 1.1].forEach((tt, i) => muls.push(c.plan({ snd: ['bump', 'rock', 'droop'][i % 3], k: 0.8, mat: 'rock' }, tt, rnd).mul));
  check('cluster: after 2 impacts within 0.5 s the later ones play at ×0.5; a calm gap restores full level', muls[0] === 1 && muls[1] === 1 && muls[2] === S.cluster.mul && muls[3] === S.cluster.mul && muls[5] === 1, muls.join(' '));
  const L = S.limiter; check('impact bus has a fast limiter (threshold below 0 dB, ratio >= 8, attack <= 5 ms)', L.thr < -6 && L.ratio >= 8 && L.atk <= 0.005, `${L.thr} dB, ${L.ratio}:1, ${L.atk * 1000} ms`);
  check('surface classes: rock / mud / dirt', FX.matOf('rock') === 'rock' && FX.matOf('boulder_x') === 'rock' && FX.matOf('mud') === 'mud' && FX.matOf('dirt') === 'dirt' && FX.matOf('gravel') === 'dirt' && FX.matOf('') === 'dirt');
  const { audio, calls } = AUD; audio.unlock(); audio.reset(); const n0 = (calls.createBufferSource || 0) + (calls.createOscillator || 0);
  check('audio.impact plays through the planner (sound produced, mute silences)', audio.impact({ snd: 'bump', k: 0.8, mat: 'dirt' }) === true && (calls.createBufferSource || 0) + (calls.createOscillator || 0) > n0);
});

test('part 3 body fx: rev tilt (torque reaction, near side up, ∝ torque/kg, rocks then settles), idle = chassis still + exhaust cue only', ['fx', 'full'], check => {
  const B = TUNING.fx.body, D = 180 / Math.PI, mk = () => FX.createBodyFx();
  const base = { on: true, cranking: false, rpm: 800, idleRpm: 800, torque: 0, torqueMax: 400, mass: 1500, speed: 0 };
  const run1 = (I, secs, each) => { const f = mk(); let t = 0; for (let i = 0; i < secs * 60; i++, t += 1 / 60) { const o = f.step(I, 1 / 60); each && each(o, t); } return f; };
  // rev tilt: full torque (Te/kg at the reference) -> roll ≈ −revRollDeg (near side up), settles with ≤ ~1 overshoot, no idle shake involved
  const full = { ...base, rpm: 6000, torque: 0.31 * 1500, torqueMax: 400 }; let minRoll = 0, maxRoll = -9, maxPitch = 0, lift = 0;
  const f1 = run1(full, 3, o => { minRoll = Math.min(minRoll, o.roll); maxRoll = Math.max(maxRoll, o.roll); maxPitch = Math.max(maxPitch, o.pitch); lift = Math.max(lift, o.dy); });
  check(`full revs: body rolls near-side UP by ~${B.revRollDeg}° (slight), nose lifts a little, body lifts a few cm`, minRoll * D < -0.75 * B.revRollDeg && minRoll * D > -1.45 * B.revRollDeg && maxPitch > 0 && maxPitch * D < 1.5 && lift > 0.004 && lift < 0.04, `roll ${n2(minRoll * D)}°, pitch ${n2(maxPitch * D)}°, lift ${n3(lift)} m`);
  check('settles to a steady tilt (no sustained oscillation)', Math.abs(f1.out.roll * D + B.revRollDeg) < 0.5, `end roll ${n2(f1.out.roll * D)}°`);
  const tilt = (torque, mass) => { let m = 0; run1({ ...full, torque, mass }, 2, o => { m = Math.min(m, o.roll); }); return -m * D; };
  const buggy = tilt(420, 900), bogger = tilt(520, 2300), truggy = tilt(420, 1350);
  check('vehicle-appropriate: light high-torque Buggy rocks most, heavy Bogger least, Truggy between', buggy > truggy && truggy > bogger && buggy <= B.revRollDeg * B.fMax * 1.4, `Buggy ${n2(buggy)}°, Truggy ${n2(truggy)}°, Bogger ${n2(bogger)}°`);
  check('no torque (engine off / idle) = no tilt', (() => { let m = 0; run1({ ...base, on: false, torque: 300 }, 2, o => { m = Math.max(m, Math.abs(o.roll)); }); return m < 1e-9; })());
  // idle: chassis exactly still (dy / roll / pitch = 0 at idle, cranking, revved w/o torque); only the exhaust cue `idle` moves
  const amp = (I, secs = 4) => { let c = 0, e = 0; run1(I, secs, (o, t) => { if (t > 1) { c = Math.max(c, Math.abs(o.dy), Math.abs(o.roll), Math.abs(o.pitch)); e = Math.max(e, Math.abs(o.idle)); } }); return { chassis: c, idle: e }; };
  const idle = amp(base), off = amp({ ...base, on: false }), revved = amp({ ...base, rpm: 3000 }), moving = amp({ ...base, speed: 6 }), crank = amp({ ...base, on: false, cranking: true });
  check('idle / off: chassis exactly still (0 px), no idle shake; cranking: only the starter tremor (<= 0.2 deg)', idle.chassis === 0 && crank.chassis * D <= 0.2 && off.chassis === 0, `chassis idle ${idle.chassis} crank ${crank.chassis}`);
  check('idle exhaust cue: present at idle, gone when off, fades with revs, less while driving, stronger cranking', idle.idle > 0.3 && off.idle < 1e-6 && revved.idle < 0.35 * idle.idle && moving.idle < 0.75 * idle.idle && crank.idle > idle.idle, `idle ${n2(idle.idle)} off ${n2(off.idle)} 3000 rpm ${n2(revved.idle)} moving ${n2(moving.idle)} crank ${n2(crank.idle)}`);
  const big = amp({ ...base, torqueMax: 520 }), small = amp({ ...base, torqueMax: 300 });
  check('bigger engines wobble the exhaust more', big.idle > small.idle, `${n2(big.idle)} vs ${n2(small.idle)}`);
  const a = run1({ ...base }, 2).out, b = run1({ ...base }, 2).out;
  check('deterministic (replays identical)', a.dy === b.dy && a.roll === b.roll);
});

// ---- WebGL prototype (renderer-gl.js, headless scene graph): pose + contact + framing, no pixels --------------------------------
const GLMOD = isNode ? await import('../engine/renderer-gl.js') : null, GLG = isNode ? await import('../engine/gl-ground.js') : null, RM = await import('../engine/render-math.js'), GLW = isNode ? await import('../engine/gl-wheel.js') : null;
const GOATM = isNode ? await import('../engine/gl-goat.js') : null;
const RIGSM = isNode ? await import('../engine/gl-rigs.js') : null, KITM = isNode ? await import('../engine/gl-rigkit.js') : null;
test('gl lint: tyre dust (tyreDust) -- none at a crawl, grows with wheelspin and speed, by surface (dirt > gravel > rock > wood, wet none), bounded', ['fx', 'lint'], check => {
  const T = GLMOD.tyreDust, h = (...a) => T(...a).haze;
  check('crawl (1.5 m/s, 0.3 m/s slip): nothing on any surface', ['dirt', 'rock', 'gravel', 'scree', 'wood', 'mud'].every(n => h(n, 0.3, 1.5) === 0 && T(n, 0.3, 1.5).grit === 0));
  check('more spin / speed = more', h('dirt', 4, 1) > h('dirt', 2, 1) && h('dirt', 2, 1) > 0 && h('dirt', 0, 12) > h('dirt', 0, 6) && h('dirt', 0, 6) > 0);
  check('by surface; wet none', h('dirt', 4, 1) > h('gravel', 4, 1) && h('gravel', 4, 1) > 3 * h('rock', 4, 1) && h('rock', 4, 1) > h('wood', 4, 1) && ['mud', 'slickclay', 'ford', 'wetwood'].every(n => h(n, 5, 10) === 0));
  check('<= 30 puffs / s per tyre floored on dirt', h('dirt', 10, 15, 2) <= 30, h('dirt', 10, 15, 2).toFixed(0));
});
test('gl lint: dust wake (dustWake) -- a moving truck carries, squeezes out and lifts the dust under it, sucks it along behind the tail; none at a crawl or away from it', ['fx', 'lint'], check => {
  const o = [0, 0, 0, 0], w = { vx: 8, vz: 0, L: 1.9, B: 1, H: 1.6 }, W = GLMOD.dustWake;
  check('under the body: forward, outward on both sides, up', W(0, 0.3, 0.6, w, 0.5, o) && o[0] > 1 && o[2] > 0 && o[1] > 0 && W(0, 0.3, -0.6, w, 0.5, o) && o[2] < 0);
  check('behind the tail: follows the truck and closes in, fading with distance', W(-2.2, 0.3, 0.6, w, 0.5, o) && o[0] > 1 && o[2] < 0 && (() => { const a = o[3]; W(-3.8, 0.3, 0.6, w, 0.5, o); return o[3] < a; })());
  check('reversing: mirrored', W(2.2, 0.3, 0, { ...w, vx: -8 }, 0.5, o) && o[0] < 0);
  check('crawl, above, beside, far behind: untouched', !W(0, 0.3, 0, { ...w, vx: 0.9 }, 0.5, o) && !W(0, 2, 0, w, 0.5, o) && !W(0, 0.3, 2, w, 0.5, o) && !W(-5, 0.3, 0, w, 0.5, o));
});
test('webgl rig (headless): tipping / falling over the edge the wheels and springs roll WITH the body (never through it); spring tops stay under the panels while the body leans', ['render', 'smoke'], check => {
  const lv = LEVELS.level02, cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop }, bad = [];
  for (const [id, cfg] of Object.entries(VEHICLES)) {
    const phys = new PhysicsWorld(lv), car = new Vehicle(phys, cfg, lv.spawn), G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look }); run(phys, 1);
    const v0 = car.getState(), K = G.truck, V = G.camera.position.clone(); G._poseTruck(v0); const y0 = K.wheels.map(w => w.position.y);
    G._poseTruck({ ...v0, roll: 0.8, rollDy: -0.2, falling: true }); const d = Math.max(...K.wheels.map((w, i) => Math.abs(w.position.y - y0[i]))); if (d > 0.01) bad.push(`${id}: hub moves ${n2(d)} m against the rolled body`);
    for (const r of [-0.2, 0, 0.2]) { G._poseTruck({ ...v0, bodyRoll: r }); K.body.updateMatrixWorld(true); const inv = K.body.matrixWorld.clone().invert(); let w = -9;
      for (const c of K.coils) { const p = c.geometry.attributes.position; for (let i = 0; i < p.count; i += 7) { V.fromBufferAttribute(p, i).applyMatrix4(c.matrixWorld).applyMatrix4(inv); const t = K.skin(V.x); if (t > -1e3) w = Math.max(w, V.y - t); } } if (w > -0.02) bad.push(`${id}: spring ${n2(w)} m from the panel top at body roll ${r}`); }
  }
  check('every rig', !bad.length, bad.join('; '));
});
test('webgl fall (headless): driving off either edge, every rig tips over the lip and falls AWAY from the trail (+z near / −z far): no body or tyre vertex inside the drawn trail (> 3 cm below it) while tipping / falling; the drawn shift only grows', ['render', 'smoke'], check => {
  const cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  for (const sd of [1, -1]) for (const id of Object.keys(VEHICLES).filter(id => !VEH_ONLY || VEH_ONLY.test(id))) {
    const cfg = VEHICLES[id], { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg), G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
    G.setLevel({ ...phys.getStatic(), logDefs: [], bridges: [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    run(phys, 1); shiftTo(car, 'L');
    Object.assign(car.controls, { fourWD: true, lockF: true, lockR: true, range: 'L', throttle: 0.3, steer: 0.8 * sd });
    let worst = 0, frames = 0, back = 0, prev = 0, side = 0, fell = false;
    run(phys, 10, i => {
      const s = car.getState(); fell = fell || s.fell;
      if (!(s.tipping || s.falling) || i % 3) return !(s.fell && frames > 20);
      G._poseTruck(s); frames++;
      const dz = G._fallDz || 0; if (dz < prev - 1e-9) back++; prev = dz; side = Math.sign(G.truck.root.position.z);
      G.truck.root.traverse(o => {
        if (!o.isMesh || !o.visible || !o.geometry.attributes.position) return;
        const P = o.geometry.attributes.position, e = o.matrixWorld.elements, st = Math.max(1, Math.floor(P.count / 300));
        for (let k = 0; k < P.count; k += st) {
          const x = P.getX(k), y = P.getY(k), z = P.getZ(k), wx = e[0] * x + e[4] * y + e[8] * z + e[12], wy = e[1] * x + e[5] * y + e[9] * z + e[13], wz = e[2] * x + e[6] * y + e[10] * z + e[14];
          worst = Math.max(worst, G._groundAt(wx, wz) - wy);
        }
      });
      return !(s.fell && frames > 20);
    });
    check(`${id} ${sd > 0 ? 'near' : 'far'} side: falls ${sd > 0 ? 'toward' : 'away from'} the camera, never inside the trail`, frames > 5 && fell && side === sd && worst <= 0.03 && !back, `${frames} frames, deepest ${n3(worst)} m inside, shift ${n2(prev)} m, ${back} steps back`);
  }
});
test('webgl scene parity (headless): dev_prep water (murky surface + near face, never blue), ford sheets, signs, finish flags, checkpoint flags (pass = green), wading wets the rig (dries after), entry splash drops, impact + lock kick shake the camera', ['render', 'smoke'], check => {
  const lv = DEV_DET, cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  const phys = new PhysicsWorld(lv), cfg = VEHICLES.crawler03, x0 = 49, car = new Vehicle(phys, cfg, { x: x0, y: phys.groundAt(x0) });
  const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
  G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
  G.setCheckpoints([{ x: 40 }, { x: 80 }]);
  const W = G.waterObjs || [], top = W.find(o => !o.material.userData.water.uFace.value);
  const col = TUNING.render.gl.water, hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  const brown = ['shallow', 'deep', 'fordCol'].every(k => { const [r, g, b] = hex(col[k]); return b < 0.8 * Math.min(r, g); });   // muddy brown: blue well under red + green
  check('water band + near face + ford sheets built, muddy brown (b < 0.8 min(r, g)), never blue', W.length >= 2 + (lv.ground.filter(g => /ford|water|river/.test(g.surface)).length) && !!top && brown, `${W.length} water meshes`);
  const signs = (lv.signs || []).length; let boards = 0; G.world.traverse(o => { if (o.isMesh && o.geometry.type === 'BoxGeometry' && Array.isArray(o.material)) boards++; });
  check('a board per sign (+ stage posts)', boards >= signs && signs > 0, `${boards} boards, ${signs} signs`);
  check('finish gate: 2 flags; checkpoints: 2 flag posts', (G.flags || []).length === (lv.finish ? 2 : 0) && G._cpObjs.length === 2);
  G.checkpointPass(0); const dr = (s, dt = 1 / 60) => G.draw({ vehicle: s, dyn: phys.getDynamic(), dt, cam: '2.5D' });
  dr(car.getState()); for (let k = 0; k < 60; k++) dr(car.getState());
  const C0 = G._cpObjs[0].mat.color, C1 = G._cpObjs[1].mat.color;
  check('a passed checkpoint flag turns green, the next stays amber', C0.g > C0.r && C1.r > C1.b, `${C0.getHexString()} / ${C1.getHexString()}`);
  // drive into the water: wet + splash
  car.startEngine(); shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', fourWD: true, throttle: 0.8 });
  let drops = 0, wetMax = 0, inW = false;
  run(phys, 12, () => { const s = car.getState(); const n0 = G.dust.n; dr(s); drops = Math.max(drops, G.dust.n - n0); wetMax = Math.max(wetMax, G.truck.wet.uWet.value.y); inW = inW || !!s.wade; return s.x < 60; });
  check('wading: the rig turns wet (uWet k = 1) and the entry splashes', inW && wetMax === 1 && drops > 3, `wade ${inW}, wet ${n2(wetMax)}, max new particles per frame ${drops}`);
  const s1 = { ...car.getState(), wade: null }; for (let k = 0; k < 120; k++) dr(s1, 0.05);
  check('out of the water it dries (wetness falls)', G.truck.wet.uWet.value.y < 0.85, n2(G.truck.wet.uWet.value.y));
  // shake
  const o0 = [G._ox, G._oy]; G.impact({ trauma: 0.6, wheel: 0, dust: 0 }); dr(s1, 1 / 60); const d1 = Math.hypot(G._ox - o0[0], G._oy - o0[1]);
  check('impact trauma moves the camera (shake)', G.shake.trauma > 0.3 && d1 > 0.5, `trauma ${n2(G.shake.trauma)}, ${n2(d1)} px`);
});
test('webgl smoke pool (headless): nose up 35 deg on the flat the exhaust never goes into the ground -- it spreads both ways along it, then rises; no more puffs than level (the Bogger\'s tall stacks stay clear)', ['render', 'smoke'], check => {
  const lv = flat('rock'), cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  for (const id of Object.keys(VEHICLES)) {
    const cfg = VEHICLES[id], phys = new PhysicsWorld(lv), car = new Vehicle(phys, cfg, { x: 0, y: 0 }), N = {};
    car.startEngine(); run(phys, 0.5);
    for (const deg of [0, 35]) {
      const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' }); G.setLevel({ ...phys.getStatic(), logDefs: [], bridges: [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
      const s = { ...car.getState(), angle: deg * Math.PI / 180, rpm: 0.8 * cfg.engine.redlineRpm, throttle: 0.8 }; s.y += 0.5 * Math.sin(s.angle) * 2; let low = 9, n = 0, zr = 0, up = 0, back = 0, fwd = 0;
      for (let k = 0; k < 240; k++) { G.draw({ vehicle: s, dyn: phys.getDynamic(), dt: 1 / 60, cam: '2.5D' }); const S = G.smoke; n = Math.max(n, S.n); const px = G._pipe()[0].x;
        for (let i = 0; i < S.n; i++) { low = Math.min(low, S.p[3 * i + 1] - G.terrain.gy(S.p[3 * i])); zr = Math.max(zr, Math.abs(S.p[3 * i + 2] - G._pipe()[0].z)); up = Math.max(up, S.p[3 * i + 1]); if (S.p[3 * i + 1] < 0.3) { back = Math.min(back, S.v[3 * i]); fwd = Math.max(fwd, S.v[3 * i]); } } }
      N[deg] = n; check(`${id} ${deg} deg: no puff under the ground`, n > 5 && low > 0, `lowest ${n3(low)} m, ${n} puffs, side spread ${n2(zr)} m, top ${n2(up)} m, along ${n2(back)}..${n2(fwd)} m/s`);
      if (deg && id !== 'crawler02') check(`${id}: spreads sideways (> 0.3 m) and lifts off again`, zr > 0.3 && up > 0.5, `${n2(zr)} ${n2(up)}`);
    }
    if (id === 'crawler02') {                                          // twin stacks: left and right both smoke, pop and puff
      const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' }); G.setLevel({ ...phys.getStatic(), logDefs: [], bridges: [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
      const s = { ...car.getState(), rpm: 0.8 * cfg.engine.redlineRpm, throttle: 0.8 }, zc = s.z || 0, sides = P => [1, -1].map(q => { let n = 0; for (let i = 0; i < P.n; i++) if ((P.p[3 * i + 2] - zc) * q > 0.3) n++; return n; }), dr = () => G.draw({ vehicle: s, dyn: phys.getDynamic(), dt: 1 / 60, cam: '2.5D' });
      for (let k = 0; k < 60; k++) dr(); const a = sides(G.smoke); G.pop(0.9); G.pop(0.9); dr(); const b = sides(G.flame);
      check(`${id}: both stacks smoke evenly and backfire`, a[0] > 5 && Math.abs(a[0] - a[1]) <= 3 && b[0] >= 5 && b[1] >= 5, `smoke ${a} flame ${b}`);
    }
    check(`${id}: pooling adds no puffs (cap kept)`, N[35] <= N[0] * 1.15 + 2, `${N[0]} -> ${N[35]}`);
  }
});

/** Code-built Goat body (gl-goat.js): z span per part kind, side silhouette = the physics outline within 2 cm (no clipping, no
 *  gaps; accessories may leave it), 2 draw calls, part toggles, triangle budget, cut-down LOW build. */
function goatFit(check, id, cfg, car, G) {
  const K = G.truck, GT = K.model && K.model.cur, W = car._chW(), Wt = car.halfTrack + car.tyreWidth / 2;
  check(`${id}: Goat body built (2 draw calls: opaque + glass)`, !!GT && GT.group.children.filter(o => o.isMesh).length === 2, GT ? `${GT.group.children.length} meshes` : 'none');
  if (!GT) return;
  const ACC = new Set(GOATM.GOAT_ACCESSORIES), WIDE = new Set(['fenders', ...ACC]), zOf = names => { let z = 0; for (const n of names) for (const P of GT.partPositions(n)) for (let i = 2; i < P.length; i += 3) z = Math.max(z, Math.abs(P[i])); return z; };
  const shellN = GOATM.GOAT_PARTS.filter(n => !WIDE.has(n)), wideN = [...WIDE];
  const zs = zOf(shellN), zw = zOf(wideN);
  check(`${id}: shell |z| <= chassis half-width ${n3(W)} m (+5 mm); flares / mirrors / gear <= tyre outer face ${n3(Wt)} m (+5 mm)`, zs <= W + 0.005 && zw <= Wt + 0.005, `shell ${n3(zs)} m, wide ${n3(zw)} m`);
  // side view: rasterise every non-accessory triangle (x, y) on a 5 mm grid vs the union of the physics polygons
  const shapes = cfg.chassis.shapes.map(sh => { let A = 0; const P = sh.points; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; A += p[0] * q[1] - q[0] * p[1]; } return A >= 0 ? P : P.slice().reverse(); });
  const inside = (x, y) => shapes.some(P => { for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; if ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]) < 0) return false; } return true; });
  const ring = (x, y, d) => { const o = []; for (let k = 0; k < 16; k++) o.push(inside(x + d * Math.cos(k * Math.PI / 8), y + d * Math.sin(k * Math.PI / 8))); return o; };
  const C = 0.005, X0 = -2.3, Y0 = -0.4, NX = Math.round(4.6 / C), NY = Math.round(2.0 / C), cov = new Uint8Array(NX * NY);
  for (const n of GOATM.GOAT_PARTS) { if (ACC.has(n)) continue; for (const P of GT.partPositions(n)) for (let t = 0; t < P.length; t += 9) {
    const ax = P[t], ay = P[t + 1], bx = P[t + 3], by = P[t + 4], cx = P[t + 6], cy = P[t + 7], D = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy); if (Math.abs(D) < 1e-12) continue;
    const i0 = Math.max(0, Math.floor((Math.min(ax, bx, cx) - X0) / C)), i1 = Math.min(NX - 1, Math.ceil((Math.max(ax, bx, cx) - X0) / C)), j0 = Math.max(0, Math.floor((Math.min(ay, by, cy) - Y0) / C)), j1 = Math.min(NY - 1, Math.ceil((Math.max(ay, by, cy) - Y0) / C));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) { const x = X0 + (i + 0.5) * C, y = Y0 + (j + 0.5) * C, l1 = ((by - cy) * (x - cx) + (cx - bx) * (y - cy)) / D, l2 = ((cy - ay) * (x - cx) + (ax - cx) * (y - cy)) / D; if (l1 >= -1e-9 && l2 >= -1e-9 && 1 - l1 - l2 >= -1e-9) cov[j * NX + i] = 1; }
  } }
  let clip = 0, gap = 0, cw = null, gw = null;
  for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
    const x = X0 + (i + 0.5) * C, y = Y0 + (j + 0.5) * C, inn = inside(x, y);
    if (cov[j * NX + i] && !inn && !ring(x, y, 0.02).some(Boolean)) { clip++; cw = cw || [x, y]; }
    if (!cov[j * NX + i] && inn && ring(x, y, 0.02).every(Boolean)) { gap++; gw = gw || [x, y]; }
  }
  check(`${id}: side silhouette = the physics outline within 2 cm (no clipping, no gaps; roof gear / snorkel / mirrors / ladder / winch may leave it)`, clip === 0 && gap === 0, `clip ${clip} cells${cw ? ' e.g. ' + cw.map(n3) : ''}, gap ${gap} cells${gw ? ' e.g. ' + gw.map(n3) : ''}`);
  for (const st of cfg.chassis.collide || []) if (st.kind === 'rack') {   // collision rack strip: the drawn rack top sits on it (upside down it rests there)
    let ry = -9, rx0 = 9, rx1 = -9; for (const P of GT.partPositions('rack')) for (let i = 0; i < P.length; i += 3) { ry = Math.max(ry, P[i + 1]); if (P[i + 1] > Math.max(...st.points.map(q => q[1])) - 0.06) { rx0 = Math.min(rx0, P[i]); rx1 = Math.max(rx1, P[i]); } }
    const sy = Math.max(...st.points.map(q => q[1])), sx0 = Math.min(...st.points.map(q => q[0])), sx1 = Math.max(...st.points.map(q => q[0]));
    check(`${id}: rack top = the collision strip (top within 1 cm, the strip under the drawn top rails end to end within 4 cm)`, Math.abs(ry - sy) <= 0.01 && Math.abs(rx0 - sx0) <= 0.04 && Math.abs(rx1 - sx1) <= 0.04,
      `rack top ${n3(ry)} vs ${n3(sy)} m, x ${n3(rx0)} .. ${n3(rx1)} vs ${n3(sx0)} .. ${n3(sx1)}`);
  }
  const t0 = GT.tris; GT.setPart('rack', false); const t1 = GT.tris; GT.setPart('rack', true);
  check(`${id}: parts toggle (rack off drops its triangles, back on restores)`, t1 < t0 && GT.tris === t0 && GOATM.GOAT_PARTS.every(n => GT.parts.has(n)), `${t0} -> ${t1} -> ${GT.tris}`);
  check(`${id}: kit attach points (every KIT_ATTACH name but the antenna; the winch = the physics winch mount)`, KITM.KIT_ATTACH.every(n => n === 'antenna' || (GT.attach[n] && GT.attach[n].flat().every(Number.isFinite))) && Math.hypot(GT.attach.winch[0] - cfg.winch.mount[0], GT.attach.winch[1] - cfg.winch.mount[1]) < 0.03, Object.keys(GT.attach).join(' '));
  const lite = GOATM.buildGoat(car.getShape(), { lite: true });
  check(`${id}: triangle budget (full <= 25k, LOW build <= 60 % of it)`, t0 <= 25000 && lite.tris <= 0.6 * t0, `full ${t0}, low ${lite.tris}`);
}
/** A kit-built rig body with an art outline (gl-rigs.js model with `art`): draw calls, part toggles, widths, the recorded art
 *  geometry = the model, wheel centres + tyres = the physics, attach points, lamps, triangle budget (hard limits = the Jeep's: 16k / LOW 8.4k). */
function kitFit(check, id, cfg, car, G) {
  const MD = RIGSM.rigModel(cfg.look.model), K = G.truck, GT = K.model && K.model.cur, W = car._chW(), Wt = car.halfTrack + car.tyreWidth / 2, sh = car.getShape();
  check(`${id}: ${MD.name} body built (2 draw calls: opaque + glass)`, !!GT && GT.group.children.filter(o => o.isMesh).length === 2, GT ? `${GT.group.children.length} meshes` : 'none');
  if (!GT) return;
  const ACC = new Set(MD.accessories), OFF = new Set(MD.off || []), WIDE = new Set(['sliders', 'fenders', ...ACC]);
  const zOf = names => { let z = 0; for (const n of names) for (const P of GT.partPositions(n)) for (let i = 2; i < P.length; i += 3) z = Math.max(z, Math.abs(P[i])); return z; };
  check(`${id}: part names from the kit vocabulary; upgrades (${[...OFF].join(', ') || 'none'}) built but not fitted`, MD.parts.every(n => KITM.KIT_PARTS.includes(n)) && MD.parts.every(n => GT.parts.get(n) === !OFF.has(n)), MD.parts.join(' '));
  const zs = zOf(MD.parts.filter(n => !WIDE.has(n))), zw = zOf([...WIDE].filter(n => MD.parts.includes(n)));
  // art leads: the shell is as wide as the art says (identity.art.halfBody, may reach over the tyres: arches); the outer tyre face
  // stays the widest point of the rig, and no rig is wider than the widest-rig rule (1.30 m from the centre)
  check(`${id}: shell |z| <= the art half-width ${n3(MD.art.halfBody)} m (+1 cm: lamp lenses, handles); every part (flares, mirrors, gear) <= the tyre outer face ${n3(Wt)} m (+5 mm) <= the widest-rig rule 1.30 m`, zs <= MD.art.halfBody + 0.01 && Math.max(zs, zw) <= Wt + 0.005 && Wt <= 1.305, `shell ${n3(zs)} m, wide ${n3(zw)} m`);
  check.report(`${id} art vs physics width`, `art body half-width ${n3(MD.art.halfBody)} m vs the collision / lane half-width ${n3(W)} m (the tyre inner faces): ${n3(MD.art.halfBody - W)} m over each side (render only; step 7 phase C)`);
  // side view: every vertex of a non-accessory part inside the art outline (+2 cm); the art never hangs under the physics chassis
  const polys = MD.art.outline, inPoly = (P, x, y) => { let c = false; for (let i = 0, j = P.length - 1; i < P.length; j = i++) if ((P[i][1] > y) !== (P[j][1] > y) && x < (P[j][0] - P[i][0]) * (y - P[i][1]) / (P[j][1] - P[i][1]) + P[i][0]) c = !c; return c; };
  const dSeg = (x, y, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy); };
  const out = (Ps, x, y) => { if (Ps.some(P => inPoly(P, x, y))) return 0; let d = Infinity; for (const P of Ps) for (let i = 0; i < P.length; i++) d = Math.min(d, dSeg(x, y, P[i], P[(i + 1) % P.length])); return d; };
  let worst = 0, where = '', yMin = 9;
  for (const n of MD.parts) { if (ACC.has(n)) continue; for (const P of GT.partPositions(n)) for (let i = 0; i < P.length; i += 3) { const d = out(polys, P[i], P[i + 1]); yMin = Math.min(yMin, P[i + 1]); if (d > worst) { worst = d; where = `${n} at ${n2(P[i])}, ${n2(P[i + 1])}`; } } }
  const physPolys = cfg.chassis.shapes.map(q => q.points), yPhys = Math.min(...physPolys.flat().map(p => p[1]));
  check(`${id}: side view inside the recorded art outline within 2 cm (${[...ACC].join(' / ')} may leave it); the lowest drawn point = the art belly (art.bellyY, within 2 cm)`, worst <= 0.02 && Math.abs(yMin - MD.art.bellyY) <= 0.02, `worst ${n3(worst)} m (${where}), lowest ${n3(yMin)} vs belly ${n3(MD.art.bellyY)} m (physics bottom ${n3(yPhys)})`);
  let gap = 0; for (const P of polys) for (const [x, y] of P) gap = Math.max(gap, out(physPolys, x, y));
  check.report(`${id} art vs physics`, `art outline reaches ${n3(gap)} m outside the collision shapes (step 7 phase C derives the physics from identity.art)`);
  const A = (cfg.identity || {}).art || {};
  check(`${id}: art geometry recorded in the truck JSON (identity.art = the model's art; wheel centres, track and tyre size = the physics)`,
    Object.keys(MD.art).every(k => JSON.stringify(A[k]) === JSON.stringify(MD.art[k])) && Math.abs(A.wheelbase - sh.wheelbase) < 1e-9 && Math.abs(A.track - 2 * sh.halfTrack) < 1e-9 && Math.abs(A.tyreRadius - sh.wheelRadius) < 1e-9 && Math.abs(A.tyreWidth - sh.tyreWidth) < 1e-6 && Array.isArray((cfg.identity || {}).budget),
    `keys ${Object.keys(A).length}, wheelbase ${A.wheelbase}, track ${A.track}, tyre ${A.tyreRadius} x ${A.tyreWidth}`);
  check(`${id}: kit attach points (every KIT_ATTACH name; the winch = the physics winch mount; the light bar at the roof)`, KITM.KIT_ATTACH.every(n => GT.attach[n] && GT.attach[n].flat().every(Number.isFinite)) && Math.hypot(GT.attach.winch[0] - cfg.winch.mount[0], GT.attach.winch[1] - cfg.winch.mount[1]) < 0.03 && Math.abs(GT.attach.lightBar[1] - MD.art.roofY) < 0.03, Object.keys(GT.attach).join(' '));
  check(`${id}: lamps: 2 head + 2 tail lens centres, heads ahead of the front axle, tails behind the rear`, GT.heads.length === 2 && GT.tails.length === 2 && GT.heads.every(p => p[0] > sh.axles[0].x) && GT.tails.every(p => p[0] < sh.axles[1].x), `${GT.heads[0].map(n2)} / ${GT.tails[0].map(n2)}`);
  const allOn = g => { for (const n of MD.parts) g.setPart(n, true); const t = g.tris; for (const n of MD.parts) g.setPart(n, !OFF.has(n)); return t; };
  const t0 = GT.tris, tAll = allOn(GT), lite = MD.build(sh, { lite: true }), tl = allOn(lite), up = [...OFF][0];
  if (up) { GT.setPart(up, true); const t1 = GT.tris; GT.setPart(up, false); check(`${id}: parts toggle (fitting the ${up} adds its triangles, removing it restores)`, t1 > t0 && GT.tris === t0, `${t0} -> ${t1} -> ${GT.tris}`); }
  check(`${id}: triangle budget, every part fitted (hard limits = the Jeep's: full <= 16000, LOW <= 8400)`, tAll <= 16000 && tl <= 8400, `full ${tAll} (${t0} as fitted), low ${tl}`);
}
test('webgl rig bodies (headless): every rig\'s drawn body (panels, glass, lamps, trim) stays inside the physics chassis z span (vehicle _chW: the tyre inner faces); the panels are the physics outline (no arch cut-outs); the Goat body: side silhouette = outline within 2 cm, 2 draw calls, part toggles, tri budget; kit-built bodies (Buggy, Bogger): inside the recorded art outline, attach points, 16k / 8.4k triangles; a kit body may be as wide as its art record (the outer tyre face stays the widest point)', ['render', 'smoke'], check => {
  const cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  for (const id of Object.keys(VEHICLES)) {
    const cfg = VEHICLES[id], phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, cfg, { x: 0, y: 0 });
    const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' }); G.setLevel({ ...phys.getStatic(), logDefs: [], bridges: [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    let zMax = 0, x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    G.truck.body.traverse(o => { if (!o.isMesh || !o.geometry.attributes.position) return; const P = o.geometry.attributes.position; for (let i = 0; i < P.count; i++) zMax = Math.max(zMax, Math.abs(P.getZ(i))); });
    if ((cfg.look || {}).model === 'goat') { goatFit(check, id, cfg, car, G); continue; }
    if (RIGSM.rigModel((cfg.look || {}).model)) { kitFit(check, id, cfg, car, G); continue; }
    const tube = new Set((cfg.look || {}).tube || []), drawn = cfg.chassis.shapes.filter(sh => !tube.has(sh.kind)), panels = G.truck.body.children.slice(0, drawn.length);   // tube kinds = cages along the same outline
    for (const m of panels) { m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox; x0 = Math.min(x0, b.min.x); x1 = Math.max(x1, b.max.x); y0 = Math.min(y0, b.min.y); y1 = Math.max(y1, b.max.y); }
    let X0 = 9, X1 = -9, Y0 = 9, Y1 = -9; for (const sh of drawn) for (const [x, y] of sh.points) { X0 = Math.min(X0, x); X1 = Math.max(X1, x); Y0 = Math.min(Y0, y); Y1 = Math.max(Y1, y); }
    const W = car._chW(), dxy = Math.max(Math.abs(x0 - X0), Math.abs(x1 - X1), Math.abs(y0 - Y0), Math.abs(y1 - Y1));
    check(`${id}: drawn |z| <= chassis half-width ${n3(W)} m (+5 mm)`, zMax <= W + 0.005, `drawn ${n3(zMax)} m`);
    check(`${id}: panel outline = the physics chassis outline (< 1 mm)`, dxy < 1e-3, `off ${n3(dxy)} m`);
  }
});
test('webgl particles (headless): sizes are metres (point size = m x px per m, not raw px), a backfire spits flame + smoke behind the body, ticks only smoke', ['render', 'smoke'], check => {
  const lv = LEVELS.level02, cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  for (const id of Object.keys(VEHICLES)) {
    const cfg = VEHICLES[id], phys = new PhysicsWorld(lv), car = new Vehicle(phys, cfg, lv.spawn), G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look }); run(phys, 0.5);
    const draw = () => G.draw({ vehicle: car.getState(), dyn: phys.getDynamic(), dt: 1 / 60, cam: '2.5D' }); draw(); G.clearFx();
    G.pop(0.1); draw(); const t = G.flame.n, ts = G.smoke.n; G.pop(0.9); draw();
    const m = G.smoke.obj.material, sh = { vertexShader: 'void main() { gl_PointSize = size; }', fragmentShader: '#include <map_particle_fragment>' }; m.onBeforeCompile(sh);
    check(`${id}: material size = px per m, shader x per-particle size, flame blob >= 8 px`, [G.dust, G.smoke, G.flame].every(p => p.obj.material.size === G.ppm) && /size \* aSize/.test(sh.vertexShader) && /smoothstep/.test(sh.fragmentShader) && Math.max(...G.flame.s.slice(0, G.flame.n)) * G.ppm >= 8, `${G.ppm.toFixed(0)} px/m`);
    check(`${id}: tick = smoke only, bang = flame, outlet clear of the body (behind it, above it, or a side pipe outboard of the chassis)`, t === 0 && ts > 0 && G.flame.n >= 6 && (G.truck.stack.x < (car.getShape().shapes.find(q => q.kind === 'frame') || { points: [[-9, 0]] }).points.reduce((a, q) => Math.min(a, q[0] ?? q.x), 9) + 0.15 || G.truck.stack.y > 0.8 || Math.abs(G.truck.stack.z) > car._chW() + 0.1), `${t} ${ts} ${G.flame.n} ${G.truck.stack.x.toFixed(2)}`);
  }
});
test('webgl renderer (headless): level02 drive -- grounded tyre treads within 2 cm of the drawn terrain mesh, chassis + hubs at the render pose (physics + pitchGain, < 1 mm), the camera = the 2.5D oblique projection (< 0.5 px)', ['render', 'smoke'], check => {
  const M1 = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, ctx = new Proxy({}, { get: (t, k) => k in t ? t[k] : k === 'getTransform' ? () => M1 : P3.ctx[k], set: (t, k, v) => { t[k] = v; return true; } });   // stub + getTransform (2D side view)
  const lv = LEVELS.level02, cfg = VEHICLES.crawler01, cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  const phys = new PhysicsWorld(lv), car = new Vehicle(phys, cfg, lv.spawn);
  car.startEngine();
  const st = { ...phys.getStatic(), bridges: lv.bridges || [] }, sh = { ...car.getShape(), paint: cfg.paint, look: cfg.look };
  const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
  G.setLevel(st); G.setVehicle(sh);
  shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 0.75, fourWD: true });
  const V3 = new G.camera.position.constructor(), P = [0, 0, 0], H = [0, 0];
  const relY = drawnReliefFn(G);   // the drawn ground: terrain mesh + bedded rock / relief meshes (step 6c: they are ground)
  let physErr = 0, penMax = 0, gapMax = 0, gapN = 0, gapRel = 0, poseErr = 0, hubErr = 0, pxErr = 0, frames = 0, worst = '', yawMax = 0, zMax = 0;
  capGuard(180);   // 960 frames drawn twice + the mesh scans inside the world's run: ~40 s alone, past the default 60 s of wall clock on a loaded phone (--jobs 3)
  run(phys, 16, i => {
    const t = i / SPS;
    // (step 7 re-base: steer 0.42, was 0.5. The new Jeep carries more yaw for the same input and its outer tyre reached |z| 2.2, the
    //  edge-profile zone where bedded rock meshes and the physics lane differ by up to 3 cm: WATCHLIST render. 0.42 = the old reach)
    car.controls.steer = t < 3 ? 0 : t < 4.5 ? 0.42 : t < 7.5 ? -0.42 : t < 9 ? 0.42 : 0;
    if ((i + 1) % F60) return;                                        // a 60 Hz frame
    const v = car.getState(), dyn = phys.getDynamic();
    G.draw({ vehicle: v, dyn, dt: 1 / 60, cam: '2.5D' }); frames++;
    yawMax = Math.max(yawMax, Math.abs(v.yaw || 0)); zMax = Math.max(zMax, Math.abs(v.z || 0));
    // body pose: the chassis frame maps chassis-local points like render-math bodyPoint (the physics pose)
    const root = G.truck.root, vr = { ...v, angle: RM.camPitch(v) };   // render pose: body pitch x pitchGain 
    for (const [lx, ly, lz] of [[0, 0, 0], [2, 0.3, 0.8], [-2, 1.2, -0.8]]) {
      V3.set(lx, ly, lz).applyMatrix4(root.matrixWorld); RM.bodyPoint(vr, lx, ly, lz, P);
      poseErr = Math.max(poseErr, Math.hypot(V3.x - P[0], V3.y - P[1], V3.z - P[2]));
    }
    v.wheels.forEach((o, k) => {
      const W = G.truck.wheels[k]; V3.setFromMatrixPosition(W.matrixWorld);
      hubErr = Math.max(hubErr, Math.hypot(V3.x - o.x, V3.y - o.y, V3.z - o.z));   // the physics wheel body (planar x, y + trail z)
      RM.hubLocal(v, o, H); RM.bodyPoint(v, H[0], H[1], o.lz, P); physErr = Math.max(physErr, Math.hypot(V3.x - P[0], V3.y - P[1], V3.z - P[2]));   // vs the rigid-chassis hub (info)
      if (!o.grounded || !o.contacts.length || !o.contacts.every(c => c.terrain)) return;
      if (!(o.load > 50)) return;   // < 50 N: leaving the ground over a crest, the contact is only ending
      // tread vs the drawn mesh: distance from the drawn hub to the mesh profile at the hub's depth, minus the radius
      let d = Infinity;
      const hw = sh.tyreWidth / 2 - TRAIL.treadIn, zs = [-1, -0.5, 0, 0.5, 1].map(f => V3.z + f * hw);   // the flat tread (shoulders rounded) rests on the highest mesh line under it
      const eR = sh.tyreWidth / 2 - TUNING.relief.tread, zr = [-1, -0.5, 0, 0.5, 1].map(f => V3.z + f * eR);   // rock / relief: the highest of the 5 tread lines physics samples (relief.js reliefTyre)
      for (let x = V3.x - o.radius * 1.3; x <= V3.x + o.radius * 1.3; x += 0.004) {
        let y = -Infinity; for (let q = 0; q < 5; q++) { const a = G.meshY(x, zs[q]), b = relY(x, zr[q]); if (a > y) y = a; if (b > y) y = b; }
        d = Math.min(d, Math.hypot(x - V3.x, y - V3.y));
      }
      const gap = d - (o.radius - W.userData.pen); gapN++; if (relY(V3.x, V3.z) > G.meshY(V3.x, V3.z) + 0.05) gapRel++; penMax = Math.max(penMax, W.userData.pen);   // drawn tread: radius - squash
      if (Math.abs(gap) > gapMax) { gapMax = Math.abs(gap); worst = `${o.name} x ${n2(V3.x)} z ${n2(V3.z)} gap ${n3(gap)} ${o.surface}`; }
    });
    // framing: the three.js camera puts world points at any depth on the 2.5D oblique px of the view origin (x + z·cos30, y − z·sin30)
    for (const [x, y, z] of [[v.x, v.y, v.z || 0], [v.x - 4, v.y - 2, -2.5], [v.x + 6, v.y + 3, 2.5], [v.x + 1, v.y, 0]]) {
      const a = G.project(x, y, z);
      pxErr = Math.max(pxErr, Math.hypot(a[0] - (G._ox + (x + z * RM.C30) * G.ppm), a[1] - (G._oy - (y - z * RM.S30) * G.ppm)));
    }
  });
  const s = car.getState();
  check('drove: level02 rock section reached with yaw + lateral moves', s.x > 14 && yawMax > 0.05 && frames > 100, `x ${n2(s.x)}, yaw max ${n3(yawMax)}, |z| max ${n2(zMax)}, ${frames} frames`);
  check('grounded tyres (terrain contacts): drawn tread within 2 cm of the drawn terrain mesh', gapN > 100 && gapMax <= 0.02 && gapRel > 20, `${gapN} samples (${gapRel} on a bedded rock mesh), max |gap| ${n3(gapMax)} m (${worst}); drawn squash max ${n3(penMax)} m`);
  check('chassis frame = physics pose (render-math bodyPoint), wheel hubs = the physics wheel bodies (< 1 mm)', poseErr < 1e-3 && hubErr < 1e-3, `pose ${poseErr.toExponential(1)}, hubs ${hubErr.toExponential(1)} m (rigid-chassis stop-clamped hub differs by up to ${n3(physErr)} m: yaw shift on a pitch + body roll)`);
  check('camera: world points (truck plane + both trail sides) land on the 2.5D oblique projection of the view origin (< 0.5 px)', pxErr < 0.5, `max ${n3(pxErr)} px`);
});
test('webgl boulders (headless): every boulder (partial rock log) of every level is drawn from its physics shape -- mesh at the physics body pose, contact zone (the whole top over the whole physics span, ends included) within the jitter of the circle (no floating / sinking), seated boulders reach the drawn ground', ['render', 'smoke'], check => {
  const GG = GLG, cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, style: {}, getContext: () => null, addEventListener() {} };
  const jit = TUNING.render.gl.boulderJit;
  let n = 0, poseErr = 0, fitOut = 0, fitIn = 0, gapMax = 0, worst = '', worstG = '';
  for (const id of Object.keys(LEVELS)) {
    const isB = d => /rock|stone|boulder/.test(d.surface || '') && (d.z0 != null || d.z1 != null);   // partial rock log = boulder (strips: 2.5D lumps)
    const lv = LEVELS[id]; if (!(lv.logs || []).some(isB)) continue;
    const phys = new PhysicsWorld(lv), st = { ...phys.getStatic(), bridges: lv.bridges || [] };
    const G = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' }); G.setLevel(st);
    run(phys, 1, () => {});                                           // settle 1 s
    const logs = phys.getDynamic().logs; G._logs(logs);
    logs.forEach((l, i) => {
      const d = phys.logDefs[i] || {}, o = G.logObjs[i];
      if (!isB(d)) return;
      n++;
      poseErr = Math.max(poseErr, Math.hypot(o.position.x - l.x, o.position.y - l.y), Math.abs(o.rotation.z - l.a));
      const [z0, z1] = o.userData.span, f = GG.boulderFit(o.geometry, l.r, o.userData.rest); o.updateMatrixWorld(true);
      check(`${id} log ${i}: contact zone has vertices`, f.n > 50);
      { const P0 = o.userData.rest || o.geometry.attributes.position.array, Z = o.geometry.attributes.zone.array; let zl = Infinity, zh = -Infinity;   // the top reaches both physics ends
        for (let k = 0; k < Z.length; k++) if (Z[k] === 1 || Z[k] === 3) { zl = Math.min(zl, P0[3 * k + 2]); zh = Math.max(zh, P0[3 * k + 2]); }
        check(`${id} log ${i}: the top (-7 / +2 % zone) covers the whole physics span ${z0.toFixed(2)}..${z1.toFixed(2)}`, zl <= z0 + 0.01 && zh >= z1 - 0.01, `${zl.toFixed(3)}..${zh.toFixed(3)}`); }
      if (f.out / l.r > fitOut) { fitOut = f.out / l.r; worst = `${id} log ${i}`; } fitIn = Math.min(fitIn, f.inn / l.r);
      // seated (no floating): every full-radius ring's lowest drawn vertex is at / under the drawn ground at its (x, z)
      const P = o.geometry.attributes.position, wv = new o.position.constructor(), ring = new Map();
      for (let k = 0; k < P.count; k++) {
        const zk = o.geometry.attributes.zone.array[k], z = P.getZ(k); if (zk !== 1 && zk !== 2 || Math.abs(z) > 2.5) continue;   // full-radius rings
        wv.set(P.getX(k), P.getY(k), z).applyMatrix4(o.matrixWorld);
        const gy = G.meshY(wv.x, z), d = wv.y - gy, key = o.geometry.attributes.ring.array[k];
        if (Number.isFinite(gy)) ring.set(key, Math.min(ring.get(key) ?? Infinity, d));
      }
      for (const d of ring.values()) if (d > gapMax) { gapMax = d; worstG = `${id} log ${i} (x ${l.x.toFixed(1)}, r ${l.r})`; }
    });
  }
  console.log(`      ${n} boulders: pose err ${poseErr.toExponential(1)}, radial fit +${(fitOut * 100).toFixed(1)} / ${(fitIn * 100).toFixed(1)} % r (worst ${worst}), lowest ring vertex above the drawn ground max ${(gapMax * 100).toFixed(1)} cm (${worstG})`);
  check(`rock logs found (${n})`, n > 5);
  check('mesh at the physics pose', poseErr < 1e-6);
  check(`contact zone (top, inside the ends) within +${jit} / -${2 * jit} r of the circle`, fitOut <= jit + 1e-6 && fitIn >= -2 * jit - 1e-6);
  check(`no boulder floats above the drawn ground (${(gapMax * 100).toFixed(1)} cm, limit 3)`, gapMax < 0.03);
});
// GL with art (headless): manifest + displacement maps from assets/gl, dummy textures (no WebGL): every art code path builds
async function glArtFake() {
  const fs = await import('node:fs'), T3 = await import('../engine/vendor/three.mjs'), GD = await import('../engine/gl-detail.js');
  const base = new URL('../assets/gl/', import.meta.url), man = JSON.parse(fs.readFileSync(new URL('manifest.json', base), 'utf8'));
  const tex = new T3.Texture(), T = new Proxy({}, { get: () => tex }), ground = new Proxy({}, { get: () => ({ c: tex, n: tex }) }), disp = {};
  for (const c of ['rock', 'boulder', 'log1', 'log2', 'plank_h', 'plank_v']) { const e = man['tex_' + c]; if (e && e.disp) disp[c] = GD.dispMap(new Uint8Array(fs.readFileSync(new URL(e.disp, base))), e.dispN); }
  return { art: { T, man, ground, disp }, GD, man, fs, base };
}
const GLART = isNode ? await glArtFake() : null, GLPROPS = isNode ? await import('../engine/gl-props.js') : null, GLDRESS = isNode ? await import('../engine/gl-dress.js') : null, DEV_PREP = isNode ? await loadJSON('../levels/dev_prep.json') : null;
const glCanvas = () => ({ clientWidth: 800, clientHeight: 450, width: 800, height: 450, style: {}, getContext: () => null, addEventListener() {} });
test('webgl relief (headless, with / without art): every relief patch (rock rows, boulder fields, ledges, roots) is one mesh built from the physics height grid: every vertex within 5 mm of the lane surface + patch height a tyre meets; the same geometry on every tier', ['render', 'smoke'], check => {
  const rows = [];
  for (const [id, lv, withArt] of [['level03', LEVELS.level03, true], ['dev_rocks', DEV_ROCKS, true], ['level01', LEVELS.level01, false]]) {   // (the node test 'relief: mesh = physics' covers every level)
    const phys = new PhysicsWorld(lv), st = { ...phys.getStatic(), bridges: lv.bridges || [] }, G = new GLMOD.RendererGL(glCanvas(), { headless: true, atmo: 'day' });
    if (withArt) G.art = GLART.art;
    G.setLevel(st);
    const TRN = G.terrain, R = phys.relief, objs = G.reliefObjs || [];
    let e = 0, nv = 0, tris = 0, under = 0;
    for (const o of objs) {
      const P = o.geometry.attributes.position.array, n0 = o.userData.n0; tris += o.geometry.index.count / 3;
      for (let k = 0; k < n0; k++) {
        const x = P[3 * k], y = P[3 * k + 1], z = P[3 * k + 2], h = REL.reliefAt(R, x, z), want = TRN.surfY0(x, z) + h;
        e = Math.max(e, Math.abs(y - want)); nv++; if (y < want - 1e-4 && h > 1e-3) under++;
      }
    }
    check(`${id} ${withArt ? 'art' : 'plain'}: one mesh per patch (${R.patches.length}); every vertex within ${RELIEF_MM} mm of lane surface + patch height; no rock vertex under it`, objs.length === R.patches.length && e <= RELIEF_MM / 1000 && under === 0 && objs.every(o => o.material && (o.castShadow || o.userData.cls === 'log1')), `${objs.length} meshes, ${nv} vertices, max ${n2(e * 1000)} mm, ${under} under`);
    // tiers change materials / shadows only: rebuilt on LOW the geometry is the same
    rows.push(`${id}: ${objs.length} meshes, ${tris} triangles, max ${n2(e * 1000)} mm`);
    if (id === 'dev_rocks') { const G2 = new GLMOD.RendererGL(glCanvas(), { headless: true, atmo: 'day' }); G2.art = GLART.art; G2.setQuality && G2.setQuality('low'); G2.setLevel(st);
      const same = (G2.reliefObjs || []).length === objs.length && objs.every((o, i) => { const a = o.geometry.attributes.position.array, b = G2.reliefObjs[i].geometry.attributes.position.array; if (a.length !== b.length) return false; for (let k = 0; k < a.length; k += 97) if (a[k] !== b[k]) return false; return true; });
      check(`${id}: the relief geometry is the same on the low tier`, same); }
  }
  check.report('webgl relief', rows.join(' | '));
});

test('webgl detail (headless, art + displacement): boulders, wood logs, rock-strip stones, bridge deck and tyre treads stay within -7 % / +2 % of the physics shape where a tyre or the chassis touches; trail top + the rim strip of the rock face are never displaced; displacement maps small', ['render', 'smoke'], check => {
  const { art, GD, man, fs, base } = GLART, TOL = GD.TOL, jit = TUNING.render.gl.boulderJit;
  for (const c of ['rock', 'boulder', 'log1', 'log2', 'plank_h', 'plank_v']) {
    const e = man['tex_' + c]; check(`displacement map ${c}: present, ${e && e.dispN}² bytes, ≤ 32 KB`, !!(e && e.disp && art.disp[c]) && fs.statSync(new URL(e.disp, base)).size <= 32768);
  }
  const W = { b: [0, 0, 0], l: [0, Infinity, -Infinity, 0], s: [0, -Infinity, 0], f: [0, 0], t: [0, 0], d: [0, -Infinity, Infinity], ty: [0, -Infinity, Infinity] };
  let zOut = 0, why = '', rowMeshes = 0;
  for (const id of Object.keys(LEVELS)) {
    const lv = LEVELS[id], phys = new PhysicsWorld(lv), st = { ...phys.getStatic(), bridges: lv.bridges || [] };
    const G = new GLMOD.RendererGL(glCanvas(), { headless: true, atmo: 'night' }); G.art = art; G.setLevel(st);
    rowMeshes += (G.reliefObjs || []).filter(o => phys.relief && phys.relief.patches[o.userData.patch].kind === 'row').length;
    run(phys, 1, () => {});
    const dyn = phys.getDynamic(); G._logs(dyn.logs); G._planks(dyn.planks);
    const T = G.terrain.trail, rim = T.rim ?? 2.85;
    dyn.logs.forEach((l, i) => {
      const d = phys.logDefs[i] || {}, o = G.logObjs[i], rock = /rock|stone|boulder/.test(d.surface || ''), strip = rock && d.z0 == null && d.z1 == null;
      const P = o.geometry.attributes.position.array;
      if (rock && !strip) {                                             // boulder (disp): the existing fit rule (−2 jit .. +0.6 jit)
        const f = GLG.boulderFit(o.geometry, l.r, o.userData.rest); W.b[0]++; W.b[1] = Math.max(W.b[1], f.out / l.r); W.b[2] = Math.min(W.b[2], f.inn / l.r);
      } else if (strip) {                                               // stones: the top never above the circle + 2 %, the crown meets it
        let hi = -Infinity, crown = -Infinity;
        const ca = Math.cos(l.a), sa = Math.sin(l.a);
        for (let k = 0; k < P.length; k += 3) {
          const wx = l.x + P[k] * ca - P[k + 1] * sa, wy = l.y + P[k] * sa + P[k + 1] * ca, gy = G.terrain.surfY(wx, P[k + 2]);
          if (P[k + 1] > -0.35 * l.r && !(wy < gy + 0.03)) hi = Math.max(hi, Math.hypot(P[k], P[k + 1]) / l.r - 1);   // above the drawn ground (flattened feet excluded)
          crown = Math.max(crown, P[k + 1] / l.r - 1);
        }
        W.s[0]++; W.s[1] = Math.max(W.s[1], hi); W.s[2] = Math.min(W.s[2] || 0, crown);
      } else {                                                          // wood: bark band in the contact zone within TOL; inside the span
        const U = o.geometry.userData; W.l[0]++;
        for (let v = 0; v < P.length / 3; v++) {
          const k = 3 * v, z = P[k + 2];
          if (z < U.z0 - 1e-6 || z > U.z1 + 1e-6) { zOut++; why = `${id} log ${i} z ${z.toFixed(3)}`; }
          if (v >= U.band) continue;
          const a = Math.atan2(P[k + 1], P[k]), ws = -Math.cos(a - U.down);
          if (ws > -0.35 && Math.abs(z) <= U.trail) { const q = Math.hypot(P[k], P[k + 1]) / l.r - 1; W.l[1] = Math.min(W.l[1], q); W.l[2] = Math.max(W.l[2], q); W.l[3]++; }
        }
      }
    });
    // trail top: exactly the shared surface (never displaced); dense rock faces: the rim strip (faceTop) undisplaced
    for (const c of G.chunks) {
      const Pt = c.geo.attributes.position.array;
      for (let ii = 0; ii <= c.i1 - c.i0; ii += 3) for (let j = 0; j < c.nz; j += 4) {
        const k = 3 * (ii * c.nz + j), z = G.edgeL.unwarp(Pt[k + 2], G.edgeL.off(Pt[k], Pt[k + 2] > 0 ? 1 : -1)), az = Math.abs(z),   // drawn edge line: back to the physics row
        y = G.terrain.nodeY(c.g, c.i0 + ii, az > rim ? Math.sign(z) * rim : z) - (az > rim ? TRAILMOD.edgeDrop(T, z) : 0);
        W.t[0]++; W.t[1] = Math.max(W.t[1], Math.abs(Pt[k + 1] - y));
      }
      if (!c.dense) continue;
      const F = c.fgeo.attributes.position.array, GDp = TUNING.render.gl.disp;
      for (let k = 0; k < F.length; k += 3) { const yTop = G.terrain.surfY(F[k], rim); if (yTop - F[k + 1] < GDp.faceTop - 0.01) { W.f[0]++; const zr = rim + G.edgeL.off(F[k], 1); if (F[k + 2] < zr - 1e-4 || F[k + 2] > zr + (T.dropW || 0.3) + 1e-4) W.f[1]++; } }
    }
    for (const B of G.bridgeObjs) for (const D of B.decks) {          // deck boards: tops (up-facing) never above the physics plank, sunk ≤ 1.2 cm
      const Pg = D.geometry.attributes.position.array, Ng = D.geometry.attributes.normal.array, hh = (B.def.thickness ?? 0.14) / 2;
      for (let k = 0; k < Pg.length; k += 3) { W.d[1] = Math.max(W.d[1], Pg[k + 1] - hh); if (Ng[k + 1] > 0.95 && Pg[k + 1] > hh - 0.03) { W.d[0]++; W.d[2] = Math.min(W.d[2], Pg[k + 1] - hh); } }
    }
  }
  // tyres: every truck, its tyre art, the crown band (lug grooves sunk in, never out)
  for (const [vid, cfg] of Object.entries(VEH_P2)) {
    const ph = new PhysicsWorld(LEVELS_P2.level01), car = new Vehicle(ph, cfg, LEVELS_P2.level01.spawn), G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = art;
    G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    const ty = G.truck.wheels[0].userData.spin.children.find(o => o.name === 'tyre'), g = ty.geometry, p = g.userData.params, Pp = g.attributes.position.array, K = g.userData.kind;
    for (let v = 0; v < K.length; v++) { if (K[v] !== 1) continue; const k = 3 * v, q = Math.hypot(Pp[k], Pp[k + 1]) / p.radius - 1; W.ty[1] = Math.max(W.ty[1], q); if (Math.abs(Pp[k + 2]) < p.crownZ) { W.ty[0]++; W.ty[2] = Math.min(W.ty[2], q); } }
    check(`${vid}: tyre art ${cfg.look && cfg.look.tyreArt || 'default'} in the manifest, rim built`, !!man['wheel_face' + (cfg.look && cfg.look.tyreArt ? '_' + cfg.look.tyreArt : '')] && !!ty.children.find(o => o.name === 'rim'));
  }
  const pc = x => (x * 100).toFixed(1);
  console.log(`      boulders ${W.b[0]} (+${pc(W.b[1])} / ${pc(W.b[2])} %), wood logs ${W.l[0]} (${W.l[3]} contact vertices ${pc(W.l[1])} .. +${pc(W.l[2])} %), stones strips ${W.s[0]} (top max +${pc(W.s[1])} %, crown min ${pc(W.s[2])} %), top ${W.t[0]} samples max ${W.t[1].toExponential(1)} m, rock-face rim strip ${W.f[0]} (${W.f[1]} off), deck ${W.d[0]} (${(W.d[2] * 100).toFixed(2)} .. +${(W.d[1] * 100).toFixed(2)} cm), tyre crown ${W.ty[0]} (${pc(W.ty[2])} .. +${pc(W.ty[1])} %)`);
  check('boulders (displaced): contact zone within +0.6 / −2 jit r', W.b[0] > 5 && W.b[1] <= jit * 0.6 + 1e-6 && W.b[2] >= -2 * jit - 1e-6);
  check('wood logs: contact-zone bark within −7 / +2 % r, nothing past the physics span', W.l[0] > 5 && W.l[3] > 1000 && W.l[1] >= TOL.lo - 1e-6 && W.l[2] <= TOL.hi + 1e-6 && zOut === 0, why);
  // step 6c: bedded rock rows are ground (relief meshes built from the physics heights: 'webgl relief' holds them to 5 mm); a
  // rock strip that is still a log body keeps the old fit rule
  check('rock-strip stones: bedded rows are drawn as relief meshes (exact: webgl relief); a strip still drawn as a log: top never above the circle + 2 %, the crown reaches it within −7 %', W.s[0] + rowMeshes > 5 && (W.s[0] === 0 || (W.s[1] <= TOL.hi + 1e-6 && W.s[2] >= TOL.lo - 1e-6)), `${rowMeshes} relief row meshes, ${W.s[0]} log strips`);
  check('trail top = the shared surface (never displaced; 1 mm: Float32 z through the edge-line warp)', W.t[0] > 1000 && W.t[1] < 1e-3);
  check('dense rock faces exist; their rim strip (faceTop) is undisplaced', W.f[0] > 50 && W.f[1] === 0);
  check('bridge deck boards: never above the physics plank top, board tops sunk ≤ 1.2 cm', W.d[0] > 100 && W.d[1] <= 1e-6 && W.d[2] >= -0.012 - 1e-6);
  check('tyre tread: never past the physics radius, crown within −7 %', W.ty[0] > 500 && W.ty[1] <= 1e-6 && W.ty[2] >= TOL.lo - 1e-6);
});
// regression: "Cannot read properties of undefined (reading 'array') at _chunkY" (draw): with art, a rock-wall chunk's dense face
// geometry (_rockFace) has no uv / colour; the rut re-shape in draw (ruts dug near the truck, or reset on respawn / tow) re-ran
// _chunkY on it. Each level: drive a moment, then the same rut re-shape on every chunk (dense ones included) + a respawn-style rut reset.
test('webgl ruts re-shape (headless, art): draw re-shapes the chunks near the truck after ruts change (driving, respawn / tow reset) without throwing, rock-wall chunks included', ['render', 'smoke'], check => {
  let dense = 0;
  for (const id of Object.keys(LEVELS)) {
    const lv = LEVELS[id], phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
    const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = GLART.art;
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    dense += G.chunks.filter(c => c.dense).length;
    let err = null;
    try {
      run(phys, 0.3, () => {});
      const dyn = phys.getDynamic(), v = car.getState();
      for (const c of G.chunks) {                                          // the truck beside each chunk, ruts just changed
        G._rutDirty = true; G._rutT = 1;
        G.draw({ vehicle: { ...v, x: (c.x0 + c.x1) / 2 }, dyn, dt: 1 / 60, cam: '2.5D' });
      }
      G._rutDirty = true; G._rutT = 1; G.draw({ vehicle: v, dyn: { ...dyn, ruts: { ...dyn.ruts, ver: dyn.ruts.ver + 1 } }, dt: 1 / 60, cam: '2.5D' });   // respawn / tow: new rut version
    } catch (e) { err = e; }
    check(`${id}: rut re-shape draws`, !err, err && String(err.stack || err).split('\n').slice(0, 2).join(' '));
  }
  check('some level has a dense rock-wall chunk (the case that threw)', dense > 0, dense);
  { // partial re-shape (only the dug columns, row normals, ≤ rutChunks per frame) = a full re-shape of the same chunks
    const lv = LEVELS.level01, phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
    const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = GLART.art;
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    run(phys, 0.2, () => {});
    const dyn = phys.getDynamic(), v0 = car.getState(), R = dyn.ruts, g0 = G.terrain.ground, nz = G.terrain.trail.nz;
    const v = { ...v0, x: G.chunks.find(c => !c.dense && c.x1 > v0.x + 3).x1 };   // truck at a chunk joint (two chunks share that column)
    const runs = g0.map((g, run) => ({ run, d: new Float32Array(g.base.length * nz) })), ticks = [];
    let ver = 1e6, worst = 0, worstN = 0, done = 0;
    for (let t = 0; t < 6; t++) {                                       // dig 0.6 m patches every 2.75 m within ±5.8 m (several chunks) a little deeper each tick
      for (const r of runs) { const B = g0[r.run].base; for (let i = 0; i < B.length; i++) { const u = B[i][0] - v.x, dx = Math.abs(u - 2.75 * Math.round(u / 2.75)); if (dx < 0.3 && Math.abs(u) < 5.8) for (let l = 1; l < nz - 1; l++) r.d[i * nz + l] += 0.01 * (1 + (l % 3)); } }
      G._rutDirty = true; G._rutT = 1; G.draw({ vehicle: v, dyn: { ...dyn, ruts: { ...R, nz, ver: ++ver, runs } }, dt: 1 / 60, cam: '2.5D' });
      ticks.push(G.chunks.filter(c => c.rutted).length);
    }
    for (let k = 0; k < 4; k++) { G._rutDirty = true; G._rutT = 1; G.draw({ vehicle: v, dyn: { ...dyn, ruts: { ...R, nz, ver, runs } }, dt: 1 / 60, cam: '2.5D' }); }   // the deferred chunks catch up
    for (const c of G.chunks.filter(c => c.rutted)) {
      const keep = [c.geo, c.fgeo].map(g => [g.attributes.position.array.slice(), g.attributes.normal.array.slice()]);
      G._chunkY(c); done++;
      [c.geo, c.fgeo].forEach((g, k) => { const [P, N] = keep[k]; for (let q = 0; q < P.length; q++) { worst = Math.max(worst, Math.abs(P[q] - g.attributes.position.array[q])); worstN = Math.max(worstN, Math.abs(N[q] - g.attributes.normal.array[q])); } });
    }
    check('partial rut re-shape = full re-shape (positions < 0.01 mm, normals < 1e-4)', done > 0 && worst < 1e-5 && worstN < 1e-4, `${done} chunks, worst ${worst.toExponential(2)} m, normal ${worstN.toExponential(2)}`);
    check(`≤ rutChunks (${TUNING.render.gl.rutChunks}) chunks re-shaped per frame`, ticks.every((n, i) => n - (ticks[i - 1] || 0) <= TUNING.render.gl.rutChunks), ticks.join(' '));
  }
});
test('webgl mud fx tiers + marker post (headless): spinning in mud HIGH throws the same clumps as before (rate x1, cap = the pool), MED / LOW fewer and capped; the trail marker post is never a random edge prop (it is the stage / checkpoint post)', ['render', 'smoke'], check => {
  const lv = LEVELS.level01, phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
  const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = GLART.art;
  G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
  const v0 = car.getState(), v = { ...v0, speed: 0.4, vx: 0.4, wheels: v0.wheels.map(w => ({ ...w, grounded: true, surface: 'mud', slip: 4 })) }, TT = TUNING.render.gl.tiers, n = {};
  for (const t of ['high', 'med', 'low']) {
    G.q.T = TT[t]; G.dust.n = 0; let spawned = 0; const sp = G.dust.spawn.bind(G.dust); G.dust.spawn = (...a) => { spawned++; return sp(...a); };
    for (let f = 0; f < 240; f++) G._emit(v, 1 / 60); G.dust.spawn = sp; n[t] = spawned;
  }
  const want = 4 * Math.floor(4 * Math.min(30, (4 - 0.6) * 9));   // 4 s x 4 tyres at the full clump rate
  check('HIGH: mud rate x1 (unchanged)', TT.high.mud === 1 && TT.high.mudCap >= TUNING.render.gl.fx && Math.abs(n.high - want) <= 4, `${n.high} clumps, want ~${want}`);
  check('MED / LOW throw fewer mud clumps', n.med < n.high * 0.75 && n.low < n.med, JSON.stringify(n));
  let posts = 0, objs = 0;
  for (const id of Object.keys(LEVELS)) { const L = LEVELS[id], P = new PhysicsWorld(L), R = new GLMOD.RendererGL(glCanvas(), { headless: true }); R.art = GLART.art;
    R.setLevel({ ...P.getStatic(), bridges: L.bridges || [] }); if (!R.props) continue; for (const o of R.props.items.objects) { objs++; if (o.bk === 'post') posts++; } }
  check('no marker post among the random edge objects', objs > 0 && posts === 0 && !('post' in TUNING.render.gl.props.obj.mix), `${posts} of ${objs}`);
});
test('webgl winch rope (headless): the drawn rope never passes through the drawn ground (taut: bends over crests / the trail edge; slack: sags and lies on the ground), ends at the drum + the anchor ring', ['render', 'smoke'], check => {
  let n = 0;
  for (const id of Object.keys(LEVELS)) {
    const lv = LEVELS[id]; if (!(lv.anchors || []).length) continue;
    const phys = new PhysicsWorld(lv), G = new GLMOD.RendererGL(glCanvas(), { headless: true });
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] });
    for (const a of lv.anchors) for (const back of [6, 14]) for (const extra of [0, 3]) {
      const mx = a.x - back, my = phys.groundAt(mx) + 0.6, chord = Math.hypot(a.x - mx, a.y - my);
      const W = { attached: true, mx, my, ax: a.x, ay: a.y, length: chord + extra, tension: extra ? 0 : 1, maxPull: 1 };
      const P = G.ropePath(W, 0.3); n++;
      let under = 0, onG = 0, len = 0;
      for (let i = 1; i < P.length; i++) len += Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1], P[i][2] - P[i - 1][2]);
      for (let i = 1; i < P.length - 1; i++) { const gy = G._groundAt(P[i][0], P[i][2]); under = Math.max(under, gy - P[i][1]); if (P[i][1] - gy < 0.03) onG++; }
      const tag = `${id} anchor x ${a.x} from ${back} m back, ${extra ? 'slack +3 m' : 'taut'}`;
      check(`${tag}: never under the ground`, under <= 0.002, `${(under * 100).toFixed(1)} cm under`);
      const ring = G.anchorObjs[lv.anchors.indexOf(a)].children.find(o => o.geometry && o.geometry.type === 'TorusGeometry'), RP = ring && ring.position;
      check(`${tag}: ends at the drum + the anchor ring (= the physics rope end, ropeEndZ)`, Math.hypot(P[0][0] - mx, P[0][1] - my) < 1e-6 && RP && Math.hypot(P.at(-1)[0] - RP.x, P.at(-1)[1] - RP.y, P.at(-1)[2] - RP.z) < 1e-6 && Math.abs(RP.z - TRAILMOD.ropeEndZ(TRAIL)) < 1e-6 && RP.x === a.x && RP.y === a.y);
      if (extra) check(`${tag}: slack lies on the ground`, onG >= 3, `${onG} points on the ground`);
      else check(`${tag}: taut = no sag (as long as the chord, longer only over a crest)`, len >= chord - 0.05 && onG <= P.length - 2, `len ${len.toFixed(2)} chord ${chord.toFixed(2)}`);
    }
  }
  check('rope cases ran', n >= 8, n);
  // over obstacles: a rope laid across every log (rock strip, boulder, wood) never passes through it (circle + 3 %) or the ground
  let crossed = 0, worst = 0, at = '';
  for (const id of Object.keys(LEVELS)) {
    const lv = LEVELS[id], phys = new PhysicsWorld(lv), G = new GLMOD.RendererGL(glCanvas(), { headless: true });
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); run(phys, 0.5, () => {});
    const logs = phys.getDynamic().logs; G._logs(logs);
    logs.forEach((l, i) => {
      const d = phys.logDefs[i] || {}, zc = d.z0 != null || d.z1 != null ? ((d.z0 ?? -2.8) + (d.z1 ?? 2.8)) / 2 : 0;
      G.rope.userData.zA = zc;                                         // rope along the log's own z (crosses its span)
      for (const extra of [0, 2]) {
        const mx = l.x - 4, ax = l.x + 4, my = phys.groundAt(mx) + 0.6, ay = phys.groundAt(ax) + 0.4;
        const P = G.ropePath({ mx, my, ax, ay, length: Math.hypot(ax - mx, ay - my) + extra }, zc);
        for (let k = 1; k < P.length - 1; k++) {
          const ob = G._obstTop(P[k][0], P[k][2]), top = Math.max(G._groundAt(P[k][0], P[k][2]), ob);
          if (ob > G._groundAt(P[k][0], P[k][2])) crossed++;
          if (top - P[k][1] > worst) { worst = top - P[k][1]; at = `${id} log ${i} (${d.surface}, x ${l.x.toFixed(1)})`; }
        }
      }
    });
  }
  check('ropes laid across logs pass over them (rock strips, boulders, wood logs)', crossed > 50, crossed);
  check('the rope never cuts a log or the ground', worst <= 0.002, `${(worst * 100).toFixed(1)} cm under at ${at}`);
});
// ---- winch rope bends: the physics pull runs along the drawn rope's segment at the truck ---------------------------------------
test('winch rope bends: over a ledge crest and over an obstacle (wood log, boulder) the physics rope path = the drawn rope hull (same bend points), the pull runs along its segment at the truck (up over the obstacle), and the winch gets the truck over without a snap', ['winch', 'full'], check => {
  const cases = [];
  const W0 = 20, H = 1.8, top = W0 + H / Math.tan(55 * Math.PI / 180);
  cases.push({ name: 'ledge 55° x 1.8 m', lvl: { ground: [{ surface: 'rock', points: [[-200, 0], [W0, 0], [top, H], [W0 + 200, H]] }], anchors: [{ x: top + 7, y: H + 0.6 }] }, x: W0 - 1 - CFG.winch.mount[0], past: top + 0.3 });
  cases.push({ name: 'wood log r 0.42', lvl: { ground: [{ surface: 'rock', points: [[-200, 0], [400, 0]] }], logs: [{ x: 20, y: 0.38, r: 0.42, surface: 'wood', length: 6 }], anchors: [{ x: 26, y: 0.1 }] }, x: 20 - 2.3 - CFG.winch.mount[0], past: 20.6, gas: 0.4 });
  cases.push({ name: 'boulder r 0.6 (z -3..0)', lvl: { ground: [{ surface: 'rock', points: [[-200, 0], [400, 0]] }], logs: [{ x: 20, y: 0.5, r: 0.6, surface: 'rock', density: 2600, length: 1.6, embed: 0.1, z0: -3, z1: 0 }], anchors: [{ x: 28, y: 0.6 }] }, x: 20 - 2.8 - CFG.winch.mount[0], past: 20.8, z: 0.9 });
  const rows = [];
  for (const cs of cases) {
    const { phys, car } = make(clone(cs.lvl), { x: cs.x, y: 0 }, CFG);
    if (cs.z) { car.z = cs.z; car._lateralSync(); }
    shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', fourWD: true, lockF: true, lockR: true });
    run(phys, 1);
    car.controls.winch = 1; run(phys, 0.05);
    const wn = car.winch;
    check(`${cs.name}: hooked`, wn.attached);
    if (!wn.attached) continue;
    // drawn rope (GL headless, live logs) vs the physics path: the same hull (bend points) and the pull along its first segment
    const G = new GLMOD.RendererGL(glCanvas(), { headless: true });
    G.setLevel({ ...phys.getStatic(), bridges: [] }); G._logs(phys.getDynamic().logs);
    const st = car.getState(); G.ropePath(st.winch, car.z);
    const gh = G._rhu, P = wn.path(wn.mountWorld(), wn.anchorWorld()), ph = wn._hu, dx = st.winch.ax - st.winch.mx;
    let dMax = 0; const nb = Math.min(gh.n, ph.n);
    for (let i = 0; i < nb; i++) dMax = Math.max(dMax, Math.hypot((gh[i][0] - ph[i][0]) * dx, gh[i][1] - ph[i][1]));
    const gx = (gh[1][0] - gh[0][0]) * dx, gy = gh[1][1] - gh[0][1], ang = Math.abs(Math.atan2(gy, gx) - Math.atan2(P.uy, P.ux)) * 180 / Math.PI;
    const chordUy = (st.winch.ay - st.winch.my) / Math.hypot(dx, st.winch.ay - st.winch.my);
    check(`${cs.name}: the rope bends (hull has a bend point) and the physics hull = the drawn hull (<= 5 cm), pull direction = the drawn first segment (<= 1°)`,
      ph.n >= 3 && gh.n === ph.n && dMax <= 0.05 && ang <= 1, `bends physics ${ph.n - 2} / drawn ${gh.n - 2}, max point gap ${n3(dMax)} m, pull ${n2(Math.atan2(P.uy, P.ux) * 57.3)}° vs drawn ${n2(Math.atan2(gy, gx) * 57.3)}° (chord ${n2(Math.asin(chordUy) * 57.3)}°)`);
    check(`${cs.name}: the pull leaves the truck above the straight chord (it runs up over the bend)`, P.uy > chordUy + 0.02, `pull uy ${n3(P.uy)} vs chord ${n3(chordUy)}`);
    // rope only (a log taller than ~ the tyre radius: winch + gas 0.4): reels the truck over, never snaps
    let t = null, Tmax = 0; car.controls.throttle = cs.gas || 0;
    run(phys, 60, i => { Tmax = Math.max(Tmax, wn.tension); if (wn.broken) return false; const s = car.getState(); if (Math.min(...s.wheels.map(w => w.x)) > cs.past) { t = (i + 1) * FIXED_DT; return false; } });
    rows.push(`${cs.name} ${t ? n2(t) + ' s' : 'no pass'}${wn.broken ? ' SNAP' : ''} Tmax ${n2(Tmax / 1000)} kN`);
    check(`${cs.name}: the winch (${cs.gas ? 'gas ' + cs.gas : 'rope only'}) gets every wheel past it, no snap`, t != null && !wn.broken, rows.at(-1));
  }
});
test('webgl edge props (headless): seeded per level (same twice, bushes + objects too), drawn edge line inward <= the tyre gap - inKeep (none near obstacles), outward <= line.out, crumble <= edgeMax past it, stones outside the tyre track, grass / roots / stumps never on the trail top (none on rock), debris + lying twigs on the trail top only (no digging / water ground), roots rootW wide, LOW draws fewer, twig sheet cut apart, triangle budget', ['render', 'smoke'], check => {
  const { art, man } = GLART, P = TUNING.render.gl.props, T = TRAIL, rim = T.rim, PR = GLPROPS;
  const its = (man.props && man.props.items) || [], rects = its.map(i => i.rect);
  const overlap = rects.some((a, i) => rects.some((b, j) => j > i && a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3]));
  check('props atlas: 10 debris, stump, 2 roots, >= 8 separate twigs, 10 bushes, 2 branches, 4 objects, no overlapping rects', ['debris', 10, 'stump', 1, 'rootHang', 1, 'rootSide', 1, 'bushWaist', 2, 'bushKnee', 2, 'bushLarge', 1, 'scrub', 1, 'deadBush', 1, 'fern', 1, 'tussock', 2, 'branch', 2, 'post', 1, 'cairn', 1, 'drum', 1, 'tyre', 1].every((k, i, A) => i % 2 || its.filter(t => t.kind === k).length === A[i + 1]) && its.filter(t => t.kind === 'twig').length >= 8 && !overlap,
    `${its.length} items, twigs ${its.filter(t => t.kind === 'twig').length}, overlap ${overlap}`);
  const build = id => { const lv = LEVELS[id], phys = new PhysicsWorld(lv), G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = art; G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [], water: lv.water || [] }); return { G, phys, lv }; };
  const sig = G => { let h = 0; G.props.group.traverse(o => { if (!o.geometry) return; const a = o.isInstancedMesh ? o.instanceMatrix.array : o.geometry.attributes.position.array; for (let i = 0; i < a.length; i += 7) h = (h * 31 + Math.round(a[i] * 1000)) | 0; }); return h; };
  const bad = [], cnt = { grass: 0, roots: 0, debris: 0, stones: 0, stumps: 0, twigs: 0, bushes: 0, objects: 0 }, kinds = new Set(), perLevel = []; let tilted = 0;
  let edgeLo = Infinity, edgeHi = -Infinity, inMax = 0, triMax = 0, lowShare = 0, n = 0;
  for (const id of Object.keys(LEVELS)) {
    const { G, phys, lv } = build(id), E = G.props, TR = G.terrain, surfAt = (x, z) => { let g = null, by = -Infinity; for (const r of TR.ground) { const b = r.base; if (b.length < 2 || x < b[0][0] || x > b[b.length - 1][0]) continue; const y = TR.surfY(x, z); if (y > by) { by = y; g = r; } } return g ? g.surface : ''; };
    if (sig(build(id).G) !== sig(G)) bad.push(`${id}: not deterministic`);
    const EL = E.EL, off = (x, z) => EL.offD(x, z > 0 ? 1 : -1), zPhys = (x, z) => EL.unwarp(z, off(x, z));
    for (let x = TR.ground[0].base[0][0]; x < TR.ground[TR.ground.length - 1].base.slice(-1)[0][0]; x += 0.07) for (const s of [1, -1]) { const e = EL.off(x, s); edgeLo = Math.min(edgeLo, e); edgeHi = Math.max(edgeHi, e);
      if (e < -1e-6 && (lv.logs || []).some(l => Math.abs(l.x - x) < (l.r || 0.3) + 0.3)) bad.push(`${id}: inward edge at a log x ${n2(x)}`); }
    inMax = Math.max(inMax, EL.inMax);
    for (const st of E.items.stones) if (Math.abs(st.z) > rim - 0.3 && Math.abs(st.z) < rim + 0.3 && st.y > TR.surfY(st.x, Math.sign(st.z) * rim) - 0.05 && Math.abs(st.z) - st.r < EL.zA - 1e-6) bad.push(`${id}: stone in the tyre track x ${n2(st.x)}`);
    // crumble: every vertex on / above the rim top lies within rim + edgeMax; none of it inside the trail top below the drawn surface
    E.group.traverse(o => {
      if (o.userData.kind !== 'crumble') return;
      const p = o.geometry.attributes.position.array;
      for (let i = 0; i < p.length; i += 3) { const x = p[i], y = p[i + 1], az = Math.abs(p[i + 2]), zr = Math.sign(p[i + 2]) * rim, top = Math.max(TR.surfY(x - 0.003, zr), TR.surfY(x + 0.003, zr));   // Float32 x at a ground step
        const zr0 = rim + off(x, p[i + 2]), zp = zPhys(x, p[i + 2]);
        if (y >= top - 0.005 && az > zr0 + P.edgeMax + 0.01) bad.push(`${id}: crumble edge at |z| ${n3(az)} x ${n2(x)}`);
        if (Math.abs(zp) < rim - 0.03 && y < Math.min(TR.surfY(x - 0.003, zp), TR.surfY(x + 0.003, zp)) - 0.004) bad.push(`${id}: crumble below the trail top at x ${n2(x)} z ${n3(p[i + 2])} zp ${n3(zp)} dy ${n3(y - TR.surfY(x, zp))}`); }
      const tri = o.geometry.index.count / 3; triMax = Math.max(triMax, tri);
    });
    for (const g of E.items.grass) { cnt.grass++; if (Math.abs(g.z) < rim + off(g.x, g.z) - 1e-6) bad.push(`${id}: grass on the trail top x ${n2(g.x)}`); if (/rock|stone|boulder/.test(surfAt(g.x, 0))) bad.push(`${id}: grass on rock x ${n2(g.x)}`); }
    for (const r of E.items.roots) { cnt.roots++; if (r.w < P.rootW[0] - 1e-9 || r.w > P.rootW[1] + 1e-9) bad.push(`${id}: root ${n2(r.w)} m`); if (/rock|stone|boulder/.test(surfAt(r.x, 0))) bad.push(`${id}: root on rock`); }
    for (const t of E.items.stumps) { cnt.stumps++; if (Math.abs(t.z) <= rim + off(t.x, t.z)) bad.push(`${id}: stump on the trail`); }
    // bushes: never on the trail top / tyre track, base never above the rim top; near (foreground) = low kinds, <= nearMax, top under
    // the rig line on screen; ferns on forest palettes only. Objects: far side, clear of logs / bridges / signs / water, all kept on LOW
    const BU = P.bush, OB = P.obj, pal = (lv.scenery && lv.scenery.pal) || 'forest', lvObjs = [...(lv.logs || []).map(l => [l.x - (l.r || 0.3), l.x + (l.r || 0.3)]),
      ...(lv.bridges || []).map(b => [Math.min(b.from[0], b.to[0]) - 2.5, Math.max(b.from[0], b.to[0]) + 2.5]), ...(lv.water || []).map(q => [q.x0 - 0.5, q.x1 + 0.5]), ...(lv.signs || []).map(g => [g.x, g.x])];
    let core = 0, nb = 0, no = 0;
    for (const b of E.items.bushes) { cnt.bushes++; nb++; core += b.core ? 1 : 0; kinds.add(b.bk);
      if (Math.abs(b.z) < rim + off(b.x, b.z) - 1e-6) bad.push(`${id}: bush on the trail top x ${n2(b.x)}`);
      if (b.y > TR.surfY(b.x, Math.sign(b.z) * rim) + 1e-6) bad.push(`${id}: bush base above the rim x ${n2(b.x)}`);
      if (b.side > 0 && (b.h > BU.nearMax + 1e-6 || !BU.low.includes(b.bk) || b.y + b.h - b.z * 0.5 > TR.surfY(b.x, 0) - T.half * 0.5 - BU.rigPad + 1e-6)) bad.push(`${id}: near ${b.bk} ${n2(b.h)} m over the rig line x ${n2(b.x)}`);
      if (b.bk === 'fern' && pal !== 'forest') bad.push(`${id}: fern on a ${pal} level`);
      { const hw = Math.max(0.15, b.w / 2), sd = Math.sign(b.z), sa = E.silAt(b.x - hw), sb = E.silAt(b.x + hw), want = sd < 0 && sa != null && sb != null ? Math.atan2(sb - sa, 2 * hw) : Math.atan2(TR.surfY(b.x + hw, sd * rim) - TR.surfY(b.x - hw, sd * rim), 2 * hw);
        if (Math.abs(b.tilt - Math.max(-P.tiltMax, Math.min(P.tiltMax, want))) > 1e-6) bad.push(`${id}: ${b.bk} tilt ${n3(b.tilt)} vs slope ${n3(want)} x ${n2(b.x)}`); else if (Math.abs(want) > 0.12) tilted++; }
      if (lvObjs.some(([a, c]) => b.x > a && b.x < c)) bad.push(`${id}: bush on a log / bridge / water / sign x ${n2(b.x)}`); }
    for (const o of E.items.objects) { cnt.objects++; no++; kinds.add(o.bk);
      if (o.z > -(rim + off(o.x, o.z)) || !o.core) bad.push(`${id}: object ${o.bk} not far side / not kept on LOW`);
      if (lvObjs.some(([a, c]) => o.x + o.w / 2 > a - OB.clear && o.x - o.w / 2 < c + OB.clear)) bad.push(`${id}: ${o.bk} touches a log / bridge / water / sign x ${n2(o.x)}`); }
    // far cards: every base vertex (sway t = 0, behind the far rim) shows under the DRAWN far rim line (silhouette from the built
    // terrain meshes); and the silhouette is >= every far trail-top vertex (y - z sin30) of every chunk
    let silBad = 0, baseBad = 0, baseN = 0;
    for (const c of G.chunks) { const Pp = c.mesh.geometry.attributes.position; for (let i = 0; i < Pp.count; i++) { const z = Pp.getZ(i); if (z > 0.01) continue; const S = E.silAt(Pp.getX(i)); if (S == null || Pp.getY(i) - z * 0.5 > S + 5e-4) silBad++; } }
    E.group.traverse(o => { if (o.userData.kind !== 'cards') return; const Pp = o.geometry.attributes.position, Sw = o.geometry.attributes.sway;
      for (let i = 0; i < Pp.count; i++) { const z = Pp.getZ(i), x = Pp.getX(i); if (Sw.getX(i) > 1e-6 || z > -(rim - 0.05) || o.geometry.index == null) continue; const S = E.silAt(x); if (S == null) continue; baseN++;
        if (Pp.getY(i) - z * 0.5 > S - P.hideM + 2e-3) { baseBad++; if (baseBad < 3) bad.push(`${id}: far card base above the drawn rim line by ${n3(Pp.getY(i) - z * 0.5 - S)} m at x ${n2(x)}`); } } });
    if (silBad) bad.push(`${id}: silhouette under ${silBad} far terrain vertices`);
    perLevel.push(`${id} far bases ${baseN}`);
    if (nb && Math.abs(core / nb - P.lowShare) > 0.15) bad.push(`${id}: LOW keeps ${n2(core / nb)} of the bushes`);
    perLevel.push(`${id} ${nb}/${no}`);
    for (const d of E.items.debris) cnt.debris++;
    cnt.stones += E.items.stones.length; cnt.twigs += E.items.twigs.length;
    E.group.traverse(o => {
      if (o.userData.kind !== 'decals') return;
      const p = o.geometry.attributes.position.array;
      for (let i = 0; i < p.length; i += 3) { const sf = surfAt(p[i], p[i + 2]); if (Math.abs(p[i + 2]) > rim + off(p[i], p[i + 2]) - 0.05 + 0.005 || /ford|water|river|mud|bog|clay/.test(sf)) { bad.push(`${id}: decal off the trail top / on ${sf} at x ${n2(p[i])} z ${n2(p[i + 2])}`); break; } }
    });
    // LOW: drawn share
    let all = 0, low = 0; for (const [m, core, full] of E.cores) { all += full; low += core; } lowShare += all ? low / all : 0; n++;
    E.setLow(true); let lowDrawn = 0; for (const [m] of E.cores) lowDrawn += m.isInstancedMesh ? m.count : m.geometry.drawRange.count; E.setLow(false);
    if (lowDrawn > 0.6 * all) bad.push(`${id}: LOW draws ${lowDrawn}/${all}`);
  }
  // widest rig's outer tyre edge (halfTrack + tyreWidth / 2, as vehicle.js) <= line.tyreZ: the inward bulge never reaches a tyre in the lanes
  const cl = (v, a, b) => Math.min(b, Math.max(a, v)), outer = Math.max(...Object.values(VEH_P2).map(c => (c.track ? c.track / 2 : cl(0.3 * (c.axles[0].mount[0] - c.axles[1].mount[0]), 0.75, 1.15)) + cl(c.wheels.radius * 0.8, 0.32, 0.55) / 2));
  const L = P.line, gap = rim - (T.half + outer);
  check('drawn edge line: tyreZ >= the widest rig, inward <= gap - inKeep, outward <= out', L.tyreZ >= outer - 1e-9 && inMax <= gap - L.inKeep + 1e-9 && edgeLo >= -inMax - 1e-9 && edgeHi <= L.out + 1e-9 && edgeLo < -0.05 && edgeHi > 0.1,
    `widest ${n3(outer)} (tyreZ ${L.tyreZ}), gap ${n3(gap)}, in max ${n3(inMax)}, line ${n3(edgeLo)} .. ${n3(edgeHi)} m`);
  check('props placed per rules on every level (deterministic, edges / banks only, decals on the top)', !bad.length && cnt.grass > 50 && cnt.roots > 10 && cnt.debris > 20 && cnt.stones > 200,
    `${bad.slice(0, 4).join('; ')} | grass ${cnt.grass} roots ${cnt.roots} stumps ${cnt.stumps} debris ${cnt.debris} twigs ${cnt.twigs} stones ${cnt.stones}`);
  check('bushes + objects: per rules (trail top / tyre track free, low foreground under the rig line, ferns forest only, tilted to the (drawn, far) rim slope, far bases under the drawn rim line, objects clear of logs / bridges / signs / water, a few per level, LOW 40 % of bushes, objects kept), every bush kind + >= 3 object kinds used',
    !bad.length && cnt.bushes > 100 && cnt.objects >= 4 && tilted > 5 && ['bushWaist', 'bushKnee', 'bushLarge', 'scrub', 'deadBush', 'fern', 'tussock'].every(k => kinds.has(k)) && ['branch', 'post', 'cairn', 'drum', 'tyre'].filter(k => kinds.has(k)).length >= 3,
    `bushes / objects: ${perLevel.join(', ')}; tilted on slopes ${tilted}; missing ${['bushWaist', 'bushKnee', 'bushLarge', 'scrub', 'deadBush', 'fern', 'tussock', 'branch', 'post', 'cairn', 'drum', 'tyre'].filter(k => !kinds.has(k)).join(' ')}`);
  check('LOW keeps ~lowShare of the props; crumble <= 8.5k triangles per section mesh', Math.abs(lowShare / n - P.lowShare) < 0.15 && triMax <= 8500, `low share ${n2(lowShare / n)}, crumble tris max ${triMax}`);
});
test('webgl dressing (headless): refuel pump at the zone end on a flush pad past the far rim (display green + glow only while filling), paint marks on the drawn surface, level props mapped on the atlas art (no pine art: none drawn), edge-layer props under the wheel radius, antenna on every rig but the wedge (whips on a jolt), Goat cargo bounces up only', ['render', 'smoke'], check => {
  const { art } = GLART, rim = TRAIL.rim, D = GLDRESS, bad = [];
  const lv0 = DEV_PREP, lv = { ...lv0, refuel: [{ x0: 20, x1: 24 }], marks: [{ x: 12, z: -0.6, kind: 'dot' }, { x: 13, z: 0.4, kind: 'arrow' }, { x: 14, z: 0, kind: 'x' }, { x: 15, z: 0.8, kind: 'bar' }] };
  const mk = L => { const phys = new PhysicsWorld(L), G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = art; G.setLevel({ ...phys.getStatic(), bridges: L.bridges || [], water: L.water || [] }); return { G, phys }; };
  const { G } = mk(lv), TR = G.terrain, zA = 0;
  const pm = G.pumps || [];
  if (pm.length !== 1) bad.push(`pumps ${pm.length}`);
  else { const g = pm[0]; if (Math.abs(g.position.x - D.pumpX(lv.refuel[0])) > 1e-6 || Math.abs(g.position.z - D.pumpZ(rim)) > 1e-6 || Math.abs(g.position.y - TR.surfY(g.position.x, -rim)) > 1e-6) bad.push('pump not at the zone end on its pad (rim top)');
    { let pd = null; G.world.traverse(o => { if (o.userData.kind === 'pumpPad') pd = o; }); const P = pd && pd.geometry.attributes.position; let top = 0; if (P) for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i) - g.position.x) < 0.4 && Math.abs(P.getZ(i) - g.position.z) < 0.3) top = Math.max(top, 1 + Math.abs(P.getY(i) - g.position.y)); if (!pd || !(top > 0 && top < 1.01)) bad.push('pump not standing on a flush pad'); }
    G._sceneTick({ x: 22, refuelling: true, wheels: [] }, 1 / 60); const c = g.userData.disp.material.color; if (!(c.g > c.r * 2) || !g.userData.glow.visible) bad.push('pump display not green while filling');
    G._sceneTick({ x: 22, refuelling: false, wheels: [] }, 1 / 60); if (g.userData.glow.visible || g.userData.disp.material.color.g > 0.1) bad.push('pump lit while not filling'); }
  const ms = G.paintMarks || []; if (ms.length !== 4) bad.push(`marks ${ms.length}`);
  for (const m of ms) { const P = m.geometry.attributes.position; for (let i = 0; i < P.count; i++) { const d = P.getY(i) - TR.surfY(P.getX(i), P.getZ(i)); if (d < 0 || d > 0.03) bad.push(`mark ${m.userData.m.kind} ${n3(d)} m off the surface`); } }
  // level props (dev_prep props + propFill) mapped on the GL art; far ones past the far rim; edge layers under the wheel radius
  const E = G.props, want = LX.buildProps(lv0).filter(p => p.kind !== 'pine').length, got = E.items.lvProps.length;
  if (!(got > 0) || got > want) bad.push(`level props ${got} / ${want}`);
  for (const c of E.items.lvProps) { if (c.lvl && c.z < 0 && c.z > -rim && c.h > LX.EDGE_MAX_H + 1e-6) bad.push(`edgeFar ${c.lvl} ${n2(c.h)} m`); }
  // secondary motion: antenna on every rig but the wedge, the Goat carries the can; a jolt whips the tip, the can only hops up
  const cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
  for (const id of Object.keys(VEHICLES)) {
    const cfg = VEHICLES[id], phys = new PhysicsWorld(flat('rock')), car = new Vehicle(phys, cfg, { x: 0, y: 0 }), R = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
    R.setLevel({ ...phys.getStatic(), logDefs: [], bridges: [] }); R.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    const S = R.truck.sec, wedge = (cfg.look || {}).style === 'wedge', goat = (cfg.look || {}).model === 'goat';
    if (!!S.ant === wedge) bad.push(`${id}: antenna ${!!S.ant}`); if (!!S.can !== goat) bad.push(`${id}: cargo ${!!S.can}`);
  }
  let e = D.secStep(null, { vx: 0, vy: 0, angle: 0 }, 1 / 60), tip = 0, cmin = 0;
  for (let i = 0; i < 30; i++) { e = D.secStep(e, { vx: i < 10 ? i * 0.15 : 1.5, vy: 0, angle: 0 }, 1 / 60); tip = Math.min(tip, e.aX.x); cmin = Math.min(cmin, e.cY.x); }
  if (!(tip < -0.01)) bad.push(`antenna tip ${n3(tip)} on a launch`);
  check('pump, marks, level props, antenna / cargo', 'as described', bad.length ? bad.slice(0, 6).join('; ') : `ok: level props ${got} / ${want}, tip ${n3(tip)} m`, !bad.length);
});
test('webgl tyre treads: the tread lug count = the face shoulder lug count (whole copies, a tread lug under each shoulder lug); the art squeeze is reported', ['render', 'smoke'], check => {
  const { man } = GLART, TW = TUNING.render.gl;
  for (const vid of Object.keys(VEH_P2)) {
    const cfg = VEH_P2[vid], k = cfg.look && cfg.look.tyreArt ? '_' + cfg.look.tyreArt : '', e = man['wheel_tread' + k], f = man['wheel_face' + k];
    if (!e || !f) { check(`${vid}: tyre art`, false, 'wheel_tread' + k); continue; }
    const r = cfg.wheels.radius, w = Math.min(0.55, Math.max(0.32, r * 0.8)), base = { radius: r, width: w, seg: TW.wheelSeg, bulge: TW.bulge, crown: TW.crown, crownDrop: TW.crownDrop, shoulderN: TW.shoulderN, splitDeg: TW.splitDeg, hole: f.hole, lugDepth: 0, treadAspect: e.aspect };
    const nat = GLW.tyreGeometry(base).userData.params.reps * (e.lugsStrip || 1);
    const g = GLW.tyreGeometry({ ...base, treadReps: e.reps, treadU0: e.u0 }), { reps } = g.userData.params;
    check(`${vid}: ${f.lugs} face lugs = ${reps} copies x ${e.lugsStrip} lugs`, f.lugs > 0 && Number.isInteger(e.reps) && reps === e.reps && reps * e.lugsStrip === f.lugs && e.u0 >= 0 && e.u0 < 1 / e.lugsStrip + 1e-6 && !e.stretch,
      `art would give ${nat} lugs (x${(nat / f.lugs).toFixed(2)}), u0 ${e.u0}`);
    check(`${vid}: lug squeeze within 0.3 .. 3 of the art`, nat / f.lugs > 0.3 && nat / f.lugs < 3, (nat / f.lugs).toFixed(2));
  }
});
test('webgl shadow box snapped to shadow-map texels (headless): while the camera creeps, a fixed world point keeps its sub-texel spot in the shadow map (no shimmer / flicker of shadow edges)', ['render', 'smoke'], check => {
  const lv = LEVELS.level01, phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
  const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = GLART.art;
  G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
  car.reset(50.4, phys.groundAt(50.4) + 0.6, 0, 0); run(phys, 0.5, () => {});
  const v0 = car.getState(), dyn = phys.getDynamic(), sc = G.sun.shadow.camera, P = new G.camera.position.constructor(50, 4.5, 0), fr = [];
  let moved = 0;
  for (let f = 0; f < 40; f++) {
    const d = f * 0.013, v = { ...v0, x: v0.x + d, wheels: v0.wheels.map(o => ({ ...o, x: o.x + d, hx: o.hx != null ? o.hx + d : o.hx })) };
    G.draw({ vehicle: v, dyn, dt: 1 / 60, cam: '2.5D' }); G.sun.updateMatrixWorld(); G.sun.target.updateMatrixWorld(); G.sun.shadow.updateMatrices(G.sun);
    const q = P.clone().applyMatrix4(sc.matrixWorldInverse), ms = G.sun.shadow.mapSize, u = (q.x - sc.left) / (sc.right - sc.left) * ms.x, w = (q.y - sc.bottom) / (sc.top - sc.bottom) * ms.y;
    fr.push([u - Math.round(u), w - Math.round(w)]); if (f) moved = Math.max(moved, Math.abs(G.cam.x - v0.x));
  }
  const spread = k => Math.max(...fr.map(a => a[k])) - Math.min(...fr.map(a => a[k]));
  check('sub-texel offset of a world point constant while the camera moves', spread(0) < 0.02 && spread(1) < 0.02 && moved > 0.05, `spread u ${n3(spread(0))} v ${n3(spread(1))} texels, camera moved ${n2(moved)} m`);
});
test('webgl contact-shadow blobs world-anchored (headless): crawling over the L01 stage-2 step + bump, a blob vertex at a world spot keeps its height (no swimming grid) and never dips under the drawn ground of its cell', ['render', 'smoke'], check => {
  const lv = LEVELS.level01, phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
  const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); G.art = GLART.art;
  G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
  car.reset(48.0, phys.groundAt(48.0) + 0.6, 0, 0); run(phys, 0.5, () => {});
  const v0 = car.getState(), dyn = phys.getDynamic(), seen = new Map(); let moved = 0, under = 0, n = 0, verts = 0;
  for (let f = 0; f < 120; f++) {
    const d = f * 0.031, v = { ...v0, x: v0.x + d, wheels: v0.wheels.map(o => ({ ...o, x: o.x + d, hx: o.hx != null ? o.hx + d : o.hx })) };
    G.draw({ vehicle: v, dyn, dt: 1 / 60, cam: '2.5D' });
    for (const b of [G.truckBlob, ...G.tyreBlobs]) { if (!b || !b.visible) continue; const P = b.geometry.attributes.position, D = b.userData.pc;
      for (let k = 0; k < P.count; k++) { const X = P.getX(k), Y = P.getY(k), Z = P.getZ(k), key = Math.round(X * 1000) + ',' + Math.round(Z * 1000) + ',' + D.cx + ',' + D.cz; verts++;
        if (seen.has(key) && Math.abs(seen.get(key) - Y) > 1e-4) moved++; seen.set(key, Y);
        for (const [a, e] of [[0, 0], [-1, -1], [1, -1], [-1, 1], [1, 1]]) if (Y < G._groundAt(X + a * D.cx / 2, Z + e * D.cz / 2) + 0.01 && Math.abs(Z + e * D.cz / 2) <= G.terrain.trail.rim) { under++; break; } } }
    n++;
  }
  check('same world spot = same height, never under the cell ground', moved === 0 && under === 0 && verts > 1000, `${n} frames, ${verts} vertices, height changes at a spot ${moved}, under the ground ${under}`);
});
test('webgl physics coverage (headless): every physics body and every fixture of every level has a visual (terrain chunk, log mesh, bridge plank instance + posts, rock polygon, chassis + tyres), with and without art', ['render', 'smoke'], check => {
  for (const withArt of [false, true]) for (const id of Object.keys(LEVELS)) {
    const lv = LEVELS[id], phys = new PhysicsWorld(lv), cfg = VEH_P2.crawler01, car = new Vehicle(phys, cfg, lv.spawn);
    const G = new GLMOD.RendererGL(glCanvas(), { headless: true }); if (withArt) G.art = GLART.art;
    G.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); G.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look });
    run(phys, 0.2, () => {});
    const v = car.getState(), dyn = phys.getDynamic(); G.draw({ vehicle: v, dyn, dt: 1 / 60, cam: '2.5D' });
    const miss = [], bbox = new G.camera.position.constructor(), ok = (o, x, y, tol = 0.6) => {
      if (!o || !o.visible || !o.geometry || !o.geometry.attributes.position.count) return false;
      o.updateMatrixWorld(true); o.geometry.computeBoundingBox(); const b = o.geometry.boundingBox.clone().applyMatrix4(o.matrixWorld);
      return x >= b.min.x - tol && x <= b.max.x + tol && y >= b.min.y - tol && y <= b.max.y + tol;
    };
    const lists = {}; for (const p of dyn.planks) (lists[p.b] = lists[p.b] || []).push(p);
    for (let b = phys.world.getBodyList(); b; b = b.getNext()) {
      const u = b.getUserData() || {}, pos = b.getPosition();
      if (u.kind === 'chassis') { if (!G.truck || !G.truck.body.children.length) miss.push('chassis'); continue; }
      if (u.kind === 'wheel') { const i = car.wheels.findIndex(w => w.body === b), w = G.truck.wheels[i]; if (!w || !w.userData.spin.children.find(o => o.name === 'tyre')) miss.push('wheel ' + i); continue; }
      if (u.kind === 'log') { const i = phys.logs.indexOf(b); if (!ok(G.logObjs[i], pos.x, pos.y)) miss.push(`log ${i} @${pos.x.toFixed(1)}`); continue; }
      if (u.kind === 'plank') { const B = G.bridgeObjs[u.bridge]; if (!B || B.decks.reduce((n, D) => n + D.count, 0) !== (lists[u.bridge] || []).length) miss.push(`plank (bridge ${u.bridge})`); continue; }
      for (let f = b.getFixtureList(); f; f = f.getNext()) {            // static fixtures on the ground body
        const fu = f.getUserData() || {}, sh = f.getShape(), t = sh.getType();
        if (fu.terrain && fu.lane) continue;                            // per-wheel lane colliders: copies of the ground runs (drawn as the trail)
        if (fu.terrain && !fu.zs && t === 'chain' && !sh.m_isLoop) {    // ground run: every vertex x inside a terrain chunk
          for (const p of sh.m_vertices) if (!G.chunks.some(c => p.x >= c.x0 - 1e-6 && p.x <= c.x1 + 1e-6)) { miss.push(`ground x ${p.x.toFixed(2)}`); break; }
          continue;
        }
        if (t === 'chain' && sh.m_isLoop) { const c = sh.m_vertices.reduce((a, p) => [a[0] + p.x / sh.m_vertices.length, a[1] + p.y / sh.m_vertices.length], [0, 0]); if (!(G.polyObjs || []).some(o => ok(o, c[0], c[1], 0.05))) miss.push('polygon'); continue; }
        if (t === 'polygon' && fu.zs) {                                 // bridge entry / exit post: a post mesh at the exact box
          const c = sh.m_centroid; if (!G.bridgeObjs.some(B => B.posts.some(m => Math.abs(m.userData.x - c.x) < 1e-6 && Math.abs(m.userData.y - c.y) < 1e-6 && ok(m, c.x, c.y, 0.01)))) miss.push(`post @${c.x.toFixed(2)}`);
          continue;
        }
        miss.push(`unknown fixture ${t} ${JSON.stringify(Object.keys(fu))}`);
      }
    }
    check(`${id}${withArt ? ' (art)' : ''}: every physics body + fixture has a visual`, miss.length === 0, miss.slice(0, 6).join(', '));
  }
});
test('spotter overlay (Overlay2D): level + rig data for the spotter inset, spotter draws every level on a stub canvas without errors; puddles / rivers seeded the same twice', ['render', 'smoke'], check => {
  const OV = OVERLAY2D, SP = SPOTTER_M;
  for (const id of Object.keys(LEVELS_P2)) {
    const lv = LEVELS_P2[id], cfg = VEH_P2.crawler02, ph = new PhysicsWorld(lv), car = new Vehicle(ph, cfg, lv.spawn);
    const st = { ...ph.getStatic(), bridges: lv.bridges || [] }, mk = () => { const o = new OV.Overlay2D(P3.cv, { atmo: 'night', alpha: true }); o.spotter = new SP.Spotter(); o.setLevel(st); o.setVehicle({ ...car.getShape(), paint: cfg.paint, look: cfg.look }); return o; };
    const o = mk(), o2 = mk();
    let err = null; o.spotter.a = 1;
    try { for (let f = 0; f < 3; f++) { ph.step(1 / 60); o.spotter.draw(o, car.getState(), ph.getDynamic(), { x: 8, y: 8, w: 220, h: 120 }, 'on', 1 / 60); } } catch (e) { err = e; }
    check(`${id}: ground ${o.ground.length} runs coloured, rig boxes + paint, spotter draws (night) without errors, decor deterministic`,
      !err && o.ground.length > 0 && o.ground.every(g => g.top && g.cap) && o.box.frame && o.colors.body && JSON.stringify(o.puddles) === JSON.stringify(o2.puddles) && JSON.stringify(o.rivers) === JSON.stringify(o2.rivers),
      err ? String(err.stack).split('\n').slice(0, 3).join(' | ') : `${o.puddles.length} puddles, ${o.rivers.length} rivers`);
  }
});

// ---- edge lip as a real raised ridge: steered in it climbs + tilts and goes over; render = collision height -----------------
test('edge lip: steered in at 0.7-1.0 gas from close, every rig reaches the rim in <= 3 s and puts a tyre over (the tyre climbs, the body tilts); it falls only with the centre >= tip.margin past the rim; the drawn ridge = the collision height', ['edges', 'full'], check => {
  const T = TRAIL, bad = [], rows = [], RIGS = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => !VEH_ONLY || VEH_ONLY.test(id));
  const drive = (cfg, gear, gas, sd, each) => {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, cfg);
    car.z = sd * T.half; car._lateralSync(); run(phys, 1);                  // closest spawn: the near tyres at the berm toe
    shiftTo(car, gear); Object.assign(car.controls, { range: gear, throttle: gas, steer: sd, fourWD: true });
    const y0 = Math.max(...car.getState().wheels.map(w => w.y)), hw = car.tyreWidth / 2;
    let tRim = -1, tOver = -1, rise = 0, roll = 0, tipZ = null, t = 0;
    run(phys, 4, () => {
      t += FIXED_DT; const s = car.getState(), zm = Math.max(...s.wheels.map(w => sd * w.z));
      if (tRim < 0 && zm + hw >= T.rim) tRim = t;                          // a tyre's outer edge reaches the rim
      if (tOver < 0 && zm - hw + T.treadIn > T.rim) tOver = t;             // a tyre's whole tread past it
      if (tOver < 0 && !s.offEdge) { rise = Math.max(rise, Math.max(...s.wheels.map(w => w.y)) - y0); roll = Math.max(roll, -sd * s.bodyRoll); }
      if (tipZ == null && (car.tip || s.falling || s.fell)) tipZ = sd * s.z;
      if (each) each(s, phys, car);
    });
    return { tRim, tOver, rise, roll, tipZ };
  };
  const runs = [];
  for (const id of RIGS) {
    for (const g of ['L-', 'L', 'H']) for (const gas of [0.7, 1]) runs.push([id, g, gas, 1]);
    runs.push([id, 'L', 0.85, -1]);                                       // far side
  }
  for (const [id, g, gas, sd] of runs) {
    const r = drive(VEHICLES[id], g, gas, sd), tag = `${id.slice(-2)} ${g} ${gas} ${sd > 0 ? 'near' : 'far'}`;
    rows.push(`${tag}: rim ${n2(r.tRim)} over ${n2(r.tOver)} rise ${n2(r.rise)} lean ${n2(r.roll)}`);
    if (!(r.tRim > 0 && r.tRim <= 3 && r.tOver > 0 && r.tOver <= 3.5)) bad.push(`${tag}: rim ${n2(r.tRim)} s, tyre over ${n2(r.tOver)} s`);
    if (!(r.rise >= 0.15 && r.roll >= 0.1)) bad.push(`${tag}: climb ${n2(r.rise)} m, lean in ${n3(r.roll)} rad`);
    if (r.tipZ != null && r.tipZ < T.rim + TUNING.tip.margin - 0.005) bad.push(`${tag}: tipped with the centre at ${n3(r.tipZ)} (rim ${T.rim} + ${TUNING.tip.margin})`);
  }
  check('rim reached <= 3 s, a tyre over <= 3.5 s; the tyre climbs >= 0.15 m and the body leans in >= 0.1 rad on the way; no tip before the centre is tip.margin past the rim (L- / L / H x 0.7 / 1.0 near, L far, every rig)',
    !bad.length, bad.join('; ') || rows.join(' | '));
  // render: the drawn surface across both ridges (render-math Terrain, used by the GL terrain mesh) = the collision profile
  const { phys } = make(flat('rock'), { x: 0, y: 0 }), TR = new RMATH.Terrain({ ...phys.getStatic(), logDefs: [], bridges: [] });
  let dMax = 0;
  for (let z = T.lipZ - T.lipW; z <= T.rim + 1e-9; z += 0.02) for (const sd of [1, -1]) dMax = Math.max(dMax, Math.abs(TR.surfY(5, sd * z) - TRAILMOD.laneOffset(T, [], 5, 0, sd * z)));
  check('drawn surface across the lip ridge = the collision profile (berm + lip, < 1 mm)', dMax < 1e-3, `max diff ${n3(dMax)} m`);
});
// ---- ghost contact: drawn boulders / chassis = the collision shapes --------------------------------------------------------
test('belly in every lane: a shelf under the outer body panels (between the centre band and the tyres) stops a tall-enough body (no pass-through), a lower one high-centres it; every rig', ['lanes', 'full'], check => {
  const rows = [], bad = [];
  for (const id of ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(v => !VEH_ONLY || VEH_ONLY.test(v))) {
    const probe = make(flat('rock'), { x: 0, y: 0 }, VEHICLES[id]).car, bw = probe.belly.bodyW;
    const z0 = probe.belly.belly + 0.06, z1 = bw + 0.1;   // under the outer body panels: past the old centre-band samples (+-belly), clear of the tyres' tread
    const res = {};
    for (const dy of [2.0, 0.25]) {                                       // taller than any body / a low step under the panels
      const { phys, car } = make(flat('rock', { zones: [{ x0: 10, x1: 14, surface: 'rock', z0, z1, dy }] }), { x: 0, y: 0 }, VEHICLES[id]);
      shiftTo(car, 'L'); Object.assign(car.controls, { range: 'L', throttle: 0.5, fourWD: true, lockF: true, lockR: true });
      let lift = 0; const y0 = car.chassis.getPosition().y;
      run(phys, 12, () => { lift = Math.max(lift, car.chassis.getPosition().y - y0); });
      const bx = car._box(), nose = car.chassis.getWorldPoint({ x: bx.x1, y: 0 }).x;
      res[dy] = { nose, lift, x: car.getState().x };
    }
    rows.push(`${id} band z ${n2(z0)}..${n2(z1)}: tall -> nose x ${n2(res[2].nose)}, low -> x ${n2(res[0.25].x)} lift ${n3(res[0.25].lift)}`);
    if (!(res[2].nose < 10.3) || !(res[0.25].x > 16 || res[0.25].lift > 0.05)) bad.push(id);
  }
  check('tall shelf under the outer panels stops the body at its face (nose x < 10.3); a 0.25 m step there is driven over or lifts the body', !bad.length, rows.join('; '));
});
test('ghost contact (boulder meshes: webgl boulders): the chassis collides only where it is drawn, so a partial boulder beside the body stops the truck at its TYRE, touching what is drawn', ['lanes', 'smoke'], check => {
  // a partial boulder starting just outside the drawn chassis (inside the old +-halfTrack collision span) in front of the near tyres
  const { phys, car } = make(flat('rock'), { x: 0, y: 0 });
  const lg = { x: 7, y: 0.6, r: 0.6, z0: car.halfTrack - car.tyreWidth / 2 + 0.04, z1: 2.4, surface: 'rock' };
  const ph2 = new PhysicsWorld(flat('rock', { logs: [lg] })), c2 = new Vehicle(ph2, CFG_STOCK, { x: 0, y: 0 }); c2.startEngine();
  run(ph2, 1); shiftTo(c2, 'L-'); Object.assign(c2.controls, { range: 'L-', throttle: 0.5, fourWD: true });
  run(ph2, 8);
  const s = c2.getState(), w = s.wheels[1], L2 = ph2.getDynamic().logs[0], gap = Math.hypot((w.hx ?? w.x) - L2.x, (w.hy ?? w.y) - L2.y) - CFG.wheels.radius - lg.r;
  // the chassis z span at world x = the cross-section of the DRAWN chassis (renderer _tz rectangle, inner tyre faces), at 0 and 60° yaw
  const bx = c2._box(), W = c2.halfTrack - c2.tyreWidth / 2, p0 = c2.chassis.getPosition().x, zc = c2.z, spans = [];
  let okZ = true;
  for (const yw of [0, 1.05]) {
    const ca = Math.max(0.3, Math.cos(c2.chassis.getAngle()));   // the chassis sits pitched against the boulder: its drawn plan length is foreshortened by cos (as _chassisZ has it)
    const cy = Math.cos(yw), sy = Math.sin(yw), reach = (bx.x1 * cy + W * sy) * ca;   // drawn nose tip x (front corner)
    for (const X of [0, 0.5 * reach, 0.98 * reach, reach + 0.05]) {
      let lo = Infinity, hi = -Infinity;                             // brute force over the drawn rectangle
      for (let i = 0; i <= 400; i++) for (let j = 0; j <= 40; j++) { const sl = bx.x0 + (bx.x1 - bx.x0) * i / 400, t = -W + 2 * W * j / 40, x = (sl * cy - t * sy) * ca;
        if (Math.abs(x - X) < 0.01) { const z = zc + sl * sy + t * cy; lo = Math.min(lo, z); hi = Math.max(hi, z); } }
      const [a, b] = c2._chassisZ(p0 + X, zc, yw), empty = !(hi >= lo), e2 = !(b >= a);
      if (empty !== e2 || (!empty && (Math.abs(a - lo) > 0.03 || Math.abs(b - hi) > 0.03))) okZ = false;
      spans.push(`${n2(yw * 57.3)}° X ${n2(X)}: ${empty ? 'none' : n2(lo) + '..' + n2(hi)} / ${e2 ? 'none' : n2(a) + '..' + n2(b)}`);
    }
  }
  check('chassis collision z span = the drawn chassis cross-section (+-3 cm; none past its nose), 0 and 60° yaw', okZ, spans.join(', '));
  check('near front TYRE stops touching the boulder (tyre-rock gap -10..+3 cm: soft-tyre deflection), not held off by the invisible chassis edge', gap > -0.1 && gap < 0.03, `tyre-rock gap ${n3(gap)} m, truck x ${n2(s.x)}`);
});
test('crawl yaw: below ~4 km/h the heading may reach 30° (35° walking pace, see walking-pace yaw), easing to 20° by ~13 km/h (no snap)', ['steering', 'full'], check => {
  const { phys, car } = make(flat('rock'), { x: 0, y: 0 });
  car.z = -1.1; car._lateralSync(); run(phys, 1);
  shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.4, steer: 1, fourWD: true });
  let ym = 0; run(phys, 6, () => { ym = Math.max(ym, car.getState().yaw); return car.getState().z < 1.2; });
  const S = car.steerCfg;
  check('L- crawl at full lock: heading passes 25° (cap 20° at speed), never past slowYaw', ym > 25 * Math.PI / 180 && ym <= S.slowYaw + 1e-6, `max yaw ${n2(ym * 57.3)}°`);
  // held at 30° and sped up: the cap closes at <= yawCapEase rad/s, heading eased in, ends at maxYaw
  const p2 = make(flat('rock'), { x: 0, y: 0 }), c = p2.car; c.yaw = 0.52; c._lateralSync(); run(p2.phys, 0.5);
  shiftTo(c, 'H'); Object.assign(c.controls, { range: 'H', throttle: 1, steer: 1, fourWD: true });
  let dMax = 0, y0 = c.yaw, vEnd = 0; run(p2.phys, 6, () => { dMax = Math.max(dMax, Math.abs(c.yaw - y0)); y0 = c.yaw; vEnd = c.getState().speed; });
  check('speeding up with 30° of yaw: no heading snap (<= 0.6°/step), ends at the 20° limit', dMax < 0.6 * Math.PI / 180 && Math.abs(c.yaw) <= S.maxYaw + 1e-6, `max step ${n3(dMax * 57.3)}°, end yaw ${n2(c.yaw * 57.3)}° at ${n2(vEnd * 3.6)} km/h`);
});
test('winch angle + yaw band: pull efficiency uses the far-edge rope row (ropeRowZ) like the drawn rope; L- at ~3 km/h (no brake) reaches 35°', ['steering', 'smoke'], check => {
  const { phys, car } = make({ ...flat('rock'), anchors: [{ x: 12, y: 1 }] }, { x: 0, y: 0 }), zA = TRAILMOD.ropeEndZ(TRAIL), bad = [];
  for (const [dx, z, yaw] of [[12, 0, 0], [6, 1.2, 0.3], [6, -1.2, -0.3], [5, 0, -0.4], [0.3, 0, 0]]) {
    car.z = z; car.yaw = yaw; car._lateralSync(); const m = car.winch.mountWorld(); car.winch.attach({ x: m.x + dx, y: 1 }); car._winchAngle();
    const mz = z + Math.sin(yaw) * (car.cfg.winch.mount[0] - car._rearLx), w = Math.max(0, Math.cos(Math.atan2(zA - mz, Math.max(dx, Math.abs(zA - mz) / Math.tan(25 * Math.PI / 180))) - yaw));
    if (Math.abs(car.winch.pullK - w) > 1e-6) bad.push(`dx ${dx} z ${z} yaw ${yaw}: ${n3(car.winch.pullK)} want ${n3(w)}`); car.winch.detach();
  }
  check('pullK = cos(angle to the far-edge row)', zA < -2 && !bad.length, bad.join('; '));
  const S = car.steerCfg, D = Math.PI / 180, q = make(flat('rock'), { x: 0, y: 0, z: -1.2 }, VEHICLES.crawler01); run(q.phys, 0.5); shiftTo(q.car, 'L-');
  Object.assign(q.car.controls, { range: 'L-', throttle: 0.4, steer: 1, fourWD: true }); let ym = 0, vm = 0;
  run(q.phys, 12, () => { const s = q.car.getState(); ym = Math.max(ym, s.yaw); if (s.yaw > 34 * D) vm = Math.max(vm, Math.abs(s.speed) * 3.6); return s.z < 1.5; });
  check('band: 35° to 3.5 km/h, 30° at 6 km/h; unbraked L- crawl reaches > 34°', Math.abs(S.slowV0 * 3.6 - 3.5) < 1e-9 && Math.abs(S.slowV1 * 3.6 - 6) < 1e-9 && S.crawlV0 >= S.slowV1 - 1e-9 && ym > 34 * D && vm > 2.5, `${n2(ym / D)}°, held to ${n2(vm)} km/h`);
});
// ---- walking-pace yaw: slowYaw (35°) below ~3.5 km/h, back to 30° by ~6 km/h, every rig -------------------------------------
test('walking-pace yaw: every rig at full lock below ~3.5 km/h reaches the slowYaw cap (35°) with no tyre / chassis in the ground (physics lanes + the drawn body pose), lanes and wall shelves respected, deterministic; speeding up eases back inside the cap; turning away from a boulder clears it', ['steering', 'full'], check => {
  const RIGS = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => !VEH_ONLY || VEH_ONLY.test(id)), rows = [], bad = [];
  const D = Math.PI / 180, T = TRAIL;
  // signed distance from a wheel centre to its own lane chain (planck: the collider it rests on), minus the radius = penetration
  const lanePen = (lane, p, r) => { let d = 1e9, yc = null; for (const c of lane.chains) { if (!c) continue; const V = c.shape.m_vertices; for (let i = 1; i < V.length; i++) { const a = V[i - 1], b = V[i]; if (b.x < p.x - r - 0.5 || a.x > p.x + r + 0.5) continue; const dx = b.x - a.x, dy = b.y - a.y, u = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))); d = Math.min(d, Math.hypot(p.x - a.x - u * dx, p.y - a.y - u * dy)); if (a.x <= p.x && b.x > p.x) yc = Math.max(yc ?? -1e9, a.y + (p.x - a.x) / dx * dy); } } return yc != null && p.y < yc ? r + d : r - d; };   // hub below the lane surface at its x = sunk through
  const drawnY = (phys, x, z) => { const g = phys.groundAt(x); return g + TRAILMOD.laneOffset(T, phys.dyZones, x, g, z, z, 0, true) - TRAILMOD.edgeDrop(T, z); };
  // one slow full-lock crawl: max yaw, tyre penetration into its lane, drawn body bottom vs the drawn ground, tyres inside a wall shelf
  const crawl = (id, lv, sp, steer, wall) => {
    const { phys, car } = make(lv, sp, VEHICLES[id]);
    run(phys, 0.5); shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.05, steer, fourWD: true, lockF: true, lockR: true });
    let ym = 0, wPen = 0, wAt = '', bPen = 0, wallIn = 0, vAt = 0;
    const bx = car._box(), W = car.belly.bodyW, yb = Math.min(...[...function* () { for (let f = car.chassis.getFixtureList(); f; f = f.getNext()) for (const q of f.getShape().m_vertices) yield q.y; }()]);
    run(phys, 24, i => {
      const s = car.getState();
      if (Math.abs(s.yaw) > ym) { ym = Math.abs(s.yaw); vAt = Math.abs(s.speed); }
      // braking a little whenever it creeps above ~1.2 km/h: walking pace
      car.controls.brake = Math.abs(s.speed) > 0.33 ? 0.35 : 0;
      for (const w of car.wheels) { if (Math.abs(w.tire.z) > T.edge) continue; const q = lanePen(w.tire.lane, w.body.getPosition(), w.body.getFixtureList().getShape().getRadius()); if (q > wPen) { wPen = q; wAt = `${w.tire.side}${w.lx > 0 ? 'F' : 'R'} x ${n2(w.body.getPosition().x)} z ${n2(w.tire.z)} t ${n2(i / SPS)}`; } }
      const vr = { ...s, angle: RM.camPitch(s) }, P = [0, 0, 0];
      for (const lx of [bx.x0, bx.x1]) for (const lz of [-W, W]) { RM.bodyPoint(vr, lx, yb, lz, P); if (Math.abs(P[2]) < T.edge) bPen = Math.max(bPen, drawnY(phys, P[0], P[2]) - P[1]); }
      if (wall) for (const w of car.wheels) { const p = w.body.getPosition(), r = car.cfg.wheels.radius, ov = Math.min(w.tire.z + w.tire.w / 2, wall.z1) - Math.max(w.tire.z - w.tire.w / 2, wall.z0); if (ov > T.treadIn + 0.05 && p.x + r * 0.5 > wall.x0 && p.x - r * 0.5 < wall.x1) wallIn = Math.max(wallIn, phys.groundAt(p.x) + wall.dy - (p.y - r)); }
      return s.z > -1.7 && s.z < 1.7;
    });
    return { phys, car, ym, wPen, wAt, bPen, wallIn, vAt, fp: [car.getState().x, car.z, car.yaw, car.chassis.getAngle()].map(v => v.toFixed(9)).join() };
  };
  for (const id of RIGS) {
    const S = { ...DEFAULT_STEER_T };
    const a = crawl(id, flat('rock'), { x: 0, y: 0, z: -1.7 }, 1);
    const b = crawl(id, slope(20), { ...onSlope(20, SLOPE_X0 + 6), z: -1.7 }, 1);
    const wall = { x0: 7, x1: 12, z0: 0.55, z1: 3, dy: 0.9 };
    const c = crawl(id, flat('rock', { zones: [{ x0: wall.x0, x1: wall.x1, surface: 'rock', z0: wall.z0, dy: wall.dy }] }), { x: 0, y: 0, z: -1.7 }, 1);
    const a2 = crawl(id, flat('rock'), { x: 0, y: 0, z: -1.7 }, 1);
    const row = { id, ym: Math.max(a.ym, b.ym) / D, v: a.vAt * 3.6, wPen: Math.max(a.wPen, b.wPen, c.wPen), bPen: Math.max(a.bPen, b.bPen, c.bPen), wallIn: c.wallIn, det: a.fp === a2.fp, wAt: [a, b, c].reduce((p, q) => q.wPen > p.wPen ? q : p).wAt + ' run ' + 'abc'[[a, b, c].indexOf([a, b, c].reduce((p, q) => q.wPen > p.wPen ? q : p))] };
    rows.push(row);
    if (!(row.ym > S.slowYaw / D - 2 && row.ym <= S.slowYaw / D + 1e-6) || row.wPen > 0.1 || row.bPen > 0.02 || row.wallIn > 0.1 || !row.det) bad.push(id);
  }
  check('every rig at walking pace: heading reaches slowYaw (35°) and never past it; tyre <= 10 cm into its lane (soft contact); drawn body bottom never in the drawn ground (flat, 20° slope, beside a wall shelf); no tyre inside the wall shelf; same input = same state',
    rows.length && !bad.length, rows.map(r => `${r.id} yaw ${n2(r.ym)}° @${n2(r.v)} km/h, tyre ${n3(r.wPen)} (${r.wAt}), body ${n3(r.bPen)}, wall ${n3(r.wallIn)}${r.det ? '' : ' NONDET'}`).join('; '));
  // held at 35° and sped up: the cap closes at <= yawCapEase rad/s (no heading snap) and the heading stays inside it
  {
    const p2 = make(flat('rock'), { x: 0, y: 0 }), c = p2.car, S = c.steerCfg; c.z = -1.5; c.yaw = S.slowYaw; c._lateralSync(); run(p2.phys, 0.5);
    shiftTo(c, 'L'); Object.assign(c.controls, { range: 'L', throttle: 1, steer: 1, fourWD: true });
    let dMax = 0, y0 = c.yaw, over = 0, vEnd = 0;
    run(p2.phys, 3, () => {
      dMax = Math.max(dMax, Math.abs(c.yaw - y0)); y0 = c.yaw; const v = Math.abs(c.getState().speed); vEnd = v;
      const ks = Math.max(0, Math.min(1, (v - S.slowV0) / (S.slowV1 - S.slowV0))), ku = Math.max(0, Math.min(1, (v - S.crawlV0) / (S.crawlV1 - S.crawlV0)));
      const cap = S.crawlYaw + (S.maxYaw - S.crawlYaw) * ku * ku * (3 - 2 * ku) + (S.slowYaw - S.crawlYaw) * (1 - ks * ks * (3 - 2 * ks));
      over = Math.max(over, Math.abs(c.yaw) - cap - S.yawCapEase * 2);   // the closing limit trails the speed cap by its ease (<= ~2 s at 1 rad/s)
      return c.z < 1.6;
    });
    check('speeding up from 35°: no heading snap (<= 0.6°/step), eases back inside the speed cap', dMax < 0.6 * D && over <= 0, `max step ${n3(dMax / D)}°, end yaw ${n2(c.yaw / D)}° at ${n2(vEnd * 3.6)} km/h`);
  }
  // turning away from a boulder: rig already at 30°, full lock away, the front-right tyre 0.8 m inside the boulder's z span 0.6 m
  // ahead of its face: at the 30° cap the rig slid into it; with the walking-pace cap it turns out clear
  {
    const out = [], fails = [];
    for (const id of RIGS) for (const cap of [30, 35]) {
      const cfg = VEHICLES[id], Y0 = -30 * D, ZT = 1.2, BX = 12, BR = 0.85, R0 = cfg.wheels.radius;
      const probe = new Vehicle(new PhysicsWorld(flat('rock')), cfg, { x: 0, y: 0, z: 0 }); probe.yaw = Y0; probe._lateralSync();
      const fr = probe.wheels.filter(w => w.lx > 0).sort((p, q) => q.tire.z - p.tire.z)[0], xf = Math.max(...probe.wheels.map(w => w.body.getPosition().x));
      const z0 = ZT + fr.tire.z + probe.tyreWidth / 2 / Math.cos(Y0) - 0.8;
      const { phys, car } = make(flat('rock', { logs: [{ x: BX, y: BR * 0.9, r: BR, surface: 'rock', density: 2600, length: 1.6, embed: 0.1, z0, z1: 3 }] }), { x: BX - BR - R0 - 0.6 - xf, y: 0, z: ZT }, cfg);
      car.steerCfg.slowYaw = cap * D; car.yaw = Y0; car._lateralSync();
      shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.05, steer: -1, fourWD: true, lockF: true, lockR: true });
      let touch = 0, res = 'stuck';
      run(phys, 25, () => {
        car.controls.brake = Math.abs(car.getState().speed) > 0.33 ? 0.35 : 0;
        for (let k = phys.world.getContactList(); k; k = k.getNext()) { if (!k.isTouching() || !k.isEnabled()) continue; const ua = k.getFixtureA().getUserData() || {}, ub = k.getFixtureB().getUserData() || {}; if ((ua.rock && ua.zs && (ub.tire || ub.zsAt)) || (ub.rock && ub.zs && (ua.tire || ua.zsAt))) { touch++; break; } }
        if (Math.min(...car.wheels.filter(w => w.lx > 0).map(w => w.body.getPosition().x)) > BX + BR + 0.2) { res = 'clear'; return false; }   // front axle past it
      });
      out.push(`${id} ${cap}°: ${res}${touch ? ` (touched ${n2(touch / SPS)} s)` : ''}`);
      if (cap === 35 && (res !== 'clear' || touch > 0.1 * SPS)) fails.push(id);
    }
    check('turn away from a boulder at walking pace (at 30° already, front tyre 0.8 m in its span, 0.6 m short): every rig clears it at the 35° cap (a graze <= 0.1 s at most; 30° shown for reference)', !fails.length, out.join('; '));
  }
});
// ---- lip at an angle: a held heading of 30 / 45 / 60° into the near lip at crawl, every rig -----------------------------------
test('lip at an angle: crawling into the lip with the heading held at 15 / 22 / 30° (crawl cap 30°), every rig (L-, lockers): no jolt (drawn chassis accel < 25 m/s² before and while going over), no back-and-forth chatter, never stuck at the lip; it falls only with the centre >= tip.margin past the rim', ['edges', 'full'], check => {
  const RIGS = ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05'].filter(id => !VEH_ONLY || VEH_ONLY.test(id)), bad = [], rows = [];
  for (const id of RIGS) for (const deg of [15, 22, 30]) {
    const { phys, car } = make(flat('rock'), { x: 0, y: 0 }, VEHICLES[id]);
    car.z = 0.3; car.yaw = deg * Math.PI / 180; car._lateralSync(); run(phys, 0.5);
    shiftTo(car, 'L-'); Object.assign(car.controls, { range: 'L-', throttle: 0.6, steer: 0, fourWD: true, lockF: true, lockR: true });
    let pv = null, aMax = 0, tipZ = null, fell = false, flips = [], ly = 0, t = 0, xs = [], yMin = car.yaw;
    run(phys, 10, () => {
      t += FIXED_DT; const s = car.getState(), yd = car.chassis.getPosition().y + (car.rollDy || 0);
      const cur = { yd, z: s.z, yaw: s.yaw, vy: pv ? (yd - pv.yd) / FIXED_DT : 0, vz: pv ? (s.z - pv.z) / FIXED_DT : 0 };
      if (pv && pv.ok) aMax = Math.max(aMax, Math.abs(cur.vy - pv.vy) / FIXED_DT, Math.abs(cur.vz - pv.vz) / FIXED_DT);
      const dy = pv ? cur.yaw - pv.yaw : 0, sg = Math.abs(dy) > 2e-5 ? Math.sign(dy) : 0;
      if (sg && ly && sg !== ly) flips.push(t); if (sg) ly = sg;
      if (tipZ == null && (car.tip || s.falling)) tipZ = s.z;
      if (tipZ == null) yMin = Math.min(yMin, s.yaw);
      xs.push(s.x); cur.ok = true; pv = cur;
      if (s.fell) { fell = true; return false; }
    });
    let chat = 0; for (let i = 0; i < flips.length; i++) { let n = 0; for (let j = i; j < flips.length && flips[j] - flips[i] < 0.3; j++) n++; chat = Math.max(chat, n); }
    const moved = xs.length > 360 ? xs[xs.length - 1] - xs[xs.length - 361] : 9, tag = `${id.slice(-2)} ${deg}°`;
    const tug = (deg * Math.PI / 180 - yMin) * 180 / Math.PI;
    rows.push(`${tag}: ${n2(aMax)} m/s², flips/0.3 s ${chat}, lip turned it ${n2(tug)}°, ${fell ? 'fell' : 'on, moved ' + n2(moved) + ' m'}`);
    if (deg === 30 && !(tug > 0.3)) bad.push(`${tag}: no steering resistance from the lip (heading ${n2(tug)}° off)`);
    if (aMax >= 25) bad.push(`${tag}: jolt ${n2(aMax)} m/s²`);
    if (chat > 2) bad.push(`${tag}: heading chatter (${chat} direction flips in 0.3 s)`);
    if (!fell && moved < 0.5) bad.push(`${tag}: stuck (moved ${n2(moved)} m in the last 3 s)`);
    if (tipZ != null && tipZ < TRAIL.rim + TUNING.tip.margin - 0.005) bad.push(`${tag}: went over with the centre at ${n3(tipZ)}`);
  }
  check('no jolt / chatter / stuck, the lip face turns the held heading away a little (30°: > 0.3°), over only past the point of no return', !bad.length, bad.join('; ') || rows.join(' | '));
});
// ---- spec-00 level-system prep: controls, checkpoints, rough, water, props, signs (levels/dev_prep.json) ----------------
const DEV = await loadJSON('../levels/dev_prep.json');
const ROUGH = await import('../engine/rough.js');
const PL = await import('../engine/vendor/planck.mjs');
const { valueNoise: PHYS_VN } = await import('../engine/trail.js');
const { ICONS } = await import('../engine/icons.js');
/** Simple dev-level driver: the glue's lock path (enforce every step), gas `gas`, the wanted gear or the nearest unlocked one
 *  (lifts while an H <-> L shift is pending), 4WD + lockers once unlocked; each(s, i) per step (false = stop). */
function devDrive(lv, cfg, { gas = 0.5, want = 'L', spawn = lv.spawn, each, secs = 120, fourWD = true } = {}) {
  const { phys, car } = make(lv, spawn, cfg), c = car.controls, locks = new LX.ControlLocks(lv.controls), unlockAt = {};
  const ctl = speed => { if (fourWD) crawlCtl(locks, c, speed); else locks.enforce(c); c.range = botGear(locks, want); };
  ctl(0); car._shift(0);
  run(phys, secs, i => {
    const s = car.getState();
    for (const id of locks.update(s.x)) unlockAt[id] = s.x;
    ctl(s.speed); c.throttle = car.pendingRange ? 0 : gas;
    if (!s.engineOn && !s.hardcore.cranking && !s.hardcore.dry && !s.hardcore.water) car.startEngine();
    return each ? each(s, i, { phys, car, locks }) : undefined;
  });
  return { phys, car, locks, unlockAt };
}
const VEH_ALL = {};
for (const id of ['crawler01', 'crawler02', 'crawler03', 'crawler04', 'crawler05']) VEH_ALL[id] = await loadJSON(`../vehicles/${id}.json`);

test('spec-00 controls: locked controls do nothing, unlocks fire at their x (truck centre) and survive a checkpoint respawn', ['levelsys', 'smoke'], check => {
  const L = new LX.ControlLocks(DEV.controls), seq = [39.9, 39.99, 40.0, 41, 94.99, 95.2, 120].map(x => [x, L.update(x).slice()]);
  check('unit: L- L L+ unlock on the first x >= 40, 4WD + lockers at 95, each once; winch stays locked',
    !seq[0][1].length && !seq[1][1].length && seq[2][1].join() === 'L-,L,L+' && !seq[3][1].length && !seq[4][1].length && seq[5][1].join() === '4wd,lockR,lockF' && L.isLocked('winch'),
    seq.map(([x, u]) => `${x}:${u.join('/') || '-'}`).join(' '));
  const none = new LX.ControlLocks(undefined), done = new LX.ControlLocks(DEV.controls, true);
  check('no controls key / unlocksDone flag = nothing locked', !none.locked.size && !done.locked.size);
  // pressing every locked control each frame (the glue path: HUD state -> controls -> enforce) == never pressing them
  const press = (mash) => {
    const { phys, car } = make(DEV, DEV.spawn, CFG), c = car.controls, lk = new LX.ControlLocks(DEV.controls);
    run(phys, 3, () => { c.throttle = 0.4; if (mash) Object.assign(c, { fourWD: true, lockF: true, lockR: true, winch: 1, gate: 'L-' }); else c.gate = 'H'; lk.update(car.getState().x); lk.enforce(c); });
    const s = car.getState(); return { h: phys.hash(), s };
  };
  const a = press(false), b = press(true);
  check('pressing locked 4WD / lockers / winch / L- changes nothing (identical world hash, 2WD H)', a.h === b.h && !b.s.fourWDOn && !b.s.lockFOn && !b.s.lockROn && b.s.gear === 'H' && !b.s.winch.attached, `hash ${a.h} vs ${b.h}, gear ${b.s.gear}`);
  // driving it: the unlock fires at the right x; the drive then uses it (L, then 4WD + lockers)
  let snap0 = null, used = {}, px = -1e9;
  const before = {};                                                 // truck centre x one frame before each unlock fired
  const r = devDrive(DEV, CFG, { secs: 70, each: (s, i, { car, locks }) => {
    if (i === 0) snap0 = { car: car.checkpointState(), locked: locks.snapshot() };
    for (const id of ['L', '4wd']) if (!(id in before) && !locks.isLocked(id)) before[id] = px;
    px = s.x;
    if (s.gear === 'L') used.L = used.L ?? s.x;
    if (s.fourWDOn) used.fourWD = used.fourWD ?? s.x;
    if (s.x > 100) return false;
  } });
  check('unlock fires the first frame the truck centre passes x (L at 40, 4WD at 95: the frame before is short of the mark, no tolerance); then the truck uses it',
    before.L < 40 && r.unlockAt.L >= 40 && before['4wd'] < 95 && r.unlockAt['4wd'] >= 95 && used.L > 40 && used.fourWD > 95,
    `unlock L ${n3(before.L)} -> ${n3(r.unlockAt.L)}, 4wd ${n3(before['4wd'])} -> ${n3(r.unlockAt['4wd'])}, in L from ${n2(used.L)}, 4WD on from ${n2(used.fourWD)}`);
  // respawn to the spawn snapshot (all locked then): unlocks are permanent for the run
  r.locks.restore(snap0.locked); r.car.respawn(snap0.car, DEV.spawn.x);
  check('unlocks survive a checkpoint respawn (restoring an earlier snapshot never re-locks)', !r.locks.isLocked('L') && !r.locks.isLocked('4wd') && r.locks.isLocked('winch'), `locked after respawn: ${r.locks.snapshot().join(',')}`);
});

test('spec-00 checkpoints: passing one snapshots the truck; hold-RESET respawn restores x +- 0.5 m and the exact snapshot', ['levelsys', 'full'], check => {
  const ck = LX.checkCheckpoints(DEV);
  check('content validator: dev_prep checkpoints on slopes <= 8°, nothing rough / wet / soft / no log within 3 m', ck.length === 2 && ck.every(c => c.ok), ck.map(c => `x ${c.x} ${n2(c.slope)}° ${c.why.join('/')}`).join(', '));
  const bad = LX.checkCheckpoints({ ...DEV, checkpoints: [{ x: 58 }, { x: 150 }] });
  check('validator flags a checkpoint in the ford and one in a rough zone', bad.every(c => !c.ok), bad.map(c => c.why.join('/')).join(' | '));
  let cp = null, idx = -1;
  const cps = DEV.checkpoints;
  const r = devDrive(DEV, CFG, { secs: 90, each: (s, i, { car, locks }) => {
    while (idx + 1 < cps.length && s.x >= cps[idx + 1].x) { idx++; cp = { car: car.checkpointState(), locked: locks.snapshot(), at: s.x }; }
    if (s.x > 126) return false;
  } });
  const { phys, car } = r;
  // wreck it a bit and change the drive selection, then hold-RESET
  Object.assign(car.hc, { body: 0.5, engine: 0.7 }); car.hc.shock[1] = 0.6; car.hc.fuel -= 0.15; Object.assign(car.controls, { fourWD: false, lockF: false, lockR: false, range: 'H' });
  run(phys, 1);
  car._stall('lug'); run(phys, 0.5);                                  // engine dead before the hold-RESET
  const offBefore = !car.engineRunning();
  r.locks.restore(cp.locked); car.respawn(cp.car);
  const runAt0 = car.engineRunning() && !(car.hc.crank > 0);
  const now = car.checkpointState(), same = JSON.stringify({ ...now, x: 0 }) === JSON.stringify({ ...cp.car, x: 0 });
  Object.assign(car.controls, { throttle: 0, brake: 1 });            // settle on the brake (off the gas a Low gear idle-creeps)
  let dmg = 0; run(phys, 2, () => { dmg = Math.max(dmg, car.hc.body - cp.car.hc.body); });
  check('respawn always starts with the engine running (stalled before, running at once, no crank, still running 2 s later)',
    offBefore && runAt0 && car.engineRunning(), `off before ${offBefore}, running at respawn ${runAt0}, after 2 s ${car.engineRunning()}`);
  const s = car.getState();
  check('snapshot restored exactly (fuel, every damage / heat value, 4WD + lockers, requested + committed gear)', same,
    `fuel ${n3(cp.car.hc.fuel)} -> ${n3(now.hc.fuel)}, body ${n2(now.hc.body)}, 4WD ${now.fourWD}, gear ${now.cRange}`);
  check('respawned at the checkpoint x +- 0.5 m, on 4 wheels, upright, mid-lane, no impact damage while settling', Math.abs(s.x - cp.car.x) <= 0.5 && s.wheels.every(w => w.grounded) && Math.abs(s.angle) < 0.2 && Math.abs(s.z) < 0.05 && dmg === 0,
    `checkpoint x ${n2(cp.car.x)} (passed at ${n2(cp.at)}), now x ${n2(s.x)}, z ${n3(s.z)}, angle ${n2(s.angle * 57.3)}°`);
});

test('spec-00 rough: deterministic, no collider face over 45°, no step at zone edges, adaptive 1 cm collider; builds fast (step cost reported)', ['rough', 'full'], check => {
  const A = ROUGH.buildRough(DEV.rough), B = ROUGH.buildRough(clone(DEV.rough));
  let same = true, edge = 0;
  for (let x = 120; x < 290; x += 0.037) for (const z of [-1.2, -0.8, 0, 0.5, 0.8, 1.6]) if (ROUGH.roughAt(A, x, z) !== ROUGH.roughAt(B, x, z)) same = false;
  for (const Z of A) for (const z of [-0.8, 0, 0.8]) edge = Math.max(edge, Math.abs(ROUGH.roughAt(A, Z.x0 + 1e-4, z)), Math.abs(ROUGH.roughAt(A, Z.x1 - 1e-4, z)));
  // the real tyre-lane colliders of two separate worlds: identical vertices; steepest face inside the rough zones (+ micro-noise)
  const lanes = () => { const ph = new PhysicsWorld(DEV), out = []; for (const z of [-0.8, 0, 0.8, 1.3]) { const ln = ph.addLane(z, 0.4); out.push(ln.chains.flatMap(c => c ? c.shape.m_vertices.map(v => [v.x, v.y]) : [])); } return out; };
  const L1 = lanes(), L2 = lanes();
  let vsame = JSON.stringify(L1) === JSON.stringify(L2), steep = 0, nIn = 0, len = 0;
  for (const V of L1) for (let i = 1; i < V.length; i++) {
    const [ax, ay] = V[i - 1], [bx, by] = V[i];
    if (!DEV.rough.some(q => ax >= q.x0 - 2 && bx <= q.x1 + 2) || bx - ax < 1e-6) continue;
    steep = Math.max(steep, Math.atan2(Math.abs(by - ay), bx - ax) * 180 / Math.PI);
    if (DEV.rough.some(q => ax >= q.x0 && bx <= q.x1)) { nIn++; len += bx - ax; }
  }
  // adaptive vertices: the physics fit (knot heights, linear between) stays within ROUGH.tol of the true shape at every z, and
  // every knot is a lane vertex (so the collider line IS the fit, + micro-noise sampled at its vertices)
  let fitErr = 0, miss = 0, knots = 0;
  for (let x = 120; x < 290; x += 0.0071) for (const z of [-2.1, -1.2, -0.8, -0.4, 0, 0.3, 0.8, 1.4, 1.9]) fitErr = Math.max(fitErr, Math.abs(ROUGH.roughAt(A, x, z) - ROUGH.roughFitAt(A, x, z)));
  const vx = new Set(L1[0].map(v => v[0].toFixed(6)));
  for (const Z of A) for (const x of Z.kx) { knots++; if (!vx.has(x.toFixed(6)) && x > Z.x0 && x < Z.x1) miss++; }
  check('same seed + input = same heights (two builds, two physics worlds)', same && vsame);
  check('no collider face steeper than 45° in or around the rough zones (rough + 1-3 cm micro-noise)', steep <= 45 && nIn > 200, `steepest ${n2(steep)}° over ${nIn} edges`);
  check('adaptive rough vertices: fit within 1 cm of the true bumps at every lane z, every knot a lane vertex, fewer than a 0.1 m grid',
    fitErr <= ROUGH.ROUGH.tol + 1e-9 && miss === 0 && nIn < len / 0.1, `max error ${(fitErr * 100).toFixed(2)} cm, ${knots} knots (${miss} missing), ${nIn} lane edges over ${n2(len)} m = ${n3(len / nIn)} m mean (0.1 m grid: ${Math.ceil(len / 0.1)})`);
  check('no step at zone edges (heights fade to 0 at x0 / x1)', edge < 1e-3, `edge height ${edge.toExponential(1)} m`);
  const sty = A.map(Z => `${Z.style} peak ${n3(Math.max(...Z.C, ...Z.L, ...Z.R))} m, ${Z.crests.length} crests`);
  check('three styles build (lumps / wave / roots), peaks <= amp', A.length === 3 && A.every((Z, i) => Math.max(...Z.C, ...Z.L, ...Z.R) <= DEV.rough[i].amp + 1e-6), sty.join('; '));
  // perf: 900 m dummy level with 60 % of its length rough: world + truck build time; sim step vs the same level smooth (report)
  const pts = []; for (let x = -20; x <= 900; x += 4) pts.push([x, x < 10 ? 0 : 0.8 * Math.sin(x / 23) + 0.4 * Math.sin(x / 7.3)]);
  const base = { name: 'perf', gravity: [0, -9.81], spawn: { x: 0, y: 0 }, finish: { x: 890 }, ground: [{ surface: 'dirt', points: pts }] };
  const rough = Array.from({ length: 9 }, (_, k) => ({ x0: 30 + k * 96, x1: 90 + k * 96, amp: 0.18, wave: 1.2, laneBias: 0.7, style: ['lumps', 'wave', 'roots'][k % 3], seed: k + 1 }));
  const bench = lv => { const t0 = now(), ph = new PhysicsWorld(lv), car = new Vehicle(ph, CFG, lv.spawn), tb = now() - t0; car.startEngine();
    Object.assign(car.controls, { fourWD: true, lockF: true, lockR: true }); shiftTo(car, 'L'); car.controls.throttle = 0.6;
    run(ph, 8); const t1 = now(); run(ph, 20); return { tb, ms: (now() - t1) / (20 * SPS), x: car.getState().x }; };
  bench(base); bench({ ...base, rough });                            // warm-up (JIT)
  const SM = [], RG = []; for (let k = 0; k < 3; k++) { SM.push(bench(base)); RG.push(bench({ ...base, rough })); }   // interleaved: drift hits both
  const med = a => a.map(b => b.ms).sort((p, q) => p - q)[1], sm = { ms: med(SM), tb: SM[0].tb }, rg = { ms: med(RG), tb: RG[0].tb, x: RG[0].x };
  check('900 m level, 60 % rough: world + truck build < 1.5 s', rg.tb < 1500 && rg.x > 45, `build ${rg.tb.toFixed(0)} ms (smooth ${sm.tb.toFixed(0)})`);
  check.report('rough sim step vs smooth (median of 3, in the first rough zone; target <= +30 %, load-sensitive)',
    `build ${rg.tb.toFixed(0)} ms (smooth ${sm.tb.toFixed(0)}); step ${n3(rg.ms)} ms vs smooth ${n3(sm.ms)} ms = ${((rg.ms / sm.ms - 1) * 100).toFixed(0)} % more (to x ${n2(rg.x)})`);
});

test('spec-00 water: grip drops with depth, buoyancy at the box, intake under water stalls; the 0.45 m dev ford stalls no rig; fast entry capped + splash', ['water', 'smoke'], check => {
  const pool = y => ({ name: 'pool', gravity: [0, -9.81], spawn: { x: 0, y: 0 }, ground: [{ surface: 'dirt', points: [[-50, 0], [200, 0]] }], water: y == null ? [] : [{ x0: -50, x1: 200, y }] });
  const R = CFG.wheels.radius, rows = [];
  for (const y of [null, R * 0.5, R, 2 * R]) {
    const { phys, car } = make(pool(y), { x: 0, y: 0 }); run(phys, 1.5);
    const g = mean(car.wheels.map(w => w.tire.grip / (car.tyre.mu * (1 + TUNING.variance.muJitter * PHYS_VN(w.body.getPosition().x / TUNING.variance.muWave, 7.3 * car.wheels.indexOf(w) + 0.5)))));
    const s = car.getState(); rows.push({ y, g, d: s.wade ? mean(s.wade.depth) : 0 });
  }
  const want = r => 1 - TUNING.water.grip * r.d / (2 * R);
  check(`grip multiplier = 1 - ${TUNING.water.grip} d/2r per wheel, falling with depth`, rows.every(r => Math.abs(r.g - want(r)) < 0.01) && rows[1].g < rows[0].g && rows[2].g < rows[1].g && rows[3].g < rows[2].g,
    rows.map(r => `d ${n2(r.d)} m: x${n3(r.g)}`).join(', '));
  const deep = make(pool(2.4), { x: 0, y: 0 }); let load = 0; run(deep.phys, 2); for (const w of deep.car.wheels) load += w.load;
  const sd = deep.car.getState(), ev = deep.phys.events.filter(e => e.type === 'stall');
  check('intake under water: the running engine stalls (cause water, hc.water flag); the fully submerged box carries ~35 % of the weight',
    sd.hardcore.stalled && sd.hardcore.water && ev.some(e => e.cause === 'water') && Math.abs(load / deep.car.weight - (1 - TUNING.water.buoy)) < 0.05,
    `stall ${ev.map(e => e.cause)}, wheel load ${n2(load / deep.car.weight)} x weight, sub ${n2(sd.wade.sub)}`);
  const half = make(pool(1.5), { x: 0, y: 0 }); run(half.phys, 2);
  check('chassis box partly under (no intake): running, buoyant, no fake pitch (level as when dry)', half.car.engineRunning() && half.car.getState().wade.sub > 0.2 && Math.abs(half.car.getState().angle - make(pool(null), { x: 0, y: 0 }).car.getState().angle) < 0.01);
  // the dev ford (12 m, 0.45 m deep): every truck crosses it in L (2WD: 4WD is still locked there) without stopping, no stall;
  // stopped in the middle it drives out in L with 4WD
  const f0 = DEV.water[0], rs = [];
  for (const [id, cfg] of Object.entries(VEH_ALL)) {
    let vmin = 99, st = false, dmax = 0, out = false;
    devDrive(DEV, cfg, { secs: 50, spawn: { x: 30, y: groundY(DEV, 30) }, each: s => {
      if (s.x > f0.x0 && s.x < f0.x1) vmin = Math.min(vmin, s.speed);
      if (s.hardcore.stalled) st = true; if (s.wade) dmax = Math.max(dmax, ...s.wade.depth);
      if (s.x > f0.x1 + 6) { out = true; return false; }
    } });
    const mid = (f0.x0 + f0.x1) / 2, { car } = make({ ...DEV, controls: undefined }, { x: mid, y: groundY(DEV, mid) }, cfg);
    Object.assign(car.controls, { fourWD: true }); shiftTo(car, 'L'); car.controls.throttle = 0.6;
    let esc = false; run(car.phys, 30, () => { if (car.getState().x > f0.x1 + 4) { esc = true; return false; } });
    rs.push({ id, out, st, vmin, dmax, esc, stuckAt: car.getState().x });
  }
  check('0.45 m dev ford: every truck crosses in L without stopping or stalling; stopped mid-ford, L + 4WD drives out',
    rs.every(r => r.out && !r.st && r.vmin > 0.1 && r.esc), rs.map(r => `${r.id} ${r.out ? 'ok' : 'STUCK'} vmin ${n2(r.vmin * 3.6)} km/h${r.st ? ' STALL' : ''} wheel ${n2(r.dmax)} m, mid-ford ${r.esc ? 'out' : 'stuck x ' + n2(r.stuckAt)}`).join('; '));
  // fast entry: 35 km/h in H at half gas into the dev ford vs the same run with the water removed. Water drag (wheels + body,
  // one force at the submerged centroid) is capped at maxG: it slows hard but never stops the truck dead or stands it on its
  // nose (was 1.5-3 g, rear wheels up to 1.3 s in the air)
  const fast = (cfg, water) => {
    const lv = { ...DEV, controls: undefined, water: water ? DEV.water : [] }, x0 = 36, { phys, car } = make(lv, { x: x0, y: groundY(DEV, x0) }, cfg);
    run(phys, 1);
    const v = 35 / 3.6, r = cfg.wheels.radius;
    car.chassis.setLinearVelocity(PL.Vec2(v, 0)); for (const w of car.wheels) { w.body.setLinearVelocity(PL.Vec2(v, 0)); w.body.setAngularVelocity(-v / r); }
    car.controls.throttle = 0.5;
    let prev = v, dec = 0, dmax = 0, vmin = 99, a0 = 0, nose = 0, air = 0, airMax = 0, drag = 0;
    run(phys, 7, () => {
      const s = car.getState(), vx = car.chassis.getLinearVelocity().x;
      if (s.x < 49) { a0 = s.angle; prev = vx; return; }
      dec += ((prev - vx) * SPS - dec) * 0.2; prev = vx; dmax = Math.max(dmax, dec / 9.81);
      if (s.x > f0.x0 && s.x < f0.x1) vmin = Math.min(vmin, vx * 3.6);
      nose = Math.min(nose, s.angle - a0); drag = Math.max(drag, car.wet ? car.wet.drag || 0 : 0);
      air = !s.wheels[2].grounded && !s.wheels[3].grounded && s.wheels[0].grounded ? air + 1 / SPS : 0; airMax = Math.max(airMax, air);
      if (s.x > f0.x1 + 2) return false;
    });
    return { dmax, vmin, nose: nose * 57.3, airMax, drag: drag / car.weight, x: car.getState().x };
  };
  const fr = Object.entries(VEH_ALL).map(([id, cfg]) => ({ id, w: fast(cfg, true), d: fast(cfg, false) }));
  check(`fast ford entry (35 km/h, H): water drag <= ${TUNING.water.maxG} g; decel <= dry + ${TUNING.water.maxG} g; slows >= 3 km/h but never stops; no stoppie / nose slam beyond the dry run`,
    fr.every(({ w, d }) => w.drag <= TUNING.water.maxG + 1e-6 && w.dmax <= d.dmax + TUNING.water.maxG + 0.1 && w.vmin < d.vmin - 3 && w.vmin > 10 && w.x > f0.x1 + 1
      && w.airMax <= d.airMax + 0.2 && w.nose >= d.nose - 8),
    fr.map(({ id, w, d }) => `${id} drag ${n2(w.drag)} g, decel ${n2(w.dmax)} (dry ${n2(d.dmax)}) g, vmin ${n2(w.vmin)} (dry ${n2(d.vmin)}) km/h, nose ${n2(w.nose)}° (dry ${n2(d.nose)}°), rear air ${n2(w.airMax)} (dry ${n2(d.airMax)}) s`).join('; '));
});

test('start screen: no ?level= = level01 (dev levels unlisted); level rigs limit the rig choice (cNN short ids)', ['ui', 'smoke'], check => {
  const ids = MANIFEST.vehicles.map(v => v.id);
  const a = LX.startSelection({}), b = LX.startSelection({ qLevel: 'dev_prep', qVehicle: 'crawler03' }), c = LX.startSelection({ storedVehicle: 'crawler02' });
  check('default selection: level01 + crawler01; ?level= / ?vehicle= win; the stored truck is kept; level01 is the first card; dev_prep stays unlisted',
    a.level === 'level01' && a.vehicle === 'crawler01' && b.level === 'dev_prep' && b.vehicle === 'crawler03' && c.level === 'level01' && c.vehicle === 'crawler02'
      && MANIFEST.levels[0].id === 'level01' && !MANIFEST.levels.some(l => l.id === 'dev_prep') && LX.startSelection({ qLevel: '../x' }).level === 'level01',
    `${JSON.stringify(a)} ${JSON.stringify(b)} ${JSON.stringify(c)}`);
  const one = { rigs: ['c01'] }, two = { rigs: ['crawler05', 'C3'] };
  check('rigs: c01 = crawler01; allowed list in manifest order; unknown-only or no key = every rig',
    JSON.stringify(LX.allowedRigs(one, ids)) === '["crawler01"]' && JSON.stringify(LX.allowedRigs(two, ids)) === '["crawler03","crawler05"]'
      && LX.allowedRigs({}, ids) === null && LX.allowedRigs({ rigs: ['nope'] }, ids) === null && LX.allowedRigs(null, ids) === null);
  check('a run on a rigs level uses an allowed rig (picked one if allowed, else the first allowed)',
    LX.pickRig(one, 'crawler04', ids) === 'crawler01' && LX.pickRig(two, 'crawler05', ids) === 'crawler05' && LX.pickRig({}, 'crawler04', ids) === 'crawler04');
});

test('spec-00 props + signs: visual only (zero physics bodies), deterministic fill + clear ranges, validators, render smoke', ['levelsys', 'full'], check => {
  const strip = { ...DEV, props: undefined, propFill: undefined, propClear: undefined, signs: undefined, scenery: undefined };
  const bodies = lv => { const ph = new PhysicsWorld(lv); new Vehicle(ph, CFG, lv.spawn); return ph.world.getBodyCount(); };
  check('props / propFill / signs create zero bodies', bodies(DEV) === bodies(strip), `${bodies(DEV)} vs ${bodies(strip)}`);
  const P = LX.buildProps(DEV), P2 = LX.buildProps(clone(DEV));
  const inClear = P.filter(p => p.fill && DEV.propClear.some(c => p.x >= c.x0 && p.x <= c.x1 && c.layers.includes(p.layer)));
  const edgeH = Math.max(...P.filter(p => /edge/.test(p.layer)).map(p => LX.PROP_KINDS[p.kind].h * p.s));
  check('propFill deterministic, never inside a propClear range for its layer, edge props <= the smallest wheel radius',
    JSON.stringify(P) === JSON.stringify(P2) && !inClear.length && edgeH <= LX.EDGE_MAX_H + 1e-9 && P.length > 100, `${P.length} props, tallest edge prop ${n2(edgeH)} m`);
  const sg = LX.checkSigns(DEV, ICONS, STRINGS), bad = LX.checkSigns({ signs: [{ x: 1, layer: 'near', icon: 'nope', key: 'sign.missing' }, { x: 2, layer: 'far', icon: 'flag', text: 'lower' }] }, ICONS, STRINGS);
  check('signs validator: key in strings/en.json (text <= 12 uppercase), no literal text, icon exists, layer edgeFar | far (dev signs pass, bad ones flagged)', sg.length === 2 && sg.every(g => g.ok) && bad.every(g => !g.ok), bad.map(g => g.why.join('/')).join(' | '));
  check('signs validator: text <= 12 uppercase, icon exists, layer edgeFar | far (dev signs pass, bad ones flagged)', sg.length === 2 && sg.every(g => g.ok) && bad.every(g => !g.ok), bad.map(g => g.why.join('/')).join(' | '));
});

// ---- lip crossing: wheel height continuous every sub-step and every rendered frame (no flat-then-jump stair) -----------------
test('lip crossing: crawling slowly over the edge lip, the tyre height moves < 5 mm per sub-step with no flat-then-jump stair (hub, ground under it, rendered position)', ['edges', 'full'], check => {
  const T = TRAIL, TR = TRAILMOD, ids = Object.keys(VEHICLES).sort(), S30 = 0.5;
  const laneH = (lane, x) => {
    for (const c of lane.chains) {
      if (!c) continue;
      const X = c.x, n = X.length; if (x < X[0] || x > X[n - 1]) continue;
      let i = 0, j = n - 1; while (j - i > 1) { const m = (i + j) >> 1; if (X[m] <= x) i = m; else j = m; }
      const V = c.shape.m_vertices; return V[i].y + (V[j].y - V[i].y) * (x - X[i]) / (X[j] - X[i]);
    }
    return NaN;
  };
  // (a) the envelope under a rounded tyre section is the TRUE max, not a scalloped best-of-samples (was up to 3 mm off on the lip,
  //     13 mm at the rim corner): vs a 4001-point reference across berm, lip and rim corner
  {
    const hw = 0.16, rs = Math.min(T.treadIn, hw), rv = 0.2;
    const ref = z => { let b = -Infinity; for (let k = -2000; k <= 2000; k++) { const u = k / 2000 * hw; b = Math.max(b, TR.edgeOffset(T, null, 0, z + u) - TR.edgeDrop(T, Math.abs(z + u)) - TR.secLift(u, hw, rs, rv)); } return b; };
    let mx = 0, at = 0;
    for (let z = 1.8; z < 3.1; z += 0.0013) { const e = Math.abs(TR.edgeEnv(T, null, 0, z, z, hw, rs, 0, undefined, rv) - ref(z)); if (e > mx) { mx = e; at = z; } }
    check('(a) edge envelope = the true max under the section (< 0.1 mm off a dense reference, berm to rim corner)', mx < 1e-4, `${n3(mx * 1000)} mm at z ${n3(at)}`);
  }
  // (b) every truck crawls out over the lip (L-, light gas, steered): per sub-step on the near tyres while they touch the edge
  //     profile (not hanging): hub step < 5 mm, hub velocity change < 1 mm/sub-step (a stair = flat then a jump); per base step the
  //     collider under the hub has no stair (2nd difference < 3 mm; the old stair was 7-13); per rendered frame (renderer truck frame, 60 Hz = 4 sub-steps) the
  //     drawn hub moves < 2 cm with 2nd difference < 3 mm (old sampled envelope: a 7 mm drawn jolt at the rim corner, crawler02)
  const rows = ids.map(id => {
    const { phys, car } = make({ ground: [{ surface: 'rock', points: [[-200, 0], [400, 0]] }] }, { x: 0, y: 0 }, VEHICLES[id]);
    car.z = 1.4; car._lateralSync(); run(phys, 1);
    shiftTo(car, 'L-'); Object.assign(car.controls, { brake: 0, fourWD: true, range: 'L-', throttle: 0.12, steer: 0.7 });
    const R = car.cfg.wheels.radius, hw = car.tyreWidth / 2, W = [1, 3], m = { hub: 0, acc: 0, gnd: 0, ren: 0, ren2: 0, n: 0, at: '' };
    const on = w => !car.tip && !car.falling && !w.hang && !w.offEdge && Math.abs(w.z) + hw > T.edge && w.body.getPosition().y - R <= laneH(w.lane, w.body.getPosition().x) + 0.01;
    const sub = car._subStep.bind(car), hist = W.map(() => []), gh = W.map(() => []), rh = W.map(() => []);
    car._subStep = (h, k) => {
      W.forEach((wi, j) => {
        const w = car.wheels[wi], y = w.body.getPosition().y, H = hist[j];
        if (!on(w)) { H.length = 0; return; }
        H.push(y); const n = H.length;
        if (n >= 2) { const d = Math.abs(H[n - 1] - H[n - 2]); m.n++; if (d > m.hub) { m.hub = d; m.at = `z ${n3(w.z)}`; } }
        if (n >= 3) m.acc = Math.max(m.acc, Math.abs(H[n - 1] - 2 * H[n - 2] + H[n - 3]));
      });
      return sub(h, k);
    };
    let f = 0;
    run(phys, 20, () => {
      W.forEach((wi, j) => {
        const w = car.wheels[wi], G = gh[j];
        if (!on(w)) { G.length = 0; return; }
        G.push(laneH(w.lane, w.body.getPosition().x)); const n = G.length;
        if (n >= 3) m.gnd = Math.max(m.gnd, Math.abs(G[n - 1] - 2 * G[n - 2] + G[n - 3]));
      });
      if ((++f & 1) === 0) {                                          // a 60 Hz rendered frame: the GL hub (= physics hub) on the 2.5D screen (y − z·sin30)
        const st = car.getState();
        W.forEach((wi, j) => {
          const w = car.wheels[wi], o = st.wheels[wi], Q = rh[j];
          if (!on(w)) { Q.length = 0; return; }
          Q.push((o.hy ?? o.y) - (o.z || 0) * S30); const n = Q.length;
          if (n >= 2) m.ren = Math.max(m.ren, Math.abs(Q[n - 1] - Q[n - 2]));
          if (n >= 3) m.ren2 = Math.max(m.ren2, Math.abs(Q[n - 1] - 2 * Q[n - 2] + Q[n - 3]));
        });
      }
      return !car.tip && !car.wheels.every(w => w.hang || Math.abs(w.z) < T.edge);
    });
    const crossed = car.wheels[1].hang || car.wheels[3].hang || car.tip;
    const ok = crossed && m.n > 200 && m.hub < 0.005 && m.acc < 0.001 && m.gnd < 0.003 && m.ren < 0.02 && m.ren2 < 0.003;
    return { ok, d: `${id}: hub ${n2(m.hub * 1000)} mm (${m.at}), hub dv ${n2(m.acc * 1000)} mm, ground 2nd diff ${n2(m.gnd * 1000)} mm, drawn ${n2(m.ren * 1000)} mm/frame (2nd diff ${n2(m.ren2 * 1000)}), ${m.n} sub-steps${crossed ? '' : ', NOT CROSSED'}` };
  });
  check('(b) crawled out over the lip: hub < 5 mm and velocity change < 1 mm per sub-step, ground under it stair-free, drawn hub < 2 cm/frame stair-free (every truck)',
    rows.every(r => r.ok), rows.map(r => r.d).join('; '));
});

// ---- level prep (900 m tutorial): refuel zones, fuel-burned score, tree anchors, rock marks, winch camera, routes --------
test('level prep: refuel zones fill only parked + engine off (key on stops it), timer pause + ledger; score = fuel burned; tree anchors, marks, pump, winch camera, routes', ['levelsys', 'full'], check => {
  const { scoreRun } = HUD_M;
  const lv = flat('rock', { refuel: [{ x0: -3, x1: 6, rate: 0.2 }], anchors: [{ x: 14, y: 1, kind: 'tree', name: 't' }, { x: 40, y: 1 }],
    marks: [{ x: 3, z: 0.4, kind: 'arrow' }, { x: 5, z: -0.5, kind: 'x' }, { x: 7, z: 0, kind: 'dot' }, { x: 9, z: 0, kind: 'bar' }], finish: { x: 60 }, spawn: { x: 0, y: 0 } });
  // (a) refuel: engine running = no fill; key off parked = fills at rate; key on = stops; outside the zone / rolling = no fill
  {
    const { phys, car } = make(lv, { x: 0, y: 0 }); car.hc.fuel = 0.5; run(phys, 1);
    const f0 = car.hc.fuel; run(phys, 1);
    const runFill = car.hc.fuel - f0, t0 = car.refuelTime;
    car.controls.ignition++; run(phys, 1.5);                         // key off (parked)
    const offFill = car.hc.fuel - (f0 + runFill), st = car.getState();
    car.controls.ignition++; run(phys, 0.2); const atKey = car.hc.fuel; run(phys, 2);
    const keyOnFill = car.hc.fuel - atKey;
    check('refuel: running engine never fills; key off parked fills at the zone rate (0.2 /s); turning the key stops it',
      runFill <= 0 && t0 === 0 && offFill > 0.2 && offFill < 0.31 && st.refuelling && keyOnFill <= 0 && !car.getState().refuelling,
      `running ${n3(runFill)}, off 1.5 s +${n3(offFill)}, key on ${n3(keyOnFill)}`);
    check('refuel ledger: fuelUsed (burn) and fuelAdded (fill) kept apart; refuelTime = s spent filling',
      car.fuelUsed > 0 && Math.abs(car.fuelAdded - offFill) < 0.02 && car.refuelTime > 1 && car.refuelTime < 1.6, `used ${n3(car.fuelUsed)} added ${n3(car.fuelAdded)} t ${n2(car.refuelTime)} s`);
  }
  {
    const { phys, car } = make(lv, { x: 20, y: 0 }); car.hc.fuel = 0.5; run(phys, 1); car.controls.ignition++; run(phys, 2);
    const out = car.hc.fuel;
    const R2 = make(lv, { x: 0, y: 0 }); R2.car.hc.fuel = 0.5; run(R2.phys, 1); R2.car.controls.ignition++;
    R2.car.chassis.setLinearVelocity(PL.Vec2(0.6, 0)); let moving = 0;
    run(R2.phys, 0.3, () => { if (Math.abs(R2.car.getState().speed) > 0.15 && R2.car.getState().refuelling) moving++; });
    check('refuel: outside the zone or rolling (> 0.1 m/s): no fill', Math.abs(out - 0.5) < 0.01 && moving === 0, `outside ${n3(out)}, rolling fills ${moving}`);
    const R3 = make(lv, { x: 0, y: 0 }); R3.car.hc.fuel = 0.99; run(R3.phys, 0.5); R3.car.controls.ignition++; run(R3.phys, 1);
    check('refuel: stops at full (timer resumes)', R3.car.hc.fuel === 1 && !R3.car.getState().refuelling && R3.car.refuelTime < 0.2, `t ${n2(R3.car.refuelTime)} s`);
  }
  // (b) score: fuel BURNED vs fuelRef (refuel never buys points back); par override
  const a = scoreRun({ time: 100, par: 100, burned: 0.3, fuel: 1, damage: 0 }), b = scoreRun({ time: 100, par: 100, fuel: 0.7, damage: 0 });
  const c = scoreRun({ time: 100, par: 100, burned: 1.2, fuel: 1, fuelRef: LX.fuelRef({ spawn: { x: 2 }, finish: { x: 902 } }), damage: 0 });
  check('score: fuel term = 300 x (1 - burned / fuelRef) (a full tank after refuelling still pays for the burn; legacy fuel-left = same); fuelRef = a tank per 245 m',
    a.fuel === 210 && b.fuel === 210 && Math.abs(LX.fuelRef({ spawn: { x: 2 }, finish: { x: 902 } }) - 900 / 245) < 1e-9 && c.fuel === Math.round(300 * (1 - 1.2 / (900 / 245))) && scoreRun({ time: 1, burned: Infinity }).fuel === 0,
    `${a.fuel} / ${b.fuel} / 900 m ${c.fuel}`);
  // (c) anchors keep kind; static view carries refuel + marks
  const P = new PhysicsWorld(lv), S = P.getStatic();
  check('anchors keep kind (tree / post default); getStatic has refuel + marks', S.anchors[0].kind === 'tree' && S.anchors[1].kind === 'post' && S.refuel.length === 1 && S.marks.length === 4 && S.marks[0].kind === 'arrow');
  // (d) routes + refuel helpers
  const RT = { routes: [{ x0: 10, x1: 12, kmh: 3 }, { x: 5, gear: 'L-' }, { x: 20, gear: 'L+', kmh: 6 }, { x0: 30, x1: 40, risk: 'low' }] };
  check('routes: spans win, point entries hold until the next point; data-only entries ignored',
    LX.routeAt(RT, 4) === null && LX.routeAt(RT, 7).gear === 'L-' && LX.routeAt(RT, 11).kmh === 3 && LX.routeAt(RT, 25).gear === 'L+' && LX.routeAt(RT, 35).gear === 'L+' && LX.refuelAt(lv, 2) && !LX.refuelAt(lv, 7));
  // (e) winch camera: anchor inside the view = no bias; far ahead = shifted so it is on screen, the truck stays on screen
  const C = TUNING.fx.camera, vw = 20, vh = 10, near = FX.anchorLook(5, 0, 2, 0, 8, 0, vw, vh), far = FX.anchorLook(5, 0, 2, 0, 30, 6, vw, vh);
  const vis = (t, x, lo, hi, m) => x >= t - lo + m - 1e-9 && x <= t + hi - m + 1e-9;
  check('winch camera: no bias when the anchor is on screen; else the anchor comes on screen while the truck stays in view',
    near[0] === 0 && near[1] === 0 && far[0] > 0 && vis(5 + far[0], 2, 0.46 * vw, 0.54 * vw, C.truckMargin - 1e-6) && far[1] > 0
      && FX.winchAnchor({ x: 0, winch: { attached: false, mx: 2, my: 0.5, maxLength: 16 } }, [{ x: 14, y: 1 }, { x: 40, y: 1 }]).x === 14
      && FX.winchAnchor({ x: 0, winch: { attached: false, mx: 2, my: 0.5, maxLength: 16 } }, [{ x: 40, y: 1 }]) === null,
    `near ${near.map(n2)}, far ${far.map(n2)}`);
  // (f) render smoke (headless GL): tree anchor, pump, marks, camera bias
  if (GLMOD) {
    const { phys, car } = make(lv, { x: 0, y: 0 }), cv = { clientWidth: 800, clientHeight: 450, width: 800, height: 450, getContext: () => P3.ctx, style: {}, getBoundingClientRect: () => ({ width: 800, height: 450 }), addEventListener: P3.noop };
    const R = new GLMOD.RendererGL(cv, { headless: true, atmo: 'day' });
    R.setLevel({ ...phys.getStatic(), bridges: lv.bridges || [] }); R.setVehicle({ ...car.getShape(), paint: CFG.paint, look: CFG.look });
    let err = null, dyn = phys.getDynamic();
    for (let f = 0; f < 30 && !err; f++) { phys.step(1 / 60); dyn = phys.getDynamic(dyn); try { R.draw({ vehicle: car.getState(), dyn, dt: 1 / 60, info: {} }); } catch (e) { err = e; } }
    check('render (GL headless): the level-prep level (tree anchors, refuel zone, marks data) draws without errors; camera eases toward the anchor in reach (pump + marks are not drawn in GL yet)', !err && R._ancK > 0.3, err ? String(err.stack).split('\n').slice(0, 3).join(' | ') : `anchor bias k ${n2(R._ancK)}`);
  }
});

// ---- summary -----------------------------------------------------------------------------------
const failed = results.filter(r => !r.ok);
out('');
const nx = results.filter(r => r.xfail).length;
out(`${results.length - failed.length}/${results.length} tests passed${nx ? ` (${nx} expected-fail)` : ''}${failed.length ? ' — FAILED: ' + failed.map(f => f.name).join('; ') : ''}`);
if (isNode) process.exitCode = failed.length ? 1 : 0;
export { results };
