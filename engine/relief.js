// engine/relief.js — bedded rocks + terrain micro-relief as GROUND SHAPE (step 6c). Pure math (no planck, no DOM), shared by
// physics.js (tyre + belly lane colliders) and the renderers (meshes built from the same tables): what is drawn = what a tyre touches.
//
// Opt-in: a level with an integer `seed` gets relief (same seed + level data = same shapes on every run); no seed = none.
//   seed     integer
//   relief   false = off | [{x0, x1, amount 0-2 (1), ledges?, roots?}]: scales the per-surface defaults over a stretch
//   fields   [{x0, x1, kind 'boulders', density 0-1 (0.5), size 0.1-0.55 m (0.3: tallest rock), rough 0-1 (0.5: blocky / leaning
//            / facets), z0?, z1?, seed?}]: a boulder field (rocks bedded in the ground, generated)
//   logs     a full-width rock log that is not `free` = a bedded ROCK ROW (no body): a row of stones across the trail at its
//            x, the tallest as high as the old circle, the others 72-100 % of it (isBedded)
//
// Two parts:
//   1. PATCHES (rows, fields, ledges / lips on rock, roots on dirt): a height grid H >= 0 on columns xs (non-uniform, the physics
//      lane vertices sit exactly on them) x uniform rows z; the surface is BILINEAR per cell (linear along x at any fixed z, so
//      a lane chain through the columns is exact). Drawn as a 4-triangle fan per cell (centre vertex on the surface): the mesh
//      is within |twist| / 16 of it (P.err, measured per patch; test 'relief: mesh = physics').
//   2. UNDULATION (reliefNoise): the 1-3 cm lane micro-noise x a per-surface share + two long octaves (per-surface amplitude),
//      evaluated per lane vertex and linear between, drawn the same way (render-math): no extra vertices.
import { TRAIL, microNoise } from './trail.js';
import { TUNING } from './tuning.js';
import { rng } from './rough.js';

