// In-page half of `node tests/render-angle-tests.js --live`: runs inside the game page with the REAL game loop (rAF, physics,
// HUD -> controls). Checks run right after a real frame is drawn (renderer.draw wrapper): the same frame is redrawn with test
// hides (window.__O2D_TEST.hide), camera state restored and Math.random seeded, so only the hidden part changes.
const T = () => window.__O2D_TEST, O = () => window.offroad;
let want = null, orig = null;
const C30 = Math.cos(Math.PI / 6), S30 = 0.5;

export function install() {
  const R = O().renderer;
  if (orig) return;
  orig = R.draw.bind(R);
  R.draw = frame => { const r = orig(frame); if (want) { const w = want; want = null; try { w.res(w.fn(frame)); } catch (e) { w.rej(e); } } return r; };
}
/** Fixed render resolution (AUTO off: its wall-clock steps would change frames between redraws). */
export function setDpr(d) { const R = O().renderer; R._auto = null; R.q.dpr = d; R.resize(); return [R.canvas.width, R.canvas.height]; }
const onFrame = fn => new Promise((res, rej) => { want = { fn, res, rej }; });
const nextFrame = () => onFrame(() => 0);

/** Redraw `frame` (dt 0) with hides; returns the region's pixels. Camera + seeded random: identical frames but for the hide. */
function shot(frame, hide, rg, cam) {
  const R = O().renderer, t = T(), MR = Math.random; let q = 12345;
  Object.assign(R.cam, cam); t.hide = hide; Math.random = () => ((q = (q * 1103515245 + 12345) >>> 0) / 4294967296);
  try { orig({ ...frame, dt: 0 }); } finally { Math.random = MR; t.hide = null; }
  return R.canvas.getContext('2d').getImageData(rg[0], rg[1], rg[2], rg[3]).data;
}
const shot2 = (f, h, rg, cam) => { shot(f, h, rg, cam); return shot(f, h, rg, cam); };   // switching a hide leaves one frame of state
/** Flagged px (byte offsets, row width W) that have >= 2 flagged 8-neighbours: patches count, 1-px AA dots / lines do not. */
const clump = (L, W) => { const S = new Set(L); let n = 0; for (const i of L) { let k = 0; for (const d of [-4, 4, -4 * W, 4 * W, -4 * W - 4, -4 * W + 4, 4 * W - 4, 4 * W + 4]) if (S.has(i + d)) k++; if (k >= 2) n++; } return n; };
const df = (a, b, i) => Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]));
const clampRg = (x0, y0, x1, y1) => { const c = O().renderer.canvas; x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(c.width, Math.ceil(x1)); y1 = Math.min(c.height, Math.ceil(y1)); return [x0, y0, Math.max(1, x1 - x0), Math.max(1, y1 - y0)]; };
const restore = (frame, cam) => { Object.assign(O().renderer.cam, cam); orig({ ...frame, dt: 0 }); };

// HUD state forced from the test (getters on the real hud.state: the game's tick reads it every frame)
const F = {};
export function force(o) {
  const s = O().hud.state;
  for (const k of Object.keys(o)) { if (!(k in F)) Object.defineProperty(s, k, { get: () => F[k], set: () => {}, configurable: true }); F[k] = o[k]; }
}

/** Scoop vs body: visible scoop px (frame vs scoop hidden) inside the near-side face mask (panels + glass at the near plane). */
function scoopCheck(frame) {
  const R = O().renderer, t = T(), cam = { ...R.cam }, full = [0, 0, R.canvas.width, R.canvas.height];
  t.masks = true; shot2(frame, null, [0, 0, 1, 1], cam); t.masks = false;
  const M = t.mask || {}; t.mask = null;
  if (!M.scoop || !M.side) { restore(frame, cam); return { err: 'no scoop / side mask' }; }
  const sm = M.scoop.getContext('2d').getImageData(...full).data, W = full[2];
  let bx = null; for (let i = 3; i < sm.length; i += 4) if (sm[i] > 0) { const p = i >> 2, X = p % W, Y = (p - X) / W; bx = bx ? [Math.min(bx[0], X), Math.min(bx[1], Y), Math.max(bx[2], X), Math.max(bx[3], Y)] : [X, Y, X, Y]; }
  if (!bx) { restore(frame, cam); return { ns: 0, ov: 0 }; }
  const rg = clampRg(bx[0] - 4, bx[1] - 4, bx[2] + 5, bx[3] + 5), side = M.side.getContext('2d').getImageData(...rg).data;
  const A = shot2(frame, null, rg, cam), B = shot2(frame, { scoop: 1 }, rg, cam);
  let ns = 0, ov = 0; for (let i = 0; i < A.length; i += 4) if (df(A, B, i) > 16) { ns++; if (side[i + 3] >= 250) ov++; }
  restore(frame, cam); return { ns, ov };
}

