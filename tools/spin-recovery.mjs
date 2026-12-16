// spin-out recovery per gear: floored against a 2 R step (rear drive, locked), then gas off: time until both rear tyres hook up.
// usage: node tools/spin-recovery.mjs [repo root | .] [surface=rock] [rigs] [gears] [gas=1]   (another root = an older checkout, for before / after)
import { readFileSync } from 'node:fs';
const root = process.argv[2] && process.argv[2] !== '.' ? process.argv[2] : new URL('..', import.meta.url).pathname.replace(/\/$/, ''), surf = process.argv[3] || 'rock', gas = +(process.argv[6] || 1);
const { PhysicsWorld, FIXED_DT } = await import(root + '/engine/physics.js');
const { Vehicle } = await import(root + '/engine/vehicle.js');
const { TUNING } = await import(root + '/engine/tuning.js');
TUNING.variance.noiseAmp = 0; TUNING.variance.muJitter = 0;
const J = p => JSON.parse(readFileSync(root + '/' + p, 'utf8'));
const SPS = Math.round(1 / FIXED_DT), n2 = v => (Number.isFinite(v) ? v.toFixed(2) : 'never');
for (const id of (process.argv[4] || 'crawler01,crawler02,crawler03,crawler04,crawler05').split(',')) {
  const out = [];
  for (const gear of (process.argv[5] || 'L-,L,L+,H').split(',')) {
    const cfg = J(`vehicles/${id}.json`), R = (cfg.tuning ? cfg.tuning.tyre.radius : cfg.wheels.radius), fx = cfg.axles[0].mount[0], H = 2 * R;
    const phys = new PhysicsWorld({ ground: [{ surface: surf, points: [[-50, 0], [8, 0], [8.02, H], [100, H]] }] });
    const car = new Vehicle(phys, cfg, { x: 8 - fx - R - 0.05, y: 0 }), c = car.controls;
    car.startEngine(); c.range = gear; for (let i = 0; i < SPS; i++) phys.stepFixed();
    const rear = [car.wheels[2], car.wheels[3]], tread = () => Math.max(...rear.map(w => Math.abs(w.body.getAngularVelocity()))) * R;
    Object.assign(c, { throttle: gas, fourWD: false, lockR: true });
    let v1 = 0, b1 = 0, k = 0;
    for (let i = 0; i < 3 * SPS; i++) { phys.stepFixed(); if (i > 2 * SPS) { v1 += tread(); b1 += Math.min(...rear.map(w => w.tire.bite)); k++; } }
    const loose = rear.every(w => w.tire.loose), rpm0 = car.rpm;
    c.throttle = 0; let tHook = NaN, tHalf = NaN, t90 = NaN; const v0 = tread();
    for (let i = 1; i <= 6 * SPS; i++) { phys.stepFixed();
      if (!(tHalf >= 0) && tread() <= v0 / 2) tHalf = i * FIXED_DT;
      if (!(t90 >= 0) && Math.min(...rear.map(w => w.tire.bite)) >= 0.9) t90 = i * FIXED_DT;
      if (!(tHook >= 0) && rear.every(w => !w.tire.loose)) { tHook = i * FIXED_DT; break; } }
    out.push(`${gear}: ${loose ? `spin ${n2(v1 / k)} m/s ${Math.round(rpm0)} rpm bite ${n2(b1 / k)} -> half ${n2(tHalf)} s, bite>=0.9 ${n2(t90)} s, hooked ${n2(tHook)} s` : `no spin (tread ${n2(v1 / k)} m/s)`}`);
  }
  console.log(id, surf, out.join(' | '));
}