const smooth = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, lo, hi, d) => (Number.isFinite(+v) && v != null ? clamp(+v, lo, hi) : d);
const mix = (a, b, c = 0) => (Math.imul(a | 0, 0x9E3779B1) ^ Math.imul((b | 0) + 0x7F4A7C15, 0x85EBCA6B) ^ Math.imul((c | 0) + 0x165667B1, 0xC2B2AE35)) >>> 0;
/** Integer lattice hash -> [0, 1) (imul only: the same on every device). */
function ih(i, j, s) {
  let h = Math.imul(i | 0, 374761393) ^ Math.imul(j | 0, 668265263) ^ Math.imul(s | 0, 2147483629);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
/** Smooth 2D value noise in [-1, 1] on the integer hash. */
export function vn2(x, z, s) {
  const i = Math.floor(x), j = Math.floor(z), u = x - i, v = z - j, su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
  const a = ih(i, j, s), b = ih(i + 1, j, s), c = ih(i, j + 1, s), d = ih(i + 1, j + 1, s);
  return 2 * (a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv) - 1;
}

const ROCK_RE = /rock|stone|boulder/;
/** A level log that is a bedded rock row (ground shape, no body): rock, full width, not loose, not a formation boulder. */
export const isBedded = l => !!l && ROCK_RE.test(l.surface || '') && !l.free && !l.formation && l.z0 == null && l.z1 == null;

/** Stock surface a (level) surface name stands for: the longest key of `table` its name contains ('slickmud' -> mud). */
function stockOf(name, table) {
  let best = null, len = 0;
  for (const k in table) if (k !== 'def' && k.length > len && (name || '').includes(k)) { best = k; len = k.length; }
  return best;
}

/** Authored ground (runs of [x, y] points): height (max over runs), grade and run surface at x. */
function groundFn(runs) {
  const R = (runs || []).filter(r => r.points && r.points.length >= 2).map(r => ({ p: r.points, s: r.surface || 'dirt' }));
  let x0 = Infinity, x1 = -Infinity;
  for (const r of R) { x0 = Math.min(x0, r.p[0][0]); x1 = Math.max(x1, r.p[r.p.length - 1][0]); }
  const seg = (x, f) => {
    let y = -Infinity, g = 0, s = 'dirt';
    for (const r of R) {
      const p = r.p, n = p.length;
      if (x < p[0][0] || x > p[n - 1][0]) continue;
      let i = 0, hi = n - 1;
      while (hi - i > 1) { const m = (i + hi) >> 1; if (p[m][0] <= x) i = m; else hi = m; }
      const a = p[i], b = p[hi], dx = b[0] - a[0], v = dx > 1e-9 ? a[1] + (b[1] - a[1]) * (x - a[0]) / dx : Math.max(a[1], b[1]);
      if (v > y) { y = v; g = dx > 1e-9 ? (b[1] - a[1]) / dx : 1e9; s = r.s; }
    }
    return f === 0 ? (y === -Infinity ? 0 : y) : f === 1 ? g : s;
  };
  return { x0: Number.isFinite(x0) ? x0 : 0, x1: Number.isFinite(x1) ? x1 : 0, y: x => seg(x, 0), grade: x => seg(x, 1), surf: x => seg(x, 2) };
}

// ---- sources -------------------------------------------------------------------------------------------------------------
/** Rock row from a bedded log def: the old circle (resting on the ground, bedded by `embed`) cut into stones across the trail. */
function rowSource(l, i, seed, G, C, env) {
  const R = rng(mix(seed, 0x51, i)), r = l.r ?? 0.3, RC = C.row, zm = C.zMax;
  let cy = -Infinity;
  for (let k = -24; k <= 24; k++) { const dx = r * k / 24, v = G.y(l.x + dx) + Math.sqrt(Math.max(0, r * r - dx * dx)); if (v > cy) cy = v; }
  cy -= 2 * r * (l.embed ?? env.embed ?? 0.25) + (env.hover ?? 0.006);
  const dx = clamp(r / 5, RC.dx[0], RC.dx[1]), kS = Math.max(0, Math.floor(RC.shift * r / dx));
  const slots = [];
  for (let z = -zm; z < zm - 1e-9;) {
    let w = RC.slot[0] + (RC.slot[1] - RC.slot[0]) * R();
    if (zm - (z + w) < RC.slot[0]) w = zm - z;
    slots.push({ zc: z + w / 2, hw: w / 2, sc: RC.scale[0] + (RC.scale[1] - RC.scale[0]) * R(), sx: (Math.floor(R() * (2 * kS + 1)) - kS) * dx,
      wf: RC.width[0] + (RC.width[1] - RC.width[0]) * R(), lean: (2 * R() - 1) * RC.lean, fac: RC.facet, key: mix(seed, i * 64 + slots.length, 7) | 0 });
    z += w;
  }
  // the tallest stone = the old circle itself, in one of the slots a tyre can reach
  const reach = slots.filter(s => Math.abs(s.zc) <= TRAIL.edge - 0.3), top = reach[Math.floor(R() * reach.length)] || slots[0];
  top.sc = 1; top.sx = 0; top.wf = 1; top.lean = 0; top.fac = 0;
  const K = Math.ceil((r * RC.width[1] + kS * dx) / dx) + 1, cols = [];
  for (let k = -K; k <= K; k++) cols.push(l.x + k * dx);
  const topH = cy + r - G.y(l.x);
  const f = (x, z, o) => {
    let h = 0, id = 0;
    for (let k = 0; k < slots.length; k++) {
      const s = slots[k], t = (z - s.zc) / (s.hw * RC.lap);
      if (t <= -1 || t >= 1) continue;
      const t2 = t * t, fz = Math.sqrt(1 - t2 * t2), u0 = (x - l.x - s.sx) / (r * s.wf * Math.sqrt(fz));   // rounded in plan: shorter along x toward its sides
      if (u0 <= -1 || u0 >= 1) continue;
      // one stone: the circle arc along x (leaning: its crest moved fore / aft), a rounded dome across z (down to the ground at
      // its sides: stones stand apart, overlapping by `lap`), an oval in plan, facets (± fac of its height, none at the crest)
      const u = clamp(u0 + s.lean * (1 - u0 * u0), -1, 1);
      const fj = s.fac ? 1 + s.fac * (2 * ih(Math.round((x - l.x) / dx), Math.round(z / RC.dz), s.key) - 1) * (0.3 + 0.7 * Math.max(u0 * u0, t2)) : 1;
      const h0 = Math.min(topH, cy + r * Math.sqrt(1 - u * u) - G.y(x)), v = h0 * s.sc * fz * fj;   // (never taller than the old circle stood over its own ground)
      if (v > h) { h = v; id = k + 1; }
    }
    if (o) o.id = id;
    return h;
  };
  return { x0: cols[0], x1: cols[cols.length - 1], cols, dz: RC.dz, zm, f, kind: 'row', surface: 'rock', src: i, r, x: l.x, top: topH };
}

/** Boulder field: rocks + rubble rasterised on its own jittered grid, faces clamped; a ready grid source. */
function fieldSource(d, i, seed, G, C) {
  const x0 = +d.x0, x1 = +d.x1;
  if (!(x1 > x0 + 1)) return null;
  const FC = C.field, zm = C.zMax, zA = num(d.z0, -zm, zm, -zm), zB = num(d.z1, -zm, zm, zm);
  if (!(zB > zA + 0.3)) return null;
  const S = num(d.size, 0.1, 0.55, 0.3), D = num(d.density, 0, 1, 0.5), Q = num(d.rough, 0, 1, 0.5);
  const R = rng(mix(seed, 0xF1, d.seed != null ? d.seed | 0 : i));
  const nx = Math.max(3, Math.round((x1 - x0) / FC.dx) + 1), sx = (x1 - x0) / (nx - 1), cols = new Array(nx);
  for (let k = 0; k < nx; k++) cols[k] = x0 + sx * (k === 0 || k === nx - 1 ? k : k + FC.jit * (2 * R() - 1));
  const dz = FC.dz, nz = Math.round(2 * zm / dz) + 1, z0 = -zm, H = new Float64Array(nx * nz), ID = new Uint16Array(nx * nz);
  const len = x1 - x0, area = len * (zB - zA), a0 = FC.rad[0] + FC.rad[1] * S;
  const rocks = [], add = (big) => {
    const a = big ? a0 : FC.rubble[0] + (FC.rubble[1] - FC.rubble[0]) * R();
    const ax = big ? a * (0.6 + 0.8 * R()) : a, az = big ? a * (0.6 + 0.8 * R()) : a * (0.7 + 0.6 * R());
    const t = (2 * R() - 1) * 0.6, c = (1 - t * t) / (1 + t * t), s = 2 * t / (1 + t * t);
    const h = big ? S * (0.45 + 0.55 * R()) * Math.min(1, 1.2 * Math.min(ax, az) / a) : FC.rubbleH[0] + (FC.rubbleH[1] - FC.rubbleH[0]) * R();
    rocks.push({ cx: x0 + (big ? ax * 0.6 : 0) + (len - (big ? ax * 1.2 : 0)) * R(), cz: zA + (zB - zA) * R(), ax, az, c, s, h,
      blocky: big && R() < 0.6 * Q, lean: big ? (R() - 0.5) * 0.5 * Q : 0, flat: big ? 0.12 + 0.38 * R() * Q : 0, k: 0.35 + 0.3 * R() });
  };
  const nBig = Math.round(D * area / (Math.PI * a0 * a0 * FC.cover)), nRub = Math.round(D * area * FC.rubbleN);
  for (let k = 0; k < nBig; k++) add(true);
  for (let k = 0; k < nRub; k++) add(false);
  rocks.forEach((q, qi) => {
    const ext = Math.max(q.ax, q.az) * 1.05;
    let ia = 0; while (ia < nx - 1 && cols[ia] < q.cx - ext) ia++;
    const ja = Math.max(0, Math.floor((q.cz - ext - z0) / dz)), jb = Math.min(nz - 1, Math.ceil((q.cz + ext - z0) / dz));
    for (let a = ia; a < nx && cols[a] <= q.cx + ext; a++) for (let j = ja; j <= jb; j++) {
      const X = cols[a] - q.cx, Z = z0 + j * dz - q.cz, u = (X * q.c + Z * q.s) / q.ax, v = (Z * q.c - X * q.s) / q.az;
      let d2 = u * u + v * v;
      if (q.blocky) d2 = Math.sqrt(u * u * u * u + v * v * v * v);
      if (d2 >= 1) continue;
      const pr = Math.min(1, (q.k * Math.sqrt(1 - d2) + (1 - q.k) * (1 - d2)) / (1 - q.flat)), h = q.h * pr * (1 + q.lean * u);
      if (h > H[a * nz + j]) { H[a * nz + j] = h; ID[a * nz + j] = qi + 1; }
    }
  });
  // facets (± rough x facet m on the rocks), end / side fades, then face clamps: along x <= slope (45° for tall fields), across z <= zSlope
  const key = mix(seed, 0xFA, i), kx = S > FC.tall ? FC.slope[1] : FC.slope[0];
  for (let a = 0; a < nx; a++) {
    const fx = smooth(Math.min(cols[a] - x0, x1 - cols[a]) / FC.fade);
    for (let j = 0; j < nz; j++) {
      const z = z0 + j * dz, o = a * nz + j;
      let h = H[o];
      if (h > 0.03) h += Q * FC.facet * (2 * ih(a, j, key) - 1);
      const fz = (d.z0 != null ? smooth((z - zA) / FC.zFade + 0.5) : 1) * (d.z1 != null ? smooth((zB - z) / FC.zFade + 0.5) : 1);
      H[o] = Math.max(0, h) * fx * fz;
    }
  }
  for (let j = 0; j < nz; j++) {                                      // largest surface <= H with |dH/dx| <= kx
    for (let a = 1; a < nx; a++) { const m = H[(a - 1) * nz + j] + kx * (cols[a] - cols[a - 1]); if (H[a * nz + j] > m) H[a * nz + j] = m; }
    for (let a = nx - 2; a >= 0; a--) { const m = H[(a + 1) * nz + j] + kx * (cols[a + 1] - cols[a]); if (H[a * nz + j] > m) H[a * nz + j] = m; }
  }
  for (let a = 0; a < nx; a++) {
    const m = FC.zSlope * dz;
    for (let j = 1; j < nz; j++) if (H[a * nz + j] > H[a * nz + j - 1] + m) H[a * nz + j] = H[a * nz + j - 1] + m;
    for (let j = nz - 2; j >= 0; j--) if (H[a * nz + j] > H[a * nz + j + 1] + m) H[a * nz + j] = H[a * nz + j + 1] + m;
  }
  for (let j = 0; j < nz; j++) H[j] = H[(nx - 1) * nz + j] = 0;
  return { x0, x1, cols, dz, zm, kind: 'field', surface: 'rock', src: i, grid: { nz, z0, H, ID }, size: S, density: D };
}

/** Rock ledge (a slab step: short face, long tilted back) or lip (up and down) across the trail top, on a skewed, jagged line. */
function ledgeSource(x, key, C, amount) {
  const R = rng(key), LC = C.ledge, zr = TRAIL.edge + C.zFade, lip = R() < LC.lipShare;
  const h = (lip ? LC.lipH[0] + (LC.lipH[1] - LC.lipH[0]) * R() : LC.h[0] + (LC.h[1] - LC.h[0]) * R()) * Math.min(1.25, 0.6 + 0.4 * amount);
  const sk = (2 * R() - 1) * LC.skew, dir = R() < LC.down ? -1 : 1, run = LC.run[0] + (LC.run[1] - LC.run[0]) * R(), fw = LC.face;
  const w = lip ? LC.lipW[0] + (LC.lipW[1] - LC.lipW[0]) * R() : 0, band = Math.abs(sk) * zr + LC.jag + 0.05;
  const xl = z => x + sk * z + LC.jag * vn2(z / 0.45, 3.3, key);
  const hz = z => h * (0.55 + 0.45 * (0.5 + 0.5 * vn2(z / 0.9, 9.1, key))) * (1 - smooth((Math.abs(z) - (TRAIL.edge - C.zFade)) / (2 * C.zFade)));
  const cols = [];
  let xa, xb, f;
  if (lip) {
    xa = x - band - 0.02; xb = x + band + w + 0.02;
    f = (X, z) => { const t = (X - xl(z)) / w; return t <= 0 || t >= 1 ? 0 : hz(z) * Math.min(1, Math.min(t, 1 - t) * w / fw); };
    for (let c = xa; c < xb - 1e-9; c += LC.dx) cols.push(c); cols.push(xb);
  } else {
    const tail = run * LC.tail, fa = x - band - 0.02, fb = x + band + fw + 0.02;
    if (dir > 0) { xa = fa; xb = x + run; f = (X, z) => hz(z) * clamp((X - xl(z)) / fw, 0, 1) * clamp((xb - X) / tail, 0, 1); for (let c = fa; c < fb - 1e-9; c += LC.dx) cols.push(c); cols.push(fb, Math.max(fb + 0.05, xb - tail), xb); }
    else { xa = x - run; xb = fb; f = (X, z) => hz(z) * clamp((xl(z) + fw - X) / fw, 0, 1) * clamp((X - xa) / tail, 0, 1); cols.push(xa, Math.min(fa - 0.05, xa + tail)); for (let c = fa; c < fb - 1e-9; c += LC.dx) cols.push(c); cols.push(fb); }
  }
  return { x0: xa, x1: xb, cols, dz: LC.dz, zm: zr, f, kind: lip ? 'lip' : 'ledge', surface: null, auto: true };
}

/** Root: a narrow ridge across the dirt on a skewed, wandering line, thicker toward the side it grows from. */
function rootSource(x, key, C, amount) {
  const R = rng(key), RC = C.root, zr = TRAIL.edge + C.zFade;
  const h = (RC.h[0] + (RC.h[1] - RC.h[0]) * R()) * Math.min(1.25, 0.6 + 0.4 * amount), w = RC.w[0] + (RC.w[1] - RC.w[0]) * R();
  const sk = (2 * R() - 1) * RC.skew, side = R() < 0.5 ? -1 : 1, band = Math.abs(sk) * zr + RC.wander + w + 0.03;
  const xr = z => x + sk * z + RC.wander * vn2(z / 0.8, 1.7, key);
  const f = (X, z) => {
    const t = (X - xr(z)) / w; if (t <= -1 || t >= 1) return 0;
    const b = 1 - t * t, thick = 0.45 + 0.55 * smooth((side * z + TRAIL.edge) / (2 * TRAIL.edge));
    return h * b * b * thick * (0.75 + 0.25 * vn2(z / 0.5, 6.2, key)) * (1 - smooth((Math.abs(z) - (TRAIL.edge - C.zFade)) / (2 * C.zFade)));
  };
  const cols = []; for (let c = x - band; c < x + band - 1e-9; c += RC.dx) cols.push(c); cols.push(x + band);
  return { x0: cols[0], x1: x + band, cols, dz: RC.dz, zm: zr, f, kind: 'root', surface: null, auto: true };
}

/** Sources -> x-disjoint patches (overlapping sources share one grid: union columns, finest rows, max height). */
function toPatches(src, C) {
  src.sort((a, b) => a.x0 - b.x0);
  const out = [];
  for (let i = 0; i < src.length;) {
    let j = i + 1, x1 = src[i].x1;
    while (j < src.length && src[j].x0 <= x1 + 0.06) { x1 = Math.max(x1, src[j].x1); j++; }
    const grp = src.slice(i, j), one = grp.length === 1 && grp[0].grid;
    let xs, dz, zm, nz, z0, H, ID = null;
    if (one) { const g = grp[0].grid; xs = Float64Array.from(grp[0].cols); dz = grp[0].dz; zm = grp[0].zm; nz = g.nz; z0 = g.z0; H = Float32Array.from(g.H); ID = g.ID; }
    else {
      const all = []; for (const s of grp) for (const c of s.cols) all.push(c);
      all.sort((a, b) => a - b);
      const cl = [all[0]]; for (let k = 1; k < all.length; k++) if (all[k] - cl[cl.length - 1] >= C.minDx) cl.push(all[k]);
      if (all[all.length - 1] - cl[cl.length - 1] > 1e-9) cl[cl.length - 1] = all[all.length - 1];
      xs = Float64Array.from(cl); dz = Math.min(...grp.map(s => s.dz)); zm = Math.max(...grp.map(s => s.zm));
      nz = Math.round(2 * zm / dz) + 1; dz = 2 * zm / (nz - 1); z0 = -zm; H = new Float32Array(xs.length * nz); ID = new Uint16Array(xs.length * nz);
      const fs = grp.map(s => (s.grid ? gridFn(s) : s.f)), o = { id: 0 };
      for (let a = 1; a < xs.length - 1; a++) for (let b = 0; b < nz; b++) {
        let h = 0, id = 0;
        for (let k = 0; k < fs.length; k++) { o.id = 0; const v = fs[k](xs[a], z0 + b * dz, o); if (v > h) { h = v; id = (k << 8) + (o.id & 255) + 1; } }
        H[a * nz + b] = h; ID[a * nz + b] = id;
      }
    }
    const P = { x0: xs[0], x1: xs[xs.length - 1], xs, nx: xs.length, z0, dz, nz, zm, H, ID,
      kind: grp.find(s => s.kind === 'field') ? 'field' : grp[0].kind, surface: grp.find(s => s.surface) ? 'rock' : null, auto: grp.every(s => s.auto),
      rows: grp.filter(s => s.kind === 'row').map(s => ({ x: s.x, r: s.r, top: s.top, src: s.src })), fields: grp.filter(s => s.kind === 'field').map(s => s.src), _i: 0 };
    let hm = 0, tw = 0, er = 0;
    for (let k = 0; k < H.length; k++) if (H[k] > hm) hm = H[k];
    const nMax = TUNING.relief.meshMax, tol16 = 16 * TUNING.relief.meshTol;
    for (let a = 0; a < P.nx - 1; a++) for (let b = 0; b < nz - 1; b++) {
      const t = Math.abs(H[a * nz + b] + H[(a + 1) * nz + b + 1] - H[(a + 1) * nz + b] - H[a * nz + b + 1]); if (t > tw) tw = t;
      const n = Math.min(nMax, Math.max(1, Math.ceil(Math.sqrt(t / tol16)))), e = t / (16 * n * n); if (e > er) er = e;   // each cell picks its own split (reliefMesh)
    }
    P.hmax = hm; P.twist = tw;
    P.err = er;                                                       // the drawn mesh's largest distance from the bilinear surface (reliefMesh): <= meshTol unless a cell needs more than meshMax splits
    if (hm > 1e-4) out.push(P);
    i = j;
  }
  return out;
}
function gridFn(s) {
  const P = { xs: s.cols, nx: s.cols.length, z0: s.grid.z0, dz: s.dz, nz: s.grid.nz, zm: s.zm, H: s.grid.H, x0: s.x0, x1: s.x1, _i: 0 };
  return (x, z) => (x <= P.x0 || x >= P.x1 ? 0 : heightIn(P, x, z));
}

/** Stretches where no ledge / root may sit: pads, bridges, steps, other obstacles. */
function keepOuts(level, src, env) {
  const K = [], add = (a, b) => { if (b > a) K.push([a, b]); };
  if (level.spawn) add(level.spawn.x - 5, level.spawn.x + 5);
  if (level.finish) add(level.finish.x - 4, level.finish.x + 4);
  for (const c of level.checkpoints || []) add((c.x ?? c) - 3.5, (c.x ?? c) + 3.5);
  for (const b of level.bridges || []) if (b.from && b.to) add(b.from[0] - 3.5, b.to[0] + 2.5);
  for (const q of level.refuel || []) add(q.x0 - 1, q.x1 + 1);
  for (const q of level.water || []) add(q.x0 - 1, q.x1 + 1);
  for (const q of level.rough || []) add(q.x0 - 1, q.x1 + 1);
  for (const q of level.zones || []) if (q.dy) add((q.x0 ?? -1e9) - 2, (q.x1 ?? 1e9) + 2);
  for (const l of level.logs || []) add(l.x - (l.r ?? 0.3) - 1.5, l.x + (l.r ?? 0.3) + 1.5);
  for (const p of level.polygons || []) { let a = Infinity, b = -Infinity; for (const q of p.points || []) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); } add(a - 1.5, b + 1.5); }
  for (const a of level.anchors || []) add(a.x - 0.5, a.x + 0.5);
  for (const s of src) add(s.x0 - 1.5, s.x1 + 1.5);
  return (a, b) => K.some(q => b > q[0] && a < q[1]);
}