/** Lamps behind the near face (far hood-nose bulbs ...): none of their visible px on the near-side body faces (seen through the body). */
function innerLampCheck(frame) {
  const R = O().renderer, t = T(), cam = { ...R.cam }, full = [0, 0, R.canvas.width, R.canvas.height];
  t.masks = true; shot2(frame, null, [0, 0, 1, 1], cam); t.masks = false; const M = t.mask || {}; t.mask = null;
  if (!M.side) { restore(frame, cam); return { err: 'no side mask' }; }
  const side = M.side.getContext('2d').getImageData(...full).data, A = shot2(frame, null, full, cam), B = shot2(frame, { innerLamp: 1 }, full, cam);
  let n = 0; for (let i = 0; i < A.length; i += 4) if (df(A, B, i) > 16) n++;
  restore(frame, cam); return { n, ov: n };   // lamps enclosed by a body panel (hook innerLamp): never visible
}
export async function innerLamp(atmo) { T().atmo = atmo; for (let i = 0; i < 4; i++) await nextFrame(); return onFrame(innerLampCheck); }

/** Bulb see-through: bulb disc (0.6 r) pixels with the body panels / glass hidden must equal the normal frame (+-3). */
function bulbCheck(frame) {
  const R = O().renderer, t = T(), cam = { ...R.cam };
  shot2(frame, null, [0, 0, 1, 1], cam);
  const b = t.bulb, r = t.bulbR; if (!b || !r) { restore(frame, cam); return { err: 'no head bulb drawn' }; }
  const rr = Math.max(1.5, r * 0.6), rg = clampRg(b[0] - rr - 1, b[1] - rr - 1, b[0] + rr + 2, b[1] + rr + 2);
  const A = shot2(frame, null, rg, cam), B = shot2(frame, { panels: 1 }, rg, cam);
  let n = 0, bad = 0, mx = 0;
  for (let Y = 0; Y < rg[3]; Y++) for (let X = 0; X < rg[2]; X++) { if (Math.hypot(rg[0] + X + 0.5 - b[0], rg[1] + Y + 0.5 - b[1]) > rr) continue;
    const i = (Y * rg[2] + X) * 4, d = df(A, B, i); n++; mx = Math.max(mx, d); if (d > 3) bad++; }
  restore(frame, cam); return { n, bad, mx, r };
}

/** Log depth order: per touching tyre + body (+ a pass-through control), part px inside a log part nearer than the part's near
 *  face (e1: drawn over the log) / lost to a log part farther than its far face (e2: log over the part). */
