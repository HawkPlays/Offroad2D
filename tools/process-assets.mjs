#!/usr/bin/env node
// tools/process-assets.mjs — raw art (assets/raw/, git-ignored) -> GL renderer assets (assets/gl/, committed). Rerunnable.
// Needs node + ffmpeg (decode / resize / WebP encode); all pixel maths here (no PIL / sharp on the dev phone).
//   node tools/process-assets.mjs              list + map assets/raw, process everything, print the seam (offset) tests + sizes
//   node tools/process-assets.mjs --list       mapping only
//   node tools/process-assets.mjs --only dirt,sky_day   process these outputs only
//   --preview <dir>                            also write half-offset previews (seams in the middle) as PNG for a visual check
// Seam test: ratio = mean |difference across the wrap edge| / mean |difference between neighbouring texels| (~1 = seamless;
// fail > 1.3, alpha layers > 2).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const RAW = path.join(ROOT, 'assets/raw'), OUT = path.join(ROOT, 'assets/gl');
const args = process.argv.slice(2), arg = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const ONLY = arg('--only') ? new Set(arg('--only').split(',')) : null, PREVIEW = arg('--preview');

// raw file -> output + use. kind: sky (no tiling), layer (alpha key + tile x), tex (seamless x+y, POT), face (tile x, top = trail top),
// tread (tile along the length), wheel (circle cut), ref (measured only, not shipped), skip (not used in this pass)
const MAP = [
  ['Day.jpg',                    'sky_day',      'sky',   'sky, atmosphere day'],
  ['Dusk.webp',                  'sky_dusk',     'sky',   'sky, atmosphere dusk'],
  ['Overcast.jpg',               'sky_overcast', 'sky',   'sky, atmosphere overcast'],
  ['Night.jpg',                  'sky_night',    'sky',   'sky, atmosphere night'],
  ['Far_mountain_bg.jpg',        'bg_mountains', 'layer', 'far parallax layer (mountains)'],
  ['Mid_forest_bg.jpg',          'bg_pines',     'layer', 'mid parallax layer (pines + mist)'],
  ['Treeline_bg.jpg',            'bg_bushes',    'layer', 'near parallax layer (bushes)'],
  ['Dirt.jpg',                   null,           'skip',  'old AI ground (replaced by textures/*.zip)'],
  ['Gravel.jpg',                 null,           'skip',  'old AI ground (replaced by textures/*.zip)'],
  ['Mud.jpg',                    null,           'skip',  'old AI ground (replaced by textures/*.zip)'],
  ['Rocks.jpg',                  null,           'skip',  'old AI ground (replaced by textures/*.zip)'],
  ['Front_face.jpg',             null,           'skip',  'old painted soil face (the face reuses the trail textures)'],
  ['Jeep_tyre.jpg',              'wheel_face',   'wheel', 'wheel cap (both sides)'],
  ['Seamless_tyre_tread.jpg',    'wheel_tread',  'tread', 'tyre tread wrap'],
  ['Jeep_with_wheels_ref.jpg',   null,           'ref',   'reference: wheel size / position vs physics (not shipped)'],
  ['Jeep_empty_wells_side.jpg',  null,           'skip',  'future GLB body source (not processed yet)'],
  ['Jeep_empty_wells_front.jpg', null,           'skip',  'future GLB body source (not processed yet)'],
  ['Jeep_empty_wells_rear.jpg',  null,           'skip',  'future GLB body source (not processed yet)'],
];
const SIZE = { sky: 2048, layer: 2048, tex: 1024, face: 2048, tread: 1024, wheel: 512 };
const QUAL = { sky: 80, layer: 85, tex: 82, face: 84, tread: 84, wheel: 86 };