/** `relief` stretch overrides at x: {amount, ledges, roots} (defaults 1). */
function amountAt(level, x) {
  const o = { amount: 1, ledges: 1, roots: 1 };
  for (const q of Array.isArray(level.relief) ? level.relief : []) if (x >= q.x0 && x <= q.x1) { o.amount = num(q.amount, 0, 2, 1); o.ledges = num(q.ledges, 0, 3, 1); o.roots = num(q.roots, 0, 3, 1); break; }
  return o;
}

/** Ledges / lips on rock, roots on dirt: walked along the level by surface (trail centre), spaced by the per-surface `per`. */
function autoSources(level, seed, G, env, blocked, C) {
  const out = [], step = 0.5, R = rng(mix(seed, 0xA7, 1));
  let next = { ledge: G.x0 + C.ledge.per * R(), root: G.x0 + C.root.per * R() }, n = 0;
  for (let x = G.x0 + 2; x < G.x1 - 6; x += step) {
    const st = stockOf(env.surfaceAt(G.surf(x), x, G.y(x)), C.und.surf), kind = st === 'rock' ? 'ledge' : st === 'dirt' || st === 'grassdirt' ? 'root' : null;
    if (!kind || x < next[kind]) continue;
    const A = amountAt(level, x), dens = A.amount * (kind === 'ledge' ? A.ledges : A.roots), CK = C[kind];
    if (!(dens > 0)) { next[kind] = x + CK.per; continue; }
    const s = kind === 'ledge' ? ledgeSource(x, mix(seed, 0x1ED, n), C, A.amount) : rootSource(x, mix(seed, 0x200, n), C, A.amount);
    n++;                                                              // (a refused spot still uses up its key: the next try is another shape)
    let ok = s.x0 > G.x0 + 1 && s.x1 < G.x1 - 1 && !blocked(s.x0 - 0.4, s.x1 + 0.4);
    // the whole footprint on the same surface, never on steep ground
    for (let q = s.x0 - 0.4; ok && q <= s.x1 + 0.4; q += 0.25) if (stockOf(env.surfaceAt(G.surf(q), q, G.y(q)), C.und.surf) !== st || Math.abs(G.grade(q)) > CK.grade) ok = false;
    if (!ok) continue;
    out.push(s);
    next[kind] = s.x1 + CK.per * (0.6 + 0.8 * R()) / dens;
  }
  return out;
}