function depthCheck(frame, li, za, zb) {
  const R = O().renderer, car = O().car, st = car.getState(), dyn = frame.dyn, L = dyn.logs[li], cam = { ...R.cam }, dm = R.dims;
  const touch = st.wheels.filter(o => Math.hypot(o.x - L.x, o.y - L.y) < o.radius + L.r + 0.06);
  const dynN = { logs: dyn.logs.map((l, i) => i === li ? { ...l, x: -1e4 } : l), planks: dyn.planks };
  shot2(frame, null, [0, 0, 1, 1], cam);
  const ox = R._ox, oy = R._oy, ppm = R.ppm, X0 = ox + L.x * ppm, Y0 = oy - L.y * ppm, rp = L.r * ppm - 2;   // 2 px in: the log's anti-aliased edge legitimately blends with what is behind it
  const rg = clampRg(X0 - rp + za * C30 * ppm, Y0 - rp + za * S30 * ppm, X0 + rp + zb * C30 * ppm + 1, Y0 + rp + zb * S30 * ppm + 1), W = rg[2];
  const P = [];
  for (let y = 0; y < rg[3]; y++) for (let x = 0; x < W; x++) {
    const dx = rg[0] + x - X0, dy = rg[1] + y - Y0, al = (dx * C30 + dy * S30) / ppm, pp = Math.abs(dx * S30 - dy * C30); if (pp > rp) continue;
    const hl = Math.sqrt(rp * rp - pp * pp) / ppm, lo = Math.max(za, al - hl), hi = Math.min(zb, al + hl); if (lo <= hi) P.push((y * W + x) * 4, hi); }
  const A = shot2(frame, null, rg, cam), AN = shot2({ ...frame, dyn: dynN }, null, rg, cam), yaw = st.yaw || 0, out = {};
  const parts = touch.map(o => { const e = dm.tw / 2 * Math.abs(Math.cos(yaw + (o.steer || 0))) + o.radius * Math.abs(Math.sin(yaw + (o.steer || 0))); return [o.name, o.z - e, o.z + e, { ['w:' + o.name]: 1 }]; });
  const zc = st.z || 0, eb = dm.B + 0.25 + 3 * Math.abs(Math.sin(yaw));
  parts.push(['body', zc - eb, zc + eb, { body: 1 }], ['ctl', 9, -9, {}]);
  for (const [n, zF, zN, h] of parts) {
    const B = shot2(frame, h, rg, cam), BN = shot2({ ...frame, dyn: dynN }, h, rg, cam); let e1 = 0, e2 = 0; const mk = [], mk2 = [];
    for (let k = 0; k < P.length; k += 2) { const i = P[k], vis = df(A, B, i) > 16; if (P[k + 1] > zN + 0.05 && vis && df(B, BN, i) > 16) { e1++; mk.push(i); } /* only where the log really shows: an embedded log's lower part is under the ground */ if (P[k + 1] < zF - 0.05 && df(AN, BN, i) > 16 && !vis && df(A, AN, i) > 16) { e2++; mk2.push(i); } }
    out[n] = [clump(mk, W), clump(mk2, W)];   // isolated anti-alias dots along an edge are not a cut / overlap
    if ((e1 > 8 || e2 > 8) && !window.__dbgImg) { if (e1 <= 8) mk.push(...mk2); const c = document.createElement('canvas'); c.width = rg[2]; c.height = rg[3]; const im = new ImageData(new Uint8ClampedArray(A), rg[2], rg[3]);
      const c2 = document.createElement('canvas'); c2.width = rg[2]; c2.height = rg[3]; c2.getContext('2d').putImageData(im, 0, 0); for (const i of mk) { im.data[i] = 255; im.data[i + 1] = 0; im.data[i + 2] = 255; }
      c.getContext('2d').putImageData(im, 0, 0); window.__dbgImg = [n, c2.toDataURL(), c.toDataURL()]; }
  }
  restore(frame, cam); return out;
}

/** Start screen (showroom on the glass): scoop vs body. */
export async function showroomScoop() { for (let i = 0; i < 3; i++) await nextFrame(); return onFrame(scoopCheck); }

/** Truggy / Buggy turned slightly left at crawl on level 1: scoop vs body at yaw targets (deg). */
export async function scoopTurn(targets) {
  const car = O().car, R = O().renderer, out = [];
  const x0 = car.getState().x + 1; car.reset(x0, R._surfY(x0, 1) + 0.3, 0, 1); car.startEngine();
  force({ gas: 0, brake: 0, steer: 0, gate: 'L', fourWD: true, lockF: true, lockR: true });
  for (let i = 0; i < 20; i++) await nextFrame();
  force({ gas: 0.3, steer: -0.6 });
  let k = 0;
  for (let f = 0; f < 900 && k < targets.length; f++) {
    await nextFrame();
    const y = car.yaw * 180 / Math.PI;
    if (y <= targets[k]) { if (window.__O2D_SHOTS) (window.__shots = window.__shots || []).push(R.canvas.toDataURL('image/png')); const r = await onFrame(scoopCheck); out.push({ yaw: +y.toFixed(1), target: targets[k], ...r }); k++; }
  }
  force({ gas: 0, steer: 0, brake: 1 });
  return { out, reached: k, yaw: car.yaw * 180 / Math.PI };
}

/** Front-right tyre over wooden log li (live), depth check on every `every`-th contact frame. */
export async function logDrive(li, every = 3) {
  T().atmo = 'day';   // day contrast (an earlier check may leave night / dusk set)
  const car = O().car, R = O().renderer, ph = O().phys, defs = R.level.logDefs || [], d = defs[li] || {}, L0 = ph.getDynamic().logs[li];
  if (!L0 || /rock|stone/.test(d.surface || '')) return { err: 'log ' + li + ' is not a wooden log' };
  const hz = Math.max(...car.getState().wheels.map(o => o.lz)), part = d.z0 != null || d.z1 != null, Tr = R.trail, LW = Tr.edge + Tr.bermW * 0.5;
  const za = part ? Math.max(-LW, d.z0 ?? -LW) : -LW, zb = part ? Math.min(LW, d.z1 ?? LW) : LW, zm = Math.max(za + 0.3, Math.min(zb - 0.3, hz));
  const x0 = L0.x - 4; car.reset(x0, R._surfY(x0, zm - hz) + 0.2, 0, zm - hz); car.startEngine();
  force({ gas: 0, brake: 0, steer: 0, gate: 'L', fourWD: true, lockF: true, lockR: true });
  for (let i = 0; i < 20; i++) await nextFrame();
  force({ gas: 0.5 });
  const res = {}; let contact = 0, frames = 0;
  for (let f = 0; f < 1500; f++) {
    await nextFrame(); frames++;
    const st = car.getState(), L = ph.getDynamic().logs[li];
    if (Math.min(...st.wheels.map(o => o.x - o.radius)) > L.x + L.r + 0.4) break;
    if (!st.wheels.some(o => Math.hypot(o.x - L.x, o.y - L.y) < o.radius + L.r + 0.06)) continue;
    if (contact++ % every) continue;
    const r = await onFrame(fr => depthCheck(fr, li, za, zb));
    for (const [n, [e1, e2]] of Object.entries(r)) { const q = res[n] || (res[n] = { e1: 0, e2: 0, f1: -1, f2: -1 }); if (e1 > q.e1) { q.e1 = e1; q.f1 = f; } if (e2 > q.e2) { q.e2 = e2; q.f2 = f; } }
  }
  force({ gas: 0, brake: 1 });
  return { res, contact, frames };
}