// -- io (ffmpeg) ------------------------------------------------------------------------------------------------------------
function ff(argv, input) {
  const r = spawnSync('ffmpeg', ['-v', 'error', '-y', ...argv], { input, maxBuffer: 1 << 29 });
  if (r.status !== 0) throw new Error('ffmpeg: ' + String(r.stderr));
  return r.stdout;
}
function probe(f) {
  const r = spawnSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', f]);
  const [w, h] = String(r.stdout).trim().split(',').map(Number); return { w, h };
}
/** Image as float RGBA 0..1 (straight alpha). */
function load(f) {
  const { w, h } = probe(f), b = ff(['-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b[i] / 255;
  return { w, h, d };
}
const bytes = im => { const b = Buffer.alloc(im.w * im.h * 4); for (let i = 0; i < b.length; i++) b[i] = Math.round(Math.min(1, Math.max(0, im.d[i])) * 255); return b; };
const raw = im => ['-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${im.w}x${im.h}`, '-i', '-'];
function resize(im, w, h) {
  if (w === im.w && h === im.h) return im;
  const b = ff([...raw(im), '-vf', `scale=${w}:${h}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], bytes(im));
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b[i] / 255;
  return { w, h, d };
}
function saveWebp(im, file, q, alpha) {
  ff([...raw(im), '-frames:v', '1', '-c:v', 'libwebp', '-quality', String(q), '-compression_level', '6',
    '-pix_fmt', alpha ? 'yuva420p' : 'yuv420p', file], bytes(im));
}
const savePng = (im, file) => ff([...raw(im), '-frames:v', '1', file], bytes(im));

// -- pixel maths ---------------------------------------------------------------------------------------------------------------
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const px = (im, x, y) => 4 * (y * im.w + x);
const dist = (d, i, c) => Math.hypot(d[i] - c[0], d[i + 1] - c[1], d[i + 2] - c[2]);
function median(v) { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1]; }
/** Flat background colour: median of the top rows (bg art: plain grey sky above the silhouette). */
function bgColour(im, rows = Math.max(2, Math.round(im.h * 0.01))) {
  const c = [[], [], []];
  for (let y = 0; y < rows; y++) for (let x = 0; x < im.w; x += 3) { const i = px(im, x, y); for (let k = 0; k < 3; k++) c[k].push(im.d[i + k]); }
  return c.map(median);
}
/** Soft alpha key: alpha = smoothstep(lo, hi, |rgb − bg|) (thin mist ends up semi-transparent), then decontaminate the colour
 *  (remove the bg share: c = (I − (1 − a)·bg) / a) so no grey fringe is left on the edges. */
function keyAlpha(im, bg, lo, hi) {
  const d = im.d;
  for (let i = 0; i < d.length; i += 4) {
    const a = smooth(lo, hi, dist(d, i, bg)), aa = Math.max(a, 0.04);
    for (let k = 0; k < 3; k++) d[i + k] = Math.min(1, Math.max(0, (d[i + k] - (1 - aa) * bg[k]) / aa));
    d[i + 3] = a;
  }
  return im;
}
/** Colour under (near-)transparent texels = the nearest solid colour of the column below (else above), so bilinear filtering and
 *  mipmaps never pull a grey / noisy fringe into the silhouette (straight alpha in WebGL). */
function fillClear(im) {
  const { w, h, d } = im;
  for (let x = 0; x < w; x++) for (const dir of [-1, 1]) {
    let c = null;
    for (let y = dir < 0 ? h - 1 : 0; y >= 0 && y < h; y += dir) {
      const i = px(im, x, y);
      if (d[i + 3] > 0.5) c = [d[i], d[i + 1], d[i + 2]];
      else if (d[i + 3] < 0.05 && c) { d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; }
    }
  }
  return im;
}
function crop(im, x0, y0, w, h) {
  const d = new Float32Array(w * h * 4);
  for (let y = 0; y < h; y++) d.set(im.d.subarray(px(im, x0, y0 + y), px(im, x0, y0 + y) + 4 * w), 4 * y * w);
  return { w, h, d };
}
/** Horizontal tile for alpha layers: drop the last W columns and crossfade them into the first W (premultiplied). */
function tileXFade(im, frac = 0.1) {
  const W = Math.round(im.w * frac), w = im.w - W, o = crop(im, 0, 0, w, im.h), d = im.d;
  for (let y = 0; y < im.h; y++) for (let x = 0; x < W; x++) {
    const t = smooth(0, 1, (x + 0.5) / W), a = px(im, x, y), b = px(im, w + x, y), j = 4 * (y * w + x);
    const aa = d[a + 3] * t, ab = d[b + 3] * (1 - t), A = aa + ab;
    for (let k = 0; k < 3; k++) o.d[j + k] = A > 1e-5 ? (d[a + k] * aa + d[b + k] * ab) / A : d[a + k];
    o.d[j + 3] = A;
  }
  return o;
}
/** Seamless along one axis (opaque textures): blend with the copy rolled by half a period, weight 0 at the wrap edge -> 1 in
 *  the middle, variance-preserving (no washed-out blend band): out = mean + (m·(I − mean) + (1 − m)·(S − mean)) / |(m, 1 − m)|. */
function seamless(im, axis, band = 0.25) {
  const { w, h, d } = im, o = new Float32Array(d.length), mean = [0, 0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 4; k++) mean[k] += d[i + k] / (w * h);
  const n = axis === 'x' ? w : h;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const p = axis === 'x' ? x : y, e = Math.min(p + 0.5, n - p - 0.5) / (n * band), m = smooth(0, 1, e), s = 1 - m, nrm = Math.hypot(m, s);
    const i = px(im, x, y), j = axis === 'x' ? px(im, (x + (w >> 1)) % w, y) : px(im, x, (y + (h >> 1)) % h);
    for (let k = 0; k < 4; k++) o[i + k] = mean[k] + (m * (d[i + k] - mean[k]) + s * (d[j + k] - mean[k])) / nrm;
  }
  return { w, h, d: o };
}
/** Offset (wrap) test: |diff across the wrap edge| / |diff between neighbours| (colour, alpha-weighted). */
function seamRatio(im, axis) {
  const { w, h, d } = im, D = (i, j) => Math.abs(d[i] * d[i + 3] - d[j] * d[j + 3]) + Math.abs(d[i + 1] * d[i + 3] - d[j + 1] * d[j + 3])
    + Math.abs(d[i + 2] * d[i + 3] - d[j + 2] * d[j + 3]) + Math.abs(d[i + 3] - d[j + 3]);   // premultiplied: hidden colour never counts
  let edge = 0, inner = 0, ne = 0, ni = 0;
  if (axis === 'x') for (let y = 0; y < h; y += 2) { edge += D(px(im, w - 1, y), px(im, 0, y)); ne++; for (let x = 0; x < w - 1; x += 7) { inner += D(px(im, x, y), px(im, x + 1, y)); ni++; } }
  else for (let x = 0; x < w; x += 2) { edge += D(px(im, x, h - 1), px(im, x, 0)); ne++; for (let y = 0; y < h - 1; y += 7) { inner += D(px(im, x, y), px(im, x, y + 1)); ni++; } }
  return (edge / ne) / Math.max(1e-6, inner / ni);
}
function roll(im, dx, dy) {
  const { w, h, d } = im, o = new Float32Array(d.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) o.set(d.subarray(px(im, x, y), px(im, x, y) + 4), px(im, (x + dx) % w, (y + dy) % h));
  return { w, h, d: o };
}
/** Rows whose mean distance to bg is above thr (content band), as [first, last]. */
function contentRows(im, bg, thr, frac) {
  let y0 = -1, y1 = -1;
  for (let y = 0; y < im.h; y++) {
    let n = 0; for (let x = 0; x < im.w; x += 2) if (dist(im.d, px(im, x, y), bg) > thr) n++;
    if (n / Math.ceil(im.w / 2) >= frac) { if (y0 < 0) y0 = y; y1 = y; }
  }
  return [y0, y1];
}
const pot = v => 2 ** Math.round(Math.log2(v));
const flatten = im => { for (let i = 3; i < im.d.length; i += 4) im.d[i] = 1; return im; };

// -- per kind ---------------------------------------------------------------------------------------------------------------
const report = [];
function processOne(file, name, kind) {
  const im0 = load(path.join(RAW, file)), meta = { src: file, kind };
  let im = im0, alpha = false, seams = {};
  if (kind === 'sky') {
    flatten(im); const W = Math.min(SIZE.sky, im.w); im = resize(im, W, Math.round(im.h * W / im.w));
  } else if (kind === 'layer') {
    const bg = bgColour(im); meta.bg = bg.map(v => +v.toFixed(3));
    keyAlpha(im, bg, 0.035, 0.2); fillClear(im);
    let y0 = 0; for (; y0 < im.h; y0++) { let m = 0; for (let x = 0; x < im.w; x += 2) m = Math.max(m, im.d[px(im, x, y0) + 3]); if (m > 0.03) break; }
    y0 = Math.max(0, y0 - 2); im = crop(im, 0, y0, im.w, im.h - y0);
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    im = fillClear(tileXFade(im, 0.1));
    const W = SIZE.layer; im = resize(im, W, Math.round(im.h * W / im.w)); alpha = true;
    seams.x = seamRatio(im, 'x');
    let cov = 0; for (let i = 3; i < im.d.length; i += 4) cov += im.d[i]; meta.coverage = +(cov / (im.w * im.h)).toFixed(2);
  } else if (kind === 'tex') {
    flatten(im);
    meta.rawSeam = [seamRatio(im, 'x'), seamRatio(im, 'y')].map(v => +v.toFixed(2));
    if (meta.rawSeam[0] > 1.25) im = seamless(im, 'x');
    if (meta.rawSeam[1] > 1.25) im = seamless(im, 'y');
    const S = pot(Math.min(SIZE.tex, im.w)); im = resize(im, S, S);
    seams = { x: seamRatio(im, 'x'), y: seamRatio(im, 'y') };
  } else if (kind === 'face') {
    const bg = bgColour(im), [y0] = contentRows(im, bg, 0.12, 0.985);   // first row that is soil across (nearly) every column
    im = crop(im, 0, y0 + 2, im.w, im.h - y0 - 2); flatten(im);
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    if (meta.rawSeamX > 1.25) im = seamless(im, 'x', 0.2);
    const W = SIZE.face; im = resize(im, W, Math.round(im.h * W / im.w));
    seams.x = seamRatio(im, 'x');
  } else if (kind === 'tread') {
    const bg = bgColour(im), [y0, y1] = contentRows(im, bg, 0.12, 0.6);
    im = crop(im, 0, y0, im.w, y1 - y0 + 1); flatten(im);
    meta.aspect = +(im.w / im.h).toFixed(3);                             // tread tile length = aspect x tyre width
    meta.rawSeamX = +seamRatio(im, 'x').toFixed(2);
    if (meta.rawSeamX > 1.25) im = seamless(im, 'x', 0.2);
    im = resize(im, SIZE.tread, pot(SIZE.tread / meta.aspect));
    seams.x = seamRatio(im, 'x');
  } else if (kind === 'wheel') {
    // the tyre circle: bbox of the pixels far from the corner grey, square crop, outside the circle = the outer tread colour
    const bg = bgColour(im); let x0 = im.w, x1 = 0, y0 = im.h, y1 = 0;
    for (let y = 0; y < im.h; y += 2) for (let x = 0; x < im.w; x += 2) if (dist(im.d, px(im, x, y), bg) > 0.16) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, R = Math.max(x1 - x0, y1 - y0) / 2;
    im = crop(im, Math.round(cx - R), Math.round(cy - R), Math.round(2 * R), Math.round(2 * R)); flatten(im);
    const c = [0, 0, 0]; let n = 0;
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) { const r = Math.hypot(x - R, y - R) / R; if (r > 0.9 && r < 0.96) { const i = px(im, x, y); for (let k = 0; k < 3; k++) c[k] += im.d[i + k]; n++; } }
    for (let y = 0; y < im.h; y++) for (let x = 0; x < im.w; x++) {
      const r = Math.hypot(x - R, y - R) / R, t = smooth(0.97, 1.0, r), i = px(im, x, y);
      for (let k = 0; k < 3; k++) im.d[i + k] = im.d[i + k] * (1 - t) + c[k] / n * t;
    }
    meta.circle = { cx: Math.round(cx), cy: Math.round(cy), r: Math.round(R) };
    im = resize(im, SIZE.wheel, SIZE.wheel);
  }
  const out = path.join(OUT, name + '.webp');
  saveWebp(im, out, QUAL[kind], alpha);
  if (PREVIEW) { fs.mkdirSync(PREVIEW, { recursive: true }); const pv = kind === 'sky' || kind === 'wheel' ? im : roll(im, im.w >> 1, kind === 'tex' ? im.h >> 1 : 0); savePng(resize(pv, Math.min(1024, pv.w), Math.round(pv.h * Math.min(1024, pv.w) / pv.w)), path.join(PREVIEW, name + '.png')); }
  Object.assign(meta, { file: name + '.webp', w: im.w, h: im.h, alpha, bytes: fs.statSync(out).size });
  for (const k in seams) meta['seam' + k.toUpperCase()] = +seams[k].toFixed(2);
  report.push([name, meta]);
  return meta;
}

// -- PBR ground textures (assets/raw/textures/<Name>(<source>).zip: diffuse, normalGL, packed ARM = R AO, G rough, B metal) --------
// Output per class: tex_<c>.webp (colour, lossy; AO baked in, low-frequency brightness flattened, mean scaled to `mean`) and
// tex_<c>_n.webp (near-lossless WebP 60, ~46 dB PSNR: R, G = tangent normal x, y (OpenGL, z rebuilt in the shader), B = roughness; metalness is 0 everywhere).
// flat = share of the low-frequency luminance removed (blur radius = flatR x size, wrapped); ao = AO share baked into the colour.
const PBR = [
  ['Dirt',       'tex_dirt',      { mean: [0.36, 0.27, 0.19], flat: 0.9, ao: 0.6 }, 'trail top dirt (+ face under dirt / mud / clay)'],
  ['Mud',        'tex_mud',       { mean: [0.27, 0.19, 0.13], flat: 0.95, ao: 0.6, sat: 1.25 }, 'trail top mud, slickmud (own tint), browner'],
  ['Rock',       'tex_rock',      { mean: [0.33, 0.315, 0.29], flat: 0.9, ao: 0.7 }, 'trail top rock (+ face under rock / scree)'],
  ['Gravel',     'tex_gravel',    { mean: [0.46, 0.43, 0.38], flat: 0.8, ao: 0.6 }, 'trail top gravel, scree, ford bed (+ face under gravel)'],
  ['Clay',       'tex_clay',      { mean: [0.48, 0.34, 0.24], flat: 0.8, ao: 0.6 }, 'trail top clay, slickclay (own tint)'],
  ['Grass_dirt', 'tex_grassdirt', { mean: [0.36, 0.30, 0.20], flat: 0.9, ao: 0.6 }, 'future "grassdirt" top surface (no level uses it yet)'],
  ['Log_1',      'tex_log1',      { mean: [0.30, 0.23, 0.17], flat: 0.8, ao: 0.6 }, 'wood logs, variant 1 (cedar bark; grain along v = the log axis)'],
  ['Log_2',      'tex_log2',      { mean: [0.27, 0.20, 0.15], flat: 0.8, ao: 0.6 }, 'wood logs, variant 2 (japanese cedar bark)'],
  ['Boulder',    'tex_boulder',   { mean: [0.40, 0.38, 0.35], flat: 0.8, ao: 0.7 }, 'boulders (rock logs), mesh from the physics shape'],
];
const TEXS = 1024, FLAT_R = 1 / 10;
const TMP = path.join(process.env.TMPDIR || '/tmp', 'o2d-pbr');
/** 16-bit load (normal maps from 16-bit PNGs keep their precision until the final 8-bit write). */
function load16(f) {
  const { w, h } = probe(f), b = ff(['-i', f, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-']);
  const d = new Float32Array(w * h * 4); for (let i = 0; i < d.length; i++) d[i] = b.readUInt16LE(2 * i) / 65535;
  return { w, h, d };
}
/** Wrapped box blur of one channel (3 passes ≈ gaussian), radius r px. */
function blurWrap(src, w, h, r) {
  let a = Float32Array.from(src), b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) for (const ax of [0, 1]) {
    const n = ax ? h : w, m = ax ? w : h, at = (u, v) => ax ? v * w + u : u * w + v;   // ax 0: along x (u = row y); ax 1: along y
    for (let u = 0; u < m; u++) {
      const row = i => (ax ? a[((i % n + n) % n) * w + u] : a[u * w + ((i % n + n) % n)]);
      let s = 0; for (let i = -r; i <= r; i++) s += row(i);
      for (let i = 0; i < n; i++) { b[ax ? i * w + u : u * w + i] = s / (2 * r + 1); s += row(i + r + 1) - row(i - r); }
    }
    [a, b] = [b, a];
  }
  return a;
}
const lum = (d, i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
/** Low-frequency brightness spread: std / mean of the wrapped-blurred luminance (big patches, bands, corners). */
function lowFreq(im) {
  const L = new Float32Array(im.w * im.h); for (let i = 0; i < L.length; i++) L[i] = lum(im.d, 4 * i);
  const B = blurWrap(L, im.w, im.h, Math.round(im.w * FLAT_R)); let m = 0, v = 0;
  for (const x of B) m += x / B.length; for (const x of B) v += (x - m) ** 2 / B.length;
  return Math.sqrt(v) / m;
}
function processPbr(zip, name, o) {
  const dir = path.join(TMP, name); fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
  const r = spawnSync('unzip', ['-oqj', zip, '-d', dir]); if (r.status !== 0) throw new Error('unzip ' + zip);
  const pick = re => { const f = fs.readdirSync(dir).find(f => re.test(f)); if (!f) throw new Error(`${zip}: no ${re}`); return path.join(dir, f); };
  let D = load16(pick(/diff/)), N = load16(pick(/nor_gl/)), A = load16(pick(/arm/));
  [D, N, A] = [D, N, A].map(im => resize16(im, TEXS));
  const n = TEXS * TEXS, meta = { src: path.basename(zip), kind: 'pbr', lfRaw: +lowFreq(D).toFixed(3) };
  meta.rawSeam = [seamRatio(D, 'x'), seamRatio(D, 'y')].map(v => +v.toFixed(2));
  // seams: the same half-offset blend on every map (identical weights -> the maps stay registered)
  for (const [k, ax] of [[0, 'x'], [1, 'y']]) if (meta.rawSeam[k] > 1.25) { D = seamless(D, ax); N = seamless(N, ax); A = seamless(A, ax); }
  // flatten low-frequency brightness: colour x (mean / blurred luminance)^flat; AO the same; normals: remove the blurred tilt
  const R = Math.round(TEXS * FLAT_R), L = new Float32Array(n), AO = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = lum(D.d, 4 * i); AO[i] = A.d[4 * i]; }
  const LB = blurWrap(L, TEXS, TEXS, R), AB = blurWrap(AO, TEXS, TEXS, R);
  let lm = 0, am = 0; for (let i = 0; i < n; i++) { lm += LB[i] / n; am += AB[i] / n; }
  const NX = new Float32Array(n), NY = new Float32Array(n); for (let i = 0; i < n; i++) { NX[i] = N.d[4 * i]; NY[i] = N.d[4 * i + 1]; }
  const NXB = blurWrap(NX, TEXS, TEXS, R), NYB = blurWrap(NY, TEXS, TEXS, R);
  for (let i = 0; i < n; i++) {
    const f = clamp01x(Math.pow(lm / Math.max(1e-3, LB[i]), o.flat), 0.5, 2), fa = clamp01x(Math.pow(am / Math.max(1e-3, AB[i]), o.flat), 0.5, 2);
    const ao = Math.min(1, A.d[4 * i] * fa), k = f * (1 - o.ao + o.ao * ao);
    for (let c = 0; c < 3; c++) D.d[4 * i + c] *= k;
    N.d[4 * i] = 0.5 + (NX[i] - NXB[i]); N.d[4 * i + 1] = 0.5 + (NY[i] - NYB[i]);
  }
  // colour: optional saturation, then scale each channel so the mean = o.mean (sRGB values)
  const mean = [0, 0, 0]; for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) mean[c] += D.d[4 * i + c] / n;
  const sat = o.sat || 1, ml = (mean[0] + mean[1] + mean[2]) / 3;
  for (let i = 0; i < n; i++) {
    const p = 4 * i, g = (D.d[p] + D.d[p + 1] + D.d[p + 2]) / 3;
    for (let c = 0; c < 3; c++) D.d[p + c] = (g + (D.d[p + c] - g) * sat) * o.mean[c] / (ml + (mean[c] - ml) * sat);
  }
  const out = { w: TEXS, h: TEXS, d: new Float32Array(4 * n) };            // normal x, y + roughness, opaque
  for (let i = 0; i < n; i++) { out.d[4 * i] = N.d[4 * i]; out.d[4 * i + 1] = N.d[4 * i + 1]; out.d[4 * i + 2] = A.d[4 * i + 1]; out.d[4 * i + 3] = 1; }
  flatten(D);
  const fc = path.join(OUT, name + '.webp'), fnrm = path.join(OUT, name + '_n.webp');
  saveWebp(D, fc, 88, false);
  // normals: near-lossless (cwebp -near_lossless 60: ~46 dB, 30 % smaller than lossless; lossy WebP = 4:2:0 chroma = 19-28 dB on
  // x / y, unusable); ffmpeg lossless if cwebp is missing
  const png = path.join(TMP, name + '_n.png'); savePng(out, png);
  const cw = spawnSync('cwebp', ['-quiet', '-lossless', '-near_lossless', '60', '-z', '6', png, '-o', fnrm]);
  if (cw.status !== 0) ff([...raw(out), '-frames:v', '1', '-c:v', 'libwebp', '-lossless', '1', '-compression_level', '6', '-pix_fmt', 'bgra', fnrm], bytes(out));
  let rm = 0; for (let i = 0; i < n; i++) rm += A.d[4 * i + 1] / n;
  Object.assign(meta, { file: name + '.webp', normal: name + '_n.webp', w: TEXS, h: TEXS, alpha: false, lf: +lowFreq(D).toFixed(3),
    mean: o.mean, rough: +rm.toFixed(2), bytes: fs.statSync(fc).size, bytesN: fs.statSync(fnrm).size,
    seamX: +seamRatio(D, 'x').toFixed(2), seamY: +seamRatio(D, 'y').toFixed(2), seamNX: +seamRatio(out, 'x').toFixed(2), seamNY: +seamRatio(out, 'y').toFixed(2) });
  if (PREVIEW) { fs.mkdirSync(PREVIEW, { recursive: true }); savePng(resize(roll(D, TEXS >> 1, TEXS >> 1), 512, 512), path.join(PREVIEW, name + '.png')); }
  fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(png, { force: true });
  return meta;
}
const clamp01x = (v, a, b) => Math.min(b, Math.max(a, v));
function resize16(im, S) {
  if (im.w === S && im.h === S) return im;
  const b = Buffer.alloc(im.w * im.h * 8); for (let i = 0; i < im.d.length; i++) b.writeUInt16LE(Math.round(Math.min(1, Math.max(0, im.d[i])) * 65535), 2 * i);
  const o = ff(['-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-s', `${im.w}x${im.h}`, '-i', '-', '-vf', `scale=${S}:${S}:flags=lanczos`, '-f', 'rawvideo', '-pix_fmt', 'rgba64le', '-'], b);
  const d = new Float32Array(S * S * 4); for (let i = 0; i < d.length; i++) d[i] = o.readUInt16LE(2 * i) / 65535;
  return { w: S, h: S, d };
}

// -- main ---------------------------------------------------------------------------------------------------------------------
const files = fs.existsSync(RAW) ? fs.readdirSync(RAW).filter(f => !f.startsWith('.') && fs.statSync(path.join(RAW, f)).isFile()).sort() : [];
const TDIR = fs.existsSync(RAW) ? fs.readdirSync(RAW).find(f => /^textures$/i.test(f)) : null;
const zips = TDIR ? fs.readdirSync(path.join(RAW, TDIR)).filter(f => f.endsWith('.zip')).sort() : [];
console.log(`assets/raw: ${files.length} files`);
for (const f of files) {
  const m = MAP.find(e => e[0] === f);
  console.log(`  ${f.padEnd(28)} -> ${m ? (m[1] ? m[1] + '.webp' : '-').padEnd(18) + m[3] : 'UNMAPPED (add it to MAP)'}`);
}
console.log(`assets/raw/textures: ${zips.length} zips`);
const zipOf = k => zips.find(z => z.split('(')[0].toLowerCase() === k.toLowerCase());
for (const z of zips) { const m = PBR.find(e => zipOf(e[0]) === z); console.log(`  ${z.padEnd(34)} -> ${m ? (m[1] + '(_n).webp').padEnd(22) + m[3] : 'UNMAPPED (add it to PBR)'}`); }
for (const m of MAP) if (!files.includes(m[0]) && m[1]) console.log(`  MISSING ${m[0]} (keeps the committed ${m[1]}.webp)`);
if (args.includes('--list')) process.exit(0);
fs.mkdirSync(OUT, { recursive: true });
const manPath = path.join(OUT, 'manifest.json'), man = fs.existsSync(manPath) ? JSON.parse(fs.readFileSync(manPath, 'utf8')) : {};
for (const [f, name, kind] of MAP) {
  if (!name || !files.includes(f) || (ONLY && !ONLY.has(name))) continue;
  const t0 = Date.now(), m = processOne(f, name, kind);
  man[name] = m;
  const seam = ['seamX', 'seamY'].filter(k => k in m).map(k => `${k} ${m[k]}`).join(' ');
  console.log(`${name.padEnd(13)} ${String(m.w + 'x' + m.h).padEnd(10)} ${(m.bytes / 1024).toFixed(0).padStart(4)} KB ${seam}${m.rawSeam ? ' (raw ' + m.rawSeam.join('/') + ')' : m.rawSeamX ? ' (raw ' + m.rawSeamX + ')' : ''}  ${Date.now() - t0} ms`);
}
for (const [k, name, o] of PBR) {
  const z = zipOf(k); if (!z || (ONLY && !ONLY.has(name))) continue;
  const t0 = Date.now(), m = processPbr(path.join(RAW, TDIR, z), name, o); man[name] = m;
  console.log(`${name.padEnd(14)} ${(m.bytes / 1024).toFixed(0).padStart(4)} + ${(m.bytesN / 1024).toFixed(0).padStart(4)} KB seam ${m.seamX}/${m.seamY} n ${m.seamNX}/${m.seamNY} (raw ${m.rawSeam.join('/')}) lowfreq ${m.lfRaw} -> ${m.lf}  ${Date.now() - t0} ms`);
}
for (const k of Object.keys(man)) if (man[k] && man[k].file && !fs.existsSync(path.join(OUT, man[k].file))) delete man[k];   // removed outputs
man.skyMap = { day: 'sky_day', dusk: 'sky_dusk', overcast: 'sky_overcast', night: 'sky_night' };
fs.writeFileSync(manPath, JSON.stringify(man, null, 1) + '\n');
let tot = 0; for (const f of fs.readdirSync(OUT)) if (f.endsWith('.webp')) tot += fs.statSync(path.join(OUT, f)).size;
console.log('sky per atmosphere: ' + Object.entries(man.skyMap).map(([a, s]) => `${a} -> ${s}`).join(', '));
console.log(`assets/gl total: ${(tot / 1024).toFixed(0)} KB (${fs.readdirSync(OUT).filter(f => f.endsWith('.webp')).length} WebP)`);
// limit: 1.3; alpha layers 2.0 (the neighbour mean is tiny over smooth mist / clear sky, so the ratio overstates; check the preview)
const bad = [...report, ...PBR.filter(e => man[e[1]]).map(e => [e[1], man[e[1]]])].filter(([, m]) => Math.max(m.seamX || 0, m.seamY || 0, m.seamNX || 0, m.seamNY || 0) > (m.kind === 'layer' ? 2 : 1.3));
if (bad.length) { console.log('SEAM FAIL: ' + bad.map(([n]) => n).join(', ')); process.exitCode = 1; }