/** Undulation tables along x (every `und.step` m): micro-noise share + the two long-octave amplitudes, by the surface at the
 *  trail centre, eased off on steep ground (und.grade) and near bridges, scaled by the level `relief` amount, then smoothed. */
function undTable(level, G, env, C, seed) {
  const U = C.und, st = U.step, n = Math.max(2, Math.ceil((G.x1 - G.x0) / st) + 1), mic = new Float32Array(n), a1 = new Float32Array(n), a2 = new Float32Array(n);
  const br = (level.bridges || []).filter(b => b.from && b.to).map(b => [b.from[0] - 2.5, b.to[0] + 2.5]);
  for (let i = 0; i < n; i++) {
    const x = Math.min(G.x1, G.x0 + i * st), s = stockOf(env.surfaceAt(G.surf(x), x, G.y(x)), U.surf), a = U.surf[s] || U.surf.def;
    const g = Math.abs(G.grade(x)), k = (1 - smooth((g - U.grade[0]) / (U.grade[1] - U.grade[0]))) * amountAt(level, x).amount * (br.some(b => x > b[0] && x < b[1]) ? 0 : 1);
    mic[i] = C.micro[s] ?? 1; a1[i] = a[0] * k; a2[i] = a[1] * k;
  }
  const blur = A => { for (let p = 0; p < 2; p++) { let prev = A[0]; for (let i = 0; i < n; i++) { const c = A[i], nx = A[Math.min(n - 1, i + 1)]; A[i] = (prev + 2 * c + nx) / 4; prev = c; } } };
  blur(mic); blur(a1); blur(a2);
  return { x0: G.x0, inv: 1 / st, n, mic, a1, a2, s1: mix(seed, 0x0D, 1) | 0, s2: mix(seed, 0x0D, 2) | 0 };
}