/** Head bulb see-through at the given atmosphere (truck parked, engine on). */
export async function bulb(atmo) { T().atmo = atmo; for (let i = 0; i < 4; i++) await nextFrame(); return onFrame(bulbCheck); }


/** Under-body parts (axle housings + frame rails: hide 'under') stay inside the truck footprint = bbox of the visible body
 *  panels + tyres (+2 px). Returns px of under-body parts outside it. */
function underCheck(frame) {
  const R = O().renderer, cam = { ...R.cam }, c = R.canvas, full = [0, 0, c.width, c.height], W = c.width;
  const A = shot2(frame, null, full, cam), U = shot2(frame, { under: 1 }, full, cam), N = shot2(frame, { under: 1, body: 1, wheels: 1 }, full, cam);   // footprint: the whole body item (panels + rig) + tyres
  let bb = null, n = 0, out = 0;
  for (let i = 0; i < A.length; i += 4) if (df(U, N, i) > 16) { const p = i >> 2, X = p % W, Y = (p - X) / W; bb = bb ? [Math.min(bb[0], X), Math.min(bb[1], Y), Math.max(bb[2], X), Math.max(bb[3], Y)] : [X, Y, X, Y]; }
  if (!bb) { restore(frame, cam); return { err: 'no body / tyres drawn' }; }
  for (let i = 0; i < A.length; i += 4) if (df(A, U, i) > 16) { n++; const p = i >> 2, X = p % W, Y = (p - X) / W; const m = 2 * (window.devicePixelRatio || 1); if (X < bb[0] - m || X > bb[2] + m || Y < bb[1] - m || Y > bb[3] + m) out++; /* margin 2 px x DPR */ }
  restore(frame, cam); return { n, out, bb };
}
/** Steer to yaw +-target while crawling: check moving, then parked (stopped, wheels still steered). */
export async function underTurn(target, atmo = 'day') {
  const car = O().car, R = O().renderer, res = []; T().atmo = atmo;
  for (const sgn of [-1, 1]) {
    const x0 = car.getState().x + 1, z0 = -sgn * 1.2; car.reset(x0, R._surfY(x0, z0) + 0.3, 0, z0); car.startEngine();
    force({ gas: 0, brake: 0, steer: 0, gate: 'L', fourWD: true, lockF: true, lockR: true });
    for (let i = 0; i < 20; i++) await nextFrame();
    force({ gas: 0.35, steer: sgn });
    let f = 0, worst = null;
    while (f++ < 900 && sgn * car.yaw * 180 / Math.PI < target) {   // every 8th frame while the heading swings
      if (f % 8) { await nextFrame(); continue; }
      const r = await onFrame(underCheck); if (!worst || (r.out || 0) > (worst.out || 0)) { worst = { ...r, yaw: +(car.yaw * 180 / Math.PI).toFixed(1), mode: 'turning ' + atmo };
        if (window.__O2D_SHOTS && r.out) window.__worst = R.canvas.toDataURL('image/png'); } }
    if (worst) res.push(worst);
    const yaw = +(car.yaw * 180 / Math.PI).toFixed(1);
    if (window.__O2D_SHOTS) (window.__shots = window.__shots || []).push(R.canvas.toDataURL('image/png'));
    res.push({ yaw, mode: 'moving ' + atmo, ...(await onFrame(underCheck)) });
    force({ gas: 0, brake: 1 }); for (let i = 0; i < 40; i++) await nextFrame();
    res.push({ yaw: +(car.yaw * 180 / Math.PI).toFixed(1), mode: 'parked ' + atmo, ...(await onFrame(underCheck)) });
  }
  force({ gas: 0, brake: 1, steer: 0 });
  return res;
}