/**
 * Build a level's relief (null without a `seed`, or `relief: false`). env: { runs (authored ground runs), surfaceAt(base, x, y)
 * -> surface name at the trail centre, embed / hover (LOG defaults) }.
 * -> { seed, patches (sorted, x-disjoint), und, bedded: Set of level.logs indices that became rock rows }
 */
export function buildRelief(level, env) {
  if (!level || level.seed == null || level.relief === false || !Number.isFinite(+level.seed)) return null;
  const C = TUNING.relief, seed = (level.seed | 0) >>> 0, G = groundFn(env.runs), src = [], bedded = new Set();
  (level.logs || []).forEach((l, i) => { if (isBedded(l) && l.x - (l.r ?? 0.3) > G.x0 && l.x + (l.r ?? 0.3) < G.x1) { src.push(rowSource(l, i, seed, G, C, env)); bedded.add(i); } });
  (level.fields || []).forEach((f, i) => { const s = (f.kind || 'boulders') === 'boulders' ? fieldSource(f, i, seed, G, C) : null; if (s) src.push(s); });
  const blocked = keepOuts({ ...level, logs: (level.logs || []).filter((l, i) => !bedded.has(i)) }, src, env);
  for (const s of autoSources(level, seed, G, env, blocked, C)) src.push(s);
  return { seed, patches: toPatches(src, C), und: undTable(level, G, env, C, seed), bedded };
}

// ---- lookups (per lane vertex per step: no allocation) --------------------------------------------------------------------
/** Patch whose x range holds x (or null). */
export function patchAt(R, x) {
  if (!R) return null;
  const P = R.patches;
  let lo = 0, hi = P.length - 1;
  while (lo <= hi) { const m = (lo + hi) >> 1, p = P[m]; if (x < p.x0) hi = m - 1; else if (x > p.x1) lo = m + 1; else return p; }
  return null;
}
/** Column index i with xs[i] <= x <= xs[i + 1] (last hit kept: lane vertices are visited in order). */
function colOf(P, x) {
  const X = P.xs;
  let i = P._i;
  if (!(X[i] <= x && x <= X[i + 1])) {
    let hi = P.nx - 1; i = 0;
    while (hi - i > 1) { const m = (i + hi) >> 1; if (X[m] <= x) i = m; else hi = m; }
    P._i = i;
  }
  return i;
}
/** Bilinear height of patch P at (x, z): x inside [x0, x1], z clamped to the rows. */
function heightIn(P, x, z) {
  const i = colOf(P, x), X = P.xs, u = (x - X[i]) / (X[i + 1] - X[i]), nz = P.nz, H = P.H;
  const f = (clamp(z, -P.zm, P.zm) - P.z0) / P.dz, j = Math.min(nz - 2, Math.floor(f)), t = f - j, a = i * nz + j, b = a + nz;
  const h0 = H[a] + (H[a + 1] - H[a]) * t, h1 = H[b] + (H[b + 1] - H[b]) * t;
  return h0 + (h1 - h0) * u;
}
/** Relief patch height (m, >= 0) at (x, z): 0 outside every patch. */
export function reliefAt(R, x, z) { const P = patchAt(R, x); return P ? heightIn(P, x, z) : 0; }
/** Height under a tyre of half width hw centred at z: the highest of 5 lines across its tread (it rides what it overlaps). */
export function reliefTyre(R, x, z, hw) {
  const P = patchAt(R, x); if (!P) return 0;
  const e = Math.max(0, hw - TUNING.relief.tread);
  let h = heightIn(P, x, z);
  if (e > 0) { let v = heightIn(P, x, z - e); if (v > h) h = v; v = heightIn(P, x, z + e); if (v > h) h = v; v = heightIn(P, x, z - e / 2); if (v > h) h = v; v = heightIn(P, x, z + e / 2); if (v > h) h = v; }
  return h;
}
/** Highest of H + (z − zq)·tl over z in [za, zb] (chassis belly: body section, tilted by the roll); out.u = that z − zq.
 *  Exact: H is linear in z between rows, so the rows inside the span + its two ends are enough. -Infinity = no patch. */
export function reliefSpan(R, x, za, zb, zq, tl, out) {
  const P = patchAt(R, x); if (!P || P.hmax < TUNING.relief.bellyMin) return -Infinity;   // (low ledges / roots never reach a belly)
  let m = heightIn(P, x, za) + (za - zq) * tl, u = za - zq;
  const v1 = heightIn(P, x, zb) + (zb - zq) * tl; if (v1 > m) { m = v1; u = zb - zq; }
  const j0 = Math.max(0, Math.ceil((za - P.z0) / P.dz)), j1 = Math.min(P.nz - 1, Math.floor((zb - P.z0) / P.dz));
  for (let j = j0; j <= j1; j++) { const z = P.z0 + j * P.dz, v = heightIn(P, x, z) + (z - zq) * tl; if (v > m) { m = v; u = z - zq; } }
  if (out) out.u = u;
  return m;
}
/** Patch column x positions strictly inside (a, b): the physics lane vertices there. */
export function reliefBreaks(R, a, b) {
  const out = [];
  if (R && b > a) for (const P of R.patches) {
    if (P.x1 <= a) continue; if (P.x0 >= b) break;
    for (let k = 0; k < P.nx; k++) { const x = P.xs[k]; if (x > a + 1e-9 && x < b - 1e-9) out.push(x); }
  }
  return out;
}
/** Surface a tyre stands on at (x, z) when that is a bedded rock (row / field, higher than `surfMin`), else null. */
export function reliefSurface(R, x, z) {
  const P = patchAt(R, x);
  return P && P.surface && heightIn(P, x, z) > TUNING.relief.surfMin ? P.surface : null;
}
/** Lane noise at (x, z): the micro-noise x the surface share + the undulation, eased out inside the trail edge (edgeNoise's fade).
 *  Sampled per lane vertex (physics) and drawn per base vertex (render-math): the same numbers. */
export function reliefNoise(R, T, x, z) {
  const a = Math.abs(z); if (a >= T.edge) return 0;
  const V = TUNING.variance, t = (T.edge - a) / V.noiseFade, f = t >= 1 ? 1 : t * t * (3 - 2 * t), U = R.und, C = TUNING.relief.und;
  const q = clamp((x - U.x0) * U.inv, 0, U.n - 1.000001), i = Math.floor(q), k = q - i;
  const mic = U.mic[i] + (U.mic[i + 1] - U.mic[i]) * k, a1 = U.a1[i] + (U.a1[i + 1] - U.a1[i]) * k, a2 = U.a2[i] + (U.a2[i + 1] - U.a2[i]) * k;
  return (microNoise(x, z) * mic + (a1 > 0 ? a1 * vn2(x / C.wave[0], z / C.zWave[0], U.s1) : 0) + (a2 > 0 ? a2 * vn2(x / C.wave[1], z / C.zWave[1], U.s2) : 0)) * f;
}

// ---- mesh (renderers + the mesh = physics test) ---------------------------------------------------------------------------
/**
 * Drawn mesh of a patch, heights relative to the lane surface: rows clipped to |z| <= zLim (boundary rows on the surface),
 * 4 triangles per cell around a centre vertex on the bilinear surface; cells with no height are left out.
 * -> { x, z, h (Float32, per vertex), id (stone / rock id per vertex), idx (Uint32), nv }
 */
export function reliefMesh(P, zLim = P.zm) {
  const C = TUNING.relief, lim = Math.min(zLim, P.zm), zs = [-lim];
  for (let j = 0; j < P.nz; j++) { const z = P.z0 + j * P.dz; if (z > -lim + 1e-6 && z < lim - 1e-6) zs.push(z); }
  zs.push(lim);
  const nx = P.nx, nr = zs.length, g = new Float32Array(nx * nr), gid = new Uint16Array(nx * nr), eps = 1e-4;
  for (let a = 0; a < nx; a++) for (let b = 0; b < nr; b++) {
    g[a * nr + b] = heightIn(P, P.xs[a], zs[b]);
    if (P.ID) { const j = clamp(Math.round((zs[b] - P.z0) / P.dz), 0, P.nz - 1); gid[a * nr + b] = P.ID[a * P.nz + j]; }
  }
  const X = [], Z = [], Hh = [], I = [], idx = [], map = new Map();
  // a vertex on the bilinear surface of cell (a, b) at (u, v); grid corners / cell-edge points are shared by key
  const vert = (a, b, u, v, n, id) => {
    const key = u === 0 || u === n || v === 0 || v === n ? `${a + (u === n ? 1 : 0)}:${u === 0 || u === n ? 0 : u / n}:${b + (v === n ? 1 : 0)}:${v === 0 || v === n ? 0 : v / n}` : null;
    if (key != null) { const k = map.get(key); if (k != null) return k; }
    const fu = u / n, fv = v / n, h00 = g[a * nr + b], h10 = g[(a + 1) * nr + b], h01 = g[a * nr + b + 1], h11 = g[(a + 1) * nr + b + 1];
    const k = X.length;
    X.push(P.xs[a] + (P.xs[a + 1] - P.xs[a]) * fu); Z.push(zs[b] + (zs[b + 1] - zs[b]) * fv);
    Hh.push((h00 + (h10 - h00) * fu) * (1 - fv) + (h01 + (h11 - h01) * fu) * fv); I.push(id);
    if (key != null) map.set(key, k);
    return k;
  };
  for (let a = 0; a < nx - 1; a++) for (let b = 0; b < nr - 1; b++) {
    const h00 = g[a * nr + b], h10 = g[(a + 1) * nr + b], h01 = g[a * nr + b + 1], h11 = g[(a + 1) * nr + b + 1];
    if (h00 <= eps && h10 <= eps && h01 <= eps && h11 <= eps) continue;
    // sub-cells: n x n so the fan's distance from the surface (twist / 16 n²) stays <= meshTol
    const n = Math.min(C.meshMax, Math.max(1, Math.ceil(Math.sqrt(Math.abs(h00 + h11 - h10 - h01) / (16 * C.meshTol)))));
    const id = Math.max(gid[a * nr + b], gid[(a + 1) * nr + b], gid[a * nr + b + 1], gid[(a + 1) * nr + b + 1]);
    for (let u = 0; u < n; u++) for (let v = 0; v < n; v++) {
      const v00 = vert(a, b, u, v, n, id), v10 = vert(a, b, u + 1, v, n, id), v01 = vert(a, b, u, v + 1, n, id), v11 = vert(a, b, u + 1, v + 1, n, id);
      const c = vert(a, b, 2 * u + 1, 2 * v + 1, 2 * n, id);
      idx.push(v00, v01, c, v01, v11, c, v11, v10, c, v10, v00, c);     // +y up, counter-clockwise seen from above
    }
  }
  return { x: Float32Array.from(X), z: Float32Array.from(Z), h: Float32Array.from(Hh), id: Uint16Array.from(I), idx: Uint32Array.from(idx), nv: X.length, zs, nr };
}
